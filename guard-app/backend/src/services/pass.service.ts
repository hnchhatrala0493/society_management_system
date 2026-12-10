import { Types } from 'mongoose';
import { NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { User, Visitor, VisitorInvitation, VisitorInvitationPhoto, VisitorPass, type VisitorDoc } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { deterministicId, sha256 } from '../utils/crypto';
import { AppError, errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { maskMobile } from '../utils/phone';
import { dayRange, zonedDayRange } from '../utils/time';
import { audit } from './audit.service';
import { notify } from './notification.service';
import { flatLabels, visitorView, type GuardContext, type VisitorService } from './visitor.service';
import { filter as q } from '../utils/query';

const passError = (code: string, message: string, status = 409) => new AppError(status, code, message);
const invalid = () => passError('PASS_INVALID', 'This pass is not valid for this society', 404);
/**
 * Manual entry code shown under the QR code: the first 10 hex characters of the
 * token's SHA-256 digest, formatted XXXXX-XXXXX. It reveals nothing about the
 * token, is only usable by an on-shift guard of the same society, and is rate
 * limited like every guard write.
 */
export const entryCodeFor = (token: string) => { const head = sha256(token).slice(0, 10).toUpperCase(); return head.slice(0, 5) + '-' + head.slice(5); };
const normalizeCode = (code: string) => code.replace(/[^A-Fa-f0-9]/g, '').toLowerCase();
type Lookup = { token: string } | { code: string } | { passId: string };

export const displayName = (fullName?: string | null) => {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Resident';
  return parts.length === 1 ? parts[0]! : parts[0] + ' ' + parts.at(-1)![0] + '.';
};

export class PassService {
  constructor(private visitors: VisitorService, private validationMinutes = 10) {}

  private enabled(ctx: GuardContext) {
    if (!ctx.assignment.settings.qrVisitorPassEnabled || !ctx.assignment.enabledModules.includes('visitors')) throw errors.moduleDisabled('QR visitor pass');
  }

  /**
   * Validates authenticity (digest lookup), tenant, revocation, validity window,
   * usage limit and that the inviting resident is still authorized for the flat.
   */
  private async find(ctx: GuardContext, lookup: Lookup) {
    if ('passId' in lookup) return VisitorPass.findOne({ _id: lookup.passId, societyId: ctx.assignment.societyId }).lean();
    if ('token' in lookup) return VisitorPass.findOne({ tokenDigest: sha256(lookup.token) }).lean();
    const code = normalizeCode(lookup.code);
    if (code.length !== 10) throw passError('PASS_INVALID', 'Enter the 10-character pass code', 400);
    const rows = await VisitorPass.find({ societyId: ctx.assignment.societyId, tokenDigest: { $regex: '^' + code } }).limit(2).lean();
    return rows.length === 1 ? rows[0]! : null;
  }

  private async inspect(ctx: GuardContext, lookup: Lookup | string) {
    this.enabled(ctx);
    const now = new Date();
    const pass = await this.find(ctx, typeof lookup === 'string' ? { token: lookup } : lookup);
    if (!pass || String(pass.societyId) !== ctx.assignment.societyId) throw invalid();
    const invitation = await VisitorInvitation.findOne({ _id: pass.invitationId, societyId: ctx.assignment.societyId }).lean();
    if (!invitation) throw invalid();
    if (pass.revokedAt || invitation.status === 'REVOKED') throw passError('PASS_REVOKED', 'This pass was cancelled by the resident');
    if (pass.expiresAt <= now || invitation.expiresAt <= now || invitation.status === 'EXPIRED') throw passError('PASS_EXPIRED', 'This pass has expired');
    if (invitation.validFrom > now) throw passError('PASS_NOT_YET_VALID', 'This pass is not valid yet');
    const maxUses = pass.maxUses ?? 1;
    const used = pass.useCount ?? (pass.consumedAt ? maxUses : 0);
    if (used >= maxUses) throw passError('PASS_ALREADY_USED', 'This pass has already been used');
    const residents = await this.visitors.residentIds(ctx.assignment.societyId, invitation.flatId);
    if (!residents.includes(String(invitation.invitedBy))) throw passError('PASS_RESIDENT_UNAUTHORIZED', 'The inviting resident is no longer authorized for this flat', 403);
    return { pass, invitation, maxUses, used };
  }

  private async summary(data: Awaited<ReturnType<PassService['inspect']>>) {
    const [labels, inviter] = await Promise.all([flatLabels([data.invitation.flatId]), User.findById(data.invitation.invitedBy).select('fullName').lean()]);
    return {
      valid: true, passId: String(data.pass._id), invitationId: String(data.invitation._id),
      guestName: data.invitation.guestName ?? 'Guest', guestCount: data.invitation.guestCount ?? 1,
      purpose: data.invitation.purpose ?? null, vehicleNumber: data.invitation.vehicleNumber ?? null,
      flat: labels.get(String(data.invitation.flatId)) ?? null, invitedBy: displayName(inviter?.fullName),
      validFrom: data.invitation.validFrom, expiresAt: data.pass.expiresAt < data.invitation.expiresAt ? data.pass.expiresAt : data.invitation.expiresAt,
      usesRemaining: data.maxUses - data.used,
    };
  }

  /** Verification never consumes a use. */
  async verify(ctx: GuardContext, token: string) {
    return this.summary(await this.inspect(ctx, token));
  }

  async verifyCode(ctx: GuardContext, code: string) {
    return this.summary(await this.inspect(ctx, { code }));
  }

  /**
   * Scan at the gate. CHECK_IN: every check of `inspect`, then remembers that this guard, at this gate, has seen the QR, which is
   * what lets `admit` accept an invitation id instead of the token. CHECK_OUT: finds the guest who entered with this pass.
   */
  async validateQr(ctx: GuardContext, lookup: Lookup, intent: 'CHECK_IN' | 'CHECK_OUT') {
    // Every scan is audited, accepted or refused. Only identifiers and the refusal code are stored, never the token.
    const societyId = ctx.assignment.societyId;
    try {
      const result = await this.scan(ctx, lookup, intent);
      if (result.action === 'CHECK_IN') await audit({ actorId: ctx.userId, societyId, action: 'guard.pass.validated', resourceType: 'VisitorInvitation', resourceId: result.invitationId });
      else await audit({ actorId: ctx.userId, societyId, action: 'guard.pass.exit_scanned', resourceType: 'visitor', resourceId: result.visitor.id });
      return result;
    } catch (error) {
      if (error instanceof AppError) {
        await audit({ actorId: ctx.userId, societyId, action: 'guard.pass.scan_refused', resourceType: 'VisitorPass', changedFields: [error.code, intent] });
      }
      throw error;
    }
  }

  /**
   * The guard turns away a guest whose QR they have just validated at this gate (wrong person, ID mismatch, resident
   * unreachable…). Nothing is consumed and the invitation stays open, but the validation is used up, so letting the guest
   * in afterwards needs a new scan. The household is told, with the guard's reason.
   */
  async refuse(ctx: GuardContext, input: { invitationId: string; gateId?: string; reason: string }) {
    this.visitors.requireGate(ctx, input.gateId);
    const { societyId, gateId, gateName } = ctx.assignment;
    const since = new Date(Date.now() - this.validationMinutes * 60_000);
    const pass = await VisitorPass.findOneAndUpdate({ societyId, invitationId: input.invitationId, validatedBy: ctx.userId, validatedGateId: gateId, validatedAt: { $gt: since } },
      { $unset: { validatedBy: 1, validatedGateId: 1, validatedAt: 1 } }, { sort: { validatedAt: -1 } }).lean();
    if (!pass) throw passError('QR_VALIDATION_REQUIRED', "Scan the visitor's QR code again before deciding");
    const invitation = await VisitorInvitation.findOne({ _id: pass.invitationId, societyId }).lean();
    if (!invitation) throw errors.notFound('Invitation');
    await audit({ actorId: ctx.userId, societyId, action: 'guard.pass.entry_refused', resourceType: 'VisitorInvitation', resourceId: invitation._id });
    await notify({ userIds: await this.visitors.residentIds(societyId, invitation.flatId), societyId, app: 'resident', type: NOTIFICATION_TYPES.visitorEntryRefused,
      title: 'Entry refused at the gate', message: `${invitation.guestName ?? 'Your guest'} was not let in at ${gateName}. Reason: ${input.reason}`,
      resourceType: 'VisitorInvitation', resourceId: String(invitation._id) });
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.passRefused, { invitationId: String(invitation._id) });
    return { invitationId: String(invitation._id), refused: true, refusedAt: new Date(), gate: { id: gateId, name: gateName } };
  }

  private async scan(ctx: GuardContext, lookup: Lookup, intent: 'CHECK_IN' | 'CHECK_OUT') {
    const { societyId, societyName, gateId, gateName } = ctx.assignment;
    const pass = await this.find(ctx, lookup);
    if (!pass || String(pass.societyId) !== societyId) throw invalid();
    const inside = await Visitor.findOne({ societyId, passId: pass._id, status: 'CHECKED_IN' }).lean<VisitorDoc & { _id: Types.ObjectId }>();
    if (intent === 'CHECK_OUT') {
      if (!inside) throw passError('NOT_CHECKED_IN', 'Nobody is inside with this pass');
      return { valid: true, action: 'CHECK_OUT' as const, visitor: visitorView(inside, await flatLabels([inside.flatId])) };
    }
    if (inside) throw passError('ALREADY_CHECKED_IN', 'This visitor is already inside');
    const data = await this.inspect(ctx, lookup);
    const { invitation } = data;
    const now = new Date(), validFor = this.validationMinutes * 60_000;
    const firstScan = !data.pass.validatedAt || now.getTime() - data.pass.validatedAt.getTime() > validFor;
    await VisitorPass.updateOne({ _id: data.pass._id }, { $set: { validatedBy: ctx.userId, validatedGateId: gateId, validatedAt: now } });
    if (firstScan) {
      await notify({ userIds: await this.visitors.residentIds(societyId, invitation.flatId), societyId, app: 'resident', type: NOTIFICATION_TYPES.visitorArrived,
        title: 'Visitor at the gate', message: `${invitation.guestName ?? 'Your guest'} has arrived at ${gateName}.`, resourceType: 'VisitorInvitation', resourceId: String(invitation._id) });
    }
    return { ...await this.summary(data), action: 'CHECK_IN' as const, category: invitation.category ?? 'Guest', maskedMobile: maskMobile(invitation.guestMobile),
      company: invitation.company ?? null, instructions: invitation.instructions ?? null, expectedArrivalAt: invitation.expectedArrivalAt ?? invitation.validFrom,
      expectedDepartureAt: invitation.expectedDepartureAt ?? null, society: { id: societyId, name: societyName }, gate: { id: gateId, name: gateName },
      confirmBefore: new Date(now.getTime() + validFor), hasPhoto: Boolean(await VisitorInvitationPhoto.exists({ invitationId: invitation._id, societyId })) };
  }

  /** The guest photo, only for the guard who has just validated the QR at this gate. */
  async photo(ctx: GuardContext, invitationId: string) {
    const { societyId, gateId } = ctx.assignment;
    const scanned = await VisitorPass.exists({ societyId, invitationId, revokedAt: { $exists: false }, validatedBy: ctx.userId, validatedGateId: gateId,
      validatedAt: { $gt: new Date(Date.now() - this.validationMinutes * 60_000) } });
    const row = scanned && await VisitorInvitationPhoto.findOne({ invitationId, societyId }).select('+content mime');
    if (!row?.content) throw errors.notFound('Photo');
    return { dataUri: `data:${row.mime};base64,${Buffer.from(row.content).toString('base64')}` };
  }

  /** Confirms the check-in of a QR this guard has just validated at this gate. */
  async admit(ctx: GuardContext, input: { invitationId: string; gateId?: string; verificationNote?: string; visitorCount?: number; vehicleNumber?: string }) {
    this.visitors.requireGate(ctx, input.gateId);
    const { societyId, gateId } = ctx.assignment;
    const pass = await VisitorPass.findOne({ societyId, invitationId: input.invitationId }).sort({ validatedAt: -1, _id: -1 }).lean();
    if (!pass) throw errors.notFound('Invitation');
    if (await Visitor.exists({ societyId, passId: pass._id, status: 'CHECKED_IN' })) throw passError('ALREADY_CHECKED_IN', 'This visitor is already inside');
    const fresh = pass.validatedAt && pass.validatedAt.getTime() > Date.now() - this.validationMinutes * 60_000;
    if (!fresh || String(pass.validatedBy) !== ctx.userId || String(pass.validatedGateId) !== gateId) {
      throw passError('QR_VALIDATION_REQUIRED', "Scan the visitor's QR code again before checking in");
    }
    const { visitor } = await this.checkIn(ctx, { lookup: { passId: String(pass._id) }, validated: true, clientRequestId: 'visit:' + String(pass._id) + ':' + (pass.useCount ?? 0),
      visitorCount: input.visitorCount, vehicleNumber: input.vehicleNumber, notes: input.verificationNote });
    return visitor;
  }

  /** Status of a pass of this society, without the token. */
  async status(ctx: GuardContext, passId: string) {
    this.enabled(ctx);
    const now = new Date();
    const pass = await VisitorPass.findOne({ _id: passId, societyId: ctx.assignment.societyId }).lean();
    if (!pass) throw errors.notFound('Pass');
    const invitation = await VisitorInvitation.findOne({ _id: pass.invitationId, societyId: ctx.assignment.societyId }).lean();
    const maxUses = pass.maxUses ?? 1;
    const used = pass.useCount ?? (pass.consumedAt ? maxUses : 0);
    const expiresAt = invitation && invitation.expiresAt < pass.expiresAt ? invitation.expiresAt : pass.expiresAt;
    const status = pass.revokedAt || invitation?.status === 'REVOKED' ? 'REVOKED' : expiresAt <= now || invitation?.status === 'EXPIRED' ? 'EXPIRED'
      : used >= maxUses ? 'USED' : invitation && invitation.validFrom > now ? 'NOT_YET_VALID' : 'ACTIVE';
    const labels = invitation ? await flatLabels([invitation.flatId]) : new Map();
    return { passId, invitationId: String(pass.invitationId), status, guestName: invitation?.guestName ?? 'Guest',
      flat: invitation ? labels.get(String(invitation.flatId)) ?? null : null, validFrom: invitation?.validFrom ?? null, expiresAt,
      maxUses, usesRemaining: Math.max(0, maxUses - used), lastUsedAt: pass.lastUsedAt ?? null, singleUse: maxUses === 1 };
  }

  /** Redeem a pass by id. The token or entry code must still be presented and must belong to this pass. */
  async redeem(ctx: GuardContext, passId: string, input: { token?: string; code?: string; clientRequestId: string; visitorCount?: number; vehicleNumber?: string; notes?: string }) {
    const lookup: Lookup = input.token ? { token: input.token } : { code: input.code ?? '' };
    return this.checkIn(ctx, { ...input, lookup, expectedPassId: passId });
  }

  async checkIn(ctx: GuardContext, input: { token?: string; lookup?: Lookup; expectedPassId?: string; clientRequestId: string; visitorCount?: number; vehicleNumber?: string; notes?: string;
    /** From `admit`: uses up the guard's QR validation, so a repeated confirmation is refused instead of replayed. */
    validated?: boolean }) {
    const { societyId, gateId } = ctx.assignment;
    const visitorId = new Types.ObjectId(deterministicId('guard-pass-checkin', societyId, ctx.userId, input.clientRequestId));
    const existing = await Visitor.findOne({ _id: visitorId, societyId }).lean<VisitorDoc & { _id: Types.ObjectId }>();
    if (existing && input.validated) throw passError('ALREADY_CHECKED_IN', 'This visitor is already checked in');
    if (existing) {
      // Idempotent retry of the same check-in request: no second pass use.
      return { visitor: visitorView(existing, await flatLabels([existing.flatId]), { fullMobile: true }), duplicate: true };
    }
    const data = await this.inspect(ctx, input.lookup ?? { token: input.token ?? '' });
    if (input.expectedPassId && String(data.pass._id) !== input.expectedPassId) throw invalid();
    const now = new Date();
    // Atomic consumption prevents replay and concurrent duplicate check-ins.
    const consumed = await VisitorPass.findOneAndUpdate({
      _id: data.pass._id, societyId, revokedAt: { $exists: false }, expiresAt: { $gt: now }, ...(input.validated && { validatedBy: ctx.userId }),
      $expr: { $lt: [{ $ifNull: ['$useCount', 0] }, { $ifNull: ['$maxUses', 1] }] },
    }, { $inc: { useCount: 1 }, $set: { lastUsedAt: now }, $unset: { validatedBy: 1, validatedGateId: 1, validatedAt: 1 } }, { returnDocument: 'after' }).lean();
    if (!consumed) throw passError('PASS_ALREADY_USED', 'This pass has already been used');
    if ((consumed.useCount ?? 1) >= (consumed.maxUses ?? 1)) await VisitorPass.updateOne({ _id: consumed._id }, { $set: { consumedAt: now } });
    try {
      await Visitor.create({
        _id: visitorId, societyId, gateId, guardId: ctx.assignment.guardId, flatId: data.invitation.flatId,
        fullName: data.invitation.guestName ?? 'Guest', category: data.invitation.category ?? 'Guest', purpose: data.invitation.purpose ?? 'Pre-approved guest',
        mobileNumber: data.invitation.guestMobile, visitorType: data.invitation.visitorType ?? 'PRE_APPROVED', company: data.invitation.company,
        expectedDepartureAt: data.invitation.expectedDepartureAt,
        visitorCount: input.visitorCount ?? data.invitation.guestCount ?? 1, vehicleNumber: input.vehicleNumber ?? data.invitation.vehicleNumber,
        notes: input.notes, source: 'PASS', passId: data.pass._id, invitationId: data.invitation._id, createdBy: ctx.userId,
        status: 'CHECKED_IN', decisionBy: data.invitation.invitedBy, decidedAt: data.invitation.createdAt ?? now,
        approvalExpiresAt: consumed.expiresAt, approvalRequestCount: 0, checkedInAt: now, checkInGateId: gateId, checkedInBy: ctx.userId, lastGateActorId: ctx.userId,
      });
    } catch (error) {
      await VisitorPass.updateOne({ _id: consumed._id }, { $inc: { useCount: -1 }, $unset: { consumedAt: 1 } });
      throw error;
    }
    if (data.invitation.status === 'PENDING') await VisitorInvitation.updateOne({ _id: data.invitation._id, status: 'PENDING' }, { $set: { status: 'ACCEPTED' } });
    await audit({ actorId: ctx.userId, societyId, action: 'guard.pass.checked_in', resourceType: 'visitor', resourceId: visitorId });
    const row = (await Visitor.findById(visitorId).lean<VisitorDoc & { _id: Types.ObjectId }>())!;
    const visitor = visitorView(row, await flatLabels([row.flatId]), { fullMobile: true });
    await this.visitors.tellResidents(row, NOTIFICATION_TYPES.visitorCheckedIn, 'Visitor arrived', `${visitor.name} entered with your pass through ${ctx.assignment.gateName}.`);
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.visitorCheckedIn, { visitor });
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.passRedeemed,
      { passId: String(data.pass._id), visitorId: String(visitorId), usesRemaining: Math.max(0, (consumed.maxUses ?? 1) - (consumed.useCount ?? 1)) });
    return { visitor, duplicate: false };
  }

  async expected(ctx: GuardContext, query: PageInput & { date?: string }, unusedOnly = false) {
    this.enabled(ctx);
    const now = new Date();
    const range = query.date ? zonedDayRange(query.date, ctx.assignment.timezone) : dayRange(now, ctx.assignment.timezone);
    const filter = { societyId: ctx.assignment.societyId, ...(unusedOnly ? { $or: [{ status: 'PENDING' }, { status: 'ACCEPTED', maxUses: { $gt: 1 } }] } : { status: { $in: ['PENDING', 'ACCEPTED'] } }),
      validFrom: { $lt: range.end }, expiresAt: { $gt: query.date ? range.start : now } };
    const [rows, total] = await Promise.all([
      VisitorInvitation.find(q(filter)).sort({ validFrom: 1, _id: 1 }).skip(skip(query)).limit(query.limit).lean(),
      VisitorInvitation.countDocuments(q(filter)),
    ]);
    const labels = await flatLabels(rows.map(row => row.flatId));
    const inviters = new Map((await User.find({ _id: { $in: rows.map(row => row.invitedBy) } }).select('fullName').lean()).map(user => [String(user._id), user.fullName]));
    return pageResult(rows.map(row => ({
      invitationId: String(row._id), guestName: row.guestName ?? 'Guest', guestCount: row.guestCount ?? 1, purpose: row.purpose ?? null,
      category: row.category ?? 'Guest', vehicleNumber: row.vehicleNumber ?? null, flat: labels.get(String(row.flatId)) ?? null,
      validFrom: row.validFrom, expiresAt: row.expiresAt, status: row.status, maskedMobile: maskMobile(row.guestMobile), company: row.company ?? null,
      invitedBy: displayName(inviters.get(String(row.invitedBy))), expectedArrivalAt: row.expectedArrivalAt ?? row.validFrom, expectedDepartureAt: row.expectedDepartureAt ?? null,
    })), total, query);
  }
}
