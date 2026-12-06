import { Types } from 'mongoose';
import type { Env } from '../config/env';
import {
  deviceSecretMatches, digestDeviceSecret, digestOneTimeCode, generateDeviceSecret, hashMpin, hashPassword, isOneTimeCode, mpinProblem,
  needsRehash, normalizeUsername, passwordProblem, usernameProblem, verifyMpin, verifyPassword, type LoginMethod,
} from '../credentials/core';
import { CredentialCode, DeviceCredential } from '../credentials/models';
import { Session, User } from '../models/shared';
import { AppError, errors } from '../utils/http';
import { maskMobile, normalizeMobile } from '../utils/phone';
import { audit } from './audit.service';
import type { AuthService, Device, Identity, SessionAuthMethod } from './auth.service';
import type { RateLimiter } from './rate-limit.service';

/**
 * Guard App password, username and trusted-device MPIN sign-in (port of backend/src/credentials/service.ts).
 * Credentials live on the shared account (one password per person); MPIN devices are per app (app GUARD rows).
 * Every successful proof still passes the guard eligibility checks before a session is issued.
 */
const APP = 'GUARD' as const;
const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'The details you entered are incorrect');
const tooMany = () => new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Wait a few minutes and try again.');
const methodDisabled = () => new AppError(403, 'LOGIN_METHOD_DISABLED', 'This sign-in method is not available');
const deviceNotTrusted = () => new AppError(401, 'DEVICE_NOT_TRUSTED', 'MPIN is not set up on this device. Sign in with your password.');
const mpinLocked = () => new AppError(423, 'MPIN_LOCKED', 'MPIN is locked on this device. Sign in with your password to unlock it.');
const suspended = () => new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Contact your society office.');
const recentAuthRequired = () => new AppError(403, 'REAUTHENTICATION_REQUIRED', 'For your security, confirm your password and try again.');
const invalidCode = () => new AppError(400, 'INVALID_CODE', 'The code is invalid or has expired');
const policy = (field: string, message: string) => new AppError(400, 'WEAK_CREDENTIAL', message, [{ path: field, code: 'invalid' }]);
const mismatch = () => new AppError(400, 'CONFIRMATION_MISMATCH', 'The two entries do not match', [{ path: 'confirmation', code: 'invalid' }]);
const duplicateKey = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
const confirm = (a: string, b: string) => { if (a !== b) throw mismatch(); };

export class CredentialService {
  constructor(private env: Env, private auth: AuthService, private limiter: RateLimiter) {}

  methods() {
    return { mobilePassword: this.env.AUTH_MOBILE_PASSWORD_ENABLED, usernamePassword: this.env.AUTH_USERNAME_PASSWORD_ENABLED,
      mpin: this.env.AUTH_MPIN_ENABLED, smsOtp: this.env.AUTH_SMS_OTP_ENABLED, passwordMinLength: 15, mpinLength: 6 };
  }
  private pepper() {
    if (!this.env.AUTH_MPIN_ENABLED || !this.env.MPIN_PEPPER_SECRET) throw methodDisabled();
    return this.env.MPIN_PEPPER_SECRET;
  }
  private assertGuardApp(appType?: 'RESIDENT' | 'GUARD') {
    // A routing hint only: guard authorization comes from the SecurityGuard records checked in eligibilityFor.
    if (appType && appType !== APP) throw new AppError(403, 'APP_NOT_AUTHORIZED', 'Use the MyEgate Resident app to sign in as a resident');
  }
  private mobile(value: string) { return normalizeMobile('+91', value).e164; }

  private async limited(scope: string, identity: string, max: number, seconds: number) {
    try { await this.limiter.consume(scope, identity, max, seconds); }
    catch (error) { if (error instanceof AppError && error.status === 429) throw tooMany(); throw error; }
  }
  private async recordFailure(userId: unknown) {
    if (!userId) return;
    const user = await User.findOneAndUpdate({ _id: userId }, { $inc: { failedLoginAttempts: 1 } }, { returnDocument: 'after' }).select('failedLoginAttempts').lean();
    if (user && (user.failedLoginAttempts ?? 0) >= this.env.LOGIN_MAX_ATTEMPTS) {
      await User.updateOne({ _id: userId }, { $set: { lockedUntil: new Date(Date.now() + this.env.LOGIN_LOCK_DURATION_MINUTES * 60_000), failedLoginAttempts: 0 } });
    }
  }

