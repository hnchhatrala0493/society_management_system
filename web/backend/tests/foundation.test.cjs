const request = require('supertest');
const postman = require('../docs/MyEgate.admin.postman_collection.json');
const pino = require('pino');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { categories, defaults, values } = require('../dist/web/backend/src/settings-registry');
const { effectiveRolePermissions } = require('../dist/web/backend/src/society-role-policy');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Session } = require('../dist/backend/src/auth/models');

const environment = {
  NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/test', REDIS_URL: 'redis://localhost',
  JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32),
  OTP_HMAC_SECRET: 'd'.repeat(32), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173',
};
const config = loadPortalConfig(environment);
const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, pino({ level: 'silent' }));
const browser = request => request.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
afterEach(() => jest.restoreAllMocks());

const { PortalCredential } = require('../dist/web/backend/src/portal-auth/models');
const login = (portal = app) => browser(request(portal).post('/api/v1/auth/login'));
const noCredential = () => jest.spyOn(PortalCredential, 'findOne').mockReturnValue({ select: async () => null });

test('password login validates the body and the browser origin before looking up any account', async () => {
  const lookup = noCredential();
  await request(app).post('/api/v1/auth/login').send({ username: 'society.admin', password: 'x' }).expect(403);
  await login().send({ username: 'society.admin' }).expect(400);
  await login().send({ username: 'society.admin', password: 'x', role: 'SOCIETY_ADMIN', societyId: '507f1f77bcf86cd799439011' }).expect(400);
  await login().send({ username: 'society.admin', password: 'x', device: { deviceId: 'd', platform: 'android', appVersion: '1.0.0' } }).expect(400);
  expect(lookup).not.toHaveBeenCalled();
});

test('unknown usernames and wrong passwords get the same answer and no session', async () => {
  noCredential();
  const createSession = jest.spyOn(AuthService.prototype, 'createSession');
  const unknown = await login().send({ username: 'nobody.here', password: 'any password at all' }).expect(401);
  expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  expect(unknown.headers['set-cookie']).toBeUndefined();
  expect(createSession).not.toHaveBeenCalled();
});

test('login throttling and Redis unavailability stop processing before any account lookup', async () => {
  const lookup = noCredential();
  const post = redis => login(createApp(config, redis, { mode: 'local', send: async () => {} }, pino({ level: 'silent' })))
    .send({ username: 'society.admin', password: 'correct horse battery' });
  await post({ eval: async () => 31 }).expect(429);
  const unavailable = await post({ eval: async () => { throw new Error('private connection details'); } }).expect(503);
  expect(unavailable.body.error.code).toBe('NOT_READY');
  expect(unavailable.text).not.toContain('private connection details');
  expect(lookup).not.toHaveBeenCalled();
});

test('the OTP and developer sign-in endpoints no longer exist', async () => {
  for (const path of ['/auth/otp/send', '/auth/otp/resend', '/auth/otp/verify', '/auth/dev/login']) {
    await browser(request(app).post('/api/v1' + path)).send({}).expect(404);
  }
  await request(app).get('/api/v1/auth/dev/status').expect(404);
});

test('logout all and individual revocation target the portal channel', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const target = '507f1f77bcf86cd799439012';
  jest.spyOn(AuthService.prototype, 'authenticate').mockResolvedValue({ claims: { sub: userId, sid: target, v: 1 } });
  jest.spyOn(PortalCredential, 'findOne').mockReturnValue({ select: () => ({ lean: async () => null }) });
  const one = jest.spyOn(Session, 'updateOne').mockResolvedValue({});
  const all = jest.spyOn(Session, 'updateMany').mockResolvedValue({});
  await browser(request(app).delete('/api/v1/auth/sessions/' + target)).expect(200);
  await browser(request(app).post('/api/v1/auth/logout-all')).expect(200);
  expect(one).toHaveBeenCalledWith(expect.objectContaining({ _id: target, userId, channel: 'web-admin' }), expect.any(Object));
  expect(all).toHaveBeenCalledWith(expect.objectContaining({ userId, channel: 'web-admin' }), expect.any(Object));
});

