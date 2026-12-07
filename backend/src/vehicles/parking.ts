import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { flatResidentIds, notify } from '../core/events.js';
import { saveMedia, withMedia } from '../media.js';
import { Block, Flat } from '../resident/models.js';
import { rulesOf } from '../society-settings/rules.js';
import { ParkingAssignment, ParkingSlot, ParkingViolation, slotCategories, Vehicle, VehiclePolicy, VehicleVisit, violationStatuses } from './models.js';
import {
  alive, bad, compactNumber, conflict, displayStatus, duplicate, flatLabels, flatResidents, iso, loadVehicle, looseNumber, matchFlats, missing, ownerOf, searchedFlats, slotLocations, namesOf, pageOf, policyOf, societyAdmins, tellAdmins, tellFlat, type Actor,
} from './service.js';

/* Parking slots, allocation, occupancy report, society policy and parking violations. */
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const note = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}<>]*$/u);
const longText = (max: number) => z.string().trim().min(3).max(max).regex(/^(?:[^\p{Cc}<>]|[\t\n\r])+$/u);
const paging = { page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const slotFields = {
  name: line(60), location: note(100), visitor: z.boolean(), blockId: objectId.nullable(), flatId: objectId.nullable(), category: z.enum(slotCategories),
  capacity: z.number().int().min(1).max(50), evCompatible: z.boolean(), remarks: note(300), status: z.enum(['ACTIVE', 'INACTIVE']),
};
export const parkingSchemas = {
  slotList: z.strictObject({ ...paging, availability: z.enum(['AVAILABLE', 'OCCUPIED']).optional(), category: z.enum(slotCategories).optional(), location: z.string().trim().min(1).max(100).optional(), search: z.string().trim().max(60).optional() }),
  slotCreate: z.strictObject(slotFields).partial().required({ name: true }),
  slotUpdate: z.strictObject(slotFields).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  assign: z.strictObject({ vehicleId: objectId, remarks: note(300).optional() }),
  release: z.strictObject({ vehicleId: objectId.optional(), reason: note(300).optional() }),
  policy: z.strictObject({ approvalRequired: z.boolean(), registrationFormat: z.enum(['IN', 'ANY']), maxTwoWheelersPerFlat: z.number().int().min(0).max(20).nullable(), maxFourWheelersPerFlat: z.number().int().min(0).max(20).nullable(),
    guardOverrideAllowed: z.boolean(), showGuardToResident: z.boolean(), evChargingEnabled: z.boolean() }).partial().refine(value => Object.keys(value).length > 0, 'Provide at least one change'),
  violation: z.strictObject({ vehicleNumber: z.string().trim().min(4).max(20).optional(), reportedFlatId: objectId.optional(), location: line(120), description: longText(1000) }),
  flatSearch: z.strictObject({ q: z.string().trim().min(1).max(60), limit: z.coerce.number().int().min(1).max(50).default(20) }),
  violationList: z.strictObject({ ...paging, status: z.enum(violationStatuses).optional() }),
  violationAssign: z.strictObject({ assigneeId: objectId }),
  violationClose: z.strictObject({ resolution: line(500) }),
};

/* -------------------------------------------------------------------- slots */

type SlotRow = { _id: Types.ObjectId; name: string; visitor: boolean; status: string; location?: string | null; blockId?: Types.ObjectId | null; flatId?: Types.ObjectId | null; category?: string | null;
  capacity?: number | null; evCompatible?: boolean | null; remarks?: string | null };
async function slotViews(societyId: string, rows: SlotRow[]) {
  const active = await ParkingAssignment.find({ slotId: { $in: rows.map(row => row._id) }, status: 'ACTIVE' }).lean();
  const flatIds = [...active.map(row => row.flatId), ...rows.flatMap(row => row.flatId ? [row.flatId] : [])];
  const [residents, vehicles, labels, blocks] = await Promise.all([flatResidents(societyId, flatIds), Vehicle.find({ _id: { $in: active.map(row => row.vehicleId) } }).select('registrationNumber').lean(),
    flatLabels(flatIds), Block.find({ _id: { $in: rows.flatMap(row => row.blockId ? [row.blockId] : []) } }).select('blockName').lean()]);
  return rows.map(row => {
    const held = active.filter(item => item.slotId.equals(row._id));
    const capacity = row.capacity ?? 1;
    return { id: String(row._id), name: row.name, location: row.location ?? null, visitor: row.visitor, status: row.status, category: row.category ?? 'ANY', capacity, evCompatible: Boolean(row.evCompatible), remarks: row.remarks ?? null,
      blockId: row.blockId ? String(row.blockId) : null, block: row.blockId ? blocks.find(item => item._id.equals(row.blockId!))?.blockName ?? null : null, flatId: row.flatId ? String(row.flatId) : null, flat: row.flatId ? labels.get(String(row.flatId)) ?? null : null,
      owner: row.flatId ? ownerOf(residents, row.flatId) : null, available: row.status === 'ACTIVE' && !row.visitor ? Math.max(0, capacity - held.length) : 0,
      vehicles: held.map(item => ({ vehicleId: String(item.vehicleId), registrationNumber: vehicles.find(vehicle => vehicle._id.equals(item.vehicleId))?.registrationNumber ?? '', flat: labels.get(String(item.flatId)) ?? null, owner: ownerOf(residents, item.flatId),
        since: item.startsAt.toISOString(), remarks: item.remarks ?? null })) };
  });
}
async function loadSlot(societyId: string, id: string) {
  const row = await ParkingSlot.findOne({ _id: objectId.parse(id), societyId }).lean();
  if (!row) throw missing('Parking slot');
  return row as unknown as SlotRow;
}
const oneSlot = async (societyId: string, id: string) => (await slotViews(societyId, [await loadSlot(societyId, id)]))[0]!;

export async function listSlots(societyId: string, query: z.infer<typeof parkingSchemas.slotList>) {
  const term = query.search && new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const held = query.search ? await slotsHeldBy(societyId, query.search) : undefined;
  const full = query.availability ? await fullSlots(societyId) : [];
  const filter = { societyId, ...(query.category && { category: query.category === 'ANY' ? { $in: [null, 'ANY'] } : query.category }), ...(query.location && { location: query.location }),
    ...(term && { $or: [{ name: term }, { location: term }, { flatId: { $in: held!.flats } }, { _id: { $in: held!.slots } }] }),
    ...(query.availability === 'AVAILABLE' && { status: 'ACTIVE', visitor: false, _id: { $nin: full } }), ...(query.availability === 'OCCUPIED' && { _id: { $in: full } }) };
  const [rows, total] = await Promise.all([ParkingSlot.find(filter as never).sort({ name: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), ParkingSlot.countDocuments(filter as never)]);
  return { items: await slotViews(societyId, rows as unknown as SlotRow[]), locations: await slotLocations(societyId), pagination: pageOf(query, total) };
}
/** Slots that a vehicle, flat or owner matching the text holds or is promised. */
async function slotsHeldBy(societyId: string, text: string) {
  const flats = await searchedFlats(societyId, text), number = compactNumber(text);
  const vehicles = number ? await Vehicle.distinct('_id', { societyId, ...alive, registrationNumber: looseNumber(number) } as never) : [];
  return { flats, slots: await ParkingAssignment.distinct('slotId', { societyId, status: 'ACTIVE', $or: [{ flatId: { $in: flats } }, { vehicleId: { $in: vehicles } }] } as never) };
}
async function fullSlots(societyId: string) {
  const [used, slots] = await Promise.all([ParkingAssignment.aggregate<{ _id: Types.ObjectId; count: number }>([{ $match: { societyId: new Types.ObjectId(societyId), status: 'ACTIVE' } }, { $group: { _id: '$slotId', count: { $sum: 1 } } }]),
    ParkingSlot.find({ societyId }).select('capacity').lean()]);
  return slots.filter(slot => (used.find(row => row._id.equals(slot._id))?.count ?? 0) >= (slot.capacity ?? 1)).map(slot => slot._id);
}
async function checkMapping(societyId: string, input: { blockId?: string | null; flatId?: string | null }) {
  if (input.blockId && !await Block.exists({ _id: input.blockId, societyId, status: 'ACTIVE' })) throw bad('BLOCK_NOT_FOUND', 'blockId', 'Block unavailable in this society');
  if (input.flatId && !await Flat.exists({ _id: input.flatId, societyId, status: 'ACTIVE' })) throw bad('FLAT_NOT_FOUND', 'flatId', 'Flat unavailable in this society');
}
async function checkRules(societyId: string, input: { location?: string | null; visitor?: boolean }, row?: { location?: string | null; visitor?: boolean | null }) {
  const { areas, visitorParkingAvailable, slotManagementEnabled } = (await rulesOf(societyId)).parking;
  if (!row && !slotManagementEnabled) throw conflict('SLOTS_DISABLED', 'Slot allocation is switched off in Society Settings');
  if (input.visitor && !row?.visitor && !visitorParkingAvailable) throw bad('VISITOR_PARKING_DISABLED', 'visitor', 'Visitor parking is switched off in Society Settings');
  // A slot keeps the area it already has.
  const named = input.location ?? '';
  if (areas.length && named !== (row?.location ?? null) && (named || !row) && !areas.some(area => area.toLowerCase() === named.toLowerCase())) throw bad('UNKNOWN_AREA', 'location', 'Choose one of your parking areas: ' + areas.join(', '));
}
const nameTaken = (error: unknown) => duplicate(error) ? conflict('SLOT_EXISTS', 'A parking slot with this name already exists') : error;
export async function createSlot(actor: Actor, input: z.infer<typeof parkingSchemas.slotCreate>) {
  await checkMapping(actor.societyId, input);
  await checkRules(actor.societyId, input);
  const details = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null));
  const row = new ParkingSlot({ ...details, societyId: actor.societyId });
  try { await row.save(); } catch (error) { throw nameTaken(error); }
  await actor.audit('parking.slot.created', 'ParkingSlot', String(row._id));
  return oneSlot(actor.societyId, String(row._id));
}
export async function updateSlot(actor: Actor, id: string, input: z.infer<typeof parkingSchemas.slotUpdate>) {
  const row = await loadSlot(actor.societyId, id);
  await checkMapping(actor.societyId, input);
  await checkRules(actor.societyId, input, row);
  const held = await ParkingAssignment.find({ slotId: row._id, status: 'ACTIVE' }).select('space flatId').lean();
  if (held.length && (input.status === 'INACTIVE' || input.visitor || (input.capacity !== undefined && held.some(item => item.space > input.capacity!)) || (input.flatId && held.some(item => String(item.flatId) !== input.flatId)))) {
    throw conflict('SLOT_OCCUPIED', 'Release the vehicles in this slot first');
  }
  const set = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null)), unset = Object.fromEntries(Object.entries(input).filter(([, value]) => value === null).map(([key]) => [key, 1]));
  try { await ParkingSlot.updateOne({ _id: row._id, societyId: actor.societyId }, { $set: set, ...(Object.keys(unset).length && { $unset: unset }) } as never, { runValidators: true }); } catch (error) { throw nameTaken(error); }
  await actor.audit('parking.slot.updated', 'ParkingSlot', id, Object.keys(input));
  return oneSlot(actor.societyId, id);
}

