import { createHmac, randomBytes } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { model, Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { notify } from '../core/events.js';
import { localDay, shiftDay, societyZone, zonedInstant } from '../core/zoned.js';
import { HttpError } from '../http.js';
import { readMedia, saveMedia, withMedia } from '../media.js';
import { Flat } from '../resident/models.js';
import { bad, conflict, duplicate, flatLabels, flatResidents, gateNames, iso, missing, ownerOf, pageOf, searchedFlats, tellFlat, type Actor, type FlatScope } from '../vehicles/service.js';
import { approvalStatuses, categoryOf, DomesticStaff, helperTypes, identityTypes, StaffAttendance, weekdays } from './models.js';

/*
 * Daily help: registration, approval, entry QR and attendance history. Shared by the Resident and Admin APIs.
 * Callers pass the society (and flat) taken from the session; every query here is scoped by it. Only the Guard API writes attendance.
 */
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u, 'Contains characters that are not allowed');
const optional = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}<>]*$/u, 'Contains characters that are not allowed').nullish();
const phone = z.string().trim().max(20).transform((value, context) => {
  const parsed = parsePhoneNumberFromString(value, 'IN');
  if (!parsed?.isValid()) { context.addIssue({ code: 'custom', message: 'Enter a valid mobile number' }); return z.NEVER; }
  return parsed.number as string;
});
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time, for example 07:30').nullish();
const fields = {
  fullName: line(80).min(2), mobileNumber: phone, helperType: z.enum(helperTypes), otherWorkType: optional(60), address: optional(300),
  identityType: z.enum(identityTypes).nullish(), identityNumber: z.string().trim().max(30).nullish(),
  emergencyContact: z.strictObject({ name: line(80), mobileNumber: phone }).nullish(),
  workingDays: z.array(z.enum(weekdays)).max(7).nullish(), preferredArrivalTime: clock, preferredDepartureTime: clock,
};
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) };
const day = z.iso.date();
const visitFilters = { from: day.optional(), to: day.optional(), helperId: objectId.optional(), flatId: objectId.optional(), blockId: objectId.optional(),
  helperType: z.enum(helperTypes).optional(), inside: z.enum(['true']).optional(), search: z.string().trim().min(2).max(60).optional() };
export const displayStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE'] as const;
export const dailyHelpSchemas = {
  create: z.strictObject(fields), update: z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  list: z.strictObject({ status: z.enum(displayStatuses).optional() }),
  attendance: z.strictObject({ ...paging, from: day.optional(), to: day.optional() }),
  suspensionRequest: z.strictObject({ reason: line(300) }), reason: z.strictObject({ reason: line(300) }),
  approve: z.strictObject({ identityVerified: z.boolean().optional() }),
  adminList: z.strictObject({ ...paging, search: z.string().trim().max(60).optional(), helperType: z.enum(helperTypes).optional(), approvalStatus: z.enum(approvalStatuses).optional(),
    active: z.enum(['true', 'false']).optional(), blockId: objectId.optional(), flatId: objectId.optional(), from: day.optional(), to: day.optional() }),
  report: z.strictObject({ ...visitFilters, ...paging }), reportExport: z.strictObject(visitFilters),
};
export type HelperInput = z.infer<typeof dailyHelpSchemas.create>;
type HelperChange = { [K in keyof HelperInput]?: HelperInput[K] | undefined };
type VisitFilters = z.infer<typeof dailyHelpSchemas.reportExport>;
const EXPORT_LIMIT = 5000;
const QR_DAYS = 30;
const MAX_DAYS = 366;

type HistoryRow = { action: string; at: Date; by?: Types.ObjectId | null; reason?: string | null };
export type HelperRow = { _id: Types.ObjectId; societyId: Types.ObjectId; name: string; category: string; status: string; flatId?: Types.ObjectId | null; flatIds?: Types.ObjectId[] | null; mobileNumber?: string | null;
  helperType?: string | null; otherWorkType?: string | null; address?: string | null; identityType?: string | null; identityLast4?: string | null; emergencyContact?: { name?: string | null; mobileNumber?: string | null } | null;
  workingDays?: string[] | null; preferredArrivalTime?: string | null; preferredDepartureTime?: string | null; approvalStatus?: string | null; verificationStatus?: string | null; approvalHistory?: HistoryRow[] | null;
  rejectionReason?: string | null; approvedAt?: Date | null; suspensionRequest?: { at?: Date | null; reason?: string | null } | null; qrKey?: string | null; qrExpiresAt?: Date | null; createdAt?: Date };
type VisitRow = { _id: Types.ObjectId; staffId: Types.ObjectId; linkedStaffIds?: Types.ObjectId[] | null; gateId?: Types.ObjectId | null; checkOutGateId?: Types.ObjectId | null; inAt: Date; outAt?: Date | null;
  open?: boolean | null; flatIds?: Types.ObjectId[] | null; checkedInBy?: Types.ObjectId | null; checkedOutBy?: Types.ObjectId | null; entryMethod?: string | null; exitMethod?: string | null };

