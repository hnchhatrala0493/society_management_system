import { model, Schema } from 'mongoose';
import { z } from 'zod';
import { define } from './core/routes.js';

/*
 * Phones of the Resident App that receive push notifications. The collection is shared with the Guard API
 * (guard-app/backend/src/models/guard.ts), which sends the push when a visitor waits at the gate. A token belongs to the
 * session that registered it: the Guard API sends nothing to a session that was signed out, revoked or has expired.
 */
const oid = Schema.Types.ObjectId;
export const DeviceToken = model('DeviceToken', new Schema({
  userId: { type: oid, ref: 'User', required: true }, app: { type: String, enum: ['guard', 'resident'], required: true }, token: { type: String, required: true },
  platform: { type: String, enum: ['ios', 'android', 'web'], required: true }, deviceId: { type: String, required: true },
  societyId: { type: oid, ref: 'Society' }, sessionId: { type: oid, ref: 'Session' }, lastSeenAt: { type: Date, required: true }, revokedAt: Date,
}, { collection: 'devicetokens', timestamps: true, strict: 'throw' }).index({ token: 1 }, { unique: true }).index({ userId: 1, app: 1, revokedAt: 1 }));

const token = z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/, 'Invalid push token');
const tag = 'Notifications';
export const pushDeviceRoutes = () => [
  define({ method: 'post', path: '/notifications/device', tag, summary: 'Receive push notifications on this phone while signed in', body: z.strictObject({ token, platform: z.enum(['ios', 'android']) }), run: async ({ identity, body }) => {
    const { sub, sid } = identity.claims;
    await DeviceToken.findOneAndUpdate({ token: body.token }, { $set: { userId: sub, sessionId: sid, app: 'resident', platform: body.platform, deviceId: identity.session.device?.deviceId ?? sid, lastSeenAt: new Date() },
      $unset: { revokedAt: 1 } }, { upsert: true });
    return { registered: true };
  } }),
];
