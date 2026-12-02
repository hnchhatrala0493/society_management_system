import mongoose from 'mongoose';
import Redis from 'ioredis';
import type { Logger } from 'pino';
import { codeDelivery } from '../../../backend/src/auth/delivery';
import { Device, Session, User } from '../../../backend/src/auth/models';
import { assertMobileSchemaReady } from '../../../backend/src/mobile-migration';
import { residentModels } from '../../../backend/src/resident/models';
import { AdminGrant } from './access';
import { createApp } from './app';
import { loadPortalConfig } from './config';
import { dashboardModels } from './dashboard.models';
import { DemoRequest } from './demo-requests';
import { connectDatabase } from './database';
import { createInvitationProvider } from './setup/invitation';
import { setupModels } from './setup/models';
import { BrandingAsset, PlatformSetting } from './settings-service';
import { SocietyRoleBaseline, SocietyRoleRevision } from './society-role-policy';
import { seedRoleRegistry } from './role-registry';

export async function initializePortal(env: NodeJS.ProcessEnv, logger: Logger) {
  const config = loadPortalConfig(env);
  mongoose.set('bufferCommands', false);
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 5000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', () => logger.error('Portal Redis connection error'));
  const reportMongoError = () => logger.error('Portal MongoDB connection error');
  mongoose.connection.on('error', reportMongoError);
  const close = async () => {
    redis.disconnect();
    try {
      await mongoose.disconnect();
    } finally {
      mongoose.connection.off('error', reportMongoError);
    }
  };
  try {
    const [database, cache] = await Promise.allSettled([connectDatabase(config.MONGODB_URI), redis.connect()]);
    if (database.status === 'rejected' || cache.status === 'rejected') {
      const unavailable = [database.status === 'rejected' && 'MongoDB', cache.status === 'rejected' && 'Redis'].filter(Boolean);
      throw new Error('Portal startup failed. Unavailable dependencies: ' + unavailable.join(', '));
    }
    logger.info('Portal connected to MongoDB and Redis');
    await assertMobileSchemaReady();
    await Promise.all([User, Session, Device, AdminGrant, DemoRequest, BrandingAsset, PlatformSetting, SocietyRoleBaseline, SocietyRoleRevision, ...residentModels, ...dashboardModels, ...setupModels].map(model => model.createIndexes()));
    await seedRoleRegistry();
    const app = createApp(config, redis, codeDelivery(config), logger, createInvitationProvider(config));
    return { app, config, close };
  } catch (error) {
    await close();
    if (error instanceof Error && error.message.startsWith('Portal startup failed. Unavailable dependencies:')) throw error;
    throw new Error('Portal startup failed. Check shared database migrations and indexes.', { cause: error });
  }
}
