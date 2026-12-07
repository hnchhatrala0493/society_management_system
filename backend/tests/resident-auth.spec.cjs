const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { describe, test, before, after } = require('node:test');
const { User, Session } = require('../dist/auth/models.js');
const { Society, SocietyMembership } = require('../dist/resident/models.js');
const { AdminGrant, AuditLog } = require('../dist/platform/models.js');
const { enabled, startHarness } = require('./support.cjs');

// Fictional test data only: reserved-looking numbers and passphrases generated for this suite.
const PASSWORD = 'Monsoon-teak-ladder-42';
const NEW_PASSWORD = 'Harbour-lantern-quiet-87';
const OTHER_PASSWORD = 'Copper-meadow-violin-63';
const BASE = '/api/v1/resident/auth';

describe('Resident App authentication: /api/v1/resident/auth', { skip: !enabled, timeout: 300000 }, () => {
  let h, ipCounter = 0;
  const societies = {};
  const accounts = {};
  const ip = () => '10.44.' + Math.floor(++ipCounter / 250) + '.' + (ipCounter % 250);
  const device = (id = 'resident-auth-device-1') => ({ deviceId: id, platform: 'android', appVersion: '1.0.0' });
  const post = (path, body, token) => {
    const call = h.api.post(BASE + path).set('X-Forwarded-For', ip());
    if (token) call.set('Authorization', 'Bearer ' + token);
    return call.send(body);
  };
  const get = (path, token) => h.api.get(BASE + path).set('X-Forwarded-For', ip()).set('Authorization', 'Bearer ' + token);
  const code = res => res.body.error?.code;
  const loginMobile = (number, password = PASSWORD, extra = {}) =>
    post('/login', { loginType: 'mobile', countryCode: '+91', mobileNumber: number, password, device: device(), ...extra });
  const loginUsername = (username, password = PASSWORD, extra = {}) =>
    post('/login', { loginType: 'username', username, password, device: device(), ...extra });
  /** Clears one rate-limit counter (same key derivation as Challenges.limit), standing in for waiting out the interval. */
  const clearLimit = (namespace, identity) => h.redis.del('myegate:otp:v2:limit:' +
    createHmac('sha256', h.config.OTP_HMAC_SECRET).update(JSON.stringify([namespace, identity])).digest('hex'));
  const noSecrets = body => {
    const text = JSON.stringify(body);
    for (const word of ['passwordHash', 'refreshHash', 'mpinHash', PASSWORD, NEW_PASSWORD, OTHER_PASSWORD]) assert.ok(!text.includes(word), word + ' leaked');
  };

  /** OTP-verified resident with a completed profile and a password (the activation flow). */
  async function resident(key, number, fullName, username) {
    const session = await h.person(number, fullName);
    const res = await post('/set-password', { ...(username ? { username } : {}), password: PASSWORD, confirmPassword: PASSWORD }, session.accessToken);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    accounts[key] = { id: session.user.id, number, session };
    return accounts[key];
  }
  const join = (key, society, flat, status = 'APPROVED', residentType = 'OWNER') => SocietyMembership.create({
    userId: accounts[key].id, societyId: society.id, flatId: flat.id, residentType,
    role: { OWNER: 'RESIDENT_OWNER', TENANT: 'RESIDENT_TENANT', FAMILY_MEMBER: 'FAMILY_MEMBER' }[residentType], status,
    ...(status === 'APPROVED' ? { approvedAt: new Date() } : {}),
  });

  before(async () => {
    h = await startHarness({ LOGIN_MAX_ATTEMPTS: '3' });
    const root = await h.person('9822400001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    const admin = await h.person('9822400002', 'Society Admin');
    for (const [key, name, societyCode] of [['palm', 'Palm Residency', 'RA-PALM'], ['lake', 'Lake View', 'RA-LAKE'], ['closed', 'Closed Court', 'RA-CLSD'], ['other', 'Other Towers', 'RA-OTHR']]) {
      const society = (await h.as(root).post('/api/v1/societies').send({ name, societyCode, city: 'Ahmedabad', state: 'Gujarat' }).expect(201)).body.data;
      await AdminGrant.create({ userId: admin.user.id, societyId: society.id, role: 'SOCIETY_ADMIN' });
      const wing = (await h.as(admin).post('/api/v1/blocks').send({ societyId: society.id, blockName: 'A Wing', blockCode: 'A', totalFloors: 4 }).expect(201)).body.data;
      const flats = [];
      for (const flatNumber of ['101', '102', '201']) {
        flats.push((await h.as(admin).post('/api/v1/flats').send({ blockId: wing.id, flatNumber, floorNumber: Number(flatNumber[0]) }).expect(201)).body.data);
      }
      societies[key] = { society, flats };
    }
    await resident('owner', '9822400010', 'Asha Mehta', 'Asha.Mehta');
    await join('owner', societies.palm.society, societies.palm.flats[0]);
    await resident('multi', '9822400011', 'Ravi Shah', 'ravi.shah');
    await join('multi', societies.palm.society, societies.palm.flats[1], 'APPROVED', 'TENANT');
    await join('multi', societies.lake.society, societies.lake.flats[0], 'APPROVED', 'OWNER');
    await resident('pending', '9822400012', 'Neha Patel', 'neha.patel');
    await join('pending', societies.palm.society, societies.palm.flats[2], 'PENDING', 'FAMILY_MEMBER');
    await resident('closed', '9822400013', 'Kiran Rao', 'kiran.rao');
    await join('closed', societies.closed.society, societies.closed.flats[0]);
    await Society.updateOne({ _id: societies.closed.society.id }, { $set: { status: 'INACTIVE' } });
    await resident('suspended', '9822400014', 'Meera Iyer', 'meera.iyer');
    await User.updateOne({ _id: accounts.suspended.id }, { $set: { status: 'suspended' } });
    await resident('recover', '9822400015', 'Dev Joshi', 'dev.joshi');
    await resident('throttle', '9822400016', 'Isha Kapoor', 'isha.kapoor');
    // OTP-verified account that never created a password.
    accounts.nopass = { session: await h.person('9822400017', 'Tara Singh'), number: '9822400017' };
  });
  after(() => h?.close());

  // ---------- Activation ----------
  test('set-password: activation stores an Argon2id hash, refuses a second setup and needs a session', async () => {
    const stored = await User.findById(accounts.owner.id).select('+passwordHash').lean();
    assert.match(stored.passwordHash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.equal(stored.normalizedUsername, 'asha.mehta');
    assert.ok(stored.passwordChangedAt);
    const again = await post('/set-password', { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }, accounts.recover.session.accessToken);
    assert.equal(again.status, 409); assert.equal(code(again), 'PASSWORD_ALREADY_SET');
    const anonymous = await post('/set-password', { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
    assert.equal(anonymous.status, 401); assert.equal(code(anonymous), 'SESSION_EXPIRED');
  });

  test('set-password: weak passwords, mismatches and taken usernames (any case) are refused', async () => {
    const token = accounts.nopass.session.accessToken;
    const weak = await post('/set-password', { password: 'short', confirmPassword: 'short' }, token);
    assert.equal(weak.status, 400); assert.equal(code(weak), 'WEAK_CREDENTIAL');
    const mismatch = await post('/set-password', { password: OTHER_PASSWORD, confirmPassword: OTHER_PASSWORD + '!' }, token);
    assert.equal(code(mismatch), 'CONFIRMATION_MISMATCH');
    const taken = await post('/set-password', { username: 'ASHA.MEHTA', password: OTHER_PASSWORD, confirmPassword: OTHER_PASSWORD }, token);
    assert.equal(taken.status, 400); assert.equal(taken.body.error.details[0].path, 'username');
    assert.equal((await User.findById(accounts.nopass.session.user.id).lean()).passwordConfigured, undefined);
  });

  test('daily SMS OTP sign-in is refused once a password exists', async () => {
    await assert.rejects(h.login(accounts.owner.number), /409/);
  });

  // ---------- Login ----------
  test('mobile + password and username + password sign in to the same account', async () => {
    const byMobile = await loginMobile(accounts.owner.number);
    assert.equal(byMobile.status, 200, JSON.stringify(byMobile.body));
    const data = byMobile.body.data;
    assert.equal(data.tokenType, 'Bearer');
    assert.ok(data.accessToken && data.refreshToken && data.sessionId);
    assert.equal(data.user.id, accounts.owner.id);
    assert.equal(data.user.username, 'Asha.Mehta');
    assert.equal(data.user.accountStatus, 'ACTIVE');
    assert.equal(data.user.isMobileVerified, true);
    assert.deepEqual(data.user.roles, ['OWNER']);
    assert.equal(data.activeMembership.society.id, societies.palm.society.id);
    assert.equal(data.activeMembership.role, 'OWNER');
    assert.equal(data.nextAction, 'DASHBOARD');
    noSecrets(byMobile.body);

    const byUsername = await loginUsername('ASHA.mehta');
    assert.equal(byUsername.status, 200);
    assert.equal(byUsername.body.data.user.id, accounts.owner.id);
    assert.notEqual(byUsername.body.data.sessionId, data.sessionId);
    // E.164 input works as well, and the session is marked as a password sign-in.
    const e164 = await post('/login', { loginType: 'mobile', mobileNumber: '+91' + accounts.owner.number, password: PASSWORD });
    assert.equal(e164.status, 200);
    assert.equal((await Session.findById(e164.body.data.sessionId).lean()).authMethod, 'PASSWORD');
    const me = await get('/me', data.accessToken).expect(200);
    assert.equal(me.body.data.user.mobileNumber, '+91' + accounts.owner.number);
    assert.equal(me.body.data.memberships.length, 1);
    noSecrets(me.body);
  });

  test('wrong password, unknown mobile, unknown username and password-not-set fail identically', async () => {
    const responses = [
      await loginMobile(accounts.multi.number, OTHER_PASSWORD),
      await loginMobile('9822499999'),
      await loginUsername('nobody.here'),
      await loginMobile(accounts.nopass.number),
      await loginUsername('ravi.shah', OTHER_PASSWORD),
    ];
    for (const res of responses) {
      assert.equal(res.status, 401);
      assert.deepEqual(res.body.error, { code: 'INVALID_CREDENTIALS', details: [] });
      assert.equal(res.body.message, responses[0].body.message);
    }
  });

  test('input validation: login type, mobile format, username format and password presence', async () => {
    assert.equal(code(await post('/login', { loginType: 'email', username: 'asha.mehta', password: PASSWORD })), 'VALIDATION_ERROR');
    assert.equal(code(await post('/login', { loginType: 'mobile', mobileNumber: '12345', password: PASSWORD })), 'INVALID_MOBILE');
    assert.equal(code(await post('/login', { loginType: 'username', username: '9822400010', password: PASSWORD })), 'VALIDATION_ERROR');
    assert.equal(code(await post('/login', { loginType: 'username', username: 'asha.mehta', password: '' })), 'VALIDATION_ERROR');
    assert.equal(code(await post('/login', { loginType: 'mobile', mobileNumber: accounts.owner.number })), 'VALIDATION_ERROR');
    const wrongType = await h.api.post(BASE + '/login').set('X-Forwarded-For', ip()).set('Content-Type', 'text/plain').send('x');
    assert.equal(wrongType.status, 415);
  });

  test('inactive account: only a correct password learns the account is inactive', async () => {
    const right = await loginMobile(accounts.suspended.number);
    assert.equal(right.status, 403); assert.equal(code(right), 'ACCOUNT_INACTIVE');
    const wrong = await loginUsername('meera.iyer', OTHER_PASSWORD);
    assert.equal(wrong.status, 401); assert.equal(code(wrong), 'INVALID_CREDENTIALS');
  });

  test('pending approval: sign-in shows the status but grants no society access', async () => {
    const res = await loginMobile(accounts.pending.number);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.membershipStatus, 'PENDING');
    assert.equal(res.body.data.nextAction, 'PENDING_APPROVAL');
    assert.equal(res.body.data.activeMembership, null);
    assert.deepEqual(res.body.data.memberships, []);
    const scoped = await loginMobile(accounts.pending.number, PASSWORD, { societyId: societies.palm.society.id });
    assert.equal(scoped.status, 403); assert.equal(code(scoped), 'MEMBERSHIP_NOT_APPROVED');
    const switched = await post('/switch-society', { societyId: societies.palm.society.id }, res.body.data.accessToken);
    assert.equal(switched.status, 403); assert.equal(code(switched), 'MEMBERSHIP_NOT_APPROVED');
  });

  test('inactive society: sign-in is refused with SOCIETY_INACTIVE, without issuing a session', async () => {
    const before = await Session.countDocuments({ userId: accounts.closed.id });
    const res = await loginUsername('kiran.rao');
    assert.equal(res.status, 403); assert.equal(code(res), 'SOCIETY_INACTIVE');
    assert.equal(res.body.data, undefined);
    assert.equal(await Session.countDocuments({ userId: accounts.closed.id }), before);
    // A wrong password still answers INVALID_CREDENTIALS: the society state is not revealed without the password.
    assert.equal(code(await loginUsername('kiran.rao', OTHER_PASSWORD)), 'INVALID_CREDENTIALS');
  });

  test('multiple societies: memberships are listed, selection is verified, cross-society access is refused', async () => {
    const res = await loginMobile(accounts.multi.number);
    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.equal(data.nextAction, 'SELECT_MEMBERSHIP');
    assert.equal(data.activeMembership, null);
    assert.deepEqual(data.memberships.map(row => row.society.name).sort(), ['Lake View', 'Palm Residency']);
    assert.deepEqual(data.user.roles.sort(), ['OWNER', 'TENANT']);

    const scoped = await loginMobile(accounts.multi.number, PASSWORD, { societyId: societies.lake.society.id });
    assert.equal(scoped.status, 200);
    assert.equal(scoped.body.data.activeMembership.society.id, societies.lake.society.id);
    assert.equal(scoped.body.data.activeMembership.role, 'OWNER');
    assert.equal(scoped.body.data.nextAction, 'DASHBOARD');

    const token = data.accessToken;
    const toPalm = await post('/switch-society', { societyId: societies.palm.society.id }, token);
    assert.equal(toPalm.status, 200);
    assert.equal(toPalm.body.data.activeMembership.society.id, societies.palm.society.id);
    assert.equal(toPalm.body.data.activeMembership.role, 'TENANT');
    assert.equal((await get('/me', token).expect(200)).body.data.activeMembership.society.id, societies.palm.society.id);

    // Not a member: a client-supplied societyId is never trusted.
    for (const societyId of [societies.other.society.id, 'ffffffffffffffffffffffff']) {
      const denied = await post('/switch-society', { societyId }, token);
      assert.equal(denied.status, 403); assert.equal(code(denied), 'MEMBERSHIP_NOT_APPROVED');
      const deniedLogin = await loginMobile(accounts.multi.number, PASSWORD, { societyId });
      assert.equal(code(deniedLogin), 'MEMBERSHIP_NOT_APPROVED');
    }
    // Another resident's membership id in a society this account belongs to is refused too.
    const ownerMembership = await SocietyMembership.findOne({ userId: accounts.owner.id }).lean();
    const foreign = await post('/switch-society', { societyId: societies.palm.society.id, membershipId: ownerMembership._id.toString() }, token);
    assert.equal(code(foreign), 'MEMBERSHIP_NOT_APPROVED');
    // An approved member of an inactive society cannot select it.
    await join('multi', societies.closed.society, societies.closed.flats[1]);
    const closed = await post('/switch-society', { societyId: societies.closed.society.id }, token);
    assert.equal(code(closed), 'SOCIETY_INACTIVE');
    // The active membership is unchanged after the refused switches.
    assert.equal((await get('/me', token).expect(200)).body.data.activeMembership.society.id, societies.palm.society.id);
  });

  // ---------- Switch society ----------
  test('my societies: only my own homes, with what can be switched to and why not', async () => {
    const { palm, lake, closed, other } = societies;
    await Society.updateOne({ _id: lake.society.id }, { $set: { logo: 'https://example.test/lake.png' } });
    await resident('homes', '9822400020', 'Mira Desai');
    await join('homes', palm.society, palm.flats[2], 'APPROVED', 'TENANT');
    await join('homes', lake.society, lake.flats[1]);
    await join('homes', other.society, other.flats[0], 'PENDING');
    await join('homes', closed.society, closed.flats[2]);
    await join('homes', other.society, other.flats[1], 'REJECTED');
    accounts.homes.token = (await loginMobile(accounts.homes.number, PASSWORD, { societyId: lake.society.id }).expect(200)).body.data.accessToken;
    const { items } = (await get('/my-societies', accounts.homes.token).expect(200)).body.data;
    assert.deepEqual(items.map(row => [row.societyName, row.membershipStatus, row.canSwitch, row.unavailableReason, row.isActiveSociety, row.isActiveMembership]), [
      ['Palm Residency', 'APPROVED', true, null, false, false], ['Lake View', 'APPROVED', true, null, true, true],
      ['Other Towers', 'PENDING', false, 'PENDING', false, false], ['Closed Court', 'APPROVED', false, 'SOCIETY_INACTIVE', false, false]]);
    assert.deepEqual([items[1].societyLogo, items[1].city, items[1].state, items[1].blockName, items[1].flatNumber, items[1].residentType],
      ['https://example.test/lake.png', 'Ahmedabad', 'Gujarat', 'A Wing', '102', 'OWNER']);
    assert.equal((await h.api.get(BASE + '/my-societies').set('X-Forwarded-For', ip())).status, 401);
    const single = await get('/my-societies', accounts.owner.session.accessToken).expect(200);
    assert.deepEqual(single.body.data.items.map(row => [row.societyName, row.isActiveSociety]), [['Palm Residency', true]]);
  });

  test('switch society: audited, kept across refresh, refused for every unusable membership', async () => {
    const { palm, lake, closed, other } = societies, { homes } = accounts;
    const login = (await loginMobile(homes.number, PASSWORD, { societyId: lake.society.id }).expect(200)).body.data;
    const home = async token => (await h.api.get('/api/v1/dashboard/resident').set('Authorization', 'Bearer ' + token).expect(200)).body.data.society.name;
    const audits = () => AuditLog.find({ actorId: homes.id, action: 'resident.society_switched' }).sort({ _id: 1 }).lean();
    assert.equal(await home(login.accessToken), 'Lake View');
    await post('/switch-society', { societyId: palm.society.id }, login.accessToken).expect(200);
    await post('/switch-society', { societyId: palm.society.id }, login.accessToken).expect(200);
    const trail = await audits();
    assert.equal(trail.length, 1, 'choosing the current society again is not a switch');
    assert.deepEqual([String(trail[0].societyId), trail[0].actorRole, trail[0].resourceType], [palm.society.id, 'RESIDENT_TENANT', 'SocietyMembership']);
    assert.equal(await home(login.accessToken), 'Palm Residency');
    const rotated = (await post('/refresh', { refreshToken: login.refreshToken }).expect(200)).body.data;
    assert.equal(await home(rotated.accessToken), 'Palm Residency');
    // Another session of the same account keeps its own choice.
    assert.equal(await home(homes.token), 'Lake View');
    const refused = async (societyId, status, expected) => {
      const res = await post('/switch-society', { societyId }, rotated.accessToken);
      assert.deepEqual([res.status, code(res)], [status, expected]);
    };
    await refused(other.society.id, 403, 'MEMBERSHIP_NOT_APPROVED');
    await refused(closed.society.id, 403, 'SOCIETY_INACTIVE');
    await refused('not-an-id', 400, 'VALIDATION_ERROR');
    for (const status of ['REJECTED', 'SUSPENDED', 'INACTIVE', 'CANCELLED', 'NEEDS_INFORMATION']) {
      await SocietyMembership.updateOne({ userId: homes.id, societyId: lake.society.id }, { $set: { status } });
      await refused(lake.society.id, 403, 'MEMBERSHIP_NOT_APPROVED');
    }
    await SocietyMembership.updateOne({ userId: homes.id, societyId: lake.society.id }, { $set: { status: 'APPROVED', moveOutDate: new Date(Date.now() - 1000) } });
    await refused(lake.society.id, 403, 'MEMBERSHIP_NOT_APPROVED');
    assert.equal((await post('/switch-society', { societyId: palm.society.id })).status, 401);
    assert.equal(await home(rotated.accessToken), 'Palm Residency');
    assert.equal((await audits()).length, 1);
    // Losing the active membership ends access at once, without a new sign-in.
    await SocietyMembership.updateOne({ userId: homes.id, societyId: palm.society.id }, { $set: { status: 'SUSPENDED' } });
    const lost = (await h.api.get('/api/v1/dashboard/resident').set('Authorization', 'Bearer ' + rotated.accessToken).expect(200)).body.data;
    assert.equal(lost.society, undefined);
  });

  // ---------- Sessions ----------
  test('refresh rotates tokens; replaying a used refresh token revokes the session', async () => {
    const login = (await loginMobile(accounts.owner.number).expect(200)).body.data;
    const rotated = await post('/refresh', { refreshToken: login.refreshToken });
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.body.data.refreshToken, login.refreshToken);
    assert.equal(rotated.body.data.sessionId, login.sessionId);
    await get('/me', rotated.body.data.accessToken).expect(200);

    const replay = await post('/refresh', { refreshToken: login.refreshToken });
    assert.equal(replay.status, 401); assert.equal(code(replay), 'INVALID_REFRESH_TOKEN');
    // Reuse detection ended the whole session, including the legitimately rotated tokens.
    assert.equal(code(await post('/refresh', { refreshToken: rotated.body.data.refreshToken })), 'INVALID_REFRESH_TOKEN');
    assert.equal(code(await get('/me', rotated.body.data.accessToken)), 'SESSION_EXPIRED');
    assert.equal(code(await post('/refresh', { refreshToken: 'not-a-real-refresh-token-value' })), 'INVALID_REFRESH_TOKEN');
  });

  test('logout revokes this session only; allDevices revokes every session', async () => {
    const first = (await loginMobile(accounts.owner.number).expect(200)).body.data;
    const second = (await loginUsername('asha.mehta').expect(200)).body.data;
    const out = await post('/logout', undefined, first.accessToken);
    assert.equal(out.status, 200); assert.deepEqual(out.body.data, { loggedOut: true, allDevices: false });
    assert.equal(code(await get('/me', first.accessToken)), 'SESSION_EXPIRED');
    assert.equal(code(await post('/refresh', { refreshToken: first.refreshToken })), 'INVALID_REFRESH_TOKEN');
    await get('/me', second.accessToken).expect(200);

    const third = (await loginMobile(accounts.owner.number).expect(200)).body.data;
    await post('/logout', { allDevices: true }, second.accessToken).expect(200);
    for (const session of [second, third]) {
      assert.equal(code(await get('/me', session.accessToken)), 'SESSION_EXPIRED');
      assert.equal(code(await post('/refresh', { refreshToken: session.refreshToken })), 'INVALID_REFRESH_TOKEN');
    }
  });

  test('change-password: needs the current password, ends other sessions, keeps this one', async () => {
    const a = (await loginMobile(accounts.multi.number).expect(200)).body.data;
    const b = (await loginMobile(accounts.multi.number).expect(200)).body.data;
    const wrong = await post('/change-password', { currentPassword: OTHER_PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }, a.accessToken);
    assert.equal(wrong.status, 400); assert.equal(code(wrong), 'INVALID_CREDENTIALS');
    const ok = await post('/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }, a.accessToken);
    assert.equal(ok.status, 200); assert.deepEqual(ok.body.data, { passwordChanged: true, otherSessionsRevoked: true });
    await get('/me', a.accessToken).expect(200);
    assert.equal(code(await get('/me', b.accessToken)), 'SESSION_EXPIRED');
    assert.equal(code(await loginMobile(accounts.multi.number)), 'INVALID_CREDENTIALS');
    await loginMobile(accounts.multi.number, NEW_PASSWORD).expect(200);
    const unset = await post('/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }, accounts.nopass.session.accessToken);
    assert.equal(unset.status, 409); assert.equal(code(unset), 'PASSWORD_NOT_SET');
  });

  // ---------- Recovery ----------
  test('forgot password: registered and unknown numbers get the same response shape', async () => {
    await h.cooldown('+91' + accounts.recover.number); // the activation OTP's resend interval
    const known = await post('/forgot-password', { countryCode: '+91', mobileNumber: accounts.recover.number });
    const unknown = await post('/forgot-password', { countryCode: '+91', mobileNumber: '9822488888' });
    for (const res of [known, unknown]) {
      assert.equal(res.status, 200);
      assert.deepEqual(Object.keys(res.body.data).sort(), ['challengeId', 'channel', 'expiresIn', 'maskedMobileNumber', 'resendAfter']);
      assert.match(res.body.data.maskedMobileNumber, /^\+91\*{6}\d{4}$/);
    }
    assert.equal(known.body.message, unknown.body.message);
    // A repeat inside the resend interval is throttled for both, so the throttle reveals nothing either.
    for (const number of [accounts.recover.number, '9822488888']) {
      const again = await post('/forgot-password', { countryCode: '+91', mobileNumber: number });
      assert.equal(again.status, 429); assert.equal(code(again), 'RATE_LIMIT_EXCEEDED');
    }
    // A decoy challenge never verifies.
    const decoy = await post('/forgot-password/verify-otp', { countryCode: '+91', mobileNumber: '9822488888', challengeId: unknown.body.data.challengeId, otp: '123456', device: device() });
    assert.equal(decoy.status, 400); assert.equal(code(decoy), 'INVALID_OTP');
    accounts.recover.challengeId = known.body.data.challengeId;
  });

  test('OTP recovery and password reset end every session; the reset token is single use', async () => {
    const { number, challengeId } = accounts.recover;
    const before = (await loginMobile(number).expect(200)).body.data;
    const otp = h.codes.get('+91' + number);
    assert.match(otp, /^\d{6}$/);
    const wrong = await post('/forgot-password/verify-otp', { countryCode: '+91', mobileNumber: number, challengeId, otp: otp === '000000' ? '111111' : '000000', device: device() });
    assert.equal(wrong.status, 400); assert.equal(code(wrong), 'INVALID_OTP');
    // A valid code for this number cannot be redeemed against a different account.
    const otherNumber = await post('/forgot-password/verify-otp', { countryCode: '+91', mobileNumber: accounts.owner.number, challengeId, otp, device: device() });
    assert.equal(code(otherNumber), 'INVALID_OTP');
    // That attempt consumed the challenge; start again after the resend interval.
    await h.cooldown('+91' + number);
    await clearLimit('recovery-cooldown', '+91' + number);
    const restarted = await post('/forgot-password', { countryCode: '+91', mobileNumber: number }).expect(200);
    const verified = await post('/forgot-password/verify-otp', { countryCode: '+91', mobileNumber: number, challengeId: restarted.body.data.challengeId,
      otp: h.codes.get('+91' + number), device: device() });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    const { resetToken, expiresIn } = verified.body.data;
    assert.equal(expiresIn, 600);

    const weak = await post('/reset-password', { resetToken, newPassword: 'password12345678', confirmPassword: 'password12345678' });
    assert.equal(weak.status, 400); assert.equal(code(weak), 'WEAK_CREDENTIAL');
    const done = await post('/reset-password', { resetToken, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
    assert.equal(done.status, 200);
    assert.deepEqual(done.body.data, { passwordReset: true, sessionsRevoked: true, nextAction: 'LOGIN' });
    assert.equal(done.body.data.accessToken, undefined);
    const reused = await post('/reset-password', { resetToken, newPassword: OTHER_PASSWORD, confirmPassword: OTHER_PASSWORD });
    assert.equal(reused.status, 400); assert.equal(code(reused), 'INVALID_RESET_TOKEN');

    assert.equal(code(await get('/me', before.accessToken)), 'SESSION_EXPIRED');
    assert.equal(code(await post('/refresh', { refreshToken: before.refreshToken })), 'INVALID_REFRESH_TOKEN');
    assert.equal(code(await loginMobile(number)), 'INVALID_CREDENTIALS');
    await loginUsername('dev.joshi', NEW_PASSWORD).expect(200);
  });

  // ---------- Rate limiting ----------
  test('repeated failures lock known and unknown identifiers alike with RATE_LIMIT_EXCEEDED', async () => {
    const known = [], unknown = [];
    for (let i = 0; i < 3; i++) {
      known.push(await loginUsername('isha.kapoor', OTHER_PASSWORD));
      unknown.push(await loginUsername('ghost.resident', OTHER_PASSWORD));
    }
    assert.deepEqual(known.map(code), ['INVALID_CREDENTIALS', 'INVALID_CREDENTIALS', 'RATE_LIMIT_EXCEEDED']);
    assert.deepEqual(unknown.map(code), known.map(code));
    // While locked, even the correct password is refused without confirming it.
    const locked = await loginMobile(accounts.throttle.number);
    assert.equal(locked.status, 429); assert.equal(code(locked), 'RATE_LIMIT_EXCEEDED');
  });

  test('per-IP budget: a single address is throttled on the login endpoint', async () => {
    const fixed = '10.45.0.1';
    const statuses = [];
    for (let i = 0; i < 22; i++) {
      statuses.push((await h.api.post(BASE + '/login').set('X-Forwarded-For', fixed)
        .send({ loginType: 'username', username: 'budget.user' + i, password: OTHER_PASSWORD })).status);
    }
    assert.deepEqual(statuses, [...Array(20).fill(401), 429, 429]);
  });

  test('OpenAPI documents every resident auth operation', async () => {
    const spec = (await h.api.get('/api/openapi.json').expect(200)).body;
    for (const [path, method] of [['/login', 'post'], ['/refresh', 'post'], ['/forgot-password', 'post'], ['/forgot-password/verify-otp', 'post'],
      ['/reset-password', 'post'], ['/me', 'get'], ['/set-password', 'post'], ['/change-password', 'post'], ['/switch-society', 'post'], ['/my-societies', 'get'], ['/logout', 'post']]) {
      assert.ok(spec.paths['/resident/auth' + path]?.[method], method + ' ' + path);
    }
  });
});
