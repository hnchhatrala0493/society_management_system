const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');
const { User } = require('../dist/auth/models.js');
const { Society } = require('../dist/resident/models.js');
const { City, Country, LocationImport, PostalCode, State } = require('../dist/locations/models.js');
const { runImport } = require('../dist/locations/importer.js');
const { geonamesAdmin1, geonamesCities, geonamesPostal, myegateCsv } = require('../dist/locations/providers.js');
const { resolveSocietyLocation } = require('../dist/locations/service.js');
const { linkSocieties } = require('../dist/locations/link-societies.js');
const { enabled, startHarness } = require('./support.cjs');

// Place names and codes follow real formats; no resident data is used.
const BASE = '/api/v1/locations';
const csv = (...rows) => rows.join('\n').split('\n');
const fixtures = {
  countries: csv('iso2,iso3,name,numericCode,phoneCode,currencyCode,currencyName,timezone,postalCodeFormat,postalCodeRegex,hasPostalCodes',
    'IN,IND,India,356,+91,INR,Rupee,Asia/Kolkata,######,^(\\d{6})$,true',
    'US,USA,United States,840,+1,USD,Dollar,America/New_York,#####-####,^\\d{5}(-\\d{4})?$,true',
    'AE,ARE,United Arab Emirates,784,+971,AED,Dirham,Asia/Dubai,,,false'),
  states: csv('country,name,stateCode', 'IN,Gujarat,09', 'IN,Maharashtra,16', 'US,Massachusetts,MA', 'AE,Dubai,03'),
  cities: csv('country,state,name,latitude,longitude', 'IN,09,Ahmedabad,23.0258,72.5873', 'IN,Gujarat,Surat,21.1959,72.8302',
    'IN,16,Mumbai,19.0728,72.8826', 'US,MA,Agawam,,', 'AE,03,Dubai,,', 'IN,99,Nowhere,,'),
  postal: csv('country,state,city,postalCode,areaName,locality',
    'IN,09,Ahmedabad,380001,Manek Chowk,Ahmadabad City', 'IN,09,Ahmedabad,380009,Navrangpura,Ahmadabad City',
    'IN,09,Surat,395003,Nanpura,Surat City', 'IN,16,Mumbai,400001,Fort,Mumbai', 'US,MA,Agawam,01001,Agawam,Hampden',
    'IN,09,Kachchh,370001,Bhuj Ravalwadi,Bhuj', 'IN,99,Ahmedabad,380002,Nowhere,', 'IN,09,Ahmedabad,38-0003!,Bad Code,'),
};
const load = (kind, lines, options) => runImport(myegateCsv(kind), lines, options);

