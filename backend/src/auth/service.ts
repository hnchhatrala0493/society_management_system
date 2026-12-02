import { parsePhoneNumber } from 'libphonenumber-js/max';
import type { z } from 'zod';
import type { Config } from '../config.js';
import { unauthorized } from '../http.js';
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
    let isNewUser = false;
    try {
      const result = await User.updateOne(filter, {
        $setOnInsert: { mobileNumber, countryCode: '+' + parsePhoneNumber(mobileNumber).countryCallingCode, mobileVerifiedAt: now, createdAt: now, updatedAt: now },
      }, { upsert: true, runValidators: true, timestamps: false });
      isNewUser = result.upsertedCount === 1;
    } catch (error) {
      if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== 11000) throw error;
    }
    const user = await User.findOneAndUpdate({ ...filter, status: 'active' }, { $set: { lastLoginAt: now, mobileVerifiedAt: now } },
      { returnDocument: 'after' });
    if (!user) return { nextAction: 'ACCOUNT_SUSPENDED' as const };
    if (portal) await portal.authorize(user.id);
    const { tokens, claims } = await this.createSession(user, input.device, portal ? 'web-admin' : 'mobile');
    return { ...tokens, isNewUser, ...(isNewUser || portal ? accountView(user) : await this.me({ claims, user, activeMembershipId: undefined, adminActiveSocietyId: undefined })) };
  }

  async createSession(user: { id: string; authVersion: number }, device: z.infer<typeof schemas.verify>['device'],
    channel: 'mobile' | 'web-admin') {
    const sid = sessionId();
    const claims = { sub: user.id as string, sid: sid.toString(), v: user.authVersion };
    const expiresAt = new Date(Date.now() + this.config.JWT_REFRESH_EXPIRES_IN * 1000);
    const tokens = this.tokens(claims, expiresAt);
    await Session.create({
      _id: sid, userId: claims.sub, authVersion: claims.v, expiresAt, device, channel,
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
    const [user, session] = await Promise.all([findActiveUser(claims), Session.findOne(liveSession(claims)).select('activeMembershipId channel adminActiveSocietyId').lean()]);
    if (!user || !session || (session.channel ?? 'mobile') !== channel) throw unauthorized();
    return { claims, user, adminActiveSocietyId: session.adminActiveSocietyId?.toString(), activeMembershipId: session.activeMembershipId?.toString() };
  }

  async me(identity: Identity) {
    const view = accountView(identity.user);
    const { membershipStatus, nextAction, active } = await membershipContext(identity);
    return { ...view, membershipStatus, nextAction, user: { ...view.user, roles: active ? [active.role] : [] } };
  }

  async sessions(claims: Claims, before?: string) {
    const query = { ...liveSessions(claims), ...(before ? { _id: { $lt: before } } : {}) };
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
