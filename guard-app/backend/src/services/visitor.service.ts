import { Types, type QueryFilter } from 'mongoose';
import type { Env } from '../config/env';
import { categoryCode, INCIDENT_NOTIFY_ROLES, NOTIFICATION_TYPES, REALTIME_EVENTS, type ApprovalStatus, type LifecycleStatus, type VisitorCategory, type VisitStatus } from '../constants';
import { Upload } from '../models/guard';
import { AdminGrant, AuditLog, Block, Flat, Gate, ResidentMedia, RoleOverride, SecurityGuard, SocietyMembership, SocietySettings, User, Visitor, type VisitorDoc } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { deterministicId } from '../utils/crypto';
import { AppError, errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { minutesBetween } from '../utils/time';
import { maskMobile, normalizeMobile } from '../utils/phone';
import type { Assignment } from './assignment.service';
import { audit } from './audit.service';
import { logger } from '../config/logger';
import { notify } from './notification.service';
import type { StorageService } from './storage.service';
import { societyRules } from './society-rules';
import { filter as q } from '../utils/query';

export type GuardContext = { userId: string; sessionId: string; assignment: Assignment };
type Lean<T> = T & { _id: Types.ObjectId };

export type VisitorInput = {
  clientRequestId: string; flatId: string; name: string; category: VisitorCategory; purpose: string;
  mobileNumber?: string; countryCode?: string; visitorCount?: number; vehicleNumber?: string; vehicleType?: string;
  photoKey?: string; notes?: string; company?: string; deliveryCategory?: string; serviceType?: string; requestApproval?: boolean;
};
export type VisitorChanges = Partial<Pick<VisitorInput, 'name' | 'purpose' | 'mobileNumber' | 'countryCode' | 'visitorCount' | 'vehicleNumber' | 'vehicleType' | 'photoKey' | 'notes' | 'company'>>;
export type VisitorListQuery = PageInput & {
  status?: string; approvalStatus?: ApprovalStatus; visitStatus?: VisitStatus; category?: string | string[]; blockId?: string; flatId?: string;
  search?: string; from?: Date; to?: Date; scope?: 'gate' | 'society'; lifecycleStatus?: LifecycleStatus;
};
/** Maps a v1 lifecycle filter onto the canonical/derived filters. */
const lifecycleToQuery = (value?: LifecycleStatus): Partial<VisitorListQuery> => !value ? {}
  : value === 'EXPIRED' ? { approvalStatus: 'EXPIRED' } : value === 'PENDING' ? { approvalStatus: 'PENDING' }
    : value === 'APPROVED' ? { visitStatus: 'READY_FOR_CHECK_IN' } : { status: value };

const MAX_APPROVAL_REQUESTS = 5;
const RESEND_COOLDOWN_MS = 30_000;
/** Household roles that may approve visitors unless the platform overrides the role (backend/src/access/catalog.ts). */
const HOUSEHOLD_ROLES = ['RESIDENT_OWNER', 'RESIDENT_TENANT', 'FAMILY_MEMBER'];
/** Largest photo the Resident API keeps (backend/src/media.ts IMAGE_LIMIT). */
const RESIDENT_PHOTO_BYTES = 512 * 1024;
const TERMINAL = ['CHECKED_OUT', 'REJECTED', 'CANCELLED'];
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Case-insensitive category match: the Resident API stores e.g. "Service provider", this API "Service Provider". */
export const categoryFilter = (category: string | string[]) => ({ $in: (Array.isArray(category) ? category : [category]).map(value => new RegExp('^' + escapeRegex(value) + '$', 'i')) });

/** API v1 lifecycle status: the canonical status with time-based expiry applied. */
export function lifecycleStatus(row: { status: string; approvalExpiresAt?: Date | null }, now = new Date()): LifecycleStatus {
  if ((row.status === 'PENDING' || row.status === 'APPROVED') && (!row.approvalExpiresAt || row.approvalExpiresAt <= now)) return 'EXPIRED';
  return row.status as LifecycleStatus;
}
const displayName = (fullName?: string | null) => {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Resident';
  return parts.length === 1 ? parts[0]! : parts[0] + ' ' + parts.at(-1)![0] + '.';
};

/** Derives the approval and visit statuses from the canonical shared status. */
export function deriveStatuses(row: { status: string; approvalExpiresAt?: Date | null }, now = new Date()): { approvalStatus: ApprovalStatus; visitStatus: VisitStatus } {
  const expired = !row.approvalExpiresAt || row.approvalExpiresAt <= now;
  switch (row.status) {
    case 'PENDING': return { approvalStatus: expired ? 'EXPIRED' : 'PENDING', visitStatus: 'AWAITING_APPROVAL' };
    case 'APPROVED': return expired ? { approvalStatus: 'EXPIRED', visitStatus: 'AWAITING_APPROVAL' } : { approvalStatus: 'APPROVED', visitStatus: 'READY_FOR_CHECK_IN' };
    case 'REJECTED': return { approvalStatus: 'REJECTED', visitStatus: 'DENIED' };
    case 'CHECKED_IN': return { approvalStatus: 'APPROVED', visitStatus: 'CHECKED_IN' };
    case 'CHECKED_OUT': return { approvalStatus: 'APPROVED', visitStatus: 'CHECKED_OUT' };
    default: return { approvalStatus: 'CANCELLED', visitStatus: 'CANCELLED' };
  }
}

/** Filter equivalent of a derived status, for list queries. */
function derivedFilter(query: Pick<VisitorListQuery, 'approvalStatus' | 'visitStatus'>, now: Date): QueryFilter<VisitorDoc> {
  const live = { approvalExpiresAt: { $gt: now } };
  const dead = { $or: [{ approvalExpiresAt: { $lte: now } }, { approvalExpiresAt: null }] };
  const approval: Record<ApprovalStatus, QueryFilter<VisitorDoc>> = {
    PENDING: { status: 'PENDING', ...live },
    APPROVED: { $or: [{ status: 'APPROVED', ...live }, { status: { $in: ['CHECKED_IN', 'CHECKED_OUT'] } }] },
    REJECTED: { status: 'REJECTED' },
    EXPIRED: { status: { $in: ['PENDING', 'APPROVED'] }, ...dead },
    CANCELLED: { status: 'CANCELLED' },
  };
  const visit: Record<VisitStatus, QueryFilter<VisitorDoc>> = {
    AWAITING_APPROVAL: { $or: [{ status: 'PENDING' }, { status: 'APPROVED', ...dead }] },
    READY_FOR_CHECK_IN: { status: 'APPROVED', ...live },
    CHECKED_IN: { status: 'CHECKED_IN' }, CHECKED_OUT: { status: 'CHECKED_OUT' },
    CANCELLED: { status: 'CANCELLED' }, DENIED: { status: 'REJECTED' },
  };
  const parts = [query.approvalStatus && approval[query.approvalStatus], query.visitStatus && visit[query.visitStatus]].filter(Boolean) as QueryFilter<VisitorDoc>[];
  return parts.length ? { $and: parts } : {};
}

export async function flatLabels(ids: (Types.ObjectId | string)[]) {
  const flats = ids.length ? await Flat.find({ _id: { $in: [...new Set(ids.map(String))] } }).select('blockId flatNumber').lean() : [];
  const blocks = flats.length ? await Block.find({ _id: { $in: flats.map(row => row.blockId) } }).select('blockCode blockName').lean() : [];
  return new Map(flats.map(flat => {
    const block = blocks.find(row => row._id.equals(flat.blockId));
    const prefix = block ? block.blockCode + '-' : '';
    return [String(flat._id), { id: String(flat._id), label: flat.flatNumber.startsWith(prefix) ? flat.flatNumber : prefix + flat.flatNumber, blockName: block?.blockName ?? null }];
  }));
}

export function visitorView(row: Lean<VisitorDoc>, flats: Map<string, { id: string; label: string; blockName: string | null }>, options: { fullMobile?: boolean } = {}) {
  const now = new Date();
  return {
    id: String(row._id), societyId: String(row.societyId), gateId: row.gateId ? String(row.gateId) : null,
    flat: flats.get(String(row.flatId)) ?? { id: String(row.flatId), label: 'Unknown flat', blockName: null },
    flatId: String(row.flatId), name: row.fullName ?? '', category: row.category ?? 'Other', categoryCode: categoryCode(row.category), purpose: row.purpose ?? '',
    mobileNumber: options.fullMobile ? row.mobileNumber ?? null : maskMobile(row.mobileNumber),
    visitorCount: row.visitorCount ?? 1, vehicleNumber: row.vehicleNumber ?? null, vehicleType: row.vehicleType ?? null,
    company: row.company ?? null, deliveryCategory: row.deliveryCategory ?? null, serviceType: row.serviceType ?? null,
    photoKey: row.photoKey ?? null, hasPhoto: Boolean(row.photoKey), notes: row.notes ?? null, source: row.source ?? 'GATE',
    status: row.status, lifecycleStatus: lifecycleStatus(row, now), ...deriveStatuses(row, now),
    escalatedAt: row.escalatedAt ?? null, checkInGateId: row.checkInGateId ? String(row.checkInGateId) : null, checkOutGateId: row.checkOutGateId ? String(row.checkOutGateId) : null,
    approvalRequestedAt: row.approvalRequestedAt ?? null, approvalExpiresAt: row.approvalExpiresAt ?? null,
    approvalRequestCount: row.approvalRequestCount ?? 0, decidedAt: row.decidedAt ?? null,
    entryTime: row.checkedInAt ?? null, exitTime: row.checkedOutAt ?? null, cancelReason: row.cancelReason ?? null, rejectionReason: row.rejectionReason ?? null,
    durationMinutes: row.checkedInAt ? minutesBetween(row.checkedInAt, row.checkedOutAt ?? now) : null,
    entryType: row.invitationId ? 'INVITATION' : 'WALK_IN', invitationId: row.invitationId ? String(row.invitationId) : null,
    preCheckout: { status: row.preCheckoutStatus ?? 'NOT_REQUESTED', expectedDepartureAt: row.expectedDepartureAt ?? null, note: row.preCheckoutNote ?? null,
      requestedAt: row.preCheckoutRequestedAt ?? null, confirmedAt: row.preCheckoutConfirmedAt ?? null },
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}
export type VisitorView = ReturnType<typeof visitorView>;

async function view(row: Lean<VisitorDoc>, fullMobile = true) {
  return visitorView(row, await flatLabels([row.flatId]), { fullMobile });
}
export async function views(rows: Lean<VisitorDoc>[]) {
  const labels = await flatLabels(rows.map(row => row.flatId));
  return rows.map(row => visitorView(row, labels));
}

const stateError = (row: { status: string; approvalExpiresAt?: Date | null }, action: string) => {
  const { approvalStatus } = deriveStatuses(row);
  if (action === 'check-in') {
    if (row.status === 'CHECKED_IN') return errors.conflict('ALREADY_CHECKED_IN', 'Visitor is already checked in');
    if (row.status === 'CHECKED_OUT') return errors.conflict('ALREADY_CHECKED_OUT', 'Visit already completed');
    if (approvalStatus === 'PENDING') return errors.conflict('APPROVAL_PENDING', 'Resident approval is still pending');
    if (approvalStatus === 'EXPIRED') return errors.conflict('APPROVAL_EXPIRED', 'Resident approval expired. Request approval again.');
    if (row.status === 'REJECTED') return errors.conflict('VISITOR_REJECTED', 'Resident rejected this visitor');
  }
  if (action === 'check-out') {
    if (row.status === 'CHECKED_OUT') return errors.conflict('ALREADY_CHECKED_OUT', 'Visitor is already checked out');
    return errors.conflict('NOT_CHECKED_IN', 'Visitor is not checked in');
  }
  if (row.status === 'CANCELLED') return errors.conflict('VISIT_CANCELLED', 'Visit was cancelled');
  return errors.conflict('INVALID_STATUS_TRANSITION', `Cannot ${action} a visitor in status ${row.status}`);
};

export class VisitorService {
  constructor(private env: Env, private storage?: StorageService) {}

  private gateScope(ctx: GuardContext) {
    return { societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId };
  }
  private societyScope(ctx: GuardContext) {
    return { societyId: ctx.assignment.societyId };
  }
  private emit(ctx: GuardContext, event: string, payload: unknown) {
    publish([rooms.gate(ctx.assignment.societyId, ctx.assignment.gateId), rooms.society(ctx.assignment.societyId)], event, payload as object);
    publish([rooms.gate(ctx.assignment.societyId, ctx.assignment.gateId)], REALTIME_EVENTS.dashboardUpdated, { societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId });
  }

  /** Flat must be active, belong to the assigned society and have at least one approved resident. */
  async verifyFlat(societyId: string, flatId: string) {
    const flat = await Flat.findOne({ _id: flatId, societyId, status: 'ACTIVE' }).select('blockId').lean();
    if (!flat || !await Block.exists({ _id: flat.blockId, societyId, status: 'ACTIVE' })) throw errors.notFound('Flat');
    const residents = await this.residentIds(societyId, flatId);
    if (!residents.length) throw errors.conflict('NO_ACTIVE_RESIDENT', 'No approved resident is available to approve visitors for this flat');
    return residents;
  }

  async residentIds(societyId: string, flatId: string | Types.ObjectId) {
    const now = new Date();
    const rows = await SocietyMembership.find({ societyId, flatId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: now } }] })
      .select('userId').lean();
    return rows.map(row => String(row.userId));
  }

  /** The members of a flat who may answer a visitor request: the same rule the Resident API applies to the decision. */
  async approverIds(societyId: string, flatId: string | Types.ObjectId) {
    const [members, overrides] = await Promise.all([
      SocietyMembership.find({ societyId, flatId, status: 'APPROVED', $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('userId role').lean(),
      RoleOverride.find({ code: { $in: HOUSEHOLD_ROLES } }).lean<{ code: string; permissions: { code: string; scope: string }[] }[]>(),
    ]);
    const may = (role: string) => {
      const override = overrides.find(row => row.code === role);
      return override ? override.permissions.some(grant => grant.code === 'visitors:approve' && ['FLAT', 'SOCIETY'].includes(grant.scope)) : HOUSEHOLD_ROLES.includes(role);
    };
    return [...new Set(members.filter(row => may(row.role)).map(row => String(row.userId)))];
  }

  private async requireApprovers(societyId: string, flatId: string | Types.ObjectId) {
    const approvers = await this.approverIds(societyId, flatId);
    if (!approvers.length) throw errors.conflict('NO_APPROVER', 'Nobody in this flat may approve visitors. Contact the society office.');
    return approvers;
  }

  /** Copies the gate photo to the shared private images, where the flat's residents can see it. Never blocks the entry. */
  private async sharePhoto(ctx: GuardContext, id: Types.ObjectId, photoKey?: string) {
    if (!photoKey || !this.storage) return;
    try {
      const { mime, body } = await this.storage.readKey(ctx.assignment.societyId, photoKey);
      if (body.length > RESIDENT_PHOTO_BYTES) { await ResidentMedia.deleteOne({ kind: 'VISITOR', ownerId: id }); return; }
      await ResidentMedia.updateOne({ kind: 'VISITOR', ownerId: id }, { $set: { societyId: ctx.assignment.societyId, mime, bytes: body.length, content: body, uploadedBy: ctx.userId } }, { upsert: true });
    } catch {
      logger.warn({ visitorId: String(id) }, 'Visitor photo could not be shared with the flat');
    }
  }

  /** The photo taken at the gate, for guards of the society. */
  async photo(ctx: GuardContext, id: string) {
    const row = await Visitor.findOne({ _id: id, ...this.societyScope(ctx) }).select('photoKey').lean();
    if (!row?.photoKey || !this.storage) throw errors.notFound('Photo');
    const file = await this.storage.readKey(ctx.assignment.societyId, row.photoKey).catch(() => { throw errors.notFound('Photo'); });
    return { photo: `data:${file.mime};base64,${file.body.toString('base64')}` };
  }

  async verifyUpload(societyId: string, key: string | undefined, purposes: string[]) {
    if (!key) return;
    if (!await Upload.exists(q({ societyId, storageKey: key, purpose: { $in: purposes } }))) {
      throw errors.invalid('INVALID_UPLOAD', 'Attachment not found for this society');
    }
  }

  async create(ctx: GuardContext, input: VisitorInput) {
    const { societyId } = ctx.assignment;
    await this.verifyFlat(societyId, input.flatId);
    const request = input.requestApproval !== false;
    const approvers = request ? await this.requireApprovers(societyId, input.flatId) : [];
    await this.verifyUpload(societyId, input.photoKey, ['visitor-photo']);
    const mobile = input.mobileNumber ? normalizeMobile(input.countryCode ?? '+91', input.mobileNumber).e164 : undefined;
    if (!mobile && ['guest', 'family', 'friend'].includes(input.category.toLowerCase()) && (await societyRules(societyId)).visitors?.walkInMobileRequired) {
      throw errors.invalid('MOBILE_REQUIRED', 'Your society asks for the mobile number of every guest');
    }
    const id = new Types.ObjectId(deterministicId('guard-visitor', societyId, ctx.userId, input.clientRequestId));
    const now = new Date();
    const record = {
      _id: id, societyId, gateId: ctx.assignment.gateId, guardId: ctx.assignment.guardId, flatId: input.flatId,
      fullName: input.name, category: input.category, purpose: input.purpose, mobileNumber: mobile, visitorCount: input.visitorCount ?? 1,
      vehicleNumber: input.vehicleNumber, vehicleType: input.vehicleType, photoKey: input.photoKey, notes: input.notes,
      company: input.company, deliveryCategory: input.deliveryCategory, serviceType: input.serviceType,
      source: 'GATE' as const, createdBy: ctx.userId, status: 'PENDING' as const,
      // A draft (requestApproval=false) is created already expired so residents never see it until requested.
      approvalExpiresAt: request ? new Date(now.getTime() + this.env.APPROVAL_EXPIRY_MINUTES * 60_000) : now,
      ...(request ? { approvalRequestedAt: now, approvalRequestCount: 1 } : { approvalRequestCount: 0 }),
    };
    try {
      await Visitor.create(record as never);
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const existing = await Visitor.findOne({ _id: id, societyId }).lean<Lean<VisitorDoc>>();
      if (!existing || String(existing.flatId) !== input.flatId || existing.fullName !== input.name) {
        throw errors.conflict('IDEMPOTENCY_CONFLICT', 'clientRequestId was already used for a different visitor');
      }
      return { visitor: await view(existing), duplicate: true };
    }
    const row = (await Visitor.findById(id).lean<Lean<VisitorDoc>>())!;
    const result = await view(row);
    await this.sharePhoto(ctx, id, input.photoKey);
    if (request) await this.notifyResidents(row, approvers);
    await audit({ actorId: ctx.userId, societyId, action: 'guard.visitor.created', resourceType: 'visitor', resourceId: id,
      changedFields: Object.keys(input).filter(key => key !== 'mobileNumber') });
    this.emit(ctx, REALTIME_EVENTS.visitorCreated, { visitor: result });
    return { visitor: result, duplicate: false };
  }

  /** Asks the people who may decide. */
  private async notifyResidents(row: Lean<VisitorDoc>, userIds: string[]) {
    const flat = (await flatLabels([row.flatId])).get(String(row.flatId));
    const delivery = row.category === 'Delivery';
    await notify({
      userIds, societyId: String(row.societyId), app: 'resident',
      type: delivery ? NOTIFICATION_TYPES.deliveryRequest : NOTIFICATION_TYPES.visitorApprovalRequest,
      title: delivery ? 'Delivery Entry Request' : 'Guest Entry Request',
      message: ['A visitor is waiting at your society gate.', `Visitor: ${row.fullName ?? 'Visitor'}${row.company ? ' (' + row.company + ')' : ''}`, `Purpose: ${row.purpose ?? 'Visit'}`,
        `Flat: ${flat?.label ?? 'your flat'}`].join('\n'),
      resourceType: 'Visitor', resourceId: String(row._id),
    });
  }

  async list(ctx: GuardContext, input: VisitorListQuery) {
    const query = { ...input, ...lifecycleToQuery(input.lifecycleStatus) };
    const now = new Date();
    // Only flats of the guard's own society can match, whatever block id the client sends.
    const blockFlats = query.blockId ? await Flat.distinct('_id', { societyId: ctx.assignment.societyId, blockId: query.blockId }) : undefined;
    const filter: QueryFilter<VisitorDoc> = {
      ...(query.scope === 'society' ? this.societyScope(ctx) : this.gateScope(ctx)),
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.category ? { category: categoryFilter(query.category) } : {}),
      ...(query.flatId ? { flatId: query.flatId } : blockFlats ? { flatId: { $in: blockFlats as Types.ObjectId[] } } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}),
      ...derivedFilter(query, now),
    };
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), 'i');
      // A mobile number is matched by its last digits (at least four), since lists show it masked.
      const digits = /^[+\d\s()-]+$/.test(query.search) ? query.search.replace(/\D/g, '') : '';
      Object.assign(filter, { $and: [...((filter.$and as QueryFilter<VisitorDoc>[]) ?? []), { $or: [{ fullName: pattern }, { vehicleNumber: pattern }, { company: pattern },
        ...(digits.length >= 4 ? [{ mobileNumber: new RegExp(digits + '$') }] : [])] }] });
    }
    const [rows, total] = await Promise.all([
      Visitor.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<Lean<VisitorDoc>[]>(),
      Visitor.countDocuments(filter),
    ]);
    return pageResult(await views(rows), total, query);
  }

  pending(ctx: GuardContext, page: PageInput & { category?: string | string[] }) { return this.list(ctx, { ...page, approvalStatus: 'PENDING' }); }
  approved(ctx: GuardContext, page: PageInput & { category?: string | string[] }) { return this.list(ctx, { ...page, visitStatus: 'READY_FOR_CHECK_IN' }); }
  inside(ctx: GuardContext, page: PageInput & { category?: string | string[]; search?: string; blockId?: string; flatId?: string }) { return this.list(ctx, { ...page, status: 'CHECKED_IN', scope: 'society' }); }
  /** Completed, denied, cancelled and expired visits at the guard's gate. */
  async history(ctx: GuardContext, query: VisitorListQuery) {
    const now = new Date();
    const filter: QueryFilter<VisitorDoc> = {
      ...this.gateScope(ctx),
      $or: [{ status: { $in: TERMINAL as never } }, { status: { $in: ['PENDING', 'APPROVED'] }, approvalExpiresAt: { $lte: now } }],
      ...(query.category ? { category: categoryFilter(query.category) } : {}),
      ...(query.flatId ? { flatId: query.flatId } : {}),
      ...(query.from || query.to ? { createdAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      Visitor.find(filter).sort({ updatedAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<Lean<VisitorDoc>[]>(),
      Visitor.countDocuments(filter),
    ]);
    return pageResult(await views(rows), total, query);
  }

  /** Detail is readable across the guard's society (visitors may exit via another gate). */
  async get(ctx: GuardContext, id: string, category?: string[]) {
    const row = await Visitor.findOne({ _id: id, ...this.societyScope(ctx), ...(category ? { category: categoryFilter(category) } : {}) }).lean<Lean<VisitorDoc>>();
    if (!row) throw errors.notFound('Visitor');
    const [visitor, members] = await Promise.all([view(row), SocietyMembership.find({ ...this.societyScope(ctx), flatId: row.flatId, status: 'APPROVED',
      $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('userId residentType').lean()]);
    const primary = members.find(member => member.residentType === 'OWNER') ?? members[0];
    const resident = primary && await User.findById(primary.userId).select('fullName').lean();
    return { ...visitor, residentName: resident ? displayName(resident.fullName) : null };
  }

  async update(ctx: GuardContext, id: string, changes: VisitorChanges) {
    const existing = await Visitor.findOne({ _id: id, ...this.gateScope(ctx) }).lean<Lean<VisitorDoc>>();
    if (!existing) throw errors.notFound('Visitor');
    const keys = Object.keys(changes);
    const notesOnly = keys.every(key => key === 'notes');
    if (TERMINAL.includes(existing.status) || (existing.status !== 'PENDING' && !notesOnly)) {
      throw errors.conflict('VISITOR_LOCKED', 'Only notes can be changed after the resident decision');
    }
    await this.verifyUpload(ctx.assignment.societyId, changes.photoKey, ['visitor-photo']);
    const set: Record<string, unknown> = {
      ...(changes.name !== undefined && { fullName: changes.name }),
      ...(changes.purpose !== undefined && { purpose: changes.purpose }),
      ...(changes.mobileNumber !== undefined && { mobileNumber: normalizeMobile(changes.countryCode ?? '+91', changes.mobileNumber).e164 }),
      ...(changes.visitorCount !== undefined && { visitorCount: changes.visitorCount }),
      ...(changes.vehicleNumber !== undefined && { vehicleNumber: changes.vehicleNumber }),
      ...(changes.vehicleType !== undefined && { vehicleType: changes.vehicleType }),
      ...(changes.photoKey !== undefined && { photoKey: changes.photoKey }),
      ...(changes.notes !== undefined && { notes: changes.notes }),
      ...(changes.company !== undefined && { company: changes.company }),
    };
    const row = await Visitor.findOneAndUpdate({ _id: id, ...this.gateScope(ctx), status: existing.status, updatedAt: existing.updatedAt },
      { $set: set }, { returnDocument: 'after' }).lean<Lean<VisitorDoc>>();
    if (!row) throw errors.conflict('VISITOR_STATE_CHANGED', 'Visitor changed concurrently. Reload and try again.');
    await this.sharePhoto(ctx, row._id, changes.photoKey);
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.visitor.updated', resourceType: 'visitor', resourceId: id, changedFields: keys });
    return view(row);
  }

  async checkIn(ctx: GuardContext, id: string, category?: string[]) {
    const now = new Date();
    const scope = { _id: id, ...this.gateScope(ctx), ...(category ? { category: categoryFilter(category) } : {}) };
    // Atomic precondition: resident-approved, approval unexpired, at the guard's assigned gate.
    const row = await Visitor.findOneAndUpdate(
      { ...scope, status: 'APPROVED', decisionBy: { $type: 'objectId' }, approvalExpiresAt: { $gt: now } },
      { $set: { status: 'CHECKED_IN', checkedInAt: now, checkInGateId: ctx.assignment.gateId, checkedInBy: ctx.userId, lastGateActorId: ctx.userId } },
      { returnDocument: 'after' },
    ).lean<Lean<VisitorDoc>>();
    if (!row) {
      const existing = await Visitor.findOne(scope).lean<Lean<VisitorDoc>>();
      if (!existing) throw errors.notFound('Visitor');
      throw stateError(existing, 'check-in');
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.visitor.checked_in', resourceType: 'visitor', resourceId: id });
    const result = await view(row);
    await this.tellResidents(row, NOTIFICATION_TYPES.visitorCheckedIn, 'Visitor entered', `${result.name} entered through ${ctx.assignment.gateName}.`);
    this.emit(ctx, REALTIME_EVENTS.visitorCheckedIn, { visitor: result });
    return result;
  }

  async checkOut(ctx: GuardContext, id: string, category?: string[], input: { gateId?: string; verificationNote?: string } = {}) {
    this.requireGate(ctx, input.gateId);
    const now = new Date();
    const scope = { _id: id, ...this.societyScope(ctx), ...(category ? { category: categoryFilter(category) } : {}) };
    const row = await Visitor.findOneAndUpdate({ ...scope, status: 'CHECKED_IN' },
      { $set: { status: 'CHECKED_OUT', checkedOutAt: now, checkOutGateId: ctx.assignment.gateId, checkedOutBy: ctx.userId, lastGateActorId: ctx.userId,
        ...(input.verificationNote && { checkOutNote: input.verificationNote }) } },
      { returnDocument: 'after' }).lean<Lean<VisitorDoc>>();
    if (!row) {
      const existing = await Visitor.findOne(scope).lean<Lean<VisitorDoc>>();
      if (!existing) throw errors.notFound('Visitor');
      throw stateError(existing, 'check-out');
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.visitor.checked_out', resourceType: 'visitor', resourceId: id });
    const result = await view(row);
    await this.tellResidents(row, NOTIFICATION_TYPES.visitorCheckedOut, 'Visitor left', `${result.name} left through ${ctx.assignment.gateName}.`);
    this.emit(ctx, REALTIME_EVENTS.visitorCheckedOut, { visitor: result });
    return result;
  }

  async cancel(ctx: GuardContext, id: string, reason?: string, onlyPending = false) {
    const row = await Visitor.findOneAndUpdate({ _id: id, ...this.gateScope(ctx), status: { $in: onlyPending ? ['PENDING'] : ['PENDING', 'APPROVED'] } },
      { $set: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, lastGateActorId: ctx.userId } }, { returnDocument: 'after' })
      .lean<Lean<VisitorDoc>>();
    if (!row) {
      const existing = await Visitor.findOne({ _id: id, ...this.gateScope(ctx) }).lean<Lean<VisitorDoc>>();
      if (!existing) throw errors.notFound('Visitor');
      if (existing.status === 'CANCELLED') throw errors.conflict('VISIT_CANCELLED', 'Visit was already cancelled');
      throw errors.conflict('INVALID_STATUS_TRANSITION', `Cannot cancel a visitor in status ${existing.status}`);
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: onlyPending ? 'guard.approval.cancelled' : 'guard.visitor.cancelled', resourceType: 'visitor', resourceId: id });
    const result = await view(row);
    if (row.approvalRequestCount) await this.tellResidents(row, NOTIFICATION_TYPES.visitorCancelled, 'Visitor cancelled', `The gate cancelled the visit of ${result.name}.`);
    this.emit(ctx, REALTIME_EVENTS.visitorApprovalUpdated, { visitor: result });
    return result;
  }

  /** The client may name its gate, but only to confirm the gate the server already assigned. */
  requireGate(ctx: GuardContext, gateId?: string) {
    if (gateId && gateId !== ctx.assignment.gateId) throw errors.forbidden('GATE_NOT_ASSIGNED', 'You are not assigned to this gate');
  }

  async tellResidents(row: Pick<Lean<VisitorDoc>, '_id' | 'societyId' | 'flatId'>, type: string, title: string, message: string) {
    await notify({ userIds: await this.residentIds(String(row.societyId), row.flatId), societyId: String(row.societyId), app: 'resident', type, title, message,
      resourceType: 'Visitor', resourceId: String(row._id) });
  }

  /**
   * Walk-in at the gate. When the society requires resident approval (the default) this creates the usual request and the
   * visitor waits; otherwise the guard admits the visitor at once and the household is told.
   */
  async manualCheckIn(ctx: GuardContext, input: VisitorInput & { mobileNumber: string; gateId?: string; verificationNote?: string }) {
    const { gateId: requestedGate, verificationNote, ...details } = input;
    this.requireGate(ctx, requestedGate);
    const { societyId, gateId } = ctx.assignment;
    const mobile = normalizeMobile(input.countryCode ?? '+91', input.mobileNumber).e164;
    const id = new Types.ObjectId(deterministicId('guard-visitor', societyId, ctx.userId, input.clientRequestId));
    const now = new Date();
    const open = { $or: [{ status: 'CHECKED_IN' }, { status: { $in: ['PENDING', 'APPROVED'] }, approvalExpiresAt: { $gt: now } }] };
    if (await Visitor.exists(q({ _id: { $ne: id }, societyId, flatId: input.flatId, mobileNumber: mobile, ...open }))) {
      throw errors.conflict('DUPLICATE_ENTRY', 'This visitor already has an open entry for this flat');
    }
    const settings = await SocietySettings.findOne({ societyId }).select('visitorApprovalRequired').lean();
    const approvalRequired = settings?.visitorApprovalRequired !== false;
    const { visitor, duplicate } = await this.create(ctx, { ...details, requestApproval: approvalRequired });
    if (!duplicate) await audit({ actorId: ctx.userId, societyId, action: 'guard.visitor.manual_entry', resourceType: 'visitor', resourceId: id });
    if (approvalRequired) return { visitor, approvalRequired, checkedIn: visitor.status === 'CHECKED_IN', duplicate };
    const row = await Visitor.findOneAndUpdate({ _id: id, societyId, status: 'PENDING' }, { $set: { status: 'CHECKED_IN', decisionBy: ctx.userId, decidedAt: now,
      checkedInAt: now, checkInGateId: gateId, checkedInBy: ctx.userId, lastGateActorId: ctx.userId, ...(verificationNote && { checkInNote: verificationNote }) } },
    { returnDocument: 'after' }).lean<Lean<VisitorDoc>>();
    if (!row) return { visitor: await this.get(ctx, String(id)), approvalRequired, checkedIn: visitor.status === 'CHECKED_IN', duplicate: true };
    await audit({ actorId: ctx.userId, societyId, action: 'guard.visitor.manual_checked_in', resourceType: 'visitor', resourceId: id });
    const result = await view(row);
    await this.tellResidents(row, NOTIFICATION_TYPES.visitorCheckedIn, 'Visitor entered', `${result.name} entered through ${ctx.assignment.gateName}.`);
    this.emit(ctx, REALTIME_EVENTS.visitorCheckedIn, { visitor: result });
    return { visitor: result, approvalRequired, checkedIn: true, duplicate: false };
  }

  /** Acknowledges a resident's pre check-out. The visitor stays inside until check-out. */
  async confirmPreCheckout(ctx: GuardContext, id: string) {
    const now = new Date();
    const row = await Visitor.findOneAndUpdate({ _id: id, ...this.societyScope(ctx), status: 'CHECKED_IN', preCheckoutStatus: 'REQUESTED' },
      { $set: { preCheckoutStatus: 'CONFIRMED_BY_GUARD', preCheckoutConfirmedAt: now, preCheckoutConfirmedBy: ctx.userId } }, { returnDocument: 'after' }).lean<Lean<VisitorDoc>>();
    if (!row) {
      const existing = await Visitor.findOne({ _id: id, ...this.societyScope(ctx) }).lean<Lean<VisitorDoc>>();
      if (!existing) throw errors.notFound('Visitor');
      if (existing.status !== 'CHECKED_IN') throw errors.conflict('NOT_CHECKED_IN', 'Visitor is not inside');
      throw errors.conflict('PRE_CHECKOUT_NOT_REQUESTED', 'There is no open pre check-out request for this visitor');
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.visitor.pre_checkout_confirmed', resourceType: 'visitor', resourceId: id });
    const result = await view(row);
    await this.tellResidents(row, NOTIFICATION_TYPES.preCheckoutConfirmed, 'Departure noted at the gate', `The gate has noted that ${result.name} is leaving.`);
    this.emit(ctx, REALTIME_EVENTS.visitorApprovalUpdated, { visitor: result });
    return result;
  }

  /** Sends (or re-sends) the approval request. Never changes a resident decision except an expired approval. */
  async requestApproval(ctx: GuardContext, id: string, resend: boolean) {
    const now = new Date();
    const existing = await Visitor.findOne({ _id: id, ...this.gateScope(ctx) }).lean<Lean<VisitorDoc>>();
    if (!existing) throw errors.notFound('Visitor');
    const { approvalStatus } = deriveStatuses(existing, now);
    const eligible = approvalStatus === 'EXPIRED' || (approvalStatus === 'PENDING' && (resend || !existing.approvalRequestedAt));
    if (!eligible) {
      if (approvalStatus === 'PENDING') throw errors.conflict('APPROVAL_ALREADY_REQUESTED', 'Approval already requested. Use resend-approval.');
      throw errors.conflict('INVALID_STATUS_TRANSITION', `Approval cannot be requested in status ${existing.status}`);
    }
    if ((existing.approvalRequestCount ?? 0) >= MAX_APPROVAL_REQUESTS) throw errors.conflict('APPROVAL_REQUEST_LIMIT', 'Approval request limit reached for this visitor');
    if (existing.approvalRequestedAt && now.getTime() - existing.approvalRequestedAt.getTime() < RESEND_COOLDOWN_MS) {
      throw new AppError(429, 'APPROVAL_COOLDOWN', 'Please wait before resending the approval request');
    }
    await this.verifyFlat(ctx.assignment.societyId, String(existing.flatId));
    const approvers = await this.requireApprovers(ctx.assignment.societyId, existing.flatId);
    const row = await Visitor.findOneAndUpdate({ _id: id, ...this.gateScope(ctx), status: existing.status, updatedAt: existing.updatedAt }, {
      $set: { status: 'PENDING', approvalRequestedAt: now, approvalExpiresAt: new Date(now.getTime() + this.env.APPROVAL_EXPIRY_MINUTES * 60_000) },
      $unset: { decisionBy: 1, decidedAt: 1, guardDecisionNotifiedAt: 1, rejectionReason: 1 }, $inc: { approvalRequestCount: 1 },
    }, { returnDocument: 'after' }).lean<Lean<VisitorDoc>>();
    if (!row) throw errors.conflict('VISITOR_STATE_CHANGED', 'Visitor changed concurrently. Reload and try again.');
    await this.notifyResidents(row, approvers);
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: resend ? 'guard.approval.resent' : 'guard.approval.requested', resourceType: 'visitor', resourceId: id });
    const result = await view(row);
    this.emit(ctx, REALTIME_EVENTS.visitorApprovalUpdated, { visitor: result });
    return result;
  }

  async approvalStatus(ctx: GuardContext, id: string) {
    const row = await Visitor.findOne({ _id: id, ...this.societyScope(ctx) }).lean<Lean<VisitorDoc>>();
    if (!row) throw errors.notFound('Visitor');
    const derived = deriveStatuses(row);
    return { visitorId: id, status: row.status, ...derived, requestedAt: row.approvalRequestedAt ?? null, expiresAt: row.approvalExpiresAt ?? null,
      decidedAt: row.decidedAt ?? null, decidedBy: row.decisionBy ? 'RESIDENT' : null, rejectionReason: row.rejectionReason ?? null, requestCount: row.approvalRequestCount ?? 0,
      canCheckIn: derived.visitStatus === 'READY_FOR_CHECK_IN' && String(row.gateId) === ctx.assignment.gateId };
  }

  /** Society-wide lookup by name, mobile number, vehicle number or company (e.g. to find a visitor leaving by another gate). */
  async search(ctx: GuardContext, query: PageInput & { q: string; status?: string }) {
    const text = query.q.trim();
    const pattern = new RegExp(escapeRegex(text), 'i');
    const digits = text.replace(/\D/g, '');
    const or: QueryFilter<VisitorDoc>[] = [{ fullName: pattern }, { vehicleNumber: new RegExp(escapeRegex(text.toUpperCase().replace(/\s+/g, ' '))) }, { company: pattern }];
    if (digits.length >= 6) or.push({ mobileNumber: new RegExp(escapeRegex(digits) + '$') });
    const filter: QueryFilter<VisitorDoc> = { ...this.societyScope(ctx), $or: or, ...(query.status ? { status: query.status as never } : {}) };
    const [rows, total] = await Promise.all([
      Visitor.find(filter).sort({ updatedAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<Lean<VisitorDoc>[]>(),
      Visitor.countDocuments(filter),
    ]);
    return pageResult(await views(rows), total, query);
  }

  /** Visits completed today (society timezone) that left through this gate, or a date range. */
  async checkedOut(ctx: GuardContext, query: PageInput & { from?: Date; to?: Date }) {
    const range = query.from || query.to ? { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } : undefined;
    const filter: QueryFilter<VisitorDoc> = { ...this.societyScope(ctx), status: 'CHECKED_OUT', ...(range ? { checkedOutAt: range } : {}) };
    const [rows, total] = await Promise.all([
      Visitor.find(filter).sort({ checkedOutAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<Lean<VisitorDoc>[]>(),
      Visitor.countDocuments(filter),
    ]);
    return pageResult(await views(rows), total, query);
  }

  /** Visitors inside longer than the overstay threshold (minutes; default OVERSTAY_MINUTES). */
  async overstay(ctx: GuardContext, query: PageInput & { minutes?: number }) {
    const minutes = query.minutes ?? this.env.OVERSTAY_MINUTES;
    const cutoff = new Date(Date.now() - minutes * 60_000);
    const filter: QueryFilter<VisitorDoc> = { ...this.societyScope(ctx), status: 'CHECKED_IN', checkedInAt: { $lte: cutoff } };
    const [rows, total] = await Promise.all([
      Visitor.find(filter).sort({ checkedInAt: 1, _id: 1 }).skip(skip(query)).limit(query.limit).lean<Lean<VisitorDoc>[]>(),
      Visitor.countDocuments(filter),
    ]);
    const now = Date.now();
    const items = (await views(rows)).map(visitor => ({ ...visitor,
      insideMinutes: visitor.entryTime ? Math.floor((now - new Date(visitor.entryTime).getTime()) / 60_000) : null, overstayThresholdMinutes: minutes }));
    return pageResult(items, total, query);
  }

  /** Complete activity history: lifecycle timestamps plus every audited action by guards and residents. */
  async timeline(ctx: GuardContext, id: string) {
    const row = await Visitor.findOne({ _id: id, ...this.societyScope(ctx) }).lean<Lean<VisitorDoc>>();
    if (!row) throw errors.notFound('Visitor');
    return buildTimeline(row);
  }

  /**
   * Escalates an unanswered approval request to the society's admins, managers
   * and security supervisors and reminds the flat. It never approves and never
   * changes the visitor status; check-in still needs a resident decision.
   */
  async escalate(ctx: GuardContext, id: string, reason?: string) {
    const now = new Date();
    const existing = await Visitor.findOne({ _id: id, ...this.gateScope(ctx) }).lean<Lean<VisitorDoc>>();
    if (!existing) throw errors.notFound('Visitor');
    if (existing.status !== 'PENDING') throw errors.conflict('NOT_ESCALATABLE', 'Only visitors still waiting for a resident decision can be escalated');
    const requestedAt = existing.approvalRequestedAt ?? existing.createdAt;
    if (now.getTime() - requestedAt.getTime() < this.env.ESCALATION_AFTER_SECONDS * 1000) {
      throw new AppError(429, 'ESCALATION_TOO_EARLY', `Give residents at least ${this.env.ESCALATION_AFTER_SECONDS} seconds before escalating`);
    }
    // One escalation per approval request window, claimed atomically.
    const row = await Visitor.findOneAndUpdate({ _id: id, ...this.gateScope(ctx), status: 'PENDING',
      $or: [{ escalatedAt: { $exists: false } }, { escalatedAt: { $lt: requestedAt } }] },
    { $set: { escalatedAt: now }, $inc: { escalationCount: 1 } }, { returnDocument: 'after' }).lean<Lean<VisitorDoc>>();
    if (!row) throw errors.conflict('ALREADY_ESCALATED', 'This request was already escalated. Resend the approval request first.');
    const [admins, guard, residents] = await Promise.all([
      AdminGrant.find({ societyId: ctx.assignment.societyId, status: 'APPROVED', role: { $in: INCIDENT_NOTIFY_ROLES }, revokedAt: { $exists: false } }).select('userId').lean(),
      SecurityGuard.findById(ctx.assignment.guardId).select('supervisorUserId').lean(),
      this.approverIds(ctx.assignment.societyId, row.flatId),
    ]);
    const result = await view(row);
    const supervisors = [...admins.map(item => String(item.userId)), ...(guard?.supervisorUserId ? [String(guard.supervisorUserId)] : [])].filter(user => user !== ctx.userId);
    await notify({ userIds: supervisors, societyId: ctx.assignment.societyId, app: 'resident', type: NOTIFICATION_TYPES.visitorEscalated,
      title: 'Visitor approval needs attention', message: `${row.fullName ?? 'A visitor'} for ${result.flat.label} has been waiting at ${ctx.assignment.gateName} without a resident response.${reason ? ' Note: ' + reason : ''}`,
      resourceType: 'Visitor', resourceId: id });
    await notify({ userIds: residents, societyId: ctx.assignment.societyId, app: 'resident', type: NOTIFICATION_TYPES.visitorApprovalRequest,
      title: 'Reminder: visitor waiting at the gate', message: `${row.fullName ?? 'A visitor'} is still waiting for your approval.`, resourceType: 'Visitor', resourceId: id });
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.approval.escalated', resourceType: 'visitor', resourceId: id });
    this.emit(ctx, REALTIME_EVENTS.visitorApprovalUpdated, { visitor: result });
    return { visitor: result, notified: { supervisors: supervisors.length, residents: residents.length } };
  }
}

const TIMELINE_ACTIONS: Record<string, string> = {
  'guard.visitor.created': 'CREATED', 'guard.visitor.updated': 'DETAILS_UPDATED', 'guard.approval.requested': 'APPROVAL_REQUESTED',
  'guard.approval.resent': 'APPROVAL_RESENT', 'guard.approval.escalated': 'ESCALATED', 'guard.approval.cancelled': 'CANCELLED',
  'guard.visitor.cancelled': 'CANCELLED', 'guard.visitor.checked_in': 'CHECKED_IN', 'guard.visitor.checked_out': 'CHECKED_OUT',
  'guard.pass.checked_in': 'CHECKED_IN', 'visitor.entry_requested': 'CREATED', 'visitor.approved': 'APPROVED', 'visitor.rejected': 'REJECTED',
  'guard.visitor.manual_entry': 'MANUAL_ENTRY', 'guard.visitor.manual_checked_in': 'CHECKED_IN', 'visitor.pre_checkout_requested': 'PRE_CHECKOUT_REQUESTED',
  'visitor.pre_checkout_cancelled': 'PRE_CHECKOUT_CANCELLED', 'guard.visitor.pre_checkout_confirmed': 'PRE_CHECKOUT_CONFIRMED',
  'visitor.checked_in': 'CHECKED_IN', 'visitor.checked_out': 'CHECKED_OUT',
};

/**
 * Builds the visit timeline from the canonical record and the shared audit log
 * (written by this API and the Resident API). Usable by guards and, through
 * the internal API, by the Society Admin portal.
 */
export async function buildTimeline(row: Lean<VisitorDoc>) {
  const id = String(row._id);
  const [logs, gates] = await Promise.all([
    AuditLog.find({ resourceId: row._id, resourceType: { $in: ['visitor', 'Visitor'] } }).sort({ createdAt: 1 }).limit(200)
      .lean<{ action: string; actorId: Types.ObjectId; actorRole?: string; createdAt: Date }[]>(),
    Gate.find({ _id: { $in: [row.gateId, row.checkInGateId, row.checkOutGateId].filter(Boolean) } }).select('name').lean(),
  ]);
  const actorIds = [...new Set([...logs.map(item => String(item.actorId)), ...(row.decisionBy ? [String(row.decisionBy)] : [])])];
  const users = actorIds.length ? await User.find({ _id: { $in: actorIds } }).select('fullName').lean() : [];
  const nameOf = (userId?: Types.ObjectId | string | null) => userId ? displayName(users.find(user => String(user._id) === String(userId))?.fullName) : null;
  const gateName = (gateId?: Types.ObjectId | null) => gateId ? gates.find(gate => gate._id.equals(gateId))?.name ?? null : null;
  type Event = { type: string; at: Date; actor: { role: string; name: string | null } | null; gate: string | null; source: 'record' | 'audit' };
  const events: Event[] = [];
  const add = (type: string, at: Date | null | undefined, actor: Event['actor'], gate: string | null = null) => { if (at) events.push({ type, at, actor, gate, source: 'record' }); };
  add('CREATED', row.createdAt, { role: 'SECURITY_GUARD', name: nameOf(row.createdBy) }, gateName(row.gateId));
  if (row.source === 'PASS') add('PASS_REDEEMED', row.checkedInAt, { role: 'SECURITY_GUARD', name: nameOf(row.lastGateActorId) }, gateName(row.checkInGateId));
  add(row.status === 'REJECTED' ? 'REJECTED' : 'APPROVED', row.source === 'PASS' ? null : row.decidedAt, { role: 'RESIDENT', name: nameOf(row.decisionBy) });
  add('CHECKED_IN', row.checkedInAt, { role: 'SECURITY_GUARD', name: null }, gateName(row.checkInGateId));
  add('CHECKED_OUT', row.checkedOutAt, { role: 'SECURITY_GUARD', name: null }, gateName(row.checkOutGateId));
  add('CANCELLED', row.cancelledAt, { role: 'SECURITY_GUARD', name: null });
  if (lifecycleStatus(row) === 'EXPIRED') add('EXPIRED', row.approvalExpiresAt, null);
  for (const log of logs) {
    const type = TIMELINE_ACTIONS[log.action];
    if (!type) continue;
    const role = log.actorRole ?? (type === 'APPROVED' || type === 'REJECTED' ? 'RESIDENT' : 'STAFF');
    // Prefer the audited actor for events already present from the record.
    const match = events.find(item => item.type === type && item.source === 'record' && Math.abs(item.at.getTime() - log.createdAt.getTime()) < 5_000);
    if (match) { match.actor = { role, name: nameOf(log.actorId) }; continue; }
    events.push({ type, at: log.createdAt, actor: { role, name: nameOf(log.actorId) }, gate: null, source: 'audit' });
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  return { visitorId: id, status: row.status, lifecycleStatus: lifecycleStatus(row), events: events.map(({ source: _source, ...rest }) => rest) };
}
