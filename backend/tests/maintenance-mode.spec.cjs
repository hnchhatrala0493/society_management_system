const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');
const { categories, categoryBody } = require('../dist/society-settings/config.js');
const { rulesFrom } = require('../dist/society-settings/rules.js');
const { residentMaintenanceExempt } = require('../dist/society-settings/maintenance-mode.js');

/* Society maintenance mode of the Resident App and the Guard App, through the Resident API. Fictional data only. */
const keys = ['residentAppMaintenance', 'guardAppMaintenance'];
describe('Maintenance mode definitions', () => {
  test('one category per app, off by default, with a past or malformed time refused by the schema or the service', () => {
    for (const key of keys) {
      const category = categories.find(item => item.key === key);
      assert.ok(category, key);
      assert.deepEqual(category.fields.map(field => field.key), ['enabled', 'title', 'message', 'expectedEndAt']);
      const values = Object.fromEntries(category.fields.map(field => [field.key, field.default]));
      const body = change => categoryBody(category).safeParse({ revision: 'x'.repeat(24), values: { ...values, ...change } });
      assert.ok(body({}).success);
      assert.equal(body({ expectedEndAt: '2030-01-02T10:30:00+05:30' }).data.values.expectedEndAt, '2030-01-02T05:00:00.000Z');
      for (const wrong of [{ expectedEndAt: 'tomorrow' }, { title: '' }, { title: 'ab' }, { title: '<b>x</b>' }, { enabled: 'yes' }, { societyId: '507f1f77bcf86cd799439011' }]) {
        assert.ok(!body(wrong).success, key + ' ' + JSON.stringify(wrong));
      }
      assert.equal(category.fields[0].confirm.when, 'on');
    }
    const rules = rulesFrom(null);
    assert.equal(rules.residentAppMaintenance.enabled, false);
    assert.equal(rules.guardAppMaintenance.enabled, false);
  });
  test('only account, sign-in and society-switching paths stay open in the Resident API', () => {
    const open = path => residentMaintenanceExempt.some(pattern => pattern.test(path));
    for (const path of ['/auth/switch-society', '/resident/auth/logout', '/app/maintenance', '/profile', '/residents/me/memberships', '/resident-onboarding/societies', '/notifications/device', '/society/settings', '/society/settings/guard-app-maintenance']) assert.ok(open(path), path);
    for (const path of ['/dashboard/resident', '/notifications', '/visitors', '/society/services', '/residents/join-requests', '/societies/abc', '/amenities']) assert.ok(!open(path), path);
  });
});

