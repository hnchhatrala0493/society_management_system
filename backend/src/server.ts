import mongoose from 'mongoose';
import Redis from 'ioredis';
import pino from 'pino';
import { createApp } from './app';
import { codeDelivery } from './auth/delivery';
import { Device, Session, User } from './auth/models';
import { loadConfig } from './config';
import { residentModels } from './resident/models';
import { assertMobileSchemaReady } from './mobile-migration';

const logger = pino();

async function main() {
  const config = loadConfig(process.env);
  mongoose.set('bufferCommands', false);
  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true, connectTimeout: 5000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false,
  });
  redis.on('error', () => logger.error('Redis connection error'));
  mongoose.connection.on('error', () => logger.error('MongoDB connection error'));
  const disconnect = async () => {
    redis.disconnect();
    await mongoose.disconnect();
  };
  try {
    await Promise.all([
      mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 5000, autoIndex: false }),
      redis.connect(),
    ]);
    await assertMobileSchemaReady();
    await Promise.all([User.createIndexes(), Session.createIndexes(), Device.createIndexes(), ...residentModels.map(model => model.createIndexes())]);
    const app = createApp(config, redis, codeDelivery(config), async () => {
      if (mongoose.connection.readyState !== 1 || redis.status !== 'ready') return false;
      try {
        await Promise.all([mongoose.connection.db?.command({ ping: 1 }, { timeoutMS: 2000 }), redis.ping()]);
        return true;
      } catch {
        return false;
      }
    }, logger);
    const server = app.listen(config.PORT, config.HOST, () => logger.info({ port: config.PORT }, 'MyEgate API listening'));
    const shutdown = () => {
      const deadline = setTimeout(() => process.exit(1), 15000).unref();
      server.close(() => void disconnect().then(() => clearTimeout(deadline)).catch(() => process.exit(1)));
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    server.once('error', () => {
      logger.fatal('HTTP server failed');
      process.exitCode = 1;
      void disconnect().catch(() => process.exit(1));
    });
  } catch (error) {
    await disconnect();
    throw error;
  }
}

void main().catch(error => {
  const message = error instanceof Error && (error.message.startsWith('Invalid environment settings:') || error.message === 'User data requires the mobile authentication migration') ? error.message : 'Backend startup failed';
  logger.fatal(message);
  process.exitCode = 1;
});
