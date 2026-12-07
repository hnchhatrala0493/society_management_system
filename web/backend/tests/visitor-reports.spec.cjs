const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/web/backend/src/app');
const { loadPortalConfig } = require('../dist/web/backend/src/config');
const { User, Session } = require('../dist/backend/src/auth/models');
const { AuthService } = require('../dist/backend/src/auth/service');
const { Challenges } = require('../dist/backend/src/auth/challenges');
const { Society, Block, Flat, Visitor } = require('../dist/backend/src/resident/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { AuditLog, Gate, setupModels } = require('../dist/web/backend/src/setup/models');

/* Run with TEST_MONGODB_URI and TEST_REDIS_URL pointing at test-only services. Fictional data only. */
describe('Visitor reports (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'reports-test-device', platform: 'web', appVersion: '1.0.0' };
  const tokens = {}; const gates = {};
  let api; let redis; let green; let silver; let guard;
  const get = (role, query = '', tail = '') => { const req = api.get('/api/v1/admin/visitors/report' + tail + query); return role ? req.set('Authorization', 'Bearer ' + tokens[role]) : req; };
  const names = async (query, role = 'admin') => (await get(role, query).expect(200)).body.data.items.map(row => row.name).sort();
  const at = (value) => new Date(value);

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_reports_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    [green, silver] = await Society.create([{ name: 'Fictional Lake View', societyCode: 'RLAKE', timezone: 'Asia/Kolkata' }, { name: 'Fictional Hill View', societyCode: 'RHILL', timezone: 'Asia/Kolkata' }]);
    const staff = [['admin', 'SOCIETY_ADMIN', green], ['silverAdmin', 'SOCIETY_ADMIN', silver], ['accountant', 'ACCOUNTANT', green]];
    for (const [index, [name, role, society]] of staff.entries()) {
      const user = await User.create({ mobileNumber: '+91900000505' + index, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    }
    guard = await User.create({ mobileNumber: '+919000005070', countryCode: '+91', fullName: 'Fictional Guard' });
    tokens.mobile = (await auth.createSession(guard, { ...device, platform: 'android' })).tokens.accessToken;
    for (const society of [green, silver]) {
      const block = await Block.create({ societyId: society.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 });
      const flat = await Flat.create({ societyId: society.id, blockId: block.id, flatNumber: '101', floorNumber: 1 });
      const [main, back] = await Gate.create([{ societyId: society.id, name: 'Main', direction: 'BOTH' }, { societyId: society.id, name: 'Back', direction: 'BOTH' }]);
      if (society === green) Object.assign(gates, { main: main.id, back: back.id });
      const base = { societyId: society.id, flatId: flat.id, gateId: main.id, category: 'Guest', purpose: 'Visit' };
      if (society === silver) { await Visitor.create({ ...base, fullName: 'Other Society', status: 'CHECKED_IN', checkedInAt: new Date() }); continue; }
      const rows = [
        // 23:59 and 00:01 in India, either side of midnight on 2 December.
        { ...base, fullName: 'Before Midnight', status: 'CHECKED_OUT', createdAt: at('2026-12-01T18:29:00Z'), checkedInAt: at('2026-12-01T18:29:00Z'), checkedOutAt: at('2026-12-01T20:00:00Z'),
          checkInGateId: main.id, checkOutGateId: back.id, invitationId: new mongoose.Types.ObjectId(), mobileNumber: '+919812345678', checkedInBy: guard.id },
        { ...base, fullName: 'After Midnight', status: 'CHECKED_IN', createdAt: at('2026-12-01T18:31:00Z'), checkedInAt: at('2026-12-01T18:31:00Z'), checkInGateId: main.id, createdBy: guard.id, checkedInBy: guard.id, source: 'GATE', category: 'Delivery', company: '=HYPERLINK("x")' },
        { ...base, fullName: 'Waiting', status: 'PENDING', approvalExpiresAt: new Date(Date.now() + 1e6), createdAt: at('2026-12-03T06:00:00Z'), gateId: back.id },
        { ...base, fullName: 'Lapsed', status: 'PENDING', approvalExpiresAt: at('2026-12-03T06:15:00Z'), createdAt: at('2026-12-03T06:00:00Z') },
      ];
      await Visitor.create(rows, { timestamps: false });
    }
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('only an administrator with visitors:read, only their own society', async () => {
    await get(null).expect(401);
    await get('mobile').expect(401);
    assert.deepEqual(await names(''), ['After Midnight', 'Before Midnight', 'Lapsed', 'Waiting']);
    assert.deepEqual(await names('', 'silverAdmin'), ['Other Society']);
    await get('admin', '?societyId=' + silver.id).expect(400);
    // Another society's gate finds nothing.
    assert.deepEqual(await names('?gateId=' + gates.main, 'silverAdmin'), []);
    await get('accountant').expect(403);
    await get('accountant', '', '/export').expect(403);
  });

  test('days follow the society time zone', async () => {
    assert.deepEqual(await names('?from=2026-12-01&to=2026-12-01'), ['Before Midnight']);
    assert.deepEqual(await names('?from=2026-12-02&to=2026-12-02'), ['After Midnight']);
    await get('admin', '?from=2026-12-03&to=2026-12-01').expect(400);
  });

  test('status, type, gate, walk-in and search filters', async () => {
    assert.deepEqual(await names('?status=INSIDE'), ['After Midnight']);
    assert.deepEqual(await names('?status=COMPLETED'), ['Before Midnight']);
    assert.deepEqual(await names('?status=PENDING'), ['Waiting']);
    assert.deepEqual(await names('?status=EXPIRED'), ['Lapsed']);
    assert.deepEqual(await names('?category=Delivery'), ['After Midnight']);
    assert.deepEqual(await names('?gateId=' + gates.back), ['Before Midnight', 'Waiting']);
    assert.deepEqual(await names('?entryType=INVITED'), ['Before Midnight']);
    assert.deepEqual(await names('?search=midnight'), ['After Midnight', 'Before Midnight']);
    assert.deepEqual(await names('?search=98123'), ['Before Midnight']);
    assert.deepEqual(await names('?search=' + encodeURIComponent('.*')), []);
    await get('admin', '?status=NOPE').expect(400);
  });

  test('rows carry times, duration and gates, with the mobile number masked', async () => {
    const { body } = await get('admin', '?status=COMPLETED').expect(200);
    const [row] = body.data.items;
    assert.deepEqual([row.maskedMobile, row.flat, row.entryGate, row.exitGate, row.durationMinutes, row.entryType, row.checkedInBy],
      ['+91******5678', 'A-101', 'Main', 'Back', 91, 'INVITED', 'Fictional Guard']);
    assert.ok(!JSON.stringify(body).includes('9812345678'));
  });

  test('totals and totals per gate follow the filters', async () => {
    const { data } = (await get('admin').expect(200)).body;
    assert.deepEqual(data.summary, { total: 4, inside: 1, completed: 1, pending: 1, walkIns: 3 });
    assert.deepEqual(data.gates.map(gate => [gate.name, gate.entries, gate.exits]), [['Back', 0, 1], ['Main', 2, 0]]);
    const page = (await get('admin', '?limit=1&page=2').expect(200)).body.data;
    assert.deepEqual([page.items.length, page.pagination.total], [1, 4]);
  });

  test('the export and the walk-in audit are recorded', async () => {
    const { data } = (await get('admin', '?from=2026-12-01&to=2026-12-02', '/export').expect(200)).body;
    assert.deepEqual([data.items.length, data.truncated], [2, false]);
    const [walkIn] = (await get('admin', '?entryType=WALK_IN&status=INSIDE').expect(200)).body.data.items;
    assert.deepEqual([walkIn.registeredBy, walkIn.checkedInBy], ['Fictional Guard', 'Fictional Guard']);
    const actions = (await AuditLog.find({ societyId: green.id }).sort({ _id: 1 }).lean()).map(row => row.action);
    assert.deepEqual(actions, ['visitors.report.exported', 'visitors.walk_ins.reviewed']);
  });
});
