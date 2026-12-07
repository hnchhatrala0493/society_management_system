const assert = require('node:assert/strict');
const { deflateRawSync } = require('node:zlib');
const { describe, test, before, after } = require('node:test');
const { City, Country, State } = require('../dist/locations/models.js');
const { seedLocations, unzip, verifyLocations } = require('../dist/locations/seed.js');
const { enabled, startHarness } = require('./support.cjs');

const country = (iso2, iso3, numeric, name, currency, phone) => [iso2, iso3, numeric, '', name, '', '', '', '', '', currency, currency, phone, '', '', '', '1', '', ''].join('\t');
const city = (id, name, iso2, admin1, population) => [id, name, name, '', '10', '20', 'P', 'PPL', iso2, '', admin1, '', '', '', population, '', '', '', ''].join('\t');
const sources = {
  version: 'test', timezones: ['IN\tAsia/Kolkata'],
  iso: [{ alpha_2: 'IN', alpha_3: 'IND', numeric: '356', name: 'India', official_name: 'Republic of India' },
    { alpha_2: 'US', alpha_3: 'USA', numeric: '840', name: 'United States' }, { alpha_2: 'SG', alpha_3: 'SGP', numeric: '702', name: 'Singapore' },
    { alpha_2: 'AQ', alpha_3: 'ATA', numeric: '010', name: 'Antarctica' }],
  countries: ['# comment', country('IN', 'IND', '356', 'India', 'INR', '91'), country('US', 'USA', '840', 'United States', 'USD', '1'),
    country('SG', 'SGP', '702', 'Singapore', 'SGD', '65'), country('AQ', 'ATA', '010', 'Antarctica', '', ''),
    country('XK', 'XKX', '0', 'Kosovo', 'EUR', '383'), country('AN', 'ANT', '530', 'Netherlands Antilles', 'ANG', '599')],
  divisions: ['IN.09\tGujarat\tGujarat\t1', 'IN.16\tMaharashtra\tMaharashtra\t2', 'US.IL\tIllinois\tIllinois\t3'],
  cities: [city('1', 'Ahmedabad', 'IN', '09', '100'), city('2', 'Māndvi', 'IN', '09', '5'), city('3', 'Mandvi', 'IN', '09', '50'), city('4', 'Nowhere', 'IN', '00', '9'),
    city('5', 'Mandvi', 'IN', '16', '7'), city('6', 'Springfield', 'US', 'IL', '9'), city('7', 'Singapore', 'SG', '', '99'), city('8', 'Jurong', 'SG', '04', '9')],
};

test('reads one file out of a zip archive', () => {
  const data = Buffer.from('hello\tworld\n'), packed = deflateRawSync(data), name = Buffer.from('a.txt');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + packed.length, 16);
  const zip = Buffer.concat([local, name, packed, entry, name, end]);
  assert.equal(unzip(zip, 'a.txt').toString(), data.toString());
  assert.throws(() => unzip(zip, 'b.txt'), /not in the zip/);
  assert.throws(() => unzip(Buffer.from('<html>error page</html>'), 'a.txt'), /Not a zip/);
});

