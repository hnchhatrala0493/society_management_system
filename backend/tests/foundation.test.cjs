const request = require('supertest');
const { createHmac } = require('node:crypto');
const pino = require('pino');
const { default: vercelApp, createApp } = require('../dist/app.js');
const { loadConfig } = require('../dist/config.js');
const { sign, verify } = require('../dist/auth/tokens.js');
const { Challenges, generateOtp } = require('../dist/auth/challenges.js');
const { normalizeMobile } = require('../dist/auth/schemas.js');
const { codeDelivery } = require('../dist/auth/delivery.js');
const { testConfig } = require('./environment.cjs');
const postman = require('../docs/postman/MyEgate.postman_collection.json');

const config = testConfig();
const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, async () => false, pino({ level: 'silent' }));

test('the Vercel entry point is an Express app and production rejects the mock OTP provider', () => {
  expect(typeof vercelApp).toBe('function');
  expect(typeof vercelApp.listen).toBe('function');
  expect(() => loadConfig({
    VERCEL: '1', NODE_ENV: 'test', OTP_PROVIDER: 'mock',
    MONGODB_URI: 'mongodb://127.0.0.1/myegate_test', REDIS_URL: 'redis://127.0.0.1',
    JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'r'.repeat(32),
    AUTH_HASH_SECRET: 'h'.repeat(32), OTP_HMAC_SECRET: 'o'.repeat(32),
  })).toThrow('Invalid environment settings: OTP_PROVIDER (invalid)');
});

test('configuration errors say which settings are missing or invalid without echoing values', () => {
  const shortSecret = 'too-short-secret-value';
  let message = '';
  try {
    loadConfig({
      VERCEL: '1', MONGODB_URI: '"mongodb+srv://user:pass@cluster.example.net/db"', REDIS_URL: 'rediss://default:p@cache.example.net:6379',
      JWT_ACCESS_SECRET: shortSecret, AUTH_HASH_SECRET: 'h'.repeat(32), OTP_HMAC_SECRET: 'o'.repeat(32), OTP_PROVIDER: 'msg91',
      MSG91_AUTH_KEY: 'key', MSG91_TEMPLATE_ID: 'template',
    });
  } catch (error) { message = error.message; }
  expect(message).toBe('Invalid environment settings: MONGODB_URI (invalid), JWT_ACCESS_SECRET (invalid), JWT_REFRESH_SECRET (missing)');
  expect(message).not.toContain(shortSecret);
  expect(message).not.toContain('pass@');
});

test('health, readiness, request IDs and browser CORS use the configured contract', async () => {
  for (const path of ['/', '/api/health']) {
    await request(app).get(path).expect('Cache-Control', 'no-store').expect(200);
  }
  const healthy = await request(app).get('/api/v1/health').set('Origin', 'https://myegate.example').expect(200);
  expect(healthy.headers['access-control-allow-origin']).toBe('https://myegate.example');
  expect(healthy.headers['x-content-type-options']).toBe('nosniff');
  expect(healthy.headers['cache-control']).toBe('no-store');
  const unavailable = await request(app).get('/api/v1/ready').set('Origin', 'https://untrusted.example').expect(503);
  expect(unavailable.headers['access-control-allow-origin']).toBeUndefined();
  expect(unavailable.body.error.code).toBe('NOT_READY');
  expect(unavailable.body.requestId).toBe(unavailable.headers['x-request-id']);
});

test('mobile OTP does not access Redis or the SMS provider until data services connect', async () => {
  const redis = { eval: jest.fn() };
  const send = jest.fn();
  const connect = jest.fn().mockRejectedValue(new Error('private database connection details'));
  const api = request(createApp(config, redis, { mode: 'local', send }, async () => false, pino({ level: 'silent' }), connect));
  const response = await api.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876543210' }).expect(503);
  expect(response.body.error.code).toBe('NOT_READY');
  expect(response.text).not.toContain('private database connection details');
  expect(connect).toHaveBeenCalledTimes(1);
  expect(redis.eval).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('production security headers protect API responses and allow Swagger to boot', async () => {
  const config = testConfig({
    NODE_ENV: 'production', OTP_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'test-key', MSG91_TEMPLATE_ID: 'test-template',
  });
  const api = request(createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} },
    async () => false, pino({ level: 'silent' })));
  const health = await api.get('/api/health')
    .expect('X-Content-Type-Options', 'nosniff')
    .expect('X-Frame-Options', 'SAMEORIGIN')
    .expect('Referrer-Policy', 'no-referrer')
    .expect('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    .expect(200);
  expect(health.headers['content-security-policy']).toContain("script-src 'self';");
  expect(health.headers['content-security-policy']).toContain('upgrade-insecure-requests');
  // SEC-08: production hides the route map unless API_DOCS_PUBLIC=true.
  await api.get('/api/openapi.json').expect(404);
  await api.get('/api/docs/').expect(404);
  process.env.API_DOCS_PUBLIC = 'true';
  try {
    const published = request(createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, async () => false, pino({ level: 'silent' })));
    const docs = await published.get('/api/docs/').expect(200);
    expect(docs.headers['content-security-policy']).toContain("script-src 'self' 'unsafe-inline';");
    await published.get('/api/openapi.json').expect(200);
  } finally { delete process.env.API_DOCS_PUBLIC; }
  const local = await request(app).get('/api/health').expect(200);
  expect(local.headers['strict-transport-security']).toBeUndefined();
});

