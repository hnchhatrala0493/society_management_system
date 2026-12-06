import { randomUUID } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Challenges } from '../auth/challenges.js';
import { Session, User } from '../auth/models.js';
import type { AuthService, SessionAuthMethod } from '../auth/service.js';
import { device as deviceSchema } from '../auth/schemas.js';
import type { Config } from '../config.js';
import { HttpError, unauthorized } from '../http.js';
import { membershipContext, type Identity } from '../resident/service.js';
import {
  deviceSecretMatches, digestDeviceSecret, digestOneTimeCode, generateDeviceSecret, hashMpin, hashPassword, isOneTimeCode,
  mpinProblem, needsRehash, normalizeUsername, passwordProblem, PASSWORD_MAX_LENGTH, usernameProblem, verifyMpin, verifyPassword,
  type LoginMethod,
} from './core.js';
import { CredentialCode, DeviceCredential } from './models.js';

const APP = 'RESIDENT' as const;
type Device = z.infer<typeof deviceSchema>;
export type PasswordLoginInput = { mobileNumber?: string; username?: string; password: string; appType: 'RESIDENT' | 'GUARD'; device: Device };

// ---------- Public errors (generic where an answer could reveal whether an account exists) ----------
const invalidCredentials = () => new HttpError(401, 'INVALID_CREDENTIALS', 'The details you entered are incorrect');
const tooMany = () => new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Wait a few minutes and try again.');
const methodDisabled = () => new HttpError(403, 'LOGIN_METHOD_DISABLED', 'This sign-in method is not available');
const deviceNotTrusted = () => new HttpError(401, 'DEVICE_NOT_TRUSTED', 'MPIN is not set up on this device. Sign in with your password.');
const mpinLocked = () => new HttpError(423, 'MPIN_LOCKED', 'MPIN is locked on this device. Sign in with your password to unlock it.');
const suspended = () => new HttpError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Contact your society office.');
const recentAuthRequired = () => new HttpError(403, 'REAUTHENTICATION_REQUIRED', 'For your security, confirm your password and try again.');
const invalidCode = () => new HttpError(400, 'INVALID_CODE', 'The code is invalid or has expired');
const policy = (field: string, message: string) => Object.assign(new HttpError(400, 'WEAK_CREDENTIAL', message), { field });

// ---------- Request schemas ----------
const password = z.string().min(1).max(PASSWORD_MAX_LENGTH * 4);
const mpin = z.string().regex(/^\d{6}$/);
const e164 = z.string().trim().regex(/^\+[1-9]\d{6,14}$/);
const username = z.string().trim().min(1).max(64);
const appType = z.enum(['RESIDENT', 'GUARD']).default('RESIDENT');
const deviceSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const code = z.string().trim().min(12).max(20);
export const credentialSchemas = {
  loginMobile: z.strictObject({ mobileNumber: e164, password, appType, device: deviceSchema }),
  loginUsername: z.strictObject({ username, password, appType, device: deviceSchema }),
  loginMpin: z.strictObject({ mobileNumber: e164, mpin, deviceId: deviceSchema.shape.deviceId, deviceSecret, appType, device: deviceSchema.optional() }),
  activate: z.strictObject({ mobileNumber: e164, code, username: username.optional(), password, confirmation: password, appType, device: deviceSchema }),
  forgot: z.strictObject({ identifier: z.string().trim().min(4).max(64) }),
  reset: z.strictObject({
    identifier: z.string().trim().min(4).max(64), challengeId: z.uuid().optional(), otp: mpin.optional(), code: code.optional(),
    password, confirmation: password, appType, device: deviceSchema,
  }).refine(value => Boolean(value.code) !== Boolean(value.challengeId && value.otp), { message: 'Provide either an SMS code or a one-time code', path: ['code'] }),
  setup: z.strictObject({ username: username.optional(), password, confirmation: password }),
  change: z.strictObject({ currentPassword: password, password, confirmation: password }),
  changeUsername: z.strictObject({ username, currentPassword: password }),
  mpinSetup: z.strictObject({ mpin, confirmation: mpin, deviceName: z.string().trim().min(1).max(80).optional(), currentPassword: password.optional() }),
  mpinChange: z.strictObject({ currentMpin: mpin, mpin, confirmation: mpin, deviceSecret }),
  mpinReset: z.strictObject({ currentPassword: password, mpin, confirmation: mpin, deviceName: z.string().trim().min(1).max(80).optional() }),
};

