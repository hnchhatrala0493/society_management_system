import mongoose from 'mongoose';
import type { Env } from './env';
import type { Logger } from './logger';
import { guardModels } from '../models/guard';
import { Visitor, Parcel, StaffAttendance, SecurityIncident, Notification } from '../models/shared';

mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

/**
 * Indexes the guard API needs on collections owned by other services. They are
 * additive, carry a `guard_` prefix and never change existing index options.
 */
const sharedIndexes: [mongoose.Model<never>, Record<string, 1 | -1>, mongoose.mongo.CreateIndexesOptions][] = [
  [Visitor as never, { societyId: 1, gateId: 1, status: 1, createdAt: -1 }, { name: 'guard_gate_status' }],
  [Visitor as never, { status: 1, guardDecisionNotifiedAt: 1, decidedAt: 1 }, { name: 'guard_decision_watch', partialFilterExpression: { status: { $in: ['APPROVED', 'REJECTED'] } } }],
  [Visitor as never, { societyId: 1, updatedAt: -1 }, { name: 'guard_changes' }],
  [Parcel as never, { societyId: 1, status: 1, createdAt: -1 }, { name: 'guard_parcel_status' }],
  [StaffAttendance as never, { societyId: 1, staffId: 1 }, { name: 'guard_staff_open', unique: true, partialFilterExpression: { outAt: null } }],
  [SecurityIncident as never, { societyId: 1, clientRequestId: 1 }, { name: 'guard_incident_request', unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } }],
  [Notification as never, { userId: 1, societyId: 1, createdAt: -1 }, { name: 'guard_inbox' }],
];

export async function ensureIndexes(logger?: Logger) {
  await Promise.all(guardModels.map(model => model.createIndexes()));
  for (const [model, keys, options] of sharedIndexes) {
    try {
      await model.collection.createIndex(keys, options);
    } catch (error) {
      // An equivalent index created by another service is acceptable.
      logger?.warn({ index: options.name, errorType: (error as Error).name }, 'Shared index not created');
    }
  }
}

export function createDatabase(env: Env, logger: Logger) {
  let connecting: Promise<void> | undefined;
  mongoose.connection.on('error', () => logger.error({ service: 'mongodb' }, 'MongoDB connection error'));
  mongoose.connection.on('disconnected', () => logger.warn({ service: 'mongodb' }, 'MongoDB disconnected'));

  async function connect() {
    if (mongoose.connection.readyState === 1) return;
    connecting ??= (async () => {
      await mongoose.connect(env.MONGODB_URI, {
        dbName: env.MONGODB_DB_NAME, serverSelectionTimeoutMS: 5000, maxPoolSize: 20, autoIndex: false,
      });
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
