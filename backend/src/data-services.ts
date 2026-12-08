import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Device, Session, User } from './auth/models.js';
import type { Config } from './config.js';
import { describeMongoTarget, describeRedisTarget, diagnoseMongoError, diagnoseRedisError } from './dependency-diagnostics.js';
import { assertMobileSchemaReady } from './mobile-migration.js';
import { platformModels } from './platform/models.js';
import { residentModels } from './resident/models.js';
import { FamilyMember } from './family/models.js';
import { ResidentMedia } from './media.js';
import { DeviceToken } from './push-devices.js';
import { societySettingModels } from './society-settings/models.js';
import { dailyHelpModels } from './daily-help/models.js';
import { vehicleModels } from './vehicles/models.js';
import { amenityModels } from './amenities/models.js';
import { billingModels } from './billing/models.js';
import { eventModels } from './events/models.js';
import { prepareSocietyServices } from './society-services/models.js';

export function createDataServices(config: Config, logger: Logger) {
  mongoose.set('bufferCommands', false);
  // rediss:// URLs enable TLS and URL credentials are used for AUTH (handled by ioredis).
  // Reconnection is on demand: connect() is called again at startup retries, on /ready and before data requests.
  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true, connectTimeout: config.REDIS_CONNECT_TIMEOUT_MS, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null,
  });
  const targets = { mongodb: describeMongoTarget(config.MONGODB_URI), redis: describeRedisTarget(config.REDIS_URL) };
  const report = (service: 'mongodb' | 'redis', phase: string, details: Record<string, unknown> = {}) =>
    logger.error({ service, phase, target: targets[service], ...details }, 'Data dependency unavailable');
  mongoose.connection.on('error', () => report('mongodb', 'connection'));
  let mongo: Promise<unknown> | undefined;
  let redisConnection: Promise<unknown> | undefined;
  let lastRedisError: unknown;
  redis.on('error', error => {
    lastRedisError = error;
    // Errors during connect() are reported there, once per attempt, with a diagnosis.
    if (!redisConnection) report('redis', 'connection', diagnoseRedisError(error));
  });

  async function connectRedis(attempts: number) {
    for (let attempt = 1; ; attempt++) {
      lastRedisError = undefined;
      try {
        await redis.connect();
        if (attempt > 1) logger.info({ service: 'redis', attempt }, 'Data dependency connected after retry');
        return;
      } catch (error) {
        // disconnect() on an ended client sets ioredis' manuallyClosing flag, which then hides later connect errors.
        if (redis.status !== 'end') redis.disconnect();
        const diagnosis = diagnoseRedisError(lastRedisError ?? error);
        const final = attempt >= attempts;
        report('redis', 'connect', { attempt, attempts, ...diagnosis });
        if (final) throw new Error('Redis connection is unavailable', { cause: error });
        await new Promise(resolve => setTimeout(resolve, Math.min(500 * 2 ** (attempt - 1), 5000)));
      }
    }
  }

  /** attempts > 1 retries the Redis connection with backoff (used at startup); request-time calls try once. */
  async function connect(attempts = 1) {
    // After the initial connection, the MongoDB driver handles reconnection.
    mongo ??= (async () => {
      if (mongoose.connection.readyState !== 1) {
        try {
          await mongoose.connect(config.MONGODB_URI, {
            serverSelectionTimeoutMS: config.MONGODB_SERVER_SELECTION_TIMEOUT_MS, autoIndex: false, minPoolSize: 0, maxPoolSize: 10,
          });
        } catch (error) {
          report('mongodb', 'connect', diagnoseMongoError(error));
          throw error;
        }
      }
      try {
        await assertMobileSchemaReady();
        await Promise.all([User, Session, Device, ...residentModels, ...platformModels, ...vehicleModels, ...dailyHelpModels, ...billingModels, ...eventModels, ...amenityModels, ...societySettingModels, FamilyMember, ResidentMedia, DeviceToken].map(model => model.createIndexes()));
        await prepareSocietyServices();
      } catch (error) {
        const migrationRequired = error instanceof Error && error.message === 'User data requires the mobile authentication migration';
        report('mongodb', migrationRequired ? 'mobile_schema_migration_required' : 'schema_initialization');
        throw error;
      }
    })().catch(error => {
      mongo = undefined;
      throw error;
    });
    if (redis.status !== 'ready') {
      redisConnection ??= connectRedis(attempts).finally(() => { redisConnection = undefined; });
    }
    await Promise.all([mongo, redisConnection]);
    if (mongoose.connection.readyState !== 1) {
      report('mongodb', 'connection_state');
      throw new Error('MongoDB connection is unavailable');
    }
    if (redis.status !== 'ready') {
      report('redis', 'connection_state');
      throw new Error('Redis connection is unavailable');
    }
  }

  async function ready() {
    try {
      await connect();
      const db = mongoose.connection.db;
      const [mongoPing, redisPing] = await Promise.allSettled([
        db?.command({ ping: 1 }, { timeoutMS: 2000 }), redis.ping(),
      ]);
      const mongoReady = mongoPing.status === 'fulfilled' && mongoPing.value?.ok === 1;
      const redisReady = redisPing.status === 'fulfilled' && redisPing.value === 'PONG';
      if (!mongoReady) report('mongodb', 'ping');
      if (!redisReady) report('redis', 'ping');
      return mongoReady && redisReady;
    } catch {
      return false;
    }
  }

  async function disconnect() {
    await Promise.allSettled([mongo, redisConnection]);
    redis.disconnect();
    await mongoose.disconnect();
  }

  return { redis, connect, ready, disconnect };
}