/** Assigns an approved vehicle; a vehicle that already has a slot is moved. */
export async function assignSlot(actor: Actor, slotId: string, input: z.infer<typeof parkingSchemas.assign>) {
  const [slot, vehicle, policy] = await Promise.all([loadSlot(actor.societyId, slotId), loadVehicle({ societyId: actor.societyId }, input.vehicleId), policyOf(actor.societyId)]);
  if (!(await rulesOf(actor.societyId)).parking.slotManagementEnabled) throw conflict('SLOTS_DISABLED', 'Slot allocation is switched off in Society Settings');
  if (displayStatus(vehicle) !== 'APPROVED') throw conflict('VEHICLE_NOT_APPROVED', 'Only an approved, active vehicle can get a parking slot');
  if (slot.status !== 'ACTIVE') throw conflict('SLOT_INACTIVE', 'This parking slot is not in use');
  if (slot.visitor) throw conflict('VISITOR_SLOT', 'Visitor parking cannot be allocated to a resident');
  if (slot.flatId && !slot.flatId.equals(vehicle.flatId)) throw conflict('SLOT_RESERVED', 'This slot is reserved for another flat');
  if (slot.blockId && !await Flat.exists({ _id: vehicle.flatId, societyId: actor.societyId, blockId: slot.blockId })) throw conflict('SLOT_RESERVED', 'This slot is reserved for another block');
  if (slot.category && slot.category !== 'ANY' && vehicle.vehicleType && vehicle.vehicleType !== slot.category) throw conflict('SLOT_TYPE_MISMATCH', 'This slot is for another type of vehicle');
  const limit = vehicle.vehicleType === 'TWO_WHEELER' ? policy.maxTwoWheelersPerFlat : vehicle.vehicleType === 'FOUR_WHEELER' ? policy.maxFourWheelersPerFlat : null;
  if (limit !== null) {
    const parked = await ParkingAssignment.distinct('vehicleId', { societyId: actor.societyId, flatId: vehicle.flatId, status: 'ACTIVE', vehicleId: { $ne: vehicle._id } });
    if (await Vehicle.countDocuments({ _id: { $in: parked }, vehicleType: vehicle.vehicleType } as never) >= limit) throw conflict('FLAT_LIMIT_REACHED', 'This flat already has its ' + limit + ' slot(s) for this type of vehicle');
  }
  const previous = await ParkingAssignment.findOne({ vehicleId: vehicle._id, status: 'ACTIVE' }).lean();
  if (previous?.slotId.equals(slot._id)) throw conflict('ALREADY_ASSIGNED', 'The vehicle already has this slot');
  const taken = new Set(await ParkingAssignment.distinct('space', { slotId: slot._id, status: 'ACTIVE' }));
  const space = Array.from({ length: slot.capacity ?? 1 }, (_, index) => index + 1).find(value => !taken.has(value));
  if (!space) throw conflict('SLOT_OCCUPIED', 'This parking slot is already occupied');
  const now = new Date();
  if (previous) await ParkingAssignment.updateOne({ _id: previous._id, status: 'ACTIVE' }, { $set: { status: 'RELEASED', endsAt: now, releasedBy: actor.id, releaseReason: 'Moved to another slot' } });
  try {
    await ParkingAssignment.create({ societyId: actor.societyId, slotId: slot._id, space, vehicleId: vehicle._id, flatId: vehicle.flatId, status: 'ACTIVE', startsAt: now, assignedBy: actor.id, ...(input.remarks && { remarks: input.remarks }) });
  } catch (error) {
    if (!duplicate(error)) throw error;
    // Somebody else took the space in the meantime: give the vehicle its earlier slot back.
    if (previous) await ParkingAssignment.updateOne({ _id: previous._id }, { $set: { status: 'ACTIVE' }, $unset: { endsAt: 1, releasedBy: 1, releaseReason: 1 } }).catch(() => undefined);
    throw conflict('SLOT_OCCUPIED', 'This parking slot is already occupied');
  }
  await actor.audit(previous ? 'parking.changed' : 'parking.assigned', 'ParkingSlot', slotId);
  await tellFlat(actor.societyId, vehicle.flatId, 'Parking slot allocated', slot.name + (slot.location ? ' (' + slot.location + ')' : '') + ' is allocated to ' + vehicle.registrationNumber + '.', 'PARKING_ALLOCATED', 'Vehicle', vehicle._id);
  return oneSlot(actor.societyId, slotId);
}
export async function releaseSlot(actor: Actor, slotId: string, input: z.infer<typeof parkingSchemas.release>) {
  const slot = await loadSlot(actor.societyId, slotId);
  const held = await ParkingAssignment.find({ slotId: slot._id, status: 'ACTIVE', ...(input.vehicleId && { vehicleId: input.vehicleId }) }).lean();
  if (!held.length) throw conflict('SLOT_NOT_OCCUPIED', 'No vehicle holds this parking slot');
  if (held.length > 1) throw bad('VEHICLE_REQUIRED', 'vehicleId', 'Choose which vehicle to release');
  const row = held[0]!;
  await ParkingAssignment.updateOne({ _id: row._id, status: 'ACTIVE' }, { $set: { status: 'RELEASED', endsAt: new Date(), releasedBy: actor.id, ...(input.reason && { releaseReason: input.reason }) } });
  await actor.audit('parking.released', 'ParkingSlot', slotId);
  await tellFlat(actor.societyId, row.flatId, 'Parking slot released', slot.name + ' is no longer allocated to your vehicle.', 'PARKING_RELEASED', 'Vehicle', row.vehicleId);
  return oneSlot(actor.societyId, slotId);
}
export async function parkingReport(societyId: string) {
  const day = new Date(Date.now() - 24 * 3600_000);
  const [slots, active, vehicles, inside, entries, exits, violations] = await Promise.all([ParkingSlot.find({ societyId, status: 'ACTIVE' }).lean(), ParkingAssignment.find({ societyId, status: 'ACTIVE' }).select('slotId flatId').lean(),
    Vehicle.find({ societyId, ...alive } as never).select('status approvalStatus vehicleType isElectric').lean(), VehicleVisit.find({ societyId, status: 'INSIDE' }).select('residentVehicleId').lean(),
    VehicleVisit.countDocuments({ societyId, entryAt: { $gte: day } }), VehicleVisit.countDocuments({ societyId, exitAt: { $gte: day } }), ParkingViolation.countDocuments({ societyId, status: { $in: ['OPEN', 'ASSIGNED'] } })]);
  const resident = slots.filter(slot => !slot.visitor);
  const groups = [...new Set(resident.map(slot => slot.location || 'Unspecified'))].sort().map(location => {
    const own = resident.filter(slot => (slot.location || 'Unspecified') === location);
    return { location, capacity: own.reduce((sum, slot) => sum + (slot.capacity ?? 1), 0), occupied: active.filter(row => own.some(slot => slot._id.equals(row.slotId))).length };
  });
  const status = (name: string) => vehicles.filter(row => displayStatus(row as never) === name).length;
  return { capacity: groups.reduce((sum, row) => sum + row.capacity, 0), occupied: active.length, visitorSlots: slots.length - resident.length, evSlots: resident.filter(slot => slot.evCompatible).length, byLocation: groups,
    vehicles: { total: vehicles.length, approved: status('APPROVED'), pending: status('PENDING'), rejected: status('REJECTED'), blocked: status('BLOCKED'), inactive: status('INACTIVE'),
      twoWheelers: vehicles.filter(row => row.vehicleType === 'TWO_WHEELER').length, fourWheelers: vehicles.filter(row => row.vehicleType === 'FOUR_WHEELER').length, electric: vehicles.filter(row => row.isElectric).length },
    inside: { residents: inside.filter(row => row.residentVehicleId).length, visitors: inside.filter(row => !row.residentVehicleId).length }, last24Hours: { entries, exits }, openViolations: violations };
}
export async function updatePolicy(actor: Actor, input: z.infer<typeof parkingSchemas.policy>) {
  await VehiclePolicy.updateOne({ societyId: actor.societyId }, { $set: { ...input, updatedBy: actor.id } } as never, { upsert: true, runValidators: true });
  await actor.audit('parking.policy.updated', 'VehiclePolicy', actor.societyId, Object.keys(input));
  return policyOf(actor.societyId);
}

