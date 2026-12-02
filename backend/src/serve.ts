import pino from 'pino';
import { createApp } from './app.js';
import { codeDelivery } from './auth/delivery.js';
import { loadConfig } from './config.js';
import { createDataServices } from './data-services.js';

const logger = pino();

async function main() {
  const config = loadConfig(process.env);
  const services = createDataServices(config, logger);
  try {
    await services.connect();
    const app = createApp(config, services.redis, codeDelivery(config), services.ready, logger, services.connect);
    const server = app.listen(config.PORT, config.HOST, () => logger.info({ port: config.PORT }, 'MyEgate API listening'));
    const shutdown = () => {
      const deadline = setTimeout(() => process.exit(1), 15000).unref();
      server.close(() => void services.disconnect().then(() => clearTimeout(deadline)).catch(() => process.exit(1)));
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    server.once('error', () => {
      logger.fatal('HTTP server failed');
      process.exitCode = 1;
      void services.disconnect().catch(() => process.exit(1));
    });
  } catch (error) {
    await services.disconnect();
    throw error;
  }
}

void main().catch(error => {
  const message = error instanceof Error && (error.message.startsWith('Invalid environment settings:') || error.message === 'User data requires the mobile authentication migration') ? error.message : 'Backend startup failed';
  logger.fatal(message);
  process.exitCode = 1;
});
