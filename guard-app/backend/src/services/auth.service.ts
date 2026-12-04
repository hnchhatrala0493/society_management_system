import { Types } from 'mongoose';
import type { Env } from '../config/env';
import { OtpChallenge } from '../models/guard';
import { Session, User } from '../models/shared';
import { guardRepository } from '../repositories/guard.repository';
import { generateOtp, hmac, safeEqualHex } from '../utils/crypto';
import { AppError, errors } from '../utils/http';
import { maskMobile, normalizeMobile } from '../utils/phone';
import type { AssignmentService } from './assignment.service';
import { audit } from './audit.service';
import type { OtpProvider } from './otp-provider';
import type { RateLimiter } from './rate-limit.service';
import type { Claims, TokenService } from './token.service';
import type { DeviceService } from './device.service';
import { filter as q } from '../utils/query';

export type Device = { deviceId: string; platform: 'ios' | 'android' | 'web'; appVersion: string };
const MAX_SENDS_PER_CHALLENGE = 5;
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

  /** A guard may sign in only with an active account and an active guard record in an active society. */
  private async eligibleGuard(mobileNumber: string) {
    const user = await guardRepository.findActiveUserByMobile(mobileNumber);
    if (!user) return null;
    const { guards } = await guardRepository.activeGuardRecords(user._id);
    return guards.length ? { user, guards } : null;
  }

  private async deliver(challengeId: string, mobile: string) {
    const demo = this.demoCode(mobile);
    const code = demo ?? (this.options.code ?? generateOtp)();
    // Demo numbers are synthetic: no SMS is ever sent to them.
    if (!demo) await this.provider.send(mobile, code);
    return { code, codeHash: this.codeHash(challengeId, code), demo: Boolean(demo) };
  }

  private challengeView(id: string, mobile: string, code: string, demo = false) {
    return {
      challengeId: id, expiresIn: this.env.OTP_EXPIRY_MINUTES * 60, resendAfter: this.env.OTP_RESEND_COOLDOWN_SECONDS,
      maskedMobileNumber: maskMobile(mobile), ...(demo ? { demoAccount: true } : {}),
      // Development convenience only: the mock provider never delivers SMS. Never enabled in production.
      ...(this.env.NODE_ENV === 'development' && this.provider.name === 'mock' ? { devOtp: code } : {}),
    };
  }

  async sendOtp(input: { countryCode: string; mobileNumber: string }, ip: string) {
    await this.limiter.consume('otp-send-ip', ip, 20, 900);
    const { e164 } = normalizeMobile(input.countryCode, input.mobileNumber);
    await this.limiter.consume('otp-send-mobile', e164, this.env.OTP_SMS_HOURLY_LIMIT, 3600);
    if (!await this.eligibleGuard(e164)) throw errors.guardNotAuthorized();
    const now = new Date();
    const recent = await OtpChallenge.findOne({ mobileNumber: e164, lastSentAt: { $gt: new Date(now.getTime() - this.env.OTP_RESEND_COOLDOWN_SECONDS * 1000) } }).lean();
    if (recent) throw new AppError(429, 'OTP_COOLDOWN', 'Please wait before requesting another code');
    // Invalidate any earlier open challenge for this number.
    await OtpChallenge.updateMany({ mobileNumber: e164, consumedAt: { $exists: false } }, { $set: { consumedAt: now } });
    const id = new Types.ObjectId();
    const { code, codeHash, demo } = await this.deliver(String(id), e164);
    await OtpChallenge.create({ _id: id, mobileNumber: e164, codeHash, attempts: 0, sendCount: 1, lastSentAt: now,
      expiresAt: new Date(now.getTime() + this.env.OTP_EXPIRY_MINUTES * 60_000) });
    return this.challengeView(String(id), e164, code, demo);
  }

  async resendOtp(challengeId: string, ip: string) {
    await this.limiter.consume('otp-send-ip', ip, 20, 900);
    const now = new Date();
    const challenge = await OtpChallenge.findOne({ _id: challengeId, consumedAt: { $exists: false } }).lean();
    if (!challenge) throw invalidOtp();
    if (challenge.lastSentAt.getTime() > now.getTime() - this.env.OTP_RESEND_COOLDOWN_SECONDS * 1000) {
      throw new AppError(429, 'OTP_COOLDOWN', 'Please wait before requesting another code');
    }
    if (challenge.sendCount >= MAX_SENDS_PER_CHALLENGE) throw errors.rateLimited();
    await this.limiter.consume('otp-send-mobile', challenge.mobileNumber, this.env.OTP_SMS_HOURLY_LIMIT, 3600);
    if (!await this.eligibleGuard(challenge.mobileNumber)) throw errors.guardNotAuthorized();
    const { code, codeHash, demo } = await this.deliver(challengeId, challenge.mobileNumber);
    const updated = await OtpChallenge.updateOne({ _id: challengeId, consumedAt: { $exists: false }, lastSentAt: challenge.lastSentAt }, {
      $set: { codeHash, attempts: 0, lastSentAt: now, expiresAt: new Date(now.getTime() + this.env.OTP_EXPIRY_MINUTES * 60_000) },
      $inc: { sendCount: 1 },
    });
    if (!updated.modifiedCount) throw new AppError(429, 'OTP_COOLDOWN', 'Please wait before requesting another code');
    return this.challengeView(challengeId, challenge.mobileNumber, code, demo);
  }

  async verifyOtp(input: { challengeId: string; otp: string; device: Device }, ip: string) {
    await this.limiter.consume('otp-verify-ip', ip, 60, 900);
    await this.limiter.consume('otp-verify-device', input.device.deviceId, 20, 900);
    const now = new Date();
    // Reserve an attempt atomically before comparing, so parallel guesses cannot exceed the limit.
    const challenge = await OtpChallenge.findOneAndUpdate(
      { _id: input.challengeId, consumedAt: { $exists: false }, expiresAt: { $gt: now }, attempts: { $lt: this.env.OTP_MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } }, { returnDocument: 'after' },
    ).select('+codeHash').lean();
    if (!challenge) {
      const known = await OtpChallenge.findById(input.challengeId).lean();
      if (known && !known.consumedAt && known.attempts >= this.env.OTP_MAX_ATTEMPTS) {
        throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many incorrect attempts. Request a new code.');
      }
      if (known && !known.consumedAt && known.expiresAt <= now) throw new AppError(400, 'OTP_EXPIRED', 'Verification code expired. Request a new code.');
      throw invalidOtp();
    }
    if (!safeEqualHex(challenge.codeHash, this.codeHash(input.challengeId, input.otp))) {
      throw invalidOtp(Math.max(0, this.env.OTP_MAX_ATTEMPTS - challenge.attempts));
    }
    const consumed = await OtpChallenge.updateOne({ _id: input.challengeId, consumedAt: { $exists: false } }, { $set: { consumedAt: now } });
    if (!consumed.modifiedCount) throw invalidOtp();

    const eligible = await this.eligibleGuard(challenge.mobileNumber);
    if (!eligible) throw errors.guardNotAuthorized();
    await this.devices.bindOnLogin(String(eligible.user._id), input.device);
    await User.updateOne({ _id: eligible.user._id, status: 'active' }, { $set: { lastLoginAt: now, mobileVerifiedAt: now } });
    const session = await this.createSession(String(eligible.user._id), eligible.user.authVersion, input.device);
    const resolved = await this.assignments.resolve(String(eligible.user._id), session.sessionId);
    await audit({ actorId: String(eligible.user._id), societyId: resolved.assignment?.societyId, action: 'guard.auth.login', resourceType: 'session', resourceId: session.sessionId });
    return {
      ...session,
      guard: { id: String(eligible.user._id), fullName: eligible.user.fullName ?? null, roles: ['SECURITY_GUARD'] },
      assignment: resolved.assignment ?? null,
      assignments: resolved.assignments,
      nextAction: resolved.assignment ? 'DASHBOARD' : resolved.assignments.length ? 'SELECT_ASSIGNMENT' : 'NO_ACTIVE_SHIFT',
    };
  }

  async createSession(userId: string, authVersion: number, device: Device) {
    const sid = new Types.ObjectId();
    const claims: Claims = { sub: userId, sid: String(sid), v: authVersion };
    const expiresAt = new Date(Date.now() + this.env.JWT_REFRESH_EXPIRY * 1000);
    const tokens = this.tokens.issue(claims, expiresAt);
    await Session.create({ _id: sid, userId, authVersion, channel: 'guard', expiresAt, device,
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
      Session.findOne(this.liveSession(claims)).select('activeGuardShiftId device expiresAt createdAt').lean(),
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
