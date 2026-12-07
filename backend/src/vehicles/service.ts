import { randomBytes } from 'node:crypto';
import { model, Types } from 'mongoose';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { objectId } from '../auth/schemas.js';
import { flatResidentIds, notify } from '../core/events.js';
import { FamilyMember } from '../family/models.js';
import { HttpError } from '../http.js';
import { withMedia } from '../media.js';
import { Block, Flat, SocietyMembership } from '../resident/models.js';
import { rulesOf } from '../society-settings/rules.js';
import {
  approvalStatuses, EvBooking, ownershipTypes, ParkingAssignment, ParkingSlot, policyDefaults, tagStatuses, tagTypes, Vehicle, VehiclePolicy, VehicleTag, vehicleTypes, VehicleVisit,
} from './models.js';

/*
 * Vehicle registry: registration, approval, gate history and QR/RFID tags. Shared by the Resident and Admin APIs.
 * Callers pass the society (and flat) taken from the session; every query here is scoped by it.
 */
export type Actor = { id: string; societyId: string; audit: (action: string, resourceType: string, id: string, changed?: string[]) => Promise<void> };
export type FlatScope = { societyId: string; flatId: string };
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const optional = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}<>]*$/u).nullish();
const registrationNumber = z.string().trim().min(4).max(20);
const fields = {
  vehicleType: z.enum(vehicleTypes), registrationNumber, isElectric: z.boolean().optional(), brand: optional(60), model: optional(60), colour: optional(40),
  ownershipType: z.enum(ownershipTypes).optional(), familyMemberId: objectId.nullish(), parkingPreference: optional(120), notes: optional(300),
};
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) };
const range = { from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() };
export const reason = z.strictObject({ reason: line(300) });
export const vehicleSchemas = {
  create: z.strictObject(fields), update: z.strictObject(fields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  list: z.strictObject({ status: z.enum(['ACTIVE', 'INACTIVE']).optional() }),
  history: z.strictObject({ ...paging, ...range, vehicleId: objectId.optional() }),
  search: z.strictObject({ number: z.string().trim().min(6).max(20) }),
  adminList: z.strictObject({ ...paging, approvalStatus: z.enum(approvalStatuses).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), vehicleType: z.enum(vehicleTypes).optional(),
    parking: z.enum(['ASSIGNED', 'UNASSIGNED']).optional(), location: z.string().trim().min(1).max(100).optional(), search: z.string().trim().max(60).optional() }),
  platformSearch: z.strictObject({ ...paging, search: z.string().trim().min(3).max(20) }),
  issueTag: z.strictObject({ type: z.enum(tagTypes), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,40}$/).optional(), reason: line(300).optional() })
    .refine(value => value.type === 'QR' ? !value.code : Boolean(value.code), { path: ['code'], message: 'An RFID tag needs its number; a QR code is generated' }),
  tagStatus: z.strictObject({ status: z.enum(['ACTIVE', 'INACTIVE', 'LOST']), reason: line(300).optional() }),
};
export type VehicleInput = z.infer<typeof vehicleSchemas.create>;

export const bad = (code: string, field: string, message: string) => Object.assign(new HttpError(400, code, message), { field });
export const missing = (what = 'Vehicle') => new HttpError(404, 'NOT_FOUND', what + ' unavailable');
export const conflict = (code: string, message: string) => new HttpError(409, code, message);
export const duplicate = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
export const pageOf = (query: { page: number; limit: number }, total: number) => ({ page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total });
export const iso = (value?: Date | null) => value?.toISOString() ?? null;

/* ------------------------------------------------------------------ helpers */

