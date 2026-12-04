import express, { type RequestHandler } from 'express';
import swaggerUi from 'swagger-ui-express';
import { docsEnabled, type Env } from './config/env';
import { logger as defaultLogger, type Logger } from './config/logger';
import { buildOpenApi } from './docs/openapi';
import { errorHandler, notFound } from './middlewares/error-handler';
import { requestContext } from './middlewares/request-context';
import { corsPolicy, securityHeaders } from './middlewares/security';
import { buildRouter } from './routes/builder';
import { guardRoutes } from './routes/guard.routes';
import type { Services } from './services';
import { safeEqualHex, sha256 } from './utils/crypto';
import { AppError, respond } from './utils/http';
import { mountDevOtpInbox } from './services/dev-inbox';
import { maintenanceError } from './controllers/v1.controller';

/** Paths still served in maintenance mode, so apps can show the notice and check versions. */
const MAINTENANCE_ALLOWED = new Set(['/health', '/app/version', '/settings/languages']);

function docsAuth(env: Env): RequestHandler {
  return (req, res, next) => {
    if (env.NODE_ENV !== 'production') return next();
    const [user, password] = Buffer.from((req.get('authorization') ?? '').replace(/^Basic /, ''), 'base64').toString().split(':');
    if (user === env.API_DOCS_USER && safeEqualHex(sha256(password ?? ''), sha256(env.API_DOCS_PASSWORD ?? ''))) return next();
    res.set('WWW-Authenticate', 'Basic realm="MyEgate Guard API docs"').status(401).end();
  };
}

export function createApp(env: Env, services: Services, database: { ready: () => Promise<boolean>; connect: () => Promise<void> }, logger: Logger = defaultLogger) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS || false);
  app.use(requestContext(logger));
  app.use(corsPolicy(env));

  const routes = guardRoutes(services);
  const spec = buildOpenApi(routes);

  app.get('/api/health', securityHeaders(env), (_req, res) => { res.set('Cache-Control', 'no-store'); respond(res, { status: 'ok', service: 'myegate-guard-api', time: new Date().toISOString() }, 'Service is running'); });
  const readiness: express.RequestHandler = async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!await database.ready()) throw new AppError(503, 'NOT_READY', 'Database is unavailable');
    respond(res, { status: 'ready', checks: { mongodb: 'ok' }, maintenanceMode: env.MAINTENANCE_MODE }, 'Service is ready');
  };
  app.get('/api/ready', securityHeaders(env), readiness);
  app.get('/api/v1/guard/ready', securityHeaders(env), readiness);
  if (docsEnabled(env)) {
    app.get('/api-docs.json', securityHeaders(env), docsAuth(env), (_req, res) => { res.json(spec); });
    app.use('/api-docs', securityHeaders(env, true), docsAuth(env), swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'MyEgate Guard API', swaggerOptions: { persistAuthorization: false } }));
  }

  const router = buildRouter(routes, services);
  const api = [securityHeaders(env), ((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (env.MAINTENANCE_MODE && !MAINTENANCE_ALLOWED.has(req.path)) throw maintenanceError();
    next();
  }) as RequestHandler,
  express.json({ limit: '256kb' }),
  // Lazily (re)connect so a database outage at startup does not wedge the process.
  (async (req, _res, next) => {
    if (req.path === '/health') return next();
    try { await database.connect(); } catch { throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Database is temporarily unavailable'); }
    next();
  }) as RequestHandler, router];
  // API v1 (specification) and the original prefix used by existing app builds share one router.
  if (env.OTP_DEV_INBOX && env.OTP_PROVIDER === 'mock' && env.NODE_ENV !== 'production') mountDevOtpInbox(app);
  app.use('/api/v1/guard', ...api);
  app.use('/api/guard', ...api);
  app.use(notFound);
  app.use(errorHandler(logger));
  return Object.assign(app, { openapi: spec });
}
