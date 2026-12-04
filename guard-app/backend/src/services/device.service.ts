import { DeviceToken, GuardDevice } from '../models/guard';
import { Session } from '../models/shared';
import { AppError, errors } from '../utils/http';
import { audit } from './audit.service';
import type { Device } from './auth.service';

export const deviceRevoked = () => new AppError(403, 'DEVICE_REVOKED', 'This device is no longer authorized. Local data has been cleared; contact your Society Admin.');

type Row = { _id: unknown; deviceId: string; platform: string; appVersion: string; model?: string | null; status: string; societyId?: unknown; gateId?: unknown;
  firstSeenAt: Date; lastSeenAt: Date; lastHeartbeatAt?: Date | null; revokedAt?: Date | null };
export const deviceView = (row: Row) => ({
  id: String(row._id), deviceId: row.deviceId, platform: row.platform, appVersion: row.appVersion, model: row.model ?? null,
  status: row.status, authorized: row.status === 'ACTIVE', societyId: row.societyId ? String(row.societyId) : null, gateId: row.gateId ? String(row.gateId) : null,
  firstSeenAt: row.firstSeenAt, lastSeenAt: row.lastSeenAt, lastHeartbeatAt: row.lastHeartbeatAt ?? null, revokedAt: row.revokedAt ?? null,
});

/**
 * Trust on first use, bound to an authenticated guard: a device is registered
 * when a verified guard signs in on it. Society Admins revoke devices; a
 * revoked device can never sign in again for that guard.
 */
export class DeviceService {
  /** Called after OTP verification and before a session is issued. */
  async bindOnLogin(userId: string, device: Device) {
    const now = new Date();
    const existing = await GuardDevice.findOne({ userId, deviceId: device.deviceId }).lean();
    if (existing?.status === 'REVOKED') throw deviceRevoked();
    await GuardDevice.updateOne({ userId, deviceId: device.deviceId, status: { $ne: 'REVOKED' } }, {
      $set: { platform: device.platform, appVersion: device.appVersion, lastSeenAt: now },
      $setOnInsert: { userId, deviceId: device.deviceId, status: 'ACTIVE', firstSeenAt: now },
    }, { upsert: true }).catch(error => {
      // A concurrent revocation wins over the upsert.
      if ((error as { code?: number }).code === 11000) throw deviceRevoked();
      throw error;
    });
  }

  /** Enforced on every authenticated request (see auth.service authenticate). */
  async assertAuthorized(userId: string, deviceId: string) {
    if (await GuardDevice.exists({ userId, deviceId, status: 'REVOKED' })) throw deviceRevoked();
  }

  async register(userId: string, input: Device & { model?: string }, scope?: { societyId?: string; gateId?: string }) {
    const now = new Date();
    await this.assertAuthorized(userId, input.deviceId);
    const row = await GuardDevice.findOneAndUpdate({ userId, deviceId: input.deviceId, status: 'ACTIVE' }, {
      $set: { platform: input.platform, appVersion: input.appVersion, lastSeenAt: now, ...(input.model ? { model: input.model } : {}),
        ...(scope?.societyId ? { societyId: scope.societyId } : {}), ...(scope?.gateId ? { gateId: scope.gateId } : {}) },
      $setOnInsert: { userId, deviceId: input.deviceId, status: 'ACTIVE', firstSeenAt: now },
    }, { upsert: true, returnDocument: 'after' }).lean();
    return deviceView(row as Row);
  }

  async current(userId: string, deviceId: string) {
    const row = await GuardDevice.findOne({ userId, deviceId }).lean();
    if (!row) throw errors.notFound('Device');
    return deviceView(row as Row);
  }

  async heartbeat(userId: string, deviceId: string, input: { appVersion?: string; pendingSyncCount?: number }, scope?: { societyId?: string; gateId?: string }) {
    const now = new Date();
    const row = await GuardDevice.findOneAndUpdate({ userId, deviceId, status: 'ACTIVE' }, {
      $set: { lastHeartbeatAt: now, lastSeenAt: now, ...(input.appVersion ? { appVersion: input.appVersion } : {}),
        ...(scope?.societyId ? { societyId: scope.societyId } : {}), ...(scope?.gateId ? { gateId: scope.gateId } : {}) },
    }, { returnDocument: 'after' }).lean();
    if (!row) {
      await this.assertAuthorized(userId, deviceId);
      throw errors.notFound('Device');
    }
    return { ...deviceView(row as Row), serverTime: now.toISOString() };
  }

  /** Society Admin revocation: blocks the device, ends its sessions and stops push to it. */
  async revoke(input: { societyId: string; deviceRecordId: string; actorUserId: string; reason?: string }) {
    const now = new Date();
    const row = await GuardDevice.findOneAndUpdate({ _id: input.deviceRecordId, societyId: input.societyId, status: 'ACTIVE' },
      { $set: { status: 'REVOKED', revokedAt: now, revokedBy: input.actorUserId, revokeReason: input.reason } }, { returnDocument: 'after' }).lean();
    if (!row) throw errors.notFound('Device');
    await Session.updateMany({ userId: row.userId, channel: 'guard', 'device.deviceId': row.deviceId, revokedAt: { $exists: false } }, { $set: { revokedAt: now } });
    await DeviceToken.updateMany({ userId: row.userId, app: 'guard', deviceId: row.deviceId, revokedAt: { $exists: false } }, { $set: { revokedAt: now } });
    await audit({ actorId: input.actorUserId, societyId: input.societyId, action: 'guard.device.revoked', resourceType: 'guard_device', resourceId: String(row._id) });
    return deviceView(row as Row);
  }

  async listForSociety(societyId: string) {
    const rows = await GuardDevice.find({ societyId }).sort({ lastSeenAt: -1 }).limit(500).lean();
    return rows.map(row => ({ ...deviceView(row as Row), userId: String(row.userId) }));
  }
}
