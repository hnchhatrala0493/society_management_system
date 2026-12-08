import os from 'node:os';
import mongoose, { type ConnectOptions } from 'mongoose';
import type { Env } from './env';
import type { Logger } from './logger';
import { guardModels } from '../models/guard';
import { CredentialCode, DeviceCredential } from '../credentials/models';
import { BackgroundJob, User, GuardAssignment, GuardAttendance, GuardShift, Notification, Parcel, SecurityIncident, StaffAttendance, Visitor, VisitorPass } from '../models/shared';

mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

/**
 * Indexes the guard API needs on collections owned by other services. They are
 * additive and never change existing index options. The `guard_` prefix marks an index only this API needs.
 */
const sharedIndexes: [mongoose.Model<never>, Record<string, 1 | -1>, mongoose.mongo.CreateIndexesOptions][] = [
  [Visitor as never, { societyId: 1, gateId: 1, status: 1, createdAt: -1 }, { name: 'guard_gate_status' }],
  [Visitor as never, { status: 1, guardDecisionNotifiedAt: 1, decidedAt: 1 }, { name: 'guard_decision_watch', partialFilterExpression: { status: { $in: ['APPROVED', 'REJECTED'] } } }],
  [Visitor as never, { societyId: 1, updatedAt: -1 }, { name: 'guard_changes' }],
  [Parcel as never, { societyId: 1, status: 1, createdAt: -1 }, { name: 'guard_parcel_status' }],
  [StaffAttendance as never, { societyId: 1, staffId: 1 }, { name: 'guard_staff_open', unique: true, partialFilterExpression: { open: true } }],
  [StaffAttendance as never, { societyId: 1, inAt: -1 }, { name: 'guard_staff_in' }],
  // Same name and definition as in the Resident API, so whichever service starts first creates it.
  [StaffAttendance as never, { societyId: 1, personKey: 1 }, { name: 'daily_help_person_open', unique: true, partialFilterExpression: { open: true, personKey: { $exists: true } } }],
  [GuardAttendance as never, { guardId: 1 }, { name: 'guard_attendance_open', unique: true, partialFilterExpression: { open: true } }],
  [GuardAttendance as never, { societyId: 1, shiftId: 1 }, { name: 'guard_attendance_shift', unique: true }],
  [BackgroundJob as never, { idempotencyKey: 1 }, { name: 'guard_job_key', unique: true }],
  // Indexes without the guard_ prefix have the Resident API's own name and definition, so whichever service starts first creates them.
  [GuardAssignment as never, { guardId: 1, status: 1, effectiveFrom: 1 }, { name: 'guardId_1_status_1_effectiveFrom_1' }],
  [GuardAssignment as never, { societyId: 1, status: 1 }, { name: 'societyId_1_status_1' }],
  [GuardShift as never, { guardId: 1, status: 1, startsAt: 1, endsAt: 1 }, { name: 'guard_shift_window' }],
  [SecurityIncident as never, { societyId: 1, clientRequestId: 1 }, { name: 'guard_incident_request', unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } }],
  [Notification as never, { userId: 1, societyId: 1, createdAt: -1 }, { name: 'userId_1_societyId_1_createdAt_-1' }],
  [Visitor as never, { status: 1, expiryNotifiedAt: 1, approvalExpiresAt: 1 }, { name: 'guard_expiry_watch', partialFilterExpression: { status: 'PENDING' } }],
  [Visitor as never, { societyId: 1, status: 1, checkedInAt: 1 }, { name: 'guard_inside' }],
  [VisitorPass as never, { tokenDigest: 1 }, { name: 'tokenDigest_1', unique: true }],
  [BackgroundJob as never, { kind: 1, status: 1, nextRunAt: 1 }, { name: 'guard_job_due' }],
  [User as never, { normalizedUsername: 1 }, { name: 'normalizedUsername_1', unique: true, partialFilterExpression: { normalizedUsername: { $type: 'string' } } }],
];

export async function ensureIndexes(logger?: Logger) {
  await Promise.all(guardModels.map(model => model.createIndexes()));
  // Credential collections are shared with the Resident API; the schemas (and so the indexes) are identical copies.
  await Promise.all([DeviceCredential, CredentialCode].map(model => model.createIndexes()));
  for (const [model, keys, options] of sharedIndexes) {
    try {
      await model.collection.createIndex(keys, options);
    } catch (error) {
      // An equivalent index created by another service is acceptable.
      logger?.warn({ index: options.name, errorType: (error as Error).name }, 'Shared index not created');
    }
  }
}

/**
 * Driver 7 loads `os` with a dynamic import, which fails silently in CommonJS sandboxes such as Jest and
 * leaves the handshake without client metadata. Supplying the adapter explicitly avoids that path.
 */
export const mongoClientOptions = (options: ConnectOptions): ConnectOptions => ({ ...options, runtimeAdapters: { os } } as ConnectOptions);

export function createDatabase(env: Env, logger: Logger) {
  let connecting: Promise<void> | undefined;
  mongoose.connection.on('error', () => logger.error({ service: 'mongodb' }, 'MongoDB connection error'));
  mongoose.connection.on('disconnected', () => logger.warn({ service: 'mongodb' }, 'MongoDB disconnected'));

  async function connect() {
    if (mongoose.connection.readyState === 1) return;
    connecting ??= (async () => {
      await mongoose.connect(env.MONGODB_URI, mongoClientOptions({
        dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 5000, maxPoolSize: 20, autoIndex: false,
      }));
      await ensureIndexes(logger);
    })().finally(() => { connecting = undefined; });
    await connecting;
  }

  async function ready() {
    try {
      if (mongoose.connection.readyState !== 1) await connect();
      const result = await mongoose.connection.db?.admin().ping();
      return result?.ok === 1;
    } catch {
      return false;
    }
  }

  return { connect, ready, disconnect: () => mongoose.disconnect() };
}
export type Database = ReturnType<typeof createDatabase>;
