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
const { Society, Block, Flat, SocietyMembership } = require('../dist/backend/src/resident/models');
const { SecurityGuard } = require('../dist/web/backend/src/dashboard.models');
const { CredentialCode, DeviceCredential } = require('../dist/backend/src/credentials/models');
const { digestOneTimeCode, isOneTimeCode } = require('../dist/backend/src/credentials/core');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Credential administration (activation/reset codes, trusted devices, username, account status) against a disposable
 * MongoDB database and Redis. Fictional data only. Run with TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Credential administration', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'credential-admin-test', platform: 'web', appVersion: '1.0.0' };
  const browser = req => req.set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1');
  let api; let redis; let green; let flat; let resident; let guardUser; let otherResident; const tokens = {};
  const post = (role, path, body = {}) => browser(api.post('/api/v1' + path)).set('Authorization', 'Bearer ' + tokens[role]).send(body);
  const get = (role, path) => api.get('/api/v1' + path).set('Authorization', 'Bearer ' + tokens[role]);

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_credadmin_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), Block.init(), Flat.init(), SocietyMembership.init(),
      SecurityGuard.init(), CredentialCode.init(), DeviceCredential.init(), ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    let silver;
    [green, silver] = await Society.create([{ name: 'Fictional Credential Court', societyCode: 'FCRED' }, { name: 'Fictional Other Court', societyCode: 'FOTHER' }]);
    const block = await Block.create({ societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 });
    const silverBlock = await Block.create({ societyId: silver.id, blockName: 'S Wing', blockCode: 'S', totalFloors: 4 });
    [flat] = await Flat.create([{ societyId: green.id, blockId: block.id, flatNumber: '101', floorNumber: 1 }]);
    const silverFlat = await Flat.create({ societyId: silver.id, blockId: silverBlock.id, flatNumber: '101', floorNumber: 1 });
    [resident, guardUser, otherResident] = await User.create([
      { mobileNumber: '+919000003001', countryCode: '+91', fullName: 'Fictional Resident', profileCompleted: true },
      { mobileNumber: '+919000003002', countryCode: '+91', fullName: 'Fictional Guard', profileCompleted: true },
      { mobileNumber: '+919000003003', countryCode: '+91', fullName: 'Fictional Silver Resident', profileCompleted: true },
    ]);
    await SocietyMembership.create([
      { userId: resident.id, societyId: green.id, flatId: flat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() },
      { userId: otherResident.id, societyId: silver.id, flatId: silverFlat.id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() },
    ]);
    await SecurityGuard.create({ societyId: green.id, userId: guardUser.id, status: 'ACTIVE' });
    const staff = { admin: ['SOCIETY_ADMIN', green], manager: ['SOCIETY_MANAGER', green], security: ['SECURITY_SUPERVISOR', green], silverAdmin: ['SOCIETY_ADMIN', silver] };
    let index = 10;
    for (const [name, [role, society]] of Object.entries(staff)) {
      const user = await User.create({ mobileNumber: '+9190000030' + index++, countryCode: '+91', fullName: 'Fictional ' + name });
      await AdminGrant.create({ userId: user.id, societyId: society.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin', 'OTP')).tokens.accessToken;
    }
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('status shows flags only; an activation code is shown once and stored as a digest', async () => {
    const before = (await get('admin', '/admin/users/' + resident.id + '/credentials').expect(200)).body.data;
    assert.deepEqual({ ...before, lastLoginAt: null }, { userId: resident.id, fullName: 'Fictional Resident', mobileNumber: '+91******3001',
      accountStatus: 'active', username: null, passwordConfigured: false, enabledLoginMethods: [], setupRequired: true, locked: false, lastLoginAt: null,
      roles: ['RESIDENT'], trustedDevices: { resident: 0, guard: 0 }, openCodes: 0 });

    const issued = (await post('admin', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'ACTIVATION', app: 'RESIDENT' }).expect(200)).body.data;
    assert.ok(isOneTimeCode(issued.code));
    const stored = await CredentialCode.findOne({ userId: resident.id }).select('+codeDigest').lean();
    assert.equal(stored.codeDigest, digestOneTimeCode(issued.code));
    assert.equal(String(stored.societyId), green.id);
    const after = (await get('admin', '/admin/users/' + resident.id + '/credentials').expect(200)).body.data;
    assert.equal(after.openCodes, 1);
    assert.ok(!JSON.stringify(after).includes(issued.code));
    // A second code replaces the first.
    await post('admin', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'ACTIVATION', app: 'RESIDENT' }).expect(200);
    assert.equal((await get('admin', '/admin/users/' + resident.id + '/credentials').expect(200)).body.data.openCodes, 1);
    // RESET needs an activated account.
    assert.equal((await post('admin', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'RESET' }).expect(409)).body.error.code, 'NOT_ACTIVATED');
    assert.ok(await AuditLog.exists({ action: 'credentials.activation_code_issued', resourceId: resident.id }));
  });

  test('no cross-society access; permissions follow the person\'s role in the society', async () => {
    await get('silverAdmin', '/admin/users/' + resident.id + '/credentials').expect(404);
    await post('silverAdmin', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'ACTIVATION' }).expect(404);
    await get('admin', '/admin/users/' + otherResident.id + '/credentials').expect(404);
    // A manager can read status but cannot issue codes (needs residents:approve).
    await get('manager', '/admin/users/' + resident.id + '/credentials').expect(200);
    await post('manager', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'ACTIVATION' }).expect(403);
    // A security supervisor manages guards, not residents.
    await post('security', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'ACTIVATION' }).expect(403);
    const guardCode = (await post('security', '/admin/users/' + guardUser.id + '/credential-codes', { purpose: 'ACTIVATION', app: 'GUARD' }).expect(200)).body.data;
    assert.equal(guardCode.app, 'GUARD');
    // A guard-only user cannot get a resident-app code.
    await post('admin', '/admin/users/' + guardUser.id + '/credential-codes', { purpose: 'ACTIVATION', app: 'RESIDENT' }).expect(404);
  });

  test('revoking trusted devices ends their sessions; username and account status are managed with audit', async () => {
    await DeviceCredential.create({ userId: resident.id, app: 'RESIDENT', deviceId: 'fictional-phone-1', platform: 'android', secretDigest: 'x'.repeat(64),
      mpinHash: 'fixture', mpinEnabled: true, registeredAt: new Date() });
    await Session.create({ _id: new mongoose.Types.ObjectId(), userId: resident.id, authVersion: 0, expiresAt: new Date(Date.now() + 3_600_000),
      device: { deviceId: 'fictional-phone-1', platform: 'android', appVersion: '1.0.0' }, channel: 'mobile', refreshHash: 'h' });
    assert.deepEqual((await post('admin', '/admin/users/' + resident.id + '/trusted-devices/revoke').expect(200)).body.data, { revoked: 1 });
    const row = await DeviceCredential.findOne({ userId: resident.id }).select('+mpinHash').lean();
    assert.equal(row.status, 'REVOKED');
    assert.equal(row.mpinHash, undefined);
    assert.equal(await Session.countDocuments({ userId: resident.id, revokedAt: { $exists: false } }), 0);

    await post('admin', '/admin/users/' + resident.id + '/username', { username: '1bad' }).expect(400);
    const named = (await post('admin', '/admin/users/' + resident.id + '/username', { username: 'Fictional.Resident' }).expect(200)).body.data;
    assert.equal(named.username, 'Fictional.Resident');
    assert.equal((await post('security', '/admin/users/' + guardUser.id + '/username', { username: 'fictional.resident' }).expect(409)).body.error.code, 'USERNAME_TAKEN');

    const before = (await User.findById(resident.id).lean()).authVersion;
    const suspended = (await post('admin', '/admin/users/' + resident.id + '/account-status', { status: 'suspended' }).expect(200)).body.data;
    assert.equal(suspended.accountStatus, 'suspended');
    assert.equal((await User.findById(resident.id).lean()).authVersion, before + 1);
    await post('admin', '/admin/users/' + resident.id + '/credential-codes', { purpose: 'ACTIVATION' }).expect(409);
    await post('admin', '/admin/users/' + resident.id + '/account-status', { status: 'active' }).expect(200);
    assert.ok(await AuditLog.exists({ action: 'account.suspended', resourceId: resident.id }));
  });

  test('Add Resident accepts an optional username and never a password', async () => {
    const created = await post('admin', '/admin/residents', { fullName: 'Fictional Newcomer', countryCode: '+91', mobileNumber: '9000003050',
      flatId: flat.id, residentType: 'TENANT', username: 'fictional.newcomer' }).expect(200);
    const user = await User.findById(created.body.data.userId).lean();
    assert.equal(user.normalizedUsername, 'fictional.newcomer');
    assert.equal(user.passwordConfigured, undefined);
    await post('admin', '/admin/residents', { fullName: 'Fictional Other', countryCode: '+91', mobileNumber: '9000003051', flatId: flat.id,
      residentType: 'TENANT', password: 'Fictional-password-123' }).expect(400);
  });

  test('the resident directory carries the account id the Login access panel opens', async () => {
    const rows = (await get('admin', '/admin/residents').expect(200)).body.data.items;
    const row = rows.find(item => item.fullName === 'Fictional Resident');
    assert.equal(row.userId, resident.id);
  });

  test('SEC-02: registering someone else\'s number does not hand over their account', async () => {
    // A resident of another society is added here (as a pending resident and as a guard): their account stays theirs.
    await SocietyMembership.create({ userId: otherResident.id, societyId: green.id, flatId: flat.id, residentType: 'TENANT', role: 'RESIDENT_TENANT', status: 'PENDING' });
    await SecurityGuard.create({ societyId: green.id, userId: otherResident.id, status: 'ACTIVE' });
    for (const app of ['RESIDENT', 'GUARD', 'ANY']) {
      assert.equal((await post('admin', '/admin/users/' + otherResident.id + '/credential-codes', { purpose: 'ACTIVATION', app }).expect(409)).body.error.code,
        'MULTI_SOCIETY_ACCOUNT');
    }
    assert.equal((await post('admin', '/admin/users/' + otherResident.id + '/username', { username: 'taken.over' }).expect(409)).body.error.code, 'MULTI_SOCIETY_ACCOUNT');
    assert.equal((await post('admin', '/admin/users/' + otherResident.id + '/account-status', { status: 'suspended' }).expect(409)).body.error.code, 'MULTI_SOCIETY_ACCOUNT');
    assert.equal(await CredentialCode.countDocuments({ userId: otherResident.id }), 0);

    // An administrator (here: the other society's admin, registered as a guard in this one) is refused too.
    const silverAdmin = await AdminGrant.findOne({ societyId: { $ne: green.id }, role: 'SOCIETY_ADMIN' }).lean();
    await SecurityGuard.create({ societyId: green.id, userId: silverAdmin.userId, status: 'ACTIVE' });
    assert.equal((await post('admin', '/admin/users/' + silverAdmin.userId + '/credential-codes', { purpose: 'ACTIVATION', app: 'GUARD' }).expect(409)).body.error.code,
      'ADMIN_ACCOUNT');
    // A Super Admin with no society grant is refused as well.
    const platformUser = await User.create({ mobileNumber: '+919000003099', countryCode: '+91', fullName: 'Fictional Platform', platformRoles: ['SUPER_ADMIN'] });
    await SecurityGuard.create({ societyId: green.id, userId: platformUser.id, status: 'ACTIVE' });
    assert.equal((await post('admin', '/admin/users/' + platformUser.id + '/credential-codes', { purpose: 'ACTIVATION', app: 'GUARD' }).expect(409)).body.error.code,
      'ADMIN_ACCOUNT');
    assert.equal(await CredentialCode.countDocuments({ userId: { $in: [silverAdmin.userId, platformUser.id] } }), 0);
  });
});