describe('Location master: import, APIs, society location', { skip: !enabled, timeout: 300000 }, () => {
  let h, root, resident, india, gujarat, ahmedabad, surat, agawam, manekChowk, navrangpura, fort, palm, lake;
  const code = res => res.body.error?.code;

  before(async () => {
    h = await startHarness();
    root = await h.person('9844400001', 'Platform Operator');
    await User.updateOne({ _id: root.user.id }, { $set: { platformRoles: ['SUPER_ADMIN'] } });
    resident = await h.person('9844400002', 'New Resident');
    const create = (name, societyCode, city, state, postalCode) =>
      h.as(root).post('/api/v1/societies').send({ name, societyCode, city, state, postalCode }).expect(201).then(r => r.body.data);
    palm = await create('Palm Residency', 'LOC-PALM', 'Ahmedabad', 'Gujarat', '380009');
    lake = await create('Lake View', 'LOC-LAKE', 'surat', 'GUJARAT');
    await create('Harbour Heights', 'LOC-HRBR', 'Mumbai', 'Maharashtra');
  });
  after(() => h?.close());

  test('imports countries, states, cities and postal codes, rejecting what cannot be placed', async () => {
    assert.equal((await load('countries', fixtures.countries)).counts.inserted, 3);
    assert.equal((await load('states', fixtures.states)).counts.inserted, 4);
    const cities = await load('cities', fixtures.cities);
    assert.equal(cities.counts.inserted, 5);
    assert.deepEqual(cities.rejectedRows.map(row => row.code), ['STATE_NOT_FOUND']);
    const postal = await load('postal-codes', fixtures.postal, { sourceVersion: 'test-1' });
    assert.equal(postal.status, 'COMPLETED');
    assert.equal(postal.counts.inserted, 6);
    assert.equal(postal.counts.withoutCity, 1, 'Kachchh is not a city of the master, so 370001 is stored without one');
    assert.deepEqual(postal.rejectedRows.map(row => row.code).sort(), ['INVALID_POSTAL_CODE', 'STATE_NOT_FOUND']);

    india = await Country.findOne({ iso2: 'IN' }).lean();
    gujarat = await State.findOne({ countryId: india._id, stateCode: '09' }).lean();
    ahmedabad = await City.findOne({ stateId: gujarat._id, normalizedName: 'ahmedabad' }).lean();
    surat = await City.findOne({ stateId: gujarat._id, normalizedName: 'surat' }).lean();
    agawam = await City.findOne({ normalizedName: 'agawam' }).lean();
    manekChowk = await PostalCode.findOne({ postalCode: '380001' }).lean();
    navrangpura = await PostalCode.findOne({ postalCode: '380009' }).lean();
    fort = await PostalCode.findOne({ postalCode: '400001' }).lean();
    assert.equal(String(manekChowk.cityId), String(ahmedabad._id));
    assert.equal((await PostalCode.findOne({ postalCode: '370001' }).lean()).cityId, undefined);
    assert.equal(india.numericCode, '356');
    assert.equal(manekChowk.source.version, 'test-1');
    const history = await LocationImport.findById(postal.importId).lean();
    assert.equal(history.status, 'COMPLETED');
    assert.equal(history.rejectedRows.length, 2);
    assert.match(history.fileSha256, /^[a-f0-9]{64}$/);
  });

  test('leading zeros are kept: postal codes are text', async () => {
    const zip = await PostalCode.findOne({ normalizedCode: '01001' }).lean();
    assert.equal(zip.postalCode, '01001');
    assert.equal(String(zip.cityId), String(agawam._id));
    assert.equal(await PostalCode.countDocuments({ normalizedCode: '1001' }), 0);
  });

  test('repeat and duplicate imports change nothing; dry run writes nothing', async () => {
    for (const [kind, lines] of [['countries', fixtures.countries], ['states', fixtures.states], ['cities', fixtures.cities], ['postal-codes', fixtures.postal]]) {
      const again = await load(kind, lines);
      assert.equal(again.counts.inserted, 0, kind);
      assert.equal(again.counts.updated, 0, kind);
    }
    const doubled = await load('postal-codes', [...fixtures.postal, fixtures.postal[1]]);
    assert.equal(doubled.counts.inserted, 0);
    assert.equal(doubled.counts.duplicates, 1);
    assert.equal(await PostalCode.countDocuments({ postalCode: '380001' }), 1);

    const before = await PostalCode.countDocuments();
    const changed = csv('country,state,city,postalCode,areaName,locality', 'IN,09,Ahmedabad,380001,Manek Chowk,Old City', 'IN,09,Ahmedabad,380015,Satellite,');
    const dry = await load('postal-codes', changed, { dryRun: true });
    assert.deepEqual([dry.dryRun, dry.counts.inserted, dry.counts.updated], [true, 1, 1]);
    assert.equal(await PostalCode.countDocuments(), before);
    assert.equal((await PostalCode.findById(manekChowk._id).lean()).locality, 'Ahmadabad City');
    assert.equal((await LocationImport.findById(dry.importId).lean()).dryRun, true);
  });

  test('a manually verified record is kept unless the import explicitly overwrites it', async () => {
    await PostalCode.updateOne({ _id: navrangpura._id }, { $set: { locality: 'Checked by office', verified: true } });
    const update = csv('country,state,city,postalCode,areaName,locality', 'IN,09,Ahmedabad,380009,Navrangpura,Ahmadabad City');
    const kept = await load('postal-codes', update);
    assert.equal(kept.counts.skippedVerified, 1);
    assert.equal((await PostalCode.findById(navrangpura._id).lean()).locality, 'Checked by office');
    const forced = await load('postal-codes', update, { overwriteVerified: true });
    assert.equal(forced.counts.updated, 1);
    const row = await PostalCode.findById(navrangpura._id).lean();
    assert.deepEqual([row.locality, row.verified], ['Ahmadabad City', false]);
  });

  test('an import never changes isActive of a stored record and never unsets values the source leaves empty', async () => {
    await City.updateOne({ _id: surat._id }, { $set: { isActive: false } });
    await load('cities', csv('country,state,name,latitude,longitude', 'IN,09,Surat,,'));
    const row = await City.findById(surat._id).lean();
    assert.equal(row.isActive, false);
    assert.equal(row.latitude, 21.1959);
    await City.updateOne({ _id: surat._id }, { $set: { isActive: true } });
  });

  test('GeoNames postal rows are matched to states by code and to cities by district', async () => {
    const lines = ['IN\t380015\tSatellite\tGujarat\t09\tAhmedabad\t474\tAhmadabad City\t\t23.0300\t72.5200\t3'];
    const result = await runImport(geonamesPostal(), lines);
    assert.equal(result.counts.inserted, 1);
    const row = await PostalCode.findOne({ postalCode: '380015' }).lean();
    assert.equal(String(row.cityId), String(ahmedabad._id));
    assert.equal(row.latitude, 23.03);
  });

  test('GeoNames identifiers are kept in source.externalId, added to stored records without duplicating them, and unique', async () => {
    // Real GeoNames rows: admin1CodesASCII.txt (IN.09 Gujarat, geonameid 1270770) and cities500.txt (Ahmedabad, 1279233).
    const state = ['IN.09\tGujarat\tGujarat\t1270770'];
    const city = ['1279233\tAhmedabad\tAhmedabad\t\t23.02579\t72.58727\tP\tPPLA2\tIN\t\t09\t474\t\t\t3719710\t\t48\tAsia/Kolkata\t2023-01-01'];
    const before = await City.countDocuments();
    await City.updateOne({ _id: ahmedabad._id }, { $set: { verified: true } });
    const states = await runImport(geonamesAdmin1(), state);
    assert.deepEqual([states.counts.inserted, states.counts.updated], [0, 1]);
    const gujarat = await State.findOne({ stateCode: '09', countryId: ahmedabad.countryId }).lean();
    assert.equal(gujarat.source.externalId, '1270770');
    // A verified city whose coordinates differ keeps its values, but still receives the identifier and stays verified.
    const cities = await runImport(geonamesCities(), city);
    assert.equal(cities.counts.inserted, 0);
    const stored = await City.findById(ahmedabad._id).lean();
    assert.deepEqual([stored.source.externalId, stored.verified, stored.latitude], ['1279233', true, 23.0258]);
    assert.equal(await City.countDocuments(), before);
    // Running it again changes nothing.
    const again = await runImport(geonamesCities(), city);
    assert.deepEqual([again.counts.inserted, again.counts.updated], [0, 0]);
    // The same source identifier cannot be stored twice.
    await assert.rejects(City.create({ countryId: stored.countryId, stateId: stored.stateId, name: 'Copy', normalizedName: 'copy',
      source: { name: stored.source.name, externalId: '1279233' } }), /E11000/);
    await City.updateOne({ _id: ahmedabad._id }, { $set: { verified: false } });
  });

  test('countries: listing, search, pagination and inactive filtering', async () => {
    const list = await h.as(resident).get(BASE + '/countries').expect(200);
    assert.deepEqual(list.body.data.items.map(row => row.iso2), ['IN', 'AE', 'US']);
    assert.deepEqual(list.body.data.pagination, { page: 1, limit: 50, total: 3, hasMore: false });
    assert.equal((await h.as(resident).get(BASE + '/countries?q=ind').expect(200)).body.data.items[0].iso2, 'IN');
    assert.equal((await h.as(resident).get(BASE + '/countries?q=usa').expect(200)).body.data.items[0].iso2, 'US');
    const paged = await h.as(resident).get(BASE + '/countries?limit=2&page=2').expect(200);
    assert.deepEqual([paged.body.data.items.length, paged.body.data.pagination.hasMore], [1, false]);
    await Country.updateOne({ iso2: 'AE' }, { $set: { isActive: false } });
    assert.equal((await h.as(resident).get(BASE + '/countries').expect(200)).body.data.items.length, 2);
    assert.equal(code(await h.as(resident).get(BASE + '/countries?status=all').expect(403)), 'FORBIDDEN');
    assert.equal((await h.as(root).get(BASE + '/countries?status=inactive').expect(200)).body.data.items[0].iso2, 'AE');
    await Country.updateOne({ iso2: 'AE' }, { $set: { isActive: true } });
    await h.api.get(BASE + '/countries').expect(401);
  });

  test('states and cities: filtered by their parent, with invalid and unknown ids rejected', async () => {
    const states = await h.as(resident).get(BASE + '/states?countryId=' + india._id).expect(200);
    assert.deepEqual(states.body.data.items.map(row => row.name), ['Gujarat', 'Maharashtra']);
    assert.equal(states.body.data.items[0].stateCode, '09');
    const cities = await h.as(resident).get(BASE + '/cities?stateId=' + gujarat._id).expect(200);
    assert.deepEqual(cities.body.data.items.map(row => row.name), ['Ahmedabad', 'Surat']);
    assert.equal((await h.as(resident).get(BASE + '/cities?stateId=' + gujarat._id + '&q=SUR').expect(200)).body.data.items[0].name, 'Surat');
    await h.as(resident).get(BASE + '/states?countryId=not-an-id').expect(400);
    await h.as(resident).get(BASE + '/states').expect(400);
    assert.equal(code(await h.as(resident).get(BASE + '/states?countryId=' + gujarat._id).expect(404)), 'NOT_FOUND');
    await h.as(resident).get(BASE + '/cities?stateId=' + gujarat._id + '&unexpected=1').expect(400);
  });

  test('postal codes: by city, by code (exact and prefix), detail and global search', async () => {
    const byCity = await h.as(resident).get(BASE + '/postal-codes?cityId=' + ahmedabad._id + '&limit=2').expect(200);
    assert.deepEqual(byCity.body.data.items.map(row => row.postalCode), ['380001', '380009']);
    assert.equal(byCity.body.data.pagination.hasMore, true);
    const zip = await h.as(resident).get(BASE + '/postal-codes/search?code=01001').expect(200);
    assert.equal(zip.body.data.items[0].postalCode, '01001');
    assert.deepEqual([zip.body.data.items[0].city.name, zip.body.data.items[0].state.name, zip.body.data.items[0].country.iso2], ['Agawam', 'Massachusetts', 'US']);
    assert.equal((await h.as(resident).get(BASE + '/postal-codes/search?code=1001').expect(200)).body.data.items.length, 0);
    const prefix = await h.as(resident).get(BASE + '/postal-codes/search?code=3800&exact=false&countryId=' + india._id).expect(200);
    assert.deepEqual(prefix.body.data.items.map(row => row.postalCode), ['380001', '380009', '380015']);
    const otherCountry = await Country.findOne({ iso2: 'US' }).lean();
    assert.equal((await h.as(resident).get(BASE + '/postal-codes/search?code=380001&countryId=' + otherCountry._id).expect(200)).body.data.items.length, 0);
    await h.as(resident).get(BASE + '/postal-codes/search?code=' + encodeURIComponent('38<0')).expect(400);
    const detail = await h.as(resident).get(BASE + '/postal-codes/' + manekChowk._id).expect(200);
    assert.deepEqual([detail.body.data.areaName, detail.body.data.city.name], ['Manek Chowk', 'Ahmedabad']);
    await h.as(resident).get(BASE + '/postal-codes/' + india._id).expect(404);
    await PostalCode.updateOne({ _id: fort._id }, { $set: { isActive: false } });
    await h.as(resident).get(BASE + '/postal-codes/' + fort._id).expect(404);
    await PostalCode.updateOne({ _id: fort._id }, { $set: { isActive: true } });
    const search = await h.as(resident).get(BASE + '/search?query=ahm').expect(200);
    assert.deepEqual(search.body.data.cities.map(row => [row.name, row.stateName, row.countryName]), [['Ahmedabad', 'Gujarat', 'India']]);
    assert.equal((await h.as(resident).get(BASE + '/search?query=4000').expect(200)).body.data.postalCodes[0].postalCode, '400001');
  });

  test('society location: references must agree, postal codes must serve the city, countries without codes take none', async () => {
    const ids = { countryId: String(india._id), stateId: String(gujarat._id), cityId: String(ahmedabad._id) };
    const valid = await resolveSocietyLocation({ ...ids, postalCode: '380009' });
    assert.equal(String(valid.set.postalCodeId), String(navrangpura._id));
    assert.deepEqual([valid.set.country, valid.set.state, valid.set.city, valid.set.postalCode], ['IN', 'Gujarat', 'Ahmedabad', '380009']);
    const reject = async (input, expected) => assert.rejects(resolveSocietyLocation(input), error => error.code === expected, expected);
    const maharashtra = await State.findOne({ stateCode: '16' }).lean();
    const us = await Country.findOne({ iso2: 'US' }).lean();
    await reject({ ...ids, countryId: String(us._id) }, 'LOCATION_MISMATCH');
    await reject({ ...ids, stateId: String(maharashtra._id) }, 'LOCATION_MISMATCH');
    await reject({ ...ids, cityId: String(surat._id), postalCodeId: String(manekChowk._id) }, 'POSTAL_CODE_MISMATCH');
    await reject({ ...ids, postalCodeId: String(fort._id) }, 'POSTAL_CODE_MISMATCH');
    await reject({ ...ids, postalCode: '400001' }, 'POSTAL_CODE_MISMATCH');
    await reject({ ...ids, postalCode: '38009' }, 'INVALID_POSTAL_CODE');
    await reject({ ...ids, cityId: String(india._id) }, 'LOCATION_NOT_FOUND');
    // A code the master does not know is accepted when it fits the country's format.
    assert.equal((await resolveSocietyLocation({ ...ids, postalCode: '380099' })).set.postalCodeId, undefined);
    const ae = await Country.findOne({ iso2: 'AE' }).lean();
    const dubaiState = await State.findOne({ countryId: ae._id }).lean();
    const dubai = await City.findOne({ stateId: dubaiState._id }).lean();
    const desert = { countryId: String(ae._id), stateId: String(dubaiState._id), cityId: String(dubai._id) };
    assert.equal((await resolveSocietyLocation(desert)).set.city, 'Dubai');
    await reject({ ...desert, postalCode: '00000' }, 'POSTAL_CODE_NOT_USED');
    await City.updateOne({ _id: ahmedabad._id }, { $set: { isActive: false } });
    await reject(ids, 'LOCATION_INACTIVE');
    await City.updateOne({ _id: ahmedabad._id }, { $set: { isActive: true } });
  });

  test('society search by location: unlinked societies match by name, linked ones by reference; filters must agree', async () => {
    const find = query => h.as(resident).get(BASE + '/societies?' + query);
    const byCity = await find('cityId=' + ahmedabad._id).expect(200);
    assert.deepEqual(byCity.body.data.items.map(row => [row.name, row.linked, row.postalCode]), [['Palm Residency', false, '380009']]);
    assert.equal((await find('stateId=' + gujarat._id).expect(200)).body.data.items.length, 2, 'Lake View matches "GUJARAT" / "surat"');
    assert.equal((await find('postalCodeId=' + navrangpura._id).expect(200)).body.data.items[0].name, 'Palm Residency');
    assert.equal((await find('postalCode=380009&countryId=' + india._id).expect(200)).body.data.items.length, 1);
    assert.equal((await find('q=harbour').expect(200)).body.data.items[0].name, 'Harbour Heights');
    assert.equal(code(await find('cityId=' + ahmedabad._id + '&stateId=' + (await State.findOne({ stateCode: '16' }).lean())._id).expect(400)), 'LOCATION_MISMATCH');
    assert.equal(code(await find('').expect(400)), 'VALIDATION_ERROR');

    const counts = await h.as(resident).get(BASE + '/states?countryId=' + india._id + '&withSocieties=true').expect(200);
    assert.deepEqual(counts.body.data.items.map(row => [row.name, row.societyCount]), [['Gujarat', 2], ['Maharashtra', 1]]);
    const cityCounts = await h.as(resident).get(BASE + '/cities?stateId=' + gujarat._id + '&withSocieties=true').expect(200);
    assert.deepEqual(cityCounts.body.data.items.map(row => [row.name, row.societyCount]), [['Ahmedabad', 1], ['Surat', 1]]);
  });

  test('migration links societies whose text location matches the master exactly once', async () => {
    const report = await linkSocieties(false);
    assert.equal(report.linked, 3);
    assert.equal(await Society.countDocuments({ cityId: { $exists: true } }), 0, 'report mode writes nothing');
    const applied = await linkSocieties(true);
    assert.equal(applied.linked, 3);
    const row = await Society.findById(palm.id).lean();
    assert.deepEqual([String(row.cityId), String(row.postalCodeId), row.city, row.state], [String(ahmedabad._id), String(navrangpura._id), 'Ahmedabad', 'Gujarat']);
    assert.equal((await Society.findById(lake.id).lean()).city, 'surat', 'the stored text is kept');
    const linked = await h.as(resident).get(BASE + '/societies?cityId=' + ahmedabad._id).expect(200);
    assert.deepEqual([linked.body.data.items[0].linked, linked.body.data.items[0].postalArea], [true, 'Navrangpura']);
    assert.equal((await linkSocieties(true)).checked, 0, 'already linked societies are left alone');
  });

  test('existing society and onboarding APIs are unchanged', async () => {
    const society = await h.as(root).get('/api/v1/societies/' + palm.id).expect(200);
    assert.deepEqual(Object.keys(society.body.data).sort(), ['address', 'city', 'contact', 'country', 'description', 'id', 'logo', 'name', 'postalCode', 'societyCode', 'state', 'status', 'timezone']);
    const states = await h.as(resident).get('/api/v1/resident-onboarding/states?countryId=IN').expect(200);
    assert.deepEqual(states.body.data.items.map(row => row.id), ['IN:gujarat', 'IN:maharashtra']);
    const search = await h.as(resident).get('/api/v1/societies/search?q=palm').expect(200);
    assert.deepEqual(Object.keys(search.body.data.items[0]).sort(), ['city', 'id', 'logo', 'name', 'state']);
    await h.as(root).patch('/api/v1/societies/' + palm.id).send({ city: 'Ahmedabad' }).expect(200);
  });
});
