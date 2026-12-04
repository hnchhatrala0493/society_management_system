import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { createServices } from '../src/services';
import { devOtpInbox, DevOtpInbox, mountDevOtpInbox } from '../src/services/dev-inbox';
import { createOtpProvider, Fast2SmsProvider, MockOtpProvider, Msg91Provider } from '../src/services/otp-provider';
import { generateOtp } from '../src/utils/crypto';
import { createSociety, device, setupApp, teardown } from './helpers';

describe('OTP providers', () => {
  test('codes are random six-digit numbers', () => {
    const codes = Array.from({ length: 500 }, () => generateOtp());
    for (const code of codes) expect(code).toMatch(/^\d{6}$/);
    expect(new Set(codes).size).toBeGreaterThan(490);
  });

  test('OTP_PROVIDER switches between mock, Fast2SMS and MSG91 (central variable names accepted)', () => {
    expect(createOtpProvider(loadEnv({ ...process.env, OTP_PROVIDER: 'mock' }))).toBeInstanceOf(MockOtpProvider);
    expect(createOtpProvider(loadEnv({ ...process.env, OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'k'.repeat(30) }))).toBeInstanceOf(Fast2SmsProvider);
    const msg91 = loadEnv({ ...process.env, OTP_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'msg91-key', MSG91_TEMPLATE_ID: 'template-1' });
    expect(createOtpProvider(msg91)).toBeInstanceOf(Msg91Provider);
    expect(msg91.OTP_PROVIDER_TEMPLATE_ID).toBe('template-1');
    expect(() => loadEnv({ ...process.env, OTP_PROVIDER: 'msg91' })).toThrow(/OTP_PROVIDER_API_KEY/);
    expect(() => loadEnv({ ...process.env, OTP_PROVIDER: 'other' })).toThrow(/OTP_PROVIDER/);
  });

  test('the inbox and the mock provider are refused in production; the inbox needs the mock provider', () => {
    const production = { ...process.env, NODE_ENV: 'production', OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'k'.repeat(30) };
    expect(() => loadEnv({ ...production, OTP_DEV_INBOX: '1' })).toThrow(/OTP_DEV_INBOX/);
    expect(() => loadEnv({ ...production, OTP_PROVIDER: 'mock' })).toThrow(/OTP_PROVIDER/);
    expect(() => loadEnv({ ...process.env, OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'k'.repeat(30), OTP_DEV_INBOX: 'true' })).toThrow(/OTP_DEV_INBOX/);
  });

  test('the mock provider records codes only when the inbox is enabled', async () => {
    const inbox = new DevOtpInbox();
    await new MockOtpProvider().send('+919876543210', '111222');
    await new MockOtpProvider(inbox, 300).send('+919876543210', '333444');
    expect(inbox.list()).toEqual([expect.objectContaining({ app: 'Guard App', code: '333444', mobileNumber: '+91******3210' })]);
  });

  test('the inbox route serves loopback clients only, even with a forged X-Forwarded-For', async () => {
    const inbox = new DevOtpInbox();
    inbox.record('+919876543210', '654321', 'Guard App', 300);
    const local = express();
    mountDevOtpInbox(local, inbox);
    expect((await request(local).get('/__dev/otp-inbox.json').expect(200)).body.data.items[0].code).toBe('654321');
    const remote = express();
    remote.set('trust proxy', true);
    remote.use((req, _res, next) => { Object.defineProperty(req, 'socket', { value: { remoteAddress: '192.168.1.40' } }); next(); });
    mountDevOtpInbox(remote, inbox);
    const refused = await request(remote).get('/__dev/otp-inbox').set('X-Forwarded-For', '127.0.0.1');
    expect(refused.status).toBe(404);
    expect(refused.text).not.toContain('654321');
  });
});

describe('Guard sign-in through the dev inbox (mock provider, no fixed code)', () => {
  let ctx: Awaited<ReturnType<typeof setupApp>>;
  beforeAll(async () => { ctx = await setupApp(); });
  afterAll(teardown);

  test('the code is read from the inbox, never from the API; wrong and replayed codes fail (expiry: auth.test.ts)', async () => {
    const env = loadEnv({ ...process.env, OTP_DEV_INBOX: '1' });
    // No otpCode override: the real generator and the real mock provider are used.
    const services = createServices(env);
    const api = () => request(createApp(env, services, { connect: async () => undefined, ready: async () => true }, createLogger('silent')));
    const society = await createSociety();
    devOtpInbox.clear();
    const sent = await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) }).expect(200);
    const code = (await api().get('/__dev/otp-inbox.json').expect(200)).body.data.items[0].code as string;
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(sent.body)).not.toContain(code);
    const { challengeId } = sent.body.data;
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await api().post('/api/v1/guard/auth/verify-otp').send({ challengeId, otp: wrong, device: device() })).body.error.code).toBe('INVALID_OTP');
    expect((await api().post('/api/v1/guard/auth/verify-otp').send({ challengeId, otp: code, device: device() })).status).toBe(200);
    expect((await api().post('/api/v1/guard/auth/verify-otp').send({ challengeId, otp: code, device: device() })).body.error.code).toBe('INVALID_OTP');
  });

  test('the inbox route does not exist unless enabled', async () => {
    expect((await ctx.api().get('/__dev/otp-inbox.json')).status).toBe(404);
  });
});
