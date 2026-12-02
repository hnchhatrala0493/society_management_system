import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Device, Session, User } from './auth/models.js';
import type { Config } from './config.js';
import { assertMobileSchemaReady } from './mobile-migration.js';
import { residentModels } from './resident/models.js';

export function createDataServices(config: Config, logger: Logger) {
  mongoose.set('bufferCommands', false);
  mongoose.connection.on('error', () => logger.error('MongoDB connection error'));
  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true, connectTimeout: 5000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null,
  });
  redis.on('error', () => logger.error('Redis connection error'));

  let mongo: Promise<unknown> | undefined;
  let redisConnection: Promise<unknown> | undefined;

  async function connect() {
    // After the initial connection, the MongoDB driver handles reconnection.
    mongo ??= (async () => {
      await mongoose.connect(config.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000, autoIndex: false, minPoolSize: 0, maxPoolSize: 10,
      });
      await assertMobileSchemaReady();
      await Promise.all([User, Session, Device, ...residentModels].map(model => model.createIndexes()));
    })().catch(error => {
      mongo = undefined;
      throw error;
    });
    if (redis.status !== 'ready') {
      redisConnection ??= redis.connect().catch(error => {
        redis.disconnect();
        throw error;
      }).finally(() => { redisConnection = undefined; });
    }
    await Promise.all([mongo, redisConnection]);
    if (mongoose.connection.readyState !== 1 || redis.status !== 'ready') {
      throw new Error('Data services are unavailable');
    }
  }

  async function ready() {
    try {
      await connect();
      const db = mongoose.connection.db;
      if (!db) return false;
      await Promise.all([db.command({ ping: 1 }, { timeoutMS: 2000 }), redis.ping()]);
      return true;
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