export async function policyOf(societyId: string) {
  const row = await VehiclePolicy.findOne({ societyId }).lean() as Record<string, unknown> | null;
  return Object.fromEntries(Object.entries(policyDefaults).map(([key, value]) => [key, row?.[key] ?? value])) as typeof policyDefaults;
}
export const compactNumber = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Matches a number however it was typed: earlier records may contain spaces or dashes. */
export const looseNumber = (compact: string, whole = false) => new RegExp((whole ? '^' : '') + compact.split('').join('[\\s-]*') + (whole ? '$' : ''), 'i');
const indian = /^(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/;
export function normalizeRegistration(value: string, format: 'IN' | 'ANY') {
  const compact = compactNumber(value);
  if (!(format === 'IN' ? indian : /^[A-Z0-9]{4,12}$/).test(compact)) {
    throw bad('INVALID_REGISTRATION', 'registrationNumber', format === 'IN' ? 'Enter a valid registration number, for example GJ01AB1234' : 'Enter a valid registration number');
  }
  return compact;
}
export async function flatLabels(ids: unknown[]) {
  const flats = await Flat.find({ _id: { $in: ids } as never }).select('flatNumber blockId').lean();
  const blocks = await Block.find({ _id: { $in: flats.map(flat => flat.blockId) } }).select('blockCode').lean();
  return new Map(flats.map(flat => {
    const code = blocks.find(block => block._id.equals(flat.blockId))?.blockCode;
    return [String(flat._id), code && !flat.flatNumber.startsWith(code + '-') ? code + '-' + flat.flatNumber : flat.flatNumber];
  }));
}
const plain = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
const spaced = (compact: string) => compact.split('').join('[^A-Z0-9]*');
/** Active flats of one society by number, with or without the block: "101", "A-101", "Tower A 101". */
export async function matchFlats(societyId: string, text: string) {
  const wanted = plain(text.replace(/\bflat\b/gi, ''));
  const blocks = wanted ? await Block.find({ societyId, status: 'ACTIVE' }).select('blockName blockCode').lean() : [];
  if (!blocks.length) return { blocks, flats: [] };
  const matches = blocks.flatMap(block => {
    const code = plain(block.blockCode);
    const aliases = new Set([code, plain(block.blockName), plain(block.blockName.trim().split(/\s+/).at(-1)!), ...['BLOCK', 'WING', 'TOWER', 'BUILDING'].map(word => word + code)]);
    const numbers = [...aliases].filter(Boolean).flatMap(alias => [...(wanted.startsWith(alias) ? [wanted.slice(alias.length)] : []), ...(wanted.endsWith(alias) && wanted !== alias ? [wanted.slice(0, -alias.length)] : [])]);
    return [...new Set(numbers)].map(number => ({ blockId: block._id, flatNumber: new RegExp('^(?:' + spaced(code) + '[^A-Z0-9]*)?' + spaced(number), 'i') }));
  });
  const flats = await Flat.find({ societyId, status: 'ACTIVE', blockId: { $in: blocks.map(block => block._id) },
    $or: [{ flatNumber: new RegExp('^(?:[A-Z]+[^A-Z0-9]*)?' + spaced(wanted), 'i') }, ...matches] } as never).select('flatNumber floorNumber blockId').limit(500).lean();
  return { blocks, flats };
}
const current = () => ({ status: 'APPROVED' as const, residentType: { $in: ['OWNER' as const, 'TENANT' as const] }, $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] });
type Occupant = { name: string; type: string };
/** Names of the current owners, then tenants, of each flat. No contact details. */
export async function flatResidents(societyId: string, flatIds: unknown[]) {
  const members = await SocietyMembership.find({ societyId, flatId: { $in: flatIds as Types.ObjectId[] }, ...current() }).select('flatId userId residentType').sort({ residentType: 1, _id: 1 }).lean();
  const people = await User.find({ _id: { $in: members.map(row => row.userId) } }).select('fullName').lean();
  const result = new Map<string, Occupant[]>();
  for (const row of members) result.set(String(row.flatId), [...(result.get(String(row.flatId)) ?? []), { name: people.find(person => person._id.equals(row.userId))?.fullName ?? 'Resident', type: row.residentType }]);
  return result;
}
export const ownerOf = (residents: Map<string, Occupant[]>, flatId: unknown) => {
  const people = residents.get(String(flatId)) ?? [], owners = people.filter(person => person.type === 'OWNER'), shown = owners.length ? owners : people;
  return shown.length ? { name: shown.map(person => person.name).join(', '), type: shown[0]!.type } : null;
};
/** Flats whose number, owner or tenant matches what an administrator typed. */
export async function searchedFlats(societyId: string, text: string) {
  const { flats } = await matchFlats(societyId, text);
  const people = await User.find({ _id: { $in: await SocietyMembership.distinct('userId', { societyId, ...current() }) }, fullName: new RegExp(text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).select('_id').lean();
  const homes = await SocietyMembership.distinct('flatId', { societyId, ...current(), userId: { $in: people.map(row => row._id) } });
  return [...flats.map(row => row._id), ...homes] as Types.ObjectId[];
}
/** The gate and grant models are registered by each API itself. */
export async function gateNames(ids: unknown[]) {
  const rows = await model<{ name: string }>('Gate').find({ _id: { $in: ids } as never }).select('name').lean();
  return new Map(rows.map(row => [String(row._id), row.name]));
}
export async function societyAdmins(societyId: string) {
  const rows = await model<{ userId: Types.ObjectId }>('AdminGrant').find({ societyId, status: 'APPROVED', role: { $in: ['SOCIETY_ADMIN', 'SOCIETY_MANAGER'] } } as never).select('userId').lean();
  return rows.map(row => String(row.userId));
}
export const tellFlat = async (societyId: string, flatId: unknown, title: string, message: string, type: string, resourceType: string, resourceId: unknown) =>
  notify(await flatResidentIds(societyId, String(flatId)), societyId, { title, message, type, resourceType, resourceId: String(resourceId) });
export const tellAdmins = async (societyId: string, title: string, message: string, type: string, resourceType: string, resourceId: unknown) =>
  notify(await societyAdmins(societyId), societyId, { title, message, type, resourceType, resourceId: String(resourceId) });

type HistoryRow = { action: string; at: Date; by?: unknown; reason?: string | null };
export type VehicleRow = { _id: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; registrationNumber: string; status: string; approvalStatus?: string | null; approvalHistory?: HistoryRow[] | null;
  decisionReason?: string | null; familyMemberId?: Types.ObjectId | null; vehicleType?: string | null; isElectric?: boolean | null; brand?: string | null; model?: string | null; colour?: string | null;
  ownershipType?: string | null; parkingPreference?: string | null; notes?: string | null; createdAt?: Date };
/** The one status people see. A vehicle may use parking and the gate only when it is APPROVED. */
export const displayStatus = (row: Pick<VehicleRow, 'status' | 'approvalStatus'>) =>
  row.approvalStatus === 'REJECTED' || row.approvalStatus === 'BLOCKED' ? row.approvalStatus : row.status !== 'ACTIVE' ? 'INACTIVE' : row.approvalStatus ?? 'APPROVED';
export const alive = { deletedAt: { $exists: false } };

const nullable = z.string().nullable();
export const vehicleOut = z.object({ id: z.string(), registrationNumber: z.string(), vehicleType: nullable, isElectric: z.boolean(), brand: nullable, model: nullable, colour: nullable, ownershipType: nullable,
  familyMember: z.object({ id: z.string(), fullName: z.string() }).nullable(), parkingPreference: nullable, notes: nullable, flatId: z.string(), flat: nullable, status: z.string(), approvalStatus: z.string(),
  displayStatus: z.string(), decisionReason: nullable, hasPhoto: z.boolean(), parkingSlot: z.object({ id: z.string(), name: z.string(), location: nullable }).nullable(), createdAt: nullable });

export async function vehicleViews(rows: VehicleRow[]) {
  const ids = rows.map(row => row._id);
  const [labels, photos, parking, family] = await Promise.all([flatLabels(rows.map(row => row.flatId)), withMedia('VEHICLE', ids), ParkingAssignment.find({ vehicleId: { $in: ids }, status: 'ACTIVE' }).lean(),
    FamilyMember.find({ _id: { $in: rows.flatMap(row => row.familyMemberId ? [row.familyMemberId] : []) } }).select('fullName').lean()]);
  const slots = await ParkingSlot.find({ _id: { $in: parking.map(row => row.slotId) } }).select('name location').lean();
  return rows.map(row => {
    const held = parking.find(item => item.vehicleId.equals(row._id));
    const slot = held && slots.find(item => item._id.equals(held.slotId));
    const person = row.familyMemberId && family.find(item => item._id.equals(row.familyMemberId!));
    return { id: String(row._id), registrationNumber: row.registrationNumber, vehicleType: row.vehicleType ?? null, isElectric: Boolean(row.isElectric), brand: row.brand ?? null, model: row.model ?? null,
      colour: row.colour ?? null, ownershipType: row.ownershipType ?? null, familyMember: person ? { id: String(person._id), fullName: person.fullName } : null, parkingPreference: row.parkingPreference ?? null,
      notes: row.notes ?? null, flatId: String(row.flatId), flat: labels.get(String(row.flatId)) ?? null, status: row.status, approvalStatus: row.approvalStatus ?? 'APPROVED', displayStatus: displayStatus(row),
      decisionReason: row.decisionReason ?? null, hasPhoto: photos.has(String(row._id)), parkingSlot: slot ? { id: String(slot._id), name: slot.name, location: slot.location ?? null } : null, createdAt: iso(row.createdAt) };
  });
}
export const vehicleView = async (row: VehicleRow) => (await vehicleViews([row]))[0]!;
export async function loadVehicle(scope: { societyId: string; flatId?: string }, id: string) {
  const row = await Vehicle.findOne({ ...scope, _id: objectId.parse(id), ...alive } as never).lean();
  if (!row) throw missing();
  return row as unknown as VehicleRow;
}
const entry = (action: string, by: string, why?: string) => ({ action, at: new Date(), by, ...(why && { reason: why }) });

/* ----------------------------------------------------------------- residents */

async function assertFree(societyId: string, number: string, exceptId?: unknown) {
  const other = await Vehicle.exists({ societyId, status: 'ACTIVE', ...alive, registrationNumber: looseNumber(number, true), ...(exceptId ? { _id: { $ne: exceptId } } : {}) } as never);
  if (other) throw conflict('VEHICLE_ALREADY_REGISTERED', 'A vehicle with this registration number is already registered in your society');
}
const taken = (error: unknown) => duplicate(error) ? conflict('VEHICLE_ALREADY_REGISTERED', 'A vehicle with this registration number is already registered in your society') : error;
async function checkFamily(scope: FlatScope, id?: string | null) {
  if (id && !await FamilyMember.exists({ _id: id, societyId: scope.societyId, flatId: scope.flatId, status: 'ACTIVE' })) throw bad('FAMILY_MEMBER_NOT_FOUND', 'familyMemberId', 'Choose a family member of your flat');
}
const requestApproval = (societyId: string, row: { _id: unknown; registrationNumber: string }, flat: string) =>
  tellAdmins(societyId, 'Vehicle approval needed', row.registrationNumber + ' of flat ' + flat + ' is waiting for approval.', 'VEHICLE_APPROVAL_REQUESTED', 'Vehicle', row._id);

export async function listVehicles(scope: FlatScope, query: { status?: string }) {
  const rows = await Vehicle.find({ ...scope, ...alive, ...(query.status && { status: query.status }) } as never).sort({ createdAt: 1 }).lean();
  return vehicleViews(rows as unknown as VehicleRow[]);
}
const typeNames: Record<string, string> = { TWO_WHEELER: 'two-wheelers', FOUR_WHEELER: 'four-wheelers' };
/** Counts only when something is added: vehicles registered before the limit was lowered stay. */
async function checkFlatLimit(scope: FlatScope, policy: typeof policyDefaults, type?: string | null, exceptId?: unknown) {
  const limit = type === 'TWO_WHEELER' ? policy.maxTwoWheelersPerFlat : type === 'FOUR_WHEELER' ? policy.maxFourWheelersPerFlat : null;
  if (limit === null) return;
  const held = await Vehicle.countDocuments({ societyId: scope.societyId, flatId: scope.flatId, vehicleType: type, status: 'ACTIVE', approvalStatus: { $ne: 'REJECTED' }, ...alive, ...(exceptId ? { _id: { $ne: exceptId } } : {}) } as never);
  if (held >= limit) throw conflict('FLAT_LIMIT_REACHED', 'Your society allows up to ' + limit + ' ' + typeNames[type!] + ' per flat');
}
const MAX_VEHICLES = 20;
export async function createVehicle(actor: Actor, scope: FlatScope & { blockId: string; flat: string }, input: VehicleInput) {
  const [policy, rules] = await Promise.all([policyOf(scope.societyId), rulesOf(scope.societyId)]);
  if (!rules.vehicles.registrationEnabled) throw new HttpError(403, 'VEHICLE_REGISTRATION_DISABLED', 'Your society has switched vehicle registration off');
  const number = normalizeRegistration(input.registrationNumber, policy.registrationFormat);
  await checkFlatLimit(scope, policy, input.vehicleType);
  if (await Vehicle.countDocuments({ societyId: scope.societyId, flatId: scope.flatId, ...alive } as never) >= MAX_VEHICLES) throw conflict('TOO_MANY_VEHICLES', 'A flat can list at most ' + MAX_VEHICLES + ' vehicles');
  await Promise.all([assertFree(scope.societyId, number), checkFamily(scope, input.familyMemberId)]);
  const details = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null && value !== undefined && value !== ''));
  const approvalStatus = policy.approvalRequired ? 'PENDING' : 'APPROVED';
  const row = new Vehicle({ ...details, registrationNumber: number, societyId: scope.societyId, blockId: scope.blockId, flatId: scope.flatId, primaryMemberId: actor.id, createdBy: actor.id, status: 'ACTIVE',
    approvalStatus, approvalHistory: [entry(policy.approvalRequired ? 'REQUESTED' : 'AUTO_APPROVED', actor.id)] });
  try { await row.save(); } catch (error) { throw taken(error); }
  await actor.audit('vehicle.added', 'Vehicle', String(row._id));
  if (policy.approvalRequired) await requestApproval(scope.societyId, row, scope.flat);
  return vehicleView(row.toObject() as unknown as VehicleRow);
}
/** Changing what identifies the vehicle (number, type), or editing a rejected one, asks for approval again and frees its slot and tags. */
export async function updateVehicle(actor: Actor, scope: FlatScope & { flat: string }, id: string, input: Partial<VehicleInput>) {
  const row = await loadVehicle({ societyId: scope.societyId, flatId: scope.flatId }, id);
  if (row.approvalStatus === 'BLOCKED') throw conflict('VEHICLE_BLOCKED', 'This vehicle is blocked. Contact your society office.');
  const policy = await policyOf(scope.societyId);
  const number = input.registrationNumber === undefined ? undefined : normalizeRegistration(input.registrationNumber, policy.registrationFormat);
  const renamed = number !== undefined && number !== compactNumber(row.registrationNumber);
  const retyped = input.vehicleType !== undefined && input.vehicleType !== row.vehicleType && Boolean(row.vehicleType);
  const again = renamed || retyped || row.approvalStatus === 'REJECTED';
  if (retyped || row.approvalStatus === 'REJECTED') await checkFlatLimit(scope, policy, input.vehicleType ?? row.vehicleType, row._id);
  const status = row.approvalStatus === 'REJECTED' ? 'ACTIVE' : row.status;
  if (number && status === 'ACTIVE' && again) await assertFree(scope.societyId, number, row._id);
  else if (again && status === 'ACTIVE') await assertFree(scope.societyId, compactNumber(row.registrationNumber), row._id);
  await checkFamily(scope, input.familyMemberId);
  const set: Record<string, unknown> = {}, unset: Record<string, 1> = {};
  for (const [key, value] of Object.entries(input)) { if (value === null || value === '') unset[key] = 1; else if (value !== undefined) set[key] = value; }
  if (number) set.registrationNumber = number;
  if (again) { Object.assign(set, { status, approvalStatus: policy.approvalRequired ? 'PENDING' : 'APPROVED' }); unset.decisionReason = 1; }
  try {
    await Vehicle.updateOne({ _id: row._id, ...scopeOf(scope) } as never, { $set: set, ...(Object.keys(unset).length && { $unset: unset }),
      ...(again && { $push: { approvalHistory: entry(policy.approvalRequired ? 'REQUESTED' : 'AUTO_APPROVED', actor.id) } }) } as never, { runValidators: true });
  } catch (error) { throw taken(error); }
  if (renamed || retyped) await withdraw(actor, row, 'Vehicle details changed');
  await actor.audit('vehicle.updated', 'Vehicle', id, Object.keys(input));
  const saved = await loadVehicle({ societyId: scope.societyId }, id);
  if (again && policy.approvalRequired) await requestApproval(scope.societyId, saved, scope.flat);
  return vehicleView(saved);
}
const scopeOf = (scope: FlatScope) => ({ societyId: scope.societyId, flatId: scope.flatId });

