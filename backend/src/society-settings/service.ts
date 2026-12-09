import { createHash } from 'node:crypto';
import { model, Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { adminSettings, billingSchemas, saveSettings } from '../billing/service.js';
import { notify } from '../core/events.js';
import { HttpError } from '../http.js';
import { Society } from '../resident/models.js';
import { parkingSchemas, updatePolicy } from '../vehicles/parking.js';
import { bad, conflict, pageOf, policyOf } from '../vehicles/service.js';
import { categories, categoryBody, categoryKeys, storedCategories, type Category, type Values } from './config.js';
import { SocietySettingChange } from './models.js';
import { rulesFrom, settingsDocument } from './rules.js';

/*
 * Society settings, shared by the Resident and Admin APIs. Only an approved SOCIETY_ADMIN of the active society gets in, and the
 * society always comes from the caller's session. Other modules read the result through rules.ts.
 */
export type SettingsActor = { id: string; societyId: string; source: 'ADMIN_WEB' | 'RESIDENT_APP' };
export const historyQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20),
  category: z.enum(['switches', ...categoryKeys]).optional() });

// AdminGrant, AuditLog and SocietySettings are registered by each API itself.
const grants = () => model<{ userId: Types.ObjectId; societyId: Types.ObjectId; role: string; status: string }>('AdminGrant');
/** Other roles, SUPER_ADMIN included, are not enough. Checked against the stored grant, so a custom permission set cannot widen it. */
export async function isSocietyAdmin(userId: string, societyId: string) {
  const [grant, society] = await Promise.all([grants().exists({ userId, societyId, role: 'SOCIETY_ADMIN', status: 'APPROVED' } as never), Society.exists({ _id: societyId, status: 'ACTIVE' })]);
  return Boolean(grant && society);
}
export const adminRequired = () => new HttpError(403, 'SOCIETY_ADMIN_REQUIRED', 'Only the Society Admin can open society settings');
export async function requireSocietyAdmin(userId: string, societyId: string) {
  if (!await isSocietyAdmin(userId, societyId)) throw adminRequired();
}

/* ------------------------------------------------------------------ reading */

type Setup = { basic?: Values };
async function load(societyId: string) {
  const [society, doc, policy, billing] = await Promise.all([Society.findById(societyId).lean(), settingsDocument(societyId), policyOf(societyId), adminSettings(societyId)]);
  if (!society) throw adminRequired();
  const setup = society.setup as Setup | undefined, modules = (society.moduleConfig ?? {}) as Record<string, boolean>;
  const rules = rulesFrom(doc) as unknown as Record<string, Values>, amounts = billing as unknown as Values;
  const values: Record<string, Values> = {
    general: {
      name: society.name, registrationNumber: society.registrationNumber ?? '', logo: society.logo ?? '', description: society.description ?? '',
      address: society.addressDetails?.addressLine1 ?? society.address ?? '', country: society.country ?? 'IN', state: society.state ?? '', city: society.city ?? '', postalCode: society.postalCode ?? '',
      contactEmail: society.contact?.officeEmail ?? '', contactMobile: setup ? setup.basic?.contact ?? '' : (doc?.general as Values | undefined)?.contactMobile ?? '', officePhone: society.contact?.officeMobile ?? '',
    },
    maintenance: Object.fromEntries(categories.find(item => item.key === 'maintenance')!.fields.map(field => [field.key, amounts[field.key]])),
  };
  for (const category of storedCategories) {
    values[category.key] = Object.fromEntries(category.fields.map(field => [field.key, field.store === 'policy' ? policy[field.key as keyof typeof policy]
      : field.store === 'flag' ? doc?.[field.flag!] ?? field.default : rules[category.key]![field.key]]));
  }
  const locked = new Set<string>();
  for (const category of categories) for (const field of category.fields) if (field.module && modules[field.module] === false) {
    locked.add(category.key + '.' + field.key);
    values[category.key]![field.key] = false;
  }
  return { society, values, locked, billing };
}
type Loaded = Awaited<ReturnType<typeof load>>;
/** Changes whenever any value of the category changes, wherever it was edited. Bound to the society, so a form loaded for one cannot be saved into another. */
const revisionOf = (societyId: unknown, values: Values) => createHash('sha256').update(String(societyId) + JSON.stringify(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)))).digest('hex').slice(0, 24);

