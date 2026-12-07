import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { HttpError } from '../http.js';
import { Block } from '../resident/models.js';
import { coverages, ServiceCategory, SocietyServiceProvider } from './models.js';

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
/** Empty text means "not given", so a form can clear an optional field. */
const optionalLine = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}<>]*$/u).optional();
const contact = z.string().trim().max(30);
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const search = z.string().trim().max(60).regex(/^[^\p{Cc}<>]*$/u).optional();

const fields = {
  categoryId: objectId, providerName: line(100), serviceName: line(120),
  primaryContact: contact.min(1), alternateContact: contact.nullish(),
  description: z.string().trim().max(1000).regex(/^[^<>\0]*$/).optional(),
  availableTiming: optionalLine(120), address: optionalLine(300),
  coverage: z.enum(coverages).default('ALL_BLOCKS'), blockIds: z.array(objectId).max(200).default([]),
};
export const serviceSchemas = {
  create: z.strictObject({ ...fields, isActive: z.boolean().default(true) }),
  update: z.strictObject(fields),
  status: z.strictObject({ isActive: z.boolean() }),
  adminList: z.strictObject({ ...paging, categoryId: objectId.optional(), search, status: z.enum(['active', 'inactive', 'all']).default('all') }),
  residentList: z.strictObject({ ...paging, categoryId: objectId.optional(), search }),
};
type Fields = z.output<typeof serviceSchemas.update>;

const category = z.object({ id: z.string(), name: z.string(), slug: z.string(), icon: z.string() });
const publicProvider = z.object({ id: z.string(), providerName: z.string(), serviceName: z.string(), category: category.nullable(),
  primaryContact: z.string(), alternateContact: z.string().nullable(), description: z.string().nullable(), availableTiming: z.string().nullable(),
  address: z.string().nullable() });
const adminProvider = publicProvider.extend({ category: category.extend({ isActive: z.boolean() }).nullable(), coverage: z.enum(coverages),
  blocks: z.array(z.object({ id: z.string(), name: z.string(), code: z.string() })), isActive: z.boolean(), createdAt: z.string(), updatedAt: z.string() });
const pagination = z.object({ page: z.number(), limit: z.number(), total: z.number(), hasMore: z.boolean() });
export const serviceOutputs = {
  categories: z.object({ items: z.array(category.extend({ description: z.string().nullable(), displayOrder: z.number() })) }),
  provider: adminProvider,
  adminList: z.object({ items: z.array(adminProvider), pagination, counts: z.object({ active: z.number(), inactive: z.number() }) }),
  residentList: z.object({ society: z.object({ id: z.string(), name: z.string() }),
    categories: z.array(category.extend({ count: z.number() })), items: z.array(publicProvider), pagination }),
};

/** An error about one input; the API reports the field name in `error.details`. */
const invalid = (code: string, field: string, message: string) => Object.assign(new HttpError(400, code, message), { field });
const missing = () => new HttpError(404, 'SERVICE_PROVIDER_NOT_FOUND', 'Service provider unavailable');

/** Any valid number with a country dialing code (mobile, landline or toll-free), stored as E.164 text. */
export function normalizeContact(value: string, field: string): string {
  const phone = /^\+[\d ()-]+$/.test(value) ? parsePhoneNumberFromString(value) : undefined;
  if (!phone?.isValid()) throw invalid('INVALID_CONTACT', field, 'Enter a valid contact number with its country code, for example +91 98765 43210');
  return phone.number;
}

type CategoryRow = { _id: Types.ObjectId; name: string; slug: string; icon: string };
const categoryView = (row: CategoryRow) => ({ id: String(row._id), name: row.name, slug: row.slug, icon: row.icon });
const activeCategories = () => ServiceCategory.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean();

export async function listCategories() {
  return { items: (await activeCategories()).map(row => ({ ...categoryView(row), description: row.description ?? null, displayOrder: row.displayOrder })) };
}

type ProviderRow = {
  _id: Types.ObjectId; categoryId: Types.ObjectId; providerName: string; serviceName: string; primaryContact: string;
  alternateContact?: string | null; description?: string | null; availableTiming?: string | null; address?: string | null;
  coverage: typeof coverages[number]; blockIds: Types.ObjectId[]; isActive: boolean; createdAt: Date; updatedAt: Date;
};
const publicView = (row: ProviderRow) => ({ id: String(row._id), providerName: row.providerName, serviceName: row.serviceName,
  primaryContact: row.primaryContact, alternateContact: row.alternateContact ?? null, description: row.description ?? null,
  availableTiming: row.availableTiming ?? null, address: row.address ?? null });

