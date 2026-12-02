const { randomBytes } = require('node:crypto');
const { pin, setup, isWeakPin, contracts, statusView, deviceView, mpinErrors } = require('../dist/web/backend/src/mpin/contracts');
const { loadMpinConfig, hashPin, verifyPin, generateTrustedToken, hashTrustedToken } = require('../dist/web/backend/src/mpin/security');
const { mpinCredentialSchema, mpinTrustedBrowserSchema } = require('../dist/web/backend/src/mpin/models');

test('accepts six digits and preserves leading zeros', () => {
  expect(pin.parse('038425')).toBe('038425');
});
test.each(['12345', '1234567', 'abc123', 123456, ' 123456'])('rejects malformed input %#', value => {
  expect(pin.safeParse(value).success).toBe(false);
});
test.each(['111111', '123456', '098765', '012345', '121212', '123123', '159753'])('rejects weak pattern %#', value => {
  expect(isWeakPin(value)).toBe(true);
  expect(setup.safeParse({ pin: value, confirmation: value }).success).toBe(false);
});
test('rejects mismatched confirmations and additional fields', () => {
  expect(setup.safeParse({ pin: '038425', confirmation: '038426' }).success).toBe(false);
  expect(setup.safeParse({ pin: '038425', confirmation: '038425', trusted: true }).success).toBe(false);
});
test('hashes with unique salts and verifies only the matching PIN and pepper', async () => {
  const pepper = randomBytes(32).toString('hex');
  const one = await hashPin('038425', pepper);
  const two = await hashPin('038425', pepper);
  expect(one.salt).not.toBe(two.salt);
  expect(one.digest).not.toBe(two.digest);
  expect(one.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(await verifyPin('038425', one, pepper)).toBe(true);
  expect(await verifyPin('038426', one, pepper)).toBe(false);
  expect(await verifyPin('038425', one, randomBytes(32).toString('hex'))).toBe(false);
  expect(await verifyPin('038425', { ...one, digest: 'corrupt' }, pepper)).toBe(false);
}, 20000);
test('creates unique canonical trusted tokens and stable domain-separated hashes', () => {
  const first = generateTrustedToken();
  const second = generateTrustedToken();
  expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(first).not.toBe(second);
  expect(hashTrustedToken(first)).toEqual(hashTrustedToken(first));
  expect(hashTrustedToken(first)).not.toEqual(hashTrustedToken(second));
  expect(hashTrustedToken(first)).not.toEqual(first);
  expect(() => hashTrustedToken('x'.repeat(43))).toThrow('Invalid browser credential');
});
test('disabled by default and unavailable on production, hosted, and nonloopback environments', () => {
  const pepper = randomBytes(32).toString('hex');
  expect(loadMpinConfig({})).toMatchObject({ enabled: false, maxFailedAttempts: 5, lockoutMinutes: 15, trustedDeviceTtlDays: 30 });
  expect(loadMpinConfig({ MPIN_ENABLED: 'true', NODE_ENV: 'test', MPIN_PEPPER_SECRET: pepper }).enabled).toBe(true);
  for (const env of [{ NODE_ENV: 'production' }, { VERCEL: '1' }, { VERCEL_ENV: 'preview' }, { HOST: '0.0.0.0' }]) {
    expect(() => loadMpinConfig({ NODE_ENV: 'test', MPIN_ENABLED: 'true', MPIN_PEPPER_SECRET: pepper, ...env })).toThrow('unavailable');
  }
});
test('rejects invalid or unsafe settings without echoing secret values', () => {
  const secret = randomBytes(32).toString('hex');
  expect(() => loadMpinConfig({ MPIN_LOCKOUT_MINUTES: '1' })).toThrow(/^Invalid MPIN configuration$/);
  expect(() => loadMpinConfig({ MPIN_ENABLED: 'yes' })).toThrow(/^Invalid MPIN configuration$/);
  expect(() => loadMpinConfig({ NODE_ENV: 'test', MPIN_ENABLED: 'true' })).toThrow(/^Configure an independent MPIN_PEPPER_SECRET$/);
  expect(() => loadMpinConfig({ NODE_ENV: 'test', MPIN_ENABLED: 'true', MPIN_PEPPER_SECRET: secret,
    AUTH_HASH_SECRET: secret })).toThrow(/^Configure an independent MPIN_PEPPER_SECRET$/);
});
test('response allowlists and schema projections exclude credential secrets', () => {
  expect(statusView.parse({ available: true, enabled: false, requiresRecentOtp: true, lastChangedAt: null,
    lastUsedAt: null, pin: 'private', digest: 'private' })).not.toHaveProperty('digest');
  expect(deviceView.parse({ id: 'fixture', name: 'Browser', expiresAt: '2030-01-01T00:00:00Z', lastUsedAt: null,
    createdAt: '2029-01-01T00:00:00Z', tokenDigest: 'private' })).not.toHaveProperty('tokenDigest');
  expect(mpinCredentialSchema.path('digest').options.select).toBe(false);
  expect(mpinTrustedBrowserSchema.path('tokenDigest').options.select).toBe(false);
  expect(mpinTrustedBrowserSchema.indexes()).toContainEqual([expect.objectContaining({ expiresAt: 1 }), expect.objectContaining({ expireAfterSeconds: 0 })]);
  expect(mpinErrors.denied).toEqual({ status: 401, code: 'UNAUTHORIZED', message: 'Unable to authenticate' });
  expect(Object.keys(contracts)).toHaveLength(11);
});

test('the existing Admin API exposes no MPIN route or trusted cookie', async () => {
  const { createApp } = require('../dist/web/backend/src/app');
  const { loadPortalConfig } = require('../dist/web/backend/src/config');
  const request = require('supertest');
  const config = loadPortalConfig({
    NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/test', REDIS_URL: 'redis://localhost',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    AUTH_HASH_SECRET: randomBytes(32).toString('hex'), OTP_HMAC_SECRET: randomBytes(32).toString('hex'),
    OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173',
  });
  const logger = require('pino')({ level: 'silent' });
  const app = createApp(config, { eval: async () => 1 }, { mode: 'local', send: async () => {} }, logger);
  const result = await request(app).post('/api/v1/auth/mpin/login').set('Origin', 'http://localhost:5173')
    .set('X-MyEgate-Portal', '1').send({}).expect(404);
  expect(result.headers['set-cookie']).toBeUndefined();
});
