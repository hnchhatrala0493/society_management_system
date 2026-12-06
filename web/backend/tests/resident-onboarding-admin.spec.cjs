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
const { Society, Block, Flat, SocietyMembership, Notification } = require('../dist/backend/src/resident/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Society-office review of resident onboarding requests, against a disposable MongoDB (replica set, for transactions)
 * and Redis. Run with TEST_MONGODB_URI and TEST_REDIS_URL pointing at test-only services. Fictional data only.
 */
describe('Resident onboarding review (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: 'http://localhost:5173' });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'review-test-device', platform: 'web', appVersion: '1.0.0' };
  const base = '/api/v1/admin/resident-onboarding/requests';
  let api; let redis; let auth;
  let green; let silver; let block; let flats; let silverFlat; let owner; let adminUser;
  const tokens = {};
  let sequence = 0;
  const get = (role, path) => api.get(base + path).set('Authorization', 'Bearer ' + tokens[role]);
  const post = (role, path, body) => api.post(base + path).set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1')
    .set('Authorization', 'Bearer ' + tokens[role]).send(body);

  /** A self-onboarding request as the Resident API stores it. */
  async function submitted({ name, flat, residentType = 'OWNER', societyId = green.id, userId }) {
    const index = ++sequence;
    const user = userId ? { id: userId } : await User.create({ mobileNumber: '+9190000031' + String(index).padStart(2, '0'), countryCode: '+91',
      fullName: name, mobileVerifiedAt: new Date() });
    const now = new Date(Date.now() - (100 - index) * 60000);
    const row = await new SocietyMembership({ userId: user.id, societyId, flatId: flat.id, residentType, requestedResidentType: residentType,
      role: residentType === 'OWNER' ? 'RESIDENT_OWNER' : 'RESIDENT_TENANT', status: 'PENDING', requestedAt: now, source: 'SELF_ONBOARDING',
      requestReference: 'MEG-REVW-' + String(index).padStart(4, '0'),
      onboardingOpenKey: user.id, statusHistory: [{ status: 'PENDING', at: now, by: user.id }] }).save();
    return { row, user };
  }

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_review_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), Block.init(), Flat.init(), SocietyMembership.init(),
      Notification.init(), SocietyRoleBaseline.init(), SocietyRoleRevision.init(), ...setupModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    auth = new AuthService(config, new Challenges(config, redis, provider));

    [green, silver] = await Society.create([{ name: 'Fictional Lake View', societyCode: 'FLAKE' }, { name: 'Fictional Hill View', societyCode: 'FHILL' }]);
    const [greenBlock, silverBlock] = await Block.create([
      { societyId: green.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 }, { societyId: silver.id, blockName: 'H Wing', blockCode: 'H', totalFloors: 4 },
    ]);
    block = greenBlock;
    flats = await Flat.create(['101', '102', '103', '104', '105', '106', '107'].map((number, index) =>
      ({ societyId: green.id, blockId: block.id, flatNumber: number, floorNumber: 1, ...(index === 6 ? { status: 'INACTIVE' } : {}) })));
    silverFlat = await Flat.create({ societyId: silver.id, blockId: silverBlock.id, flatNumber: '101', floorNumber: 1 });
    owner = await User.create({ mobileNumber: '+919000003000', countryCode: '+91', fullName: 'Fictional Owner', profileCompleted: true });
    await new SocietyMembership({ userId: owner.id, societyId: green.id, flatId: flats[0].id, residentType: 'OWNER', role: 'RESIDENT_OWNER',
      status: 'APPROVED', approvedAt: new Date() }).save();

    const staff = { admin: 'SOCIETY_ADMIN', manager: 'SOCIETY_MANAGER', silverAdmin: 'SOCIETY_ADMIN' };
    let index = 50;
    for (const [name, role] of Object.entries(staff)) {
      const user = await User.create({ mobileNumber: '+9190000030' + index++, countryCode: '+91', fullName: 'Fictional ' + name });
      if (name === 'admin') adminUser = user;
      await AdminGrant.create({ userId: user.id, societyId: name === 'silverAdmin' ? silver.id : green.id, role });
      tokens[name] = (await auth.createSession(user, device, 'web-admin')).tokens.accessToken;
    }
    tokens.resident = (await auth.createSession(owner, device, 'web-admin')).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('the queue lists only the active society, oldest first, with search, counts and RBAC', async () => {
    const first = await submitted({ name: 'Fictional Asha', flat: flats[1] });
    const second = await submitted({ name: 'Fictional Bhavin', flat: flats[2], residentType: 'TENANT' });
    const other = await submitted({ name: 'Fictional Chirag', flat: silverFlat, societyId: silver.id });

    const list = (await get('admin', '').expect(200)).body.data;
    assert.deepEqual(list.items.map(item => item.id), [String(first.row._id), String(second.row._id)]);
    assert.equal(list.counts.PENDING, 2);
    assert.equal(list.pagination.total, 2);
    assert.deepEqual(list.items[0].flat, { id: flats[1].id, number: '102', formattedNumber: 'A-102', status: 'ACTIVE' });
    assert.equal(list.items[0].source, 'SELF_ONBOARDING');
    assert.equal(list.items[1].requestedResidentType, 'TENANT');

    assert.deepEqual((await get('admin', '?q=bhavin').expect(200)).body.data.items.map(item => item.id), [String(second.row._id)]);
    assert.deepEqual((await get('admin', '?q=A-102').expect(200)).body.data.items.map(item => item.id), [String(first.row._id)]);
    assert.deepEqual((await get('admin', '?q=' + first.row.requestReference.toLowerCase()).expect(200)).body.data.items.map(item => item.id), [String(first.row._id)]);
    await get('admin', '?q=' + encodeURIComponent('.*')).expect(200).then(res => assert.equal(res.body.data.items.length, 0));
    await get('admin', '?status=BOGUS').expect(400);
    // Decided rows are requests only: an approved member without a request never shows up as one.
    assert.ok((await get('admin', '?status=ALL').expect(200)).body.data.items.every(item => item.applicant.userId !== owner.id));

    // Society isolation: the other society's request is invisible and answers like a missing one.
    await get('admin', '/' + other.row._id).expect(404);
    await post('admin', '/' + other.row._id + '/approve', { residentType: 'OWNER' }).expect(404);
    assert.deepEqual((await get('silverAdmin', '').expect(200)).body.data.items.map(item => item.id), [String(other.row._id)]);

    // Residents have no portal access; non-admin staff may read but not decide.
    await get('resident', '').expect(403);
    await get('manager', '').expect(200);
    await post('manager', '/' + first.row._id + '/approve', { residentType: 'OWNER' }).expect(403);
    await post('manager', '/' + first.row._id + '/reject', { reason: 'No' }).expect(403);
    // Writes need the portal origin header.
    await api.post(base + '/' + first.row._id + '/approve').set('Authorization', 'Bearer ' + tokens.admin).send({ residentType: 'OWNER' }).expect(403);

    const detail = (await get('admin', '/' + first.row._id).expect(200)).body.data;
    assert.equal(detail.applicant.fullName, 'Fictional Asha');
    assert.equal(detail.applicantAccount.mobileVerified, true);
    assert.deepEqual(detail.occupancy, { approvedOwners: 0, approvedTenants: 0, otherOpenRequests: 0 });
    assert.deepEqual(detail.history.map(entry => [entry.status, entry.actor.role, entry.actor.fullName]), [['PENDING', 'RESIDENT', 'Fictional Asha']]);
  });

  test('approval needs a confirmed resident type, keeps the request, notifies, audits and is idempotent', async () => {
    const { row, user } = await submitted({ name: 'Fictional Deepa', flat: flats[3], residentType: 'OWNER' });
    await post('admin', '/' + row._id + '/approve', {}).expect(400);
    await post('admin', '/' + row._id + '/approve', { residentType: 'FAMILY_MEMBER' }).expect(400);

    // The office may approve a requested owner as a tenant: selecting a flat grants nothing by itself.
    const [one, two] = await Promise.all([
      post('admin', '/' + row._id + '/approve', { residentType: 'TENANT', note: 'Lease verified' }),
      post('admin', '/' + row._id + '/approve', { residentType: 'TENANT', note: 'Lease verified' }),
    ]);
    assert.deepEqual([one.status, two.status], [200, 200]);
    assert.equal([one.body.data.alreadyDecided, two.body.data.alreadyDecided].filter(Boolean).length, 1);
    const approved = one.body.data;
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.residentType, 'TENANT');
    assert.equal(approved.requestedResidentType, 'OWNER');
    assert.equal(approved.reviewedBy.fullName, 'Fictional admin');
    assert.deepEqual(approved.history.map(entry => [entry.status, entry.actor.role, entry.note]), [['PENDING', 'RESIDENT', null], ['APPROVED', 'SOCIETY_OFFICE', 'Lease verified']]);

    const stored = await SocietyMembership.findById(row._id).select('+onboardingOpenKey').lean();
    assert.equal(stored.role, 'RESIDENT_TENANT');
    assert.equal(stored.onboardingOpenKey, undefined);
    assert.equal(String(stored.reviewedBy), adminUser.id);
    assert.ok(stored.approvedAt && stored.moveInDate);
    const notes = await Notification.find({ userId: user.id }).lean();
    assert.deepEqual(notes.map(note => note.type), ['MEMBERSHIP_APPROVED']);
    assert.match(notes[0].message, /A-104/);
    assert.equal(await AuditLog.countDocuments({ action: 'resident.onboarding_approved', resourceId: row._id }), 1);

    const repeated = (await post('admin', '/' + row._id + '/approve', { residentType: 'TENANT' }).expect(200)).body.data;
    assert.equal(repeated.alreadyDecided, true);
    const changed = await post('admin', '/' + row._id + '/reject', { reason: 'Changed my mind' }).expect(409);
    assert.equal(changed.body.error.code, 'INVALID_STATUS');
  });

  test('a second owner needs explicit confirmation and an inactive flat cannot be approved', async () => {
    const { row } = await submitted({ name: 'Fictional Esha', flat: flats[0], residentType: 'OWNER' });
    const detail = (await get('admin', '/' + row._id).expect(200)).body.data;
    assert.equal(detail.occupancy.approvedOwners, 1);
    assert.equal((await post('admin', '/' + row._id + '/approve', { residentType: 'OWNER' }).expect(409)).body.error.code, 'FLAT_HAS_OWNER');
    assert.equal((await SocietyMembership.findById(row._id).lean()).status, 'PENDING');
    await post('admin', '/' + row._id + '/approve', { residentType: 'OWNER', confirmAdditionalOwner: true }).expect(200);

    const inactive = await submitted({ name: 'Fictional Farhan', flat: flats[6] });
    assert.equal((await post('admin', '/' + inactive.row._id + '/approve', { residentType: 'TENANT' }).expect(409)).body.error.code, 'FLAT_INACTIVE');
  });

  test('rejection needs a reason the resident sees; information requests send the request back and it can still be decided', async () => {
    const { row, user } = await submitted({ name: 'Fictional Gita', flat: flats[4] });
    await post('admin', '/' + row._id + '/reject', {}).expect(400);
    await post('admin', '/' + row._id + '/reject', { reason: '   ' }).expect(400);
    await post('admin', '/' + row._id + '/reject', { reason: '<script>' }).expect(400);

    const asked = (await post('admin', '/' + row._id + '/request-information', { message: 'Please share your sale deed number.' }).expect(200)).body.data;
    assert.equal(asked.status, 'NEEDS_INFORMATION');
    assert.equal(asked.requestedInformation, 'Please share your sale deed number.');
    assert.equal((await get('admin', '?status=NEEDS_INFORMATION').expect(200)).body.data.items.some(item => item.id === String(row._id)), true);
    assert.equal((await post('admin', '/' + row._id + '/request-information', { message: 'Please share your sale deed number.' }).expect(200)).body.data.alreadyDecided, true);

    const rejected = (await post('admin', '/' + row._id + '/reject', { reason: 'The sale deed names a different flat.' }).expect(200)).body.data;
    assert.equal(rejected.status, 'REJECTED');
    assert.equal(rejected.decisionReason, 'The sale deed names a different flat.');
    assert.equal((await post('admin', '/' + row._id + '/reject', { reason: 'Again' }).expect(200)).body.data.alreadyDecided, true);
    assert.equal((await post('admin', '/' + row._id + '/request-information', { message: 'More?' }).expect(409)).body.error.code, 'INVALID_STATUS');
    const stored = await SocietyMembership.findById(row._id).select('+onboardingOpenKey').lean();
    assert.equal(stored.onboardingOpenKey, undefined);
    const types = (await Notification.find({ userId: user.id }).sort({ _id: 1 }).lean()).map(note => note.type);
    assert.deepEqual(types, ['RESIDENT_INFORMATION_REQUESTED', 'MEMBERSHIP_REJECTED']);
    assert.match((await Notification.findOne({ userId: user.id, type: 'MEMBERSHIP_REJECTED' }).lean()).message, /different flat/);
  });

  test('nobody reviews their own request', async () => {
    const { row } = await submitted({ name: 'unused', flat: flats[5], userId: adminUser.id });
    assert.equal((await post('admin', '/' + row._id + '/approve', { residentType: 'TENANT' }).expect(403)).body.error.code, 'SELF_REVIEW');
    await SocietyMembership.deleteOne({ _id: row._id });
  });

  test('regression: the existing approval endpoint and dashboard queue still work unchanged', async () => {
    const { row } = await submitted({ name: 'Fictional Hari', flat: flats[5] });
    const pending = (await api.get('/api/v1/admin/dashboard/pending-approvals').set('Authorization', 'Bearer ' + tokens.admin).expect(200)).body.data;
    assert.ok(pending.some(item => item.id === String(row._id)));
    await api.patch('/api/v1/admin/residents/' + row._id + '/approval').set('Origin', 'http://localhost:5173').set('X-MyEgate-Portal', '1')
      .set('Authorization', 'Bearer ' + tokens.admin).send({ status: 'APPROVED' }).expect(200);
    assert.equal((await SocietyMembership.findById(row._id).lean()).status, 'APPROVED');
  });
});
