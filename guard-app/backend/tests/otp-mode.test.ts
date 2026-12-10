import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { createServices } from '../src/services';
import { createGuard, createSociety, device, setupApp, teardown } from './helpers';

const DEV = { NODE_ENV: 'development', OTP_MODE: 'development', DEV_OTP: '123456', OTP_PROVIDER: 'mock' };

describe('OTP_MODE configuration', () => {
  test('development mode maps to the allowlisted fixed OTP and accepts bare 10-digit numbers', () => {
    const env = loadEnv({ ...process.env, ...DEV, DEV_OTP_ALLOWED_MOBILES: '8780870844, +919000000001' });
    expect(env).toMatchObject({ OTP_MODE: 'development', DEMO_MODE: true, DEMO_OTP_ENABLED: true, DEMO_OTP: '123456', OTP_PROVIDER: 'mock' });
    expect(env.DEMO_OTP_ALLOWLIST).toEqual(['+918780870844', '+919000000001']);
  });
  test('development mode is refused in production, with a real SMS provider, or without a code or test accounts', () => {
    const allow = { DEV_OTP_ALLOWED_MOBILES: '8780870844' };
    expect(() => loadEnv({ ...process.env, ...DEV, ...allow, NODE_ENV: 'production' })).toThrow(/OTP_MODE/);
    expect(() => loadEnv({ ...process.env, ...DEV, ...allow, OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'k'.repeat(30) })).toThrow(/OTP_PROVIDER/);
    expect(() => loadEnv({ ...process.env, ...DEV, ...allow, DEV_OTP: '' })).toThrow(/DEV_OTP|DEMO_OTP/);
    expect(() => loadEnv({ ...process.env, ...DEV })).toThrow(/DEV_OTP_ALLOWED_MOBILES|DEMO_OTP_ALLOWLIST/);
  });
  test('fixed OTPs are refused on hosted or staging environments even with NODE_ENV=development', () => {
    const allow = { DEV_OTP_ALLOWED_MOBILES: '8780870844' };
    for (const marker of [{ APP_ENV: 'staging' }, { DEPLOY_ENV: 'production' }, { VERCEL: '1' }, { RENDER: 'true' }, { K_SERVICE: 'guard-api' }]) {
      expect(() => loadEnv({ ...process.env, ...DEV, ...allow, ...marker })).toThrow(/OTP_MODE/);
    }
    expect(() => loadEnv({ ...process.env, NODE_ENV: 'development', DEMO_MODE: '1', DEMO_OTP_ENABLED: '1', DEMO_OTP: '123456',
      DEMO_OTP_ALLOWLIST: '+919000000001', APP_ENV: 'staging' })).toThrow(/OTP_MODE/);
    // Several explicitly listed local test accounts are fine on a developer machine.
    expect(loadEnv({ ...process.env, ...DEV, DEV_OTP_ALLOWED_MOBILES: '8780870844,9000000001,+919000000002' }).DEMO_OTP_ALLOWLIST).toHaveLength(3);
  });
  test('SEC-03: a fixed OTP is refused on a network-reachable server that uses a remote database', () => {
    const local = { ...process.env, ...DEV, DEV_OTP_ALLOWED_MOBILES: '8780870844' };
    const atlas = 'mongodb+srv://fictional:fictional@cluster0.example.mongodb.net/myegate_staging';
    expect(() => loadEnv({ ...local, HOST: '0.0.0.0', MONGODB_URI: atlas })).toThrow(/OTP_MODE/);
    expect(() => loadEnv({ ...local, HOST: '0.0.0.0', MONGODB_URI: 'mongodb://127.0.0.1:27017,db.example.com:27017/x' })).toThrow(/OTP_MODE/);
    // Either side local is fine: the server is unreachable from the network, or the database holds only local data.
    expect(loadEnv({ ...local, HOST: '127.0.0.1', MONGODB_URI: atlas }).OTP_MODE).toBe('development');
    expect(loadEnv({ ...local, HOST: '0.0.0.0', MONGODB_URI: 'mongodb://localhost:27017/myegate_dev' }).OTP_MODE).toBe('development');
    // Live OTP on a reachable server with a remote database is the normal phone-testing setup.
    expect(loadEnv({ ...process.env, NODE_ENV: 'development', HOST: '0.0.0.0', MONGODB_URI: atlas, OTP_PROVIDER: 'fast2sms',
      FAST2SMS_API_KEY: 'k'.repeat(30) }).OTP_MODE).toBe('live');
  });

  test('live production needs a real provider and never falls back to a fixed code', () => {
    const production = { ...process.env, NODE_ENV: 'production', OTP_MODE: 'live' };
    expect(() => loadEnv({ ...production, OTP_PROVIDER: '' })).toThrow(/OTP_PROVIDER/);
    expect(() => loadEnv({ ...production, OTP_PROVIDER: 'mock' })).toThrow(/OTP_PROVIDER/);
    const env = loadEnv({ ...production, OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'k'.repeat(30) });
    expect(env).toMatchObject({ OTP_MODE: 'live', DEMO_MODE: false, DEMO_OTP_ENABLED: false });
  });
});

describe('sign-in in development OTP mode', () => {

  beforeAll(async () => { await setupApp(); });
  afterAll(teardown);

  test('123456 works for an allowlisted, eligible test guard only; eligibility checks still apply', async () => {
    const society = await createSociety();
    const other = await createGuard(society.society._id, society.gate._id);
    const inactive = await createGuard(society.society._id, society.gate._id, { status: 'INACTIVE' });
    const env = loadEnv({ ...process.env, ...DEV, NODE_ENV: 'test', DEV_OTP_ALLOWED_MOBILES: [society.mobile, inactive.mobile].join(',') });
    // No code override: real random generator for everyone outside the allowlist.
    const api = () => request(createApp(env, createServices(env), { connect: async () => undefined, ready: async () => true }, createLogger('silent')));
    const sent = await api().post('/api/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) }).expect(200);
    expect(JSON.stringify(sent.body)).not.toContain('123456');
    const wrong = await api().post('/api/guard/auth/verify-otp').send({ challengeId: sent.body.data.challengeId, otp: '654321', mobileNumber: society.mobile.slice(3), device: device() });
    expect(wrong.body.error.code).toBe('INVALID_OTP');
    const ok = await api().post('/api/guard/auth/verify-otp').send({ challengeId: sent.body.data.challengeId, otp: '123456', mobileNumber: society.mobile.slice(3), device: device() });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ nextAction: 'DASHBOARD', guard: { gate: { name: 'Main Gate' } } });
    // Not allowlisted: no SMS exists in development mode, so the setup error is explicit (no undeliverable random code).
    const otherSent = await api().post('/api/guard/auth/send-otp').send({ mobileNumber: other.mobile.slice(3) });
    expect(otherSent.status).toBe(503);
    expect(otherSent.body.error.code).toBe('OTP_DELIVERY_NOT_CONFIGURED');
    expect(JSON.stringify(otherSent.body)).not.toMatch(/challengeId|123456/);
    // Allowlisted but inactive: refused before any code exists.
    expect((await api().post('/api/guard/auth/send-otp').send({ mobileNumber: inactive.mobile.slice(3) })).body.error.code).toBe('GUARD_NOT_AUTHORIZED');
  });
});