  /** Eligibility (active guard, active society, valid assignment) then the standard guard sign-in response. */
  private async signIn(userId: unknown, device: Device, method: SessionAuthMethod) {
    const user = await User.findById(userId).lean();
    if (!user) throw errors.unauthorized();
    const eligible = await this.auth.eligibilityFor(user);
    return this.auth.completeSignIn(eligible, device, method);
  }

  // ---------- Password sign-in ----------
  async loginWithPassword(kind: 'mobile' | 'username', input: { mobileNumber?: string; username?: string; password: string; appType?: 'RESIDENT' | 'GUARD'; device: Device }, ip: string) {
    if (!(kind === 'mobile' ? this.env.AUTH_MOBILE_PASSWORD_ENABLED : this.env.AUTH_USERNAME_PASSWORD_ENABLED)) throw methodDisabled();
    this.assertGuardApp(input.appType);
    await this.limited('login-ip', ip, 60, 900);
    const filter = kind === 'mobile' ? { mobileNumber: this.mobile(input.mobileNumber!) } : { normalizedUsername: normalizeUsername(input.username!) };
    const identifier = Object.values(filter)[0]!;
    const user = await User.findOne(filter).select('+passwordHash').lean();
    // Locked accounts answer before the password check, so a correct guess during a lock reveals nothing.
    if (user?.lockedUntil && user.lockedUntil > new Date()) throw tooMany();
    const methodOk = user && (user.enabledLoginMethods ?? []).includes(kind === 'mobile' ? 'MOBILE_PASSWORD' : 'USERNAME_PASSWORD');
    const valid = await verifyPassword(input.password, user?.passwordConfigured ? user.passwordHash : undefined);
    if (!user || !valid || !methodOk) {
      await this.recordFailure(user?._id);
      if (user) await audit({ actorId: String(user._id), action: 'guard.auth.login_failed', resourceType: 'user', resourceId: String(user._id) });
      await this.limited('login-fail-' + kind, identifier, this.env.LOGIN_MAX_ATTEMPTS - 1, this.env.LOGIN_LOCK_DURATION_MINUTES * 60);
      throw invalidCredentials();
    }
    if (user.status !== 'active') throw suspended();
    const updates: Record<string, unknown> = { failedLoginAttempts: 0 };
    if (needsRehash(user.passwordHash)) updates.passwordHash = await hashPassword(input.password);
    await User.updateOne({ _id: user._id }, { $set: updates, $unset: { lockedUntil: 1 } });
    // A password sign-in is the strong re-authentication that unlocks a locked MPIN on this device.
    await DeviceCredential.updateOne({ userId: user._id, app: APP, deviceId: input.device.deviceId, status: 'ACTIVE' },
      { $set: { failedAttempts: 0, reauthRequired: false }, $unset: { lockedUntil: 1 } });
    return this.signIn(user._id, input.device, 'PASSWORD');
  }

  // ---------- Trusted-device MPIN sign-in ----------
  async loginWithMpin(input: { mobileNumber: string; mpin: string; deviceId: string; deviceSecret: string; appType?: 'RESIDENT' | 'GUARD'; device?: Device }, ip: string) {
    const pepper = this.pepper();
    this.assertGuardApp(input.appType);
    await this.limited('login-ip', ip, 60, 900);
    await this.limited('login-mpin-device', input.deviceId, 20, 900);
    const user = await User.findOne({ mobileNumber: this.mobile(input.mobileNumber) }).select('_id status').lean();
    const credential = user && await DeviceCredential.findOne({ userId: user._id, app: APP, deviceId: input.deviceId, status: 'ACTIVE' }).select('+secretDigest +mpinHash');
    // Possession of the registered device is proven before any MPIN guess is counted.
    if (!user || !credential || !credential.mpinEnabled || !deviceSecretMatches(input.deviceSecret, credential.secretDigest)) throw deviceNotTrusted();
    if (credential.reauthRequired || (credential.lockedUntil && credential.lockedUntil > new Date())) throw mpinLocked();
    if (!await verifyMpin(input.mpin, credential.mpinHash, pepper)) {
      const updated = await DeviceCredential.findOneAndUpdate({ _id: credential._id }, { $inc: { failedAttempts: 1 } }, { returnDocument: 'after' });
      const attempts = updated?.failedAttempts ?? this.env.MPIN_MAX_ATTEMPTS;
      if (attempts >= this.env.MPIN_MAX_ATTEMPTS) {
        await DeviceCredential.updateOne({ _id: credential._id }, { $set: { reauthRequired: true,
          lockedUntil: new Date(Date.now() + this.env.MPIN_LOCK_DURATION_MINUTES * 60_000) } });
        await audit({ actorId: String(user._id), action: 'guard.auth.mpin_locked', resourceType: 'device', resourceId: credential._id });
        throw mpinLocked();
      }
      const remaining = this.env.MPIN_MAX_ATTEMPTS - attempts;
      throw new AppError(401, 'INVALID_MPIN', `Incorrect MPIN. ${remaining} attempt(s) left.`, [{ path: 'mpin', code: 'attempts_remaining', remaining }]);
    }
    if (user.status !== 'active') throw suspended();
    await DeviceCredential.updateOne({ _id: credential._id }, { $set: { failedAttempts: 0, lastUsedAt: new Date() }, $unset: { lockedUntil: 1 } });
    const device = input.device ?? { deviceId: input.deviceId, platform: credential.platform as Device['platform'], appVersion: '0.0.0' };
    if (device.deviceId !== input.deviceId) throw deviceNotTrusted();
    return this.signIn(user._id, device, 'MPIN');
  }