describe('Maintenance mode (Resident API)', { skip: !enabled, timeout: 180000 }, () => {
  let h, M, User;
  const people = {}, flats = {}, socs = {};
  const settings = '/api/v1/society/settings';
  const category = async (who, key) => (await h.as(people[who]).get(settings).expect(200)).body.data.categories.find(item => item.key === key);
  async function save(who, key, change, status = 200) {
    const row = await category(who, key);
    const response = await h.as(people[who]).put(settings + '/' + row.path).send({ revision: row.revision, values: { ...row.values, ...change } });
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  }
  const status = async who => (await h.as(people[who]).get('/api/v1/app/maintenance').expect(200)).body.data;
  const live = (who, flat) => M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date() });

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/platform/models.js'), ...require('../dist/society-settings/models.js') };
    User = require('../dist/auth/models.js').User;
    for (const key of ['a', 'b']) {
      const society = await M.Society.create({ name: 'Fictional Maintenance ' + key.toUpperCase(), societyCode: 'MNT' + key.toUpperCase(), timezone: 'Asia/Kolkata', city: 'Surat',
        contact: { officeMobile: '+910000000' + (key === 'a' ? '111' : '222'), officeEmail: 'office-' + key + '@example.org' } });
      socs[key] = society.id;
      const block = await M.Block.create({ societyId: society.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 2 });
      for (let n = 101; n < 105; n++) flats[key + n] = await M.Flat.create({ societyId: society.id, blockId: block.id, flatNumber: String(n), floorNumber: 1 });
    }
    const person = async (who, number) => { people[who] = await h.person(number, 'Fictional ' + who); };
    await person('admin', '9811400001'); await live('admin', flats.a101);
    await M.AdminGrant.create({ userId: people.admin.user.id, societyId: socs.a, role: 'SOCIETY_ADMIN' });
    await person('adminB', '9811400002'); await live('adminB', flats.b101);
    await M.AdminGrant.create({ userId: people.adminB.user.id, societyId: socs.b, role: 'SOCIETY_ADMIN' });
    await person('resident', '9811400003'); await live('resident', flats.a102);
    await person('residentB', '9811400004'); await live('residentB', flats.b102);
    await person('committee', '9811400005'); await live('committee', flats.a103);
    await M.AdminGrant.create({ userId: people.committee.user.id, societyId: socs.a, role: 'COMMITTEE_MEMBER' });
    await person('both', '9811400006'); await live('both', flats.a104); await live('both', flats.b104);
  });
  after(async () => h?.close());

  test('1. Resident App maintenance is switched on alone, with its notice, and the Guard App setting is untouched', async () => {
    const guardBefore = await category('admin', 'guardAppMaintenance');
    const end = new Date(Date.now() + 3 * 3600_000).toISOString();
    const saved = (await save('admin', 'residentAppMaintenance', { enabled: true, title: 'Resident App paused', message: 'Upgrading the gate system.', expectedEndAt: end })).data;
    assert.equal(saved.values.enabled, true);
    assert.equal(saved.values.expectedEndAt, end);
    assert.ok(saved.updatedAt && saved.updatedBy === 'Fictional admin');
    const guardAfter = await category('admin', 'guardAppMaintenance');
    assert.deepEqual(guardAfter.values, guardBefore.values);
    assert.equal(guardAfter.values.enabled, false);
  });

  test('2. residents of that society get the notice and are refused by the server; their session is kept', async () => {
    const notice = await status('resident');
    assert.equal(notice.enabled, true);
    assert.equal(notice.societyId, socs.a);
    assert.equal(notice.title, 'Resident App paused');
    assert.equal(notice.message, 'Upgrading the gate system.');
    assert.ok(notice.expectedEndAt);
    assert.deepEqual(notice.contact, { phone: '+910000000111', email: 'office-a@example.org' });
    for (const path of ['/api/v1/dashboard/resident', '/api/v1/notifications', '/api/v1/dashboard/pending-actions']) {
      const refused = await h.as(people.resident).get(path).expect(503);
      assert.equal(refused.body.error.code, 'SOCIETY_MAINTENANCE', path);
      assert.equal(refused.body.message, 'Upgrading the gate system.');
      assert.equal(refused.body.error.details[0].societyId, socs.a);
      assert.equal(refused.body.error.details[0].title, 'Resident App paused');
    }
    // A write is refused too, whatever the body says.
    assert.equal((await h.as(people.resident).post('/api/v1/notifications/read').send({}).expect(503)).body.error.code, 'SOCIETY_MAINTENANCE');
    // Account paths work, and the same token keeps working: nobody is signed out.
    await h.as(people.resident).get('/api/v1/profile').expect(200);
    await h.as(people.resident).get('/api/v1/residents/me/memberships').expect(200);
    await h.as(people.resident).get('/api/v1/app/bootstrap').expect(200);
  });

  test('3. another society is not affected', async () => {
    const notice = await status('residentB');
    assert.equal(notice.enabled, false);
    assert.equal(notice.societyId, socs.b);
    assert.equal(notice.title, null);
    assert.equal(notice.contact, null);
    await h.as(people.residentB).get('/api/v1/dashboard/resident').expect(200);
    await h.as(people.adminB).get('/api/v1/notifications').expect(200);
  });

  test('4. a person in both societies is blocked only while A is active, and can switch to B', async () => {
    await h.as(people.both).post('/api/v1/auth/switch-society').send({ societyId: socs.a }).expect(200);
    assert.equal((await status('both')).enabled, true);
    await h.as(people.both).get('/api/v1/dashboard/resident').expect(503);
    await h.as(people.both).post('/api/v1/auth/switch-society').send({ societyId: socs.b }).expect(200);
    const notice = await status('both');
    assert.equal(notice.enabled, false);
    assert.equal(notice.societyId, socs.b);
    await h.as(people.both).get('/api/v1/dashboard/resident').expect(200);
  });

  test('5. Guard App maintenance is independent: switching one never changes the other', async () => {
    await save('admin', 'guardAppMaintenance', { enabled: true, title: 'Gate app paused', message: 'Exits only.' });
    assert.equal((await category('admin', 'residentAppMaintenance')).values.enabled, true);
    // Resident maintenance off: the guard switch stays on, and residents are back.
    await save('admin', 'residentAppMaintenance', { enabled: false });
    const guard = await category('admin', 'guardAppMaintenance');
    assert.equal(guard.values.enabled, true);
    assert.equal(guard.values.title, 'Gate app paused');
    assert.equal((await status('resident')).enabled, false);
    await h.as(people.resident).get('/api/v1/dashboard/resident').expect(200);
    // Guard maintenance off: the resident switch stays off, its saved notice is kept.
    await save('admin', 'guardAppMaintenance', { enabled: false });
    const resident = await category('admin', 'residentAppMaintenance');
    assert.equal(resident.values.enabled, false);
    assert.equal(resident.values.title, 'Resident App paused');
    const stored = await M.SocietySettings.findOne({ societyId: socs.a }).lean();
    assert.equal(stored.residentAppMaintenance.enabled, false);
    assert.equal(stored.guardAppMaintenance.enabled, false);
    assert.equal((await M.SocietySettings.findOne({ societyId: socs.b }).lean())?.residentAppMaintenance?.enabled ?? false, false);
  });

  test('6. a completion time in the past is refused', async () => {
    const refused = await save('admin', 'residentAppMaintenance', { expectedEndAt: new Date(Date.now() - 60_000).toISOString() }, 400);
    assert.equal(refused.error.code, 'PAST_DATE_TIME');
    assert.equal(refused.error.details[0].path, 'values.expectedEndAt');
  });

  test('7. only the Society Admin of the active society may change it, and only for that society', async () => {
    const row = await category('admin', 'residentAppMaintenance');
    const attempt = who => h.as(people[who]).put(settings + '/resident-app-maintenance').send({ revision: row.revision, values: { ...row.values, enabled: true } });
    for (const who of ['resident', 'committee']) assert.equal((await attempt(who).expect(403)).body.error.code, 'SOCIETY_ADMIN_REQUIRED', who);
    // A society id in the body is refused, and the admin of B with A's revision cannot touch A.
    await h.as(people.admin).put(settings + '/resident-app-maintenance').send({ revision: row.revision, values: { ...row.values, enabled: true, societyId: socs.b } }).expect(400);
    await attempt('adminB').expect(409);
    assert.equal((await category('admin', 'residentAppMaintenance')).values.enabled, false);
    // A Super Admin without a Society Admin grant is no exception.
    await User.updateOne({ _id: people.resident.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    await attempt('resident').expect(403);
    await User.updateOne({ _id: people.resident.user.id }, { $set: { platformRoles: [] } });
  });

  test('8. every change is in the change history and the audit log', async () => {
    const history = (await h.as(people.admin).get(settings + '/history?category=residentAppMaintenance').expect(200)).body.data.items;
    assert.equal(history.length, 2);
    assert.deepEqual(history[0].changes.map(change => change.field), ['enabled']);
    assert.deepEqual([history[0].changes[0].from, history[0].changes[0].to], [true, false]);
    assert.ok(history[1].changes.some(change => change.field === 'expectedEndAt' && change.label === 'Expected completion'));
    assert.equal((await h.as(people.admin).get(settings + '/history?category=guardAppMaintenance').expect(200)).body.data.items.length, 2);
    const audit = await M.AuditLog.find({ societyId: socs.a, action: /AppMaintenance\.updated$/ }).lean();
    assert.deepEqual(audit.map(row => row.action).sort(), ['society.settings.guardAppMaintenance.updated', 'society.settings.guardAppMaintenance.updated',
      'society.settings.residentAppMaintenance.updated', 'society.settings.residentAppMaintenance.updated']);
    assert.ok(audit.every(row => String(row.actorId) === people.admin.user.id));
  });
});
