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
const { Society } = require('../dist/backend/src/resident/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { SecurityGuard } = require('../dist/web/backend/src/dashboard.models');
const { GuardAssignment, GuardShift, GuardAttendance } = require('../dist/web/backend/src/guard-management.models');
const { shiftWindow } = require('../dist/web/backend/src/guard-management');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { AuditLog, Gate, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Society Admin guard management against a disposable MongoDB database and Redis. Fictional data only.
 */
describe('Guard management', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const device = { deviceId: 'guard-mgmt-device', platform: 'web', appVersion: '1.0.0' };
  const browser = req => req.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  let api; let redis; let green; let silver; let main; let back; let closed; let silverGate;
  const tokens = {};
  const send = (method, role, path, body) => browser(api[method]('/api/v1' + path)).set('Authorization', 'Bearer ' + tokens[role]).send(body);
  const post = (role, path, body) => send('post', role, path, body);
  const patch = (role, path, body) => send('patch', role, path, body);
  const get = (role, path) => api.get('/api/v1' + path).set('Authorization', 'Bearer ' + tokens[role]);
  const localDate = days => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000));
  let mobile = 9000004300;
  const guardBody = extra => ({ fullName: 'Fictional Guard', countryCode: '+91', mobileNumber: String(mobile++), ...extra });

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_guards_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), SecurityGuard.init(), SocietyRoleBaseline.init(), SocietyRoleRevision.init(),
      ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, { mode: 'local', send: async () => {} }, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, { mode: 'local', send: async () => {} }));
    [green, silver] = await Society.create([
      { name: 'Fictional Green Court', societyCode: 'GMGREEN', timezone: 'Asia/Kolkata' }, { name: 'Fictional Silver Court', societyCode: 'GMSILVER', timezone: 'Asia/Kolkata' },
    ]);
    [main, back, closed, silverGate] = await Gate.create([
      { societyId: green.id, name: 'Main Gate', direction: 'BOTH' }, { societyId: green.id, name: 'Back Gate', direction: 'BOTH' },
      { societyId: green.id, name: 'Closed Gate', direction: 'BOTH', status: 'INACTIVE' }, { societyId: silver.id, name: 'Silver Gate', direction: 'BOTH' },
    ]);
    let index = 10;
    for (const [name, role, society] of [['admin', 'SOCIETY_ADMIN', green], ['committee', 'COMMITTEE_MEMBER', green], ['supervisor', 'SECURITY_SUPERVISOR', green],
      ['silverAdmin', 'SOCIETY_ADMIN', silver]]) {
      const user = await User.create({ mobileNumber: '+9190000041' + index++, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    }
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('register a guard with an optional sign-in username; invalid or taken usernames are refused', async () => {
    const created = (await post('admin', '/admin/security/guards', guardBody({ username: 'Gate.Ramesh' })).expect(200)).body.data;
    const account = await User.findById(created.userId).select('username normalizedUsername').lean();
    assert.equal(account.username, 'Gate.Ramesh');
    assert.equal(account.normalizedUsername, 'gate.ramesh');
    const listed = (await get('admin', '/admin/guards').expect(200)).body.data.items.find(row => row.userId === created.userId);
    assert.equal(listed.username, 'Gate.Ramesh');
    assert.equal((await post('admin', '/admin/security/guards', guardBody({ username: '9876543210' }))).body.error.code, 'INVALID_USERNAME');
    assert.equal((await post('admin', '/admin/security/guards', guardBody({ username: 'gate.ramesh' }))).body.error.code, 'USERNAME_TAKEN');
  });

  test('register a guard with authorized gates and a primary gate; gates of other societies or inactive gates are refused', async () => {
    const created = (await post('admin', '/admin/security/guards', guardBody({ employeeCode: 'G-1', authorizedGateIds: [main.id, back.id], primaryGateId: main.id })).expect(200)).body.data;
    assert.equal(created.status, 'ACTIVE');
    assert.deepEqual(created.assignment.authorizedGateIds.sort(), [main.id, back.id].sort());
    assert.equal(created.assignment.primaryGateId, main.id);
    assert.equal((await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [silverGate.id], primaryGateId: silverGate.id }))).body.error.code, 'GATE_NOT_FOUND');
    assert.equal((await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [closed.id], primaryGateId: closed.id }))).body.error.code, 'GATE_NOT_FOUND');
    assert.equal((await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [main.id], primaryGateId: back.id }))).body.error.code, 'INVALID_PRIMARY_GATE');
    const list = (await get('admin', '/admin/security/guards').expect(200)).body.data.items;
    assert.ok(list.some(row => row.id === created.id && row.assignments.length === 1));
    assert.ok(await AuditLog.exists({ action: 'guard.registered', resourceId: created.id }));
    // The guard screen's gate choices: only this society's ACTIVE gates.
    const gates = (await get('admin', '/admin/security/gates').expect(200)).body.data.items.map(row => row.id);
    assert.deepEqual(gates.sort(), [main.id, back.id].sort());
  });

  test('society-level authorization: other societies see 404, roles without security:manage get 403', async () => {
    const guard = (await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [main.id], primaryGateId: main.id })).expect(200)).body.data;
    assert.equal((await patch('silverAdmin', '/admin/security/guards/' + guard.id, { status: 'INACTIVE' })).status, 404);
    assert.equal((await post('silverAdmin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: localDate(2) })).status, 404);
    assert.ok(!(await get('silverAdmin', '/admin/security/guards').expect(200)).body.data.items.some(row => row.id === guard.id));
    assert.equal((await get('committee', '/admin/security/guards')).status, 403);
    assert.equal((await post('committee', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: localDate(2) })).status, 403);
    // The security supervisor manages guards in their society.
    await post('supervisor', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: localDate(2) }).expect(200);
  });

  test('shifts: types in the society timezone, overnight, unauthorized gate, overlap, edit, reassign, cancel', async () => {
    const guard = (await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [main.id], primaryGateId: main.id })).expect(200)).body.data;
    const date = localDate(3);
    const night = (await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'NIGHT', date }).expect(200)).body.data;
    // 22:00 IST = 16:30Z the same day, 06:00 IST next day = 00:30Z next day.
    assert.equal(night.startsAt, date + 'T16:30:00.000Z');
    assert.equal(night.endsAt.slice(11), '00:30:00.000Z');
    assert.equal(Date.parse(night.endsAt) - Date.parse(night.startsAt), 8 * 3_600_000);
    assert.ok(night.assignmentId);
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: back.id, shiftType: 'MORNING', date })).body.error.code, 'GATE_NOT_AUTHORIZED');
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'CUSTOM', date, startTime: '23:00', endTime: '02:00' })).body.error.code, 'SHIFT_OVERLAP');
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'CUSTOM', date })).body.error.code, 'SHIFT_TIMES_REQUIRED');
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: localDate(-3) })).body.error.code, 'SHIFT_IN_PAST');

    const edited = (await patch('admin', '/admin/security/shifts/' + night.id, { shiftType: 'OVERNIGHT' }).expect(200)).body.data;
    assert.equal(edited.startsAt, date + 'T14:30:00.000Z');
    const other = (await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [main.id], primaryGateId: main.id })).expect(200)).body.data;
    const reassigned = (await patch('admin', '/admin/security/shifts/' + night.id, { guardId: other.id }).expect(200)).body.data;
    assert.equal(reassigned.guardId, other.id);
    assert.equal(reassigned.replacementForGuardId, guard.id);
    const cancelled = (await post('admin', '/admin/security/shifts/' + night.id + '/cancel', { reason: 'Society event' }).expect(200)).body.data;
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal((await post('admin', '/admin/security/shifts/' + night.id + '/cancel', { reason: 'Again' })).body.error.code, 'SHIFT_NOT_CANCELLABLE');
    // A cancelled shift no longer blocks the slot.
    await post('admin', '/admin/security/shifts', { guardId: other.id, gateId: main.id, shiftType: 'OVERNIGHT', date }).expect(200);
  });

  test('temporary replacement: needs its own assignment, cancels the covered shift', async () => {
    const regular = (await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [back.id], primaryGateId: back.id })).expect(200)).body.data;
    const cover = (await post('admin', '/admin/security/guards', guardBody()).expect(200)).body.data;
    const date = localDate(4);
    const shift = (await post('admin', '/admin/security/shifts', { guardId: regular.id, gateId: back.id, shiftType: 'AFTERNOON', date }).expect(200)).body.data;
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: cover.id, gateId: back.id, shiftType: 'AFTERNOON', date, replacesShiftId: shift.id })).body.error.code,
      'GATE_NOT_AUTHORIZED');
    assert.equal((await post('admin', `/admin/security/guards/${cover.id}/assignments`, { authorizedGateIds: [back.id], primaryGateId: back.id, assignmentType: 'TEMPORARY',
      effectiveFrom: localDate(0) })).body.error.code, 'END_DATE_REQUIRED');
    const temporary = (await post('admin', `/admin/security/guards/${cover.id}/assignments`, { authorizedGateIds: [back.id], primaryGateId: back.id, assignmentType: 'REPLACEMENT',
      effectiveFrom: localDate(0), effectiveUntil: localDate(5), replacesGuardId: regular.id }).expect(200)).body.data;
    assert.equal(temporary.assignmentType, 'REPLACEMENT');
    const replacement = (await post('admin', '/admin/security/shifts', { guardId: cover.id, gateId: back.id, shiftType: 'AFTERNOON', date, replacesShiftId: shift.id }).expect(200)).body.data;
    assert.equal(replacement.replacementForGuardId, regular.id);
    assert.equal((await GuardShift.findById(shift.id).lean()).status, 'CANCELLED');
    // Outside the temporary period the gate is not authorized.
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: cover.id, gateId: back.id, shiftType: 'MORNING', date: localDate(7) })).body.error.code, 'GATE_NOT_AUTHORIZED');
  });

  test('weekly schedule: working days only, weekly off reported, conflicts skipped', async () => {
    const guard = (await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [main.id], primaryGateId: main.id })).expect(200)).body.data;
    const fromDate = localDate(1);
    const firstDay = new Date(fromDate + 'T00:00:00Z').getUTCDay();
    await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: fromDate }).expect(200);
    const weekdays = [0, 1, 2, 3, 4, 5, 6].filter(day => day !== (firstDay + 3) % 7); // one weekly off
    const result = (await post('admin', '/admin/security/shifts/weekly', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', weekdays, fromDate, weeks: 2 }).expect(200)).body.data;
    assert.equal(result.created.length, 11); // 12 working days, the first already scheduled
    assert.deepEqual(result.skipped.map(row => [row.date, row.code]), [[fromDate, 'SHIFT_OVERLAP']]);
    assert.deepEqual(result.weeklyOff, [(firstDay + 3) % 7]);
    const listed = (await get('admin', `/admin/security/shifts?guardId=${guard.id}&from=${fromDate}&to=${localDate(14)}`).expect(200)).body.data.items;
    assert.equal(listed.length, 12);
  });

  test('deactivating a guard cancels future shifts and suspends assignments; reactivating restores the assignment', async () => {
    const guard = (await post('admin', '/admin/security/guards', guardBody({ authorizedGateIds: [main.id], primaryGateId: main.id })).expect(200)).body.data;
    await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: localDate(5) }).expect(200);
    const result = (await patch('admin', '/admin/security/guards/' + guard.id, { status: 'INACTIVE' }).expect(200)).body.data;
    assert.equal(result.cancelledShifts, 1);
    assert.equal((await GuardAssignment.findOne({ guardId: guard.id }).lean()).status, 'SUSPENDED');
    assert.equal((await post('admin', '/admin/security/shifts', { guardId: guard.id, gateId: main.id, shiftType: 'MORNING', date: localDate(6) })).body.error.code, 'GUARD_INACTIVE');
    await patch('admin', '/admin/security/guards/' + guard.id, { status: 'ACTIVE' }).expect(200);
    assert.equal((await GuardAssignment.findOne({ guardId: guard.id }).lean()).status, 'ACTIVE');
  });

  test('attendance policy, attendance and handover views are society-scoped', async () => {
    assert.equal((await get('admin', '/admin/security/policy').expect(200)).body.data.attendanceRequired, false);
    await patch('admin', '/admin/security/policy', { attendanceRequired: true }).expect(200);
    assert.equal((await get('admin', '/admin/security/policy').expect(200)).body.data.attendanceRequired, true);
    assert.equal((await get('silverAdmin', '/admin/security/policy').expect(200)).body.data.attendanceRequired, false);
    const guard = await SecurityGuard.findOne({ societyId: green.id }).lean();
    const shift = await GuardShift.create({ societyId: green.id, guardId: guard._id, gateId: main.id, startsAt: new Date(Date.now() - 3_600_000),
      endsAt: new Date(Date.now() + 3_600_000), status: 'SCHEDULED' });
    await GuardAttendance.create({ societyId: green.id, shiftId: shift._id, guardId: guard._id, inAt: new Date(Date.now() - 1_800_000), open: true, state: 'ON_DUTY' });
    const rows = (await get('admin', '/admin/security/attendance').expect(200)).body.data.items;
    assert.ok(rows.some(row => row.shiftId === String(shift._id) && row.lateMinutes >= 29));
    assert.equal((await get('silverAdmin', '/admin/security/attendance').expect(200)).body.data.items.length, 0);
    assert.equal((await get('admin', '/admin/security/handovers').expect(200)).body.data.items.length, 0);
  });
});

test('shiftWindow: shift templates, overnight and limits', () => {
  assert.deepEqual(shiftWindow('2026-12-20', 'MORNING', 'Asia/Kolkata'), { startsAt: new Date('2026-12-20T00:30:00Z'), endsAt: new Date('2026-12-20T08:30:00Z'), overnight: false });
  assert.equal(shiftWindow('2026-12-20', 'OVERNIGHT', 'Asia/Kolkata').endsAt.toISOString(), '2026-12-21T02:30:00.000Z');
  assert.equal(shiftWindow('2026-12-20', 'CUSTOM', 'Asia/Kolkata', '09:00', '09:00').endsAt.toISOString(), '2026-12-21T03:30:00.000Z');
  assert.throws(() => shiftWindow('2026-12-20', 'MORNING', 'Asia/Kolkata', '20:00', '02:00'), /cannot cross midnight/);
  assert.throws(() => shiftWindow('2026-12-20', 'CUSTOM', 'Asia/Kolkata'), /start and an end/);
});