/* --------------------------------------------------------------- violations */

/** Active flats of one society, whoever lives there. Owners and tenants are named; contact details and family members never are. */
export async function searchFlats(societyId: string, query: z.infer<typeof parkingSchemas.flatSearch>) {
  const { blocks, flats } = await matchFlats(societyId, query.q);
  const blockOf = (row: typeof flats[number]) => blocks.find(block => block._id.equals(row.blockId))!;
  // Shorter numbers first, so that 101 comes before 1010.
  const found = flats.sort((a, b) => a.flatNumber.length - b.flatNumber.length || a.flatNumber.localeCompare(b.flatNumber) || blockOf(a).blockCode.localeCompare(blockOf(b).blockCode)).slice(0, query.limit);
  const ids = found.map(row => row._id);
  const [labels, residents] = await Promise.all([flatLabels(ids), flatResidents(societyId, ids)]);
  return { items: found.map(row => ({ id: String(row._id), flatNumber: row.flatNumber, label: labels.get(String(row._id)) ?? row.flatNumber, floorNumber: row.floorNumber,
    block: { id: String(row.blockId), name: blockOf(row).blockName }, residents: residents.get(String(row._id)) ?? [] })) };
}
async function reportableFlat(societyId: string, id: string) {
  const flat = await Flat.findOne({ _id: id, societyId, status: 'ACTIVE' }).select('blockId').lean();
  if (!flat || !await Block.exists({ _id: flat.blockId, societyId, status: 'ACTIVE' })) throw bad('FLAT_NOT_FOUND', 'reportedFlatId', 'Choose a flat of this society');
  return flat._id;
}

