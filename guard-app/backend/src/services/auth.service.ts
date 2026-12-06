import { Types } from 'mongoose';
import type { Env } from '../config/env';
import { OtpChallenge, RateLimitCounter } from '../models/guard';
import { SecurityGuard, Session, User } from '../models/shared';
import { guardRepository } from '../repositories/guard.repository';
import { generateOtp, hmac, safeEqualHex } from '../utils/crypto';
import { AppError, errors } from '../utils/http';
import { maskMobile, normalizeMobile } from '../utils/phone';
import type { AssignmentService } from './assignment.service';
import { audit } from './audit.service';
import { smsDisabled, type OtpProvider } from './otp-provider';
import type { RateLimiter } from './rate-limit.service';
import type { Claims, TokenService } from './token.service';
import type { DeviceService } from './device.service';
import { filter as q } from '../utils/query';

export type Device = { deviceId: string; platform: 'ios' | 'android' | 'web'; appVersion: string };
export type SessionAuthMethod = 'OTP' | 'PASSWORD' | 'MPIN' | 'ACTIVATION' | 'RECOVERY';
type GuardUser = NonNullable<Awaited<ReturnType<typeof findUserLean>>>;
const findUserLean = (mobileNumber: string) => User.findOne({ mobileNumber }).lean();
/** SMS OTP is for activation and recovery once a password exists (same rule as the Resident API). */
const useCredentials = () => new AppError(409, 'USE_CREDENTIALS', 'This account signs in with a password or MPIN. Use Forgot Password if you cannot sign in.');
const MAX_SENDS_PER_CHALLENGE = 5;
/** One public answer for unknown numbers, residents, inactive or suspended guards and guards without an assignment. */
const notAuthorized = () => new AppError(403, 'GUARD_NOT_AUTHORIZED',
  'This mobile number is not authorised to sign in to MyEgate Guard. Contact your society admin.');
const cooldown = () => new AppError(429, 'OTP_COOLDOWN', 'Please wait before requesting another code');
const duplicateKey = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
const invalidOtp = (remaining?: number) => new AppError(400, 'INVALID_OTP', 'Verification code is invalid or expired',
  remaining === undefined ? [] : [{ path: 'otp', code: 'attempts_remaining', remaining }]);

export class AuthService {
  constructor(
    private env: Env,
    private tokens: TokenService,
    private provider: OtpProvider,
    private limiter: RateLimiter,
    private assignments: AssignmentService,
    private devices: DeviceService,
    private options: { code?: () => string } = {},
  ) {}

  /** Fixed demo OTP: only outside production, only when enabled, only for allowlisted synthetic numbers. */
  private demoCode(mobile: string) {
    const env = this.env;
    if (env.NODE_ENV === 'production' || !env.DEMO_MODE || !env.DEMO_OTP_ENABLED || !env.DEMO_OTP) return undefined;
    return env.DEMO_OTP_ALLOWLIST.includes(mobile) ? env.DEMO_OTP : undefined;
  }

  private codeHash(challengeId: string, code: string) {
    return hmac(this.env.OTP_HMAC_SECRET, 'guard-otp', challengeId, code);
  }

  /**
   * Checked before any challenge is created or code sent: an active user account with an ACTIVE guard record in
   * an ACTIVE society and a valid guard assignment (GuardAssignment in effect, authorizing an ACTIVE gate). A current shift is NOT required to sign in (off-duty guards see
   * their schedule); gate operations require one (GUARD_SHIFT_REQUIRED).
   * Every failure gets the same public error, so the response does not reveal which check failed.
   */
  private async assertMayRequestOtp(mobileNumber: string) {
    const user = await User.findOne({ mobileNumber, status: 'active' }).select('_id').lean();
    const scope = user ? await this.assignments.signInScope(String(user._id)) : undefined;
    if (!scope?.valid) throw notAuthorized();
  }

  private async deliver(challengeId: string, mobile: string) {
    const demo = this.demoCode(mobile);
    if (!demo && this.env.OTP_MODE === 'development' && this.provider.name === 'mock' && !this.env.OTP_DEV_INBOX) {
      // Development mode sends no SMS: a random code would be undeliverable, so say how to fix the setup instead.
      throw new AppError(503, 'OTP_DELIVERY_NOT_CONFIGURED',
        'No SMS is sent in this development environment and this number is not a configured test account. Add it to DEV_OTP_ALLOWED_MOBILES.');
    }
    const code = demo ?? (this.options.code ?? generateOtp)();
    // Demo numbers are synthetic: no SMS is ever sent to them.
    if (!demo) await this.provider.send(mobile, code);
    return { codeHash: this.codeHash(challengeId, code) };
  }