export const maskMobile = (value?: string | null) => value ? value.slice(0, -10) + '******' + value.slice(-4) : null;
const decision = (row: { approvalStatus?: string | null }) => row.approvalStatus ?? 'APPROVED';
/** The one status people see. A helper may enter only when it is APPROVED. */
export const displayStatus = (row: { status: string; approvalStatus?: string | null }) =>
  (row.approvalStatus === 'REJECTED' || row.approvalStatus === 'SUSPENDED' ? row.approvalStatus : row.status !== 'ACTIVE' ? 'INACTIVE' : decision(row)) as typeof displayStatuses[number];
/** Also matches records from before approvals existed. */
const approved = { $or: [{ approvalStatus: 'APPROVED' }, { approvalStatus: null }] };
const entry = (action: string, by: string, why?: string) => ({ action, at: new Date(), by, ...(why && { reason: why }) });
const noQr: Record<string, 1> = { qrKey: 1, qrExpiresAt: 1, qrIssuedAt: 1, qrIssuedBy: 1 };
const flatsOf = (row: HelperRow) => row.flatId ? [row.flatId] : row.flatIds ?? [];
const visitsOf = (ids: unknown[]) => ({ $or: [{ staffId: { $in: ids } }, { linkedStaffIds: { $in: ids } }] });
const minutes = (row: VisitRow, now: Date) => Math.max(0, Math.round((+(row.outAt ?? now) - +row.inAt) / 60_000));
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ---------------------------------------------------------------- outputs */

const nullable = z.string().nullable();
export const helperOut = z.object({
  id: z.string(), fullName: z.string(), helperType: nullable, category: z.string(), otherWorkType: nullable, mobileNumber: nullable, maskedMobile: nullable, flat: nullable, flatId: nullable,
  status: z.enum(displayStatuses), approvalStatus: z.enum(approvalStatuses), isActive: z.boolean(), verificationStatus: z.string(), rejectionReason: nullable, hasPhoto: z.boolean(), editable: z.boolean(),
  address: nullable, identityType: nullable, identityLast4: nullable, emergencyContact: z.object({ name: z.string(), mobileNumber: z.string() }).nullable(),
  workingDays: z.array(z.string()), preferredArrivalTime: nullable, preferredDepartureTime: nullable, inside: z.boolean(), lastEntryAt: nullable, lastExitAt: nullable,
  suspensionRequestedAt: nullable, approvedAt: nullable, createdAt: nullable,
});
export const visitOut = z.object({ id: z.string(), inAt: z.string(), outAt: nullable, durationMinutes: z.number().nullable(), status: z.enum(['INSIDE', 'COMPLETED']), entryGate: nullable, exitGate: nullable, entryMethod: nullable, exitMethod: nullable });
const pagination = z.object({ page: z.number(), limit: z.number(), total: z.number(), hasMore: z.boolean() });
export const attendanceOut = z.object({ from: z.string(), to: z.string(), items: z.array(visitOut), days: z.array(z.object({ date: z.string(), visits: z.number(), minutes: z.number() })),
  summary: z.object({ visits: z.number(), daysPresent: z.number(), totalMinutes: z.number() }), pagination });
export const listOut = z.object({ items: z.array(helperOut), summary: z.object({ total: z.number(), approved: z.number(), pending: z.number(), inactive: z.number() }), canManage: z.boolean() });

async function lastVisits(societyId: string, ids: Types.ObjectId[]) {
  return new Map(await Promise.all(ids.map(async id => {
    const rows = await StaffAttendance.find({ societyId, ...visitsOf([id]) } as never).sort({ inAt: -1 }).limit(2).lean() as unknown as VisitRow[];
    return [String(id), { inside: Boolean(rows[0]?.open), lastEntryAt: iso(rows[0]?.inAt), lastExitAt: iso(rows.find(row => row.outAt)?.outAt) }] as const;
  })));
}
/** `full` adds contact and identity details; a list only ever holds the masked mobile number. `flatId` names the household looking. */
export async function helperViews(societyId: string, rows: HelperRow[], options: { full?: boolean; flatId?: string } = {}) {
  const ids = rows.map(row => row._id);
  const [labels, photos, visits] = await Promise.all([flatLabels(rows.flatMap(flatsOf)), withMedia('DAILY_HELP', ids), lastVisits(societyId, ids)]);
  return rows.map(row => {
    const flats = options.flatId && !row.flatId ? [options.flatId] : flatsOf(row).map(String);
    const contact = row.emergencyContact?.mobileNumber ? { name: row.emergencyContact.name ?? '', mobileNumber: row.emergencyContact.mobileNumber } : null;
    return { id: String(row._id), fullName: row.name, helperType: row.helperType ?? null, category: row.category, otherWorkType: row.otherWorkType ?? null,
      mobileNumber: options.full ? row.mobileNumber ?? null : null, maskedMobile: maskMobile(row.mobileNumber), flat: flats.flatMap(id => labels.get(id) ?? []).join(', ') || null, flatId: flats[0] ?? null,
      status: displayStatus(row), approvalStatus: decision(row) as typeof approvalStatuses[number], isActive: row.status === 'ACTIVE', verificationStatus: row.verificationStatus ?? 'UNVERIFIED',
      rejectionReason: row.rejectionReason ?? null, hasPhoto: photos.has(String(row._id)), editable: Boolean(row.flatId) && row.approvalStatus !== 'SUSPENDED',
      address: options.full ? row.address ?? null : null, identityType: options.full ? row.identityType ?? null : null, identityLast4: options.full ? row.identityLast4 ?? null : null, emergencyContact: options.full ? contact : null,
      workingDays: row.workingDays ?? [], preferredArrivalTime: row.preferredArrivalTime ?? null, preferredDepartureTime: row.preferredDepartureTime ?? null, ...visits.get(String(row._id))!,
      suspensionRequestedAt: iso(row.suspensionRequest?.at), approvedAt: iso(row.approvedAt), createdAt: iso(row.createdAt) };
  });
}
const one = async (societyId: string, row: HelperRow, flatId?: string) => (await helperViews(societyId, [row], { full: true, ...(flatId && { flatId }) }))[0]!;