function e164Mobile(value: string) {
  const phone = parsePhoneNumberFromString(value);
  if (!phone?.isValid() || !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType() ?? '')) throw new HttpError(400, 'INVALID_MOBILE', 'Enter a valid mobile number');
  return phone.number;
}
const confirm = (a: string, b: string, field = 'confirmation') => {
  if (a !== b) throw Object.assign(new HttpError(400, 'CONFIRMATION_MISMATCH', 'The two entries do not match'), { field });
};
const maskMobile = (mobile: string) => mobile.slice(0, 3) + '*'.repeat(Math.max(0, mobile.length - 7)) + mobile.slice(-4);

export class CredentialService {
  constructor(private config: Config, private auth: AuthService, private challenges: Challenges, private logger: Logger) {}

  // ---------- Capabilities ----------
  methods() {
    return {
      mobilePassword: this.config.AUTH_MOBILE_PASSWORD_ENABLED === 'true',
      usernamePassword: this.config.AUTH_USERNAME_PASSWORD_ENABLED === 'true',
      mpin: this.config.AUTH_MPIN_ENABLED === 'true',
      smsOtp: this.config.AUTH_SMS_OTP_ENABLED === 'true',
      passwordMinLength: 15, mpinLength: 6,
    };
  }
  private pepper() {
    if (this.config.AUTH_MPIN_ENABLED !== 'true' || !this.config.MPIN_PEPPER_SECRET) throw methodDisabled();
    return this.config.MPIN_PEPPER_SECRET.trim();
  }
  private assertResidentApp(app: 'RESIDENT' | 'GUARD') {
    // appType is a routing hint, never authorization: guard sign-in belongs to the Guard API, which checks guard records.
    if (app !== APP) throw new HttpError(403, 'APP_NOT_AUTHORIZED', 'Use the MyEgate Guard app to sign in as security staff');
  }
  private audit(event: string, fields: Record<string, unknown>) {
    this.logger.info({ event: 'auth.credentials.' + event, ...fields });
  }

  // ---------- Login response ----------
  private async loginResult(userId: string, device: Device, method: SessionAuthMethod) {
    const user = await User.findById(userId);
    if (!user) throw unauthorized();
    const { tokens } = await this.auth.createSession(user, device, 'mobile', method);
    const { active, membershipStatus, nextAction, allowed } = await membershipContext({ claims: { sub: user.id }, user });
    const role = active?.role ?? null;
    return {
      ...tokens,
      user: {
        id: user.id as string, fullName: user.fullName ?? null, username: user.username ?? null, mobileNumber: user.mobileNumber,
        role, roles: role ? [role] : [], status: user.status.toUpperCase(), profileCompleted: Boolean(user.profileCompleted && user.fullName?.trim()),
      },
      society: active ? { id: active.society.id, name: active.society.name } : null,
      flat: active ? { id: active.flat.id, number: active.flat.formattedNumber, block: active.block.name, floor: active.flat.floorNumber } : null,
      membershipStatus, memberships: allowed.length, nextAction,
      credentials: this.credentialFlags(user),
    };
  }
  private credentialFlags(user: { passwordConfigured?: boolean | null; username?: string | null; enabledLoginMethods?: string[] | null }) {
    return { passwordConfigured: Boolean(user.passwordConfigured), username: user.username ?? null,
      enabledLoginMethods: (user.enabledLoginMethods ?? []) as LoginMethod[], setupRequired: !user.passwordConfigured };
  }

  // ---------- Throttling ----------
  private async throttle(kind: string, identity: string, ip: string) {
    await this.challenges.limit('login-ip', ip, 60, 900);
    try { await this.challenges.limit('login-' + kind, identity, this.config.LOGIN_MAX_ATTEMPTS, this.config.LOGIN_LOCK_DURATION_MINUTES * 60); }
    catch { throw tooMany(); }
  }
  private async recordFailure(userId: unknown) {
    if (!userId) return;
    const lockedUntil = new Date(Date.now() + this.config.LOGIN_LOCK_DURATION_MINUTES * 60_000);
    const user = await User.findOneAndUpdate({ _id: userId }, { $inc: { failedLoginAttempts: 1 } }, { returnDocument: 'after' }).select('failedLoginAttempts');
    if (user && (user.failedLoginAttempts ?? 0) >= this.config.LOGIN_MAX_ATTEMPTS) {
      await User.updateOne({ _id: userId }, { $set: { lockedUntil, failedLoginAttempts: 0 } });
    }
  }

