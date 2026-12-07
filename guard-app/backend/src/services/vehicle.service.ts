import { Types } from 'mongoose';
import { INCIDENT_NOTIFY_ROLES, NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { VehicleVisit } from '../models/guard';
import { AdminGrant, Flat, ParkingAssignment, ParkingSlot, ParkingViolation, ResidentMedia, SocietyMembership, Vehicle, VehiclePolicy, VehicleTag, Visitor } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { deterministicId } from '../utils/crypto';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { audit } from './audit.service';
import { notify } from './notification.service';
import { flatLabels, type GuardContext } from './visitor.service';
import { filter as q } from '../utils/query';

type Row = Awaited<ReturnType<typeof VehicleVisit.findOne>> extends infer T ? NonNullable<T> : never;
const vehicleCategory = (authorization: string, visitorCategory?: string | null) => {
  if (authorization === 'RESIDENT_VEHICLE') return 'RESIDENT';
  const category = (visitorCategory ?? '').toLowerCase();
  if (category === 'delivery') return 'DELIVERY';
  if (category === 'cab') return 'CAB';
  if (category === 'contractor' || category === 'service provider') return 'COMMERCIAL';
  return 'VISITOR';
};
async function views(rows: Row[]) {
  const labels = await flatLabels(rows.flatMap(row => row.flatId ? [row.flatId] : []));
  const visitorIds = rows.flatMap(row => row.visitorId ? [row.visitorId] : []);
  const visitors = visitorIds.length ? await Visitor.find({ _id: { $in: visitorIds } }).select('category').lean() : [];
  return rows.map(row => ({ id: String(row._id), vehicleNumber: row.vehicleNumber, vehicleType: row.vehicleType,
    vehicleCategory: vehicleCategory(row.authorization, visitors.find(item => row.visitorId && item._id.equals(row.visitorId))?.category),
    flat: row.flatId ? labels.get(String(row.flatId)) ?? null : null, visitorId: row.visitorId ? String(row.visitorId) : null,
    driverName: row.driverName ?? null, authorization: row.authorization, approvalStatus: row.approvalStatus, status: row.status, entryMethod: row.entryMethod ?? 'MANUAL',
    gateId: String(row.gateId), exitGateId: row.exitGateId ? String(row.exitGateId) : null, entryTime: row.entryAt, exitTime: row.exitAt ?? null }));
}

const compactNumber = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Finds a number however it was typed. */
const exactly = (value: string) => new RegExp('^' + compactNumber(value).split('').join('[\\s-]*') + '$', 'i');
/** What the gate knows about: vehicles in use, and blocked ones even if their owner switched them off. */
const known = { deletedAt: { $exists: false }, $or: [{ status: 'ACTIVE' }, { approvalStatus: 'BLOCKED' }] };
type VehicleRow = { _id: Types.ObjectId; flatId: Types.ObjectId; registrationNumber: string; status: string; approvalStatus?: string | null; vehicleType?: string | null; brand?: string | null; model?: string | null; colour?: string | null };
const decision = (row: VehicleRow) => row.approvalStatus ?? 'APPROVED';

/**
 * Vehicle entry is allowed only for an approved vehicle of an active flat in the society, for a vehicle linked to a
 * resident-approved visitor, or (when the society's policy allows it) by a guard override with a reason. A blocked
 * vehicle never enters. Every method works inside the guard's current shift, society and gate.
 */
export class VehicleService {
  async checkIn(ctx: GuardContext, input: { clientRequestId: string; vehicleNumber: string; vehicleType: string; flatId?: string; visitorId?: string; driverName?: string;
    tagCode?: string; overrideReason?: string }) {
    const { societyId, gateId } = ctx.assignment;
    const id = new Types.ObjectId(deterministicId('guard-vehicle', societyId, ctx.userId, input.clientRequestId));
    const repeat = await VehicleVisit.findOne({ _id: id, societyId }).lean();
    if (repeat) return { vehicle: (await views([repeat as Row]))[0]!, duplicate: true };
    let authorization: 'RESIDENT_VEHICLE' | 'APPROVED_VISITOR' | 'OVERRIDE';
    // The flat always comes from the authorizing record, never from client input.
    let flatId: string | undefined, residentVehicleId: Types.ObjectId | undefined;
    let registered = await this.registered(societyId, input.vehicleNumber);
    let entryMethod = 'MANUAL';
    if (input.tagCode) {
      const tag = await this.tag(societyId, input.tagCode);
      if (tag?.status !== 'ACTIVE' || !registered || !registered._id.equals(tag.vehicleId)) throw errors.forbidden('TAG_NOT_VALID', 'This tag is not valid for the vehicle');
      entryMethod = tag.type;
    }
    if (registered && decision(registered) === 'BLOCKED') {
      await audit({ actorId: ctx.userId, societyId, action: 'guard.vehicle.blocked_attempt', resourceType: 'vehicle', resourceId: registered._id });
      await this.tellAdmins(societyId, 'Blocked vehicle at the gate', `${registered.registrationNumber} tried to enter at ${ctx.assignment.gateName}.`, NOTIFICATION_TYPES.vehicleUnauthorized, String(registered._id));
      throw errors.forbidden('VEHICLE_BLOCKED', 'This vehicle is blocked by the society. Do not admit it.');
    }
    if (await VehicleVisit.exists(q({ societyId, status: 'INSIDE', vehicleNumber: exactly(input.vehicleNumber) }))) throw errors.conflict('VEHICLE_ALREADY_INSIDE', 'This vehicle is already inside');
    const waiting = registered && decision(registered) !== 'APPROVED';
    if (waiting) registered = null;
    if (registered && await Flat.exists({ _id: registered.flatId, societyId, status: 'ACTIVE' })) {
      authorization = 'RESIDENT_VEHICLE'; flatId = String(registered.flatId); residentVehicleId = registered._id;
    } else if (input.visitorId) {
      const visitor = await Visitor.findOne({ _id: input.visitorId, societyId }).lean();
      if (!visitor) throw errors.notFound('Visitor');
      const approved = visitor.status === 'CHECKED_IN' || (visitor.status === 'APPROVED' && visitor.approvalExpiresAt && visitor.approvalExpiresAt > new Date());
      if (!approved) throw errors.forbidden('VEHICLE_NOT_AUTHORIZED', 'The linked visitor is not approved for entry');
      authorization = 'APPROVED_VISITOR'; flatId = String(visitor.flatId);
    } else if (input.overrideReason) {
      const policy = await VehiclePolicy.findOne({ societyId }).lean();
      if (!policy?.guardOverrideAllowed) throw errors.forbidden('OVERRIDE_NOT_ALLOWED', 'Your society does not allow guards to admit unapproved vehicles');
      authorization = 'OVERRIDE';
    } else if (waiting) {
      throw errors.forbidden('VEHICLE_NOT_APPROVED', 'This vehicle is waiting for approval by the society office.');
    } else {
      throw errors.forbidden('VEHICLE_NOT_AUTHORIZED', 'Vehicle is not registered. Register the visitor and obtain resident approval first.');
    }
    try {
      await VehicleVisit.create({ _id: id, societyId, gateId, guardId: ctx.assignment.guardId, createdBy: ctx.userId, vehicleNumber: input.vehicleNumber,
        vehicleType: input.vehicleType as never, flatId, residentVehicleId, visitorId: input.visitorId, driverName: input.driverName, authorization,
        approvalStatus: authorization === 'OVERRIDE' ? 'OVERRIDDEN' : 'APPROVED', status: 'INSIDE', entryAt: new Date(), clientRequestId: input.clientRequestId,
        entryMethod: entryMethod as never, ...(authorization === 'OVERRIDE' ? { overrideReason: input.overrideReason } : {}) });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw errors.conflict('VEHICLE_ALREADY_INSIDE', 'This vehicle is already inside');
      throw error;
    }
    const vehicle = (await views([(await VehicleVisit.findById(id).lean()) as Row]))[0]!;
    await audit({ actorId: ctx.userId, societyId, action: authorization === 'OVERRIDE' ? 'guard.vehicle.override' : 'guard.vehicle.checked_in', resourceType: 'vehicle_visit', resourceId: id });
    if (authorization === 'OVERRIDE') {
      await this.tellAdmins(societyId, 'Vehicle admitted by override', `${input.vehicleNumber} entered at ${ctx.assignment.gateName}: ${input.overrideReason}`, NOTIFICATION_TYPES.vehicleUnauthorized, String(id));
    }
    if (residentVehicleId && flatId) await this.tellFlat(societyId, flatId, 'Vehicle entered', `${input.vehicleNumber} entered at ${ctx.assignment.gateName}.`, NOTIFICATION_TYPES.vehicleEntry, residentVehicleId);
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.dashboardUpdated, { societyId, gateId });
    return { vehicle, duplicate: false };
  }

  async checkOut(ctx: GuardContext, id: string) {
    const { societyId, gateId } = ctx.assignment;
    const row = await VehicleVisit.findOneAndUpdate({ _id: id, societyId, status: 'INSIDE' },
      { $set: { status: 'EXITED', exitAt: new Date(), exitGateId: gateId, exitBy: ctx.userId } }, { returnDocument: 'after' }).lean();
    if (!row) {
      if (!await VehicleVisit.exists({ _id: id, societyId })) throw errors.notFound('Vehicle visit');
      throw errors.conflict('ALREADY_CHECKED_OUT', 'Vehicle already checked out');
    }
    await audit({ actorId: ctx.userId, societyId, action: 'guard.vehicle.checked_out', resourceType: 'vehicle_visit', resourceId: id });
    if (row.residentVehicleId && row.flatId) await this.tellFlat(societyId, row.flatId, 'Vehicle left', `${row.vehicleNumber} left at ${ctx.assignment.gateName}.`, NOTIFICATION_TYPES.vehicleExit, row.residentVehicleId);
    publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId, gateId });
    return (await views([row as Row]))[0]!;
  }

  async list(ctx: GuardContext, inside: boolean, query: PageInput & { from?: Date; to?: Date; search?: string; kind?: 'RESIDENT' | 'VISITOR' }) {
    const filter = { societyId: ctx.assignment.societyId, ...(inside ? { status: 'INSIDE' } : {}),
      ...(query.kind ? { authorization: query.kind === 'RESIDENT' ? 'RESIDENT_VEHICLE' : { $ne: 'RESIDENT_VEHICLE' } } : {}),
      ...(query.search ? { vehicleNumber: new RegExp(query.search.replace(/[^A-Z0-9 -]/gi, ''), 'i') } : {}),
      ...(query.from || query.to ? { entryAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}) };
    const [rows, total] = await Promise.all([
      VehicleVisit.find(q(filter)).sort({ entryAt: -1 }).skip(skip(query)).limit(query.limit).lean(),
      VehicleVisit.countDocuments(q(filter)),
    ]);
    return pageResult(await views(rows as Row[]), total, query);
  }

  /** Finds registered resident vehicles and vehicles currently inside by (partial) number. */
  async search(ctx: GuardContext, query: { q: string; limit: number }) {
    const { societyId } = ctx.assignment;
    const compact = query.q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (compact.length < 2) throw errors.invalid('QUERY_TOO_SHORT', 'Enter at least 2 characters of the vehicle number');
    const loose = new RegExp(compact.split('').join('[\\s-]*'));
    const [registered, inside] = await Promise.all([
      Vehicle.find(q({ societyId, ...known, registrationNumber: loose })).limit(query.limit).lean(),
      VehicleVisit.find({ societyId, status: 'INSIDE', vehicleNumber: loose }).limit(query.limit).lean(),
    ]);
    const details = await this.details(registered as unknown as VehicleRow[]);
    return {
      registered: registered.map(row => ({ ...details.get(String(row._id))!, insideVisitId: inside.find(visit => visit.residentVehicleId && visit.residentVehicleId.equals(row._id))?._id.toString() ?? null })),
      inside: await views(inside as Row[]),
    };
  }

  /** A vehicle visit, or a registered resident vehicle, of this society. */
  async get(ctx: GuardContext, id: string) {
    const visit = await VehicleVisit.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (visit) return { kind: 'VISIT', ...(await views([visit as Row]))[0]! };
    const vehicle = await Vehicle.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (!vehicle) throw errors.notFound('Vehicle');
    const recent = await VehicleVisit.find({ societyId: ctx.assignment.societyId, residentVehicleId: vehicle._id }).sort({ entryAt: -1 }).limit(10).lean();
    return { kind: 'REGISTERED', ...(await this.details([vehicle as unknown as VehicleRow])).get(String(vehicle._id))!, status: vehicle.status, recentVisits: await views(recent as Row[]) };
  }

  private async registered(societyId: string, number: string) {
    return await Vehicle.findOne(q({ societyId, ...known, registrationNumber: exactly(number) })).lean() as unknown as VehicleRow | null;
  }
  private tag(societyId: string, code: string) {
    // QR codes are case-sensitive; RFID numbers are stored in upper case.
    return VehicleTag.findOne({ societyId, code: { $in: [code, code.toUpperCase()] } }).lean();
  }
  private async tellFlat(societyId: string, flatId: string | Types.ObjectId, title: string, message: string, type: string, vehicleId: Types.ObjectId) {
    const rows = await SocietyMembership.find({ societyId, flatId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('userId').lean();
    await notify({ userIds: rows.map(row => row.userId), societyId, app: 'resident', type, title, message, resourceType: 'Vehicle', resourceId: String(vehicleId) });
  }
  private async tellAdmins(societyId: string, title: string, message: string, type: string, resourceId: string) {
    const rows = await AdminGrant.find({ societyId, status: 'APPROVED', role: { $in: INCIDENT_NOTIFY_ROLES }, revokedAt: { $exists: false } }).select('userId').lean();
    await notify({ userIds: rows.map(row => row.userId), societyId, app: 'resident', type, title, message, resourceType: 'Vehicle', resourceId });
  }
  /** What a guard may see of a registered vehicle: never a resident's name or number. */
  private async details(rows: VehicleRow[]) {
    const parked = await ParkingAssignment.find({ vehicleId: { $in: rows.map(row => row._id) }, status: 'ACTIVE' }).lean();
    const [labels, slots] = await Promise.all([flatLabels(rows.map(row => row.flatId)), ParkingSlot.find({ _id: { $in: parked.map(row => row.slotId) } }).select('name location').lean()]);
    return new Map(rows.map(row => {
      const held = parked.find(item => item.vehicleId.equals(row._id));
      const slot = held && slots.find(item => item._id.equals(held.slotId));
      return [String(row._id), { id: String(row._id), registrationNumber: row.registrationNumber, flat: labels.get(String(row.flatId)) ?? null, vehicleCategory: 'RESIDENT', approvalStatus: decision(row),
        canEnter: decision(row) === 'APPROVED' && row.status === 'ACTIVE', vehicleType: row.vehicleType ?? null, brand: row.brand ?? null, model: row.model ?? null, colour: row.colour ?? null,
        parkingSlot: slot ? [slot.name, slot.location].filter(Boolean).join(', ') : null }];
    }));
  }

  /** The live status behind a scanned code. The guard compares the plate and confirms the entry separately. */
  async verifyTag(ctx: GuardContext, code: string) {
    const { societyId } = ctx.assignment;
    const tag = await this.tag(societyId, code);
    const vehicle = tag && await Vehicle.findOne(q({ _id: tag.vehicleId, societyId, deletedAt: { $exists: false } })).lean() as unknown as VehicleRow | null;
    if (!tag || !vehicle) throw errors.notFound('Vehicle tag');
    await audit({ actorId: ctx.userId, societyId, action: 'guard.vehicle.tag_scanned', resourceType: 'vehicle', resourceId: vehicle._id });
    const view = (await this.details([vehicle])).get(String(vehicle._id))!;
    const inside = await VehicleVisit.findOne({ societyId, residentVehicleId: vehicle._id, status: 'INSIDE' }).select('_id').lean();
    const problem = tag.status !== 'ACTIVE' ? 'This tag is ' + tag.status.toLowerCase() : view.approvalStatus === 'BLOCKED' ? 'This vehicle is blocked' : !view.canEnter ? 'This vehicle is not approved or not active' : null;
    return { ...view, tagType: tag.type, tagStatus: tag.status, valid: !problem, problem, canEnter: !problem && !inside, insideVisitId: inside ? String(inside._id) : null };
  }

  async reportViolation(ctx: GuardContext, input: { clientRequestId: string; vehicleNumber?: string; location: string; description: string }, photo?: { mime: string; body: Buffer }) {
    const { societyId, gateId } = ctx.assignment;
    if (photo && !photo.mime.startsWith('image/')) throw errors.invalid('INVALID_UPLOAD', 'Photo evidence must be an image');
    const id = new Types.ObjectId(deterministicId('guard-violation', societyId, ctx.userId, input.clientRequestId));
    if (await ParkingViolation.exists({ _id: id, societyId })) return { id: String(id), status: 'OPEN', duplicate: true };
    const vehicle = input.vehicleNumber ? await this.registered(societyId, input.vehicleNumber) : null;
    await ParkingViolation.create({ _id: id, societyId, ...(input.vehicleNumber ? { vehicleNumber: compactNumber(input.vehicleNumber) } : {}), ...(vehicle ? { vehicleId: vehicle._id } : {}), location: input.location,
      description: input.description, reportedBy: ctx.userId, reporterType: 'GUARD', gateId, status: 'OPEN', history: [{ action: 'REPORTED', at: new Date(), by: ctx.userId }], clientRequestId: input.clientRequestId } as never);
    if (photo) await ResidentMedia.create({ societyId, kind: 'VIOLATION', ownerId: id, mime: photo.mime, bytes: photo.body.length, content: photo.body, uploadedBy: ctx.userId });
    await audit({ actorId: ctx.userId, societyId, action: 'guard.parking.violation_reported', resourceType: 'parking_violation', resourceId: id });
    const text = [input.vehicleNumber, input.location].filter(Boolean).join(' · ');
    await this.tellAdmins(societyId, 'Parking violation reported', text, NOTIFICATION_TYPES.parkingViolation, String(id));
    if (vehicle) await this.tellFlat(societyId, vehicle.flatId, 'Parking complaint', text, NOTIFICATION_TYPES.parkingViolation, vehicle._id);
    return { id: String(id), status: 'OPEN', duplicate: false };
  }

  /** Exit by visit id or by the number of a vehicle currently inside. */
  async exit(ctx: GuardContext, input: { vehicleVisitId?: string; vehicleNumber?: string }) {
    if (input.vehicleVisitId) return this.checkOut(ctx, input.vehicleVisitId);
    const compact = (input.vehicleNumber ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const visit = await VehicleVisit.findOne({ societyId: ctx.assignment.societyId, status: 'INSIDE', vehicleNumber: new RegExp('^' + compact.split('').join('[\\s-]*') + '$') }).lean();
    if (!visit) throw errors.conflict('VEHICLE_NOT_INSIDE', 'No vehicle with this number is inside');
    return this.checkOut(ctx, String(visit._id));
  }
}
