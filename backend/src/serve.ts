import { createServer, type Server } from 'node:http';
import pino from 'pino';
import { createApp } from './app.js';
import { codeDelivery } from './auth/delivery.js';
import { ConfigurationError, loadConfig } from './config.js';
import { createDataServices } from './data-services.js';

const logger = pino();

const listenHints: Record<string, string> = {
  EADDRINUSE: 'Another process is already listening on this address and port. Stop it, or set PORT in .env to a free port and update the API base URL of the clients that call this backend.',
  EACCES: 'The operating system denied binding this port. Use a port above 1024 or check firewall/endpoint-protection rules.',
  EADDRNOTAVAIL: 'HOST is not an address of this machine. Use 127.0.0.1 for local development or 0.0.0.0 in containers.',
};

/** Express 5's app.listen() also invokes its callback on errors, so bind explicitly and resolve only once listening. */
function listen(server: Server, port: number, host: string) {
  return new Promise<void>((resolve, reject) => {
    const failed = (error: Error) => reject(error);
    server.once('error', failed);
    server.listen(port, host, () => {
      server.off('error', failed);
      resolve();
    });
  });
}

class ListenError extends Error {
  constructor(readonly details: Record<string, unknown>, options: ErrorOptions) {
    super('HTTP server could not listen', options);
  }
}

async function main() {
  const config = loadConfig(process.env);
  const services = createDataServices(config, logger);
  try {
    await services.connect(config.REDIS_STARTUP_ATTEMPTS);
    logger.info({ mongodb: 'connected', redis: 'connected' }, 'Data dependencies ready');
    const app = createApp(config, services.redis, codeDelivery(config), services.ready, logger, () => services.connect());
    const server = createServer(app);
    try {
      await listen(server, config.PORT, config.HOST);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      throw new ListenError({
        code, syscall: (error as NodeJS.ErrnoException).syscall, address: config.HOST, port: config.PORT,
        message: error instanceof Error ? error.message : undefined,
        hint: listenHints[code ?? ''] ?? 'Check HOST and PORT in .env.',
      }, { cause: error });
    }
    logger.info({ host: config.HOST, port: config.PORT }, 'MyEgate API listening');
    const shutdown = () => {
      const deadline = setTimeout(() => process.exit(1), 15000).unref();
      server.close(() => void services.disconnect().then(() => clearTimeout(deadline)).catch(() => process.exit(1)));
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    server.once('error', error => {
      logger.fatal({ code: (error as NodeJS.ErrnoException).code, address: config.HOST, port: config.PORT }, 'HTTP server failed');
      process.exitCode = 1;
      void services.disconnect().catch(() => process.exit(1));
    });
  } catch (error) {
    await services.disconnect();
    throw error;
  }
}

void main().catch(error => {
  if (error instanceof ListenError) {
    logger.fatal(error.details, 'HTTP server failed to start');
  } else if (error instanceof ConfigurationError) {
    logger.fatal({ settings: error.settings }, 'Environment validation failed');
  } else {
    logger.fatal({ errorType: error instanceof Error ? error.name : 'unknown' },
      'Backend startup failed; see the preceding "Data dependency unavailable" entries for the target and a fix hint');
  }
  process.exitCode = 1;
});
