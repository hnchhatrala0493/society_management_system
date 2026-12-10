import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import type { Redis } from 'ioredis';
import pino from 'pino';
import swagger from 'swagger-ui-express';
import { Challenges } from './auth/challenges.js';
import { codeDelivery, type OtpProvider } from './auth/delivery.js';
import { mountDevOtpInbox } from './auth/dev-inbox.js';
import { authRoutes } from './auth/routes.js';
import { AuthService } from './auth/service.js';
import { credentialRoutes } from './credentials/routes.js';
import { CredentialService } from './credentials/service.js';
import { ConfigurationError, isProduction, loadConfig, type Config } from './config.js';
import { createDataServices } from './data-services.js';
import { errorResponse, HttpError, respond } from './http.js';
import { guardRoutes } from './guard/routes.js';
import { openApi } from './openapi.js';
import { residentRoutes } from './resident/routes.js';
import { residentAuthRoutes } from './resident-auth/routes.js';
import { ResidentAuthService } from './resident-auth/service.js';
import { accessRoutes } from './access/routes.js';
import { mount } from './core/routes.js';
import { residentAdminRoutes } from './residents/admin.js';
import { onboardingRoutes } from './residents/onboarding.js';
import { residentOnboardingRoutes } from './resident-onboarding/routes.js';
import { locationRoutes } from './locations/routes.js';
import { familyRoutes } from './family/routes.js';
import { maintenanceRequestRoutes } from './resident/maintenance-requests.js';
import { residentDeliveryRoutes } from './resident/deliveries.js';
import { securityContactRoutes } from './resident/security-contacts.js';
import { accountDeletionRoutes } from './residents/account-deletion.js';
import { residentComplaintRoutes } from './helpdesk/complaints.js';
import { noticeRoutes } from './notices/routes.js';
import { dailyHelpRoutes } from './daily-help/routes.js';
import { vehicleRoutes } from './vehicles/routes.js';
import { amenityRoutes } from './amenities/routes.js';
import { billingRoutes } from './billing/routes.js';
import { eventRoutes } from './events/routes.js';
import { societySettingsRoutes } from './society-settings/routes.js';
import { societyServiceRoutes } from './society-services/routes.js';
import { societyRoutes } from './societies/routes.js';
import { appRoutes, publicAppRoutes } from './app-info/routes.js';
import { securityRoutes } from './security/routes.js';
import { invitationRoutes } from './visitors/invitations.js';
import { residentVisitorRoutes } from './visitors/resident.js';
import { pushDeviceRoutes } from './push-devices.js';
import { configurePush } from './core/push.js';
import { visitRoutes } from './visitors/visits.js';
import { residentMaintenance } from './society-settings/maintenance-mode.js';
import { membershipContext } from './resident/service.js';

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

