import { Types } from 'mongoose';
import { Session, User } from './models.js';
import type { Claims } from './tokens.js';

export const findActiveUser = (claims: Claims) => User.findOne({
  _id: claims.sub, authVersion: claims.v, status: 'active',
}).exec();
export const liveSessions = (claims: Claims) => ({
  userId: claims.sub,
  authVersion: claims.v,
  device: { $exists: true },
  revokedAt: { $exists: false },
  expiresAt: { $gt: new Date() },
});
export const liveSession = (claims: Claims) => ({ ...liveSessions(claims), _id: claims.sid });

export async function revokeSession(claims: Claims) {
  await Session.updateOne(liveSession(claims), { $set: { revokedAt: new Date() } });
}

export const sessionId = () => new Types.ObjectId();