/** `scope.flatId` limits it to helpers of that flat; `own` to registrations made for that flat alone, which its household may change. */
export async function loadHelper(scope: { societyId: string; flatId?: string }, id: string, own = false) {
  const row = await DomesticStaff.findOne({ _id: objectId.parse(id), societyId: scope.societyId, ...(scope.flatId && (own ? { flatId: scope.flatId } : { flatIds: scope.flatId })) } as never).lean();
  if (!row) throw missing('Daily help');
  return row as unknown as HelperRow;
}
/** Suspension follows the person: a refusal at one flat cannot be avoided by registering at another. */
const suspendedElsewhere = async (row: HelperRow) =>
  Boolean(row.mobileNumber && await DomesticStaff.exists({ societyId: row.societyId, mobileNumber: row.mobileNumber, approvalStatus: 'SUSPENDED', _id: { $ne: row._id } } as never));

/** Only the Society Admin: no other role may see daily help by default. */
async function tellOffice(societyId: string, title: string, message: string, type: string, id: unknown) {
  const rows = await model<{ userId: Types.ObjectId }>('AdminGrant').find({ societyId, status: 'APPROVED', role: 'SOCIETY_ADMIN' } as never).select('userId').lean();
  await notify(rows.map(row => String(row.userId)), societyId, { title, message, type, resourceType: 'DailyHelp', resourceId: String(id) });
}
async function askApproval(row: HelperRow) {
  const label = (await flatLabels([row.flatId])).get(String(row.flatId)) ?? 'a flat';
  await tellOffice(String(row.societyId), 'Daily help awaiting approval', `${row.name} (${row.category}) was registered for ${label}.`, 'DAILY_HELP_REQUESTED', row._id);
}
const changed = () => conflict('DAILY_HELP_CHANGED', 'This record has just been changed. Reload it and try again.');
const alreadyRegistered = () => conflict('DAILY_HELP_DUPLICATE', 'A helper with this mobile number is already registered for your flat');
const suspendedError = () => conflict('DAILY_HELP_SUSPENDED', 'The society office has suspended this helper. Contact the office.');

/* -------------------------------------------------------------- residents */

const identityRules: Partial<Record<string, RegExp>> = { AADHAAR: /^\d{12}$/, PAN: /^[A-Z]{5}\d{4}[A-Z]$/ };
/** Checks the number and keeps only its last 4 characters. */
function identityOf(type: string, number: string) {
  const compact = number.toUpperCase().replace(/[\s-]/g, '');
  if (!(identityRules[type] ?? /^[A-Z0-9/]{6,20}$/).test(compact)) throw bad('INVALID_IDENTITY', 'identityNumber', 'Enter a valid document number');
  return { identityType: type, identityLast4: compact.slice(-4) };
}
/** Turns the request into stored fields: `set` holds values, `unset` names cleared ones. */
function storedFields(input: HelperChange, before?: HelperRow) {
  const set: Record<string, unknown> = {}, unset: string[] = [];
  const put = (key: string, value: unknown) => {
    if (value === undefined) return;
    if (value === null || value === '' || (Array.isArray(value) && !value.length)) unset.push(key);
    else set[key] = value;
  };
  put('name', input.fullName); put('mobileNumber', input.mobileNumber); put('address', input.address); put('emergencyContact', input.emergencyContact);
  put('workingDays', input.workingDays && weekdays.filter(value => input.workingDays!.includes(value)));
  put('preferredArrivalTime', input.preferredArrivalTime); put('preferredDepartureTime', input.preferredDepartureTime);
  const type = input.helperType ?? before?.helperType;
  if (input.helperType) { set.helperType = input.helperType; set.category = categoryOf[input.helperType]; }
  if (type === 'OTHER') {
    const work = input.otherWorkType === undefined ? before?.otherWorkType : input.otherWorkType;
    if (!work) throw bad('OTHER_WORK_REQUIRED', 'otherWorkType', 'Describe the kind of work');
    set.otherWorkType = work;
  } else if (before?.otherWorkType) unset.push('otherWorkType');
  const document = input.identityType === undefined ? before?.identityType : input.identityType;
  if (input.identityNumber) {
    if (!document) throw bad('IDENTITY_TYPE_REQUIRED', 'identityType', 'Choose the type of document');
    Object.assign(set, identityOf(document, input.identityNumber));
  } else if (input.identityType === null) unset.push('identityType', 'identityLast4');
  else if (input.identityType && input.identityType !== before?.identityType) throw bad('IDENTITY_NUMBER_REQUIRED', 'identityNumber', 'Enter the document number');
  return { set, unset };
}

