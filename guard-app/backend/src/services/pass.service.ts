import { Types } from 'mongoose';
import { REALTIME_EVENTS } from '../constants';
import { User, Visitor, VisitorInvitation, VisitorPass, type VisitorDoc } from '../models/shared';
import { publish, rooms } from '../sockets/publisher';
import { deterministicId, sha256 } from '../utils/crypto';
import { AppError, errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { dayRange, zonedDayRange } from '../utils/time';
import { audit } from './audit.service';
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
type Lookup = { token: string } | { code: string };

export const displayName = (fullName?: string | null) => {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Resident';
  return parts.length === 1 ? parts[0]! : parts[0] + ' ' + parts.at(-1)![0] + '.';
};

export class PassService {
  constructor(private visitors: VisitorService) {}

  private enabled(ctx: GuardContext) {
    if (!ctx.assignment.settings.qrVisitorPassEnabled || !ctx.assignment.enabledModules.includes('visitors')) throw errors.moduleDisabled('QR visitor pass');
  }

  /**
   * Validates authenticity (digest lookup), tenant, revocation, validity window,
   * usage limit and that the inviting resident is still authorized for the flat.
   */
  private async find(ctx: GuardContext, lookup: Lookup) {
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

  async checkIn(ctx: GuardContext, input: { token?: string; lookup?: Lookup; expectedPassId?: string; clientRequestId: string; visitorCount?: number; vehicleNumber?: string; notes?: string }) {
    const { societyId, gateId } = ctx.assignment;
    const visitorId = new Types.ObjectId(deterministicId('guard-pass-checkin', societyId, ctx.userId, input.clientRequestId));
    const existing = await Visitor.findOne({ _id: visitorId, societyId }).lean<VisitorDoc & { _id: Types.ObjectId }>();
    if (existing) {
      // Idempotent retry of the same check-in request: no second pass use.
      return { visitor: visitorView(existing, await flatLabels([existing.flatId]), { fullMobile: true }), duplicate: true };
    }
    const data = await this.inspect(ctx, input.lookup ?? { token: input.token ?? '' });
    if (input.expectedPassId && String(data.pass._id) !== input.expectedPassId) throw invalid();
    const now = new Date();
    // Atomic consumption prevents replay and concurrent duplicate check-ins.
    const consumed = await VisitorPass.findOneAndUpdate({
      _id: data.pass._id, societyId, revokedAt: { $exists: false }, expiresAt: { $gt: now },
      $expr: { $lt: [{ $ifNull: ['$useCount', 0] }, { $ifNull: ['$maxUses', 1] }] },
    }, { $inc: { useCount: 1 }, $set: { lastUsedAt: now } }, { returnDocument: 'after' }).lean();
    if (!consumed) throw passError('PASS_ALREADY_USED', 'This pass has already been used');
    if ((consumed.useCount ?? 1) >= (consumed.maxUses ?? 1)) await VisitorPass.updateOne({ _id: consumed._id }, { $set: { consumedAt: now } });
    try {
      await Visitor.create({
        _id: visitorId, societyId, gateId, guardId: ctx.assignment.guardId, flatId: data.invitation.flatId,
        fullName: data.invitation.guestName ?? 'Guest', category: data.invitation.category ?? 'Guest', purpose: data.invitation.purpose ?? 'Pre-approved guest',
        visitorCount: input.visitorCount ?? data.invitation.guestCount ?? 1, vehicleNumber: input.vehicleNumber ?? data.invitation.vehicleNumber,
        notes: input.notes, source: 'PASS', passId: data.pass._id, invitationId: data.invitation._id, createdBy: ctx.userId,
        status: 'CHECKED_IN', decisionBy: data.invitation.invitedBy, decidedAt: data.invitation.createdAt ?? now,
        approvalExpiresAt: consumed.expiresAt, approvalRequestCount: 0, checkedInAt: now, checkInGateId: gateId, lastGateActorId: ctx.userId,
      });
    } catch (error) {
      await VisitorPass.updateOne({ _id: consumed._id }, { $inc: { useCount: -1 }, $unset: { consumedAt: 1 } });
      throw error;
    }
    if (data.invitation.status === 'PENDING') await VisitorInvitation.updateOne({ _id: data.invitation._id, status: 'PENDING' }, { $set: { status: 'ACCEPTED' } });
    await audit({ actorId: ctx.userId, societyId, action: 'guard.pass.checked_in', resourceType: 'visitor', resourceId: visitorId });
    const row = (await Visitor.findById(visitorId).lean<VisitorDoc & { _id: Types.ObjectId }>())!;
    const visitor = visitorView(row, await flatLabels([row.flatId]), { fullMobile: true });
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.visitorCheckedIn, { visitor });
    publish([rooms.gate(societyId, gateId), rooms.society(societyId)], REALTIME_EVENTS.passRedeemed,
      { passId: String(data.pass._id), visitorId: String(visitorId), usesRemaining: Math.max(0, (consumed.maxUses ?? 1) - (consumed.useCount ?? 1)) });
    return { visitor, duplicate: false };
  }

  async expected(ctx: GuardContext, query: PageInput & { date?: string }) {
    this.enabled(ctx);
    const now = new Date();
    const range = query.date ? zonedDayRange(query.date, ctx.assignment.timezone) : dayRange(now, ctx.assignment.timezone);
    const filter = { societyId: ctx.assignment.societyId, status: { $in: ['PENDING', 'ACCEPTED'] },
      validFrom: { $lt: range.end }, expiresAt: { $gt: query.date ? range.start : now } };
    const [rows, total] = await Promise.all([
      VisitorInvitation.find(q(filter)).sort({ validFrom: 1, _id: 1 }).skip(skip(query)).limit(query.limit).lean(),
      VisitorInvitation.countDocuments(q(filter)),
    ]);
    const labels = await flatLabels(rows.map(row => row.flatId));
    return pageResult(rows.map(row => ({
      invitationId: String(row._id), guestName: row.guestName ?? 'Guest', guestCount: row.guestCount ?? 1, purpose: row.purpose ?? null,
      category: row.category ?? 'Guest', vehicleNumber: row.vehicleNumber ?? null, flat: labels.get(String(row.flatId)) ?? null,
      validFrom: row.validFrom, expiresAt: row.expiresAt, status: row.status,
    })), total, query);
  }
}