type ViolationRow = { _id: Types.ObjectId; vehicleNumber?: string | null; vehicleId?: Types.ObjectId | null; reportedFlatId?: Types.ObjectId | null; location: string; description: string; reportedBy: Types.ObjectId; reporterType: string; status: string;
  assignedTo?: Types.ObjectId | null; resolution?: string | null; history: { action: string; at: Date; reason?: string | null }[]; createdAt?: Date };
/** `staff` adds who reported it and who handles it; residents never see the reporter. */
async function violationViews(rows: ViolationRow[], viewer: { userId: string; staff?: boolean }) {
  const [labels, photos, names] = await Promise.all([flatLabels(rows.flatMap(row => row.reportedFlatId ? [row.reportedFlatId] : [])), withMedia('VIOLATION', rows.map(row => row._id)), viewer.staff ? namesOf(rows.flatMap(row => [row.reportedBy, row.assignedTo].filter(Boolean))) : new Map<string, string>()]);
  return rows.map(row => ({ id: String(row._id), vehicleNumber: row.vehicleNumber ?? null, reportedFlatId: row.reportedFlatId ? String(row.reportedFlatId) : null,
    reportedFlat: row.reportedFlatId ? labels.get(String(row.reportedFlatId)) ?? null : null, location: row.location, description: row.description, status: row.status, resolution: row.resolution ?? null, hasPhoto: photos.has(String(row._id)),
    mine: String(row.reportedBy) === viewer.userId, createdAt: iso(row.createdAt), history: row.history.map(item => ({ action: item.action, at: item.at.toISOString(), reason: item.reason ?? null })),
    ...(viewer.staff && { reporterType: row.reporterType, reportedBy: names.get(String(row.reportedBy)) ?? null, assignedTo: row.assignedTo ? names.get(String(row.assignedTo)) ?? null : null }) }));
}
const step = (action: string, by: string, why?: string) => ({ action, at: new Date(), by, ...(why && { reason: why }) });
export async function reportViolation(actor: Actor, input: z.infer<typeof parkingSchemas.violation>, from: { reporterType: 'RESIDENT' | 'ADMIN'; flatId?: string }) {
  const number = input.vehicleNumber ? compactNumber(input.vehicleNumber) : undefined;
  const vehicle = number ? await Vehicle.findOne({ societyId: actor.societyId, status: 'ACTIVE', ...alive, registrationNumber: looseNumber(number, true) } as never).select('flatId').lean() : null;
  const reportedFlatId = input.reportedFlatId ? await reportableFlat(actor.societyId, input.reportedFlatId) : undefined;
  const row = await ParkingViolation.create({ societyId: actor.societyId, ...(number && { vehicleNumber: number }), ...(vehicle && { vehicleId: vehicle._id }), ...(reportedFlatId && { reportedFlatId }), location: input.location, description: input.description, reportedBy: actor.id,
    ...from, status: 'OPEN', history: [step('REPORTED', actor.id)] } as never) as unknown as { _id: Types.ObjectId; toObject(): ViolationRow };
  await actor.audit('parking.violation.reported', 'ParkingViolation', String(row._id));
  const flat = reportedFlatId && (await flatLabels([reportedFlatId])).get(String(reportedFlatId));
  await tellAdmins(actor.societyId, 'Parking violation reported', (number ? number + ' · ' : '') + (flat ? 'Flat ' + flat + ' · ' : '') + input.location, 'PARKING_VIOLATION', 'ParkingViolation', row._id);
  if (vehicle) await tellFlat(actor.societyId, vehicle.flatId, 'Parking complaint', 'Your vehicle ' + number + ' was reported at ' + input.location + '.', 'PARKING_VIOLATION', 'ParkingViolation', row._id);
  if (reportedFlatId && !vehicle?.flatId.equals(reportedFlatId)) await tellFlat(actor.societyId, reportedFlatId, 'Parking complaint', 'A parking problem was reported about your flat at ' + input.location + '.', 'PARKING_VIOLATION', 'ParkingViolation', row._id);
  return (await violationViews([row.toObject()], { userId: actor.id, staff: from.reporterType === 'ADMIN' }))[0]!;
}
/** A resident sees their own reports and reports about their flat or its vehicles. */
const residentViolations = async (scope: { societyId: string; flatId: string; userId: string }) => ({ societyId: scope.societyId, $or: [{ reportedBy: scope.userId }, { reportedFlatId: scope.flatId },
  { vehicleId: { $in: await Vehicle.distinct('_id', { societyId: scope.societyId, flatId: scope.flatId } as never) } }] });