  /** Codes are never returned (not even in development). */
  private challengeView(id: string, mobile: string) {
    return {
      challengeId: id, expiresIn: this.env.OTP_EXPIRY_MINUTES * 60, resendAfter: this.env.OTP_RESEND_COOLDOWN_SECONDS,
      maskedMobileNumber: maskMobile(mobile),
    };
  }

  /**
   * One SMS send per number at a time, across instances: a unique lock row in the shared store (TTL as a
   * crash safety net). A concurrent duplicate (double tap, client retry) gets OTP_COOLDOWN and costs no SMS.
   */
  private async withSendLock<T>(mobileNumber: string, task: () => Promise<T>): Promise<T> {
    const key = 'otp-send-lock:' + hmac(this.env.OTP_HMAC_SECRET, 'otp-send-lock', mobileNumber).slice(0, 32);
    const acquire = () => RateLimitCounter.create({ key, count: 1, expiresAt: new Date(Date.now() + 60_000) });
    try {
      await acquire();
    } catch (error) {
      if (!duplicateKey(error)) throw error;
      // A crashed holder's lock may outlive its TTL until MongoDB's TTL sweep: take it over once expired.
      const stale = await RateLimitCounter.deleteOne({ key, expiresAt: { $lte: new Date() } });
      if (!stale.deletedCount) throw cooldown();
      try { await acquire(); } catch (again) { throw duplicateKey(again) ? cooldown() : again; }
    }
    try { return await task(); } finally { await RateLimitCounter.deleteOne({ key }).catch(() => undefined); }
  }

  async sendOtp(input: { mobileNumber: string }, ip: string) {
    if (!this.env.AUTH_SMS_OTP_ENABLED) throw smsDisabled();
    await this.limiter.consume('otp-send-ip', ip, 20, 900);
    const { e164 } = normalizeMobile('+91', input.mobileNumber);
    await this.assertMayRequestOtp(e164);
    await this.limiter.consume('otp-send-mobile', e164, this.env.OTP_SMS_HOURLY_LIMIT, 3600);
    return this.withSendLock(e164, () => this.issueChallenge(e164));
  }

  private async issueChallenge(e164: string) {
    const now = new Date();
    const recent = await OtpChallenge.findOne({ mobileNumber: e164, lastSentAt: { $gt: new Date(now.getTime() - this.env.OTP_RESEND_COOLDOWN_SECONDS * 1000) } }).lean();
    if (recent) throw cooldown();
    // Invalidate any earlier open challenge for this number.
    await OtpChallenge.updateMany({ mobileNumber: e164, consumedAt: { $exists: false } }, { $set: { consumedAt: now } });
    const id = new Types.ObjectId();
    const { codeHash } = await this.deliver(String(id), e164);
    await OtpChallenge.create({ _id: id, mobileNumber: e164, codeHash, attempts: 0, sendCount: 1, lastSentAt: now,
      expiresAt: new Date(now.getTime() + this.env.OTP_EXPIRY_MINUTES * 60_000) });
    return this.challengeView(String(id), e164);
  }

  async resendOtp(challengeId: string, ip: string) {
    await this.limiter.consume('otp-send-ip', ip, 20, 900);
    const open = await OtpChallenge.findOne({ _id: challengeId, consumedAt: { $exists: false } }).select('mobileNumber').lean();
    if (!open) throw invalidOtp();
    // Eligibility can change between send and resend (deactivated, shift ended): check again before paying for an SMS.
    await this.assertMayRequestOtp(open.mobileNumber);
    return this.withSendLock(open.mobileNumber, () => this.reissueChallenge(challengeId));
  }

