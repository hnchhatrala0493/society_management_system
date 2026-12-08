import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';
import { requirePermission } from '../access/authority.js';
import type { Permission } from '../access/catalog.js';
import type { Config } from '../config.js';
import { guardContext, guardUnavailable } from '../guard/service.js';
import { HttpError } from '../http.js';
import { GuardShift, SecurityGuard, SocietySettings } from '../platform/models.js';
import { Block, Flat, Society } from '../resident/models.js';
import { membershipContext, type Identity } from '../resident/service.js';
import { formatFlat } from '../residents/views.js';

export const phrase = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
export const categories = ['Guest', 'Family', 'Friend', 'Maintenance', 'Delivery', 'Cab', 'Domestic staff', 'Service provider', 'Contractor', 'Vehicle', 'Other'] as const;
export const vehicle = z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{4,16}$/);
export const mobile = z.string().trim().max(20).transform((value, ctx) => {
  const phone = parsePhoneNumberFromString(value, 'IN');
  if (!phone?.isValid()) { ctx.addIssue({ code: 'custom', message: 'Use a valid mobile number such as 9876543210 or +919876543210' }); return z.NEVER; }
  return phone.number as string;
});
export const visitStateConflict = (code = 'VISIT_STATE_CONFLICT', message = 'Visitor state changed or the approval expired') => new HttpError(409, code, message);

export async function settingsOf(societyId: string) {
  return (await SocietySettings.findOne({ societyId }).lean<{ visitorApprovalRequired?: boolean; qrVisitorPassEnabled?: boolean }>()) ?? {};
}

export async function requireVisitorsModule(societyId: string) {
  const society = await Society.findOne({ _id: societyId, status: 'ACTIVE' }).select('moduleConfig timezone').lean();
  if (!society) throw new HttpError(403, 'FORBIDDEN', 'Society unavailable');
  if ((society.moduleConfig as Record<string, boolean> | undefined)?.visitors === false) {
    throw new HttpError(403, 'VISITOR_MODULE_DISABLED', 'Visitor management is disabled for this society');
  }
  return society;
}

/** The resident's active approved flat, with the permission checked against that flat. */
export async function residentFlat(identity: Identity, permission: Permission) {
  const { active } = await membershipContext(identity);
  if (!active) throw new HttpError(403, 'MEMBERSHIP_REQUIRED', 'An approved active flat membership is required');
  await requirePermission(identity.claims.sub, active.society.id, permission, active.flat.id);
  await requireVisitorsModule(active.society.id);
  return { societyId: active.society.id, flatId: active.flat.id, flat: active.flat.formattedNumber, timezone: active.society.timezone };
}

/** The guard's current gate assignment: an active guard enrolment with a SCHEDULED shift running now. */
export async function guardAssignment(identity: Identity) {
  const context = await guardContext(identity.claims.sub, identity.activeGuardShiftId);
  if (!context.assignments.length) throw guardUnavailable();
  if (!context.assignment) throw new HttpError(409, 'SELECT_GUARD_ASSIGNMENT', 'Select your current gate assignment first');
  await requirePermission(identity.claims.sub, context.assignment.societyId, 'visitors:gate');
  await requireVisitorsModule(context.assignment.societyId);
  return context.assignment;
}

/** Account ids of guards on a current shift in the society, for gate-side notifications. */
export async function onDutyGuardIds(societyId: string) {
  const now = new Date();
  const shifts = await GuardShift.find({ societyId, status: 'SCHEDULED', startsAt: { $lte: now }, endsAt: { $gt: now } }).select('guardId').lean();
  const guards = await SecurityGuard.find({ _id: { $in: shifts.map(row => row.guardId) }, societyId, status: 'ACTIVE' }).select('userId').lean();
  return [...new Set(guards.map(row => String(row.userId)))];
}

export async function flatLabels(ids: (string | Types.ObjectId)[]) {
  const flats = await Flat.find({ _id: { $in: [...new Set(ids.map(String))] } }).select('blockId flatNumber').lean();
  const blocks = await Block.find({ _id: { $in: flats.map(row => row.blockId) } }).select('blockCode').lean();
  const codes = new Map(blocks.map(row => [String(row._id), row.blockCode]));
  return new Map(flats.map(row => [String(row._id), formatFlat(codes.get(String(row.blockId)) ?? '', row.flatNumber)]));
}

type VisitorRow = { _id: Types.ObjectId; societyId: Types.ObjectId; flatId: Types.ObjectId; status: string; createdAt: Date;
  fullName?: string | null; mobileNumber?: string | null; purpose?: string | null; category?: string | null; visitorType?: string | null;
  vehicleNumber?: string | null; visitorCount?: number | null; source?: string | null; approvalExpiresAt?: Date | null; decidedAt?: Date | null;
  checkedInAt?: Date | null; checkedOutAt?: Date | null; gateId?: Types.ObjectId | null; invitationId?: Types.ObjectId | null;
  company?: string | null; vehicleType?: string | null; rejectionReason?: string | null; expectedDepartureAt?: Date | null; preCheckoutStatus?: string | null; preCheckoutNote?: string | null;
  preCheckoutRequestedAt?: Date | null; preCheckoutConfirmedAt?: Date | null };