test('OTP request input rejects injected objects, retired fields, malformed JSON and oversized payloads', async () => {
  const path = '/api/v1/auth/otp/send';
  await request(app).post(path).send({ countryCode: '+91', mobileNumber: { $ne: null } }).expect(400);
  await request(app).post(path).send({ countryCode: '+91', mobileNumber: '9876543210', password: 'legacy' }).expect(400);
  await request(app).post(path).send({ countryCode: '+91', mobileNumber: '1234567890' }).expect(400);
  await request(app).post(path).type('json').send('{').expect(400);
  await request(app).post(path).send({ mobileNumber: 'a'.repeat(17000) }).expect(413);
  await request(app).post(path).type('text').send('abc').expect(415);
});

test('retired auth endpoints are absent and account endpoints require bearer authentication', async () => {
  for (const path of ['register', 'login', 'forgot-password', 'reset-password', 'change-password', 'registration-otp', 'email-otp', 'verify-email']) {
    await request(app).post('/api/v1/auth/' + path).send({}).expect(404);
  }
  await request(app).get('/api/v1/auth/me').expect(401);
  await request(app).delete('/api/v1/auth/sessions/' + '1'.repeat(24)).expect(401);
});

test('OpenAPI and Postman document the same operations and bearer requirements', async () => {
  const response = await request(app).get('/api/openapi.json').expect(200);
  const paths = response.body.paths;
  const operations = Object.entries(paths).flatMap(([path, definitions]) => Object.keys(definitions).map(method => method.toUpperCase() + ' ' + path));
  const requests = postman.item.map(item => item.request.method + ' /' + item.request.url.path.join('/').replace(/\{\{(?:targetSessionId|flatId)\}\}/, '{id}').replace(/:(\w+)/g, '{$1}'));
  expect(requests.sort()).toEqual(operations.sort());
  expect(paths['/auth/otp/send'].post.security).toEqual([]);
  expect(paths['/auth/sessions/{id}'].delete.security).toEqual([{ bearerAuth: [] }]);
  // Each Postman request authenticates exactly as its operation requires (no secured request without a bearer token).
  for (const item of postman.item) {
    const route = '/' + item.request.url.path.join('/').replace(/\{\{(?:targetSessionId|flatId)\}\}/, '{id}').replace(/:(\w+)/g, '{$1}');
    const secured = Boolean(paths[route]?.[item.request.method.toLowerCase()]?.security?.length);
    expect([item.request.method + ' ' + route, item.request.auth?.type]).toEqual([item.request.method + ' ' + route, secured ? 'bearer' : 'noauth']);
  }
  await request(app).get('/api/docs/').expect(200);
});

test('OTP generation produces six decimal digits and mobile input normalizes to E.164', () => {
  for (let index = 0; index < 30; index++) expect(generateOtp()).toMatch(/^\d{6}$/);
  expect(normalizeMobile({ countryCode: '+91', mobileNumber: '98765 43210' })).toBe('+919876543210');
  expect(() => normalizeMobile({ countryCode: '+44', mobileNumber: '2079460018' })).toThrow('valid mobile');
});

test('JWTs distinguish purpose, enforce expiry, and require independent keys', () => {
  const claims = { sub: '1'.repeat(24), sid: '2'.repeat(24), v: 0 };
  const token = sign(config, 'access', claims, 60);
  expect(verify(config, 'access', token)).toEqual(claims);
  expect(() => verify(config, 'refresh', token)).toThrow();
  expect(() => verify(config, 'access', sign(config, 'access', claims, -1))).toThrow();
  expect(() => testConfig({ OTP_HMAC_SECRET: 'r'.repeat(32) })).toThrow('OTP_HMAC_SECRET');
  expect(config.JWT_ACCESS_EXPIRES_IN).toBe(900);
});

test('selected provider requires its credentials and mock is restricted to local development or test', () => {
  expect(() => testConfig({ NODE_ENV: 'production' })).toThrow('OTP_PROVIDER');
  expect(() => testConfig({ NODE_ENV: 'development', HOST: '0.0.0.0' })).toThrow('OTP_PROVIDER');
  expect(() => testConfig({ OTP_PROVIDER: 'msg91' })).toThrow('MSG91_AUTH_KEY');
  expect(() => testConfig({ OTP_PROVIDER: 'twilio-verify' })).toThrow('TWILIO_ACCOUNT_SID');
  expect(codeDelivery(config).mode).toBe('local');
});

