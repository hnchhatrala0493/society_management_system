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
const { locationModels, City, Country, PostalCode, State } = require('../dist/backend/src/locations/models');
const { AdminGrant } = require('../dist/web/backend/src/access');
const { seedRoleRegistry } = require('../dist/web/backend/src/role-registry');
const { SocietyRoleBaseline, SocietyRoleRevision } = require('../dist/web/backend/src/society-role-policy');
const { AuditLog, setupModels } = require('../dist/web/backend/src/setup/models');

/*
 * Location Master Management (Admin Web), against a disposable MongoDB and Redis (TEST_MONGODB_URI, TEST_REDIS_URL).
 * Place names follow real formats; no resident data is used.
 */
describe('Location master management (Admin Web)', { skip: !(process.env.TEST_MONGODB_URI && process.env.TEST_REDIS_URL), timeout: 120000 }, () => {
  const random = () => randomBytes(32).toString('hex');
  const origin = 'http://localhost:5173';
  const config = loadPortalConfig({ NODE_ENV: 'test', MONGODB_URI: process.env.TEST_MONGODB_URI, REDIS_URL: process.env.TEST_REDIS_URL,
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), AUTH_HASH_SECRET: random(), OTP_HMAC_SECRET: random(), OTP_PROVIDER: 'mock',
    CORS_ORIGINS: origin });
  const provider = { mode: 'local', send: async () => {} };
  const device = { deviceId: 'location-test-device', platform: 'web', appVersion: '1.0.0' };
  const base = '/api/v1/super-admin/locations';
  let api; let redis; let society;
  const tokens = {};
  const get = (role, path) => api.get(base + path).set('Authorization', 'Bearer ' + tokens[role]);
  const send = (method, role, path, body) => api[method](base + path).set('Origin', origin).set('X-MyEgate-Portal', '1')
    .set('Authorization', 'Bearer ' + tokens[role]).send(body);
  const code = res => res.body.error?.code;
  const csv = (...rows) => rows.join('\n');

  before(async () => {
    await mongoose.connect(config.MONGODB_URI, { dbName: 'myegate_location_test_' + random().slice(0, 12), serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), Session.init(), AdminGrant.init(), Society.init(), SocietyRoleBaseline.init(), SocietyRoleRevision.init(),
      ...setupModels.map(model => model.init()), ...locationModels.map(model => model.init())]);
    await seedRoleRegistry();
    redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 4000 });
    await redis.connect();
    api = request(createApp(config, redis, provider, pino({ level: 'silent' })));
    const auth = new AuthService(config, new Challenges(config, redis, provider));
    society = await Society.create({ name: 'Fictional Palm Residency', societyCode: 'FLPALM', city: 'Ahmedabad', state: 'Gujarat', postalCode: '380009' });
    const operator = await User.create({ mobileNumber: '+919000004001', countryCode: '+91', fullName: 'Fictional Operator', platformRoles: ['SUPER_ADMIN'] });
    const admin = await User.create({ mobileNumber: '+919000004002', countryCode: '+91', fullName: 'Fictional Society Admin' });
    await AdminGrant.create({ userId: admin.id, societyId: society.id, role: 'SOCIETY_ADMIN' });
    tokens.root = (await auth.createSession(operator, device, 'web-admin')).tokens.accessToken;
    tokens.admin = (await auth.createSession(admin, device, 'web-admin')).tokens.accessToken;
  });
  after(async () => {
    redis?.disconnect();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  test('only platform administrators reach location management', async () => {
    for (const path of ['/summary', '/countries', '/states', '/cities', '/postal-codes', '/imports', '/societies', '/countries/export']) {
      assert.equal(code(await get('admin', path).expect(403)), 'ADMIN_ACCESS_REQUIRED', path);
    }
    assert.equal(code(await send('post', 'admin', '/countries', { iso2: 'IN', iso3: 'IND', name: 'India' }).expect(403)), 'ADMIN_ACCESS_REQUIRED');
    assert.equal(code(await send('post', 'admin', '/imports', { kind: 'countries', csv: 'iso2,iso3,name\nIN,IND,India' }).expect(403)), 'ADMIN_ACCESS_REQUIRED');
    await api.get(base + '/countries').expect(401);
    await api.post(base + '/countries').set('Authorization', 'Bearer ' + tokens.root).send({ iso2: 'IN', iso3: 'IND', name: 'India' }).expect(403);
    const boot = await api.get('/api/v1/auth/me').set('Authorization', 'Bearer ' + tokens.root);
    if (boot.status === 200 && boot.body.data.navigation) assert.ok(boot.body.data.navigation.some(item => item.path === '/super-admin/locations'));
  });

  test('CSV import: dry run first, then apply, with history and an error report', async () => {
    const countries = csv('iso2,iso3,name,numericCode,postalCodeFormat,postalCodeRegex,hasPostalCodes',
      'IN,IND,India,356,######,^(\\d{6})$,true', 'US,USA,United States,840,#####,^\\d{5}$,true', 'XX,,Broken,,,,');
    const dry = await send('post', 'root', '/imports', { kind: 'countries', csv: countries, dryRun: true, fileName: 'countries.csv' }).expect(200);
    assert.deepEqual([dry.body.data.dryRun, dry.body.data.counts.inserted, dry.body.data.counts.rejected], [true, 2, 1]);
    assert.equal(await Country.countDocuments(), 0);
    const applied = await send('post', 'root', '/imports', { kind: 'countries', csv: countries, dryRun: false }).expect(200);
    assert.equal(applied.body.data.counts.inserted, 2);
    await send('post', 'root', '/imports', { kind: 'states', dryRun: false, csv: csv('country,name,stateCode', 'IN,Gujarat,09', 'US,Massachusetts,MA') }).expect(200);
    await send('post', 'root', '/imports', { kind: 'cities', dryRun: false, csv: csv('country,state,name', 'IN,09,Ahmedabad', 'IN,09,Surat', 'US,MA,Agawam') }).expect(200);
    const postal = await send('post', 'root', '/imports', { kind: 'postal-codes', dryRun: false,
      csv: csv('country,state,city,postalCode,areaName', 'IN,09,Ahmedabad,380009,Navrangpura', 'US,MA,Agawam,01001,Agawam', 'IN,77,Ahmedabad,380001,Nowhere') }).expect(200);
    assert.deepEqual([postal.body.data.counts.inserted, postal.body.data.rejectedRows[0].code], [2, 'STATE_NOT_FOUND']);
    const again = await send('post', 'root', '/imports', { kind: 'postal-codes', dryRun: false,
      csv: csv('country,state,city,postalCode,areaName', 'IN,09,Ahmedabad,380009,Navrangpura', 'US,MA,Agawam,01001,Agawam') }).expect(200);
    assert.deepEqual([again.body.data.counts.inserted, again.body.data.counts.unchanged], [0, 2]);
    await send('post', 'root', '/imports', { kind: 'planets', csv: 'x' }).expect(400);

    const history = (await get('root', '/imports?limit=10').expect(200)).body.data;
    assert.equal(history.pagination.total, 6);
    assert.equal(history.items[0].kind, 'postal-codes');
    const report = (await get('root', '/imports/' + postal.body.data.importId).expect(200)).body.data;
    assert.deepEqual([report.rejectedRows.length, report.rejectedRows[0].line], [1, 4]);
    const summary = (await get('root', '/summary').expect(200)).body.data;
    assert.deepEqual(summary.counts, { countries: 2, states: 2, cities: 3, postalCodes: 2 });
  });

  test('add, edit, deactivate and reactivate records; manual edits are marked verified', async () => {
    const india = await Country.findOne({ iso2: 'IN' }).lean();
    const created = await send('post', 'root', '/states', { countryId: String(india._id), name: 'Maharashtra', stateCode: '16' }).expect(200);
    assert.deepEqual([created.body.data.verified, created.body.data.source.name], [true, 'Manual (Admin Portal)']);
    assert.equal(code(await send('post', 'root', '/states', { countryId: String(india._id), name: ' maharashtra ' }).expect(409)), 'DUPLICATE_LOCATION');
    const city = await send('post', 'root', '/cities', { stateId: created.body.data.id, name: 'Mumbai' }).expect(200);
    assert.equal(city.body.data.countryId, String(india._id));
    const gujarat = await State.findOne({ stateCode: '09' }).lean();
    const ahmedabad = await City.findOne({ normalizedName: 'ahmedabad' }).lean();
    assert.equal(code(await send('post', 'root', '/postal-codes', { countryId: String(india._id), stateId: String(gujarat._id), cityId: city.body.data.id,
      postalCode: '400001', areaName: 'Fort' }).expect(400)), 'LOCATION_MISMATCH');
    assert.equal(code(await send('post', 'root', '/postal-codes', { countryId: String(india._id), stateId: String(gujarat._id), postalCode: '38001', areaName: 'Short' }).expect(400)),
      'INVALID_POSTAL_CODE');
    const pin = await send('post', 'root', '/postal-codes', { countryId: String(india._id), stateId: String(gujarat._id), cityId: String(ahmedabad._id),
      postalCode: '380001', areaName: 'Manek Chowk' }).expect(200);
    const edited = await send('patch', 'root', '/postal-codes/' + pin.body.data.id, { locality: 'Old City' }).expect(200);
    assert.equal(edited.body.data.locality, 'Old City');
    const off = await send('patch', 'root', '/cities/' + ahmedabad._id, { isActive: false }).expect(200);
    assert.deepEqual([off.body.data.isActive, off.body.data.verified], [false, false], 'switching off is not a data edit');
    assert.equal((await get('root', '/cities?status=inactive').expect(200)).body.data.items[0].name, 'Ahmedabad');
    await send('patch', 'root', '/cities/' + ahmedabad._id, { isActive: true }).expect(200);
    await send('patch', 'root', '/cities/' + ahmedabad._id, {}).expect(400);
    await send('patch', 'root', '/cities/' + india._id, { name: 'X' }).expect(404);
    assert.ok(await AuditLog.exists({ action: 'location.city_deactivated' }));
    assert.ok(await AuditLog.exists({ action: 'location.postal_code_updated' }));
  });

  test('lists filter, search and page; CSV export keeps leading zeros', async () => {
    const india = await Country.findOne({ iso2: 'IN' }).lean();
    const cities = (await get('root', '/cities?countryId=' + india._id + '&limit=2').expect(200)).body.data;
    assert.deepEqual([cities.items.map(row => row.name), cities.pagination.hasMore], [['Ahmedabad', 'Mumbai'], true]);
    assert.equal(cities.items[0].stateName, 'Gujarat');
    assert.equal((await get('root', '/countries?q=us').expect(200)).body.data.items[0].iso2, 'US');
    assert.equal((await get('root', '/postal-codes?q=0100').expect(200)).body.data.items[0].postalCode, '01001');
    await get('root', '/cities?stateId=bad').expect(400);
    const exported = await get('root', '/postal-codes/export').expect(200);
    assert.match(exported.headers['content-type'], /^text\/csv/);
    const lines = exported.text.trim().split('\n');
    assert.equal(lines[0], 'country,state,city,postalCode,areaName,locality,latitude,longitude,isActive,verified,sourceName,sourceVersion');
    assert.ok(lines.some(line => line.startsWith('US,MA,Agawam,01001,Agawam')));
    // The export re-imports unchanged.
    const roundTrip = await send('post', 'root', '/imports', { kind: 'postal-codes', csv: exported.text, dryRun: true }).expect(200);
    assert.equal(roundTrip.body.data.counts.inserted, 0);
  });

  test('a society is linked only to a consistent location', async () => {
    const [india, us] = await Promise.all([Country.findOne({ iso2: 'IN' }).lean(), Country.findOne({ iso2: 'US' }).lean()]);
    const gujarat = await State.findOne({ stateCode: '09' }).lean();
    const ahmedabad = await City.findOne({ normalizedName: 'ahmedabad' }).lean();
    const surat = await City.findOne({ normalizedName: 'surat' }).lean();
    const navrangpura = await PostalCode.findOne({ postalCode: '380009' }).lean();
    const ids = { countryId: String(india._id), stateId: String(gujarat._id), cityId: String(ahmedabad._id) };
    const unlinked = (await get('root', '/societies?linked=false').expect(200)).body.data.items;
    assert.deepEqual(unlinked.map(row => row.name), ['Fictional Palm Residency']);
    assert.equal(code(await send('patch', 'root', '/societies/' + society.id, { ...ids, countryId: String(us._id) }).expect(400)), 'LOCATION_MISMATCH');
    assert.equal(code(await send('patch', 'root', '/societies/' + society.id, { ...ids, cityId: String(surat._id), postalCodeId: String(navrangpura._id) }).expect(400)),
      'POSTAL_CODE_MISMATCH');
    assert.equal(code(await send('patch', 'admin', '/societies/' + society.id, ids).expect(403)), 'ADMIN_ACCESS_REQUIRED');
    const linked = await send('patch', 'root', '/societies/' + society.id, { ...ids, postalCodeId: String(navrangpura._id), locality: 'Navrangpura' }).expect(200);
    assert.equal(linked.body.data.postalCode.postalCode, '380009');
    const row = await Society.findById(society.id).lean();
    assert.deepEqual([String(row.cityId), String(row.postalCodeId), row.locality, row.addressDetails.city], [String(ahmedabad._id), String(navrangpura._id), 'Navrangpura', 'Ahmedabad']);
    assert.ok(await AuditLog.exists({ action: 'society.location_linked', societyId: society.id }));
  });
});
