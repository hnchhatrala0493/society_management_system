import { parsePhoneNumber } from 'libphonenumber-js/max';
import type { z } from 'zod';
import type { Config } from '../config.js';
import { guardContext, guardUnavailable } from '../guard/service.js';
import { HttpError, unauthorized } from '../http.js';
import type { Challenges } from './challenges.js';
import { Session, User } from './models.js';
import { findActiveUser, liveSession, liveSessions, revokeSession, sessionId } from './repository.js';
import type { schemas } from './schemas.js';
import { digest, sign, verify, type Claims } from './tokens.js';
import { membershipContext, type Identity } from '../resident/service.js';

function accountView(user: { id: string; fullName?: string | null; mobileNumber: string; profileCompleted: boolean }) {
  return {
    profileCompleted: Boolean(user.profileCompleted && user.fullName?.trim()),
    membershipStatus: 'NONE' as const,
    nextAction: user.profileCompleted ? 'SELECT_SOCIETY' as const : 'COMPLETE_PROFILE' as const,
    user: { id: user.id, fullName: user.fullName ?? null, mobileNumber: user.mobileNumber, roles: [] },
  };
}

export type SessionAuthMethod = 'OTP' | 'PASSWORD' | 'MPIN' | 'ACTIVATION' | 'RECOVERY';

export class AuthService {
  constructor(private config: Config, private challenges: Challenges) {}

  private tokens(claims: Claims, expiresAt: Date) {
    const expiresIn = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
    if (expiresIn < 1) throw unauthorized();
    const accessExpiresIn = Math.min(this.config.JWT_ACCESS_EXPIRES_IN, expiresIn);
    return {
      accessToken: sign(this.config, 'access', claims, accessExpiresIn),
      refreshToken: sign(this.config, 'refresh', claims, expiresIn),
      accessExpiresIn, sessionId: claims.sid,
    };
  }

  async login(input: z.infer<typeof schemas.verify>, portal?: { authorize: (userId: string) => Promise<void> }) {
    const mobileNumber = await this.challenges.verify(input.challengeId, input.otp, input.device.deviceId);
    const now = new Date();
    const filter = { mobileNumber };
    if (!portal) {
      // A verified, previously unknown number becomes a restricted account: no roles, no society access,
      // and COMPLETE_PROFILE as its next step. Membership is granted only by society approval.
      let existing = await User.findOne(filter);
      let isNewUser = false;
      if (!existing) {
        isNewUser = await this.createRestrictedUser(mobileNumber, now);
        existing = await User.findOne(filter);
        if (!existing) throw unauthorized();
      }
      if (existing.status !== 'active') return { nextAction: 'ACCOUNT_SUSPENDED' as const };
      // SMS OTP is for activation and recovery only: accounts with a password sign in with it (or a trusted-device MPIN).
      if (existing.passwordConfigured && this.config.GUARD_AUTH_TEST_PREVIEW !== '1') {
        throw new HttpError(409, 'USE_CREDENTIALS', 'This account signs in with a password or MPIN. Use Forgot Password if you cannot sign in.');
      }
      const guard = this.config.GUARD_AUTH_TEST_PREVIEW === '1' ? await guardContext(existing.id) : undefined;
      const { membershipStatus, nextAction, active } = await membershipContext({ claims: { sub: existing.id }, user: existing });
      if (guard?.recognized && !guard.assignments.length && membershipStatus === 'NONE') throw guardUnavailable();
      const user = await User.findOneAndUpdate({ _id: existing._id, status: 'active', authVersion: existing.authVersion },
        { $set: { lastLoginAt: now, mobileVerifiedAt: now } }, { returnDocument: 'after' });
      if (!user) throw unauthorized();
      const { tokens } = await this.createSession(user, input.device, 'mobile', 'OTP');
      const view = accountView(user);
      return { ...tokens, isNewUser, ...view, membershipStatus, nextAction,
        user: { ...view.user, roles: guard?.assignments.length ? ['SECURITY_GUARD', ...(active ? [active.role] : [])] : active ? [active.role] : [] } };
    }
    const isNewUser = await this.createRestrictedUser(mobileNumber, now);
    const user = await User.findOneAndUpdate({ ...filter, status: 'active' }, { $set: { lastLoginAt: now, mobileVerifiedAt: now } },
      { returnDocument: 'after' });
    if (!user) return { nextAction: 'ACCOUNT_SUSPENDED' as const };
    await portal.authorize(user.id);
    const { tokens } = await this.createSession(user, input.device, 'web-admin', 'OTP');
    return { ...tokens, isNewUser, ...accountView(user) };
  }