async function views({ society, values, locked }: Loaded) {
  const last = await SocietySettingChange.aggregate<{ _id: string; at: Date; by: Types.ObjectId }>([{ $match: { societyId: society._id } }, { $sort: { createdAt: -1 } },
    { $group: { _id: '$category', at: { $first: '$createdAt' }, by: { $first: '$updatedBy' } } }]);
  const people = await User.find({ _id: { $in: last.map(row => row.by) } }).select('fullName').lean();
  return categories.map(category => {
    const change = last.find(row => row._id === category.key);
    return {
      key: category.key, path: category.path, title: category.title, description: category.description, icon: category.icon, values: values[category.key]!, revision: revisionOf(society._id, values[category.key]!),
      fields: category.fields.map(({ key, label, type, help, group, min, max, options, optional, confirm }) => ({ key, label, type, help: help ?? null, group: group ?? null, min: min ?? null, max: max ?? null,
        options: options ?? null, optional: Boolean(optional), confirm: confirm ?? null, locked: locked.has(category.key + '.' + key) })),
      updatedAt: change?.at.toISOString() ?? null, updatedBy: change ? people.find(person => person._id.equals(change.by))?.fullName ?? 'Society Admin' : null,
    };
  });
}
export async function readSettings(actor: SettingsActor) {
  await requireSocietyAdmin(actor.id, actor.societyId);
  const loaded = await load(actor.societyId);
  return { society: { id: actor.societyId, name: loaded.society.name }, currency: loaded.billing.currency, categories: await views(loaded) };
}

/* ------------------------------------------------------------------ saving */

