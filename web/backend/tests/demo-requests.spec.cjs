const assert = require('node:assert/strict');
const { test, before, after, describe, beforeEach } = require('node:test');
const { randomBytes, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { User, Session } = require('../dist/backend/src/auth/models');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { DemoRequest } = require('../dist/web/backend/src/demo-requests');
const { PlatformSetting } = require('../dist/web/backend/src/settings-service');
const { AuditLog } = require('../dist/web/backend/src/setup/models');

/*
 * Demo request API against a disposable MongoDB database and Redis.
 * Run with TEST_MONGODB_URI and TEST_REDIS_URL pointing at test-only services. Fictional data only.
 */
describe('Demo requests', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173', TRUST_PROXY_HOPS: '1', EMAIL_PROVIDER: 'log', DEMO_NOTIFICATION_EMAILS: 'sales@example.test,ops@example.test' });
  const provider = { mode: 'local', send: async () => {} };
  const sent = [];
  let failNext = false;
  const mailer = { enabled: true, send: async message => {
    if (failNext) { failNext = false; throw Object.assign(new Error('SMTP unavailable for contact@example.test'), { code: 'ECONNECTION' }); }
    sent.push(message);
  } };
  let api; let redis; let admin; let adminId; let member; let auth;
  const path = '/api/demo-requests';
  // A distinct client IP per test keeps the 8-per-hour public limit independent between tests.
  // Unique per run as well, because rate-limit counters live in Redis for an hour.
  const run = randomBytes(2);
  let ipCounter = 0;
  let ip = '';
  beforeEach(() => { ip = `10.${run[0]}.${run[1]}.${(++ipCounter % 250) + 1}`; });
  const submit = body => api.post(path).set('X-Forwarded-For', ip).send(body);
  const bearer = (req, token) => req.set('Authorization', 'Bearer ' + token);
  const lead = (extra = {}) => ({ submissionId: randomUUID(), fullName: 'Fictional Contact', email: `contact-${randomUUID().slice(0, 8)}@example.test`,
    phone: '+91 90000 00001', designation: 'Society administrator', organizationName: 'Fictional Society ' + randomUUID().slice(0, 6),
    organizationType: 'Residential Societies', city: 'Surat', state: 'Gujarat', totalFlats: 120, interestedModules: ['Visitor Management'],
    preferredDate: '2027-01-15', preferredTime: '11:00', requirements: 'Visitor approvals', consent: true, ...extra });
  async function settled(id) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const row = await DemoRequest.findById(id).lean();
      if (row.emailDelivery?.team?.status !== 'PENDING' && row.emailDelivery?.requester?.status !== 'PENDING') return row;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error('Email delivery did not settle');
  }
  const byReference = reference => DemoRequest.findOne({ referenceNumber: reference }).lean();

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_demo_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), DemoRequest.init(), PlatformSetting.init(), AuditLog.init()]);
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp({ ...config, mailer }, redis, provider, pino({ level: 'silent' })));
    auth = new AuthService(config, new Challenges(config, redis, provider));
    const device = { deviceId: 'demo-test-device', platform: 'web', appVersion: '1.0.0' };
    const operator = await User.create({ mobileNumber: '+919000000191', countryCode: '+91', fullName: 'Fictional Operator', platformRoles: ['SUPER_ADMIN'] });
    adminId = operator.id;
    admin = (await auth.createSession(operator, device, 'web-admin')).tokens.accessToken;
    const plain = await User.create({ mobileNumber: '+919000000192', countryCode: '+91', fullName: 'Fictional Resident' });
    member = (await auth.createSession(plain, device, 'web-admin')).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  describe('public submission', () => {
    test('validates input and returns only a reference number', async () => {
      await submit(lead({ consent: false })).expect(400);
      await submit(lead({ email: 'not-an-email' })).expect(400);
      await submit(lead({ phone: '12' })).expect(400);
      await submit(lead({ status: 'CONVERTED' })).expect(400);
      await submit(lead({ preferredTime: undefined })).expect(400);
      await api.post(path).set('X-Forwarded-For', ip).set('Content-Type', 'text/plain').send('x').expect(415);
      const created = await submit(lead()).expect(201);
      assert.deepEqual(Object.keys(created.body.data), ['referenceNumber']);
      assert.match(created.body.data.referenceNumber, /^MYE-[A-F0-9]{16}$/);
      const row = await byReference(created.body.data.referenceNumber);
      assert.equal(row.status, 'NEW');
      assert.equal(row.dedupeKey, undefined, 'dedupeKey is not selected by default');
    });

    test('replays and repeat submissions do not create duplicate leads', async () => {
      const body = lead();
      const first = (await submit(body).expect(201)).body.data.referenceNumber;
      assert.equal((await submit(body).expect(200)).body.data.referenceNumber, first);
      // A new browser session (new submissionId) for the same email and society within 24 hours.
      const again = await submit({ ...body, submissionId: randomUUID(), organizationName: '  ' + body.organizationName.toUpperCase() + ' ' }).expect(200);
      assert.equal(again.body.data.referenceNumber, first);
      assert.equal(await DemoRequest.countDocuments({ email: body.email }), 1);
      // A different society from the same person is a separate lead.
      await submit({ ...body, submissionId: randomUUID(), organizationName: 'Another Fictional Society' }).expect(201);
      // A closed lead does not block a new request.
      await DemoRequest.updateOne({ referenceNumber: first }, { $set: { status: 'CLOSED' } });
      await submit({ ...body, submissionId: randomUUID() }).expect(201);
      assert.equal(await DemoRequest.countDocuments({ email: body.email }), 3);
    });

    test('rate limits each client IP to 8 requests per hour', async () => {
      for (let index = 0; index < 8; index++) await submit(lead()).expect(201);
      const limited = await submit(lead()).expect(429);
      assert.equal(limited.body.success, false);
    });
  });

  describe('email notifications', () => {
    test('notifies the sales team and acknowledges the requester', async () => {
      const body = lead();
      sent.length = 0;
      const reference = (await submit(body).expect(201)).body.data.referenceNumber;
      const row = await settled((await byReference(reference))._id);
      assert.equal(row.emailDelivery.team.status, 'SENT');
      assert.equal(row.emailDelivery.requester.status, 'SENT');
      const team = sent.find(message => message.to.includes('sales@example.test'));
      const ack = sent.find(message => message.to[0] === body.email);
      assert.deepEqual(team.to, ['sales@example.test', 'ops@example.test']);
      assert.ok(team.text.includes(body.phone) && team.text.includes(reference));
      assert.ok(ack.text.includes(reference));
      assert.ok(!ack.text.includes(body.phone), 'the acknowledgement does not echo contact details');
    });

    test('a mail failure is recorded and never fails the submission', async () => {
      failNext = true;
      const reference = (await submit(lead()).expect(201)).body.data.referenceNumber;
      const row = await settled((await byReference(reference))._id);
      assert.equal(row.emailDelivery.team.status, 'FAILED');
      assert.equal(row.emailDelivery.requester.status, 'SENT');
    });

    test('duplicates send no email and acknowledgements are capped per recipient', async () => {
      const email = `capped-${randomUUID().slice(0, 6)}@example.test`;
      const references = [];
      for (let index = 0; index < 4; index++) {
        references.push((await submit(lead({ email, organizationName: 'Capped Society ' + index })).expect(201)).body.data.referenceNumber);
      }
      const states = [];
      for (const reference of references) states.push((await settled((await byReference(reference))._id)).emailDelivery.requester.status);
      assert.deepEqual(states, ['SENT', 'SENT', 'SENT', 'SKIPPED']);
      sent.length = 0;
      await submit(lead({ email, organizationName: 'Capped Society 0' })).expect(200);
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(sent.length, 0);
    });
  });

  describe('Super Admin access', () => {
    test('administrative endpoints require authentication and Super Admin', async () => {
      const id = (await DemoRequest.findOne().lean())._id;
      for (const suffix of ['', '/stats', '/export.csv', '/' + id]) {
        await api.get(path + suffix).expect(401);
        const denied = await bearer(api.get(path + suffix), member).expect(403);
        if (suffix !== '/export.csv') assert.equal(denied.body.error.code, 'PLATFORM_ACCESS_REQUIRED');
      }
      await bearer(api.patch(path + '/' + id + '/status'), member).send({ status: 'CONVERTED' }).expect(403);
      await bearer(api.post(path + '/' + id + '/notes'), member).send({ text: 'Should not save' }).expect(403);
      assert.notEqual((await DemoRequest.findById(id).lean()).status, 'CONVERTED');
    });

    test('lists with search, filters and pagination', async () => {
      const marker = 'Filterable ' + randomUUID().slice(0, 6);
      for (let index = 0; index < 3; index++) await submit(lead({ organizationName: marker + ' ' + index, city: 'Pune', state: 'Maharashtra' })).expect(201);
      const page = (await bearer(api.get(path), admin).query({ q: marker, limit: 2 }).expect(200)).body.data;
      assert.equal(page.total, 3);
      assert.equal(page.items.length, 2);
      assert.equal(page.totalPages, 2);
      assert.equal((await bearer(api.get(path), admin).query({ q: marker, city: 'pune' }).expect(200)).body.data.total, 3);
      const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
      assert.equal((await bearer(api.get(path), admin).query({ q: marker, from: today, to: today }).expect(200)).body.data.total, 3);
      assert.equal((await bearer(api.get(path), admin).query({ q: marker, to: '2020-01-01' }).expect(200)).body.data.total, 0);
      await bearer(api.get(path), admin).query({ from: '2026-12-10', to: '2026-12-01' }).expect(400);
      await bearer(api.get(path), admin).query({ limit: 500 }).expect(400);
      const first = page.items[0]._id;
      await bearer(api.patch(path + '/' + first + '/assign'), admin).send({ assignedTo: adminId }).expect(200);
      const mine = (await bearer(api.get(path), admin).query({ assigned: 'me', q: marker }).expect(200)).body.data;
      assert.deepEqual(mine.items.map(item => item._id), [first]);
      assert.equal((await bearer(api.get(path), admin).query({ assigned: 'unassigned', q: marker }).expect(200)).body.data.total, 2);
    });

    test('stats summarize the pipeline for the dashboard cards', async () => {
      const stats = (await bearer(api.get(path + '/stats'), admin).expect(200)).body.data;
      const total = await DemoRequest.countDocuments();
      assert.equal(stats.total, total);
      assert.equal(stats.pending, await DemoRequest.countDocuments({ status: { $in: ['NEW', 'CONTACTED'] } }));
      assert.equal(stats.scheduled, await DemoRequest.countDocuments({ status: 'DEMO_SCHEDULED' }));
      assert.equal(stats.converted, await DemoRequest.countDocuments({ status: 'CONVERTED' }));
      for (const key of ['upcomingDemos', 'completed', 'trial', 'last30Days', 'conversionRate']) assert.equal(typeof stats[key], 'number');
    });

    test('scheduling a demo emails the requester once, and changes are audited', async () => {
      const body = lead();
      const reference = (await submit(body).expect(201)).body.data.referenceNumber;
      const { _id } = await settled((await byReference(reference))._id);
      sent.length = 0;
      const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
      await bearer(api.patch(path + '/' + _id + '/status'), admin).send({ status: 'CONTACTED' }).expect(200);
      await bearer(api.patch(path + '/' + _id + '/status'), admin).send({ status: 'DEMO_SCHEDULED', followUpDate: at }).expect(200);
      await bearer(api.patch(path + '/' + _id + '/status'), admin).send({ status: 'DEMO_SCHEDULED', followUpDate: at }).expect(200);
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(sent.filter(message => message.to[0] === body.email).length, 1);
      assert.equal((await DemoRequest.findById(_id).lean()).emailDelivery.scheduled.status, 'SENT');
      await bearer(api.patch(path + '/' + _id + '/status'), admin).send({ status: 'TRIAL' }).expect(400);
      const note = await bearer(api.post(path + '/' + _id + '/notes'), admin).send({ text: 'Walkthrough confirmed with the committee' }).expect(200);
      assert.equal(note.body.data.notes.at(-1).authorId, adminId);
      const actions = (await AuditLog.find({ resourceId: _id }).lean()).map(row => row.action);
      assert.deepEqual(actions.sort(), ['demo_request.note_added', 'demo_request.status_changed', 'demo_request.status_changed', 'demo_request.status_changed']);
      await bearer(api.get(path + '/' + new mongoose.Types.ObjectId()), admin).expect(404);
      await bearer(api.get(path + '/not-an-id'), admin).expect(400);
    });

    test('CSV export is filtered, spreadsheet-safe and audited', async () => {
      const marker = 'Export ' + randomUUID().slice(0, 6);
      await submit(lead({ organizationName: marker + ' One', fullName: '=HYPERLINK("http://example.test")' })).expect(201);
      await submit(lead({ organizationName: marker + ' Two' })).expect(201);
      const response = await bearer(api.get(path + '/export.csv'), admin).query({ q: marker }).expect(200);
      assert.match(response.headers['content-type'], /^text\/csv/);
      assert.match(response.headers['content-disposition'], /attachment; filename="myegate-demo-requests-\d{4}-\d{2}-\d{2}\.csv"/);
      const lines = response.text.replace(/^\uFEFF/, '').trim().split('\r\n');
      assert.equal(lines.length, 3);
      assert.ok(lines[0].startsWith('"Reference","Received (UTC)","Status","Full name","Business email","Contact number"'));
      assert.ok(response.text.includes('"\'=HYPERLINK(""http://example.test"")"'));
      assert.ok(!response.text.includes(',"=HYPERLINK'));
      assert.equal(await AuditLog.countDocuments({ action: 'demo_request.exported', actorId: adminId }), 1);
    });
  });
});
