const { randomUUID, createHmac } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/app.js');
const { Session, User, Device } = require('../dist/auth/models.js');
const { residentModels } = require('../dist/resident/models.js');
const { platformModels } = require('../dist/platform/models.js');
const { DeviceCredential, CredentialCode } = require('../dist/credentials/models.js');
const { locationModels } = require('../dist/locations/models.js');
const { dailyHelpModels } = require('../dist/daily-help/models.js');
const { vehicleModels } = require('../dist/vehicles/models.js');
const { billingModels } = require('../dist/billing/models.js');
const { eventModels } = require('../dist/events/models.js');
const { amenityModels } = require('../dist/amenities/models.js');
const { societySettingModels } = require('../dist/society-settings/models.js');
const { FamilyMember } = require('../dist/family/models.js');
const { ResidentMedia } = require('../dist/media.js');
const { testConfig } = require('./environment.cjs');

const enabled = Boolean(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL);

/** Boots the app against an isolated database with the mock OTP provider capturing codes in memory. */
async function startHarness(overrides = {}) {
  const config = testConfig({ OTP_HMAC_SECRET: randomUUID(), TRUST_PROXY_HOPS: '1', ...overrides });
  const database = 'myegate_test_' + randomUUID().replaceAll('-', '');
  await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 4000, autoIndex: false });
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000, maxRetriesPerRequest: 1 });
  await redis.connect();
  await Promise.all([User, Session, Device, DeviceCredential, CredentialCode, ...residentModels, ...platformModels, ...locationModels, ...vehicleModels, ...dailyHelpModels, ...billingModels, ...eventModels, ...amenityModels, ...societySettingModels, FamilyMember, ResidentMedia].map(model => model.createIndexes()));
  const codes = new Map();
  const app = createApp(config, redis, { mode: 'local', send: async (mobile, otp) => { codes.set(mobile, otp); } },
    async () => true, pino({ level: 'silent' }));
  const api = request(app);
  let counter = 0;
  const cooldown = mobile => redis.del('myegate:otp:v2:phone:' + createHmac('sha256', config.OTP_HMAC_SECRET)
    .update(JSON.stringify(['destination', mobile])).digest('hex') + ':cooldown');

  /** Full OTP login for a national number; returns the verify payload. */
  async function login(number) {
    const mobile = '+91' + number;
    await cooldown(mobile);
    const ip = '10.0.' + Math.floor(++counter / 250) + '.' + (counter % 250);
    const sent = await api.post('/api/v1/auth/otp/send').set('X-Forwarded-For', ip).send({ countryCode: '+91', mobileNumber: number }).expect(200);
    const device = { deviceId: 'device-' + number + '-' + counter, platform: 'android', appVersion: '1.0.0' };
    const verified = await api.post('/api/v1/auth/otp/verify').set('X-Forwarded-For', ip)
      .send({ challengeId: sent.body.data.challengeId, otp: codes.get(mobile), device }).expect(200);
    return verified.body.data;
  }
  /** Logs in and completes the profile in one step. */
  async function person(number, fullName) {
    const account = await login(number);
    await as(account).patch('/api/v1/profile/complete').send({ fullName }).expect(200);
    return account;
  }
  /** A request builder bound to an account's bearer token: as(account).get(path). */
  function as(account) {
    const bind = method => path => api[method](path).set('Authorization', 'Bearer ' + account.accessToken);
    return { get: bind('get'), post: bind('post'), put: bind('put'), patch: bind('patch'), delete: bind('delete') };
  }
  async function close() {
    redis.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
  return { api, app, config, redis, codes, login, person, as, close, cooldown };
}

module.exports = { enabled, startHarness };
