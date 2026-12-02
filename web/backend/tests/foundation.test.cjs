const request = require('supertest');
const postman = require('../docs/MyEgate.admin.postman_collection.json');
const pino = require('pino');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { categories, defaults, values } = require('../dist/web/backend/src/settings-registry');
const { effectiveRolePermissions } = require('../dist/web/backend/src/society-role-policy');

const environment = {
  NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/test', REDIS_URL: 'redis://localhost',
  JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32),
  OTP_HMAC_SECRET: 'd'.repeat(32), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173',
};
const config = loadPortalConfig(environment);
const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, pino({ level: 'silent' }));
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
test('administration requires a bearer and the documentation describes cookie security', async () => {
  await request(app).get('/api/v1/admin/bootstrap').expect(401);
  const spec = (await request(app).get('/api/openapi.json').expect(200)).body;
  const operations = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => method.toUpperCase() + ' ' + path));
  const requests = postman.item.map(item => item.request.method + ' /' + item.request.url.path.join('/').replace(/\{\{(?:targetSessionId|notificationId|setupSocietyId|membershipId)\}\}/, '{id}').replace('{{setupRecordId}}', '{recordId}').replace('{{setupResource}}', '{resource}').replace('{{administratorUserId}}', '{userId}'));
  expect(requests.sort()).toEqual(operations.sort());
  expect(spec.paths['/admin/dashboard/visitor-activity'].get.parameters.map(parameter => parameter.name)).toEqual(['societyId', 'from', 'to', 'startDate', 'endDate', 'period']);
  expect(spec.paths['/auth/refresh'].post.security).toEqual([{ portalCookie: [] }]);
  expect(spec.paths['/admin/bootstrap'].get.security).toEqual([{ bearerAuth: [] }]);
  expect(spec.paths['/admin/residents/export'].get.parameters.map(parameter => parameter.name)).toEqual(['page', 'limit', 'residentType']);
  await request(app).get('/api/docs/').expect(200);
});

const dev = { ...environment, NODE_ENV: 'development', MONGODB_URI: 'mongodb://127.0.0.1:27017/myegate_admin_dev',
  ENABLE_DEV_LOGIN: 'true', DEV_LOGIN_OTP: '123456', DEV_LOGIN_ALLOWED_MOBILES: '+919000000001,+919000000002' };

test('developer login is opt-in and requires isolated local configuration', () => {
  expect(loadPortalConfig(dev).devLogin.mobiles.size).toBe(2);
  expect(loadPortalConfig(environment).devLogin).toBeUndefined();
  for (const override of [{ NODE_ENV: 'test' }, { NODE_ENV: 'production' }, { HOST: '0.0.0.0' },
    { MONGODB_URI: 'mongodb://db.example/myegate_admin_dev' }, { MONGODB_URI: 'mongodb://localhost/shared' },
    { REDIS_URL: 'redis://db.example' }, { CORS_ORIGINS: 'https://example.test' },
    { DEV_LOGIN_ALLOWED_MOBILES: '+919000000003' }]) {
    expect(() => loadPortalConfig({ ...dev, ...override })).toThrow();
  }
});

test('developer route checks inputs, origin, allowlist and OTP before issuing credentials', async () => {
  const redis = { eval: jest.fn(async () => 1) };
  const portal = request(createApp(loadPortalConfig(dev), redis, { mode: 'local', send: async () => {} }, pino({ level: 'silent' })));
  expect((await portal.get('/api/v1/auth/dev/status').expect(200)).body.data).toEqual({ enabled: true });
  const path = '/api/v1/auth/dev/login';
  const post = () => portal.post(path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  await portal.post(path).send({}).expect(403);
  await post().send({ mobileNumber: 'invalid', otp: '123456' }).expect(400);
  await post().send({ mobileNumber: '+919000000001', otp: '123456', role: 'SUPER_ADMIN' }).expect(400);
  await post().send({ mobileNumber: '+919000000001', otp: '999999' }).expect(401);
  await post().send({ mobileNumber: '+919000000003', otp: '123456' }).expect(401);
  await post().send({ mobileNumber: '+919000000009', otp: '123456' }).expect(401);
  const offline = await post().send({ mobileNumber: '+919000000001', otp: '123456' }).expect(503);
  expect(offline.headers['set-cookie']).toBeUndefined();
  expect(redis.eval).toHaveBeenCalled();
  redis.eval.mockResolvedValueOnce(11);
  await post().send({ mobileNumber: '+919000000001', otp: '999999' }).expect(429);
  await request(app).post(path).send({}).expect(404);
  const production = createApp(loadPortalConfig({ ...environment, NODE_ENV: 'production', CORS_ORIGINS: 'https://portal.example',
    OTP_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'test', MSG91_TEMPLATE_ID: 'test' }), redis,
    { mode: 'local', send: async () => {} }, pino({ level: 'silent' }));
  await request(production).post(path).send({}).expect(404);
});

test('production OTP verification defers to the configured provider', async () => {
  const provider = { mode: 'managed', verify: jest.fn(async () => false) };
  const proof = 'VE' + 'a'.repeat(32);
  const redis = { eval: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1)
    .mockResolvedValueOnce(['+919000000001', proof]) };
  const production = createApp(loadPortalConfig({ ...environment, NODE_ENV: 'production', CORS_ORIGINS: 'https://portal.example',
    OTP_PROVIDER: 'twilio-verify', TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32), TWILIO_VERIFY_SERVICE_SID: 'VA' + 'b'.repeat(32),
    TWILIO_AUTH_TOKEN: 'test' }), redis, provider, pino({ level: 'silent' }));
  const result = await request(production).post('/api/v1/auth/otp/verify').set('Origin', 'https://portal.example')
    .set('X-MyEgate-Portal', '1').send({ challengeId: '29549e15-2a06-454b-9e6a-48af69b4dea3', otp: '123456',
      device: { deviceId: 'test-device', platform: 'web', appVersion: '1.0.0' } }).expect(400);
  expect(result.body.error.code).toBe('INVALID_OTP');
  expect(result.headers['set-cookie']).toBeUndefined();
  expect(provider.verify).toHaveBeenCalledWith(proof, '123456');
});