export async function listHelpers(scope: FlatScope, query: z.infer<typeof dailyHelpSchemas.list>) {
  const rows = await DomesticStaff.find({ societyId: scope.societyId, flatIds: scope.flatId } as never).sort({ createdAt: -1, _id: -1 }).limit(200).lean() as unknown as HelperRow[];
  const count = (...statuses: string[]) => rows.filter(row => statuses.includes(displayStatus(row))).length;
  return { items: await helperViews(scope.societyId, rows.filter(row => !query.status || displayStatus(row) === query.status), { flatId: scope.flatId }),
    summary: { total: rows.length, approved: count('APPROVED'), pending: count('PENDING'), inactive: count('SUSPENDED', 'INACTIVE', 'REJECTED') } };
}
export async function getHelper(scope: FlatScope, id: string, canManage: boolean) {
  const view = await one(scope.societyId, await loadHelper(scope, id), scope.flatId);
  return canManage && view.editable ? view : { ...view, mobileNumber: null, identityType: null, identityLast4: null, address: null, emergencyContact: null };
}

export async function createHelper(actor: Actor, scope: FlatScope, input: HelperInput) {
  const { set } = storedFields(input);
  if (await DomesticStaff.exists({ societyId: scope.societyId, flatId: scope.flatId, mobileNumber: input.mobileNumber, $or: [{ status: 'ACTIVE' }, { approvalStatus: 'SUSPENDED' }] } as never)) throw alreadyRegistered();
  let row: HelperRow;
  try {
    row = (await DomesticStaff.create({ ...set, societyId: scope.societyId, flatId: scope.flatId, flatIds: [scope.flatId], status: 'ACTIVE', approvalStatus: 'PENDING', verificationStatus: 'UNVERIFIED',
      createdBy: actor.id, approvalHistory: [entry('REGISTERED', actor.id)] } as never) as unknown as { toObject(): HelperRow }).toObject();
  } catch (error) { throw duplicate(error) ? alreadyRegistered() : error; }
  await actor.audit('daily_help.registered', 'DailyHelp', String(row._id));
  await askApproval(row);
  return one(scope.societyId, row);
}

/** Sends an approved or rejected record back for approval. */
const resubmission = (actor: Actor) => ({ set: { approvalStatus: 'PENDING', verificationStatus: 'UNVERIFIED' }, unset: { approvedBy: 1, approvedAt: 1, rejectionReason: 1, ...noQr }, history: entry('RESUBMITTED', actor.id) });
/** The record only if nobody has changed its state since it was read. */
const unchanged = (row: HelperRow) => ({ _id: row._id, approvalStatus: row.approvalStatus ?? null, status: row.status });
async function write(filter: object, update: object) {
  try {
    const row = await DomesticStaff.findOneAndUpdate(filter as never, update as never, { returnDocument: 'after', runValidators: true }).lean() as unknown as HelperRow | null;
    if (!row) throw changed();
    return row;
  } catch (error) { throw duplicate(error) ? alreadyRegistered() : error; }
}

export async function updateHelper(actor: Actor, scope: FlatScope, id: string, input: HelperChange) {
  const before = await loadHelper(scope, id, true);
  if (before.approvalStatus === 'SUSPENDED') throw suspendedError();
  const { set, unset } = storedFields(input, before);
  const differs = (key: string) => key in set ? set[key] !== before[key as keyof HelperRow] : unset.includes(key) && before[key as keyof HelperRow] != null;
  const rejected = before.approvalStatus === 'REJECTED';
  const again = rejected || (decision(before) === 'APPROVED' && ['name', 'mobileNumber', 'helperType', 'otherWorkType', 'identityType', 'identityLast4'].some(differs));
  const retry = resubmission(actor);
  const clear = { ...Object.fromEntries(unset.map(key => [key, 1])), ...(again ? retry.unset : {}) };
  const row = await write(unchanged(before), { $set: { ...set, ...(again ? retry.set : {}), ...(rejected ? { status: 'ACTIVE' } : {}) },
    ...(Object.keys(clear).length ? { $unset: clear } : {}), ...(again ? { $push: { approvalHistory: retry.history } } : {}) });
  await actor.audit('daily_help.updated', 'DailyHelp', id, [...Object.keys(set), ...unset]);
  if (again) await askApproval(row);
  return one(scope.societyId, row);
}

