import { Types } from 'mongoose';
import type { z } from 'zod';
import { SyncRecord } from '../models/guard';
import { Block, DomesticStaff, Flat, Notification, Parcel, StaffAttendance, Visitor, type VisitorDoc } from '../models/shared';
import type { SocietyService } from './society.service';
import type { PassService } from './pass.service';
import { sha256 } from '../utils/crypto';
import { AppError } from '../utils/http';
import { createParcelBody, collectParcelBody, createIncidentBody, vehicleCheckInBody } from '../validators/operations.validators';
import { createVisitorBody, cancelBody } from '../validators/visitor.validators';
import { objectId } from '../validators/common';
import type { syncBatchBody } from '../validators/sync.validators';
import { z as zod } from 'zod';
import type { IncidentService } from './incident.service';
import { notificationView } from './notification.service';
import type { ParcelService } from './parcel.service';
import { admittedStaff, type StaffService } from './staff.service';
import type { VehicleService } from './vehicle.service';
import { flatLabels, views, type GuardContext, type VisitorService } from './visitor.service';

type Batch = z.output<typeof syncBatchBody>;
type Record_ = Batch['records'][number];
export type SyncResult = { clientRecordId: string; operation: string; status: 'APPLIED' | 'DUPLICATE' | 'CONFLICT' | 'REJECTED' | 'FAILED';
  retryable: boolean; resourceId: string | null; data: unknown; error: { code: string; message: string; details?: unknown } | null; serverState?: unknown };
const idPayload = (key: string) => zod.object({ [key]: objectId }).passthrough();
const stableJson = (value: unknown): string => JSON.stringify(value, (_key, inner) => inner && typeof inner === 'object' && !Array.isArray(inner)
  ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b))) : inner);

/**
 * Applies offline records through the same services as online requests, so
 * authorization, validation and resident approval can never be bypassed.
 * Offline-created visitors always start as approval requests.
 */
export class SyncService {
  constructor(private services: { visitors: VisitorService; parcels: ParcelService; staff: StaffService; vehicles: VehicleService; incidents: IncidentService;
    society: SocietyService; passes: PassService }) {}

  /**
   * Reference data for offline use: only what the gate needs and is allowed to
   * see. No resident contact details, no pass tokens, no staff phone numbers.
   * The app must encrypt this cache and wipe it on DEVICE_REVOKED / sign-out.
   */
  async bootstrap(ctx: GuardContext) {
    const { societyId } = ctx.assignment;
    const { society, passes } = this.services;
    const [info, gates, settings, deliveryCompanies, blocks, flats, staff, expected] = await Promise.all([
      society.society(ctx), society.gates(ctx), society.settings(ctx), society.deliveryCompanies(ctx),
      Block.find({ societyId, status: 'ACTIVE' }).select('blockName blockCode totalFloors').sort({ blockCode: 1 }).lean(),
      Flat.find({ societyId, status: 'ACTIVE' }).select('_id').sort({ blockId: 1, floorNumber: 1, flatNumber: 1 }).limit(5000).lean(),
      ctx.assignment.enabledModules.includes('dailyHelp') ? DomesticStaff.find({ societyId, ...admittedStaff } as never).select('name category flatIds').limit(2000).lean() : [],
      ctx.assignment.settings.qrVisitorPassEnabled && ctx.assignment.enabledModules.includes('visitors')
        ? passes.expected(ctx, { page: 1, limit: 100 }).then(page => page.items) : [],
    ]);
    const labels = await flatLabels([...flats.map(row => row._id), ...staff.flatMap(row => row.flatIds ?? [])]);
    const full = await Flat.find({ _id: { $in: flats.map(row => row._id) } }).select('blockId floorNumber').lean();
    return {
      serverTime: new Date().toISOString(),
      cachePolicy: { maxAgeHours: 12, encryptAtRest: true, wipeOn: ['DEVICE_REVOKED', 'SIGN_OUT', 'GUARD_NOT_AUTHORIZED', 'ASSIGNMENT_CHANGED'],
        offlineEntry: 'MANUAL_VERIFICATION_REQUIRED', offlineCanApprove: false },
      assignment: ctx.assignment, society: info, gates: gates.items, settings, visitorCategories: society.visitorCategories(ctx).items,
      deliveryCompanies: deliveryCompanies.items,
      towers: blocks.map(row => ({ id: String(row._id), name: row.blockName, code: row.blockCode, totalFloors: row.totalFloors })),
      units: full.map(row => ({ id: String(row._id), label: labels.get(String(row._id))?.label ?? '', towerId: String(row.blockId), floorNumber: row.floorNumber })),
      dailyHelp: staff.map(row => ({ id: String(row._id), name: row.name, category: row.category, flats: (row.flatIds ?? []).map(id => labels.get(String(id))?.label ?? '') })),
      expectedVisitors: expected,
    };
  }