  // ---------- Setting credentials ----------
  private async setPassword(userId: unknown, value: string, username?: string) {
    const user = await User.findById(userId).lean();
    if (!user) throw errors.unauthorized();
    if (username) { const problem = usernameProblem(username); if (problem) throw policy('username', problem); }
    const name = username ?? user.username ?? undefined;
    const problem = passwordProblem(value, { username: name, mobileNumber: user.mobileNumber, fullName: user.fullName });
    if (problem) throw policy('password', problem);
    const methods = new Set<LoginMethod>((user.enabledLoginMethods ?? []) as LoginMethod[]);
    methods.add('MOBILE_PASSWORD');
    if (name) methods.add('USERNAME_PASSWORD');
    const set: Record<string, unknown> = { passwordHash: await hashPassword(value), passwordConfigured: true, passwordChangedAt: new Date(),
      enabledLoginMethods: [...methods], failedLoginAttempts: 0, credentialSetupRequired: false };
    if (username) Object.assign(set, { username: username.trim(), normalizedUsername: normalizeUsername(username) });
    try { await User.updateOne({ _id: userId }, { $set: set, $unset: { lockedUntil: 1 } }); }
    catch (error) { if (duplicateKey(error)) throw policy('username', 'This username is taken'); throw error; }
  }
  private requireRecent(identity: Identity, methods: SessionAuthMethod[] = ['OTP', 'PASSWORD', 'ACTIVATION', 'RECOVERY']) {
    const at = identity.session.authenticatedAt?.getTime() ?? 0;
    if (!identity.session.authMethod || !methods.includes(identity.session.authMethod as SessionAuthMethod) ||
        Date.now() - at > this.env.RECENT_AUTH_MINUTES * 60_000) throw recentAuthRequired();
  }
  private async confirmPassword(userId: string, value: string) {
    const user = await User.findById(userId).select('+passwordHash').lean();
    if (!user?.passwordConfigured || !await verifyPassword(value, user.passwordHash)) {
      await this.recordFailure(user?._id);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'The details you entered are incorrect', [{ path: 'currentPassword', code: 'invalid' }]);
    }
  }
  private markStrong(identity: Identity) {
    return Session.updateOne({ _id: identity.sessionId }, { $set: { authMethod: 'PASSWORD', authenticatedAt: new Date() } });
  }

  async setup(identity: Identity, input: { username?: string; password: string; confirmation: string }) {
    if (identity.user.passwordConfigured) throw new AppError(409, 'CREDENTIALS_CONFIGURED', 'A password is already set. Use Change Password.');
    this.requireRecent(identity, ['OTP', 'ACTIVATION', 'RECOVERY']);
    confirm(input.password, input.confirmation);
    await this.setPassword(identity.userId, input.password, input.username);
    await this.markStrong(identity);
    await audit({ actorId: identity.userId, action: 'guard.auth.password_setup', resourceType: 'user', resourceId: identity.userId });
    return this.status(identity.userId, identity.session.device.deviceId);
  }

  async change(identity: Identity, input: { currentPassword: string; password: string; confirmation: string }) {
    await this.confirmPassword(identity.userId, input.currentPassword);
    confirm(input.password, input.confirmation);
    if (input.password === input.currentPassword) throw policy('password', 'Choose a password you have not used here');
    await this.setPassword(identity.userId, input.password);
    // Every other session of the account ends (all apps); this one continues.
    await Session.updateMany({ userId: identity.userId, _id: { $ne: identity.sessionId }, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    await this.markStrong(identity);
    await audit({ actorId: identity.userId, action: 'guard.auth.password_change', resourceType: 'user', resourceId: identity.userId });
    return { completed: true as const };
  }

  async changeUsername(identity: Identity, input: { username: string; currentPassword: string }) {
    await this.confirmPassword(identity.userId, input.currentPassword);
    const problem = usernameProblem(input.username);
    if (problem) throw policy('username', problem);
    const methods = new Set([...(identity.user.enabledLoginMethods ?? []), 'USERNAME_PASSWORD']);
    try {
      await User.updateOne({ _id: identity.userId }, { $set: { username: input.username.trim(), normalizedUsername: normalizeUsername(input.username), enabledLoginMethods: [...methods] } });
    } catch (error) { if (duplicateKey(error)) throw policy('username', 'This username is taken'); throw error; }
    return this.status(identity.userId, identity.session.device.deviceId);
  }

  // ---------- Activation and recovery ----------
  private async consumeCode(userId: unknown, value: string, purposes: ('ACTIVATION' | 'RESET')[]) {
    if (!userId || !isOneTimeCode(value)) throw invalidCode();
    const now = new Date();
    const record = await CredentialCode.findOneAndUpdate(
      { userId, purpose: { $in: purposes }, app: { $in: [APP, 'ANY'] }, usedAt: { $exists: false }, revokedAt: { $exists: false }, expiresAt: { $gt: now }, attempts: { $lt: 5 } },
      { $inc: { attempts: 1 } }, { sort: { createdAt: -1 }, returnDocument: 'after' }).select('+codeDigest');
    if (!record || record.codeDigest !== digestOneTimeCode(value)) throw invalidCode();
    const used = await CredentialCode.updateOne({ _id: record._id, usedAt: { $exists: false } }, { $set: { usedAt: now } });
    if (!used.modifiedCount) throw invalidCode();
  }

  async activate(input: { mobileNumber: string; code: string; username?: string; password: string; confirmation: string; appType?: 'RESIDENT' | 'GUARD'; device: Device }, ip: string) {
    this.assertGuardApp(input.appType);
    const mobileNumber = this.mobile(input.mobileNumber);
    await this.limited('activate-ip', ip, 20, 900);
    await this.limited('activate', mobileNumber, this.env.LOGIN_MAX_ATTEMPTS, this.env.LOGIN_LOCK_DURATION_MINUTES * 60);
    const user = await User.findOne({ mobileNumber }).lean();
    if (user?.passwordConfigured) throw invalidCode();
    await this.consumeCode(user?._id, input.code, ['ACTIVATION']);
    if (!user || user.status !== 'active') throw suspended();
    confirm(input.password, input.confirmation);
    await this.setPassword(user._id, input.password, input.username);
    await audit({ actorId: String(user._id), action: 'guard.auth.activated', resourceType: 'user', resourceId: String(user._id) });
    return this.signIn(user._id, input.device, 'ACTIVATION');
  }

  private async findByIdentifier(identifier: string) {
    const value = identifier.trim();
    if (/^\+?\d[\d\s-]{8,}$/.test(value)) {
      try { return await User.findOne({ mobileNumber: this.mobile(value) }).lean(); } catch { return null; }
    }
    return User.findOne({ normalizedUsername: normalizeUsername(value) }).lean();
  }

  /** Starts recovery; the answer has the same shape whether or not the identifier belongs to an eligible guard. */
  async forgot(input: { identifier: string }, ip: string) {
    await this.limited('forgot', input.identifier.toLowerCase(), 5, 900);
    if (!this.env.AUTH_SMS_OTP_ENABLED) return { channel: 'ADMIN_CODE' as const, message: 'Ask your society office for a one-time reset code.' };
    const user = await this.findByIdentifier(input.identifier);
    const decoy = () => ({ channel: 'SMS' as const, challengeId: String(new Types.ObjectId()), expiresIn: this.env.OTP_EXPIRY_MINUTES * 60,
      resendAfter: this.env.OTP_RESEND_COOLDOWN_SECONDS, maskedMobileNumber: user ? maskMobile(user.mobileNumber) : null });
    if (!user || user.status !== 'active') return decoy();
    try {
      return { channel: 'SMS' as const, ...await this.auth.sendOtp({ mobileNumber: user.mobileNumber }, ip) };
    } catch (error) {
      if (error instanceof AppError && error.code === 'GUARD_NOT_AUTHORIZED') return decoy();
      throw error;
    }
  }

  async reset(input: { identifier: string; challengeId?: string; otp?: string; code?: string; password: string; confirmation: string; appType?: 'RESIDENT' | 'GUARD'; device: Device }, ip: string) {
    this.assertGuardApp(input.appType);
    await this.limited('reset', input.identifier.toLowerCase(), this.env.LOGIN_MAX_ATTEMPTS, this.env.LOGIN_LOCK_DURATION_MINUTES * 60);
    const user = await this.findByIdentifier(input.identifier);
    if (input.code) {
      await this.consumeCode(user?._id, input.code, ['RESET', 'ACTIVATION']);
    } else {
      if (!this.env.AUTH_SMS_OTP_ENABLED) throw new AppError(503, 'SMS_OTP_DISABLED', 'Use the one-time code from your society office');
      const proven = await this.auth.consumeOtp({ challengeId: input.challengeId!, otp: input.otp!, device: input.device }, ip);
      if (!user || proven.mobileNumber !== user.mobileNumber) throw invalidCode();
    }
    if (!user || user.status !== 'active') throw suspended();
    confirm(input.password, input.confirmation);
    await this.setPassword(user._id, input.password);
    // Recovery ends every session of the account and clears MPIN locks on its guard devices.
    await User.updateOne({ _id: user._id }, { $inc: { authVersion: 1 }, $unset: { lockedUntil: 1 } });
    await DeviceCredential.updateMany({ userId: user._id, app: APP, status: 'ACTIVE' }, { $set: { failedAttempts: 0, reauthRequired: false }, $unset: { lockedUntil: 1 } });
    await audit({ actorId: String(user._id), action: 'guard.auth.password_reset', resourceType: 'user', resourceId: String(user._id) });
    return this.signIn(user._id, input.device, 'RECOVERY');
  }

  // ---------- MPIN and trusted devices ----------
  private async registerDevice(identity: Identity, value: string, deviceName?: string) {
    const problem = mpinProblem(value, { mobileNumber: identity.user.mobileNumber });
    if (problem) throw policy('mpin', problem);
    const device = identity.session.device;
    const secret = generateDeviceSecret();
    await DeviceCredential.findOneAndUpdate({ userId: identity.userId, app: APP, deviceId: device.deviceId }, {
      $set: { deviceName: deviceName ?? (device.platform === 'ios' ? 'iPhone' : device.platform === 'android' ? 'Android phone' : 'Web browser'),
        platform: device.platform, secretDigest: digestDeviceSecret(secret), mpinHash: await hashMpin(value, this.pepper()), mpinEnabled: true,
        failedAttempts: 0, reauthRequired: false, status: 'ACTIVE', registeredAt: new Date() },
      $unset: { lockedUntil: 1, revokedAt: 1 },
    }, { upsert: true, runValidators: true });
    await User.updateOne({ _id: identity.userId }, { $addToSet: { enabledLoginMethods: 'MPIN' } });
    return { deviceId: device.deviceId, deviceSecret: secret };
  }

  async mpinSetup(identity: Identity, input: { mpin: string; confirmation: string; deviceName?: string; currentPassword?: string }) {
    this.pepper();
    if (input.currentPassword) await this.confirmPassword(identity.userId, input.currentPassword);
    else this.requireRecent(identity);
    confirm(input.mpin, input.confirmation);
    const result = await this.registerDevice(identity, input.mpin, input.deviceName);
    await audit({ actorId: identity.userId, action: 'guard.auth.mpin_setup', resourceType: 'user', resourceId: identity.userId });
    return result;
  }

  async mpinChange(identity: Identity, input: { currentMpin: string; mpin: string; confirmation: string; deviceSecret: string }) {
    const pepper = this.pepper();
    const credential = await DeviceCredential.findOne({ userId: identity.userId, app: APP, deviceId: identity.session.device.deviceId, status: 'ACTIVE' }).select('+secretDigest +mpinHash');
    if (!credential?.mpinEnabled || !deviceSecretMatches(input.deviceSecret, credential.secretDigest)) throw deviceNotTrusted();
    if (credential.reauthRequired) throw mpinLocked();
    if (!await verifyMpin(input.currentMpin, credential.mpinHash, pepper)) {
      await DeviceCredential.updateOne({ _id: credential._id }, { $inc: { failedAttempts: 1 } });
      throw new AppError(401, 'INVALID_MPIN', 'Current MPIN is incorrect', [{ path: 'currentMpin', code: 'invalid' }]);
    }
    confirm(input.mpin, input.confirmation);
    const problem = mpinProblem(input.mpin, { mobileNumber: identity.user.mobileNumber });
    if (problem) throw policy('mpin', problem);
    await DeviceCredential.updateOne({ _id: credential._id }, { $set: { mpinHash: await hashMpin(input.mpin, pepper), failedAttempts: 0 } });
    return { completed: true as const };
  }

  async mpinReset(identity: Identity, input: { currentPassword: string; mpin: string; confirmation: string; deviceName?: string }) {
    this.pepper();
    await this.confirmPassword(identity.userId, input.currentPassword);
    confirm(input.mpin, input.confirmation);
    const result = await this.registerDevice(identity, input.mpin, input.deviceName);
    await this.markStrong(identity);
    await audit({ actorId: identity.userId, action: 'guard.auth.mpin_reset', resourceType: 'user', resourceId: identity.userId });
    return result;
  }

  async mpinDisable(identity: Identity) {
    await DeviceCredential.updateOne({ userId: identity.userId, app: APP, deviceId: identity.session.device.deviceId }, { $set: { mpinEnabled: false }, $unset: { mpinHash: 1 } });
    if (!await DeviceCredential.exists({ userId: identity.userId, status: 'ACTIVE', mpinEnabled: true })) {
      await User.updateOne({ _id: identity.userId }, { $pull: { enabledLoginMethods: 'MPIN' } });
    }
    return { completed: true as const };
  }

  async devices(identity: Identity) {
    const rows = await DeviceCredential.find({ userId: identity.userId, app: APP, status: 'ACTIVE' }).sort({ lastUsedAt: -1, registeredAt: -1 }).limit(50).lean();
    return { items: rows.map(row => ({ id: String(row._id), deviceName: row.deviceName, platform: row.platform, mpinEnabled: row.mpinEnabled,
      locked: Boolean(row.reauthRequired || (row.lockedUntil && row.lockedUntil > new Date())), registeredAt: row.registeredAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null, current: row.deviceId === identity.session.device.deviceId })) };
  }

  async revokeDevice(identity: Identity, id: string) {
    const row = await DeviceCredential.findOneAndUpdate({ _id: id, userId: identity.userId, app: APP, status: 'ACTIVE' },
      { $set: { status: 'REVOKED', revokedAt: new Date(), mpinEnabled: false }, $unset: { mpinHash: 1 } });
    if (!row) throw errors.notFound('Device');
    await Session.updateMany({ userId: identity.userId, channel: 'guard', 'device.deviceId': row.deviceId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    await audit({ actorId: identity.userId, action: 'guard.auth.trusted_device_revoked', resourceType: 'device', resourceId: id });
    return { revoked: true as const, current: row.deviceId === identity.session.device.deviceId };
  }

  async status(userId: string, deviceId?: string) {
    const user = await User.findById(userId).lean();
    if (!user) throw errors.unauthorized();
    const device = deviceId ? await DeviceCredential.findOne({ userId, app: APP, deviceId, status: 'ACTIVE' }).lean() : null;
    return {
      // The signed-in guard's own number (needed to bind a trusted device); never anyone else's.
      mobileNumber: user.mobileNumber,
      passwordConfigured: Boolean(user.passwordConfigured), username: user.username ?? null, enabledLoginMethods: (user.enabledLoginMethods ?? []) as LoginMethod[],
      setupRequired: !user.passwordConfigured, methods: this.methods(),
      device: { trusted: Boolean(device), mpinEnabled: Boolean(device?.mpinEnabled),
        mpinLocked: Boolean(device && (device.reauthRequired || (device.lockedUntil && device.lockedUntil > new Date()))) },
    };
  }
}