export async function setHelperActive(actor: Actor, scope: FlatScope, id: string, active: boolean) {
  const before = await loadHelper(scope, id, true), status = active ? 'ACTIVE' : 'INACTIVE';
  if (before.approvalStatus === 'SUSPENDED') throw suspendedError();
  if (before.approvalStatus === 'REJECTED') throw conflict('DAILY_HELP_REJECTED', 'This helper was rejected. Edit the details to ask for approval again.');
  if (before.status === status) return one(scope.societyId, before);
  const row = await write(unchanged(before), { $set: { status }, $push: { approvalHistory: entry(active ? 'REACTIVATED_BY_RESIDENT' : 'DEACTIVATED_BY_RESIDENT', actor.id) }, ...(active ? {} : { $unset: noQr }) });
  await actor.audit(active ? 'daily_help.reactivated' : 'daily_help.deactivated', 'DailyHelp', id);
  return one(scope.societyId, row);
}

export async function saveHelperPhoto(actor: Actor, scope: FlatScope, id: string, content: Buffer) {
  const before = await loadHelper(scope, id, true);
  if (before.approvalStatus === 'SUSPENDED') throw suspendedError();
  await saveMedia('DAILY_HELP', { societyId: scope.societyId, ownerId: String(before._id), uploadedBy: actor.id }, content);
  // Whatever the state was when reading, an approval never covers a photo the office has not seen.
  const retry = resubmission(actor);
  const again = await DomesticStaff.findOneAndUpdate({ _id: before._id, ...approved } as never, { $set: retry.set, $unset: retry.unset, $push: { approvalHistory: retry.history } } as never, { returnDocument: 'after' }).lean() as unknown as HelperRow | null;
  await actor.audit('daily_help.updated', 'DailyHelp', id, ['photo']);
  if (again) await askApproval(again);
  return { id, hasPhoto: true, status: displayStatus(again ?? before) };
}
export const helperPhoto = async (scope: { societyId: string; flatId?: string }, id: string) => readMedia('DAILY_HELP', scope.societyId, String((await loadHelper(scope, id))._id));

export async function requestSuspension(actor: Actor, scope: FlatScope, id: string, why: string) {
  const before = await loadHelper(scope, id, true);
  if (before.approvalStatus === 'SUSPENDED') throw suspendedError();
  const row = await DomesticStaff.findOneAndUpdate({ _id: before._id, $or: [{ suspensionRequest: null }, { 'suspensionRequest.at': { $lt: new Date(Date.now() - 86400_000) } }] } as never,
    { $set: { suspensionRequest: { at: new Date(), by: actor.id, reason: why } } } as never, { returnDocument: 'after' }).lean() as unknown as HelperRow | null;
  if (!row) throw conflict('ALREADY_REQUESTED', 'You have already asked the society office about this helper');
  await actor.audit('daily_help.suspension_requested', 'DailyHelp', id);
  await tellOffice(scope.societyId, 'Daily help: suspension requested', `A resident asked the office to suspend ${row.name}.`, 'DAILY_HELP_SUSPENSION_REQUESTED', row._id);
  return one(scope.societyId, row);
}

/* ---------------------------------------------------------------- entry QR */

/** `MEH1.<helper>.<expiry seconds>.<signature>`. The Guard API verifies it the same way (staff.service.ts). */
export function signHelperToken(id: string, societyId: string, expiresAt: Date, key: string) {
  const payload = 'MEH1.' + id + '.' + Math.floor(+expiresAt / 1000);
  return payload + '.' + createHmac('sha256', key).update(payload + '.' + societyId).digest('base64url');
}
export async function helperQr(scope: FlatScope, id: string) {
  await loadHelper(scope, id, true);
  const row = await DomesticStaff.findById(id).select('+qrKey').lean() as unknown as HelperRow;
  const valid = displayStatus(row) === 'APPROVED' && row.qrKey && row.qrExpiresAt && +row.qrExpiresAt > Date.now();
  return { token: valid ? signHelperToken(id, scope.societyId, row.qrExpiresAt!, row.qrKey!) : null, expiresAt: valid ? iso(row.qrExpiresAt) : null };
}
export async function issueHelperQr(actor: Actor, scope: FlatScope, id: string) {
  const before = await loadHelper(scope, id, true);
  if (displayStatus(before) !== 'APPROVED') throw conflict('DAILY_HELP_NOT_APPROVED', 'A QR code is available once the society office has approved this helper');
  await write(unchanged(before), { $set: { qrKey: randomBytes(32).toString('hex'), qrExpiresAt: new Date(Math.floor(Date.now() / 1000) * 1000 + QR_DAYS * 86400_000), qrIssuedAt: new Date(), qrIssuedBy: actor.id } });
  await actor.audit('daily_help.qr_issued', 'DailyHelp', id);
  return helperQr(scope, id);
}
export async function revokeHelperQr(actor: Actor, scope: FlatScope, id: string) {
  const row = await loadHelper(scope, id, true);
  await DomesticStaff.updateOne({ _id: row._id }, { $unset: noQr } as never);
  await actor.audit('daily_help.qr_revoked', 'DailyHelp', id);
  return { token: null, expiresAt: null };
}

