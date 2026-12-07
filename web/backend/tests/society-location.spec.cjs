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
const { Block, Flat, Society, SocietyMembership } = require('../dist/backend/src/resident/models');
const { locationModels, City, Country, fold, PostalCode, State } = require('../dist/backend/src/locations/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Society registration with the location master, and block and flat setup, against a disposable MongoDB and Redis
 * (TEST_MONGODB_URI, TEST_REDIS_URL). Place names are real; societies and people are fictional.
 */
describe('Society registration with the location master', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const origin = 'http://localhost:5173';
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock', CORS_ORIGINS: origin });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'society-location-test', platform: 'web', appVersion: '1.0.0' };
  const societies = '/super-admin/societies';
  const tokens = {}, place = {};
  let api, redis, auth, society, admin;
  const call = (method, role, path, body) => {
    const req = api[method]('/api/v1' + path);
    if (tokens[role]) req.set('Authorization', 'Bearer ' + tokens[role]);
    if (method !== 'get') req.set('Origin', origin).set('X-MyEgate-Portal', '1');
    return body === undefined ? req : req.send(body);
  };
  const code = res => res.body.error?.code;
  const ahmedabad = extra => ({ countryId: place.india, stateId: place.gujarat, cityId: place.ahmedabad, ...extra });
  const registration = (name, address, extra) => ({ basic: { name, type: 'APARTMENT' }, address, ...extra });
  const detail = async (id, role = 'root') => (await call('get', role, (role === 'root' ? societies : '/admin/societies') + '/' + id).expect(200)).body.data;

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_soc_loc_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User, Session, AdminGrant, Society, Block, Flat, SocietyMembership, SocietyRoleBaseline, SocietyRoleRevision, ...setupModels, ...locationModels]
      .map(model => model.init()));
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    auth = new AuthService(config, new Challenges(config, redis, provider));
    const named = (model, name, rest) => model.create({ name, normalizedName: fold(name), ...rest });
    const india = await named(Country, 'India', { iso2: 'IN', iso3: 'IND', postalCodeRegex: '^(\\d{6})$', hasPostalCodes: true });
    const usa = await named(Country, 'United States', { iso2: 'US', iso3: 'USA' });
    const gujarat = await named(State, 'Gujarat', { countryId: india._id }), maharashtra = await named(State, 'Maharashtra', { countryId: india._id });
    const texas = await named(State, 'Texas', { countryId: usa._id });
    const inState = (name, state) => named(City, name, { countryId: state.countryId, stateId: state._id });
    const city = await inState('Ahmedabad', gujarat), surat = await inState('Surat', gujarat), mumbai = await inState('Mumbai', maharashtra);
    const postal = (postalCode, areaName, parent) => PostalCode.create({ countryId: parent.countryId, stateId: parent.stateId, cityId: parent._id,
      postalCode, normalizedCode: postalCode, areaName, normalizedArea: fold(areaName) });
    const navrangpura = await postal('380009', 'Navrangpura', city), athwa = await postal('395007', 'Athwa', surat);
    Object.assign(place, Object.fromEntries(Object.entries({ india, usa, gujarat, maharashtra, texas, ahmedabad: city, surat, mumbai, navrangpura, athwa })
      .map(([key, row]) => [key, String(row._id)])));
    const root = await User.create({ mobileNumber: '+919000005001', countryCode: '+91', fullName: 'Fictional Operator', platformRoles: ['SUPER_ADMIN'] });
    const nobody = await User.create({ mobileNumber: '+919000005003', countryCode: '+91', fullName: 'Fictional Nobody', mobileVerifiedAt: new Date() });
    tokens.root = (await auth.createSession(root, device, 'web-admin')).tokens.accessToken;
    tokens.nobody = (await auth.createSession(nobody, device, 'web-admin')).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('a society is registered in Ahmedabad with a verified master location', async () => {
    const created = (await call('post', 'root', societies, registration('Fictional Sabarmati Heights', ahmedabad({
      postalCodeId: place.navrangpura, area: 'Navrangpura', line1: '12 Test Road', city: 'Wrong text', state: 'Wrong text',
    }), { contact: { officeMobile: '+917912345678', officeEmail: 'office@example.test' } })).expect(200)).body.data;
    society = created.id;
    const row = await Society.findById(society).lean();
    assert.deepEqual([row.country, row.state, row.city, row.postalCode, row.locality, row.address, row.addressDetails.city],
      ['IN', 'Gujarat', 'Ahmedabad', '380009', 'Navrangpura', '12 Test Road', 'Ahmedabad']);
    assert.deepEqual(['countryId', 'stateId', 'cityId', 'postalCodeId'].map(key => String(row[key])), [place.india, place.gujarat, place.ahmedabad, place.navrangpura]);
    const { data } = await detail(society);
    assert.deepEqual([data.address.cityId, data.address.postalCodeId, data.address.city], [place.ahmedabad, place.navrangpura, 'Ahmedabad']);
  });

  test('invalid location combinations are rejected and nothing is saved', async () => {
    const before = await Society.countDocuments();
    const cases = [
      [ahmedabad({ stateId: place.maharashtra }), 'LOCATION_MISMATCH'], [ahmedabad({ cityId: place.mumbai }), 'LOCATION_MISMATCH'],
      [ahmedabad({ stateId: place.texas }), 'LOCATION_MISMATCH'], [ahmedabad({ postalCodeId: place.athwa }), 'POSTAL_CODE_MISMATCH'],
      [ahmedabad({ postalCode: '395007' }), 'POSTAL_CODE_MISMATCH'], [ahmedabad({ postalCodeId: place.navrangpura, postalCode: '380001' }), 'POSTAL_CODE_MISMATCH'],
      [ahmedabad({ cityId: 'a'.repeat(24) }), 'LOCATION_NOT_FOUND'], [ahmedabad({ postalCodeId: 'a'.repeat(24) }), 'LOCATION_NOT_FOUND'],
      [{ countryId: place.india }, 'LOCATION_INCOMPLETE'], [{ postalCodeId: place.navrangpura }, 'LOCATION_INCOMPLETE'], [ahmedabad({ cityId: 'x' }), 'VALIDATION_ERROR'],
    ];
    for (const [address, expected] of cases) {
      assert.equal(code(await call('post', 'root', societies, registration('Fictional Invalid Place', address)).expect(400)), expected, JSON.stringify(address));
    }
    await City.updateOne({ _id: place.surat }, { isActive: false });
    assert.equal(code(await call('post', 'root', societies, registration('Fictional Invalid Place', ahmedabad({ cityId: place.surat }))).expect(400)), 'LOCATION_INACTIVE');
    await City.updateOne({ _id: place.surat }, { isActive: true });
    assert.equal(await Society.countDocuments(), before);
  });

  test('duplicate societies are refused unless the operator confirms', async () => {
    const again = registration('fictional  SABARMATI heights', ahmedabad({ postalCodeId: place.navrangpura }));
    assert.equal(code(await call('post', 'root', societies, again).expect(409)), 'DUPLICATE_SOCIETY');
    assert.equal(code(await call('post', 'root', societies, registration('Fictional Sabarmati Heights', { city: 'ahmedabad', state: 'Gujarat' })).expect(409)), 'DUPLICATE_SOCIETY');
    await call('post', 'root', societies, registration('Fictional Sabarmati Heights', { countryId: place.india, stateId: place.gujarat, cityId: place.surat })).expect(200);
    const reg = { basic: { name: 'Fictional One', type: 'APARTMENT', registrationNumber: 'GUJ/1' }, address: {} };
    await call('post', 'root', societies, reg).expect(200);
    assert.equal(code(await call('post', 'root', societies, { ...reg, basic: { ...reg.basic, name: 'Fictional Two', registrationNumber: 'guj/1' } }).expect(409)), 'DUPLICATE_SOCIETY');
    await call('post', 'root', societies, { ...again, allowDuplicate: true }).expect(200);
  });

  test('editing keeps, changes and drops the location correctly', async () => {
    const save = async (address, expected = 200, extra = {}) => call('patch', 'root', societies + '/' + society, { version: (await detail(society)).version, data: { address }, ...extra }).expect(expected);
    // Saving what the form loaded keeps the link, even when the place has since been deactivated.
    await City.updateOne({ _id: place.ahmedabad }, { isActive: false });
    await save((await detail(society)).data.address);
    await City.updateOne({ _id: place.ahmedabad }, { isActive: true });
    assert.equal(String((await Society.findById(society).lean()).cityId), place.ahmedabad);
    assert.equal(code(await save(ahmedabad({ cityId: place.mumbai }), 400)), 'LOCATION_MISMATCH');
    // Older clients send text only: same place keeps the link, another place drops it.
    await save({ line1: '14 Test Road', city: 'Ahmedabad', state: 'Gujarat', country: 'IN', postalCode: '380009', area: 'Navrangpura' });
    let row = await Society.findById(society).lean();
    assert.deepEqual([String(row.cityId), String(row.postalCodeId), row.address], [place.ahmedabad, place.navrangpura, '14 Test Road']);
    await save({ line1: '14 Test Road', city: 'Vadodara', state: 'Gujarat', country: 'IN' });
    row = await Society.findById(society).lean();
    assert.deepEqual([row.cityId, row.postalCodeId, row.locality, row.city], [undefined, undefined, undefined, 'Vadodara']);
    const back = ahmedabad({ postalCodeId: place.navrangpura, area: 'Navrangpura', line1: '14 Test Road' });
    assert.equal(code(await save(back, 409)), 'DUPLICATE_SOCIETY');
    await save(back, 200, { allowDuplicate: true });
    // Saving another section leaves the location alone.
    await call('patch', 'root', societies + '/' + society, { version: (await detail(society)).version, data: { basic: { name: 'Fictional Sabarmati Towers', type: 'APARTMENT' } } }).expect(200);
    row = await Society.findById(society).lean();
    assert.deepEqual([row.name, String(row.cityId), row.setup.address.cityId, row.setup.address.city], ['Fictional Sabarmati Towers', place.ahmedabad, undefined, 'Ahmedabad']);
    const clash = { version: (await detail(society)).version, data: { basic: { name: 'Fictional Sabarmati Heights', type: 'APARTMENT' } } };
    assert.equal(code(await call('patch', 'root', societies + '/' + society, clash).expect(409)), 'DUPLICATE_SOCIETY');
  });

  test('a draft carries its location through to activation', async () => {
    const data = { basic: { name: 'Fictional Draft Residency', type: 'APARTMENT' }, address: ahmedabad({ line1: '1 Draft Road', timezone: 'Asia/Kolkata' }),
      infrastructure: { blocks: [{ code: 'A', name: 'A Wing', floors: 1, flatsPerFloor: 2 }] } };
    const draft = (await call('post', 'root', '/admin/societies', data).expect(200)).body.data;
    const loaded = await detail(draft.id);
    await call('patch', 'root', '/admin/societies/' + draft.id, { version: loaded.version, data: loaded.data }).expect(200);
    await call('post', 'root', '/admin/societies/' + draft.id + '/activate').expect(200);
    const row = await Society.findById(draft.id).lean();
    assert.deepEqual([row.status, String(row.cityId), row.city], ['ACTIVE', place.ahmedabad, 'Ahmedabad']);
  });

  test('the initial Society Admin needs a verified account', async () => {
    const input = { mobileNumber: '+919876500002', fullName: 'Fictional Admin' };
    assert.equal(code(await call('post', 'root', societies + '/' + society + '/admins', { ...input, status: 'APPROVED' }).expect(400)), 'VERIFICATION_REQUIRED');
    await call('post', 'root', societies + '/' + society + '/admins', input).expect(200);
    admin = await User.findOne({ mobileNumber: input.mobileNumber });
    assert.equal((await AdminGrant.findOne({ userId: admin.id, societyId: society })).status, 'PENDING');
    tokens.admin = (await auth.createSession(admin, device, 'web-admin')).tokens.accessToken;
    await call('get', 'admin', '/admin/societies/' + society).expect(403);
    await User.updateOne({ _id: admin.id }, { mobileVerifiedAt: new Date() });
    await call('post', 'root', societies + '/' + society + '/admins', { ...input, status: 'APPROVED' }).expect(200);
    tokens.admin = (await auth.createSession(admin, device, 'web-admin')).tokens.accessToken;
    assert.equal((await detail(society, 'admin')).id, society);
  });

  test('location choices: administrators only, active places only', async () => {
    const list = async (path, role = 'admin') => (await call('get', role, '/locations/' + path).expect(200)).body.data.items;
    assert.deepEqual((await list('states?countryId=' + place.india)).map(row => row.name), ['Gujarat', 'Maharashtra']);
    assert.deepEqual((await list('cities?stateId=' + place.gujarat, 'root')).map(row => row.name), ['Ahmedabad', 'Surat']);
    assert.deepEqual((await list('postal-codes?cityId=' + place.ahmedabad + '&q=Nav')).map(row => row.postalCode), ['380009']);
    const [hit] = await list('postal-codes/search?exact=false&code=3800&countryId=' + place.india);
    assert.deepEqual([hit.areaName, hit.city.name, hit.state.name], ['Navrangpura', 'Ahmedabad', 'Gujarat']);
    await State.updateOne({ _id: place.maharashtra }, { isActive: false });
    assert.deepEqual((await list('states?countryId=' + place.india)).map(row => row.name), ['Gujarat']);
    const master = async path => (await call('get', 'admin', '/master/' + path).expect(200)).body.data.items.map(row => row.name);
    assert.deepEqual(await master('countries?search=ind'), ['India']);
    assert.deepEqual(await master('states?countryId=' + place.india + '&search=guj'), ['Gujarat']);
    assert.deepEqual(await master('cities?stateId=' + place.gujarat + '&search=ahm'), ['Ahmedabad']);
    await call('get', 'admin', '/master/cities').expect(400);
    await call('get', 'nobody', '/master/countries').expect(403);
    await call('get', 'anonymous', '/master/countries').expect(401);
    await call('get', 'admin', '/locations/countries?status=all').expect(400);
    await call('get', 'nobody', '/locations/countries').expect(403);
    await call('get', 'anonymous', '/locations/countries').expect(401);
  });

  test('the Society Admin sets up blocks and flats', async () => {
    const records = '/admin/societies/' + society + '/records/';
    const add = async (kind, body, status = 200) => (await call('post', 'admin', records + kind, body).expect(status)).body;
    const block = (await add('blocks', { blockName: 'A Wing', blockCode: 'A' })).data.id;
    assert.equal((await Block.findById(block).lean()).totalFloors, 0);
    assert.equal((await add('blocks', { blockName: 'Again', blockCode: 'A', totalFloors: 2 }, 409)).error.code, 'DUPLICATE_RECORD');
    await add('floors', { blockId: block, floorNumber: 1 });
    const flat = (await add('flats', { blockId: block, floorNumber: 1, flatNumber: '101a', flatType: '2BHK' })).data.id;
    assert.equal((await add('flats', { blockId: block, floorNumber: 1, flatNumber: '101A' }, 409)).error.code, 'DUPLICATE_RECORD');
    const other = (await add('blocks', { blockName: 'B Wing', blockCode: 'B', totalFloors: 3 })).data.id;
    await add('floors', { blockId: other, floorNumber: 1 });
    const spare = (await add('flats', { blockId: other, floorNumber: 1, flatNumber: '101A', status: 'INACTIVE' })).data.id;
    for (const role of ['owner', 'tenant']) {
      const user = await User.create({ mobileNumber: '+91900000' + (role === 'owner' ? '5101' : '5102'), countryCode: '+91', fullName: 'Fictional ' + role });
      await new SocietyMembership({ userId: user.id, societyId: society, flatId: flat, residentType: role.toUpperCase(), role: 'RESIDENT_' + role.toUpperCase(), status: 'APPROVED' }).save();
    }
    const { items } = (await call('get', 'admin', records + 'flats').expect(200)).body.data;
    assert.deepEqual(items.map(row => [row.flatNumber, row.blockName, row.status, row.owners, row.tenants]),
      [['101A', 'A Wing', 'ACTIVE', 1, 1], ['101A', 'B Wing', 'INACTIVE', 0, 0]]);
    assert.ok(!JSON.stringify(items).includes('Fictional'));
    const status = (kind, id, value, expected) => call('patch', 'admin', records + kind + '/' + id, { status: value }).expect(expected);
    await status('flats', spare, 'ACTIVE', 200);
    await status('flats', spare, 'INACTIVE', 200);
    assert.equal(code(await status('flats', flat, 'INACTIVE', 409)), 'RECORD_IN_USE');
    assert.equal(code(await status('blocks', block, 'INACTIVE', 409)), 'RECORD_IN_USE');
    const elsewhere = await Society.findOne({ name: 'Fictional Draft Residency' });
    await call('post', 'admin', '/admin/societies/' + elsewhere.id + '/records/blocks', { blockName: 'X', blockCode: 'X' }).expect(403);
    await call('post', 'nobody', records + 'blocks', { blockName: 'X', blockCode: 'X' }).expect(403);
    await call('post', 'admin', societies, registration('Fictional Own', {})).expect(403);
  });

  test('the society is deactivated and activated by the platform only', async () => {
    await call('patch', 'admin', societies + '/' + society + '/status', { status: 'INACTIVE' }).expect(403);
    await call('patch', 'root', societies + '/' + society + '/status', { status: 'INACTIVE' }).expect(200);
    assert.equal((await Society.findById(society)).status, 'INACTIVE');
    await call('patch', 'root', societies + '/' + society + '/status', { status: 'ACTIVE' }).expect(200);
  });
});
