// Resident App OTP login end to end with the real mock provider + dev inbox (no captured codes, no shortcuts).
const assert = require('node:assert/strict');
const { randomUUID, createHmac } = require('node:crypto');
const { describe, test, before, after } = require('node:test');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/app.js');
const { codeDelivery } = require('../dist/auth/delivery.js');
const { devOtpInbox } = require('../dist/auth/dev-inbox.js');
const { User, Session, Device } = require('../dist/auth/models.js');
const { testConfig } = require('./environment.cjs');

const enabled = Boolean(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL);

describe('OTP login through the mock provider and the dev inbox', { skip: !enabled, timeout: 60000 }, () => {
  let api; let redis; let config; const database = 'myegate_test_' + randomUUID().replaceAll('-', '');
  before(async () => {
    config = testConfig({ OTP_HMAC_SECRET: randomUUID(), OTP_DEV_INBOX: '1' });
    await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 4000, autoIndex: false });
    await Promise.all([User, Session, Device].map(model => model.createIndexes()));
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await redis.connect();
    api = request(createApp(config, redis, codeDelivery(config), async () => true, pino({ level: 'silent' })));
  });
  after(async () => {
    redis.disconnect();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const cooldown = mobile => redis.del('myegate:otp:v2:phone:' + createHmac('sha256', config.OTP_HMAC_SECRET)
    .update(JSON.stringify(['destination', mobile])).digest('hex') + ':cooldown');
  const device = () => ({ deviceId: 'device-' + randomUUID().slice(0, 8), platform: 'android', appVersion: '1.0.0' });
  const inboxCode = async () => (await api.get('/__dev/otp-inbox.json').expect(200)).body.data.items[0].code;

  test('the code is never in the API response; it is read from the inbox and works once', async () => {
    devOtpInbox.clear();
    const sent = await api.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876500011' }).expect(200);
    const code = await inboxCode();
    assert.match(code, /^\d{6}$/);
    assert.ok(!JSON.stringify(sent.body).includes(code));
    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await api.post('/api/v1/auth/otp/verify').send({ challengeId: sent.body.data.challengeId, otp: wrong, device: device() });
    assert.equal(bad.body.error.code, 'INVALID_OTP');
    const ok = await api.post('/api/v1/auth/otp/verify').send({ challengeId: sent.body.data.challengeId, otp: code, device: device() }).expect(200);
    assert.ok(ok.body.data.accessToken);
    const replay = await api.post('/api/v1/auth/otp/verify').send({ challengeId: sent.body.data.challengeId, otp: code, device: device() });
    assert.equal(replay.body.error.code, 'INVALID_OTP');
  });

  test('each send gets a new random code and the previous one stops working', async () => {
    devOtpInbox.clear();
    const first = await api.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876500022' }).expect(200);
    const firstCode = await inboxCode();
    await cooldown('+919876500022');
    const second = await api.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876500022' }).expect(200);
    const secondCode = await inboxCode();
    assert.equal((await api.get('/__dev/otp-inbox.json')).body.data.items.length, 2);
    const stale = await api.post('/api/v1/auth/otp/verify').send({ challengeId: first.body.data.challengeId, otp: firstCode, device: device() });
    assert.equal(stale.body.error.code, 'INVALID_OTP');
    await api.post('/api/v1/auth/otp/verify').send({ challengeId: second.body.data.challengeId, otp: secondCode, device: device() }).expect(200);
  });

  test('an expired challenge cannot be verified', async () => {
    devOtpInbox.clear();
    const sent = await api.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876500033' }).expect(200);
    const code = await inboxCode();
    // Let the challenge's Redis TTL run out (as it does after OTP_EXPIRY_SECONDS).
    await redis.pexpire('myegate:otp:v2:challenge:' + sent.body.data.challengeId, 1);
    await new Promise(resolve => setTimeout(resolve, 20));
    const expired = await api.post('/api/v1/auth/otp/verify').send({ challengeId: sent.body.data.challengeId, otp: code, device: device() });
    assert.equal(expired.body.error.code, 'INVALID_OTP');
  });
});