/** Frees what an unusable vehicle holds: its parking slot, its active tags and its future charging bookings. */
async function withdraw(actor: Actor, row: VehicleRow, why: string, tags = true) {
  const now = new Date();
  await ParkingAssignment.updateMany({ vehicleId: row._id, status: 'ACTIVE' }, { $set: { status: 'RELEASED', endsAt: now, releasedBy: actor.id, releaseReason: why } });
  if (tags) await VehicleTag.updateMany({ vehicleId: row._id, status: 'ACTIVE' }, { $set: { status: 'INACTIVE' }, $push: { history: entry('INACTIVE', actor.id, why) } });
  await EvBooking.updateMany({ vehicleId: row._id, status: 'BOOKED', startsAt: { $gt: now } }, { $set: { status: 'CANCELLED' }, $unset: { slotKeys: 1 } });
}
export async function setVehicleActive(actor: Actor, scope: FlatScope, id: string, active: boolean) {
  const row = await loadVehicle(scopeOf(scope), id);
  if (active && row.approvalStatus === 'REJECTED') throw conflict('VEHICLE_REJECTED', 'Edit the vehicle and submit it for approval again');
  if (active && row.approvalStatus === 'BLOCKED') throw conflict('VEHICLE_BLOCKED', 'This vehicle is blocked. Contact your society office.');
  if ((row.status === 'ACTIVE') !== active) {
    if (active) await assertFree(scope.societyId, compactNumber(row.registrationNumber), row._id);
    try { await Vehicle.updateOne({ _id: row._id, ...scopeOf(scope) } as never, { $set: { status: active ? 'ACTIVE' : 'INACTIVE' } }); } catch (error) { throw taken(error); }
    if (!active) await withdraw(actor, row, 'Vehicle deactivated');
    await actor.audit(active ? 'vehicle.activated' : 'vehicle.deactivated', 'Vehicle', id, ['status']);
  }
  return vehicleView(await loadVehicle(scopeOf(scope), id));
}
/** Soft delete. The number is moved aside so it can be registered again; visits and approvals keep pointing at this record. */
export async function removeVehicle(actor: Actor, scope: FlatScope, id: string) {
  const row = await loadVehicle(scopeOf(scope), id);
  if (row.approvalStatus === 'BLOCKED') throw conflict('VEHICLE_BLOCKED', 'This vehicle is blocked. Contact your society office.');
  await Vehicle.updateOne({ _id: row._id, ...scopeOf(scope) } as never, { $set: { status: 'INACTIVE', deletedAt: new Date(), removedRegistration: row.registrationNumber, registrationNumber: 'REMOVED-' + String(row._id).toUpperCase() } });
  await withdraw(actor, row, 'Vehicle removed');
  await actor.audit('vehicle.removed', 'Vehicle', id);
  return { id, removed: true as const };
}

