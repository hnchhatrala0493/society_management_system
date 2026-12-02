import pino from 'pino';
import { PortalConfigurationError } from './config';
import { initializePortal } from './runtime';

const logger = pino();
async function start() {
  const { app, config, close } = await initializePortal(process.env, logger);
  const server = app.listen(config.PORT, config.HOST, () =>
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
}
void start().catch(error => {
  logger.fatal(error instanceof PortalConfigurationError || (error instanceof Error && error.message.startsWith('Portal startup failed.'))
    ? error.message : 'Portal startup failed.');
  process.exitCode = 1;
});