  private async apply(ctx: GuardContext, record: Record_): Promise<{ resourceId: string | null; data: unknown }> {
    const { visitors, parcels, staff, vehicles, incidents } = this.services;
    const payload = record.payload;
    switch (record.operation) {
      case 'visitor.create': {
        const input = createVisitorBody.parse({ ...payload, clientRequestId: record.clientRecordId, requestApproval: true });
        const result = await visitors.create(ctx, input);
        return { resourceId: result.visitor.id, data: result.visitor };
      }
      case 'visitor.check-in': case 'visitor.check-out': case 'visitor.cancel': {
        const { visitorId } = idPayload('visitorId').parse(payload) as { visitorId: string };
        const data = record.operation === 'visitor.check-in' ? await visitors.checkIn(ctx, visitorId)
          : record.operation === 'visitor.check-out' ? await visitors.checkOut(ctx, visitorId)
            : await visitors.cancel(ctx, visitorId, cancelBody.parse({ reason: payload.reason }).reason);
        return { resourceId: visitorId, data };
      }
      case 'parcel.create': {
        const result = await parcels.create(ctx, createParcelBody.parse({ ...payload, clientRequestId: record.clientRecordId }));
        return { resourceId: result.parcel.id, data: result.parcel };
      }
      case 'parcel.collect': {
        const { parcelId } = idPayload('parcelId').parse(payload) as { parcelId: string };
        const { parcelId: _ignored, ...rest } = payload;
        return { resourceId: parcelId, data: await parcels.collect(ctx, parcelId, collectParcelBody.parse(rest)) };
      }
      case 'staff.check-in': case 'staff.check-out': {
        const { staffId } = idPayload('staffId').parse(payload) as { staffId: string };
        return { resourceId: staffId, data: record.operation === 'staff.check-in' ? await staff.checkIn(ctx, staffId, { clientRequestId: record.clientRecordId }) : await staff.checkOut(ctx, staffId, { clientRequestId: record.clientRecordId }) };
      }
      case 'vehicle.check-in': {
        const result = await vehicles.checkIn(ctx, vehicleCheckInBody.parse({ ...payload, clientRequestId: record.clientRecordId }));
        return { resourceId: result.vehicle.id, data: result.vehicle };
      }
      case 'vehicle.check-out': {
        const { vehicleVisitId } = idPayload('vehicleVisitId').parse(payload) as { vehicleVisitId: string };
        return { resourceId: vehicleVisitId, data: await vehicles.checkOut(ctx, vehicleVisitId) };
      }
      case 'incident.create': {
        const result = await incidents.create(ctx, createIncidentBody.parse({ ...payload, clientRequestId: record.clientRecordId }));
        return { resourceId: result.incident.id, data: result.incident };
      }
    }
  }

  private async serverState(ctx: GuardContext, record: Record_) {
    const id = (record.payload as { visitorId?: unknown }).visitorId;
    if (!record.operation.startsWith('visitor.') || typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) return undefined;
    return this.services.visitors.get(ctx, id).catch(() => undefined);
  }

  async batch(ctx: GuardContext, input: Batch) {
    const ordered = [...input.records].sort((a, b) => (a.clientTimestamp?.getTime() ?? 0) - (b.clientTimestamp?.getTime() ?? 0));
    const results: SyncResult[] = [];
    for (const record of ordered) results.push(await this.one(ctx, record));
    const summary = Object.fromEntries(['APPLIED', 'DUPLICATE', 'CONFLICT', 'REJECTED', 'FAILED'].map(status => [status.toLowerCase(), results.filter(row => row.status === status).length]));
    return { serverTime: new Date().toISOString(), summary, results: input.records.map(record => results.find(row => row.clientRecordId === record.clientRecordId)!) };
  }