  /** Resend = new code on the same challenge; the previous code stops working immediately. */
  private async reissueChallenge(challengeId: string) {
    const now = new Date();
    const challenge = await OtpChallenge.findOne({ _id: challengeId, consumedAt: { $exists: false } }).lean();
    if (!challenge) throw invalidOtp();
    if (challenge.lastSentAt.getTime() > now.getTime() - this.env.OTP_RESEND_COOLDOWN_SECONDS * 1000) {
      throw cooldown();
    }
    if (challenge.sendCount >= MAX_SENDS_PER_CHALLENGE) throw errors.rateLimited();
    await this.limiter.consume('otp-send-mobile', challenge.mobileNumber, this.env.OTP_SMS_HOURLY_LIMIT, 3600);
    const { codeHash } = await this.deliver(challengeId, challenge.mobileNumber);
    const updated = await OtpChallenge.updateOne({ _id: challengeId, consumedAt: { $exists: false }, lastSentAt: challenge.lastSentAt }, {
      $set: { codeHash, attempts: 0, lastSentAt: now, expiresAt: new Date(now.getTime() + this.env.OTP_EXPIRY_MINUTES * 60_000) },
      $inc: { sendCount: 1 },
    });
    if (!updated.modifiedCount) throw cooldown();
    return this.challengeView(challengeId, challenge.mobileNumber);
  }

  /**
   * Runs only after the OTP proved possession of the number, so specific reasons are safe to return.
   * Order: suspended account, not a guard, guard deactivated, society unavailable.
   */
  private async signInEligibility(mobileNumber: string) {
    const user = await findUserLean(mobileNumber);
    if (!user) throw errors.guardNotAuthorized();
    return this.eligibilityFor(user);
  }

  /** The same checks for an account already identified by a proven credential (password, MPIN, activation code). */
  async eligibilityFor(user: GuardUser) {
    if (user.status !== 'active') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Contact your society office.');
    const records = await SecurityGuard.find({ userId: user._id }).select('status societyId').lean();
    if (!records.length) throw errors.guardNotAuthorized();
    const { guards, societies } = await guardRepository.activeGuardRecords(user._id);
    if (!guards.length) {
      if (records.some(row => row.status === 'ACTIVE')) {
        throw new AppError(403, 'SOCIETY_UNAVAILABLE', 'Your society is not active on MyEgate. Contact your society office.');
      }
      throw new AppError(403, 'GUARD_INACTIVE', 'Your guard account is inactive. Contact your society admin.');
    }
    // Re-checked after the OTP. A shift is not needed to sign in, but a valid guard assignment is.
    if (!(await this.assignments.signInScope(String(user._id))).valid) {
      throw errors.guardAssignmentRequired();
    }
    return { user, guards, societies };
  }

  async verifyOtp(input: { challengeId: string; otp: string; mobileNumber?: string; device?: Device }, ip: string) {
    const { mobileNumber, device } = await this.consumeOtp(input, ip);
    const eligible = await this.signInEligibility(mobileNumber);
    if (eligible.user.passwordConfigured) throw useCredentials();
    return this.completeSignIn(eligible, device, 'OTP');
  }

  /** Verifies and consumes an OTP challenge (attempt-limited); returns the number it proved. Used by sign-in and recovery. */
  async consumeOtp(input: { challengeId: string; otp: string; mobileNumber?: string; device?: Device }, ip: string) {
    // API clients without an app installation get a stable per-challenge device id (the app always sends its own).
    const device: Device = input.device ?? { deviceId: 'api-client-' + hmac(this.env.OTP_HMAC_SECRET, 'api-device', input.challengeId).slice(0, 24),
      platform: 'web', appVersion: '0.0.0' };
    await this.limiter.consume('otp-verify-ip', ip, 60, 900);
    await this.limiter.consume('otp-verify-device', device.deviceId, 20, 900);
    const expectedMobile = input.mobileNumber ? normalizeMobile('+91', input.mobileNumber).e164 : undefined;
    const now = new Date();
    // Reserve an attempt atomically before comparing, so parallel guesses cannot exceed the limit.
    const challenge = await OtpChallenge.findOneAndUpdate(
      { _id: input.challengeId, consumedAt: { $exists: false }, expiresAt: { $gt: now }, attempts: { $lt: this.env.OTP_MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } }, { returnDocument: 'after' },
    ).select('+codeHash').lean();
    if (challenge) await this.limiter.consume('otp-verify-mobile', challenge.mobileNumber, 30, 900);
    if (!challenge) {
      const known = await OtpChallenge.findById(input.challengeId).lean();
      if (known && !known.consumedAt && known.attempts >= this.env.OTP_MAX_ATTEMPTS) {
        throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many incorrect attempts. Request a new code.');
      }
      if (known && !known.consumedAt && known.expiresAt <= now) throw new AppError(400, 'OTP_EXPIRED', 'Verification code expired. Request a new code.');
      throw invalidOtp();
    }
    const wrongNumber = expectedMobile !== undefined && expectedMobile !== challenge.mobileNumber;
    if (wrongNumber || !safeEqualHex(challenge.codeHash, this.codeHash(input.challengeId, input.otp))) {
      throw invalidOtp(Math.max(0, this.env.OTP_MAX_ATTEMPTS - challenge.attempts));
    }
    const consumed = await OtpChallenge.updateOne({ _id: input.challengeId, consumedAt: { $exists: false } }, { $set: { consumedAt: now } });
    if (!consumed.modifiedCount) throw invalidOtp();
    return { mobileNumber: challenge.mobileNumber, device };
  }

