const assert = require('node:assert/strict');
const { test, before, after, describe } = require('node:test');
const { Society, Block, Flat, SocietyMembership } = require('../dist/resident/models.js');
const { ServiceCategory, SocietyServiceProvider, prepareSocietyServices } = require('../dist/society-services/models.js');
const { createProvider, setProviderStatus, archiveProvider } = require('../dist/society-services/service.js');
const { enabled, startHarness } = require('./support.cjs');

/* Resident side of the service directory. Providers are created through the same functions the Admin Web API calls. */
describe('Society service directory (Resident API)', { skip: !enabled, timeout: 120000 }, () => {
  const path = '/api/v1/resident/society-services';
  let h; let a; let b; let blocks; let flats; let categories; let people;
  const actor = society => ({ id: people.a1.user.id, societyId: society.id, audit: async () => {} });
  const add = (society, changes) => createProvider(actor(society), { categoryId: categories.plumbing, providerName: 'Fictional', serviceName: 'Service',
    primaryContact: '+919876543210', ...changes });
  const list = async (account, query = '') => (await h.as(account).get(path + query).expect(200)).body.data;
  const names = async (account, query) => (await list(account, query)).items.map(item => item.providerName);
  const join = (account, flat, changes = {}) => new SocietyMembership({ userId: account.user.id, societyId: flat.societyId, flatId: flat.id,
    residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date(), ...changes }).save();

  before(async () => {
    h = await startHarness();
    await prepareSocietyServices();
    categories = Object.fromEntries((await ServiceCategory.find().lean()).map(row => [row.slug, String(row._id)]));
    [a, b] = await Society.create([{ name: 'Fictional Society A', societyCode: 'SVCA' }, { name: 'Fictional Society B', societyCode: 'SVCB' }]);
    blocks = await Block.create([[a, 'A1'], [a, 'A2'], [b, 'B1']].map(([society, code]) => ({ societyId: society.id, blockName: code, blockCode: code, totalFloors: 2 })));
    flats = [];
    for (const block of blocks) flats.push(await Flat.create({ societyId: block.societyId, blockId: block.id, flatNumber: '101', floorNumber: 1 }));
    people = {};
    for (const [index, name] of ['a1', 'a2', 'b1', 'pending', 'movedOut', 'both'].entries()) people[name] = await h.person('900000607' + index, 'Fictional ' + name);
    await join(people.a1, flats[0]);
    await join(people.a2, flats[1], { residentType: 'TENANT', role: 'RESIDENT_TENANT' });
    await join(people.b1, flats[2]);
    await join(people.pending, flats[0], { status: 'PENDING' });
    await join(people.movedOut, flats[0], { moveOutDate: new Date(Date.now() - 1000) });
    await join(people.both, flats[0]);
    await join(people.both, flats[2]);

    await add(a, { providerName: 'Plumber A', alternateContact: '+912223456789', availableTiming: '9 AM – 6 PM', description: 'Taps' });
    await add(a, { providerName: 'Electrician A1', categoryId: categories.electrician, coverage: 'SELECTED_BLOCKS', blockIds: [blocks[0].id] });
    await add(a, { providerName: 'AC A', serviceName: 'Split unit fitting', categoryId: categories['ac-installation'] });
    const off = await add(a, { providerName: 'Inactive A' });
    await setProviderStatus(actor(a), off.id, { isActive: false });
    const gone = await add(a, { providerName: 'Archived A' });
    await archiveProvider(actor(a), gone.id);
    await add(b, { providerName: 'Plumber B' });
  });
  after(async () => h?.close());

  test('categories need a session and come in display order', async () => {
    await h.api.get('/api/v1/service-categories').expect(401);
    const { items } = (await h.as(people.pending).get('/api/v1/service-categories').expect(200)).body.data;
    assert.equal(items.length, 12);
    assert.deepEqual([items[0].name, items[11].name], ['Plumbing', 'Other Services']);
  });

  test('a resident sees active providers with contact details, grouped in category order', async () => {
    const data = await list(people.a1);
    assert.deepEqual(data.items.map(item => item.providerName), ['Plumber A', 'AC A', 'Electrician A1']);
    const { id, category, ...plumber } = data.items[0];
    assert.ok(id);
    assert.equal(category.slug, 'plumbing');
    assert.deepEqual(plumber, { providerName: 'Plumber A', serviceName: 'Service', primaryContact: '+919876543210', alternateContact: '+912223456789',
      description: 'Taps', availableTiming: '9 AM – 6 PM', address: null }); // and no internal fields
    assert.equal(data.items[1].alternateContact, null);
    assert.deepEqual(data.categories.map(row => [row.slug, row.count]), [['plumbing', 1], ['ac-installation', 1], ['electrician', 1]]);
    assert.deepEqual(data.society, { id: a.id, name: 'Fictional Society A' });
  });

  test('inactive and archived providers stay hidden, and reappear when activated', async () => {
    const row = await SocietyServiceProvider.findOne({ providerName: 'Inactive A' });
    await setProviderStatus(actor(a), row.id, { isActive: true });
    assert.ok((await names(people.a1)).includes('Inactive A'));
    await setProviderStatus(actor(a), row.id, { isActive: false });
    const seen = await names(people.a1);
    assert.ok(!seen.includes('Inactive A') && !seen.includes('Archived A'));
  });

  test('selected-block providers show only in those blocks; all-block providers show everywhere', async () => {
    assert.deepEqual(await names(people.a2), ['Plumber A', 'AC A']);
    assert.ok(!(await list(people.a2)).categories.some(row => row.slug === 'electrician'));
    assert.deepEqual(await names(people.a2, '?search=Electrician'), []);
    assert.deepEqual(await names(people.a2, '?categoryId=' + categories.electrician), []);
  });

  test('societies are isolated and client-supplied society or block ids are refused', async () => {
    assert.deepEqual(await names(people.b1), ['Plumber B']);
    for (const query of ['?societyId=' + a.id, '?blockId=' + blocks[0].id, '?isActive=false', '?status=all', '?search[$gt]=']) {
      await h.as(people.b1).get(path + query).expect(400);
    }
  });

  test('only approved, current residents get contact details', async () => {
    await h.api.get(path).expect(401);
    for (const name of ['pending', 'movedOut']) {
      assert.equal((await h.as(people[name]).get(path).expect(403)).body.error.code, 'MEMBERSHIP_REQUIRED');
    }
    await SocietyMembership.updateOne({ userId: people.a2.user.id }, { $set: { status: 'SUSPENDED' } });
    await h.as(people.a2).get(path).expect(403);
    await SocietyMembership.updateOne({ userId: people.a2.user.id }, { $set: { status: 'APPROVED' } });
    await Society.updateOne({ _id: b.id }, { $set: { status: 'SUSPENDED' } });
    await h.as(people.b1).get(path).expect(403);
    await Society.updateOne({ _id: b.id }, { $set: { status: 'ACTIVE' } });
  });

  test('a resident of two societies sees only the selected one', async () => {
    assert.equal((await h.as(people.both).get(path).expect(409)).body.error.code, 'SELECT_MEMBERSHIP');
    for (const [society, expected] of [[b, 'Plumber B'], [a, 'Plumber A']]) {
      await h.as(people.both).post('/api/v1/auth/switch-society').send({ societyId: society.id }).expect(200);
      assert.equal((await names(people.both))[0], expected);
    }
  });

  test('search, category filter and paging', async () => {
    assert.deepEqual(await names(people.a1, '?search=plumber'), ['Plumber A']);
    assert.deepEqual(await names(people.a1, '?search=ac%20install'), ['AC A']); // category name
    assert.deepEqual(await names(people.a1, '?search=SPLIT'), ['AC A']); // service name
    assert.deepEqual(await names(people.a1, '?search=.*'), []);
    assert.deepEqual(await names(people.a1, '?categoryId=' + categories.electrician), ['Electrician A1']);
    const page = await list(people.a1, '?page=2&limit=2');
    assert.deepEqual([page.items.length, page.pagination], [1, { page: 2, limit: 2, total: 3, hasMore: false }]);
  });

  test('a deactivated category hides its providers', async () => {
    await ServiceCategory.updateOne({ slug: 'plumbing' }, { $set: { isActive: false } });
    assert.deepEqual(await names(people.a1), ['AC A', 'Electrician A1']);
    await ServiceCategory.updateOne({ slug: 'plumbing' }, { $set: { isActive: true } });
  });

  test('management routes do not exist on the Resident API', async () => {
    for (const method of ['get', 'post']) await h.as(people.a1)[method]('/api/v1/admin/society-services').expect(404);
  });
});