/* -------------------------------------------------------------- attendance */

function instants(from: string, to: string, timezone: string) {
  if (from > to) throw new HttpError(400, 'INVALID_DATE_RANGE', 'The last day cannot be before the first day');
  if ((Date.parse(to) - Date.parse(from)) / 86400_000 >= MAX_DAYS) throw new HttpError(400, 'INVALID_DATE_RANGE', 'Choose at most one year');
  return { $gte: zonedInstant(from, '00:00', timezone), $lt: zonedInstant(shiftDay(to, 1), '00:00', timezone) };
}
const visitView = (row: VisitRow, gates: Map<string, string>) => ({ id: String(row._id), inAt: row.inAt.toISOString(), outAt: iso(row.outAt), durationMinutes: row.outAt ? minutes(row, row.outAt) : null,
  status: row.open ? 'INSIDE' as const : 'COMPLETED' as const, entryGate: gates.get(String(row.gateId)) ?? null, exitGate: gates.get(String(row.checkOutGateId)) ?? null,
  entryMethod: row.entryMethod ?? null, exitMethod: row.exitMethod ?? null });
const gatesOf = (rows: VisitRow[]) => gateNames(rows.flatMap(row => [row.gateId, row.checkOutGateId].filter(Boolean)));

/** One helper's visits, newest first, with totals per day. The default period is the current month. */
export async function helperAttendance(scope: { societyId: string; flatId?: string }, id: string, query: z.infer<typeof dailyHelpSchemas.attendance>) {
  const helper = await loadHelper(scope, id), zone = await societyZone(scope.societyId), now = new Date();
  const to = query.to ?? localDay(zone), from = query.from ?? to.slice(0, 8) + '01';
  const rows = await StaffAttendance.find({ societyId: scope.societyId, inAt: instants(from, to, zone), ...visitsOf([helper._id]) } as never).sort({ inAt: -1, _id: -1 }).lean() as unknown as VisitRow[];
  const days = new Map<string, { date: string; visits: number; minutes: number }>();
  for (const row of rows) {
    const date = localDay(zone, row.inAt), total = days.get(date);
    days.set(date, { date, visits: (total?.visits ?? 0) + 1, minutes: (total?.minutes ?? 0) + minutes(row, now) });
  }
  const shown = rows.slice((query.page - 1) * query.limit, query.page * query.limit), gates = await gatesOf(shown);
  return { from, to, items: shown.map(row => visitView(row, gates)), days: [...days.values()],
    summary: { visits: rows.length, daysPresent: days.size, totalMinutes: [...days.values()].reduce((sum, item) => sum + item.minutes, 0) }, pagination: pageOf(query, rows.length) };
}

/* ---------------------------------------------------------- administrators */

async function flatsIn(societyId: string, query: { blockId?: string | undefined; flatId?: string | undefined }) {
  if (!query.blockId && !query.flatId) return null;
  return (await Flat.find({ societyId, ...(query.blockId && { blockId: query.blockId }), ...(query.flatId && { _id: query.flatId }) } as never).select('_id').lean()).map(row => row._id);
}
async function searchCondition(societyId: string, text: string) {
  const digits = text.replace(/[\s()+-]/g, ''), flats = await searchedFlats(societyId, text);
  return { $or: [{ name: new RegExp(escape(text), 'i') }, { flatIds: { $in: flats } }, ...(/^\d{3,}$/.test(digits) ? [{ mobileNumber: new RegExp(digits) }] : [])] };
}
const typeCondition = (type: typeof helperTypes[number]) => ({ $or: [{ helperType: type }, { helperType: null, category: categoryOf[type] }] });