  /** Issues a guard session after a proven credential and eligibility; the response is the same for every sign-in method. */
  async completeSignIn(eligible: Awaited<ReturnType<AuthService['eligibilityFor']>>, device: Device, method: SessionAuthMethod) {
    const now = new Date();
    const userId = String(eligible.user._id);
    await this.devices.bindOnLogin(userId, device);
    await User.updateOne({ _id: eligible.user._id, status: 'active' },
      { $set: { lastLoginAt: now, ...(method === 'OTP' || method === 'RECOVERY' ? { mobileVerifiedAt: now } : {}) } });
    const session = await this.createSession(userId, eligible.user.authVersion, device, method);
    const resolved = await this.assignments.resolve(userId, session.sessionId);
    await audit({ actorId: userId, societyId: resolved.assignment?.societyId, action: method === 'OTP' ? 'guard.auth.login' : 'guard.auth.login.' + method.toLowerCase(), resourceType: 'session', resourceId: session.sessionId });
    // Everything below comes from the stored records: the guard record of the current assignment (else the first active one).
    const current = resolved.assignment;
    const duty = await this.assignments.dutyStatus(userId);
    const record = eligible.guards.find(row => current && String(row._id) === current.guardId)
      ?? eligible.guards.find(row => duty.society && String(row.societyId) === duty.society.id) ?? eligible.guards[0]!;
    const society = eligible.societies.find(row => String(row._id) === String(record.societyId));
    return {
      ...session,
      guard: {
        id: String(record._id), userId, fullName: eligible.user.fullName ?? null, mobileNumber: maskMobile(eligible.user.mobileNumber),
        username: eligible.user.username ?? null, employeeCode: record.employeeCode ?? null, role: 'SECURITY_GUARD', roles: ['SECURITY_GUARD'], status: record.status,
        society: society ? { id: String(society._id), name: society.name } : null,
        // The current shift's gate; off duty, the next (else most recent) shift's gate.
        gate: current ? { id: current.gateId, name: current.gateName } : duty.gate,
      },
      assignment: current ?? null,
      assignments: resolved.assignments,
      duty: { onDuty: duty.onDuty, dutyStatus: duty.dutyStatus, nextShift: duty.nextShift, secondsUntilChange: duty.secondsUntilChange, message: duty.message,
        allowedOperations: duty.allowedOperations, primaryGate: duty.primaryGate },
      nextAction: current ? 'DASHBOARD' : resolved.assignments.length ? 'SELECT_ASSIGNMENT' : 'NO_ACTIVE_SHIFT',
      credentials: { passwordConfigured: Boolean(eligible.user.passwordConfigured), username: eligible.user.username ?? null,
        enabledLoginMethods: eligible.user.enabledLoginMethods ?? [], setupRequired: !eligible.user.passwordConfigured },
    };
  }

  async createSession(userId: string, authVersion: number, device: Device, authMethod: SessionAuthMethod = 'OTP') {
    const sid = new Types.ObjectId();
    const claims: Claims = { sub: userId, sid: String(sid), v: authVersion };
    const expiresAt = new Date(Date.now() + this.env.JWT_REFRESH_EXPIRY * 1000);
    const tokens = this.tokens.issue(claims, expiresAt);
    await Session.create({ _id: sid, userId, authVersion, channel: 'guard', expiresAt, device, authMethod, authenticatedAt: new Date(),
      refreshHash: this.tokens.digest('refresh', tokens.refreshToken) });
    return tokens;
  }