describe('seed:locations and /master', { skip: !enabled, timeout: 300000 }, () => {
  let h, account, india, gujarat;
  before(async () => { h = await startHarness(); account = await h.person('9844500001', 'New Resident'); });
  after(() => h?.close());
  const get = (path, status = 200) => h.as(account).get('/api/v1/master/' + path).expect(status).then(res => res.body);

  test('imports countries, then states, then cities', async () => {
    const [countries, states, cities] = await seedLocations(sources);
    assert.deepEqual([countries.inserted, states.inserted, cities.inserted], [5, 4, 6]);
    assert.deepEqual([cities.skippedDetail.duplicates, cities.failed], [1, 1]);
    assert.equal(await Country.countDocuments({ iso2: 'AN' }), 0, 'withdrawn codes are not imported');
    india = await Country.findOne({ iso2: 'IN' }).lean();
    assert.deepEqual([india.iso3, india.numericCode, india.officialName, india.phoneCode, india.currencyCode], ['IND', '356', 'Republic of India', '+91', 'INR']);
    gujarat = await State.findOne({ countryId: india._id, name: 'Gujarat' }).lean();
    assert.ok(await City.exists({ countryId: india._id, stateId: gujarat._id, name: 'Ahmedabad' }));
    assert.equal((await City.findOne({ stateId: gujarat._id, normalizedName: 'mandvi' }).lean()).population, 50, 'the largest of two namesakes is kept');
    const singapore = await State.findOne({ countryId: (await Country.findOne({ iso2: 'SG' }))._id }).lean();
    assert.equal(singapore.name, 'Singapore');
    assert.equal(await City.countDocuments({ stateId: singapore._id }), 2);
    assert.equal((await verifyLocations(sources.iso)).passed, true);
  });

  test('runs again without changes, restores what an interrupted run missed, and keeps administrators\' work', async () => {
    let again = await seedLocations(sources);
    assert.deepEqual(again.map(row => [row.inserted, row.updated]), [[0, 0], [0, 0], [0, 0]]);
    await City.deleteMany({ countryId: { $ne: india._id } });
    await City.updateOne({ stateId: gujarat._id, name: 'Ahmedabad' }, { $set: { latitude: 23, verified: true } });
    await State.create({ countryId: india._id, name: 'Added by hand', normalizedName: 'added by hand' });
    again = await seedLocations(sources);
    assert.equal(again[2].inserted, 3);
    assert.equal(again[2].skippedDetail.verified, 1);
    assert.equal((await City.findOne({ stateId: gujarat._id, name: 'Ahmedabad' }).lean()).latitude, 23);
    assert.ok(await State.exists({ name: 'Added by hand' }));
  });

  test('verification notices broken references', async () => {
    const stray = await City.create({ countryId: india._id, stateId: india._id, name: 'Stray', normalizedName: 'stray' });
    const report = await verifyLocations(sources.iso);
    assert.equal(report.passed, false);
    assert.equal(report.problems.citiesWithoutState, 1);
    await City.deleteOne({ _id: stray._id });
  });

  test('GET /master lists, searches and pages active places', async () => {
    await h.api.get('/api/v1/master/countries').expect(401);
    const body = await get('countries?limit=2');
    assert.equal(body.success, true);
    assert.deepEqual(body.data.pagination, { page: 1, limit: 2, total: 5, hasMore: true });
    assert.deepEqual((await get('countries?search=ind')).data.items.map(row => row.iso2), ['IN']);
    assert.deepEqual((await get('countries?q=IND')).data.items.map(row => row.iso2), ['IN']);
    assert.deepEqual((await get('states?countryId=' + india._id + '&search=guj')).data.items.map(row => row.name), ['Gujarat']);
    assert.deepEqual((await get('cities?stateId=' + gujarat._id + '&page=2&limit=1')).data.items.map(row => row.name), ['Mandvi']);
    await City.updateOne({ stateId: gujarat._id, normalizedName: 'mandvi' }, { $set: { isActive: false } });
    assert.deepEqual((await get('cities?stateId=' + gujarat._id)).data.items.map(row => row.name), ['Ahmedabad']);
  });

  test('GET /master checks the parent', async () => {
    const us = await Country.findOne({ iso2: 'US' }).lean();
    for (const path of ['states', 'cities', 'states?countryId=abc', 'countries?limit=101', 'countries?status=all']) await get(path, 400);
    await get('states?countryId=' + gujarat._id, 404);
    await get('cities?stateId=' + india._id, 404);
    assert.equal((await get('cities?stateId=' + gujarat._id + '&countryId=' + us._id, 400)).error.code, 'LOCATION_MISMATCH');
    await get('cities?stateId=' + gujarat._id + '&countryId=' + india._id);
    await Country.updateOne({ _id: india._id }, { $set: { isActive: false } });
    await get('states?countryId=' + india._id, 404);
    await get('cities?stateId=' + gujarat._id, 404);
  });
});