export async function listViolations(viewer: { societyId: string; userId: string; flatId?: string; staff?: boolean }, query: z.infer<typeof parkingSchemas.violationList>) {
  const filter = { ...(viewer.staff ? { societyId: viewer.societyId } : await residentViolations(viewer as Required<typeof viewer>)), ...(query.status && { status: query.status }) };
  const [rows, total] = await Promise.all([ParkingViolation.find(filter as never).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(), ParkingViolation.countDocuments(filter as never)]);
  return { items: await violationViews(rows as unknown as ViolationRow[], viewer), pagination: pageOf(query, total) };
}
export async function loadViolation(viewer: { societyId: string; userId: string; flatId?: string; staff?: boolean }, id: string) {
  const row = await ParkingViolation.findOne({ ...(viewer.staff ? { societyId: viewer.societyId } : await residentViolations(viewer as Required<typeof viewer>)), _id: objectId.parse(id) } as never).lean();
  if (!row) throw missing('Parking violation');
  return row as unknown as ViolationRow;
}
export async function addViolationPhoto(actor: Actor, id: string, content: Buffer) {
  const row = await ParkingViolation.findOne({ _id: objectId.parse(id), societyId: actor.societyId, reportedBy: actor.id }).lean();
  if (!row) throw missing('Parking violation');
  if (!['OPEN', 'ASSIGNED'].includes(row.status)) throw conflict('INVALID_STATUS', 'This report is closed');
  await saveMedia('VIOLATION', { societyId: actor.societyId, ownerId: id, uploadedBy: actor.id }, content);
  return { id, hasPhoto: true };
}
/** assign → resolve or reject. Every step is kept in the history and the reporter is told. */
export async function moveViolation(actor: Actor, id: string, to: 'ASSIGNED' | 'RESOLVED' | 'REJECTED', input: { assigneeId?: string; resolution?: string }) {
  if (to === 'ASSIGNED' && !(await societyAdmins(actor.societyId)).includes(input.assigneeId!)) throw bad('ASSIGNEE_NOT_FOUND', 'assigneeId', 'Choose an administrator of this society');
  const row = await ParkingViolation.findOneAndUpdate({ _id: objectId.parse(id), societyId: actor.societyId, status: { $in: ['OPEN', 'ASSIGNED'] } }, { $set: { status: to, ...(input.assigneeId && { assignedTo: input.assigneeId }), ...(input.resolution && { resolution: input.resolution }) },
    $push: { history: step(to, actor.id, input.resolution) } } as never, { returnDocument: 'after' }).lean() as unknown as ViolationRow & { flatId?: unknown } | null;
  if (!row) { await loadViolation({ societyId: actor.societyId, userId: actor.id, staff: true }, id); throw conflict('INVALID_STATUS', 'This report is already closed'); }
  await actor.audit('parking.violation.' + to.toLowerCase(), 'ParkingViolation', id, ['status']);
  const vehicle = row.vehicleId && await Vehicle.findById(row.vehicleId).select('flatId').lean();
  const people = new Set([...(row.reporterType === 'GUARD' ? [] : [String(row.reportedBy)]), ...(input.assigneeId ? [input.assigneeId] : []), ...(vehicle && to === 'RESOLVED' ? await flatResidentIds(actor.societyId, vehicle.flatId) : []),
    ...(row.reportedFlatId && to === 'RESOLVED' ? await flatResidentIds(actor.societyId, row.reportedFlatId) : [])]);
  people.delete(actor.id);
  await notify([...people], actor.societyId, { title: 'Parking violation ' + to.toLowerCase(), message: (row.vehicleNumber ? row.vehicleNumber + ' · ' : '') + row.location + (input.resolution ? ': ' + input.resolution : ''), type: 'PARKING_VIOLATION_UPDATED', resourceType: 'ParkingViolation', resourceId: id });
  return (await violationViews([row], { userId: actor.id, staff: true }))[0]!;
}