  private liveSession(claims: Claims) {
    return q({ _id: claims.sid, userId: claims.sub, authVersion: claims.v, channel: 'guard', revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } });
  }

  async refresh(refreshToken: string, ip: string) {
    await this.limiter.consume('refresh-ip', ip, 120, 900);
    const claims = this.tokens.verify('refresh', refreshToken);
    const user = await User.findOne({ _id: claims.sub, authVersion: claims.v, status: 'active' }).lean();
    const session = user && await Session.findOne(this.liveSession(claims)).lean();
    if (!user || !session) throw errors.unauthorized();
    await this.devices.assertAuthorized(claims.sub, session.device.deviceId);
    const { guards } = await guardRepository.activeGuardRecords(claims.sub);
    if (!guards.length) {
      await Session.updateOne({ _id: claims.sid }, { $set: { revokedAt: new Date() } });
      throw errors.guardNotAuthorized();
    }
    const tokens = this.tokens.issue(claims, session.expiresAt);
    // Rotation: only the most recently issued refresh token is accepted. Reuse revokes the session.
    const rotated = await Session.updateOne(q({ ...this.liveSession(claims) as object, refreshHash: this.tokens.digest('refresh', refreshToken) }),
      { $set: { refreshHash: this.tokens.digest('refresh', tokens.refreshToken) } });
    if (!rotated.modifiedCount) {
      await Session.updateOne({ _id: claims.sid }, { $set: { revokedAt: new Date() } });
      await audit({ actorId: claims.sub, action: 'guard.auth.refresh_reuse', resourceType: 'session', resourceId: claims.sid });
      throw errors.unauthorized();
    }
    return tokens;
  }

  /** Validates an access token against a live guard-channel session and an active account. */
  async authenticate(header: string | undefined) {
    const token = /^Bearer ([\w.-]{20,4096})$/i.exec(header ?? '')?.[1];
    if (!token) throw errors.unauthorized();
    const claims = this.tokens.verify('access', token);
    const [user, session] = await Promise.all([
      User.findOne({ _id: claims.sub, authVersion: claims.v, status: 'active' }).lean(),
      Session.findOne(this.liveSession(claims)).select('activeGuardShiftId device expiresAt createdAt authMethod authenticatedAt').lean(),
    ]);
    if (!user || !session) throw errors.unauthorized();
    await this.devices.assertAuthorized(claims.sub, session.device.deviceId);
    return { claims, user, session, userId: claims.sub, sessionId: claims.sid, activeShiftId: session.activeGuardShiftId ? String(session.activeGuardShiftId) : null };
  }

  /** The guard's live sessions on the guard channel. */
  async sessions(claims: Claims) {
    const rows = await Session.find(this.liveSessionsOf(claims.sub)).sort({ updatedAt: -1 }).limit(50)
      .select('device createdAt updatedAt expiresAt activeGuardShiftId').lean();
    return { items: rows.map(row => ({ id: String(row._id), current: String(row._id) === claims.sid, device: row.device,
      createdAt: (row as { createdAt?: Date }).createdAt ?? null, lastActiveAt: (row as { updatedAt?: Date }).updatedAt ?? null, expiresAt: row.expiresAt })) };
  }

  /** Revokes one of the guard's own sessions (e.g. a lost phone). */
  async revokeSession(claims: Claims, sessionId: string) {
    const result = await Session.updateOne({ ...this.liveSessionsOf(claims.sub) as object, _id: sessionId }, { $set: { revokedAt: new Date() } });
    if (!result.modifiedCount) throw errors.notFound('Session');
    await audit({ actorId: claims.sub, action: 'guard.auth.session_revoked', resourceType: 'session', resourceId: sessionId });
    return { revoked: true, current: sessionId === claims.sid };
  }

  private liveSessionsOf(userId: string) {
    return q({ userId, channel: 'guard', revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } });
  }

  async logout(claims: Claims) {
    await Session.updateOne({ _id: claims.sid, userId: claims.sub }, { $set: { revokedAt: new Date() } });
    await audit({ actorId: claims.sub, action: 'guard.auth.logout', resourceType: 'session', resourceId: claims.sid });
    return { loggedOut: true };
  }
}

export type Identity = Awaited<ReturnType<AuthService['authenticate']>>;
