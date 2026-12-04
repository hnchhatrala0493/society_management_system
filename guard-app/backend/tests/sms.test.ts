import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { OtpChallenge } from '../src/models/guard';
import { createServices } from '../src/services';
import { fast2smsPayload, sendOtpSms, type Fast2SmsConfig } from '../src/services/fast2sms.service';
import { Fast2SmsProvider } from '../src/services/otp-provider';
import { createSociety, device, OTP, setupApp, teardown, uniqueMobile } from './helpers';

const config: Fast2SmsConfig = { apiUrl: 'https://www.fast2sms.com/dev/bulkV2', apiKey: 'test-key-not-real', route: 'q', expiryMinutes: 5, timeoutMs: 1000 };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fetcher = (respond: () => Response | Promise<Response>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return respond(); }) as unknown as typeof fetch;
  return { fn, calls };
};
const code = async (promise: Promise<unknown>) => { try { await promise; return 'OK'; } catch (error) { return (error as { code?: string }).code; } };

describe('Fast2SMS service (provider mocked: no real SMS is sent)', () => {
  test('Quick SMS route: POSTs to the configured URL with the key in Authorization and the 10-digit number', async () => {
    const mock = fetcher(() => reply(200, { return: true, request_id: 'x', message: ['SMS sent successfully.'] }));
    await sendOtpSms(config, '+918780870844', '482913', mock.fn);
    expect(mock.calls).toHaveLength(1);
    const { url, init } = mock.calls[0]!;
    expect(url).toBe(config.apiUrl);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('test-key-not-real');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ route: 'q', numbers: '8780870844' });
    expect(body.message).toContain('482913');
  });

  test('DLT route: approved sender ID, message ID and the OTP as the variable', () => {
    expect(fast2smsPayload({ ...config, route: 'dlt', senderId: 'MYEGTE', messageId: '171234' }, '8780870844', '482913'))
      .toEqual({ route: 'dlt', sender_id: 'MYEGTE', message: '171234', variables_values: '482913', numbers: '8780870844' });
  });

  test('maps provider failures to safe error codes', async () => {
    const cases: [() => Response, string][] = [
      [() => reply(401, { return: false }), 'SMS_PROVIDER_AUTH_FAILED'],
      [() => reply(200, { return: false, status_code: 412, message: 'Invalid Authentication' }), 'SMS_PROVIDER_AUTH_FAILED'],
      [() => reply(200, { return: false, status_code: 416, message: 'Low balance' }), 'SMS_BALANCE_LOW'],
      [() => reply(400, { return: false, status_code: 424, message: 'Invalid message ID' }), 'SMS_CONFIGURATION_ERROR'],
      [() => reply(500, { return: false }), 'OTP_DELIVERY_UNAVAILABLE'],
      [() => new Response('<html>gateway</html>', { status: 502 }), 'OTP_DELIVERY_UNAVAILABLE'],
    ];
    for (const [respond, expected] of cases) expect(await code(sendOtpSms(config, '+918780870844', '111111', fetcher(respond).fn))).toBe(expected);
  });

  test('times out and refuses non-Indian numbers without calling the provider', async () => {
    const slow = (async (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })));
    })) as unknown as typeof fetch;
    expect(await code(sendOtpSms({ ...config, timeoutMs: 50 }, '+918780870844', '111111', slow))).toBe('SMS_PROVIDER_TIMEOUT');
    const mock = fetcher(() => reply(200, { return: true }));
    expect(await code(sendOtpSms(config, '+14155550100', '111111', mock.fn))).toBe('INVALID_MOBILE');
    expect(mock.calls).toHaveLength(0);
  });

  test('errors never contain the key or the OTP', async () => {
    try {
      await sendOtpSms(config, '+918780870844', '654321', fetcher(() => reply(200, { return: false, status_code: 412 })).fn);
    } catch (error) {
      expect(JSON.stringify({ message: (error as Error).message, ...(error as object) })).not.toMatch(/test-key-not-real|654321/);
    }
  });
});

describe('Fast2SMS configuration', () => {
  const base = { ...process.env, OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'k'.repeat(40) };
  test('uses SMS_OTP_API_URL as configured and reads FAST2SMS_API_KEY', () => {
    const env = loadEnv(base);
    expect(env.SMS_OTP_API_URL).toBe('https://www.fast2sms.com/dev/bulkV2');
    expect(env.OTP_PROVIDER_API_KEY).toBe('k'.repeat(40));
    expect(env.FAST2SMS_ROUTE).toBe('q');
    expect(loadEnv({ ...base, OTP_EXPIRY_SECONDS: '300' }).OTP_EXPIRY_MINUTES).toBe(5);
  });
  test('refuses a missing key, a non-HTTPS endpoint and an incomplete DLT setup', () => {
    expect(() => loadEnv({ ...base, FAST2SMS_API_KEY: '' })).toThrow(/OTP_PROVIDER_API_KEY/);
    expect(() => loadEnv({ ...base, SMS_OTP_API_URL: 'http://www.fast2sms.com/dev/bulkV2' })).toThrow(/SMS_OTP_API_URL/);
    expect(() => loadEnv({ ...base, SMS_OTP_API_URL: 'https://example.com/sms' })).toThrow(/SMS_OTP_API_URL/);
    expect(() => loadEnv({ ...base, FAST2SMS_ROUTE: 'dlt' })).toThrow(/FAST2SMS_SENDER_ID/);
    expect(loadEnv({ ...base, FAST2SMS_ROUTE: 'dlt', FAST2SMS_SENDER_ID: 'MYEGTE', FAST2SMS_MESSAGE_ID: '171234' }).FAST2SMS_ROUTE).toBe('dlt');
  });
});

