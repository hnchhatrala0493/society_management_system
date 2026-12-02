import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import type Redis from 'ioredis';
import pino from 'pino';
import swagger from 'swagger-ui-express';
import { Challenges } from './auth/challenges';
import type { OtpProvider } from './auth/delivery';
import { authRoutes } from './auth/routes';
import { AuthService } from './auth/service';
import type { Config } from './config';
import { errorResponse, HttpError, respond } from './http';
import { openApi } from './openapi';
import { residentRoutes } from './resident/routes';

export function createApp(config: Config, redis: Redis, provider: OtpProvider, ready: () => Promise<boolean>, logger = pino()) {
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
  app.use(helmet());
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
  const auth = authRoutes(service, challenges, logger);
  const resident = residentRoutes(service);
  const spec = openApi([
    ...auth.definitions.map(route => ({ ...route, path: '/auth' + route.path })),
    ...resident.definitions.map(route => ({ ...route, authenticated: true })),
  ]);
  app.get('/api/v1/health', (_, res) => respond(res, { status: 'ok' }));
  app.get('/api/v1/ready', async (_, res) => {
    if (!await ready()) throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
    respond(res, { status: 'ready' });
  });
  app.get('/api/openapi.json', (_, res) => res.json(spec));
  app.use('/api/docs', helmet({ contentSecurityPolicy: { directives: { scriptSrc: ["'self'", "'unsafe-inline'"] } } }),
    swagger.serve, swagger.setup(spec, { swaggerOptions: { persistAuthorization: false } }));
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