  /** Inserts the account if absent. Concurrent verifications race on the unique mobile index; exactly one inserts. */
  private async createRestrictedUser(mobileNumber: string, now: Date) {
    try {
      const result = await User.updateOne({ mobileNumber }, {
        $setOnInsert: { mobileNumber, countryCode: '+' + parsePhoneNumber(mobileNumber).countryCallingCode, mobileVerifiedAt: now, createdAt: now, updatedAt: now },
      }, { upsert: true, runValidators: true, timestamps: false });
      return result.upsertedCount === 1;
    } catch (error) {
      if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 11000) throw error;
      return false;
    }
  }

  async createSession(user: { id: string; authVersion: number }, device: z.infer<typeof schemas.verify>['device'],
    channel: 'mobile' | 'web-admin', authMethod: SessionAuthMethod = 'OTP') {
    const sid = sessionId();
    const claims = { sub: user.id as string, sid: sid.toString(), v: user.authVersion };
    const expiresAt = new Date(Date.now() + this.config.JWT_REFRESH_EXPIRES_IN * 1000);
    const tokens = this.tokens(claims, expiresAt);
    await Session.create({
      _id: sid, userId: claims.sub, authVersion: claims.v, expiresAt, device, channel, authMethod, authenticatedAt: new Date(),
      refreshHash: digest(this.config, 'refresh', tokens.refreshToken),
    });
    return { tokens, claims };
  }

  async refresh({ refreshToken }: z.infer<typeof schemas.refresh>, channel: 'mobile' | 'web-admin' = 'mobile') {
    const claims = verify(this.config, 'refresh', refreshToken);
    if (!await findActiveUser(claims)) throw unauthorized();
    const session = await Session.findOne(liveSession(claims));
    if (!session || (session.channel ?? 'mobile') !== channel) throw unauthorized();
    const tokens = this.tokens(claims, session.expiresAt);
    const changed = await Session.updateOne({
      ...liveSession(claims), refreshHash: digest(this.config, 'refresh', refreshToken),
    }, { $set: { refreshHash: digest(this.config, 'refresh', tokens.refreshToken) } });
    if (!changed.modifiedCount) {
      await revokeSession(claims);
      throw unauthorized();
    }
    return tokens;
  }

  async authenticate(header: string | undefined, channel: 'mobile' | 'web-admin' = 'mobile') {
    const token = /^Bearer ([\w.-]{20,2048})$/i.exec(header ?? '')?.[1];
    if (!token) throw unauthorized();
    const claims = verify(this.config, 'access', token);
    const [user, session] = await Promise.all([findActiveUser(claims), Session.findOne(liveSession(claims)).select('activeMembershipId channel adminActiveSocietyId activeGuardShiftId authMethod authenticatedAt device').lean()]);
    if (!user || !session || (session.channel ?? 'mobile') !== channel) throw unauthorized();
    return { claims, user, activeGuardShiftId: session.activeGuardShiftId?.toString(), adminActiveSocietyId: session.adminActiveSocietyId?.toString(), activeMembershipId: session.activeMembershipId?.toString(),
      session: { authMethod: session.authMethod, authenticatedAt: session.authenticatedAt, device: session.device } };
  }

  async me(identity: Identity) {
    const view = accountView(identity.user);
    const { membershipStatus, nextAction, active } = await membershipContext(identity);
    const guard = this.config.GUARD_AUTH_TEST_PREVIEW === '1' ? await guardContext(identity.claims.sub, identity.activeGuardShiftId) : undefined;
    const roles = [...(active ? [active.role] : []), ...(guard?.assignments.length ? ['SECURITY_GUARD'] : [])];
    return { ...view, membershipStatus, nextAction, user: { ...view.user, roles } };
  }

  async sessions(claims: Claims, before?: string, channel?: 'web-admin') {
    const query = { ...liveSessions(claims), ...(channel ? { channel } : {}), ...(before ? { _id: { $lt: before } } : {}) };
    const result = await Session.find(query).sort({ _id: -1 }).limit(51);
    const items = result.slice(0, 50).map(session => ({
      id: session.id as string, device: {
        deviceId: session.device.deviceId, platform: session.device.platform, appVersion: session.device.appVersion,
      }, createdAt: session.createdAt.toISOString(), expiresAt: session.expiresAt.toISOString(), current: session.id === claims.sid,
    }));
    return { items, nextCursor: result.length > 50 ? items.at(-1)?.id ?? null : null };
  }

  logout(claims: Claims) {
    return revokeSession(claims);
  }

  async logoutAll(claims: Claims) {
    await User.updateOne({ _id: claims.sub, authVersion: claims.v }, { $inc: { authVersion: 1 } });
  }
}