  // ---------- Password login (mobile or username) ----------
  async loginWithPassword(kind: 'mobile' | 'username', input: PasswordLoginInput, ip: string) {
    const user = await this.authenticatePassword(kind, input, ip);
    return this.loginResult(user.id, input.device, 'PASSWORD');
  }

  /**
   * Verifies a password sign-in and returns the account without creating a session. Unknown identifiers, wrong
   * passwords and accounts without a password all fail the same way (same error, same Argon2 work, same rate limit).
   * `authorize` runs only after the password is proven, before any success side effects; it may refuse the sign-in
   * (for example, an inactive society) without revealing anything to someone who does not know the password.
   */
  async authenticatePassword(kind: 'mobile' | 'username', input: PasswordLoginInput, ip: string,
    authorize?: (user: { id: string }) => Promise<void>) {
    if (kind === 'mobile' ? !this.methods().mobilePassword : !this.methods().usernamePassword) throw methodDisabled();
    this.assertResidentApp(input.appType);
    const filter = kind === 'mobile' ? { mobileNumber: e164Mobile(input.mobileNumber!) } : { normalizedUsername: normalizeUsername(input.username!) };
    const identifier = Object.values(filter)[0]!;
    await this.challenges.limit('login-ip', ip, 60, 900);
    const user = await User.findOne(filter).select('+passwordHash');
    // A locked account answers before any password check, so a correct guess during the lock reveals nothing.
    if (user?.lockedUntil && user.lockedUntil > new Date()) { this.audit('login', { method: kind, outcome: 'locked', userId: user.id }); throw tooMany(); }
    const methodOk = user && (user.enabledLoginMethods ?? []).includes(kind === 'mobile' ? 'MOBILE_PASSWORD' : 'USERNAME_PASSWORD');
    const valid = await verifyPassword(input.password, user?.passwordConfigured ? user.passwordHash : undefined);
    if (!user || !valid || !methodOk) {
      await this.recordFailure(user?._id);
      this.audit('login', { method: kind, outcome: 'failed', userId: user?.id });
      // Failures per identifier are also counted in Redis, so unknown identifiers hit the same 429 as locked accounts.
      try { await this.challenges.limit('login-fail-' + kind, identifier, this.config.LOGIN_MAX_ATTEMPTS - 1, this.config.LOGIN_LOCK_DURATION_MINUTES * 60); }
      catch { throw tooMany(); }
      throw invalidCredentials();
    }
    if (user.status !== 'active') { this.audit('login', { method: kind, outcome: 'inactive', userId: user.id }); throw suspended(); }
    // The password was right: clear the failure counter even if authorization below refuses this sign-in.
    await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0 }, $unset: { lockedUntil: 1 } });
    if (authorize) {
      try { await authorize(user); }
      catch (error) { this.audit('login', { method: kind, outcome: 'refused', userId: user.id, code: error instanceof HttpError ? error.code : 'error' }); throw error; }
    }
    const updates: Record<string, unknown> = { lastLoginAt: new Date() };
    if (needsRehash(user.passwordHash)) updates.passwordHash = await hashPassword(input.password);
    await User.updateOne({ _id: user._id }, { $set: updates });
    // A password sign-in is the strong re-authentication that unlocks a locked MPIN on this device.
    await DeviceCredential.updateOne({ userId: user._id, app: APP, deviceId: input.device.deviceId, status: 'ACTIVE' },
      { $set: { failedAttempts: 0, reauthRequired: false }, $unset: { lockedUntil: 1 } });
    this.audit('login', { method: kind, outcome: 'issued', userId: user.id });
    return user;
  }

  // ---------- MPIN login (trusted device) ----------
  async loginWithMpin(input: z.infer<typeof credentialSchemas.loginMpin>, ip: string) {
    const pepper = this.pepper();
    this.assertResidentApp(input.appType);
    const mobileNumber = e164Mobile(input.mobileNumber);
    await this.challenges.limit('login-ip', ip, 60, 900);
    try { await this.challenges.limit('login-mpin-device', input.deviceId, 20, 900); } catch { throw tooMany(); }
    const user = await User.findOne({ mobileNumber }).select('_id status authVersion');
    const credential = user && await DeviceCredential.findOne({ userId: user._id, app: APP, deviceId: input.deviceId, status: 'ACTIVE' })
      .select('+secretDigest +mpinHash');
    // The device secret proves possession of the registered device before any MPIN guess is counted.
    if (!user || !credential || !deviceSecretMatches(input.deviceSecret, credential.secretDigest) || !credential.mpinEnabled) {
      this.audit('login', { method: 'mpin', outcome: 'untrusted-device', userId: user?.id });
      throw deviceNotTrusted();
    }
    if (credential.reauthRequired || (credential.lockedUntil && credential.lockedUntil > new Date())) throw mpinLocked();
    if (!await verifyMpin(input.mpin, credential.mpinHash, pepper)) {
      const updated = await DeviceCredential.findOneAndUpdate({ _id: credential._id }, { $inc: { failedAttempts: 1 } }, { returnDocument: 'after' });
      const attempts = updated?.failedAttempts ?? this.config.MPIN_MAX_ATTEMPTS;
      if (attempts >= this.config.MPIN_MAX_ATTEMPTS) {
        await DeviceCredential.updateOne({ _id: credential._id }, { $set: {
          reauthRequired: true, lockedUntil: new Date(Date.now() + this.config.MPIN_LOCK_DURATION_MINUTES * 60_000) } });
        this.audit('login', { method: 'mpin', outcome: 'locked', userId: user.id });
        throw mpinLocked();
      }
      this.audit('login', { method: 'mpin', outcome: 'failed', userId: user.id });
      throw Object.assign(new HttpError(401, 'INVALID_MPIN', `Incorrect MPIN. ${this.config.MPIN_MAX_ATTEMPTS - attempts} attempt(s) left.`),
        { remaining: this.config.MPIN_MAX_ATTEMPTS - attempts });
    }
    if (user.status !== 'active') throw suspended();
    await DeviceCredential.updateOne({ _id: credential._id }, { $set: { failedAttempts: 0, lastUsedAt: new Date() }, $unset: { lockedUntil: 1 } });
    await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
    this.audit('login', { method: 'mpin', outcome: 'issued', userId: user.id });
    const session = input.device ?? { deviceId: input.deviceId, platform: credential.platform, appVersion: '0.0.0' };
    if (session.deviceId !== input.deviceId) throw deviceNotTrusted();
    return this.loginResult(user.id, session, 'MPIN');
  }

  // ---------- Credential setting ----------
  private async setPassword(userId: string, value: string, extra: { username?: string } = {}) {
    const user = await User.findById(userId);
    if (!user) throw unauthorized();
    const name = extra.username ?? user.username ?? undefined;
    if (extra.username) {
      const problem = usernameProblem(extra.username);
      if (problem) throw policy('username', problem);
    }
    const problem = passwordProblem(value, { username: name, mobileNumber: user.mobileNumber, fullName: user.fullName });
    if (problem) throw policy('password', problem);
    const methods = new Set<LoginMethod>((user.enabledLoginMethods ?? []) as LoginMethod[]);
    methods.add('MOBILE_PASSWORD');
    if (name) methods.add('USERNAME_PASSWORD');
    const set: Record<string, unknown> = { passwordHash: await hashPassword(value), passwordConfigured: true, passwordChangedAt: new Date(),
      enabledLoginMethods: [...methods], failedLoginAttempts: 0, credentialSetupRequired: false };
    if (extra.username) Object.assign(set, { username: extra.username.trim(), normalizedUsername: normalizeUsername(extra.username) });
    try {
      await User.updateOne({ _id: userId }, { $set: set, $unset: { lockedUntil: 1 } });
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw policy('username', 'This username is taken');
      throw error;
    }
  }

  private requireRecent(identity: Identity, methods: SessionAuthMethod[] = ['OTP', 'PASSWORD', 'ACTIVATION', 'RECOVERY']) {
    const at = identity.session.authenticatedAt?.getTime() ?? 0;
    if (!identity.session.authMethod || !methods.includes(identity.session.authMethod as SessionAuthMethod) ||
        Date.now() - at > this.config.RECENT_AUTH_MINUTES * 60_000) throw recentAuthRequired();
  }
  private async confirmPassword(userId: string, value: string) {
    const user = await User.findById(userId).select('+passwordHash');
    if (!user?.passwordConfigured || !await verifyPassword(value, user.passwordHash)) {
      await this.recordFailure(user?._id);
      throw Object.assign(invalidCredentials(), { field: 'currentPassword' });
    }
  }
  private async markStrong(identity: Identity) {
    await Session.updateOne({ _id: identity.claims.sid }, { $set: { authMethod: 'PASSWORD', authenticatedAt: new Date() } });
  }

  /** First-time setup for an account signed in by OTP (SMS activation) or an admin activation code. */
  async setup(identity: Identity, input: z.infer<typeof credentialSchemas.setup>) {
    if (identity.user.passwordConfigured) throw new HttpError(409, 'CREDENTIALS_CONFIGURED', 'A password is already set. Use Change Password.');
    this.requireRecent(identity, ['OTP', 'ACTIVATION', 'RECOVERY']);
    confirm(input.password, input.confirmation);
    await this.setPassword(identity.claims.sub, input.password, { username: input.username });
    await this.markStrong(identity);
    this.audit('password.setup', { userId: identity.claims.sub });
    return this.status(identity.claims.sub, identity.session.device?.deviceId);
  }

  async change(identity: Identity, input: z.infer<typeof credentialSchemas.change>) {
    await this.confirmPassword(identity.claims.sub, input.currentPassword);
    confirm(input.password, input.confirmation);
    if (input.password === input.currentPassword) throw policy('password', 'Choose a password you have not used here');
    await this.setPassword(identity.claims.sub, input.password);
    // Every other session ends; this one continues.
    await Session.updateMany({ userId: identity.claims.sub, _id: { $ne: identity.claims.sid }, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    await this.markStrong(identity);
    this.audit('password.change', { userId: identity.claims.sub });
    return { completed: true as const };
  }

  async changeUsername(identity: Identity, input: z.infer<typeof credentialSchemas.changeUsername>) {
    await this.confirmPassword(identity.claims.sub, input.currentPassword);
    const problem = usernameProblem(input.username);
    if (problem) throw policy('username', problem);
    const methods = new Set([...(identity.user.enabledLoginMethods ?? []), 'USERNAME_PASSWORD']);
    try {
      await User.updateOne({ _id: identity.claims.sub }, { $set: { username: input.username.trim(), normalizedUsername: normalizeUsername(input.username), enabledLoginMethods: [...methods] } });
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw policy('username', 'This username is taken');
      throw error;
    }
    this.audit('username.change', { userId: identity.claims.sub });
    return this.status(identity.claims.sub, identity.session.device?.deviceId);
  }

  // ---------- Activation and recovery ----------
  /** Consumes a Society Admin one-time code for the account (attempt-limited, single use). */
  private async consumeCode(userId: unknown, value: string, purposes: ('ACTIVATION' | 'RESET')[]) {
    if (!userId || !isOneTimeCode(value)) throw invalidCode();
    const now = new Date();
    const record = await CredentialCode.findOneAndUpdate(
      { userId, purpose: { $in: purposes }, app: { $in: [APP, 'ANY'] }, usedAt: { $exists: false }, revokedAt: { $exists: false }, expiresAt: { $gt: now }, attempts: { $lt: 5 } },
      { $inc: { attempts: 1 } }, { sort: { createdAt: -1 }, returnDocument: 'after' }).select('+codeDigest');
    if (!record || record.codeDigest !== digestOneTimeCode(value)) throw invalidCode();
    const used = await CredentialCode.updateOne({ _id: record._id, usedAt: { $exists: false } }, { $set: { usedAt: now } });
    if (!used.modifiedCount) throw invalidCode();
    return record;
  }

  async activate(input: z.infer<typeof credentialSchemas.activate>, ip: string) {
    this.assertResidentApp(input.appType);
    const mobileNumber = e164Mobile(input.mobileNumber);
    await this.throttle('activate', mobileNumber, ip);
    const user = await User.findOne({ mobileNumber });
    if (user?.passwordConfigured) throw invalidCode(); // already activated: a RESET code via Forgot Password is needed
    await this.consumeCode(user?._id, input.code, ['ACTIVATION']);
    if (!user || user.status !== 'active') throw suspended();
    confirm(input.password, input.confirmation);
    await this.setPassword(user.id, input.password, { username: input.username });
    await User.updateOne({ _id: user._id }, { $set: { mobileVerifiedAt: user.mobileVerifiedAt ?? new Date() } });
    this.audit('activate', { userId: user.id, channel: 'admin-code' });
    return this.loginResult(user.id, input.device, 'ACTIVATION');
  }

  private async findByIdentifier(identifier: string) {
    if (identifier.startsWith('+')) {
      try { return await User.findOne({ mobileNumber: e164Mobile(identifier) }); } catch { return null; }
    }
    return User.findOne({ normalizedUsername: normalizeUsername(identifier) });
  }

  /**
   * Starts recovery. The response has the same shape whether or not the account exists, and an SMS throttle on a
   * registered number answers like an unknown number does, so neither reveals whether the number is registered.
   */
  async forgot(input: z.infer<typeof credentialSchemas.forgot>, ip: string) {
    await this.throttle('forgot', input.identifier.toLowerCase(), ip);
    if (!this.methods().smsOtp) return { channel: 'ADMIN_CODE' as const, message: 'Ask your society office for a one-time reset code.' };
    const user = await this.findByIdentifier(input.identifier);
    const decoy = () => ({ channel: 'SMS' as const, challengeId: randomUUID(), expiresIn: this.config.OTP_EXPIRY_SECONDS,
      resendAfter: this.config.OTP_RESEND_COOLDOWN_SECONDS, maskedMobileNumber: input.identifier.startsWith('+') ? maskMobile(input.identifier) : null });
    if (!user || user.status !== 'active') return decoy();
    try {
      const challenge = await this.challenges.send(user.mobileNumber);
      this.audit('recovery.start', { userId: user.id, channel: 'sms' });
      return { channel: 'SMS' as const, ...challenge };
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 429) throw error;
      this.audit('recovery.throttled', { userId: user.id, channel: 'sms' });
      return decoy();
    }
  }

  /** Policy checks that need only what the caller already supplied, so they can run before a code is consumed. */
  private precheckPassword(password: string, confirmation: string, mobileNumber?: string) {
    confirm(password, confirmation);
    const problem = passwordProblem(password, { mobileNumber });
    if (problem) throw policy('password', problem);
  }

  /** Full policy check against the account (username, name, mobile) without changing anything. */
  async checkNewPassword(userId: string, password: string, confirmation: string) {
    confirm(password, confirmation);
    const user = await User.findById(userId);
    if (!user) throw unauthorized();
    const problem = passwordProblem(password, { username: user.username, mobileNumber: user.mobileNumber, fullName: user.fullName });
    if (problem) throw policy('password', problem);
  }

  /**
   * Proves control of the registered mobile number for recovery: verifies the SMS challenge and checks that it was
   * sent to this account's number. Wrong code, unknown number and decoy challenges fail identically (INVALID_OTP).
   */
  async verifyRecoveryOtp(input: { mobileNumber: string; challengeId: string; otp: string; deviceId: string }, ip: string) {
    if (!this.methods().smsOtp) throw new HttpError(503, 'SMS_OTP_DISABLED', 'Use the one-time code from your society office');
    const mobileNumber = e164Mobile(input.mobileNumber);
    await this.throttle('reset', mobileNumber, ip);
    const mobile = await this.challenges.verify(input.challengeId, input.otp, input.deviceId);
    const user = await User.findOne({ mobileNumber });
    if (!user || mobile !== user.mobileNumber) throw new HttpError(400, 'INVALID_OTP', 'Verification code is invalid or expired');
    if (user.status !== 'active') throw suspended();
    this.audit('recovery.verified', { userId: user.id, channel: 'sms' });
    return user;
  }

  /** Sets the new password and ends every session and refresh token of the account. */
  async completeRecovery(userId: string, password: string, channel: 'sms' | 'admin-code') {
    await this.setPassword(userId, password);
    // Recovery ends every session and unlocks MPIN only by re-registration (devices stay trusted, MPIN lock clears).
    await User.updateOne({ _id: userId }, { $inc: { authVersion: 1 }, $unset: { lockedUntil: 1 } });
    await Session.updateMany({ userId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    await DeviceCredential.updateMany({ userId, app: APP, status: 'ACTIVE' }, { $set: { failedAttempts: 0, reauthRequired: false }, $unset: { lockedUntil: 1 } });
    this.audit('recovery.complete', { userId, channel });
  }

  async reset(input: z.infer<typeof credentialSchemas.reset>, ip: string) {
    this.assertResidentApp(input.appType);
    await this.throttle('reset', input.identifier.toLowerCase(), ip);
    const user = await this.findByIdentifier(input.identifier);
    // Reject a weak or mismatched password before spending the single-use code.
    this.precheckPassword(input.password, input.confirmation, input.identifier.startsWith('+') ? input.identifier : undefined);
    if (input.code) {
      await this.consumeCode(user?._id, input.code, ['RESET', 'ACTIVATION']);
    } else {
      if (!this.methods().smsOtp) throw new HttpError(503, 'SMS_OTP_DISABLED', 'Use the one-time code from your society office');
      const mobile = await this.challenges.verify(input.challengeId!, input.otp!, input.device.deviceId);
      if (!user || mobile !== user.mobileNumber) throw invalidCode();
    }
    if (!user || user.status !== 'active') throw suspended();
    await this.completeRecovery(user.id, input.password, input.code ? 'admin-code' : 'sms');
    return this.loginResult(user.id, input.device, 'RECOVERY');
  }

  // ---------- MPIN and trusted devices ----------
  private currentDevice(identity: Identity) {
    const device = identity.session.device;
    if (!device?.deviceId) throw deviceNotTrusted();
    return device;
  }

  private async registerDevice(identity: Identity, value: string, deviceName?: string) {
    const problem = mpinProblem(value, { mobileNumber: identity.user.mobileNumber });
    if (problem) throw policy('mpin', problem);
    const device = this.currentDevice(identity);
    const secret = generateDeviceSecret();
    const now = new Date();
    await DeviceCredential.findOneAndUpdate({ userId: identity.claims.sub, app: APP, deviceId: device.deviceId }, {
      $set: { deviceName: deviceName ?? (device.platform === 'ios' ? 'iPhone' : device.platform === 'android' ? 'Android phone' : 'Web browser'),
        platform: device.platform, secretDigest: digestDeviceSecret(secret), mpinHash: await hashMpin(value, this.pepper()), mpinEnabled: true,
        failedAttempts: 0, reauthRequired: false, status: 'ACTIVE', registeredAt: now },
      $unset: { lockedUntil: 1, revokedAt: 1 },
    }, { upsert: true, runValidators: true });
    const methods = new Set([...(identity.user.enabledLoginMethods ?? []), 'MPIN']);
    await User.updateOne({ _id: identity.claims.sub }, { $set: { enabledLoginMethods: [...methods] } });
    return { deviceId: device.deviceId, deviceSecret: secret };
  }

  /** Requires a recent password/OTP/activation sign-in, or the current password. Returns the device secret once. */
  async mpinSetup(identity: Identity, input: z.infer<typeof credentialSchemas.mpinSetup>) {
    this.pepper();
    if (input.currentPassword) await this.confirmPassword(identity.claims.sub, input.currentPassword);
    else this.requireRecent(identity);
    confirm(input.mpin, input.confirmation);
    const result = await this.registerDevice(identity, input.mpin, input.deviceName);
    this.audit('mpin.setup', { userId: identity.claims.sub });
    return result;
  }

  async mpinChange(identity: Identity, input: z.infer<typeof credentialSchemas.mpinChange>) {
    const pepper = this.pepper();
    const device = this.currentDevice(identity);
    const credential = await DeviceCredential.findOne({ userId: identity.claims.sub, app: APP, deviceId: device.deviceId, status: 'ACTIVE' }).select('+secretDigest +mpinHash');
    if (!credential?.mpinEnabled || !deviceSecretMatches(input.deviceSecret, credential.secretDigest)) throw deviceNotTrusted();
    if (credential.reauthRequired) throw mpinLocked();
    if (!await verifyMpin(input.currentMpin, credential.mpinHash, pepper)) {
      await DeviceCredential.updateOne({ _id: credential._id }, { $inc: { failedAttempts: 1 } });
      throw Object.assign(new HttpError(401, 'INVALID_MPIN', 'Current MPIN is incorrect'), { field: 'currentMpin' });
    }
    confirm(input.mpin, input.confirmation);
    const problem = mpinProblem(input.mpin, { mobileNumber: identity.user.mobileNumber });
    if (problem) throw policy('mpin', problem);
    await DeviceCredential.updateOne({ _id: credential._id }, { $set: { mpinHash: await hashMpin(input.mpin, pepper), failedAttempts: 0 } });
    this.audit('mpin.change', { userId: identity.claims.sub });
    return { completed: true as const };
  }

  /** Forgot MPIN: the account password is the strong re-authentication; a new device secret is issued. */
  async mpinReset(identity: Identity, input: z.infer<typeof credentialSchemas.mpinReset>) {
    this.pepper();
    await this.confirmPassword(identity.claims.sub, input.currentPassword);
    confirm(input.mpin, input.confirmation);
    const result = await this.registerDevice(identity, input.mpin, input.deviceName);
    await this.markStrong(identity);
    this.audit('mpin.reset', { userId: identity.claims.sub });
    return result;
  }

  async mpinDisable(identity: Identity) {
    const device = this.currentDevice(identity);
    await DeviceCredential.updateOne({ userId: identity.claims.sub, app: APP, deviceId: device.deviceId },
      { $set: { mpinEnabled: false }, $unset: { mpinHash: 1 } });
    const remaining = await DeviceCredential.exists({ userId: identity.claims.sub, status: 'ACTIVE', mpinEnabled: true });
    if (!remaining) await User.updateOne({ _id: identity.claims.sub }, { $pull: { enabledLoginMethods: 'MPIN' } });
    this.audit('mpin.disable', { userId: identity.claims.sub });
    return { completed: true as const };
  }

  async devices(identity: Identity) {
    const current = identity.session.device?.deviceId;
    const rows = await DeviceCredential.find({ userId: identity.claims.sub, app: APP, status: 'ACTIVE' }).sort({ lastUsedAt: -1, registeredAt: -1 }).limit(50).lean();
    return { items: rows.map(row => ({ id: String(row._id), deviceName: row.deviceName, platform: row.platform, mpinEnabled: row.mpinEnabled,
      locked: Boolean(row.reauthRequired || (row.lockedUntil && row.lockedUntil > new Date())), registeredAt: row.registeredAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null, current: row.deviceId === current })) };
  }

  /** Revokes a trusted device (lost or stolen phone): its MPIN stops working and its sessions end. */
  async revokeDevice(identity: Identity, id: string) {
    const row = await DeviceCredential.findOneAndUpdate({ _id: id, userId: identity.claims.sub, app: APP, status: 'ACTIVE' },
      { $set: { status: 'REVOKED', revokedAt: new Date(), mpinEnabled: false }, $unset: { mpinHash: 1 } });
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Device not found');
    await Session.updateMany({ userId: identity.claims.sub, 'device.deviceId': row.deviceId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    this.audit('device.revoke', { userId: identity.claims.sub, deviceCredentialId: id });
    return { revoked: true as const, current: row.deviceId === identity.session.device?.deviceId };
  }

  async status(userId: string, deviceId?: string) {
    const user = await User.findById(userId);
    if (!user) throw unauthorized();
    const device = deviceId ? await DeviceCredential.findOne({ userId, app: APP, deviceId, status: 'ACTIVE' }).lean() : null;
    return {
      ...this.credentialFlags(user), methods: this.methods(),
      device: { trusted: Boolean(device), mpinEnabled: Boolean(device?.mpinEnabled),
        mpinLocked: Boolean(device && (device.reauthRequired || (device.lockedUntil && device.lockedUntil > new Date()))) },
    };
  }
}
