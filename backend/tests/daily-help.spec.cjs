const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');

/*
 * Daily help through the Resident API. Administrator steps call the shared service the Admin API uses; gate visits are
 * written the way the Guard API writes them. Fictional data only; needs TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Daily help (Resident API)', { skip: !enabled, timeout: 180000 }, () => {
  let h, M, D, S;
  const people = {}, flats = {}, socs = {};
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const base = '/api/v1/resident/daily-help';
  const admin = (societyId = socs.green) => ({ id: people.admin.user.id, societyId, audit: async () => {} });
  const call = async (who, method, path, body, status = 200) => {
    const req = h.as(people[who])[method](base + path);
    const res = await (body === undefined ? req : req.send(body));
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data ?? res.body;
  };
  const code = async (who, method, path, body, status) => (await call(who, method, path, body, status)).error.code;
  const input = (extra = {}) => ({ fullName: 'Mina Helper', mobileNumber: '98222 00001', helperType: 'HOUSE_MAID', ...extra });
  const join = async (who, number, name, flat, residentType) => {
    people[who] = await h.person(number, name);
    await M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType, role: { OWNER: 'RESIDENT_OWNER', TENANT: 'RESIDENT_TENANT', FAMILY_MEMBER: 'FAMILY_MEMBER' }[residentType], status: 'APPROVED', approvedAt: new Date() });
  };
  const decide = (id, what, options, societyId) => S.decideHelper(admin(societyId), id, what, options);
  const notes = async (who, type) => M.Notification.countDocuments({ userId: people[who].user.id, type });

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/platform/models.js') };
    D = require('../dist/daily-help/models.js'); S = require('../dist/daily-help/service.js');
    for (const [key, name] of [['green', 'Fictional Green'], ['silver', 'Fictional Silver']]) {
      const society = await M.Society.create({ name, societyCode: key.toUpperCase() + 'DH', timezone: 'Asia/Kolkata' });
      socs[key] = society.id;
      const block = await M.Block.create({ societyId: society.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 3 });
      for (const number of ['101', '102']) flats[key + number] = await M.Flat.create({ societyId: society.id, blockId: block.id, flatNumber: number, floorNumber: 1 });
    }
    people.admin = await h.person('9811200001', 'Admin');
    people.manager = await h.person('9811200002', 'Manager');
    await M.AdminGrant.create({ userId: people.admin.user.id, societyId: socs.green, role: 'SOCIETY_ADMIN' });
    await M.AdminGrant.create({ userId: people.manager.user.id, societyId: socs.green, role: 'SOCIETY_MANAGER' });
    await join('owner', '9811200010', 'Asha Owner', flats.green101, 'OWNER');
    await join('tenant', '9811200011', 'Tara Tenant', flats.green101, 'TENANT');
    await join('family', '9811200012', 'Farah Family', flats.green101, 'FAMILY_MEMBER');
    await join('neighbour', '9811200013', 'Neel Neighbour', flats.green102, 'TENANT');
    await join('silver', '9811200014', 'Sil Ver', flats.silver101, 'OWNER');
    people.stranger = await h.person('9811200015', 'No Flat');
  });
  after(() => h?.close());

  let id;
  test('add: waits for approval, tells the Society Admin only, and never stores or returns the identity number', async () => {
    const made = await call('owner', 'post', '', input({ identityType: 'AADHAAR', identityNumber: '1234 5678 9012', workingDays: ['WED', 'MON'], preferredArrivalTime: '07:30', emergencyContact: { name: 'Ravi', mobileNumber: '9822200099' } }), 201);
    id = made.id;
    assert.deepEqual([made.status, made.identityLast4, made.mobileNumber, made.flat, made.workingDays], ['PENDING', '9012', '+919822200001', 'A-101', ['MON', 'WED']]);
    assert.ok(!JSON.stringify(made).includes('123456789012'));
    assert.ok(!JSON.stringify(await D.DomesticStaff.findById(id).lean()).includes('12345678'));
    assert.equal(await notes('admin', 'DAILY_HELP_REQUESTED'), 1);
    assert.equal(await notes('manager', 'DAILY_HELP_REQUESTED'), 0);
    const list = await call('owner', 'get', '');
    assert.deepEqual([list.summary, list.canManage], [{ total: 1, approved: 0, pending: 1, inactive: 0 }, true]);
    assert.deepEqual([list.items[0].mobileNumber, list.items[0].maskedMobile, list.items[0].identityLast4], [null, '+91******0001', null]);
    const { AuditLog } = M;
    if (AuditLog) assert.ok(await AuditLog.exists({ action: 'daily_help.registered', resourceId: id }));
  });

  test('validation', async () => {
    for (const extra of [{ mobileNumber: '123' }, { fullName: '<b>x</b>' }, { helperType: 'PILOT' }, { preferredArrivalTime: '25:00' }, { societyId: socs.silver }, { flatId: String(flats.green102._id) }, { approvalStatus: 'APPROVED' }]) await call('owner', 'post', '', input(extra), 400);
    assert.equal(await code('owner', 'post', '', input({ mobileNumber: '9822200002', helperType: 'OTHER' }), 400), 'OTHER_WORK_REQUIRED');
    assert.equal(await code('owner', 'post', '', input({ mobileNumber: '9822200002', identityType: 'PAN', identityNumber: 'ABC' }), 400), 'INVALID_IDENTITY');
    assert.equal(await code('owner', 'post', '', input({ mobileNumber: '9822200002', identityType: 'PAN' }), 400), 'IDENTITY_NUMBER_REQUIRED');
    await call('owner', 'patch', '/' + id, {}, 400);
  });

  test('duplicates are refused, also when sent at the same moment; another flat may register the same person', async () => {
    assert.equal(await code('owner', 'post', '', input(), 409), 'DAILY_HELP_DUPLICATE');
    const twice = await Promise.all([1, 2, 3].map(() => h.as(people.owner).post(base).send(input({ mobileNumber: '9822200003', fullName: 'Race Cook', helperType: 'COOK' }))));
    assert.deepEqual(twice.map(res => res.status).sort(), [201, 409, 409]);
    await call('neighbour', 'post', '', input(), 201);
  });

  test('who may look and who may change; other flats and societies see nothing', async () => {
    assert.equal((await call('family', 'get', '')).canManage, false);
    const seen = await call('family', 'get', '/' + id);
    assert.deepEqual([seen.mobileNumber, seen.identityLast4, seen.emergencyContact], [null, null, null]);
    for (const who of ['family', 'tenant']) { // the owner is the primary member here
      assert.equal(await code(who, 'post', '', input({ mobileNumber: '9822200004' }), 403), 'PRIMARY_MEMBER_REQUIRED');
      await call(who, 'patch', '/' + id, { fullName: 'Changed' }, 403);
      await call(who, 'patch', '/' + id + '/deactivate', {}, 403);
      await call(who, 'post', '/' + id + '/qr', {}, 403);
    }
    for (const who of ['neighbour', 'silver']) {
      for (const path of ['', '/attendance', '/qr', '/photo']) await call(who, 'get', '/' + id + path, undefined, 404);
      await call(who, 'patch', '/' + id, { fullName: 'Changed' }, 404);
      await call(who, 'patch', '/' + id + '/deactivate', {}, 404);
    }
    assert.equal((await call('silver', 'get', '')).items.length, 0);
    await call('stranger', 'get', '', undefined, 403);
    await h.api.get(base).expect(401);
  });

  test('approval, then editing who the helper is asks again', async () => {
    assert.equal(await code('owner', 'post', '/' + id + '/qr', {}, 409), 'DAILY_HELP_NOT_APPROVED');
    const both = await Promise.allSettled([decide(id, 'approve', { identityVerified: true }), decide(id, 'approve')]);
    assert.equal(both.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(await notes('owner', 'DAILY_HELP_APPROVED'), 1); // told once
    await call('owner', 'patch', '/' + id, { preferredArrivalTime: '08:00', address: 'Fictional Street' });
    assert.equal((await call('owner', 'get', '/' + id)).status, 'APPROVED');
    const { token } = await call('owner', 'post', '/' + id + '/qr', {}, 201);
    assert.ok(token.startsWith('MEH1.' + id));
    const edited = await call('owner', 'patch', '/' + id, { fullName: 'Mina Devi' });
    assert.deepEqual([edited.status, edited.verificationStatus], ['PENDING', 'UNVERIFIED']);
    assert.equal((await call('owner', 'get', '/' + id + '/qr')).token, null);
    await decide(id, 'approve');
    const photo = await h.as(people.owner).post(base + '/' + id + '/photo').set('Content-Type', 'image/png').send(png).expect(201);
    assert.equal(photo.body.data.status, 'PENDING');
    await h.as(people.owner).post(base + '/' + id + '/photo').set('Content-Type', 'image/png').send(Buffer.from('not an image')).expect(400);
    await h.as(people.family).get(base + '/' + id + '/photo').expect(200).expect('Content-Type', /png/);
    await decide(id, 'approve');
  });

  test('QR: signed, replaceable and revocable; the key is never returned', async () => {
    const first = await call('owner', 'post', '/' + id + '/qr', {}, 201);
    assert.equal((await call('owner', 'get', '/' + id + '/qr')).token, first.token);
    const days = (Date.parse(first.expiresAt) - Date.now()) / 86400e3;
    assert.ok(days > 29 && days <= 30);
    const second = await call('owner', 'post', '/' + id + '/qr', {}, 201);
    assert.notEqual(second.token, first.token);
    assert.equal((await call('owner', 'delete', '/' + id + '/qr')).token, null);
    assert.equal((await call('owner', 'get', '/' + id + '/qr')).token, null);
    await call('owner', 'post', '/' + id + '/qr', {}, 201);
    assert.ok(!JSON.stringify([await call('owner', 'get', ''), await call('owner', 'get', '/' + id)]).includes('qrKey'));
  });

  test('deactivate and reactivate', async () => {
    assert.equal((await call('owner', 'patch', '/' + id + '/deactivate', {})).status, 'INACTIVE');
    assert.equal((await call('owner', 'get', '/' + id + '/qr')).token, null);
    assert.equal((await call('owner', 'patch', '/' + id + '/deactivate', {})).status, 'INACTIVE'); // repeating is harmless
    const again = await call('owner', 'post', '', input({ fullName: 'Same number' }), 201);
    assert.equal(await code('owner', 'patch', '/' + id + '/reactivate', {}, 409), 'DAILY_HELP_DUPLICATE');
    await call('owner', 'patch', '/' + again.id + '/deactivate', {});
    assert.equal((await call('owner', 'patch', '/' + id + '/reactivate', {})).status, 'APPROVED');
  });

  test('rejection carries its reason and editing resubmits', async () => {
    const row = await call('owner', 'post', '', input({ mobileNumber: '9822200005', fullName: 'Reject Me' }), 201);
    await decide(row.id, 'reject', { reason: 'Photo missing' });
    const seen = await call('owner', 'get', '/' + row.id);
    assert.deepEqual([seen.status, seen.rejectionReason], ['REJECTED', 'Photo missing']);
    assert.equal(await notes('owner', 'DAILY_HELP_REJECTED'), 1);
    assert.equal(await code('owner', 'patch', '/' + row.id + '/reactivate', {}, 409), 'DAILY_HELP_REJECTED');
    assert.equal((await call('owner', 'patch', '/' + row.id, { address: 'Now complete' })).status, 'PENDING');
  });

  test('suspension follows the person and cannot be undone by a resident', async () => {
    await call('owner', 'post', '/' + id + '/suspension-request', { reason: 'Keys went missing' });
    assert.equal(await code('owner', 'post', '/' + id + '/suspension-request', { reason: 'Again' }, 409), 'ALREADY_REQUESTED');
    assert.equal(await notes('admin', 'DAILY_HELP_SUSPENSION_REQUESTED'), 1);
    await decide(id, 'suspend', { reason: 'Under enquiry' });
    assert.equal((await call('owner', 'get', '/' + id)).status, 'SUSPENDED');
    for (const [method, path, body] of [['patch', '', { fullName: 'X Y' }], ['patch', '/deactivate', {}], ['patch', '/reactivate', {}]]) assert.equal(await code('owner', method, '/' + id + path, body, 409), 'DAILY_HELP_SUSPENDED');
    assert.equal(await code('owner', 'post', '', input(), 409), 'DAILY_HELP_DUPLICATE');
    const other = await D.DomesticStaff.findOne({ flatId: flats.green102._id });
    await assert.rejects(decide(String(other._id), 'approve'), error => error.code === 'DAILY_HELP_PERSON_SUSPENDED');
    await assert.rejects(decide(id, 'reactivate', {}, socs.silver), error => error.status === 404 || error.statusCode === 404 || error.code === 'NOT_FOUND');
    await decide(id, 'reactivate');
    assert.equal((await call('owner', 'get', '/' + id)).status, 'APPROVED');
  });

  test('attendance: totals by day, date range, and a visit registered for another flat of the same person', async () => {
    const other = await D.DomesticStaff.findOne({ flatId: flats.green102._id });
    const visit = (inAt, outAt, extra = {}) => D.StaffAttendance.create({ societyId: socs.green, staffId: id, inAt: new Date(inAt), ...(outAt && { outAt: new Date(outAt) }), ...extra });
    await visit('2026-03-10T02:00:00Z', '2026-03-10T03:30:00Z');
    await visit('2026-03-10T19:00:00Z', '2026-03-10T19:30:00Z'); // already 11 March in India
    await visit('2026-03-12T02:00:00Z', '2026-03-12T03:00:00Z', { staffId: other._id, linkedStaffIds: [other._id, id] });
    await visit('2026-04-01T02:00:00Z', '2026-04-01T03:00:00Z');
    const march = await call('family', 'get', '/' + id + '/attendance?from=2026-03-01&to=2026-03-31');
    assert.deepEqual(march.summary, { visits: 3, daysPresent: 3, totalMinutes: 180 });
    assert.deepEqual(march.days.map(item => item.date), ['2026-03-12', '2026-03-11', '2026-03-10']);
    assert.equal((await call('owner', 'get', '/' + id + '/attendance?from=2026-03-01&to=2026-03-31&limit=1&page=2')).items.length, 1);
    await call('owner', 'get', '/' + id + '/attendance?from=2026-03-31&to=2026-03-01', undefined, 400);
    await visit(new Date(), null, { open: true });
    const shown = await call('owner', 'get', '/' + id);
    assert.deepEqual([shown.inside, shown.lastExitAt], [true, '2026-04-01T03:00:00.000Z']);
  });

  test('a switched-off module is refused', async () => {
    await M.Society.updateOne({ _id: socs.green }, { $set: { 'moduleConfig.dailyHelp': false } });
    assert.equal(await code('owner', 'get', '', undefined, 403), 'MODULE_DISABLED');
    await M.Society.updateOne({ _id: socs.green }, { $unset: { 'moduleConfig.dailyHelp': 1 } });
    await M.SocietySettings.updateOne({ societyId: socs.green }, { $set: { dailyHelpEnabled: false } }, { upsert: true });
    assert.equal(await code('owner', 'get', '', undefined, 403), 'MODULE_DISABLED');
  });
});
