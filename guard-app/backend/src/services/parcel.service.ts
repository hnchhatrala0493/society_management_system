import { Types } from 'mongoose';
import { NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { Parcel, Visitor, type ParcelDoc } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { deterministicId } from '../utils/crypto';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { audit } from './audit.service';
import { notify } from './notification.service';
import { categoryFilter, flatLabels, type GuardContext, type VisitorService } from './visitor.service';
import { filter as q } from '../utils/query';

type ParcelRow = ParcelDoc & { _id: Types.ObjectId };
export type ParcelInput = { clientRequestId: string; flatId: string; carrier: string; deliveryCategory: string; description?: string; packageCount: number;
  trackingRef?: string; photoKey?: string; notes?: string; deliveryVisitorId?: string };

function parcelView(row: ParcelRow, labels: Map<string, { id: string; label: string; blockName: string | null }>) {
  return { id: String(row._id), flat: labels.get(String(row.flatId)) ?? { id: String(row.flatId), label: 'Unknown flat', blockName: null },
    flatId: String(row.flatId), carrier: row.carrier ?? null, deliveryCategory: row.deliveryCategory ?? null, description: row.description ?? null,
    packageCount: row.packageCount ?? 1, trackingRef: row.trackingRef ?? null, photoKey: row.photoKey ?? null, notes: row.notes ?? null,
    status: row.status, gateId: row.gateId ? String(row.gateId) : null, receivedAt: row.createdAt,
    collectedAt: row.collectedAt ?? null, collectedByName: row.collectedByName ?? null };
}
const many = async (rows: ParcelRow[]) => { const labels = await flatLabels(rows.map(row => row.flatId)); return rows.map(row => parcelView(row, labels)); };

/** Parcels accepted at the gate, stored in the shared `deliveries` collection (status PENDING until collected). */
export class ParcelService {
  constructor(private visitors: VisitorService) {}

  private enabled(ctx: GuardContext) {
    if (!ctx.assignment.enabledModules.includes('deliveries')) throw errors.moduleDisabled('deliveries');
  }

  async create(ctx: GuardContext, input: ParcelInput) {
    this.enabled(ctx);
    const { societyId, gateId } = ctx.assignment;
    const residents = await this.visitors.verifyFlat(societyId, input.flatId);
    await this.visitors.verifyUpload(societyId, input.photoKey, ['parcel-photo', 'visitor-photo']);
    if (input.deliveryVisitorId && !await Visitor.exists({ _id: input.deliveryVisitorId, societyId, category: categoryFilter('Delivery') })) throw errors.notFound('Delivery visit');
    const id = new Types.ObjectId(deterministicId('guard-parcel', societyId, ctx.userId, input.clientRequestId));
    try {
      await Parcel.create({ _id: id, societyId, flatId: input.flatId, status: 'PENDING', carrier: input.carrier, gateId, guardId: ctx.assignment.guardId,
        receivedBy: ctx.userId, deliveryCategory: input.deliveryCategory as never, description: input.description, packageCount: input.packageCount,
        trackingRef: input.trackingRef, photoKey: input.photoKey, notes: input.notes, deliveryVisitorId: input.deliveryVisitorId });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const existing = await Parcel.findOne({ _id: id, societyId }).lean<ParcelRow>();
      if (!existing || String(existing.flatId) !== input.flatId) throw errors.conflict('IDEMPOTENCY_CONFLICT', 'clientRequestId was already used for a different parcel');
      return { parcel: (await many([existing]))[0]!, duplicate: true };
    }
    const row = (await Parcel.findById(id).lean<ParcelRow>())!;
    const parcel = (await many([row]))[0]!;
    await notify({ userIds: residents, societyId, app: 'resident', type: NOTIFICATION_TYPES.parcelArrived, title: 'Parcel received at the gate',
      message: `${input.packageCount} package(s) from ${input.carrier} are waiting for collection at ${ctx.assignment.gateName}.`, resourceType: 'parcel', resourceId: String(id) });
    await audit({ actorId: ctx.userId, societyId, action: 'guard.parcel.received', resourceType: 'parcel', resourceId: id });
    publish([rooms.society(societyId)], REALTIME_EVENTS.deliveryUpdated, { parcel });
    return { parcel, duplicate: false };
  }

  async list(ctx: GuardContext, status: 'PENDING' | 'HISTORY', query: PageInput & { from?: Date; to?: Date; flatId?: string }) {
    this.enabled(ctx);
    const filter = { societyId: ctx.assignment.societyId, status: status === 'PENDING' ? 'PENDING' : { $in: ['COLLECTED', 'RETURNED'] },
      ...(query.flatId ? { flatId: query.flatId } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}) };
    const [rows, total] = await Promise.all([
      Parcel.find(q(filter)).sort({ createdAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<ParcelRow[]>(),
      Parcel.countDocuments(q(filter)),
    ]);
    return pageResult(await many(rows), total, query);
  }

  async collect(ctx: GuardContext, id: string, input: { collectedByName: string; collectorUserId?: string; notes?: string }) {
    this.enabled(ctx);
    const { societyId } = ctx.assignment;
    const existing = await Parcel.findOne({ _id: id, societyId }).lean<ParcelRow>();
    if (!existing) throw errors.notFound('Parcel');
    if (existing.status !== 'PENDING') throw errors.conflict('PARCEL_ALREADY_COLLECTED', 'Parcel was already collected');
    if (input.collectorUserId && !(await this.visitors.residentIds(societyId, existing.flatId)).includes(input.collectorUserId)) {
      throw errors.forbidden('COLLECTOR_NOT_AUTHORIZED', 'The collector is not an approved resident of this flat');
    }
    const row = await Parcel.findOneAndUpdate({ _id: id, societyId, status: 'PENDING' }, { $set: {
      status: 'COLLECTED', collectedAt: new Date(), collectedByName: input.collectedByName, collectionHandledBy: ctx.userId,
      ...(input.notes ? { notes: [existing.notes, input.notes].filter(Boolean).join('\n') } : {}),
    } }, { returnDocument: 'after' }).lean<ParcelRow>();
    if (!row) throw errors.conflict('PARCEL_ALREADY_COLLECTED', 'Parcel was already collected');
    const parcel = (await many([row]))[0]!;
    await audit({ actorId: ctx.userId, societyId, action: 'guard.parcel.collected', resourceType: 'parcel', resourceId: id, changedFields: ['status', 'collectedByName'] });
    publish([rooms.society(societyId)], REALTIME_EVENTS.parcelCollected, { parcel });
    return parcel;
  }

  /**
   * Records what happened to the goods of a delivery visit, following the
   * society's parcel policy (ANY | GATE_ONLY | DOOR_ONLY):
   * - LEFT_AT_GATE: the gate takes custody; residents are notified to collect.
   * - HANDED_TO_RESIDENT: a resident collected at the gate; their name is recorded.
   * - DELIVERED_TO_DOOR: the courier went inside (visit must have checked in).
   * The flat always comes from the delivery visit, never from the client.
   */
  async handover(ctx: GuardContext, deliveryVisitorId: string, input: { clientRequestId: string; mode: 'LEFT_AT_GATE' | 'HANDED_TO_RESIDENT' | 'DELIVERED_TO_DOOR';
    packageCount: number; description?: string; collectedByName?: string; notes?: string; photoKey?: string }, policy: 'ANY' | 'GATE_ONLY' | 'DOOR_ONLY') {
    this.enabled(ctx);
    const { societyId, gateId } = ctx.assignment;
    const visit = await Visitor.findOne({ _id: deliveryVisitorId, societyId, category: categoryFilter('Delivery') }).lean();
    if (!visit) throw errors.notFound('Delivery visit');
    if (policy === 'GATE_ONLY' && input.mode === 'DELIVERED_TO_DOOR') throw errors.forbidden('HANDOVER_POLICY', 'This society only allows parcels to be left at the gate');
    if (policy === 'DOOR_ONLY' && input.mode === 'LEFT_AT_GATE') throw errors.forbidden('HANDOVER_POLICY', 'This society does not allow the gate to hold parcels');
    if (input.mode === 'DELIVERED_TO_DOOR' && !['CHECKED_IN', 'CHECKED_OUT'].includes(visit.status)) {
      throw errors.conflict('NOT_CHECKED_IN', 'Door delivery requires the delivery person to have been checked in after resident approval');
    }
    if (['REJECTED', 'CANCELLED'].includes(visit.status) && input.mode !== 'LEFT_AT_GATE') throw errors.conflict('VISITOR_REJECTED', 'This delivery was rejected or cancelled');
    if (input.mode === 'LEFT_AT_GATE') {
      const result = await this.create(ctx, { clientRequestId: input.clientRequestId, flatId: String(visit.flatId), carrier: visit.company ?? visit.fullName ?? 'Delivery',
        deliveryCategory: visit.deliveryCategory ?? 'Other', description: input.description, packageCount: input.packageCount, photoKey: input.photoKey,
        notes: input.notes, deliveryVisitorId });
      return { mode: input.mode, ...result };
    }
    if (input.mode === 'HANDED_TO_RESIDENT' && !input.collectedByName) throw errors.invalid('VALIDATION_ERROR', 'collectedByName is required', [{ path: 'collectedByName', code: 'required' }]);
    await this.visitors.verifyUpload(societyId, input.photoKey, ['parcel-photo', 'visitor-photo']);
    const id = new Types.ObjectId(deterministicId('guard-parcel', societyId, ctx.userId, input.clientRequestId));
    const now = new Date();
    try {
      await Parcel.create({ _id: id, societyId, flatId: visit.flatId, status: 'COLLECTED', carrier: visit.company ?? visit.fullName ?? 'Delivery', gateId,
        guardId: ctx.assignment.guardId, receivedBy: ctx.userId, deliveryCategory: (visit.deliveryCategory ?? 'Other') as never, description: input.description,
        packageCount: input.packageCount, photoKey: input.photoKey, notes: input.notes, deliveryVisitorId, collectedAt: now,
        collectedByName: input.mode === 'HANDED_TO_RESIDENT' ? input.collectedByName : 'Delivered to door', collectionHandledBy: ctx.userId });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const existing = await Parcel.findOne({ _id: id, societyId }).lean<ParcelRow>();
      if (!existing || String(existing.deliveryVisitorId) !== deliveryVisitorId) throw errors.conflict('IDEMPOTENCY_CONFLICT', 'clientRequestId was already used for a different handover');
      return { mode: input.mode, parcel: (await many([existing]))[0]!, duplicate: true };
    }
    const parcel = (await many([(await Parcel.findById(id).lean<ParcelRow>())!]))[0]!;
    await audit({ actorId: ctx.userId, societyId, action: 'guard.parcel.handed_over', resourceType: 'parcel', resourceId: id, changedFields: ['mode:' + input.mode] });
    publish([rooms.society(societyId)], REALTIME_EVENTS.deliveryUpdated, { parcel });
    return { mode: input.mode, parcel, duplicate: false };
  }
}