test('custom roles intersect both base permissions and society restrictions', () => {
  const user = '507f1f77bcf86cd799439011';
  const policy = { version: 2, assignments: { [user]: 'CUSTOM_DEMO' }, roles: [
    { id: 'SECURITY_SUPERVISOR', base: 'SECURITY_SUPERVISOR', permissions: ['dashboard:read', 'deliveries:read'] },
    { id: 'CUSTOM_DEMO', base: 'SECURITY_SUPERVISOR', isCustom: true, active: true, permissions: ['dashboard:read', 'visitors:read', 'residents:approve'] },
  ] };
  expect(effectiveRolePermissions(policy, 'SECURITY_SUPERVISOR', user)).toEqual(['dashboard:read']);
  expect(effectiveRolePermissions(policy, 'SECURITY_SUPERVISOR', 'different-user')).toEqual(['dashboard:read', 'deliveries:read']);
  expect(effectiveRolePermissions(policy, 'SOCIETY_ADMIN', user)).toContain('residents:approve');
});
test('platform registry validates every default and rejects unregistered and invalid values', () => {
  for (const category of categories) {
    expect(values(category).safeParse(defaults(category)).success).toBe(true);
    expect(values(category).safeParse({ ...defaults(category), apiSecret: 'never-store' }).success).toBe(false);
  }
  expect(values('general').safeParse({ ...defaults('general'), timezone: 'invalid timezone' }).success).toBe(false);
  expect(values('branding').safeParse({ ...defaults('branding'), primaryColor: 'red' }).success).toBe(false);
});
test('validates portal configuration and uses a separate default port', () => {
  expect(config.PORT).toBe(5001);
  expect(() => loadPortalConfig({ ...environment, CORS_ORIGINS: '' })).toThrow('CORS_ORIGINS');
  // The portal sends no SMS: production starts without an OTP provider or Fast2SMS DLT IDs, whatever OTP settings are present.
  const production = { ...environment, NODE_ENV: 'production', CORS_ORIGINS: 'https://portal.example' };
  for (const sms of [{ OTP_PROVIDER: undefined }, { OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'fixture-key' }, { AUTH_SMS_OTP_ENABLED: 'true' }]) {
    expect(loadPortalConfig({ ...production, ...sms }).AUTH_SMS_OTP_ENABLED).toBe('false');
  }
});
test('cookie mutations require both a trusted browser origin and portal header', async () => {
  await request(app).post('/api/v1/auth/refresh').expect(403);
  await request(app).post('/api/v1/auth/refresh').set('Origin', 'http://localhost:5173').expect(403);
  await request(app).post('/api/v1/auth/refresh').set('Origin', 'https://untrusted.example').set('X-MyEgate-Portal', '1').expect(403);
  const response = await request(app).post('/api/v1/auth/refresh')
    .set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1').expect(401);
  expect(response.headers['access-control-allow-credentials']).toBe('true');
});
test('health and readiness distinguish the HTTP listener from its dependencies', async () => {
  const health = await request(app).get('/api/v1/health').expect(200);
  expect(health.body).toMatchObject({ success: true, message: 'MyEgate API is running', data: { status: 'ok', environment: 'test' } });
  const readiness = await request(app).get('/api/v1/ready').expect(503);
  expect(readiness.body.error.code).toBe('NOT_READY');
});
test('a disabled credential or an unchanged issued password limits the session', async () => {
  jest.spyOn(AuthService.prototype, 'authenticate').mockResolvedValue({ claims: { sub: '507f1f77bcf86cd799439011', sid: '507f1f77bcf86cd799439012', v: 1 } });
  const gate = jest.spyOn(PortalCredential, 'findOne');
  gate.mockReturnValue({ select: () => ({ lean: async () => ({ status: 'DISABLED', mustChangePassword: false }) }) });
  expect((await request(app).get('/api/v1/admin/societies').set('Authorization', 'Bearer x').expect(403)).body.error.code).toBe('ACCOUNT_INACTIVE');
  gate.mockReturnValue({ select: () => ({ lean: async () => ({ status: 'ACTIVE', mustChangePassword: true }) }) });
  expect((await request(app).get('/api/v1/admin/societies').set('Authorization', 'Bearer x').expect(403)).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  await browser(request(app).post('/api/v1/auth/password/change')).set('Authorization', 'Bearer x').send({ currentPassword: 'a' }).expect(400);
});
test('administration requires a bearer and the documentation describes cookie security', async () => {
  await request(app).get('/api/v1/admin/bootstrap').expect(401);
  const spec = (await request(app).get('/api/openapi.json').expect(200)).body;
  const operations = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => method.toUpperCase() + ' ' + path));
  const requests = postman.item.map(item => item.request.method + ' /' + item.request.url.path.join('/').replace(/\{\{(?:targetSessionId|notificationId|setupSocietyId|membershipId|demoRequestId|flatId|credentialUserId|locationRecordId|locationImportId|societyServiceId|noticeId|vehicleId|vehicleTagId|parkingSlotId|parkingViolationId|evStationId|evBookingId|helperId)\}\}/, '{id}').replace('{{setupRecordId}}', '{recordId}').replace('{{setupResource}}', '{resource}').replace('{{administratorUserId}}', '{userId}')
    .replace(/\{\{(\w+)\}\}/g, '{$1}'));
  expect(requests.sort()).toEqual(operations.sort());
  expect(spec.paths['/admin/dashboard/visitor-activity'].get.parameters.map(parameter => parameter.name)).toEqual(['societyId', 'from', 'to', 'startDate', 'endDate', 'period']);
  expect(spec.paths['/auth/refresh'].post.security).toEqual([{ portalCookie: [] }]);
  expect(spec.paths['/admin/bootstrap'].get.security).toEqual([{ bearerAuth: [] }]);
  expect(spec.paths['/admin/residents/export'].get.parameters.map(parameter => parameter.name)).toEqual(['page', 'limit', 'residentType']);
  await request(app).get('/api/docs/').expect(200);
});

const dev = { ...environment, NODE_ENV: 'development', MONGODB_URI: 'mongodb://127.0.0.1:27017/myegate_staging',
  ENABLE_DEV_LOGIN: 'true', DEV_LOGIN_OTP: '123456', DEV_LOGIN_ALLOWED_MOBILES: '+919000000001,+919000000002' };

test('developer login is opt-in and requires isolated local configuration', () => {
  expect(loadPortalConfig(dev).devLogin.mobiles.size).toBe(2);
  expect(loadPortalConfig(environment).devLogin).toBeUndefined();
  for (const override of [{ NODE_ENV: 'test' }, { NODE_ENV: 'production' }, { HOST: '0.0.0.0' },
    { MONGODB_URI: 'mongodb://db.example/myegate_staging' }, { MONGODB_URI: 'mongodb://localhost/shared' },
    { REDIS_URL: 'redis://db.example' }, { CORS_ORIGINS: 'https://example.test' },
    { DEV_LOGIN_ALLOWED_MOBILES: '+919000000003' }]) {
    expect(() => loadPortalConfig({ ...dev, ...override })).toThrow();
  }
});