test('MSG91 adapter sends the chosen template variable and refuses unsuccessful provider responses', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch');
  try {
    const provider = codeDelivery(testConfig({ OTP_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'test-key', MSG91_TEMPLATE_ID: 'test-template' }));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ type: 'success' })));
    await provider.send('+919876543210', '012345');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://control.msg91.com/api/v5/flow');
    expect(JSON.parse(init.body)).toEqual({ template_id: 'test-template', recipients: [{ mobiles: '919876543210', OTP: '012345' }] });
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ type: 'error' })));
    await expect(provider.send('+919876543210', '012345')).rejects.toMatchObject({ status: 503 });
  } finally {
    fetch.mockRestore();
  }
});

test('Fast2SMS validates the selected DLT configuration and sends one recipient', async () => {
  const settings = { OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'fixture-key', FAST2SMS_ROUTE: 'dlt', FAST2SMS_SENDER_ID: 'VMSOTP', FAST2SMS_MESSAGE_ID: '12345' };
  expect(() => testConfig({ ...settings, FAST2SMS_API_URL: 'https://example.test' })).toThrow('FAST2SMS_API_URL');
  expect(() => testConfig({ ...settings, FAST2SMS_ROUTE: 'otp' })).toThrow('FAST2SMS_ROUTE');
  expect(testConfig({ OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'fixture-key' }).FAST2SMS_ROUTE).toBe('q');
  expect(() => testConfig({ ...settings, FAST2SMS_SENDER_ID: '' })).toThrow('FAST2SMS_SENDER_ID');
  expect(() => testConfig({ ...settings, FAST2SMS_MESSAGE_ID: '' })).toThrow('FAST2SMS_MESSAGE_ID');
  const provider = codeDelivery(testConfig(settings));
  const fetch = jest.spyOn(globalThis, 'fetch');
  try {
    await expect(provider.send('+919876543210,9876543211', '012345')).rejects.toMatchObject({ code: 'INVALID_MOBILE' });
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(Response.json({ return: true }));
    await provider.send('+919876543210', '012345');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://www.fast2sms.com/dev/bulkV2');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'fixture-key' } });
    expect(JSON.parse(init.body)).toEqual({
      route: 'dlt', sender_id: 'VMSOTP', message: 12345, variables_values: '012345', numbers: '9876543210',
    });
    for (const [status_code, code] of [[412, 'DELIVERY_CREDENTIALS_INVALID'], [416, 'DELIVERY_BALANCE_LOW'],
      ['425', 'DELIVERY_TEMPLATE_INVALID'], [500, 'DELIVERY_UNAVAILABLE']]) {
      fetch.mockResolvedValueOnce(Response.json({ return: false, status_code, message: 'private provider diagnostics' }));
      await expect(provider.send('+919876543210', '012345')).rejects.toMatchObject({ status: 503, code });
    }
    fetch.mockRejectedValueOnce(new DOMException('private provider diagnostics', 'TimeoutError'));
    await expect(provider.send('+919876543210', '012345')).rejects.toMatchObject({ status: 503, code: 'DELIVERY_TIMEOUT' });
  } finally {
    fetch.mockRestore();
  }
});

test('OTP verification rejects an expired challenge and consumes a valid proof once', async () => {
  const id = 'fixture-challenge';
  const otp = '012345';
  const mobile = '+919876543210';
  const proof = createHmac('sha256', config.OTP_HMAC_SECRET).update(JSON.stringify(['proof', id, otp])).digest('hex');
  const redis = {
    eval: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce([])
      .mockResolvedValueOnce(1).mockResolvedValueOnce([mobile, proof])
      .mockResolvedValueOnce(1).mockResolvedValueOnce([]),
    del: jest.fn().mockResolvedValueOnce(1),
  };
  const challenges = new Challenges(config, redis, { mode: 'local', send: async () => {} });
  await expect(challenges.verify('expired-fixture', otp, 'fixture-device')).rejects.toMatchObject({ code: 'INVALID_OTP' });
  await expect(challenges.verify(id, otp, 'fixture-device')).resolves.toBe(mobile);
  await expect(challenges.verify(id, otp, 'fixture-device')).rejects.toMatchObject({ code: 'INVALID_OTP' });
  expect(redis.del).toHaveBeenCalledTimes(1);
});

test('Twilio adapter uses the provider SID for checks and cancels an earlier verification', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch');
  const sid = 'VE' + '1'.repeat(32);
  try {
    const provider = codeDelivery(testConfig({
      OTP_PROVIDER: 'twilio-verify', TWILIO_ACCOUNT_SID: 'AC' + '2'.repeat(32),
      TWILIO_VERIFY_SERVICE_SID: 'VA' + '3'.repeat(32), TWILIO_AUTH_TOKEN: 'test-secret',
    }));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ sid, status: 'pending' })));
    await expect(provider.start('+919876543210')).resolves.toBe(sid);
    expect(fetch.mock.calls[0][1].body.get('To')).toBe('+919876543210');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'approved' })));
    await expect(provider.verify(sid, '012345')).resolves.toBe(true);
    expect(fetch.mock.calls[1][1].body.get('VerificationSid')).toBe(sid);
    fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(provider.verify(sid, '012345')).resolves.toBe(false);
    fetch.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await provider.cancel(sid);
    expect(fetch.mock.calls[3][1].body.get('Status')).toBe('canceled');
  } finally {
    fetch.mockRestore();
  }
});
