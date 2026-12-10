import { randomUUID, timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import type Redis from 'ioredis';
import pino from 'pino';
import swagger from 'swagger-ui-express';
import mongoose from 'mongoose';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';
import { Challenges } from '../../../backend/src/auth/challenges';
import type { OtpProvider } from '../../../backend/src/auth/delivery';
import { mountDevOtpInbox } from '../../../backend/src/auth/dev-inbox';
import { configurePush } from '../../../backend/src/core/push';
import { objectId, normalizeMobile, schemas } from '../../../backend/src/auth/schemas';
import { AuthService } from '../../../backend/src/auth/service';
import { Session, User } from '../../../backend/src/auth/models';
import { liveSession, liveSessions } from '../../../backend/src/auth/repository';
import { verify } from '../../../backend/src/auth/tokens';
import type { Config } from '../../../backend/src/config';
import { errorResponse, HttpError, respond, unauthorized } from '../../../backend/src/http';
import { openApi } from '../../../backend/src/openapi';
import { guardManagementRoutes } from './guard-management';
import { serviceDeskRoutes } from './service-desk-admin';
import { assignedSocieties, requireActiveSociety, requirePortal, requireSociety, selectedSociety, type Permission } from './access';
import { adminActionRoutes } from './admin-actions';
import { credentialAdminRoutes } from './credential-admin';
import { residentOnboardingAdminRoutes } from './resident-onboarding-admin';
import { societyServiceAdminRoutes } from './society-services-admin';
import { noticeAdminRoutes } from './notices-admin';
import { communityAdminRoutes } from './community-admin';
import { societySettingsAdminRoutes } from './society-settings-admin';
import { dailyHelpAdminRoutes } from './daily-help-admin';
import { vehicleAdminRoutes, vehiclePlatformRoutes } from './vehicles-admin';
import { visitorReportRoutes } from './visitor-reports';
import { locationAdminRoutes, locationChoiceRoutes } from './location-admin';
import { dashboardRoutes } from './dashboard.routes';
import { demoOpenApi, registerDemoRoutes } from './demo-requests';
import { createMailer, type loadEmailConfig, type Mailer } from './demo-email';
import { registerSettingsRoutes } from './settings-routes';
import { registerSocietyRoleRoutes } from './society-role-routes';
import { platformSettings } from './settings-service';
import { unreadCount } from './dashboard.service';
import { searchRoute } from './search';
import { canUseDevLogin, type DevLoginConfig } from './config';
import { devPortalAccounts } from './dev-accounts';
import { operationalLists, platformRoutes } from './platform';
import { setupRoutes } from './setup/routes';
import { type InvitationProvider } from './setup/registration';
import { AuditLog } from './setup/models';
import { acceptInvitations, hasActiveCommitteeInvitation, canSetup as requireSetup, platformIds, recordFor, writableIds } from './setup/service';

const channel = 'web-admin';
const challenge = z.object({ challengeId: z.uuid(), expiresIn: z.number(), resendAfter: z.number(), maskedMobileNumber: z.string() });
const token = z.object({ accessToken: z.string(), accessExpiresIn: z.number(), sessionId: objectId });
const society = z.object({ id: objectId, name: z.string(), logo: z.string().nullable(), timezone: z.string(), role: z.string(), permissions: z.array(z.string()), permissionVersion: z.number().optional(), customRole: z.string().nullable().optional(),
  navigation: z.array(z.object({ path: z.string(), label: z.string(), icon: z.string(), group: z.string(), permission: z.string() })) });
const administrator = z.object({ id: objectId, fullName: z.string().nullable(), mobileNumber: z.string(), avatar: z.string().nullable() });
const navigation = society.shape.navigation;
const platformNavigation = ([
  ['dashboard', 'Dashboard', 'LayoutDashboard', 'platform:report'],
  ['societies', 'Society Management', 'Building2', 'societies:manage'],
  ['demo-requests', 'Demo Requests', 'CalendarCheck', 'demo:manage'],
  ['administrators', 'Society Administrators', 'Users', 'administrators:manage'],
  ['users', 'Platform Users', 'Users', 'users:read'],
  ['roles', 'Roles and Permissions', 'ShieldCheck', 'administrators:manage'],
  ['audit-logs', 'Audit Logs', 'Activity', 'audit:read'],
  ['platform-settings', 'Platform Settings', 'Settings', 'platform:settings'],
  ['locations', 'Location Master', 'MapPin', 'locations:manage'],
  ['vehicles', 'Vehicle Search', 'CarFront', 'vehicles:search'],
  ['reports', 'Reports and Analytics', 'Activity', 'platform:report'],
  ['profile', 'My Profile', 'Users', 'platform:profile'],
] as const).map(([path, label, icon, permission]) => ({ path: '/super-admin/' + path, label, icon, permission, group: 'Platform' }));
const bootstrap = z.object({ platformAdmin: z.boolean(), canSetup: z.boolean(), setupSocietyIds: z.array(objectId), administrator: administrator.extend({ role: z.string().nullable() }), societies: z.array(society), activeSociety: society.nullable(), permissions: z.array(z.string()), enabledModules: z.array(z.string()), navigation, requiresSocietySelection: z.boolean(), unreadNotificationCount: z.number().nullable() });
const switchBody = z.strictObject({ societyId: objectId });
const devLoginBody = z.strictObject({ mobileNumber: z.string().trim().regex(/^\+[0-9 ()-]{7,24}$/), otp: z.string().regex(/^\d{6}$/) });
const empty = z.object({});
const sessionList = z.object({ items: z.array(z.object({ id: objectId, device: z.object({
  deviceId: z.string(), platform: z.string(), appVersion: z.string(),
}), current: z.boolean(), createdAt: z.iso.datetime(), expiresAt: z.iso.datetime() })), nextCursor: objectId.nullable() });
type Route = {
  path: string; method: 'get' | 'post' | 'put' | 'patch' | 'delete'; body?: z.ZodType; output: z.ZodType;
  authenticated?: boolean; id?: boolean; query?: z.ZodType; cookieAuth?: boolean; queryParameters?: unknown[]; permission?: string;
  run: (request: Request, response: Response) => unknown;
};

export function createApp(config: Config & { devLogin?: DevLoginConfig; platformAdminIds?: string; demoOrigin?: string;
  email?: ReturnType<typeof loadEmailConfig>; mailer?: Mailer }, redis: Redis, provider: OtpProvider, logger = pino(), invitationProvider?: InvitationProvider) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS || false);
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.set('X-Request-Id', requestId);
    res.set('Cache-Control', 'no-store');
    res.on('finish', () => logger.info({ requestId, method: req.method, status: res.statusCode }, 'Portal request'));
    next();
  });
  app.use(helmet());
  app.use('/api/v1/public', cors({ origin: '*', methods: ['GET', 'OPTIONS'] }));
  const landingCors = config.demoOrigin && cors({ origin: config.demoOrigin, methods: ['POST', 'OPTIONS'], allowedHeaders: ['Content-Type'] });
  // Landing page brochure form (landingPage/brochure-api.ts). The brochure workflow (published PDF, email delivery, download links,
  // follow-up) is not built yet: it waits for the owner's brochure file and email provider. Until then the form is switched off here,
  // so the landing page shows its "currently unavailable" state instead of a service error.
  app.get('/api/public/brochure-config', cors({ origin: config.demoOrigin || false, methods: ['GET'] }), (_req, res) => { res.json({ data: { enabled: false } }); });
  app.use('/api/demo-requests', (req, res, next) => {
    if (landingCors && req.path === '/' && ['POST', 'OPTIONS'].includes(req.method) &&
      req.get('origin') === config.demoOrigin && !config.CORS_ORIGINS.includes(config.demoOrigin!)) {
      return landingCors(req, res, next);
    }
    next();
  });
  app.use(cors({ origin: (origin, cb) => cb(null, Boolean(origin && config.CORS_ORIGINS.includes(origin))), credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'X-MyEgate-Portal'], exposedHeaders: ['X-Request-Id'] }));
  app.use('/api/v1', rateLimit({ limit: 300, windowMs: 60000, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: () => { throw new HttpError(429, 'RATE_LIMITED', 'Too many requests'); } }));


  const devLogin = config.devLogin;
  if (devLogin && (!canUseDevLogin(config) || provider.mode !== 'local')) {
    throw new Error('Developer login is restricted to local development');
  }
  const challenges = new Challenges(config, redis, provider, { namespace: 'myegate:portal:otp:v2' });
  const auth = new AuthService(config, challenges);
  const production = config.NODE_ENV === 'production';
  // Notifications written through the shared notify() (notices, maintenance, events…) are pushed to phones too.
  configurePush({ accessToken: process.env.EXPO_ACCESS_TOKEN, enabled: config.NODE_ENV !== 'test' });
  const cookieName = production ? '__Host-myegate-admin' : 'myegate-admin';
  const cookieOptions = { secure: production, httpOnly: true, sameSite: 'strict' as const, path: '/' };
  const receiveCookie = (req: Request) => {
    const prefix = cookieName + '=';
    const value = req.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(prefix))?.slice(prefix.length);
    if (!value || !/^[\w.-]{20,2048}$/.test(value)) throw unauthorized();
    return value;
  };
  const grantSession = (res: Response, value: { refreshToken: string; accessToken: string; accessExpiresIn: number; sessionId: string }) => {
    res.cookie(cookieName, value.refreshToken, { ...cookieOptions, maxAge: config.JWT_REFRESH_EXPIRES_IN * 1000 });
    return { accessToken: value.accessToken, accessExpiresIn: value.accessExpiresIn, sessionId: value.sessionId };
  };
  const identity = async (req: Request) => auth.authenticate(req.get('authorization'), channel);
  const platform = platformIds(config.platformAdminIds);
  const isPlatform = async (userId: string, roles?: string[]) => platform.has(userId) ||
    (roles ? roles.includes('SUPER_ADMIN') : Boolean(await User.exists({ _id: userId, platformRoles: 'SUPER_ADMIN', status: 'active' })));
  const requireWeb = async (userId: string) => {
    if (await isPlatform(userId) || (await writableIds(userId)).length) return;
    await requirePortal(userId);
  };
  const normalBody = express.json({ limit: '12kb' });
  const documentBody = express.json({ limit: '3mb' });
  app.use(async (req, res, next) => {
    const brandingUpload = req.path === '/api/v1/platform-settings/branding/upload';
    const noticeAttachment = /^\/api\/v1\/admin\/notices\/[a-f0-9]{24}\/attachments$/.test(req.path);
    const locationImport = req.path === '/api/v1/super-admin/locations/imports';
    const imageUpload = /^\/api\/v1\/admin\/(events|amenity-settings)\/[a-f0-9]{24}\/image$/.exec(req.path);
    const billingSettings = req.path === '/api/v1/admin/billing/settings'; // may list every flat of the society
    if (req.method !== 'POST' || (!imageUpload && !billingSettings && !brandingUpload && !locationImport && !noticeAttachment && !/^\/api\/v1\/admin\/societies\/[a-f0-9]{24}\/documents$/.test(req.path))) {
      return normalBody(req, res, next);
    }
    if (!config.CORS_ORIGINS.includes(req.get('origin') ?? '') || req.get('X-MyEgate-Portal') !== '1') {
      throw new HttpError(403, 'INVALID_ORIGIN', 'Request origin could not be verified');
    }
    const { claims, adminActiveSocietyId } = await identity(req);
    const platformAccess = await isPlatform(claims.sub);
    if (locationImport) {
      if (!platformAccess) throw new HttpError(403, 'ADMIN_ACCESS_REQUIRED', 'Location imports require Super Admin access');
    } else if (noticeAttachment) {
      // The larger body is read only for somebody who may change notices.
      await requireActiveSociety(claims.sub, adminActiveSocietyId, 'notices:update');
    } else if (imageUpload || billingSettings) {
      await requireActiveSociety(claims.sub, adminActiveSocietyId, billingSettings ? 'billing:manage' : imageUpload![1] === 'events' ? 'events:manage' : 'amenities:manage');
    } else if (brandingUpload) {
      if (!platformAccess) throw new HttpError(403, 'PLATFORM_SETTINGS_FORBIDDEN', 'Platform branding requires Super Admin access');
    } else {
      await requireSetup({ id: claims.sub, platform: platformAccess, activeId: adminActiveSocietyId }, req.path.split('/')[5]!);
    }
    return documentBody(req, res, next);
  });
  const authorized = async (req: Request) => {
    const value = await identity(req);
    await requireWeb(value.claims.sub);
    return value;
  };
  const account = async ({ user, claims, adminActiveSocietyId }: Awaited<ReturnType<typeof identity>>) => {
    const societies = await assignedSocieties(claims.sub);
    const platformAdmin = await isPlatform(claims.sub, user.platformRoles);
    const setupSocietyIds = (await writableIds(claims.sub)).map(String);
    const canSetup = platformAdmin || setupSocietyIds.length > 0;
    if (!societies.length && !canSetup) await requirePortal(claims.sub);
    let active = selectedSociety(societies, adminActiveSocietyId);
    if (!active && societies.length === 1) {
      const only = societies[0]!;
      const result = await Session.updateOne({ ...liveSession(claims), channel, adminActiveSocietyId },
        { $set: { adminActiveSocietyId: only.id } });
      if (result.matchedCount) active = only;
    }
    const permissions = platformAdmin ? [...new Set(platformNavigation.map(item => item.permission))] : active?.permissions ?? [];
    const links = platformAdmin ? platformNavigation : active?.navigation.filter(item => active.permissions.some(permission => permission === item.permission)) ?? [];
    const enabledModules = platformAdmin ? links.map(item => item.path.split('/').at(-1)!) : [...new Set(permissions.map(permission => permission.split(':')[0]))];
    return { platformAdmin, canSetup, setupSocietyIds, activeSociety: active ?? null, permissions, enabledModules, navigation: links,
      requiresSocietySelection: !platformAdmin && !active && societies.length > 1,
      unreadNotificationCount: active ? await unreadCount(active, claims.sub) : null,
      administrator: { id: claims.sub, fullName: user.fullName ?? null, mobileNumber: user.mobileNumber, role: platformAdmin ? 'SUPER_ADMIN' : active?.role ?? null,
      avatar: user.avatar ?? null }, societies };
  };
  const boot = async (req: Request) => account(await identity(req));
  const routes: Route[] = [
    { method: 'post', path: '/auth/otp/send', body: schemas.send, output: challenge, run: req => challenges.send(normalizeMobile(schemas.send.parse(req.body))) },
    { method: 'post', path: '/auth/otp/resend', body: schemas.resend, output: challenge, run: req => challenges.resend(schemas.resend.parse(req.body).challengeId) },
    { method: 'post', path: '/auth/otp/verify', body: schemas.verify, output: token.extend({ account: bootstrap }), run: async (req, res) => {
      const input = schemas.verify.parse(req.body);
      if (input.device.platform !== 'web') throw new HttpError(400, 'WEB_DEVICE_REQUIRED', 'Use a web device');
      let mobileNumber: string;
      try {
        mobileNumber = await challenges.verify(input.challengeId, input.otp, input.device.deviceId);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(503, 'NOT_READY', 'Verification service is temporarily unavailable. Try again.');
      }
      let user = await User.findOne({ mobileNumber });
      if (!user && await hasActiveCommitteeInvitation(mobileNumber)) {
        await User.updateOne({ mobileNumber }, { $setOnInsert: {
          mobileNumber, countryCode: '+' + parsePhoneNumberFromString(mobileNumber)!.countryCallingCode,
        } }, { upsert: true, runValidators: true });
        user = await User.findOne({ mobileNumber });
      }
      if (!user) throw new HttpError(403, 'ADMIN_ACCESS_REQUIRED', 'Administrator access is required');
      if (user.status !== 'active') throw new HttpError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
      const filter = { _id: user.id, status: 'active' as const, authVersion: user.authVersion };
      const verified = await User.updateOne(filter, { $set: { mobileVerifiedAt: new Date() } });
      if (!verified.matchedCount) throw unauthorized();
      await acceptInvitations(user.id);
      await requireWeb(user.id);
      const { tokens, claims } = await auth.createSession(user, input.device, channel, 'OTP');
      try {
        const view = await account(await auth.authenticate('Bearer ' + tokens.accessToken, channel));
        const updated = await User.updateOne(filter, { $set: { lastLoginAt: new Date() } });
        if (!updated.matchedCount) throw unauthorized();
        await AuditLog.create({ actorId: user.id, actorRole: view.administrator.role ?? undefined,
          societyId: view.activeSociety?.id, action: 'auth.portal.login', resourceType: 'session', resourceId: claims.sid });
        return { ...grantSession(res, tokens), account: view };
      } catch (error) {
        await Session.updateOne({ ...liveSession(claims), channel }, { $set: { revokedAt: new Date() } });
        throw error;
      }
    } },
    { method: 'post', path: '/auth/refresh', output: token, cookieAuth: true, run: async (req, res) => {
      try {
        const refreshToken = receiveCookie(req);
        const claims = verify(config, 'refresh', refreshToken);
        await requireWeb(claims.sub);
        return grantSession(res, await auth.refresh({ refreshToken }, channel));
      } catch (error) {
        if (error instanceof HttpError && error.status < 500) res.clearCookie(cookieName, cookieOptions);
        throw error;
      }
    } },
    { method: 'post', path: '/auth/logout', output: empty, cookieAuth: true, run: async (req, res) => {
      res.clearCookie(cookieName, cookieOptions);
      try {
        const claims = verify(config, 'refresh', receiveCookie(req));
        await Session.updateOne({ ...liveSession(claims), channel }, { $set: { revokedAt: new Date() } });
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 401)) throw error;
      }
    } },
    { method: 'post', path: '/auth/logout-all', authenticated: true, output: empty, run: async (req, res) => {
      const { claims } = await identity(req);
      await Session.updateMany({ ...liveSessions(claims), channel }, { $set: { revokedAt: new Date() } });
      res.clearCookie(cookieName, cookieOptions);
    } },
    { method: 'get', path: '/auth/me', authenticated: true, output: bootstrap, run: boot },
    { method: 'get', path: '/auth/me/roles', authenticated: true, output: z.array(z.string()), run: async req => {
      const view = await boot(req);
      if (view.platformAdmin) return ['SUPER_ADMIN'];
      const active = view.activeSociety;
      return active ? [active.role, ...(active.customRole ? [active.customRole] : [])] : [];
    } },
    // The active society's effective permissions (custom role profiles applied). One handler only (API-04).
    { method: 'get', path: '/auth/me/permissions', authenticated: true, output: z.object({ societyId: z.string(), role: z.string(), permissions: z.array(z.string()),
      scope: z.literal('SOCIETY'), version: z.number() }), run: async req => {
      const { claims, adminActiveSocietyId } = await identity(req);
      const active = await requireActiveSociety(claims.sub, adminActiveSocietyId);
      return { societyId: active.id, role: active.role, permissions: active.permissions, scope: 'SOCIETY' as const, version: active.permissionVersion };
    } },
    { method: 'get', path: '/auth/me/modules', authenticated: true, output: z.array(z.string()), run: async req => (await boot(req)).enabledModules },
    { method: 'get', path: '/auth/me/navigation', authenticated: true, output: navigation, run: async req => (await boot(req)).navigation },
    { method: 'get', path: '/admin/bootstrap', authenticated: true, output: bootstrap, run: boot },
    { method: 'get', path: '/admin/societies', authenticated: true, output: z.array(society), run: async req => (await boot(req)).societies },
    { method: 'get', path: '/auth/sessions', authenticated: true, output: sessionList, query: objectId.optional(), run: async req =>
      auth.sessions((await authorized(req)).claims, objectId.optional().parse(req.query.before), channel) },
    { method: 'delete', path: '/auth/sessions/:id', authenticated: true, id: true, output: empty, run: async (req, res) => {
      const { claims } = await identity(req);
      const sid = objectId.parse(req.params.id);
      await Session.updateOne({ ...liveSession({ ...claims, sid }), channel }, { $set: { revokedAt: new Date() } });
      if (sid === claims.sid) res.clearCookie(cookieName, cookieOptions);
    } },
    { method: 'post', path: '/auth/switch-society', authenticated: true, body: switchBody, output: society,
      run: async req => {
        const { claims } = await identity(req);
        const active = await requireSociety(claims.sub, switchBody.parse(req.body).societyId);
        const result = await Session.updateOne({ ...liveSession(claims), channel }, { $set: { adminActiveSocietyId: active.id } });
        if (!result.matchedCount) throw unauthorized();
        return active;
      } },
  ];

  if (devLogin) routes.push(
    { method: 'get', path: '/auth/dev/status', output: z.object({ enabled: z.literal(true) }), run: () => ({ enabled: true }) },
    { method: 'post', path: '/auth/dev/login', body: devLoginBody, output: token.extend({ account: bootstrap }), async run(req, res) {
      try { await challenges.limit('portal-dev-login-ip', req.ip ?? '', 10, 900); }
      catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
      }
      const { mobileNumber, otp } = devLoginBody.parse(req.body);
      const phone = parsePhoneNumberFromString(mobileNumber);
      if (!phone?.isValid()) throw new HttpError(400, 'INVALID_MOBILE', 'Enter a valid international mobile number');
      const fixture = devPortalAccounts.find(item => item.mobileNumber === phone.number);
      const denied = () => new HttpError(401, 'INVALID_DEV_CREDENTIALS', 'Developer credentials could not be verified');
      if (!fixture || !devLogin.mobiles.has(phone.number) || !timingSafeEqual(Buffer.from(otp), Buffer.from(devLogin.otp))) throw denied();
      if (mongoose.connection.readyState !== 1) throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
      const user = await User.findOne({ _id: fixture.id, mobileNumber: phone.number });
      if (!user) throw denied();
      if (user.status !== 'active') throw new HttpError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended');
      if (!user.platformRoles.includes('SUPER_ADMIN')) {
        await requirePortal(user.id);
        if (!(await assignedSocieties(user.id)).some(item => item.role === 'SOCIETY_ADMIN')) {
          throw new HttpError(403, 'ADMIN_ACCESS_REQUIRED', 'An approved society administrator assignment is required');
        }
      }
      const updated = await User.updateOne({ _id: user.id, status: 'active', authVersion: user.authVersion }, { $set: { lastLoginAt: new Date() } });
      if (!updated.matchedCount) throw denied();
      const { tokens, claims } = await auth.createSession(user, { deviceId: randomUUID(), platform: 'web', appVersion: '1.0.0' }, channel, 'OTP');
      const current = await auth.authenticate('Bearer ' + tokens.accessToken, channel);
      const view = await account({ ...current, claims });
      logger.info({ actorId: user.id }, 'Developer portal login');
      return { ...grantSession(res, tokens), account: view };
    } },
  );

  const actorFor = async (req: Request) => {
    const { user, claims, adminActiveSocietyId } = await identity(req);
    return { id: claims.sub, name: user.fullName ?? undefined, platform: await isPlatform(claims.sub, user.platformRoles), activeId: adminActiveSocietyId };
  };
  const context = async (req: Request, permission?: Permission) => {
    const { claims, adminActiveSocietyId } = await identity(req);
    return requireActiveSociety(claims.sub, adminActiveSocietyId, permission);
  };
  const operationalIdentity = async (req: Request) => {
    const value = await identity(req);
    return { ...value, platform: await isPlatform(value.claims.sub, value.user.platformRoles) };
  };
  registerSettingsRoutes(app, platformSettings, actorFor, config.CORS_ORIGINS, ip => challenges.limit('branding-upload', ip, 15, 3600));
  registerSocietyRoleRoutes(app, actorFor, config.CORS_ORIGINS);
  const emailConfig = config.email ?? { provider: 'none' as const, settings: { team: [], requester: false } };
  registerDemoRoutes(app, actorFor, ip => challenges.limit('demo-lead', ip, 8, 3600), () => platformSettings.demoPolicy(),
    { mailer: config.mailer ?? createMailer(emailConfig, logger), settings: emailConfig.settings, logger });
  routes.push(...dashboardRoutes(operationalIdentity), searchRoute(operationalIdentity), ...setupRoutes(actorFor, context, invitationProvider),
    ...platformRoutes(actorFor, recordFor, invitationProvider), ...operationalLists(operationalIdentity), ...adminActionRoutes(operationalIdentity),
    ...guardManagementRoutes(operationalIdentity), ...serviceDeskRoutes(operationalIdentity), ...credentialAdminRoutes(operationalIdentity, config.CREDENTIAL_CODE_TTL_HOURS, userId => isPlatform(userId)),
    ...residentOnboardingAdminRoutes(operationalIdentity), ...locationAdminRoutes(actorFor), ...locationChoiceRoutes(actorFor),
    ...societyServiceAdminRoutes(operationalIdentity), ...visitorReportRoutes(operationalIdentity),
    ...noticeAdminRoutes(operationalIdentity), ...societySettingsAdminRoutes(operationalIdentity), ...vehicleAdminRoutes(operationalIdentity), ...dailyHelpAdminRoutes(operationalIdentity), ...communityAdminRoutes(operationalIdentity), ...vehiclePlatformRoutes(actorFor));

  for (const route of routes) app[route.method]('/api/v1' + route.path, async (req, res) => {
    if (route.method !== 'get' && (!config.CORS_ORIGINS.includes(req.get('origin') ?? '') || req.get('X-MyEgate-Portal') !== '1')) {
      throw new HttpError(403, 'INVALID_ORIGIN', 'Request origin could not be verified');
    }
    if (route.body && !req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
    if (route.path.startsWith('/auth/otp/')) {
      if (redis.status && redis.status !== 'ready') throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
      try { await challenges.limit('portal-ip:' + route.path, req.ip ?? '', route.path.endsWith('verify') ? 60 : 20, 900); }
      catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(503, 'NOT_READY', 'Data services are unavailable');
      }
    }
    const data = await route.run(req, res);
    if (!res.headersSent) respond(res, data); // streamed responses (CSV export) have already been sent
  });

  const specPath = (path: string) => path.replace(/:(recordId|resource|userId)/g, (match) => '{' + match.slice(1) + '}');
  const spec = openApi(routes.map(route => ({ ...route, path: specPath(route.path) })));
  spec.info = { title: 'MyEgate Administrator API', version: '0.1.0' };
  Object.assign(spec.components.securitySchemes, { portalCookie: { type: 'apiKey', in: 'cookie', name: cookieName } });
  for (const route of routes) {
    const operation = spec.paths[specPath(route.path).replace(':id', '{id}')]?.[route.method];
    if (operation && route.queryParameters) {
      const existing = (operation as { parameters?: unknown[] }).parameters ?? [];
      Object.assign(operation, { parameters: [...existing, ...route.queryParameters], description: 'Requires ' + route.permission });
    }
    if (operation && route.cookieAuth) Object.assign(operation, { security: [{ portalCookie: [] }] });
    const denied = (operation as { responses?: Record<string, { description: string }> } | undefined)?.responses?.['403'];
    if (denied) denied.description = 'ADMIN_ACCESS_REQUIRED, ACCOUNT_SUSPENDED or INVALID_ORIGIN';
    if (operation && route.method !== 'get') {
      const existing = (operation as { parameters?: unknown[] }).parameters ?? [];
      Object.assign(operation, { parameters: [...existing, { name: 'X-MyEgate-Portal', in: 'header', required: true, schema: { const: '1' } }] });
    }
  }
  const demoSpec = demoOpenApi();
  Object.assign(spec.paths, demoSpec.paths);
  const components = spec.components as { schemas?: object };
  components.schemas = { ...components.schemas, ...demoSpec.schemas };
  // SEC-08: the route map is not published by a production server unless API_DOCS_PUBLIC=true.
  if (production && process.env.API_DOCS_PUBLIC !== 'true') app.use(['/api/openapi.json', '/api/docs'], (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Endpoint not found')));
  app.get('/api/openapi.json', (_, res) => res.json(spec));
  app.use('/api/docs', helmet({ contentSecurityPolicy: { directives: { scriptSrc: ["'self'", "'unsafe-inline'"] } } }), swagger.serve, swagger.setup(spec));
  if (config.OTP_DEV_INBOX === '1' && config.OTP_PROVIDER === 'mock' && config.NODE_ENV !== 'production') mountDevOtpInbox(app);
  app.get('/api/v1/health', (_, res) => respond(res, { status: 'ok', environment: config.NODE_ENV }, 200, 'MyEgate API is running'));
  app.get('/api/v1/ready', async (_, res) => {
    try {
      if (mongoose.connection.readyState !== 1 || await redis.ping() !== 'PONG') throw new Error('unavailable');
      const database = mongoose.connection.db;
      if (!database) throw new Error('unavailable');
      await database.command({ ping: 1 }, { timeoutMS: 2000 });
      respond(res, { status: 'ready', database: 'connected', redis: 'connected' });
    } catch { throw new HttpError(503, 'NOT_READY', 'Data services are unavailable'); }
  });
  app.use(() => { throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found'); });
  const handle: express.ErrorRequestHandler = (error, _, res, next) => {
    if (res.headersSent) return next(error);
    const { status, message, code, details } = errorResponse(error);
    const requestId = res.get('X-Request-Id');
    if (status >= 500) logger.error({ requestId, code }, 'Portal request failed');
    res.status(status).json({ success: false, message, error: { code, details }, requestId });
  };
  app.use(handle);
  return app;
}
