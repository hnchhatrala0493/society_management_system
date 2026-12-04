const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { randomUUID, createHmac } = require('node:crypto');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const pino = require('pino');
const request = require('supertest');
const { createApp } = require('../dist/app.js');
const { Session, User } = require('../dist/auth/models.js');
const { Society, Block, Flat, SocietyMembership, Notice, NoticeRead, Notification, Visitor, Delivery, MaintenanceRequest, residentModels } = require('../dist/resident/models.js');
const { assertMobileSchemaReady, prepareMobileSchema, purgeLegacySecrets } = require('../dist/mobile-migration.js');
const { testConfig } = require('./environment.cjs');

const enabled = Boolean(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL);
describe('OTP, sessions and migration with MongoDB and Redis', { skip: !enabled, timeout: 60000 }, () => {
  const config = testConfig({ OTP_HMAC_SECRET: randomUUID() });
  const database = 'myegate_test_' + randomUUID().replaceAll('-', '');
  const codes = new Map();
  const device = { deviceId: 'test-installation', platform: 'android', appVersion: '1.0.0' };
  let api;
  let redis;

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: database, serverSelectionTimeoutMS: 4000, autoIndex: false });
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000, maxRetriesPerRequest: 1 });
    await redis.connect();
    await assertMobileSchemaReady();
    await Promise.all([User.createIndexes(), Session.createIndexes(), ...residentModels.map(model => model.createIndexes())]);
    const send = async (mobile, otp) => { codes.set(mobile, otp); };
    api = request(createApp(config, redis, { mode: 'local', send }, async () => await redis.ping() === 'PONG', pino({ level: 'silent' })));
  });

  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const post = (path, body, accessToken) => {
    const req = api.post('/api/v1/auth/' + path);
    if (body) req.send(body);
    if (accessToken) req.set('Authorization', 'Bearer ' + accessToken);
    return req;
  };
  const get = (path, accessToken) => api.get('/api/v1/auth/' + path).set('Authorization', 'Bearer ' + accessToken);
  const remove = (id, accessToken) => api.delete('/api/v1/auth/sessions/' + id).set('Authorization', 'Bearer ' + accessToken);
  const key = id => 'myegate:otp:v2:challenge:' + id;
  const phoneKey = mobile => 'myegate:otp:v2:phone:' + createHmac('sha256', config.OTP_HMAC_SECRET)
    .update(JSON.stringify(['destination', mobile])).digest('hex');
  const cooldown = number => redis.del(phoneKey('+91' + number) + ':cooldown');
  const send = number => post('otp/send', { countryCode: '+91', mobileNumber: number });
  const verify = (id, otp, client = { ...device, deviceId: 'installation-' + id }) => post('otp/verify', { challengeId: id, otp, device: client });
  const issue = async number => {
    const sent = (await send(number).expect(200)).body.data;
    return { ...sent, otp: codes.get('+91' + number) };
  };
  const provision = number => User.updateOne({ mobileNumber: '+91' + number },
    { $setOnInsert: { countryCode: '+91' } }, { upsert: true });
  const login = async number => {
    await provision(number);
    const { challengeId, otp } = await issue(number);
    return (await verify(challengeId, otp).expect(200)).body.data;
  };

  test('legacy fields survive prepare and can be removed only after an OTP login', async () => {
    // Run the migration on a fresh users collection with its original index shape.
    await User.collection.dropIndexes();
    await User.collection.createIndex({ phone: 1 }, { unique: true });
    const phone = '+919876543209';
    const inserted = await User.collection.insertOne({
      phone, name: 'Existing Resident', passwordHash: 'legacy-test-fixture', status: 'active',
      authVersion: 0, phoneVerifiedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
    });
    await assert.rejects(assertMobileSchemaReady);
    assert.equal(await prepareMobileSchema(), 1);
    await assertMobileSchemaReady();
    assert(!(await User.collection.listIndexes().toArray()).some(index => index.name === 'phone_1'));
    assert.equal(await prepareMobileSchema(), 0);
    await assert.rejects(purgeLegacySecrets, /Verify a migrated account/);
    assert.equal((await User.collection.findOne({ _id: inserted.insertedId })).passwordHash, 'legacy-test-fixture');
    const account = await login('9876543209');
    assert.equal(account.user.id, inserted.insertedId.toString());
    assert.equal(account.isNewUser, false);
    assert.equal(account.nextAction, 'SELECT_SOCIETY');
    assert.equal(await purgeLegacySecrets(), 1);
    assert.equal((await User.collection.findOne({ _id: inserted.insertedId })).passwordHash, undefined);
  });

  test('send does not expose enrollment status; a new number becomes a restricted account only after verification', async () => {
    const number = '9876543201';
    const { challengeId, otp, ...data } = await issue(number);
    assert.deepEqual(data, { expiresIn: 300, resendAfter: 60, maskedMobileNumber: '+91******3201' });
    const stored = await redis.hget(key(challengeId), 'proof');
    assert.match(stored, /^[a-f0-9]{64}$/);
    assert.notEqual(stored, otp);
    assert.equal(await User.exists({ mobileNumber: '+91' + number }), null);
    const wrong = otp === '000000' ? '000001' : '000000';
    await verify(challengeId, wrong).expect(400);
    assert.equal(await User.exists({ mobileNumber: '+91' + number }), null);
    const created = (await verify(challengeId, otp).expect(200)).body.data;
    assert.equal(created.isNewUser, true);
    assert.equal(created.nextAction, 'COMPLETE_PROFILE');
    assert.deepEqual(created.user.roles, []);
    const account = await User.findOne({ mobileNumber: '+91' + number }).lean();
    assert.equal(account.profileCompleted, false);
    assert.equal(account.countryCode, '+91');
    assert(!Object.keys(account).some(field => /password|reset/i.test(field)));
    await verify(challengeId, otp).expect(400);
    await cooldown(number);
    const existing = await login(number);
    assert.equal(existing.isNewUser, false);
    assert.equal(existing.nextAction, 'COMPLETE_PROFILE');
    assert.equal(existing.membershipStatus, 'NONE');
    assert.deepEqual(existing.user.roles, []);
    assert.equal((await get('me', existing.accessToken).expect(200)).body.data.user.id, existing.user.id);
    await api.get('/api/v1/ready').expect(200);
  });

  test('resend obeys cooldown and invalidates the old challenge', async () => {
    const number = '9876543202';
    const old = await issue(number);
    await post('otp/resend', { challengeId: old.challengeId }).expect(429);
    await cooldown(number);
    const replacement = (await post('otp/resend', { challengeId: old.challengeId }).expect(200)).body.data;
    assert.notEqual(replacement.challengeId, old.challengeId);
    await verify(old.challengeId, old.otp).expect(400);
    await provision(number);
    await verify(replacement.challengeId, codes.get('+91' + number)).expect(200);
  });

  test('rejects expired challenges and limits wrong guesses', async () => {
    const first = await issue('9876543203');
    const ttl = await redis.ttl(key(first.challengeId));
    assert(ttl > 0 && ttl <= 300);
    await redis.pexpire(key(first.challengeId), 1);
    await new Promise(resolve => setTimeout(resolve, 30));
    await verify(first.challengeId, first.otp).expect(400);
    const second = await issue('9876543204');
    const wrong = second.otp === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await verify(second.challengeId, wrong).expect(400);
    await verify(second.challengeId, second.otp).expect(400);
  });

  test('concurrent verification creates exactly one session', async () => {
    const { challengeId, otp } = await issue('9876543205');
    const before = await Session.countDocuments();
    const statuses = (await Promise.all([verify(challengeId, otp), verify(challengeId, otp)])).map(r => r.status).sort();
    assert.deepEqual(statuses, [200, 400]);
    assert.equal(await Session.countDocuments(), before + 1);
  });

  test('rotation, replay revocation, device listing and account-scoped session deletion work', async () => {
    const number = '9876543206';
    const first = await login(number);
    await cooldown(number);
    const second = await login(number);
    const outsider = await login('9876543207');
    assert.equal((await get('sessions', first.accessToken).expect(200)).body.data.items.length, 2);
    assert.equal((await get('sessions?before=' + second.sessionId, first.accessToken).expect(200)).body.data.items.length, 1);
    await remove(first.sessionId, outsider.accessToken).expect(200);
    await get('me', first.accessToken).expect(200);
    await remove(second.sessionId, first.accessToken).expect(200);
    await get('me', second.accessToken).expect(401);
    const rotated = (await post('refresh', { refreshToken: first.refreshToken }).expect(200)).body.data;
    const stored = await Session.findById(first.sessionId).select('+refreshHash');
    assert.match(stored.refreshHash, /^[a-f0-9]{64}$/);
    await post('refresh', { refreshToken: first.refreshToken }).expect(401);
    await get('me', rotated.accessToken).expect(401);
    await post('logout', undefined, outsider.accessToken).expect(200);
    await get('me', outsider.accessToken).expect(401);
  });

  test('logout-all invalidates every session and suspended users cannot obtain credentials', async () => {
    const number = '9876543208';
    const first = await login(number);
    await cooldown(number);
    const second = await login(number);
    await post('logout-all', undefined, first.accessToken).expect(200);
    await get('me', second.accessToken).expect(401);
    await User.updateOne({ mobileNumber: '+91' + number }, { $set: { status: 'suspended' }, $inc: { authVersion: 1 } });
    await cooldown(number);
    const result = await login(number);
    assert.deepEqual(result, { nextAction: 'ACCOUNT_SUSPENDED' });
  });

  test('hourly and daily SMS budgets are enforced per normalized destination', async () => {
    for (const settings of [{ OTP_SMS_HOURLY_LIMIT: '1' }, { OTP_SMS_DAILY_LIMIT: '1' }]) {
      const constrained = testConfig({ ...settings, OTP_HMAC_SECRET: randomUUID() });
      const constrainedApi = request(createApp(constrained, redis, { mode: 'local', send: async () => {} }, async () => true, pino({ level: 'silent' })));
      const sendOtp = () => constrainedApi.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876543210' });
      await sendOtp().expect(200);
      const destination = createHmac('sha256', constrained.OTP_HMAC_SECRET)
        .update(JSON.stringify(['destination', '+919876543210'])).digest('hex');
      await redis.del('myegate:otp:v2:phone:' + destination + ':cooldown');
      await sendOtp().expect(429);
    }
  });

  test('Twilio-managed challenges keep only the provider verification SID and consume it once', async () => {
    const sid = 'VE' + 'a'.repeat(32);
    let checked = 0;
    const managed = {
      mode: 'managed', start: async () => sid, cancel: async () => {},
      verify: async received => { checked++; return received === sid; },
    };
    const managedApi = request(createApp(config, redis, managed, async () => true, pino({ level: 'silent' })));
    const issued = await managedApi.post('/api/v1/auth/otp/send').send({ countryCode: '+91', mobileNumber: '9876543211' }).expect(200);
    const { challengeId } = issued.body.data;
    assert.equal(await redis.hget(key(challengeId), 'proof'), sid);
    const payload = { challengeId, otp: '012345', device };
    await managedApi.post('/api/v1/auth/otp/verify').send(payload).expect(200);
    await managedApi.post('/api/v1/auth/otp/verify').send(payload).expect(400);
    assert.equal(checked, 1);
  });
  test('dashboard derives its header and all counts from the active approved flat and resident', async () => {
    const owner = await login('9876543221');
    const tenant = await login('9876543222');
    const outsider = await login('9876543223');
    const auth = (method, path, token) => api[method]('/api/v1' + path).set('Authorization', 'Bearer ' + token);
    const dashboard = token => auth('get', '/dashboard/resident', token);
    await api.get('/api/v1/dashboard/resident').expect(401);
    assert.equal((await dashboard(owner.accessToken).expect(200)).body.data.nextAction, 'COMPLETE_PROFILE');
    await auth('patch', '/profile', owner.accessToken).send({ fullName: ' ', profileCompleted: true }).expect(400);
    const longName = 'Rajesh Kumar Patel With A Long Family Name For Dashboard Layout';
    for (const [account, fullName] of [[owner, longName], [tenant, 'Meera Patel'], [outsider, 'Another Resident']]) {
      await auth('patch', '/profile', account.accessToken).send({ fullName }).expect(200);
    }
    assert.equal((await dashboard(owner.accessToken).expect(200)).body.data.nextAction, 'SELECT_SOCIETY');
    await assert.rejects(Society.create({ name: 'Invalid', societyCode: 'INVALID', timezone: 'UTC+123' }), /timezone/);
    const first = await Society.create({ name: 'Green Valley Residency', societyCode: 'GV-TEST' });
    const second = await Society.create({ name: 'Silver Lake Residency', societyCode: 'SL-TEST', timezone: 'America/New_York' });
    assert.equal(first.timezone, 'Asia/Kolkata');
    const a = await Block.create({ societyId: first.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 8 });
    const b = await Block.create({ societyId: second.id, blockName: 'B Wing', blockCode: 'B', totalFloors: 8 });
    const c = await Block.create({ societyId: first.id, blockName: 'C Wing', blockCode: 'C', totalFloors: 8 });
    await assert.rejects(Flat.create({ societyId: second.id, blockId: a.id, flatNumber: '900', floorNumber: 9 }), /belong/);
    const unit = await Flat.create({ societyId: first.id, blockId: a.id, flatNumber: '302', floorNumber: 3 });
    const otherFlat = await Flat.create({ societyId: first.id, blockId: c.id, flatNumber: '701', floorNumber: 7 });
    const otherSociety = await Flat.create({ societyId: second.id, blockId: b.id, flatNumber: 'B-102', floorNumber: 1 });
    const membership = (account, society, flat, residentType, role, status = 'APPROVED') =>
      SocietyMembership.create({ userId: account.user.id, societyId: society.id, flatId: flat.id, residentType, role, status });
    const owned = await membership(owner, first, unit, 'OWNER', 'RESIDENT_OWNER');
    await membership(tenant, first, unit, 'TENANT', 'RESIDENT_TENANT');
    await membership(outsider, second, otherSociety, 'FAMILY_MEMBER', 'FAMILY_MEMBER', 'PENDING');
    assert.equal((await dashboard(outsider.accessToken).expect(200)).body.data.nextAction, 'PENDING_APPROVAL');
    await auth('get', '/flats/' + otherSociety.id, outsider.accessToken).expect(404);
    await auth('get', '/flats/' + unit.id, outsider.accessToken).expect(404);
    await auth('get', '/flats/invalid', owner.accessToken).expect(400);
    await auth('post', '/auth/switch-membership', outsider.accessToken).send({ membershipId: owned.id }).expect(403);
    await auth('post', '/auth/switch-society', outsider.accessToken).send({ societyId: first.id }).expect(403);
    const scope = { societyId: first.id, flatId: unit.id };
    await Visitor.create([{ ...scope, status: 'PENDING' }, { ...scope, status: 'APPROVED' },
      { societyId: first.id, flatId: otherFlat.id, status: 'PENDING' }, { societyId: second.id, flatId: unit.id, status: 'PENDING' }]);
    await Delivery.create({ ...scope, status: 'PENDING' });
    await MaintenanceRequest.create([{ ...scope, status: 'IN_PROGRESS' }, { ...scope, status: 'CLOSED' }]);
    const publishedAt = new Date(Date.now() - 1000);
    const read = await Notice.create({ societyId: first.id, blockId: a.id, publishedAt });
    await Notice.create([{ societyId: first.id, publishedAt }, { societyId: first.id, blockId: c.id, publishedAt },
      { societyId: second.id, publishedAt }, { societyId: first.id, publishedAt, expiresAt: publishedAt }]);
    await NoticeRead.create({ userId: owner.user.id, societyId: first.id, noticeId: read.id });
    const notice = { title: 'Test notice', message: 'A test update', type: 'NOTICE' };
    await Notification.create([
      { ...notice, userId: owner.user.id, societyId: first.id },
      { ...notice, userId: owner.user.id, societyId: first.id, isRead: true },
      { ...notice, userId: tenant.user.id, societyId: first.id },
      { ...notice, userId: owner.user.id, societyId: second.id },
    ]);
    const result = (await dashboard(owner.accessToken).expect(200)).body.data;
    assert.deepEqual(result.resident, { id: owner.user.id, fullName: longName, avatar: null, type: 'OWNER' });
    assert.equal(result.flat.formattedNumber, 'A-302');
    assert.equal(result.flat.floorNumber, 3);
    assert.deepEqual(result.counts, { pendingVisitorCount: 1, pendingDeliveryCount: 1, unreadNoticeCount: 1,
      activeMaintenanceRequestCount: 1, unreadNotificationCount: 1 });
    const tenantView = (await dashboard(tenant.accessToken).expect(200)).body.data;
    assert.equal(tenantView.resident.fullName, 'Meera Patel');
    assert.equal(tenantView.resident.type, 'TENANT');
    assert.equal(tenantView.counts.unreadNoticeCount, 2);
    assert.equal((await auth('get', '/notifications/unread-count', owner.accessToken).expect(200)).body.data.count, 1);
    assert.equal((await get('me', owner.accessToken).expect(200)).body.data.user.roles[0], 'RESIDENT_OWNER');
    const local = await membership(owner, first, otherFlat, 'FAMILY_MEMBER', 'FAMILY_MEMBER');
    const remote = await membership(owner, second, otherSociety, 'OWNER', 'RESIDENT_OWNER');
    assert.equal((await dashboard(owner.accessToken).expect(200)).body.data.nextAction, 'SELECT_MEMBERSHIP');
    await auth('post', '/auth/switch-society', owner.accessToken).send({ societyId: first.id }).expect(409);
    await auth('post', '/auth/switch-membership', owner.accessToken).send({ membershipId: local.id }).expect(200);
    assert.equal((await dashboard(owner.accessToken).expect(200)).body.data.resident.type, 'FAMILY_MEMBER');
    await auth('post', '/auth/switch-society', owner.accessToken).send({ societyId: second.id }).expect(200);
    const switched = (await dashboard(owner.accessToken).expect(200)).body.data;
    assert.equal(switched.membershipId, remote.id);
    assert.equal(switched.flat.formattedNumber, 'B-102');
    assert.equal(switched.counts.pendingVisitorCount, 0);
    assert.equal(switched.society.timezone, 'America/New_York');
    await SocietyMembership.updateOne({ _id: remote.id }, { $set: { status: 'SUSPENDED' } });
    assert.equal((await dashboard(owner.accessToken).expect(200)).body.data.nextAction, 'SELECT_MEMBERSHIP');
    await auth('get', '/flats/' + otherSociety.id, owner.accessToken).expect(404);
  });
});