export async function adminSummary(societyId: string) {
  const zone = await societyZone(societyId), today = localDay(zone);
  const count = (filter: object) => DomesticStaff.countDocuments({ societyId, ...filter } as never);
  const [total, pending, approvedCount, rejected, suspended, todayEntries, inside] = await Promise.all([count({}), count({ approvalStatus: 'PENDING', status: 'ACTIVE' }), count({ status: 'ACTIVE', ...approved }),
    count({ approvalStatus: 'REJECTED' }), count({ approvalStatus: 'SUSPENDED' }), StaffAttendance.countDocuments({ societyId, inAt: instants(today, today, zone) } as never), StaffAttendance.countDocuments({ societyId, open: true })]);
  return { total, pending, approved: approvedCount, rejected, suspended, todayEntries, inside };
}
export async function adminHelpers(societyId: string, query: z.infer<typeof dailyHelpSchemas.adminList>) {
  const all: object[] = [{ societyId }], zone = await societyZone(societyId), flats = await flatsIn(societyId, query);
  if (flats) all.push({ flatIds: { $in: flats } });
  if (query.helperType) all.push(typeCondition(query.helperType));
  if (query.approvalStatus) all.push(query.approvalStatus === 'APPROVED' ? approved : { approvalStatus: query.approvalStatus });
  if (query.active) all.push({ status: query.active === 'true' ? 'ACTIVE' : 'INACTIVE' });
  if (query.from || query.to) all.push({ createdAt: instants(query.from ?? shiftDay(query.to!, 1 - MAX_DAYS), query.to ?? shiftDay(query.from!, MAX_DAYS - 1), zone) });
  if (query.search) all.push(await searchCondition(societyId, query.search));
  const filter = { $and: all } as never;
  const [found, total, summary] = await Promise.all([DomesticStaff.find(filter).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    DomesticStaff.countDocuments(filter), adminSummary(societyId)]);
  const rows = found as unknown as HelperRow[];
  const [views, residents] = await Promise.all([helperViews(societyId, rows), flatResidents(societyId, rows.flatMap(flatsOf))]);
  return { items: views.map((view, index) => ({ ...view, resident: ownerOf(residents, flatsOf(rows[index]!)[0])?.name ?? null })), summary, pagination: pageOf(query, total) };
}
export async function adminHelper(societyId: string, id: string) {
  const row = await loadHelper({ societyId }, id);
  const [view, residents, people, found, blocked] = await Promise.all([one(societyId, row), flatResidents(societyId, flatsOf(row)),
    User.find({ _id: { $in: (row.approvalHistory ?? []).flatMap(item => item.by ? [item.by] : []) } }).select('fullName').lean(),
    row.mobileNumber ? DomesticStaff.find({ societyId, mobileNumber: row.mobileNumber, _id: { $ne: row._id } } as never).limit(20).lean() : [], suspendedElsewhere(row)]);
  const others = found as unknown as HelperRow[];
  const labels = await flatLabels(others.flatMap(flatsOf)), names = new Map(people.map(person => [String(person._id), person.fullName ?? null]));
  return { ...view, resident: ownerOf(residents, flatsOf(row)[0])?.name ?? null, suspendedElsewhere: blocked,
    suspensionRequest: row.suspensionRequest?.at ? { at: iso(row.suspensionRequest.at), reason: row.suspensionRequest.reason ?? null } : null,
    otherFlats: others.map(item => ({ id: String(item._id), flat: flatsOf(item).flatMap(flat => labels.get(String(flat)) ?? []).join(', ') || null, status: displayStatus(item) })),
    history: (row.approvalHistory ?? []).map(item => ({ action: item.action, at: iso(item.at), by: names.get(String(item.by)) ?? null, reason: item.reason ?? null })).reverse() };
}

type Decision = 'approve' | 'reject' | 'suspend' | 'reactivate';
const rules: Record<Decision, { from: object; set: object; unset: Record<string, 1>; action: string; title: string; text: (name: string, why?: string) => string }> = {
  approve: { from: { approvalStatus: 'PENDING', status: 'ACTIVE' }, set: { approvalStatus: 'APPROVED' }, unset: { rejectionReason: 1 }, action: 'APPROVED', title: 'Daily help approved', text: name => `${name} can now enter the society.` },
  reject: { from: { approvalStatus: 'PENDING' }, set: { approvalStatus: 'REJECTED', status: 'INACTIVE' }, unset: noQr, action: 'REJECTED', title: 'Daily help not approved', text: (name, why) => `${name} was not approved: ${why}` },
  suspend: { from: approved, set: { approvalStatus: 'SUSPENDED' }, unset: { suspensionRequest: 1, ...noQr }, action: 'SUSPENDED', title: 'Daily help suspended', text: (name, why) => `${name} can no longer enter the society: ${why}` },
  reactivate: { from: { approvalStatus: 'SUSPENDED' }, set: { approvalStatus: 'APPROVED' }, unset: { suspensionRequest: 1, rejectionReason: 1 }, action: 'REACTIVATED', title: 'Daily help reactivated', text: name => `${name}’s suspension was lifted.` },
};
export async function decideHelper(actor: Actor, id: string, what: Decision, options: { reason?: string | undefined; identityVerified?: boolean | undefined } = {}) {
  const before = await loadHelper({ societyId: actor.societyId }, id), rule = rules[what];
  if (what === 'approve' && await suspendedElsewhere(before)) throw conflict('DAILY_HELP_PERSON_SUSPENDED', 'This person is suspended in your society. Reactivate them before approving another flat.');
  const approving = what === 'approve' ? { approvedBy: actor.id, approvedAt: new Date(), ...(options.identityVerified && { verificationStatus: 'VERIFIED' }) } : {};
  // The state in the filter means that two administrators cannot both decide, and residents are told once.
  const row = await DomesticStaff.findOneAndUpdate({ _id: before._id, societyId: actor.societyId, ...rule.from } as never, { $set: { ...rule.set, ...approving, ...(options.reason && { rejectionReason: options.reason }) },
    $unset: rule.unset, $push: { approvalHistory: entry(rule.action, actor.id, options.reason) } } as never, { returnDocument: 'after', runValidators: true }).lean() as unknown as HelperRow | null;
  if (!row) throw conflict('INVALID_STATUS', `This helper cannot be ${rule.action.toLowerCase()}: the current status is ${displayStatus(before).toLowerCase()}`);
  await actor.audit('daily_help.' + rule.action.toLowerCase(), 'DailyHelp', id);
  for (const flatId of flatsOf(row)) await tellFlat(actor.societyId, flatId, rule.title, rule.text(row.name, options.reason), 'DAILY_HELP_' + rule.action, 'DailyHelp', row._id);
  return adminHelper(actor.societyId, id);
}

