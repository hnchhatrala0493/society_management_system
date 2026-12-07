import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import jwt from 'jsonwebtoken';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';
import type { Challenges } from '../auth/challenges.js';
import { Session, User } from '../auth/models.js';
import { liveSession } from '../auth/repository.js';
import { device as deviceSchema, normalizeMobile, objectId } from '../auth/schemas.js';
import type { AuthService } from '../auth/service.js';
import type { Config } from '../config.js';
import { PASSWORD_MAX_LENGTH } from '../credentials/core.js';
import type { CredentialService } from '../credentials/service.js';
import { HttpError } from '../http.js';
import { audit } from '../platform/models.js';
import { Block, Flat, Society, SocietyMembership } from '../resident/models.js';
import { membershipContext, memberships, type Identity } from '../resident/service.js';

// ---------- Error vocabulary of the Resident auth API ----------
export const errors = {
  invalidCredentials: () => new HttpError(401, 'INVALID_CREDENTIALS', 'The details you entered are incorrect'),
  accountInactive: () => new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is inactive. Contact your society office.'),
  societyInactive: () => new HttpError(403, 'SOCIETY_INACTIVE', 'Your society is not active on MyEgate. Contact your society office.'),
  membershipNotApproved: () => new HttpError(403, 'MEMBERSHIP_NOT_APPROVED', 'Your membership in this society is not approved'),
  passwordNotSet: () => new HttpError(409, 'PASSWORD_NOT_SET', 'No password is set for this account. Create one first.'),
  passwordAlreadySet: () => new HttpError(409, 'PASSWORD_ALREADY_SET', 'A password is already set. Use Change Password.'),
  rateLimited: () => new HttpError(429, 'RATE_LIMIT_EXCEEDED', 'Too many attempts. Wait a few minutes and try again.'),
  sessionExpired: () => new HttpError(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.'),
  invalidRefreshToken: () => new HttpError(401, 'INVALID_REFRESH_TOKEN', 'The session is no longer valid. Sign in again.'),
  invalidResetToken: () => new HttpError(400, 'INVALID_RESET_TOKEN', 'This password reset has expired. Start again.'),
};

/** Translates codes of the shared services into this API's vocabulary; everything else passes through unchanged. */
export function translate(error: unknown): unknown {
  if (!(error instanceof HttpError)) return error;
  switch (error.code) {
    case 'ACCOUNT_SUSPENDED': return errors.accountInactive();
    case 'TOO_MANY_ATTEMPTS': case 'RATE_LIMITED': return errors.rateLimited();
    case 'CREDENTIALS_CONFIGURED': return errors.passwordAlreadySet();
    case 'MEMBERSHIP_REQUIRED': return errors.membershipNotApproved();
    default: return error;
  }
}

// ---------- Request schemas ----------
const countryCode = z.string().regex(/^\+[1-9]\d{0,2}$/).default('+91');
/** National digits with the country code alongside, or a full E.164 number (then countryCode is ignored). */
const mobileNumber = z.string().trim().regex(/^\+?[\d ()-]{4,24}$/);
const password = z.string().min(1).max(PASSWORD_MAX_LENGTH * 4);
/** Same shape the username policy allows; anything else cannot match an account. */
const username = z.string().trim().regex(/^[A-Za-z][A-Za-z0-9._]{3,29}$/);
const otp = z.string().regex(/^\d{6}$/);
const resetToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const device = deviceSchema.optional();

export const schemas = {
  login: z.discriminatedUnion('loginType', [
    z.strictObject({ loginType: z.literal('mobile'), countryCode, mobileNumber, password, device, societyId: objectId.optional() }),
    z.strictObject({ loginType: z.literal('username'), username, password, device, societyId: objectId.optional() }),
  ]),
  setPassword: z.strictObject({ username: z.string().trim().min(1).max(64).optional(), password, confirmPassword: password }),
  changePassword: z.strictObject({ currentPassword: password, newPassword: password, confirmPassword: password }),
  forgotPassword: z.strictObject({ countryCode, mobileNumber }),
  verifyOtp: z.strictObject({ countryCode, mobileNumber, challengeId: z.uuid(), otp, device }),
  resetPassword: z.strictObject({ resetToken, newPassword: password, confirmPassword: password }),
  refresh: z.strictObject({ refreshToken: z.string().min(20).max(2048) }),
  logout: z.strictObject({ allDevices: z.boolean().default(false) }),
  switchSociety: z.strictObject({ societyId: objectId, membershipId: objectId.optional() }),
};

// ---------- Response schemas (documentation and contract tests) ----------
const residentRole = z.enum(['OWNER', 'TENANT', 'FAMILY_MEMBER']);
const membership = z.object({
  id: objectId, role: residentRole, systemRole: z.string(),
  society: z.object({ id: objectId, name: z.string(), timezone: z.string().nullable() }),
  unit: z.object({ id: objectId, number: z.string(), block: z.string(), blockCode: z.string(), floor: z.number().nullable() }),
});
const account = z.object({
  user: z.object({
    id: objectId, fullName: z.string().nullable(), username: z.string().nullable(), mobileNumber: z.string(), email: z.string().nullable(),
    accountStatus: z.enum(['ACTIVE', 'SUSPENDED']), isActive: z.boolean(), isMobileVerified: z.boolean(), profileCompleted: z.boolean(),
    roles: z.array(residentRole), lastLoginAt: z.iso.datetime().nullable(), passwordChangedAt: z.iso.datetime().nullable(),
  }),
  activeMembership: membership.nullable(),
  memberships: z.array(membership),
  membershipStatus: z.enum(['NONE', 'APPROVED', 'PENDING']),
  nextAction: z.enum(['COMPLETE_PROFILE', 'SELECT_SOCIETY', 'SELECT_MEMBERSHIP', 'PENDING_APPROVAL', 'DASHBOARD']),
  credentials: z.object({ passwordConfigured: z.boolean(), usernameConfigured: z.boolean(), setupRequired: z.boolean() }),
});
const tokens = z.object({
  tokenType: z.literal('Bearer'), accessToken: z.string(), refreshToken: z.string(), accessExpiresIn: z.number(), sessionId: objectId,
});
/** A resident's home. Only `canSwitch` rows can be activated; `unavailableReason` says why another row cannot. */
const mySociety = z.object({
  membershipId: objectId, societyId: objectId, societyName: z.string(), societyLogo: z.string().nullable(), city: z.string().nullable(), state: z.string().nullable(),
  blockName: z.string().nullable(), flatNumber: z.string().nullable(), residentType: residentRole,
  membershipStatus: z.enum(['APPROVED', 'PENDING', 'NEEDS_INFORMATION', 'SUSPENDED']),
  isActiveSociety: z.boolean(), isActiveMembership: z.boolean(), canSwitch: z.boolean(),
  unavailableReason: z.enum(['PENDING', 'NEEDS_INFORMATION', 'SUSPENDED', 'SOCIETY_INACTIVE']).nullable(),
});
export const outputs = {
  mySocieties: z.object({ items: z.array(mySociety) }), account, membership, tokens,
  login: tokens.extend(account.shape),
  forgot: z.union([
    z.object({ channel: z.literal('SMS'), challengeId: z.uuid(), expiresIn: z.number(), resendAfter: z.number(), maskedMobileNumber: z.string().nullable() }),
    z.object({ channel: z.literal('ADMIN_CODE'), message: z.string() }),
  ]),
  verified: z.object({ resetToken: z.string(), expiresIn: z.number() }),
  reset: z.object({ passwordReset: z.literal(true), sessionsRevoked: z.literal(true), nextAction: z.literal('LOGIN') }),
  changed: z.object({ passwordChanged: z.literal(true), otherSessionsRevoked: z.literal(true) }),
  loggedOut: z.object({ loggedOut: z.literal(true), allDevices: z.boolean() }),
};

type Membership = Awaited<ReturnType<typeof memberships>>[number];
type UserDocument = Identity['user'];

const membershipView = (row: Membership) => ({
  id: row.id, role: row.residentType, systemRole: row.role,
  society: row.society,
  unit: { id: row.flat.id, number: row.flat.formattedNumber, block: row.block.name, blockCode: row.block.code, floor: row.flat.floorNumber ?? null },
});

const RESET_TOKEN_SECONDS = 600;
/** Floor on forgot-password response time, so a slow SMS hand-off does not distinguish registered numbers. */
const RECOVERY_RESPONSE_FLOOR_MS = 700;
const takeOnce = `
local value = redis.call('GET', KEYS[1])
if value then redis.call('DEL', KEYS[1]) end
return value
`;

export class ResidentAuthService {
  constructor(private config: Config, private auth: AuthService, private credentials: CredentialService,
    private challenges: Challenges, private redis: Redis) {}

  // ---------- Helpers ----------
  private e164(input: { countryCode: string; mobileNumber: string }) {
    if (input.mobileNumber.startsWith('+')) {
      const phone = parsePhoneNumberFromString(input.mobileNumber);
      if (!phone?.isValid() || !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType() ?? '')) {
        throw new HttpError(400, 'INVALID_MOBILE', 'Enter a valid mobile number');
      }
      return phone.number;
    }
    return normalizeMobile(input);
  }

  private device(value: z.infer<typeof deviceSchema> | undefined) {
    // API clients without installation metadata get a one-off id; the Resident App always sends its own.
    return value ?? { deviceId: 'api-' + randomUUID(), platform: 'web' as const, appVersion: '0.0.0' };
  }

  async view(user: UserDocument, activeMembershipId?: string) {
    const context = await membershipContext({ claims: { sub: user.id as string }, user, activeMembershipId });
    return {
      user: {
        id: user.id as string, fullName: user.fullName ?? null, username: user.username ?? null, mobileNumber: user.mobileNumber, email: user.email ?? null,
        accountStatus: user.status === 'active' ? 'ACTIVE' as const : 'SUSPENDED' as const, isActive: user.status === 'active',
        isMobileVerified: Boolean(user.mobileVerifiedAt), profileCompleted: Boolean(user.profileCompleted && user.fullName?.trim()),
        roles: [...new Set(context.allowed.map(row => row.residentType))],
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null, passwordChangedAt: user.passwordChangedAt?.toISOString() ?? null,
      },
      activeMembership: context.active ? membershipView(context.active) : null,
      memberships: context.allowed.map(membershipView),
      membershipStatus: context.membershipStatus as 'NONE' | 'APPROVED' | 'PENDING',
      nextAction: context.nextAction as z.infer<typeof account>['nextAction'],
      credentials: { passwordConfigured: Boolean(user.passwordConfigured), usernameConfigured: Boolean(user.username), setupRequired: !user.passwordConfigured },
    };
  }

  /**
   * Society gate for a proven account. With a societyId, the account needs an approved membership in that society
   * and the society must be active. Without one, sign-in is allowed for new and pending residents (they see their
   * status, with no society data), and refused only when every membership points at an inactive society or is
   * suspended. Returns the membership to activate when exactly one matches.
   */
  async societyAccess(userId: string, societyId?: string): Promise<Membership | undefined> {
    const usable = await memberships(userId);
    if (societyId) {
      const inSociety = usable.filter(row => row.society.id === societyId);
      if (inSociety.length) return inSociety.length === 1 ? inSociety[0] : undefined;
      const approved = await SocietyMembership.exists({ userId, societyId, status: 'APPROVED' });
      if (approved && await Society.exists({ _id: societyId, status: { $ne: 'ACTIVE' } })) throw errors.societyInactive();
      throw errors.membershipNotApproved();
    }
    if (usable.length) return usable.length === 1 ? usable[0] : undefined;
    const rows = await SocietyMembership.find({ userId }).select('status societyId moveOutDate').lean();
    if (!rows.length || rows.some(row => row.status === 'PENDING' || row.status === 'NEEDS_INFORMATION')) return undefined;
    const now = new Date();
    const current = rows.filter(row => row.status === 'APPROVED' && (!row.moveOutDate || row.moveOutDate > now));
    if (current.length) {
      if (!await Society.exists({ _id: { $in: current.map(row => row.societyId) }, status: 'ACTIVE' })) throw errors.societyInactive();
      return undefined;
    }
    if (rows.every(row => row.status === 'SUSPENDED')) throw errors.membershipNotApproved();
    return undefined;
  }

  // ---------- Endpoints ----------
  async login(input: z.infer<typeof schemas.login>, ip: string) {
    const device = this.device(input.device);
    let selected: Membership | undefined;
    const user = await this.credentials.authenticatePassword(input.loginType, {
      ...(input.loginType === 'mobile' ? { mobileNumber: this.e164(input) } : { username: input.username }),
      password: input.password, appType: 'RESIDENT', device,
    }, ip, async proven => { selected = await this.societyAccess(proven.id, input.societyId); });
    const fresh = await User.findById(user.id);
    if (!fresh) throw errors.invalidCredentials();
    const { tokens } = await this.auth.createSession(fresh, device, 'mobile', 'PASSWORD');
    if (selected) await Session.updateOne({ _id: tokens.sessionId }, { $set: { activeMembershipId: selected.id } });
    return { tokenType: 'Bearer' as const, ...tokens, ...await this.view(fresh, selected?.id) };
  }

  async me(identity: Identity) {
    return this.view(identity.user as UserDocument, identity.activeMembershipId);
  }

  async setPassword(identity: Identity, input: z.infer<typeof schemas.setPassword>) {
    await this.credentials.setup(identity, { username: input.username, password: input.password, confirmation: input.confirmPassword });
    const user = await User.findById(identity.claims.sub);
    return this.view(user!, identity.activeMembershipId);
  }

  async changePassword(identity: Identity, input: z.infer<typeof schemas.changePassword>) {
    if (!identity.user.passwordConfigured) throw errors.passwordNotSet();
    try {
      await this.credentials.change(identity, { currentPassword: input.currentPassword, password: input.newPassword, confirmation: input.confirmPassword });
    } catch (error) {
      // 400, not 401: a wrong current password must not look like an expired session to the app's refresh logic.
      if (error instanceof HttpError && error.code === 'INVALID_CREDENTIALS') {
        throw Object.assign(new HttpError(400, 'INVALID_CREDENTIALS', 'Your current password is incorrect'), { field: 'currentPassword' });
      }
      throw error;
    }
    return { passwordChanged: true as const, otherSessionsRevoked: true as const };
  }

  async forgotPassword(input: z.infer<typeof schemas.forgotPassword>, ip: string) {
    const started = Date.now();
    try {
      const mobile = this.e164(input);
      // Applied before any lookup, so registered and unknown numbers are throttled identically.
      await this.challenges.limit('recovery-cooldown', mobile, 1, this.config.OTP_RESEND_COOLDOWN_SECONDS);
      await this.challenges.limit('recovery-hour', mobile, this.config.OTP_SMS_HOURLY_LIMIT, 3600);
      await this.challenges.limit('recovery-day', mobile, this.config.OTP_SMS_DAILY_LIMIT, 86400);
      return await this.credentials.forgot({ identifier: mobile }, ip);
    } finally {
      const wait = RECOVERY_RESPONSE_FLOOR_MS - (Date.now() - started);
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    }
  }

  private resetKey(token: string) {
    return 'myegate:recovery:v1:' + createHmac('sha256', this.config.AUTH_HASH_SECRET).update('reset-token\0' + token).digest('hex');
  }

  async verifyOtp(input: z.infer<typeof schemas.verifyOtp>, ip: string) {
    const mobile = this.e164(input);
    const user = await this.credentials.verifyRecoveryOtp({ mobileNumber: mobile, challengeId: input.challengeId, otp: input.otp,
      deviceId: input.device?.deviceId ?? 'ip-' + ip }, ip);
    const token = randomBytes(32).toString('base64url');
    // Bound to the account and its current authVersion: any later reset or sign-out-everywhere voids it.
    await this.redis.set(this.resetKey(token), JSON.stringify({ userId: user.id, v: user.authVersion }), 'EX', RESET_TOKEN_SECONDS);
    return { resetToken: token, expiresIn: RESET_TOKEN_SECONDS };
  }

  async resetPassword(input: z.infer<typeof schemas.resetPassword>) {
    const key = this.resetKey(input.resetToken);
    const raw = await this.redis.get(key);
    const record = z.object({ userId: objectId, v: z.number() }).safeParse(raw ? JSON.parse(raw) : null);
    if (!record.success) throw errors.invalidResetToken();
    const user = await User.findById(record.data.userId).select('status authVersion');
    if (!user || user.authVersion !== record.data.v) throw errors.invalidResetToken();
    if (user.status !== 'active') throw errors.accountInactive();
    // A weak password is refused without spending the reset token, so the resident can try again.
    await this.credentials.checkNewPassword(record.data.userId, input.newPassword, input.confirmPassword);
    if (!await this.redis.eval(takeOnce, 1, key)) throw errors.invalidResetToken();
    await this.credentials.completeRecovery(record.data.userId, input.newPassword, 'sms');
    return { passwordReset: true as const, sessionsRevoked: true as const, nextAction: 'LOGIN' as const };
  }

  async refresh(input: z.infer<typeof schemas.refresh>) {
    try {
      return { tokenType: 'Bearer' as const, ...await this.auth.refresh(input, 'mobile') };
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 401) throw error;
      const decoded = jwt.decode(input.refreshToken);
      const expired = typeof decoded === 'object' && decoded !== null && typeof decoded.exp === 'number' && decoded.exp * 1000 <= Date.now();
      throw expired ? errors.sessionExpired() : errors.invalidRefreshToken();
    }
  }

  async logout(identity: Identity, input: z.infer<typeof schemas.logout>) {
    if (input.allDevices) await this.auth.logoutAll(identity.claims);
    else await this.auth.logout(identity.claims);
    return { loggedOut: true as const, allDevices: input.allDevices };
  }

  /** The caller's own homes: the ones they can switch to first, then requests and memberships that are not usable. */
  async mySocieties(identity: Identity): Promise<z.infer<typeof outputs.mySocieties>> {
    const [{ allowed, active }, rows] = await Promise.all([membershipContext(identity), SocietyMembership.find({ userId: identity.claims.sub,
      status: { $in: ['APPROVED', 'PENDING', 'NEEDS_INFORMATION', 'SUSPENDED'] }, $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }],
    }).select('societyId flatId residentType status').sort({ _id: 1 }).lean()]);
    const [societies, flats] = await Promise.all([
      Society.find({ _id: { $in: rows.map(row => row.societyId) } }).select('name logo city state addressDetails status').lean(),
      Flat.find({ _id: { $in: rows.map(row => row.flatId) } }).select('blockId flatNumber').lean(),
    ]);
    const blocks = await Block.find({ _id: { $in: flats.map(row => row.blockId) } }).select('blockName').lean();
    const usable = new Set(allowed.map(row => row.id));
    const items = rows.flatMap(row => {
      const society = societies.find(item => item._id.equals(row.societyId));
      const canSwitch = usable.has(String(row._id));
      const approved = row.status === 'APPROVED';
      // An approved row that is unusable for another reason (its flat was closed, say) is not a home any more.
      if (!society || (approved && !canSwitch && society.status === 'ACTIVE')) return [];
      const flat = flats.find(item => item._id.equals(row.flatId));
      const status = row.status as z.infer<typeof mySociety>['membershipStatus'];
      return [{
        membershipId: String(row._id), societyId: String(row.societyId), societyName: society.name, societyLogo: society.logo ?? null,
        city: society.city ?? society.addressDetails?.city ?? null, state: society.state ?? society.addressDetails?.state ?? null,
        blockName: blocks.find(item => flat && item._id.equals(flat.blockId))?.blockName ?? null, flatNumber: flat?.flatNumber ?? null,
        residentType: row.residentType, membershipStatus: status,
        isActiveSociety: active?.society.id === String(row.societyId), isActiveMembership: active?.id === String(row._id), canSwitch,
        unavailableReason: canSwitch ? null : status === 'APPROVED' ? 'SOCIETY_INACTIVE' as const : status,
      }];
    });
    return { items: [...items.filter(item => item.canSwitch), ...items.filter(item => !item.canSwitch)] };
  }

  /** Activates one of the caller's memberships. The societyId is a request, never trusted: membership is checked here. */
  async switchSociety(identity: Identity, input: z.infer<typeof schemas.switchSociety>) {
    let row: Membership | undefined;
    if (input.membershipId) {
      row = (await memberships(identity.claims.sub)).find(item => item.id === input.membershipId && item.society.id === input.societyId);
      if (!row) await this.societyAccess(identity.claims.sub, input.societyId).then(() => { throw errors.membershipNotApproved(); });
    } else {
      row = await this.societyAccess(identity.claims.sub, input.societyId);
      if (!row) throw new HttpError(409, 'SELECT_MEMBERSHIP', 'Select one of your flats in this society');
    }
    // Recorded first, so a switch never happens without its audit entry.
    if (identity.activeMembershipId !== row!.id) {
      await audit({ societyId: row!.society.id, actorId: identity.claims.sub, actorRole: row!.role, action: 'resident.society_switched',
        resourceType: 'SocietyMembership', resourceId: row!.id });
    }
    const changed = await Session.updateOne(liveSession(identity.claims), { $set: { activeMembershipId: row!.id } });
    if (!changed.matchedCount) throw errors.sessionExpired();
    return this.view(identity.user as UserDocument, row!.id);
  }
}
