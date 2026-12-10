const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { enabled, startHarness } = require('./support.cjs');

/*
 * Repair requests raised from the Resident App (/resident/maintenance-requests). The records are the ones the Admin
 * Portal lists under /admin/maintenance/requests. Fictional data only; needs TEST_MONGODB_URI and TEST_REDIS_URL.
 */
describe('Resident repair requests', { skip: !enabled, timeout: 120000 }, () => {
  let h, M;
  const people = {}, flats = {};
  const call = (who, method, body, status = 200) => {
    const req = h.as(people[who])[method]('/api/v1/resident/maintenance-requests');
    return (body === undefined ? req : req.send(body)).expect(status).then(res => res.body.data ?? res.body);
  };
  const join = async (who, number, flat) => {
    people[who] = await h.person(number, 'Fictional ' + who);
    await M.SocietyMembership.create({ userId: people[who].user.id, societyId: flat.societyId, flatId: flat._id, residentType: 'OWNER', role: 'RESIDENT_OWNER',
      status: 'APPROVED', approvedAt: new Date() });
  };

  before(async () => {
    h = await startHarness();
    M = { ...require('../dist/resident/models.js'), ...require('../dist/platform/models.js') };
    for (const key of ['green', 'silver']) {
      const society = await M.Society.create({ name: 'Fictional ' + key, societyCode: key.toUpperCase() + 'MR', timezone: 'Asia/Kolkata' });
      const block = await M.Block.create({ societyId: society.id, blockName: 'Tower A', blockCode: 'A', totalFloors: 3 });
      for (const number of ['101', '102']) flats[key + number] = await M.Flat.create({ societyId: society.id, blockId: block.id, flatNumber: number, floorNumber: 1 });
    }
    await join('asha', '9811200010', flats.green101);
    await join('neighbour', '9811200011', flats.green102);
    await join('silver', '9811200012', flats.silver101);
    people.stranger = await h.person('9811200013', 'Fictional stranger');
  });
  after(() => h?.close());

  test('a resident raises a request for the active flat; the office sees the same record', async () => {
    const created = await call('asha', 'post', { title: 'Kitchen tap leaking', category: 'Plumbing', priority: 'HIGH', description: 'Drips all night.' }, 201);
    assert.equal(created.status, 'OPEN');
    assert.equal(created.raisedByMe, true);
    const stored = await M.MaintenanceRequest.findById(created.id).lean();
    assert.equal(String(stored.flatId), flats.green101.id);
    assert.equal(String(stored.societyId), flats.green101.societyId.toString());
    assert.equal(stored.source, 'RESIDENT');
    assert.ok(await M.AuditLog.exists({ action: 'maintenance.request.raised', resourceId: created.id }));
    // Default priority, no description.
    assert.equal((await call('asha', 'post', { title: 'Corridor bulb', category: 'Electrical' }, 201)).priority, 'MEDIUM');
    assert.deepEqual((await call('asha', 'get')).items.map(row => row.title), ['Corridor bulb', 'Kitchen tap leaking']);
  });

  test('requests stay within the flat and the society', async () => {
    assert.deepEqual((await call('neighbour', 'get')).items, []);
    assert.deepEqual((await call('silver', 'get')).items, []);
    assert.equal((await h.as(people.stranger).get('/api/v1/resident/maintenance-requests').expect(403)).body.error.code, 'MEMBERSHIP_REQUIRED');
  });

  test('input is validated, and the module switch and open-request cap are enforced', async () => {
    for (const body of [{ title: '', category: 'Plumbing' }, { title: 'x', category: 'Elevator' }, { title: 'x', category: 'Plumbing', priority: 'Normal' },
      { title: 'two\nlines', category: 'Plumbing' }, { title: 'x', category: 'Plumbing', flatId: flats.silver101.id }]) {
      await call('neighbour', 'post', body, 400);
    }
    await M.Society.updateOne({ _id: flats.green101.societyId }, { $set: { moduleConfig: { maintenance: false } } });
    assert.equal((await h.as(people.asha).get('/api/v1/resident/maintenance-requests').expect(403)).body.error.code, 'MODULE_DISABLED');
    await M.Society.updateOne({ _id: flats.green101.societyId }, { $unset: { moduleConfig: 1 } });
    await M.MaintenanceRequest.insertMany(Array.from({ length: 20 }, (_, index) => ({ societyId: flats.green102.societyId, flatId: flats.green102.id, title: 'Old ' + index, status: 'OPEN' })));
    assert.equal((await h.as(people.neighbour).post('/api/v1/resident/maintenance-requests').send({ title: 'One more', category: 'Other' }).expect(409)).body.error.code,
      'TOO_MANY_OPEN_REQUESTS');
  });
});