/** Minutes between server-recorded entry and exit; null until the guard records the exit. */
export const durationMinutes = (row: { checkedInAt?: Date | null; checkedOutAt?: Date | null }) =>
  row.checkedInAt && row.checkedOutAt ? Math.max(0, Math.round((row.checkedOutAt.getTime() - row.checkedInAt.getTime()) / 60_000)) : null;

/** PENDING or APPROVED visits whose approval window has passed are reported as EXPIRED. */
export function visitStatus(row: { status: string; approvalExpiresAt?: Date | null }, now = new Date()) {
  return ['PENDING', 'APPROVED'].includes(row.status) && (!row.approvalExpiresAt || row.approvalExpiresAt <= now) ? 'EXPIRED' : row.status;
}

export function visitorView(row: VisitorRow, labels: Map<string, string>) {
  return {
    id: String(row._id), societyId: String(row.societyId), flatId: String(row.flatId), flat: labels.get(String(row.flatId)) ?? null,
    name: row.fullName ?? 'Visitor', mobileNumber: row.mobileNumber ?? null, purpose: row.purpose ?? null, category: row.category ?? 'Other',
    visitorType: row.visitorType ?? (row.source === 'PASS' ? 'PRE_APPROVED' : 'WALK_IN'), vehicleNumber: row.vehicleNumber ?? null,
    visitorCount: row.visitorCount ?? 1, status: visitStatus(row), source: row.source ?? 'GATE', gateId: row.gateId ? String(row.gateId) : null,
    invitationId: row.invitationId ? String(row.invitationId) : null, createdAt: row.createdAt.toISOString(),
    approvalExpiresAt: row.approvalExpiresAt?.toISOString() ?? null, decidedAt: row.decidedAt?.toISOString() ?? null,
    checkedInAt: row.checkedInAt?.toISOString() ?? null, checkedOutAt: row.checkedOutAt?.toISOString() ?? null, durationMinutes: durationMinutes(row),
    company: row.company ?? null, vehicleType: row.vehicleType ?? null, rejectionReason: row.rejectionReason ?? null,
    preCheckout: { status: row.preCheckoutStatus ?? 'NOT_REQUESTED', expectedDepartureAt: row.expectedDepartureAt?.toISOString() ?? null,
      note: row.preCheckoutNote ?? null, requestedAt: row.preCheckoutRequestedAt?.toISOString() ?? null, confirmedAt: row.preCheckoutConfirmedAt?.toISOString() ?? null },
  };
}

type InvitationRow = { _id: Types.ObjectId; flatId: Types.ObjectId; invitedBy: Types.ObjectId; status: string; validFrom: Date; expiresAt: Date;
  guestName?: string | null; guestMobile?: string | null; guestCount?: number | null; purpose?: string | null; category?: string | null;
  vehicleNumber?: string | null; visitorType?: string | null; maxUses?: number | null; createdAt: Date };

/** INVITED until used, cancelled or past its window. */
export function invitationStatus(row: { status: string; expiresAt: Date }, now = new Date()) {
  if (row.status === 'REVOKED') return 'CANCELLED';
  if (row.status === 'EXPIRED' || row.expiresAt <= now) return 'EXPIRED';
  return row.status === 'ACCEPTED' ? 'USED' : 'INVITED';
}

export function invitationView(row: InvitationRow, labels: Map<string, string>) {
  return {
    id: String(row._id), flatId: String(row.flatId), flat: labels.get(String(row.flatId)) ?? null, invitedBy: String(row.invitedBy),
    guestName: row.guestName ?? 'Guest', guestMobile: row.guestMobile ?? null, guestCount: row.guestCount ?? 1,
    purpose: row.purpose ?? null, category: row.category ?? 'Guest', visitorType: row.visitorType ?? 'ONE_TIME',
    vehicleNumber: row.vehicleNumber ?? null, maxUses: row.maxUses ?? 1, status: invitationStatus(row),
    validFrom: row.validFrom.toISOString(), expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString(),
  };
}

// Pass tokens: 32 random bytes, base64url. Lookup by sha256 (shared with the Guard API); display copy encrypted with AES-256-GCM.
export const newPassToken = () => randomBytes(32).toString('base64url');
export const passDigest = (token: string) => createHash('sha256').update(token).digest('hex');
const passKey = (config: Config) => createHash('sha256').update('myegate:pass-display:v1').update(config.AUTH_HASH_SECRET).digest();
export function sealToken(config: Config, token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', passKey(config), iv);
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map(part => part.toString('base64url')).join('.');
}
export function openToken(config: Config, sealed: string) {
  const [iv, tag, body] = sealed.split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', passKey(config), iv!);
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(body!), decipher.final()]).toString('utf8');
}