const healthPaths = ['/', '/health', '/api/health', '/api/v1/health'];
const readyPaths = ['/ready', '/api/v1/ready'];
const liveness: RequestHandler = (_, res) => {
  res.set('Cache-Control', 'no-store');
  respond(res, { status: 'ok' });
};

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
  configurePush({ accessToken: config.EXPO_ACCESS_TOKEN, enabled: config.NODE_ENV !== 'test' });
  app.use((_, res, next) => {
    securityHeaders(res, production);
    next();
  });
  app.use(cors({
    origin: (origin, callback) => callback(null, Boolean(origin && config.CORS_ORIGINS.includes(origin))),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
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
    } catch {
      throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
    }
  };
  const credentials = new CredentialService(config, service, challenges, logger);
  const auth = authRoutes(service, challenges, logger, ensureDataServices, credentialRoutes(credentials));
  const resident = residentRoutes(service, ensureDataServices);
  const residentAuth = residentAuthRoutes(new ResidentAuthService(config, service, credentials, challenges, redis), service, challenges, logger, ensureDataServices);
  const limit = challenges.limit.bind(challenges);
  const publicApp = publicAppRoutes(config);
  const platform = mount([...appRoutes(config), ...onboardingRoutes(limit), ...accountDeletionRoutes(limit), ...residentOnboardingRoutes(limit), ...locationRoutes(limit), ...societyServiceRoutes(), ...societySettingsRoutes(), ...noticeRoutes(), ...familyRoutes(), ...maintenanceRequestRoutes(limit), ...residentDeliveryRoutes(), ...securityContactRoutes(limit), ...residentComplaintRoutes(limit), ...vehicleRoutes(limit), ...dailyHelpRoutes(limit), ...billingRoutes(), ...eventRoutes(), ...amenityRoutes(), ...societyRoutes(), ...residentAdminRoutes(), ...accessRoutes(),
    ...invitationRoutes(config, limit), ...visitRoutes(config, limit), ...residentVisitorRoutes(config, limit), ...pushDeviceRoutes(), ...securityRoutes()],
    { auth: service, connect: ensureDataServices, limit });
  const spec = openApi([
    ...auth.definitions.map(route => ({ ...route, path: '/auth' + route.path, tag: 'Authentication' })),
    ...residentAuth.definitions.map(route => ({ ...route, path: '/resident/auth' + route.path, tag: 'Resident Authentication' })),
    ...resident.definitions.map(route => ({ ...route, authenticated: true, tag: route.path.startsWith('/dashboard') ? 'Dashboard' : 'Residents' })),
    ...publicApp.definitions.map(route => ({ ...route, authenticated: false })),
    ...platform.definitions.map(route => ({ ...route, authenticated: true })),
  ]);
  app.get(healthPaths, liveness);
  app.get(readyPaths, async (_, res) => {
    res.set('Cache-Control', 'no-store');
    if (!await ready()) throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
    respond(res, { status: 'ready', dependencies: { mongodb: 'ok', redis: 'ok' } });
  });
  // SEC-08: the route map is not published by a production server unless API_DOCS_PUBLIC=true.
  if (production && process.env.API_DOCS_PUBLIC !== 'true') app.use(['/api/openapi.json', '/api/docs'], (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Endpoint not found')));
  app.get('/api/openapi.json', (_, res) => res.json(spec));
  app.use('/api/docs', (_, res, next) => {
    securityHeaders(res, production, true);
    next();
  });
  app.use('/api/docs', swagger.serve, swagger.setup(spec, { swaggerOptions: { persistAuthorization: false } }));
  if (config.OTP_DEV_INBOX === '1' && config.OTP_PROVIDER === 'mock' && config.NODE_ENV !== 'production') mountDevOtpInbox(app);
  app.use('/api/v1/auth', auth.router);
  app.use('/api/v1/resident/auth', residentAuth.router);
  if (config.GUARD_AUTH_TEST_PREVIEW === '1') app.use('/api/v1/guard', guardRoutes(service, challenges, ensureDataServices));
  // A Society Admin may put the Resident App of one society in maintenance; the server refuses that society's routes.
  app.use('/api/v1', residentMaintenance({ authenticate: header => service.authenticate(header), connect: ensureDataServices,
    activeSociety: async identity => (await membershipContext(identity as Parameters<typeof membershipContext>[0])).active?.society.id }));
  app.use('/api/v1', publicApp.router);
  app.use('/api/v1', resident.router);
  app.use('/api/v1', platform.router);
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
let initialization: ReturnType<typeof initialize> | undefined;

function initialize() {
  try {
    const config = loadConfig(process.env);
    const services = createDataServices(config, logger);
    return { application: createApp(config, services.redis, codeDelivery(config), services.ready, logger, services.connect) };
  } catch (error) {
    if (error instanceof ConfigurationError) {
      logger.error({ settings: error.settings }, 'Environment validation failed');
      return { failure: { code: 'CONFIGURATION_UNAVAILABLE', message: 'Service configuration is unavailable' } };
    }
    logger.error('Application initialization failed');
    return { failure: { code: 'INITIALIZATION_FAILED', message: 'Application initialization failed' } };
  }
}

const unavailable = express.Router();
unavailable.get(healthPaths, liveness);
unavailable.use((_, res) => {
  if (!initialization?.failure) return;
  res.set('Cache-Control', 'no-store').status(503).json({
    success: false, message: initialization.failure.message,
    error: { code: initialization.failure.code, details: [] },
  });
});

app.use((req, res, next) => {
  initialization ??= initialize();
  if (initialization.application) {
    initialization.application(req, res, next);
    return;
  }
  securityHeaders(res, isProduction(process.env));
  unavailable(req, res, next);
});

export default app;