const visitOut = z.object({ id: z.string(), vehicleId: nullable, vehicleNumber: z.string(), status: z.string(), entryAt: nullable, exitAt: nullable, entryGate: nullable, exitGate: nullable, entryMethod: z.string(), guard: nullable });
export const vehicleOutputs = { one: vehicleOut, list: z.object({ items: z.array(vehicleOut), canManage: z.boolean() }), visits: z.object({ items: z.array(visitOut), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), hasMore: z.boolean() }) }) };
export async function vehicleHistory(scope: { societyId: string; flatId?: string }, query: z.infer<typeof vehicleSchemas.history>, showGuard: boolean) {
  const own = await Vehicle.distinct('_id', { ...scope, ...(query.vehicleId && { _id: query.vehicleId }) } as never);
  // A vehicle that changed hands keeps its earlier movements private to the flat they belonged to.
  const filter = { ...scope, residentVehicleId: { $in: own }, ...((query.from || query.to) && { entryAt: { ...(query.from && { $gte: new Date(query.from) }), ...(query.to && { $lt: new Date(query.to) }) } }) };
  const [rows, total] = await Promise.all([VehicleVisit.find(filter as never).sort({ entryAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), VehicleVisit.countDocuments(filter as never)]);
  const [gates, guards] = await Promise.all([gateNames(rows.flatMap(row => [row.gateId, row.exitGateId].filter(Boolean))), showGuard ? User.find({ _id: { $in: rows.map(row => row.createdBy) } as never }).select('fullName').lean() : []]);
  return { items: rows.map(row => ({ id: String(row._id), vehicleId: row.residentVehicleId ? String(row.residentVehicleId) : null, vehicleNumber: row.vehicleNumber ?? '', status: row.status ?? '', entryAt: iso(row.entryAt), exitAt: iso(row.exitAt),
    entryGate: gates.get(String(row.gateId)) ?? null, exitGate: row.exitGateId ? gates.get(String(row.exitGateId)) ?? null : null, entryMethod: row.entryMethod ?? 'MANUAL',
    guard: guards.find(user => String(user._id) === String(row.createdBy))?.fullName ?? null })), pagination: pageOf(query, total) };
}
/** "Whose car is blocking me?" Needs the whole number and answers with the flat only: no name, no contact. */
export async function residentLookup(societyId: string, number: string) {
  const row = await Vehicle.findOne({ societyId, status: 'ACTIVE', ...alive, approvalStatus: { $in: [null, 'APPROVED'] }, registrationNumber: looseNumber(compactNumber(number), true) } as never).lean() as unknown as VehicleRow | null;
  return row ? { registered: true, flat: (await flatLabels([row.flatId])).get(String(row.flatId)) ?? null, vehicleType: row.vehicleType ?? null, colour: row.colour ?? null } : { registered: false, flat: null, vehicleType: null, colour: null };
}

/* ------------------------------------------------------------------ approval */

const decisions = {
  approve: { from: ['PENDING'], set: { approvalStatus: 'APPROVED', status: 'ACTIVE' }, action: 'APPROVED', title: 'Vehicle approved', text: 'was approved.', type: 'VEHICLE_APPROVED' },
  reject: { from: ['PENDING'], set: { approvalStatus: 'REJECTED', status: 'INACTIVE' }, action: 'REJECTED', title: 'Vehicle not approved', text: 'was not approved', type: 'VEHICLE_REJECTED' },
  block: { from: ['PENDING', 'APPROVED', null], set: { approvalStatus: 'BLOCKED' }, action: 'BLOCKED', title: 'Vehicle blocked', text: 'was blocked', type: 'VEHICLE_BLOCKED' },
  unblock: { from: ['BLOCKED'], set: { approvalStatus: 'APPROVED' }, action: 'UNBLOCKED', title: 'Vehicle unblocked', text: 'is allowed again.', type: 'VEHICLE_UNBLOCKED' },
} as const;
export type Decision = keyof typeof decisions;
export async function decideVehicle(actor: Actor, id: string, kind: Decision, why?: string) {
  const step = decisions[kind];
  const before = await loadVehicle({ societyId: actor.societyId }, id);
  // Claiming the state in the filter makes simultaneous decisions safe: only one of them applies.
  if (kind === 'approve') await assertFree(actor.societyId, compactNumber(before.registrationNumber), before._id);
  let changed;
  try {
    changed = await Vehicle.updateOne({ _id: before._id, societyId: actor.societyId, ...alive, approvalStatus: { $in: [...step.from] } } as never, { $set: { ...step.set, ...(why && { decisionReason: why }) }, ...(!why && { $unset: { decisionReason: 1 } }),
      $push: { approvalHistory: entry(step.action, actor.id, why) } } as never);
  } catch (error) { throw taken(error); }
  if (!changed.modifiedCount) throw conflict('INVALID_STATUS', 'The vehicle is ' + displayStatus(before).toLowerCase() + ' and cannot be changed this way');
  if (kind === 'reject' || kind === 'block') await withdraw(actor, before, 'Vehicle ' + step.action.toLowerCase(), kind === 'block');
  await actor.audit('vehicle.' + step.action.toLowerCase(), 'Vehicle', id, ['approvalStatus']);
  await tellFlat(actor.societyId, before.flatId, step.title, before.registrationNumber + ' ' + step.text + (why ? ': ' + why : ''), step.type, 'Vehicle', id);
  return adminVehicle(actor.societyId, id);
}

/* ------------------------------------------------------------ administrators */

/** Basements and other levels that have slots, for the filters. */
export const slotLocations = async (societyId: string) => (await ParkingSlot.distinct('location', { societyId })).filter((name): name is string => Boolean(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
export async function adminVehicles(societyId: string, query: z.infer<typeof vehicleSchemas.adminList>) {
  const term = compactNumber(query.search ?? '');
  const flats = query.search ? await searchedFlats(societyId, query.search) : [];
  const slots = query.location ? await ParkingSlot.distinct('_id', { societyId, location: query.location }) : undefined;
  const parked = query.parking || slots ? await ParkingAssignment.distinct('vehicleId', { societyId, status: 'ACTIVE', ...(slots && query.parking !== 'UNASSIGNED' && { slotId: { $in: slots } }) } as never) : [];
  const filter = { societyId, ...alive, ...(query.approvalStatus && { approvalStatus: query.approvalStatus === 'APPROVED' ? { $in: [null, 'APPROVED'] } : query.approvalStatus }), ...(query.status && { status: query.status }),
    ...(query.vehicleType && { vehicleType: query.vehicleType }), ...(query.search && { $or: [...(term ? [{ registrationNumber: looseNumber(term) }] : []), { flatId: { $in: flats } }] }),
    ...(query.parking === 'UNASSIGNED' ? { _id: { $nin: parked } } : query.parking || slots ? { _id: { $in: parked } } : {}) };
  const [rows, total, pending, places] = await Promise.all([Vehicle.find(filter as never).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), Vehicle.countDocuments(filter as never),
    Vehicle.countDocuments({ societyId, ...alive, approvalStatus: 'PENDING' } as never), slotLocations(societyId)]);
  const [views, residents] = await Promise.all([vehicleViews(rows as unknown as VehicleRow[]), flatResidents(societyId, rows.map(row => row.flatId))]);
  return { items: views.map(view => ({ ...view, owner: ownerOf(residents, view.flatId) })), pendingCount: pending, locations: places, pagination: pageOf(query, total) };
}
const historyView = (rows: HistoryRow[] | null | undefined, names: Map<string, string>) => (rows ?? []).map(row => ({ action: row.action, at: row.at.toISOString(), by: row.by ? names.get(String(row.by)) ?? null : null, reason: row.reason ?? null }));
export async function namesOf(ids: unknown[]) {
  const rows = await User.find({ _id: { $in: ids } as never }).select('fullName').lean();
  return new Map(rows.map(row => [String(row._id), row.fullName ?? '']));
}
export async function adminVehicle(societyId: string, id: string) {
  const row = await loadVehicle({ societyId }, id);
  const [view, residents, tags, visits, names] = await Promise.all([vehicleView(row), flatResidents(societyId, [row.flatId]), listTags({ societyId }, id), vehicleHistory({ societyId }, { page: 1, limit: 10, vehicleId: id }, true),
    namesOf((row.approvalHistory ?? []).map(item => item.by))]);
  return { ...view, owner: ownerOf(residents, row.flatId), approvalHistory: historyView(row.approvalHistory, names), tags, visits: visits.items };
}
/** Platform operators only. Returns no resident names or contacts. */
export async function platformVehicles(query: z.infer<typeof vehicleSchemas.platformSearch>) {
  const term = compactNumber(query.search);
  if (term.length < 3) throw bad('QUERY_TOO_SHORT', 'search', 'Enter at least 3 letters or digits of the number');
  const filter = { ...alive, registrationNumber: looseNumber(term) };
  const [rows, total] = await Promise.all([Vehicle.find(filter as never).sort({ registrationNumber: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), Vehicle.countDocuments(filter as never)]);
  const list = rows as unknown as VehicleRow[];
  const [labels, societies] = await Promise.all([flatLabels(list.map(row => row.flatId)), model<{ name: string }>('Society').find({ _id: { $in: list.map(row => row.societyId) } } as never).select('name').lean()]);
  return { items: list.map(row => ({ id: String(row._id), registrationNumber: row.registrationNumber, society: societies.find(item => String(item._id) === String(row.societyId))?.name ?? null, flat: labels.get(String(row.flatId)) ?? null,
    vehicleType: row.vehicleType ?? null, displayStatus: displayStatus(row) })), pagination: pageOf(query, total) };
}

/* ---------------------------------------------------------------- QR and RFID */

export const tagOut = z.object({ id: z.string(), type: z.string(), code: z.string(), status: z.string(), createdAt: nullable, history: z.array(z.object({ action: z.string(), at: z.string(), reason: nullable })) });
type TagRow = { _id: unknown; type: string; code: string; status: string; createdAt?: Date; history: HistoryRow[] };
const tagView = (row: TagRow) => ({ id: String(row._id), type: row.type, code: row.code, status: row.status, createdAt: iso(row.createdAt), history: row.history.map(item => ({ action: item.action, at: item.at.toISOString(), reason: item.reason ?? null })) });
export async function listTags(scope: { societyId: string; flatId?: string }, vehicleId: string) {
  const row = await loadVehicle(scope, vehicleId);
  return (await VehicleTag.find({ vehicleId: row._id, societyId: scope.societyId }).sort({ _id: -1 }).lean()).map(tag => tagView(tag as unknown as TagRow));
}
/** Issues a tag and retires the one it replaces, so a vehicle has at most one active QR code and one active RFID tag. */
export async function issueTag(actor: Actor, scope: { societyId: string; flatId?: string }, vehicleId: string, input: z.infer<typeof vehicleSchemas.issueTag>) {
  const row = await loadVehicle(scope, vehicleId);
  if (displayStatus(row) !== 'APPROVED') throw conflict('VEHICLE_NOT_APPROVED', 'Only an approved, active vehicle can get a tag');
  const code = input.type === 'QR' ? 'MYEV-' + randomBytes(18).toString('base64url') : input.code!;
  if (await VehicleTag.exists({ societyId: scope.societyId, code })) throw conflict('TAG_IN_USE', 'This tag number was already issued');
  await VehicleTag.updateMany({ vehicleId: row._id, type: input.type, status: { $in: ['ACTIVE', 'INACTIVE'] } }, { $set: { status: 'REPLACED' }, $push: { history: entry('REPLACED', actor.id, input.reason) } });
  let tag;
  try { tag = await VehicleTag.create({ societyId: scope.societyId, vehicleId: row._id, type: input.type, code, status: 'ACTIVE', issuedBy: actor.id, history: [entry('ISSUED', actor.id, input.reason)] }); }
  catch (error) { if (duplicate(error)) throw conflict('TAG_IN_USE', 'This tag was already issued. Try again.'); throw error; }
  await actor.audit('vehicle.tag.issued', 'VehicleTag', String(tag._id));
  await tellFlat(scope.societyId, row.flatId, input.type === 'QR' ? 'Vehicle QR code issued' : 'RFID tag issued', 'A new ' + input.type + ' tag was issued for ' + row.registrationNumber + '.', 'VEHICLE_TAG_CHANGED', 'Vehicle', row._id);
  return tagView(tag.toObject() as unknown as TagRow);
}
export async function setTagStatus(actor: Actor, scope: { societyId: string; flatId?: string }, tagId: string, input: { status: typeof tagStatuses[number]; reason?: string }) {
  const tag = await VehicleTag.findOne({ _id: objectId.parse(tagId), societyId: scope.societyId }).lean();
  if (!tag) throw missing('Tag');
  const vehicle = await loadVehicle(scope, String(tag.vehicleId));
  if (tag.status === 'REPLACED') throw conflict('TAG_REPLACED', 'This tag was replaced');
  if (tag.status === 'LOST' && input.status === 'ACTIVE' && scope.flatId) throw conflict('TAG_LOST', 'Ask the society office to restore a tag that was reported lost');
  if (input.status === 'ACTIVE' && displayStatus(vehicle) !== 'APPROVED') throw conflict('VEHICLE_NOT_APPROVED', 'Only an approved, active vehicle can have an active tag');
  try {
    const changed = await VehicleTag.updateOne({ _id: tag._id, status: { $nin: [input.status, 'REPLACED'] } }, { $set: { status: input.status }, $push: { history: entry(input.status, actor.id, input.reason) } });
    if (changed.modifiedCount) {
      await actor.audit('vehicle.tag.' + input.status.toLowerCase(), 'VehicleTag', String(tag._id), ['status']);
      await tellFlat(scope.societyId, vehicle.flatId, 'Vehicle tag updated', 'The ' + tag.type + ' tag of ' + vehicle.registrationNumber + ' is now ' + input.status.toLowerCase() + '.', 'VEHICLE_TAG_CHANGED', 'Vehicle', vehicle._id);
      if (input.status === 'LOST') await tellAdmins(scope.societyId, 'Vehicle tag lost', 'The ' + tag.type + ' tag of ' + vehicle.registrationNumber + ' was reported lost.', 'VEHICLE_TAG_LOST', 'Vehicle', vehicle._id);
    }
  } catch (error) { if (duplicate(error)) throw conflict('TAG_IN_USE', 'The vehicle already has another active tag of this type'); throw error; }
  return tagView(await VehicleTag.findById(tag._id).lean() as unknown as TagRow);
}
