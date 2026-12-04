import { Types } from 'mongoose';
import { REALTIME_EVENTS } from '../constants';
import { VehicleVisit } from '../models/guard';
import { Flat, Vehicle, Visitor } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { deterministicId } from '../utils/crypto';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { audit } from './audit.service';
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
    driverName: row.driverName ?? null, authorization: row.authorization, approvalStatus: row.approvalStatus, status: row.status,
    gateId: String(row.gateId), exitGateId: row.exitGateId ? String(row.exitGateId) : null, entryTime: row.entryAt, exitTime: row.exitAt ?? null }));
}

/**
 * Vehicle entry is allowed only for a vehicle registered to an active flat in
 * the society or for a vehicle linked to a resident-approved visitor.
 */
export class VehicleService {
  async checkIn(ctx: GuardContext, input: { clientRequestId: string; vehicleNumber: string; vehicleType: string; flatId?: string; visitorId?: string; driverName?: string }) {
    const { societyId, gateId } = ctx.assignment;
    const id = new Types.ObjectId(deterministicId('guard-vehicle', societyId, ctx.userId, input.clientRequestId));
    const repeat = await VehicleVisit.findOne({ _id: id, societyId }).lean();
    if (repeat) return { vehicle: (await views([repeat as Row]))[0]!, duplicate: true };
    let authorization: 'RESIDENT_VEHICLE' | 'APPROVED_VISITOR';
    // The flat always comes from the authorizing record, never from client input.
    let flatId: string, residentVehicleId: Types.ObjectId | undefined;
    const registered = await Vehicle.findOne({ societyId, registrationNumber: input.vehicleNumber.replace(/\s|-/g, ''), status: 'ACTIVE' }).lean()
      ?? await Vehicle.findOne({ societyId, registrationNumber: input.vehicleNumber, status: 'ACTIVE' }).lean();
    if (registered && await Flat.exists({ _id: registered.flatId, societyId, status: 'ACTIVE' })) {
      authorization = 'RESIDENT_VEHICLE'; flatId = String(registered.flatId); residentVehicleId = registered._id;
    } else if (input.visitorId) {
      const visitor = await Visitor.findOne({ _id: input.visitorId, societyId }).lean();
      if (!visitor) throw errors.notFound('Visitor');
      const approved = visitor.status === 'CHECKED_IN' || (visitor.status === 'APPROVED' && visitor.approvalExpiresAt && visitor.approvalExpiresAt > new Date());
      if (!approved) throw errors.forbidden('VEHICLE_NOT_AUTHORIZED', 'The linked visitor is not approved for entry');
      authorization = 'APPROVED_VISITOR'; flatId = String(visitor.flatId);
    } else {
      throw errors.forbidden('VEHICLE_NOT_AUTHORIZED', 'Vehicle is not registered. Register the visitor and obtain resident approval first.');
    }
    try {
      await VehicleVisit.create({ _id: id, societyId, gateId, guardId: ctx.assignment.guardId, createdBy: ctx.userId, vehicleNumber: input.vehicleNumber,
        vehicleType: input.vehicleType as never, flatId, residentVehicleId, visitorId: input.visitorId, driverName: input.driverName, authorization,
        approvalStatus: 'APPROVED', status: 'INSIDE', entryAt: new Date(), clientRequestId: input.clientRequestId });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw errors.conflict('VEHICLE_ALREADY_INSIDE', 'This vehicle is already inside');
      throw error;
    }
    const vehicle = (await views([(await VehicleVisit.findById(id).lean()) as Row]))[0]!;
    await audit({ actorId: ctx.userId, societyId, action: 'guard.vehicle.checked_in', resourceType: 'vehicle_visit', resourceId: id });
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
    publish([rooms.gate(societyId, gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId, gateId });
    return (await views([row as Row]))[0]!;
  }

  async list(ctx: GuardContext, inside: boolean, query: PageInput & { from?: Date; to?: Date; search?: string }) {
    const filter = { societyId: ctx.assignment.societyId, ...(inside ? { status: 'INSIDE' } : {}),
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
      Vehicle.find({ societyId, status: 'ACTIVE', registrationNumber: loose }).limit(query.limit).lean(),
      VehicleVisit.find({ societyId, status: 'INSIDE', vehicleNumber: loose }).limit(query.limit).lean(),
    ]);
    const labels = await flatLabels(registered.map(row => row.flatId));
    return {
      registered: registered.map(row => ({ id: String(row._id), registrationNumber: row.registrationNumber, flat: labels.get(String(row.flatId)) ?? null,
        vehicleCategory: 'RESIDENT', insideVisitId: inside.find(visit => visit.residentVehicleId && visit.residentVehicleId.equals(row._id))?._id.toString() ?? null })),
      inside: await views(inside as Row[]),
    };
  }

  /** A vehicle visit, or a registered resident vehicle, of this society. */
  async get(ctx: GuardContext, id: string) {
    const visit = await VehicleVisit.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (visit) return { kind: 'VISIT', ...(await views([visit as Row]))[0]! };
    const vehicle = await Vehicle.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (!vehicle) throw errors.notFound('Vehicle');
    const labels = await flatLabels([vehicle.flatId]);
    const recent = await VehicleVisit.find({ societyId: ctx.assignment.societyId, residentVehicleId: vehicle._id }).sort({ entryAt: -1 }).limit(10).lean();
    return { kind: 'REGISTERED', id: String(vehicle._id), registrationNumber: vehicle.registrationNumber, status: vehicle.status,
      flat: labels.get(String(vehicle.flatId)) ?? null, vehicleCategory: 'RESIDENT', recentVisits: await views(recent as Row[]) };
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