async function adminViews(societyId: string, rows: ProviderRow[]) {
  const [categories, blocks] = await Promise.all([
    ServiceCategory.find({ _id: { $in: rows.map(row => row.categoryId) } }).lean(),
    Block.find({ _id: { $in: rows.flatMap(row => row.blockIds) }, societyId }).select('blockName blockCode').sort({ blockCode: 1 }).lean(),
  ]);
  return rows.map(row => {
    const found = categories.find(item => item._id.equals(row.categoryId));
    return { ...publicView(row), category: found ? { ...categoryView(found), isActive: found.isActive } : null, coverage: row.coverage,
      blocks: blocks.filter(block => row.blockIds.some(id => id.equals(block._id))).map(block => ({ id: String(block._id), name: block.blockName, code: block.blockCode })),
      isActive: row.isActive, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  });
}
const adminView = async (societyId: string, row: unknown) => (await adminViews(societyId, [row as ProviderRow]))[0]!;

// ---------- Society administrators ----------
/** `societyId` is always the administrator's active society, resolved on the server. */
export type ServiceActor = {
  id: string; societyId: string;
  audit: (action: string, providerId: string, changedFields?: string[]) => Promise<void>;
};
const live = (societyId: string, id: string) => ({ _id: new Types.ObjectId(id), societyId: new Types.ObjectId(societyId), deletedAt: null });

/** Checks references against the actor's society. Values the provider already has stay valid on edit even if since deactivated. */
async function resolveInput(societyId: string, input: Fields, current?: { categoryId: Types.ObjectId; blockIds: Types.ObjectId[] }) {
  const primaryContact = normalizeContact(input.primaryContact, 'primaryContact');
  const alternateContact = input.alternateContact ? normalizeContact(input.alternateContact, 'alternateContact') : undefined;
  if (alternateContact === primaryContact) throw invalid('INVALID_CONTACT', 'alternateContact', 'The alternate number must differ from the primary number');
  const found = await ServiceCategory.findById(input.categoryId).select('isActive').lean();
  if (!found || (!found.isActive && !current?.categoryId.equals(found._id))) throw invalid('INVALID_CATEGORY', 'categoryId', 'Select an available service category');
  let blockIds: Types.ObjectId[] = [];
  if (input.coverage === 'SELECTED_BLOCKS') {
    const ids = [...new Set(input.blockIds)];
    if (!ids.length) throw invalid('BLOCKS_REQUIRED', 'blockIds', 'Select at least one block');
    const blocks = await Block.find({ _id: { $in: ids }, societyId }).select('status').lean();
    if (blocks.length !== ids.length || blocks.some(block => block.status !== 'ACTIVE' && !current?.blockIds.some(id => id.equals(block._id)))) {
      throw invalid('INVALID_BLOCK', 'blockIds', 'Select active blocks of your society');
    }
    blockIds = ids.map(id => new Types.ObjectId(id));
  }
  return { categoryId: found._id, providerName: input.providerName, serviceName: input.serviceName, primaryContact, alternateContact,
    description: input.description || undefined, availableTiming: input.availableTiming || undefined, address: input.address || undefined,
    coverage: input.coverage, blockIds };
}

export async function listProviders(societyId: string, rawQuery: unknown) {
  const query = serviceSchemas.adminList.parse(rawQuery);
  const base: Record<string, unknown> = { societyId: new Types.ObjectId(societyId), deletedAt: null };
  if (query.categoryId) base.categoryId = new Types.ObjectId(query.categoryId);
  if (query.search) {
    const pattern = { $regex: escape(query.search), $options: 'i' };
    const digits = /^[+\d ()-]+$/.test(query.search) ? query.search.replace(/\D/g, '') : '';
    const matching = await ServiceCategory.find({ name: pattern }).distinct('_id');
    base.$or = [{ providerName: pattern }, { serviceName: pattern }, { categoryId: { $in: matching } },
      ...(digits.length >= 3 ? [{ primaryContact: { $regex: digits } }, { alternateContact: { $regex: digits } }] : [])];
  }
  const filter = query.status === 'all' ? base : { ...base, isActive: query.status === 'active' };
  const [rows, active, inactive] = await Promise.all([
    SocietyServiceProvider.find(filter).collation({ locale: 'en', strength: 2 }).sort({ providerName: 1, _id: 1 })
      .skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    SocietyServiceProvider.countDocuments({ ...base, isActive: true }), SocietyServiceProvider.countDocuments({ ...base, isActive: false }),
  ]);
  const total = query.status === 'active' ? active : query.status === 'inactive' ? inactive : active + inactive;
  return { items: await adminViews(societyId, rows as unknown as ProviderRow[]), counts: { active, inactive },
    pagination: { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total } };
}

export async function providerDetail(societyId: string, id: string) {
  const row = await SocietyServiceProvider.findOne(live(societyId, id)).lean();
  if (!row) throw missing();
  return adminView(societyId, row);
}

export async function createProvider(actor: ServiceActor, body: unknown) {
  const { isActive, ...input } = serviceSchemas.create.parse(body);
  const row = await SocietyServiceProvider.create({ ...await resolveInput(actor.societyId, input), isActive,
    societyId: new Types.ObjectId(actor.societyId), createdBy: new Types.ObjectId(actor.id), updatedBy: new Types.ObjectId(actor.id) });
  await actor.audit('service_provider.created', String(row._id));
  return adminView(actor.societyId, row);
}

const editable = ['categoryId', 'providerName', 'serviceName', 'primaryContact', 'alternateContact', 'description', 'availableTiming', 'address',
  'coverage', 'blockIds'] as const;
const comparable = (value: unknown) => Array.isArray(value) ? value.map(String).sort().join() : String(value ?? '');

/** Full replacement of the editable fields; an omitted optional field is cleared. */
export async function updateProvider(actor: ServiceActor, id: string, body: unknown) {
  const input = serviceSchemas.update.parse(body);
  const current = await SocietyServiceProvider.findOne(live(actor.societyId, id)).lean();
  if (!current) throw missing();
  const next = await resolveInput(actor.societyId, input, current as unknown as ProviderRow);
  const changed = editable.filter(field => comparable(current[field]) !== comparable(next[field]));
  if (!changed.length) return adminView(actor.societyId, current);
  const set = Object.fromEntries(changed.flatMap(field => next[field] === undefined ? [] : [[field, next[field]]]));
  const unset = Object.fromEntries(changed.flatMap(field => next[field] === undefined ? [[field, 1 as const]] : []));
  // The filter is repeated, so a provider archived in the meantime is not brought back.
  const row = await SocietyServiceProvider.findOneAndUpdate(live(actor.societyId, id),
    { $set: { ...set, updatedBy: new Types.ObjectId(actor.id) }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { returnDocument: 'after', runValidators: true }).lean();
  if (!row) throw missing();
  await actor.audit('service_provider.updated', id, [...changed]);
  return adminView(actor.societyId, row);
}

export async function setProviderStatus(actor: ServiceActor, id: string, body: unknown) {
  const { isActive } = serviceSchemas.status.parse(body);
  const row = await SocietyServiceProvider.findOneAndUpdate({ ...live(actor.societyId, id), isActive: !isActive },
    { $set: { isActive, updatedBy: new Types.ObjectId(actor.id) } }, { returnDocument: 'after' }).lean();
  if (!row) return providerDetail(actor.societyId, id); // already in that state, or not found
  await actor.audit(isActive ? 'service_provider.activated' : 'service_provider.deactivated', id, ['isActive']);
  return adminView(actor.societyId, row);
}

export async function archiveProvider(actor: ServiceActor, id: string) {
  const result = await SocietyServiceProvider.updateOne(live(actor.societyId, id),
    { $set: { deletedAt: new Date(), isActive: false, updatedBy: new Types.ObjectId(actor.id) } });
  if (!result.matchedCount) throw missing();
  await actor.audit('service_provider.archived', id);
  return { id, archived: true };
}

// ---------- Residents ----------
/** Active providers a flat in `blockId` may see. Both ids come from the resident's approved membership, never from the request. */
export async function residentProviders(scope: { society: { id: string; name: string }; blockId: string }, query: z.output<typeof serviceSchemas.residentList>) {
  const categories = await activeCategories();
  const order = categories.map(row => row._id);
  const visible = { societyId: new Types.ObjectId(scope.society.id), isActive: true, deletedAt: null, categoryId: { $in: order },
    $or: [{ coverage: 'ALL_BLOCKS' as const }, { coverage: 'SELECTED_BLOCKS' as const, blockIds: new Types.ObjectId(scope.blockId) }] };
  const narrowing: object[] = [];
  if (query.categoryId) narrowing.push({ categoryId: new Types.ObjectId(query.categoryId) });
  if (query.search) {
    const pattern = { $regex: escape(query.search), $options: 'i' };
    const needle = query.search.toLowerCase();
    narrowing.push({ $or: [{ providerName: pattern }, { serviceName: pattern },
      { categoryId: { $in: categories.filter(row => row.name.toLowerCase().includes(needle)).map(row => row._id) } }] });
  }
  const filter = { $and: [visible, ...narrowing] };
  const [rows, total, counted] = await Promise.all([
    SocietyServiceProvider.aggregate<ProviderRow>([{ $match: filter }, { $addFields: { order: { $indexOfArray: [order, '$categoryId'] } } },
      { $sort: { order: 1, providerName: 1, _id: 1 } }, { $skip: (query.page - 1) * query.limit }, { $limit: query.limit }]).collation({ locale: 'en', strength: 2 }),
    SocietyServiceProvider.countDocuments(filter),
    SocietyServiceProvider.aggregate<{ _id: Types.ObjectId; count: number }>([{ $match: visible }, { $group: { _id: '$categoryId', count: { $sum: 1 } } }]),
  ]);
  const counts = new Map(counted.map(row => [String(row._id), row.count]));
  const byId = new Map(categories.map(row => [String(row._id), categoryView(row)]));
  return {
    society: { id: scope.society.id, name: scope.society.name },
    /** Categories with at least one provider this resident can see, whatever the search. */
    categories: categories.flatMap(row => counts.has(String(row._id)) ? [{ ...categoryView(row), count: counts.get(String(row._id))! }] : []),
    items: rows.map(row => ({ ...publicView(row), category: byId.get(String(row.categoryId)) ?? null })),
    pagination: { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total },
  };
}
