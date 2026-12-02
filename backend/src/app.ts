import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Response } from 'express';
import type { Redis } from 'ioredis';
import pino from 'pino';
import swagger from 'swagger-ui-express';
import { Challenges } from './auth/challenges.js';
import { codeDelivery, type OtpProvider } from './auth/delivery.js';
import { authRoutes } from './auth/routes.js';
import { AuthService } from './auth/service.js';
import { loadConfig, type Config } from './config.js';
import { createDataServices } from './data-services.js';
import { errorResponse, HttpError, respond } from './http.js';
import { openApi } from './openapi.js';
import { residentRoutes } from './resident/routes.js';

function securityHeaders(res: Response, production: boolean, docs = false) {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      "img-src 'self' data:",
      "object-src 'none'",
      docs ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
      "script-src-attr 'none'",
      "style-src 'self' https: 'unsafe-inline'",
      "font-src 'self' https: data:",
      ...(production ? ['upgrade-insecure-requests'] : []),
    ].join('; '),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Origin-Agent-Cluster': '?1',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-DNS-Prefetch-Control': 'off',
    'X-Download-Options': 'noopen',
    'X-Frame-Options': 'SAMEORIGIN',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'X-XSS-Protection': '0',
  });
  if (production) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

export function createApp(config: Config, redis: Redis, provider: OtpProvider, ready: () => Promise<boolean>, logger = pino(), connect?: () => Promise<void>) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS || false);
  app.use((req, res, next) => {
    const id = randomUUID();
    const started = performance.now();
    res.set('X-Request-Id', id);
    res.on('finish', () => logger.info({
      requestId: id, method: req.method, status: res.statusCode,
      durationMs: Math.round(performance.now() - started),
    }, 'request completed'));
    next();
  });
  const production = config.NODE_ENV === 'production';
  app.use((_, res, next) => {
    securityHeaders(res, production);
    next();
  });
  app.use(cors({
    origin: (origin, callback) => callback(null, Boolean(origin && config.CORS_ORIGINS.includes(origin))),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['X-Request-Id'],
  }));
  app.use('/api/v1', (_, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(express.json({ limit: '16kb' }));

  const challenges = new Challenges(config, redis, provider);
  const service = new AuthService(config, challenges);
  const ensureDataServices = async () => {
    try {
      await connect?.();
    } catch (error) {
      if (error instanceof Error && error.message === 'User data requires the mobile authentication migration') {
        logger.error(error.message);
      }
      throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
    }
  };
  const auth = authRoutes(service, challenges, logger, ensureDataServices);
  const resident = residentRoutes(service, ensureDataServices);
  const spec = openApi([
    ...auth.definitions.map(route => ({ ...route, path: '/auth' + route.path })),
    ...resident.definitions.map(route => ({ ...route, authenticated: true })),
  ]);
  app.get(['/', '/api/health', '/api/v1/health'], (_, res) => {
    res.set('Cache-Control', 'no-store');
    respond(res, { status: 'ok' });
  });
  app.get('/api/v1/ready', async (_, res) => {
    if (!await ready()) throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
    respond(res, { status: 'ready' });
  });
  app.get('/api/openapi.json', (_, res) => res.json(spec));
  app.use('/api/docs', (_, res, next) => {
    securityHeaders(res, production, true);
    next();
  });
  app.use('/api/docs', swagger.serve, swagger.setup(spec, { swaggerOptions: { persistAuthorization: false } }));
  app.use('/api/v1/auth', auth.router);
  app.use('/api/v1', resident.router);
  app.use(() => { throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found'); });
  const handleError: ErrorRequestHandler = (error, _, res, next) => {
    if (res.headersSent) return next(error);
    const { status, message, code, details } = errorResponse(error);
    const requestId = res.get('X-Request-Id');
    if (status >= 500) logger.error({ requestId, code, errorType: error instanceof Error ? error.constructor.name : 'unknown' });
    res.status(status).json({ success: false, message, error: { code, details }, requestId });
  };
  app.use(handleError);
  return app;
}

const app = express();
app.disable('x-powered-by');
const logger = pino();
let application: ReturnType<typeof createApp> | undefined;

app.use((req, res, next) => {
  if (!application) {
    try {
      const config = loadConfig(process.env);
      const services = createDataServices(config, logger);
      application = createApp(config, services.redis, codeDelivery(config), services.ready, logger, services.connect);
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith('Invalid environment settings:')
        ? error.message : 'Application initialization failed';
      logger.error(message);
      securityHeaders(res, process.env.VERCEL === '1' || process.env.NODE_ENV === 'production');
      res.set('Cache-Control', 'no-store').status(503).json({
        success: false, message: 'Service configuration is unavailable',
        error: { code: 'NOT_READY', details: [] },
      });
      return;
    }
  }
  application(req, res, next);
});

export default app;
