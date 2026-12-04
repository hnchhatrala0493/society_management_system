import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Device, Session, User } from './auth/models.js';
import type { Config } from './config.js';
import { assertMobileSchemaReady } from './mobile-migration.js';
import { platformModels } from './platform/models.js';
import { residentModels } from './resident/models.js';

export function createDataServices(config: Config, logger: Logger) {
  mongoose.set('bufferCommands', false);
  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true, connectTimeout: 5000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null,
  });
  const report = (service: 'mongodb' | 'redis', phase: string) =>
    logger.error({ service, phase }, 'Data dependency unavailable');
  mongoose.connection.on('error', () => report('mongodb', 'connection'));
  redis.on('error', () => report('redis', 'connection'));

  let mongo: Promise<unknown> | undefined;
  let redisConnection: Promise<unknown> | undefined;

  async function connect() {
    // After the initial connection, the MongoDB driver handles reconnection.
    mongo ??= (async () => {
      if (mongoose.connection.readyState !== 1) {
        try {
          await mongoose.connect(config.MONGODB_URI, {
            serverSelectionTimeoutMS: 5000, autoIndex: false, minPoolSize: 0, maxPoolSize: 10,
          });
        } catch (error) {
          report('mongodb', 'connect');
          throw error;
        }
      }
      try {
        await assertMobileSchemaReady();
        await Promise.all([User, Session, Device, ...residentModels, ...platformModels].map(model => model.createIndexes()));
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
      redisConnection ??= redis.connect().catch(error => {
        report('redis', 'connect');
        redis.disconnect();
        throw error;
      }).finally(() => { redisConnection = undefined; });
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