const changedElsewhere = () => conflict('SETTINGS_CHANGED', 'Somebody else changed these settings. Reload and try again');
/** Creates the society's one settings document on the first save. */
async function saveDocument(societyId: string, userId: string, set: Values, timezone?: string | null) {
  const write = () => model('SocietySettings').updateOne({ societyId } as never, { $set: { ...set, updatedBy: userId }, $setOnInsert: { createdBy: userId, ...(timezone && { timezone }) } } as never, { upsert: true, runValidators: true });
  // Two first saves at once: the unique index lets one insert win and the other then updates it.
  await write().catch((error: { code?: number }) => { if (error.code === 11000) return write(); throw error; });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const fold = (value: unknown) => String(value ?? '').trim().toLowerCase();
const exact = (value: unknown) => new RegExp('^\\s*' + String(value).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i');
const differ = (a: unknown, b: unknown) => Boolean(a && b) && fold(a) !== fold(b);
/** The same rule as society registration in the portal (web/backend/src/setup/location.ts). */
async function rejectDuplicate(id: string, next: Values) {
  const matches = [...(next.registrationNumber ? [{ registrationNumber: exact(next.registrationNumber) }] : []), ...(next.city ? [{ name: exact(next.name), city: exact(next.city) }] : [])];
  const rows = matches.length ? await Society.find({ _id: { $ne: id }, status: { $ne: 'ARCHIVED' }, $or: matches } as never).select('name registrationNumber state postalCode').lean() : [];
  if (rows.some(row => (next.registrationNumber && fold(row.registrationNumber) === fold(next.registrationNumber)) || (fold(row.name) === fold(next.name) && !differ(row.state, next.state) && !differ(row.postalCode, next.postalCode)))) {
    throw conflict('DUPLICATE_SOCIETY', 'A society with this name or registration number is already on MyEgate. Contact MyEgate support.');
  }
}
/** Where each general value lives on the society, and in the copy that Society Setup in the portal edits. */
const generalPaths: Record<string, { own: string[]; setup: string }> = {
  name: { own: ['name'], setup: 'basic.name' }, registrationNumber: { own: ['registrationNumber'], setup: 'basic.registrationNumber' }, logo: { own: ['logo'], setup: 'branding.logo' }, description: { own: ['description'], setup: 'basic.description' },
  address: { own: ['address', 'addressDetails.addressLine1'], setup: 'address.line1' }, country: { own: ['country', 'addressDetails.country'], setup: 'address.country' }, state: { own: ['state', 'addressDetails.state'], setup: 'address.state' },
  city: { own: ['city', 'addressDetails.city'], setup: 'address.city' }, postalCode: { own: ['postalCode', 'addressDetails.postalCode'], setup: 'address.postalCode' },
  contactEmail: { own: ['contact.officeEmail'], setup: 'contact.officeEmail' }, officePhone: { own: ['contact.officeMobile'], setup: 'contact.officeMobile' }, contactMobile: { own: [], setup: 'basic.contact' },
};
async function saveGeneral(actor: SettingsActor, { society }: Loaded, before: Values, next: Values) {
  if (!/^[A-Z]{2}$/.test(String(next.country))) throw bad('INVALID_COUNTRY', 'values.country', 'Enter a two-letter country code, for example IN');
  if (next.country === 'IN' && next.postalCode && !/^\d{6}$/.test(String(next.postalCode))) throw bad('INVALID_POSTAL_CODE', 'values.postalCode', 'Enter a six-digit Indian PIN code');
  const changed = (...keys: string[]) => keys.some(key => !same(before[key], next[key]));
  if (changed('name', 'registrationNumber', 'city', 'state', 'postalCode')) await rejectDuplicate(actor.societyId, next);
  const hasSetup = Boolean(society.setup), set: Values = {}, unset: Record<string, 1> = {};
  for (const [key, { own, setup }] of Object.entries(generalPaths)) if (changed(key)) for (const path of [...own, ...(hasSetup ? ['setup.' + setup] : [])]) {
    if (next[key] === '') unset[path] = 1; else set[path] = next[key];
  }
  // The basic part of the saved setup is not valid without a name.
  if (Object.keys(set).some(path => path.startsWith('setup.basic.'))) set['setup.basic.name'] = next.name;
  // Another place is no longer the linked entry of the location master.
  if (changed('country', 'state', 'city')) for (const key of ['countryId', 'stateId', 'cityId', 'postalCodeId', 'locality']) unset[key] = 1;
  else if (changed('postalCode')) unset.postalCodeId = 1;
  const version = society.setupVersion ? { setupVersion: society.setupVersion } : { $or: [{ setupVersion: 0 }, { setupVersion: { $exists: false } }] };
  const saved = await Society.updateOne({ ...version, _id: society._id, status: 'ACTIVE', setupLock: { $exists: false } } as never,
    { $set: { ...set, updatedBy: actor.id }, ...(Object.keys(unset).length && { $unset: unset }), $inc: { setupVersion: 1 } } as never, { runValidators: true });
  if (!saved.matchedCount) throw changedElsewhere();
  if (changed('contactMobile') && !hasSetup) await saveDocument(actor.societyId, actor.id, { 'general.contactMobile': next.contactMobile }, society.timezone);
}

const actorFor = (actor: SettingsActor) => ({ id: actor.id, societyId: actor.societyId, audit: (action: string, _type: string, _id: string, fields?: string[]) => audit(actor, action, fields) });
/** Invoices copy what they were made from, so this only reaches future ones. Extra charges and single flats stay as set in Billing. */
async function saveMaintenance(actor: SettingsActor, { billing }: Loaded, next: Values) {
  const { charges, appliesTo, flatIds, overrides, version } = billing;
  const parsed = billingSchemas.settings.safeParse({ ...next, charges, appliesTo, flatIds, overrides, version });
  if (!parsed.success) { const issue = parsed.error.issues[0]!; throw bad('VALIDATION_ERROR', 'values.' + issue.path.join('.'), issue.message); }
  await saveSettings(actorFor(actor), parsed.data);
}
async function saveStored(actor: SettingsActor, category: Category, loaded: Loaded, next: Values, changed: string[]) {
  const set: Values = {}, policy: Values = {};
  for (const field of category.fields.filter(item => changed.includes(item.key))) {
    if (field.store === 'policy') policy[field.key] = next[field.key];
    else set[field.store === 'flag' ? field.flag! : category.key + '.' + field.key] = next[field.key];
  }
  if (Object.keys(policy).length) await updatePolicy(actorFor(actor), parkingSchemas.policy.parse(policy));
  await saveDocument(actor.societyId, actor.id, set, loaded.society.timezone);
}

async function audit(actor: SettingsActor, action: string, changedFields?: string[]) {
  await model('AuditLog').create({ societyId: actor.societyId, actorId: actor.id, actorRole: 'SOCIETY_ADMIN', action, resourceType: 'SocietySettings', resourceId: actor.societyId, changedFields } as never);
}
/** Adds to the change history and the audit log, and tells the other Society Admins. */
export async function recordChange(actor: SettingsActor, category: Pick<Category, 'key' | 'title'>, before: Values, after: Values) {
  const changes = Object.keys(after).filter(key => !same(before[key], after[key])).map(field => ({ field, from: before[field] ?? null, to: after[field] ?? null }));
  if (!changes.length) return;
  await SocietySettingChange.create({ societyId: actor.societyId, category: category.key, updatedBy: actor.id, source: actor.source, changes } as never);
  await audit(actor, 'society.settings.' + category.key + '.updated', changes.map(item => item.field));
  if (!rulesFrom(await settingsDocument(actor.societyId)).security.adminActionNotifications) return;
  const [rows, person] = await Promise.all([grants().find({ societyId: actor.societyId, role: 'SOCIETY_ADMIN', status: 'APPROVED', userId: { $ne: actor.id } } as never).select('userId').lean(), User.findById(actor.id).select('fullName').lean()]);
  await notify(rows.map(row => String(row.userId)), actor.societyId, { title: 'Society settings changed', message: (person?.fullName ?? 'A Society Admin') + ' changed the ' + category.title.toLowerCase() + ' settings.',
    type: 'SOCIETY_SETTINGS_CHANGED', resourceType: 'SocietySettings', resourceId: actor.societyId });
}

export async function updateSettings(actor: SettingsActor, category: Category, body: unknown) {
  // The role comes first, so nobody else learns anything from validation errors.
  await requireSocietyAdmin(actor.id, actor.societyId);
  const input = categoryBody(category).parse(body), next: Values = { ...input.values };
  if (category.key === 'general') next.country = String(next.country).toUpperCase();
  const loaded = await load(actor.societyId), before = loaded.values[category.key]!;
  if (revisionOf(actor.societyId, before) !== input.revision) throw changedElsewhere();
  const changed = category.fields.filter(field => !same(before[field.key], next[field.key])).map(field => field.key);
  if (!changed.length) return (await views(loaded)).find(item => item.key === category.key)!;
  if (changed.some(key => loaded.locked.has(category.key + '.' + key))) throw conflict('PLATFORM_FEATURE_DISABLED', 'MyEgate has switched this feature off for your society');
  for (const field of category.fields) if (field.future && changed.includes(field.key) && next[field.key] && Date.parse(String(next[field.key])) <= Date.now()) {
    throw bad('PAST_DATE_TIME', 'values.' + field.key, 'Choose a time in the future');
  }
  if (category.key === 'general') await saveGeneral(actor, loaded, before, next);
  else if (category.key === 'maintenance') await saveMaintenance(actor, loaded, next);
  else await saveStored(actor, category, loaded, next, changed);
  const saved = await load(actor.societyId);
  await recordChange(actor, category, before, saved.values[category.key]!);
  return (await views(saved)).find(item => item.key === category.key)!;
}

export async function settingsHistory(actor: SettingsActor, query: z.infer<typeof historyQuery>) {
  await requireSocietyAdmin(actor.id, actor.societyId);
  const days = rulesFrom(await settingsDocument(actor.societyId)).security.historyDays;
  const filter = { societyId: new Types.ObjectId(actor.societyId), ...(query.category && { category: query.category }), ...(days !== 'ALL' && { createdAt: { $gte: new Date(Date.now() - Number(days) * 86_400_000) } }) };
  const [rows, total] = await Promise.all([SocietySettingChange.find(filter as never).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), SocietySettingChange.countDocuments(filter as never)]);
  const people = await User.find({ _id: { $in: rows.map(row => row.updatedBy) } }).select('fullName').lean();
  return { items: rows.map(row => {
    const category = categories.find(item => item.key === row.category);
    return { id: String(row._id), category: row.category, title: category?.title ?? 'Feature switches', updatedBy: people.find(person => person._id.equals(row.updatedBy))?.fullName ?? 'Society Admin', source: row.source,
      at: (row as unknown as { createdAt: Date }).createdAt.toISOString(),
      changes: row.changes.map(item => {
        const field = category?.fields.find(one => one.key === item.field);
        return { field: item.field, label: field?.label ?? item.field, type: field?.type ?? (typeof item.to === 'boolean' ? 'boolean' : 'text'), options: field?.options ?? null, from: (item.from ?? null) as unknown, to: (item.to ?? null) as unknown };
      }) };
  }), pagination: pageOf(query, total) };
}