  private async one(ctx: GuardContext, record: Record_): Promise<SyncResult> {
    const payloadHash = sha256(stableJson({ operation: record.operation, payload: record.payload }));
    const base = { clientRecordId: record.clientRecordId, operation: record.operation };
    const previous = await SyncRecord.findOne({ userId: ctx.userId, clientRecordId: record.clientRecordId }).lean();
    if (previous) {
      if (previous.payloadHash !== payloadHash) {
        return { ...base, status: 'REJECTED', retryable: false, resourceId: null, data: null,
          error: { code: 'IDEMPOTENCY_CONFLICT', message: 'clientRecordId was already used for a different record' } };
      }
      if (previous.status !== 'FAILED') {
        return { ...base, status: 'DUPLICATE', retryable: false, resourceId: previous.resourceId ?? null, data: previous.result ?? null,
          error: previous.error?.code ? { code: previous.error.code, message: previous.error.message ?? '' } : null };
      }
    }
    let result: SyncResult;
    try {
      const applied = await this.apply(ctx, record);
      result = { ...base, status: 'APPLIED', retryable: false, resourceId: applied.resourceId, data: applied.data, error: null };
    } catch (error) {
      if (error instanceof zod.ZodError) {
        result = { ...base, status: 'REJECTED', retryable: false, resourceId: null, data: null,
          error: { code: 'VALIDATION_ERROR', message: 'Invalid record', details: error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })) } };
      } else if (error instanceof AppError && error.status === 409) {
        result = { ...base, status: 'CONFLICT', retryable: false, resourceId: null, data: null, error: { code: error.code, message: error.message },
          serverState: await this.serverState(ctx, record) };
      } else if (error instanceof AppError && error.status < 500 && error.status !== 429) {
        result = { ...base, status: 'REJECTED', retryable: false, resourceId: null, data: null, error: { code: error.code, message: error.message } };
      } else {
        result = { ...base, status: 'FAILED', retryable: true, resourceId: null, data: null,
          error: error instanceof AppError ? { code: error.code, message: error.message } : { code: 'INTERNAL_ERROR', message: 'Temporary failure. Retry later.' } };
      }
    }
    await SyncRecord.updateOne({ userId: ctx.userId, clientRecordId: record.clientRecordId }, {
      $set: { societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, operation: record.operation, payloadHash, status: result.status,
        resourceId: result.resourceId ?? undefined, result: result.data ?? undefined, error: result.error ? { code: result.error.code, message: result.error.message } : undefined,
        clientTimestamp: record.clientTimestamp, processedAt: new Date() },
      $inc: { attempts: previous ? 1 : 0 }, $setOnInsert: { userId: ctx.userId, clientRecordId: record.clientRecordId },
    }, { upsert: true });
    return result;
  }

  async status(ctx: GuardContext) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [counts, last, failed] = await Promise.all([
      SyncRecord.aggregate([{ $match: { userId: new Types.ObjectId(ctx.userId), processedAt: { $gte: since } } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      SyncRecord.findOne({ userId: ctx.userId }).sort({ processedAt: -1 }).select('processedAt').lean(),
      SyncRecord.find({ userId: ctx.userId, status: 'FAILED' }).sort({ processedAt: -1 }).limit(50).select('clientRecordId operation error attempts processedAt').lean(),
    ]);
    return { serverTime: new Date().toISOString(), lastSyncedAt: last?.processedAt ?? null,
      last7Days: Object.fromEntries(counts.map(row => [String(row._id).toLowerCase(), row.count])),
      retryable: failed.map(row => ({ clientRecordId: row.clientRecordId, operation: row.operation, error: row.error, attempts: row.attempts, processedAt: row.processedAt })) };
  }

  /** Incremental pull: records changed since `since` for the guard's society/gate. */
  async changes(ctx: GuardContext, since: Date, limit: number) {
    const serverTime = new Date();
    const { societyId, gateId } = ctx.assignment;
    const [visitors, parcels, notifications, staff] = await Promise.all([
      Visitor.find({ societyId, $or: [{ gateId }, { status: 'CHECKED_IN' }], updatedAt: { $gt: since, $lte: serverTime } }).sort({ updatedAt: 1 }).limit(limit + 1)
        .lean<(VisitorDoc & { _id: Types.ObjectId })[]>(),
      Parcel.find({ societyId, updatedAt: { $gt: since, $lte: serverTime } }).sort({ updatedAt: 1 }).limit(limit + 1).lean(),
      Notification.find({ userId: ctx.userId, createdAt: { $gt: since, $lte: serverTime } }).sort({ createdAt: 1 }).limit(limit + 1).lean(),
      StaffAttendance.find({ societyId, updatedAt: { $gt: since, $lte: serverTime } }).sort({ updatedAt: 1 }).limit(limit + 1).lean(),
    ]);
    return {
      serverTime: serverTime.toISOString(),
      hasMore: [visitors, parcels, notifications, staff].some(rows => rows.length > limit),
      visitors: await views(visitors.slice(0, limit)),
      parcels: parcels.slice(0, limit).map(row => ({ id: String(row._id), flatId: String(row.flatId), status: row.status, carrier: row.carrier ?? null, updatedAt: row.updatedAt })),
      notifications: notifications.slice(0, limit).map(notificationView),
      staffAttendance: staff.slice(0, limit).map(row => ({ id: String(row._id), staffId: String(row.staffId), inAt: row.inAt, outAt: row.outAt ?? null, updatedAt: row.updatedAt })),
    };
  }
}
