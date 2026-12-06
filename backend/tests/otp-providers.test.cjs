const express = require('express');
const request = require('supertest');
const { generateOtp } = require('../dist/auth/challenges.js');
const { codeDelivery } = require('../dist/auth/delivery.js');
const { DevOtpInbox, isLoopback, mountDevOtpInbox } = require('../dist/auth/dev-inbox.js');
const { loadConfig } = require('../dist/config.js');
const { testConfig } = require('./environment.cjs');

afterEach(() => jest.restoreAllMocks());

test('OTPs are random six-digit codes', () => {
  const codes = Array.from({ length: 500 }, generateOtp);
  for (const code of codes) expect(code).toMatch(/^\d{6}$/);
  expect(new Set(codes).size).toBeGreaterThan(490);
  expect(codes).not.toContain(undefined);
});

test('OTP_PROVIDER switches the provider; credentials are required for real ones', () => {
  expect(codeDelivery(testConfig()).mode).toBe('local');
  expect(codeDelivery(testConfig({ OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'fixture-key' })).mode).toBe('local');
  expect(codeDelivery(testConfig({ OTP_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'k', MSG91_TEMPLATE_ID: 't' })).mode).toBe('local');
  expect(codeDelivery(testConfig({ OTP_PROVIDER: 'twilio-verify', TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32),
    TWILIO_AUTH_TOKEN: 'x', TWILIO_VERIFY_SERVICE_SID: 'VA' + 'b'.repeat(32) })).mode).toBe('managed');
  expect(() => testConfig({ OTP_PROVIDER: 'fast2sms' })).toThrow('FAST2SMS_API_KEY');
  expect(() => testConfig({ OTP_PROVIDER: 'msg91' })).toThrow('MSG91_AUTH_KEY');
  expect(() => testConfig({ OTP_PROVIDER: 'sms-anything' })).toThrow('OTP_PROVIDER');
});

test('the selected real provider is called and the mock provider is not', async () => {
  const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ return: true }), { status: 200 }));
  const inbox = new DevOtpInbox();
  await codeDelivery(testConfig({ OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'fixture-key' }), 'Resident App', inbox).send('+919876543210', '123987');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe('https://www.fast2sms.com/dev/bulkV2');
  expect(inbox.list()).toEqual([]);
  fetch.mockClear();
  await codeDelivery(testConfig(), 'Resident App', inbox).send('+919876543210', '123987');
  expect(fetch).not.toHaveBeenCalled();
});

test('mock provider records codes in the dev inbox only when OTP_DEV_INBOX=1', async () => {
  const inbox = new DevOtpInbox();
  await codeDelivery(testConfig(), 'Resident App', inbox).send('+919876543210', '111222');
  expect(inbox.list()).toEqual([]);
  await codeDelivery(testConfig({ OTP_DEV_INBOX: '1' }), 'Admin Web', inbox).send('+919876543210', '333444');
  expect(inbox.list()).toEqual([expect.objectContaining({ app: 'Admin Web', code: '333444', mobileNumber: '+91******3210' })]);
});

test('dev inbox is refused in production and with real SMS providers', () => {
  expect(() => testConfig({ OTP_DEV_INBOX: '1', OTP_PROVIDER: 'fast2sms', FAST2SMS_API_KEY: 'fixture-key' })).toThrow('OTP_DEV_INBOX');
  expect(() => loadConfig({
    NODE_ENV: 'production', OTP_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'k', MSG91_TEMPLATE_ID: 't', OTP_DEV_INBOX: '1',
    MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net/myegate', REDIS_URL: 'redis://127.0.0.1', CORS_ORIGINS: 'https://myegate.example',
    JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'r'.repeat(32), AUTH_HASH_SECRET: 'h'.repeat(32), OTP_HMAC_SECRET: 'o'.repeat(32),
  })).toThrow('OTP_DEV_INBOX');
  // The mock provider itself stays refused in production.
  expect(() => loadConfig({
    NODE_ENV: 'production', OTP_PROVIDER: 'mock', MONGODB_URI: 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net/myegate', REDIS_URL: 'redis://127.0.0.1',
    JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'r'.repeat(32), AUTH_HASH_SECRET: 'h'.repeat(32), OTP_HMAC_SECRET: 'o'.repeat(32),
  })).toThrow('OTP_PROVIDER');
});

test('inbox entries expire with the OTP and the list is bounded', () => {
  let now = Date.parse('2026-12-04T10:00:00Z');
  const inbox = new DevOtpInbox(() => now);
  inbox.record('+919876543210', '123456', 'Guard App', 300);
  expect(inbox.list()).toHaveLength(1);
  now += 301_000;
  expect(inbox.list()).toHaveLength(0);
  for (let i = 0; i < 80; i++) inbox.record('+919876543210', String(100000 + i), 'Resident App', 300);
  expect(inbox.list()).toHaveLength(50);
  expect(inbox.list()[0].code).toBe('100079');
});

test('the inbox route answers loopback clients only, even with a forged X-Forwarded-For', async () => {
  const inbox = new DevOtpInbox();
  inbox.record('+919876543210', '654321', 'Resident App', 300);
  const local = express();
  mountDevOtpInbox(local, inbox);
  const json = await request(local).get('/__dev/otp-inbox.json').expect('Cache-Control', 'no-store').expect(200);
  expect(json.body.data.items[0]).toMatchObject({ code: '654321', mobileNumber: '+91******3210' });
  expect((await request(local).get('/__dev/otp-inbox').expect(200)).text).toContain('654321');

  const remote = express();
  remote.set('trust proxy', true);
  remote.use((req, _res, next) => { Object.defineProperty(req, 'socket', { value: { remoteAddress: '192.168.1.40' } }); next(); });
  mountDevOtpInbox(remote, inbox);
  const refused = await request(remote).get('/__dev/otp-inbox.json').set('X-Forwarded-For', '127.0.0.1').expect(404);
  expect(JSON.stringify(refused.body)).not.toContain('654321');
  expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
  expect(isLoopback('10.0.0.1')).toBe(false);
});
