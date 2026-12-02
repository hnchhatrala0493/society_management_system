import mongoose from 'mongoose';
import Redis from 'ioredis';
import pino from 'pino';
import { codeDelivery } from '../../../backend/src/auth/delivery';
import { Device, Session, User } from '../../../backend/src/auth/models';
import { assertMobileSchemaReady } from '../../../backend/src/mobile-migration';
import { residentModels } from '../../../backend/src/resident/models';
import { AdminGrant } from './access';
import { createApp } from './app';
import { loadPortalConfig, PortalConfigurationError } from './config';
import { dashboardModels } from './dashboard.models';
import { DemoRequest } from './demo-requests';
import { connectDatabase } from './database';
import { createInvitationProvider } from './setup/invitation';
import { setupModels } from './setup/models';
import { BrandingAsset, PlatformSetting } from './settings-service';
import { SocietyRoleBaseline, SocietyRoleRevision } from './society-role-policy';
import { seedRoleRegistry } from './role-registry';

const logger = pino();
async function start() {
  const config = loadPortalConfig(process.env);
  mongoose.set('bufferCommands', false);
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 5000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', () => logger.error('Portal Redis connection error'));
  mongoose.connection.on('error', () => logger.error('Portal MongoDB connection error'));
  const close = async () => { redis.disconnect(); await mongoose.disconnect(); };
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
    const server = createApp(config, redis, codeDelivery(config), logger, createInvitationProvider(config)).listen(config.PORT, config.HOST, () =>
      logger.info({ host: config.HOST, port: config.PORT, environment: config.NODE_ENV }, 'Portal API listening'));
    server.once('error', (error: NodeJS.ErrnoException) => {
      logger.error({ code: error.code, host: config.HOST, port: config.PORT }, 'Portal listener failed');
      process.exitCode = 1;
      void close().catch(() => logger.error('Portal data services failed to shut down'));
    });
    const stop = () => {
      const deadline = setTimeout(() => process.exit(1), 15000).unref();
      server.close(() => void close().then(() => clearTimeout(deadline)).catch(() => process.exit(1)));
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    await close();
    if (error instanceof Error && error.message.startsWith('Portal startup failed. Unavailable dependencies:')) throw error;
    throw new Error('Portal startup failed. Check shared database migrations and indexes.', { cause: error });
  }
}
void start().catch(error => {
  logger.fatal(error instanceof PortalConfigurationError || (error instanceof Error && error.message.startsWith('Portal startup failed.'))
    ? error.message : 'Portal startup failed.');
  process.exitCode = 1;
});
