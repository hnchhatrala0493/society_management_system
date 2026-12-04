import { createServer } from 'node:http';
import { createApp } from './app';
import { createDatabase } from './config/database';
import { ConfigurationError, loadEnv } from './config/env';
import { createLogger } from './config/logger';
import { startJobs } from './jobs/scheduler';
import { createServices } from './services';
import { configurePush } from './services/push.service';
import { attachRealtime } from './sockets';
import { setPublisher } from './sockets/publisher';

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const database = createDatabase(env, logger);
  configurePush({ accessToken: env.EXPO_ACCESS_TOKEN, enabled: env.NODE_ENV !== 'test' });
  try {
    await database.connect();
    logger.info('MongoDB connected');
  } catch {
    // Keep serving /api/health; requests retry the connection and return 503 meanwhile.
    logger.error('MongoDB unavailable at startup; will retry on demand');
  }
  const services = createServices(env);
  const app = createApp(env, services, database, logger);
  const server = createServer(app);
  const io = env.REALTIME_PROVIDER === 'socketio' ? attachRealtime(server, env, services, logger) : undefined;
  const stopJobs = env.JOBS_ENABLED ? startJobs(env, logger, services) : () => undefined;
  server.listen(env.PORT, env.HOST, () => logger.info({ host: env.HOST, port: env.PORT }, 'MyEgate Guard API listening'));

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    stopJobs();
    setPublisher(null);
    const deadline = setTimeout(() => process.exit(1), 15_000).unref();
    void io?.close();
    server.close(() => void database.disconnect().finally(() => { clearTimeout(deadline); process.exit(0); }));
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

main().catch(error => {
  const logger = createLogger();
  if (error instanceof ConfigurationError) logger.fatal({ settings: error.settings }, 'Environment validation failed');
  else logger.fatal({ errorType: (error as Error)?.name }, 'Startup failed');
  process.exitCode = 1;
});