describe('send-otp with the Fast2SMS provider (provider mocked)', () => {
  let ctx: Awaited<ReturnType<typeof setupApp>>;
  beforeAll(async () => { ctx = await setupApp(); });
  afterAll(teardown);
  beforeEach(async () => { await mongoose.connection.collection('guardratelimits').deleteMany({}); });

  function appWith(respond: () => Response | Promise<Response>) {
    const mock = fetcher(respond);
    const services = createServices(ctx.env, { otpCode: () => OTP, otpProvider: new Fast2SmsProvider(config, mock.fn) });
    const app = createApp(ctx.env, services, { connect: async () => undefined, ready: async () => true }, createLogger('silent'));
    return { api: () => request(app), calls: mock.calls };
  }

  test('an active guard gets exactly one SMS, then signs in with that code', async () => {
    const society = await createSociety();
    const { api, calls } = appWith(() => reply(200, { return: true }));
    const sent = await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) });
    expect(sent.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0]!.init.body)).numbers).toBe(society.mobile.slice(3));
    expect(JSON.stringify(sent.body)).not.toContain(OTP);
    const verified = await api().post('/api/v1/guard/auth/verify-otp')
      .send({ mobileNumber: society.mobile.slice(3), challengeId: sent.body.data.challengeId, otp: OTP, device: device() });
    expect(verified.status).toBe(200);
  });

  test('a double tap sends one SMS; the duplicate gets OTP_COOLDOWN', async () => {
    const society = await createSociety();
    const { api, calls } = appWith(() => new Promise(resolve => setTimeout(() => resolve(reply(200, { return: true })), 150)));
    const [a, b] = await Promise.all([0, 1].map(() => api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) })));
    expect([a!.status, b!.status].sort()).toEqual([200, 429]);
    expect([a!.body, b!.body].find(body => !body.success).error.code).toBe('OTP_COOLDOWN');
    expect(calls).toHaveLength(1);
    expect(await OtpChallenge.countDocuments({ mobileNumber: society.mobile })).toBe(1);
  });

  test('a provider failure returns a safe 503 and leaves no usable challenge', async () => {
    const society = await createSociety();
    const { api } = appWith(() => reply(200, { return: false, status_code: 416 }));
    const failed = await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) });
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe('SMS_BALANCE_LOW');
    expect(await OtpChallenge.countDocuments({ mobileNumber: society.mobile })).toBe(0);
    // The guard can retry straight away (the lock was released and no cooldown started).
    const retry = appWith(() => reply(200, { return: true }));
    expect((await retry.api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) })).status).toBe(200);
  });

  test('resend sends a new SMS and the previous code stops working', async () => {
    const society = await createSociety();
    const codes = ['111111', '222222'];
    const mock = fetcher(() => reply(200, { return: true }));
    const services = createServices(ctx.env, { otpCode: () => codes.shift()!, otpProvider: new Fast2SmsProvider(config, mock.fn) });
    const api = () => request(createApp(ctx.env, services, { connect: async () => undefined, ready: async () => true }, createLogger('silent')));
    const { challengeId } = (await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) })).body.data;
    expect((await api().post('/api/v1/guard/auth/resend-otp').send({ challengeId })).body.error.code).toBe('OTP_COOLDOWN');
    await OtpChallenge.updateOne({ _id: challengeId }, { $set: { lastSentAt: new Date(Date.now() - 60_000) } });
    expect((await api().post('/api/v1/guard/auth/resend-otp').send({ challengeId })).status).toBe(200);
    expect(mock.calls).toHaveLength(2);
    expect((await api().post('/api/v1/guard/auth/verify-otp').send({ challengeId, otp: '111111' })).body.error.code).toBe('INVALID_OTP');
    expect((await api().post('/api/v1/guard/auth/verify-otp').send({ challengeId, otp: '222222' })).status).toBe(200);
  });

  test('unknown numbers never reach the provider', async () => {
    const { api, calls } = appWith(() => reply(200, { return: true }));
    expect((await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: uniqueMobile().slice(3) })).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  test('the hourly per-number SMS limit applies', async () => {
    const society = await createSociety();
    const { api, calls } = appWith(() => reply(200, { return: true }));
    let last = 200;
    for (let i = 0; i <= ctx.env.OTP_SMS_HOURLY_LIMIT; i++) {
      await OtpChallenge.updateMany({ mobileNumber: society.mobile }, { $set: { lastSentAt: new Date(Date.now() - 60_000) } });
      last = (await api().post('/api/v1/guard/auth/send-otp').send({ mobileNumber: society.mobile.slice(3) })).status;
    }
    expect(last).toBe(429);
    expect(calls).toHaveLength(ctx.env.OTP_SMS_HOURLY_LIMIT);
  });
});