/* ----------------------------------------------------------------- reports */

async function reportFilter(societyId: string, query: VisitFilters) {
  const zone = await societyZone(societyId), today = localDay(zone), to = query.to ?? (query.from && query.from > today ? query.from : today), from = query.from ?? to;
  const all: object[] = [{ societyId: new Types.ObjectId(societyId) }, query.inside ? { open: true } : { inAt: instants(from, to, zone) }];
  const who: object[] = [], flats = await flatsIn(societyId, query);
  if (query.helperId) who.push({ _id: query.helperId });
  if (query.helperType) who.push(typeCondition(query.helperType));
  if (query.search) who.push(await searchCondition(societyId, query.search));
  if (flats) who.push({ flatIds: { $in: flats } });
  if (who.length) all.push(visitsOf(await DomesticStaff.distinct('_id', { societyId, $and: who } as never)));
  return { filter: { $and: all }, from, to, zone };
}
async function reportRows(societyId: string, rows: VisitRow[]) {
  const helpers = await DomesticStaff.find({ societyId, _id: { $in: rows.map(row => row.staffId) } } as never).lean() as unknown as HelperRow[];
  const byId = new Map(helpers.map(row => [String(row._id), row]));
  const places = (row: VisitRow) => { const helper = byId.get(String(row.staffId)); return row.flatIds?.length ? row.flatIds : helper ? flatsOf(helper) : []; };
  const [gates, labels, people] = await Promise.all([gatesOf(rows), flatLabels(rows.flatMap(places)),
    User.find({ _id: { $in: rows.flatMap(row => [row.checkedInBy, row.checkedOutBy].filter(value => value != null)) } }).select('fullName').lean()]);
  const names = new Map(people.map(person => [String(person._id), person.fullName ?? null]));
  return rows.map(row => {
    const helper = byId.get(String(row.staffId));
    return { ...visitView(row, gates), helperId: String(row.staffId), name: helper?.name ?? 'Unknown', category: helper?.category ?? 'Other', maskedMobile: maskMobile(helper?.mobileNumber),
      flat: places(row).flatMap(id => labels.get(String(id)) ?? []).join(', ') || null, checkedInBy: names.get(String(row.checkedInBy)) ?? null, checkedOutBy: names.get(String(row.checkedOutBy)) ?? null };
  });
}
const newest = (filter: object) => StaffAttendance.find(filter as never).sort({ inAt: -1, _id: -1 });

/** Visits of a period (today by default) with totals, and totals per day. Minutes count finished visits. */
export async function helperReport(societyId: string, query: z.infer<typeof dailyHelpSchemas.report>) {
  const { filter, from, to, zone } = await reportFilter(societyId, query);
  const [found, days] = await Promise.all([newest(filter).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    StaffAttendance.aggregate<{ _id: string; visits: number; minutes: number; inside: number; people: string[] }>([{ $match: filter as never }, { $group: {
      _id: { $dateToString: { date: '$inAt', format: '%Y-%m-%d', timezone: zone } }, visits: { $sum: 1 },
      minutes: { $sum: { $cond: [{ $ifNull: ['$outAt', false] }, { $divide: [{ $subtract: ['$outAt', '$inAt'] }, 60000] }, 0] } }, inside: { $sum: { $cond: [{ $eq: ['$open', true] }, 1, 0] } },
      people: { $addToSet: { $ifNull: ['$personKey', { $toString: '$staffId' }] } } } }, { $sort: { _id: -1 } }])]);
  const sum = (key: 'visits' | 'minutes' | 'inside') => Math.round(days.reduce((value, item) => value + item[key], 0));
  return { from, to, items: await reportRows(societyId, found as unknown as VisitRow[]), days: days.map(item => ({ date: item._id, visits: item.visits, helpers: item.people.length, minutes: Math.round(item.minutes) })),
    summary: { entries: sum('visits'), helpers: new Set(days.flatMap(item => item.people)).size, inside: sum('inside'), totalMinutes: sum('minutes') }, pagination: pageOf(query, sum('visits')) };
}
export async function helperReportExport(societyId: string, query: VisitFilters) {
  const { filter } = await reportFilter(societyId, query);
  const rows = await newest(filter).limit(EXPORT_LIMIT + 1).lean() as unknown as VisitRow[];
  return { items: await reportRows(societyId, rows.slice(0, EXPORT_LIMIT)), truncated: rows.length > EXPORT_LIMIT };
}
