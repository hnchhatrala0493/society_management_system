import { dailyHelpModels } from '../../../backend/src/daily-help/models';
import mongoose from 'mongoose';
import Redis from 'ioredis';
import type { Logger } from 'pino';
import { codeDelivery } from '../../../backend/src/auth/delivery';
import { Device, Session, User } from '../../../backend/src/auth/models';
import { assertMobileSchemaReady } from '../../../backend/src/mobile-migration';
import { residentModels } from '../../../backend/src/resident/models';
import { societySettingModels } from '../../../backend/src/society-settings/models';
import { prepareSocietyServices } from '../../../backend/src/society-services/models';
import { describeMongoTarget, describeRedisTarget, diagnoseMongoError, diagnoseRedisError } from '../../../backend/src/dependency-diagnostics';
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
import { PortalCredential } from './portal-auth/models';

export async function initializePortal(env: NodeJS.ProcessEnv, logger: Logger) {
  const config = loadPortalConfig(env);
  mongoose.set('bufferCommands', false);
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 5000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false });
  // Targets and errors are logged without credentials or full connection strings.
  const mongoTarget = describeMongoTarget(config.MONGODB_URI);
  const redisTarget = describeRedisTarget(config.REDIS_URL);
  let connecting = true;
  redis.on('error', error => {
    if (!connecting) logger.error({ target: redisTarget, ...diagnoseRedisError(error) }, 'Portal Redis connection error');
  });
  // The startup retry loop reports each failed attempt; the driver's error events are logged once connected.
  const reportMongoError = (error: unknown) => logger.error({ target: mongoTarget, ...diagnoseMongoError(error) }, 'Portal MongoDB connection error');
  const close = async () => {
    redis.disconnect();
    try {
      await mongoose.disconnect();
    } finally {
      mongoose.connection.off('error', reportMongoError);
    }
  };
  const connectMongo = async () => {
    const attempts = config.MONGODB_STARTUP_ATTEMPTS;
    for (let attempt = 1; ; attempt++) {
      try {
        await connectDatabase(config.MONGODB_URI, config.MONGODB_SERVER_SELECTION_TIMEOUT_MS);
        if (attempt > 1) logger.info({ attempt }, 'Portal MongoDB connected after retry');
        mongoose.connection.on('error', reportMongoError);
        return;
      } catch (error) {
        logger.error({ attempt, attempts, target: mongoTarget, ...diagnoseMongoError(error) }, 'Portal MongoDB connection error');
        if (attempt >= attempts) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.min(1000 * 2 ** (attempt - 1), 8000)));
      }
    }
  };
  const connectRedis = () => redis.connect().catch((error: unknown) => {
    logger.error({ target: redisTarget, ...diagnoseRedisError(error) }, 'Portal Redis connection error');
    throw error;
  });
  try {
    const [database, cache] = await Promise.allSettled([connectMongo(), connectRedis()]);
    connecting = false;
    if (database.status === 'rejected' || cache.status === 'rejected') {
      const unavailable = [database.status === 'rejected' && 'MongoDB', cache.status === 'rejected' && 'Redis'].filter(Boolean);
      throw new Error('Portal startup failed. Unavailable dependencies: ' + unavailable.join(', ') +
        ' (see the preceding connection error entries for the target, error code and a fix hint)');
    }
    logger.info('Portal connected to MongoDB and Redis');
    await assertMobileSchemaReady();
    await Promise.all([User, Session, Device, AdminGrant, PortalCredential, DemoRequest, BrandingAsset, PlatformSetting, SocietyRoleBaseline, SocietyRoleRevision, ...residentModels, ...dashboardModels, ...setupModels, ...societySettingModels, ...dailyHelpModels].map(model => model.createIndexes()));
    await prepareSocietyServices();
    await seedRoleRegistry();
    const app = createApp(config, redis, codeDelivery(config, 'Admin Web'), logger, createInvitationProvider(config));
    return { app, config, close };
  } catch (error) {
    await close();
    if (error instanceof Error && error.message.startsWith('Portal startup failed. Unavailable dependencies:')) throw error;
    logger.error({ target: mongoTarget, ...diagnoseMongoError(error) }, 'Portal schema initialization failed');
    throw new Error('Portal startup failed. Check shared database migrations and indexes.', { cause: error });
  }
}
