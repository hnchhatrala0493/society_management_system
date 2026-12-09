/*
 * Loads the worldwide country, state and city master data into MONGODB_URI:
 *
 *   npm run seed:locations [-- options]
 *
 *   --source-dir <dir>   read the source files from this folder and never download (or LOCATIONS_SOURCE_DIR)
 *   --cities <size>      GeoNames city file: 500 (default), 1000, 5000 or 15000 = smallest population listed (or LOCATIONS_CITIES)
 *   --country IN,US      states and cities of these countries only (countries are always complete)
 *   --refresh            download again instead of using the files kept in backend/.cache/locations
 *   --dry-run            validate and count only. Parents must already be stored for their children to be counted
 *   --overwrite-verified also update records an administrator verified
 *   --report <path>      write every rejected row as JSON lines
 *   --verify-only        import nothing, only run the checks on the stored data
 *
 * LOCATIONS_GEONAMES_URL and LOCATIONS_ISO_URL replace the download addresses.
 * Every step is an idempotent upsert that deletes nothing, so an interrupted run is continued by running it again.
 * Sources and licences: backend/docs/LOCATIONS.md.
 */
import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { inflateRawSync } from 'node:zlib';
import mongoose, { type Types } from 'mongoose';
import { isEntryPoint } from './entry.js';
import { runImport, type ImportResult, type RejectedRow } from './importer.js';
import { City, Country, fold, locationModels, State } from './models.js';
import { geonamesAdmin1, geonamesCities, geonamesCountries, isRejection, readTimezones, type CityRecord, type CountryRecord, type Provider } from './providers.js';

export type IsoCountry = { alpha_2: string; alpha_3: string; numeric: string; name: string; official_name?: string };
/** Kosovo: a user-assigned code outside ISO 3166-1 that GeoNames, the EU and phone networks use. */
const EXTRA_CODES = new Set(['XK']);
/** GeoNames' own code for "no first-level division". */
const NO_DIVISION = '00';
const citySizes = ['500', '1000', '5000', '15000'];

/** ISO 3166-1 decides which countries exist and their official names; GeoNames adds phone, currency, time zone. */
export function isoCountries(iso: IsoCountry[], timezones?: Map<string, string>): Provider {
  const base = geonamesCountries(timezones), known = new Map(iso.map(row => [row.alpha_2, row]));
  return { ...base, name: 'iso-geonames-countries', sourceName: 'ISO 3166-1 (iso-codes) + GeoNames',
    license: 'iso-codes: LGPL-2.1-or-later; GeoNames: ' + base.license,
    parse(line) {
      const row = base.parse(line);
      if (!row || isRejection(row)) return row;
      const country = row as CountryRecord, official = known.get(country.iso2);
      if (!official) return EXTRA_CODES.has(country.iso2) ? { ...country, numericCode: undefined } : null; // withdrawn codes (AN, CS)
      if (official.alpha_3 !== country.iso3) return { reject: 'ISO_MISMATCH', message: 'GeoNames and ISO 3166-1 disagree on ' + country.iso2 };
      return { ...country, numericCode: official.numeric, officialName: official.official_name ?? official.name };
    } };
}

/** Cities of a country without divisions belong to its single state (see divisionRows). */
export function worldCities(undivided: Set<string>): Provider {
  const base = geonamesCities();
  return { ...base, parse(line) {
    const f = line.split('\t');
    if (undivided.has(f[8] ?? '')) { f[10] = 'X'; }
    const row = base.parse(f.join('\t'));
    return row && !isRejection(row) && undivided.has((row as CityRecord).country) ? { ...row, stateCode: NO_DIVISION } as CityRecord : row;
  } };
}

/** Countries for which the source lists cities but no division at all, such as Singapore or Gibraltar. */
export function undividedCountries(countryLines: string[], divisionLines: string[]) {
  const divided = new Set(divisionLines.map(line => line.slice(0, 2)));
  return new Map(countryLines.filter(line => line && !line.startsWith('#')).map(line => line.split('\t'))
    .filter(f => !divided.has(f[0]!)).map(f => [f[0]!, f[4]!]));
}

/** Grouped by state so batches touch few states; largest place first, because a repeated name keeps the first row. */
export function sortCities(lines: string[]) {
  return lines.map(line => { const f = line.split('\t'); return { line, group: f[8] + '.' + f[10], population: Number(f[14]) || 0 }; })
    .sort((a, b) => a.group < b.group ? -1 : a.group > b.group ? 1 : b.population - a.population).map(row => row.line);
}

/** One file out of a zip archive. */
export function unzip(zip: Buffer, name: string) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) break;
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42), start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
      return zip.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data, { maxOutputLength: 512 * 1024 * 1024 });
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(name + ' is not in the zip file');
}

const exists = (file: string) => stat(file).then(() => true, () => false);
const splitLines = (text: string) => text.split(/\r?\n/).filter(Boolean);
const log = (text: string) => process.stderr.write(text + '\n');

async function download(url: string, file: string) {
  if (!url.startsWith('https://')) throw new Error('Download addresses must use https');
  log('Downloading ' + url);
  const response = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!response.ok) throw new Error('Download failed (' + response.status + '): ' + url);
  const body = Buffer.from(await response.arrayBuffer());
  await writeFile(file + '.part', body); // renamed when complete, so a broken download is never read later
  await rename(file + '.part', file);
}

type Sources = { countries: string[]; timezones: string[]; divisions: string[]; cities: string[]; iso: IsoCountry[]; version: string };
async function readSources(options: { sourceDir?: string; size: string; refresh?: boolean; withCities: boolean }): Promise<Sources> {
  const folder = options.sourceDir ? resolve(options.sourceDir) : join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.cache', 'locations');
  if (!options.sourceDir) await mkdir(folder, { recursive: true });
  const geonames = (process.env.LOCATIONS_GEONAMES_URL || 'https://download.geonames.org/export/dump').replace(/\/$/, '');
  const isoUrl = process.env.LOCATIONS_ISO_URL || 'https://salsa.debian.org/iso-codes-team/iso-codes/-/raw/main/data/iso_3166-1.json';
  const file = async (name: string, url = geonames + '/' + name) => {
    const path = join(folder, name);
    if (options.sourceDir) { if (!await exists(path)) throw new Error(name + ' is missing in the source folder'); }
    else if (options.refresh || !await exists(path)) await download(url, path);
    return path;
  };
  const text = async (name: string, url?: string) => readFile(await file(name, url), 'utf8');
  const iso = (JSON.parse(await text('iso_3166-1.json', isoUrl)) as Record<string, IsoCountry[]>)['3166-1'];
  if (!Array.isArray(iso) || iso.length < 200) throw new Error('iso_3166-1.json is not the ISO 3166-1 list');
  const countries = splitLines(await text('countryInfo.txt')), timezones = splitLines(await text('timeZones.txt'));
  const divisions = splitLines(await text('admin1CodesASCII.txt'));
  let cities: string[] = [];
  if (options.withCities) {
    const name = 'cities' + options.size;
    const plain = options.sourceDir && await exists(join(folder, name + '.txt'));
    cities = splitLines(plain ? await text(name + '.txt') : unzip(await readFile(await file(name + '.zip')), name + '.txt').toString('utf8'));
  }
  const date = (await stat(join(folder, 'countryInfo.txt'))).mtime.toISOString().slice(0, 10);
  return { countries, timezones, divisions, cities, iso, version: 'geonames-' + date };
}

/** Checks the stored data itself, whatever imports produced it. */
export async function verifyLocations(iso: IsoCountry[]) {
  const orphans = async (model: typeof City | typeof State, from: string, field: string) =>
    (await (model as typeof City).aggregate<{ total: number }>([
      { $group: { _id: '$' + field, total: { $sum: 1 } } }, { $lookup: { from, localField: '_id', foreignField: '_id', as: 'parent' } },
      { $match: { parent: { $size: 0 } } }, { $group: { _id: null, total: { $sum: '$total' } } }]).allowDiskUse(true))[0]?.total ?? 0;
  const repeated = async (model: typeof City | typeof State | typeof Country, keys: string[]) =>
    (await (model as typeof City).aggregate<{ total: number }>([
      { $group: { _id: Object.fromEntries(keys.map(key => [key, '$' + key])), total: { $sum: 1 } } },
      { $match: { total: { $gt: 1 } } }, { $count: 'total' }]).allowDiskUse(true))[0]?.total ?? 0;
  const [countries, states, cities, codes, india] = await Promise.all([
    Country.countDocuments(), State.countDocuments(), City.countDocuments(), Country.distinct('iso2'), Country.findOne({ iso2: 'IN' }).lean(),
  ]);
  const gujarat = india && await State.findOne({ countryId: india._id, normalizedName: 'gujarat' }).lean();
  const ahmedabad = gujarat && await City.findOne({ stateId: gujarat._id, countryId: india._id, normalizedName: 'ahmedabad' }).lean();
  const stored = new Set(codes);
  const wrongCountry = (await City.aggregate<{ total: number }>([
    { $group: { _id: { stateId: '$stateId', countryId: '$countryId' }, total: { $sum: 1 } } },
    { $lookup: { from: 'states', localField: '_id.stateId', foreignField: '_id', as: 'state' } }, { $unwind: '$state' },
    { $match: { $expr: { $ne: ['$state.countryId', '$_id.countryId'] } } }, { $group: { _id: null, total: { $sum: '$total' } } }]).allowDiskUse(true))[0]?.total ?? 0;
  const problems = {
    missingIsoCountries: iso.map(row => row.alpha_2).filter(code => !stored.has(code)),
    statesWithoutCountry: await orphans(State, 'countries', 'countryId'),
    citiesWithoutCountry: await orphans(City, 'countries', 'countryId'), citiesWithoutState: await orphans(City, 'states', 'stateId'),
    citiesInAnotherCountryThanTheirState: wrongCountry,
    duplicateCountryCodes: await repeated(Country, ['iso2']) + await repeated(Country, ['iso3']),
    duplicateStates: await repeated(State, ['countryId', 'normalizedName']), duplicateCities: await repeated(City, ['stateId', 'normalizedName']),
    indiaCodes: india?.iso3 === 'IND' && india.numericCode === '356' ? 0 : 1, gujaratInIndia: gujarat ? 0 : 1, ahmedabadInGujarat: ahmedabad ? 0 : 1,
    duplicateSourceIds: await repeatedSourceIds(State) + await repeatedSourceIds(City),
  };
  return {
    passed: Object.values(problems).every(value => Array.isArray(value) ? !value.length : value === 0),
    totals: { countries, states, cities }, problems,
    notInIso: codes.filter(code => !iso.some(row => row.alpha_2 === code)),
    coverage: await coverage(),
    gujarat: india && gujarat ? await gujaratCheck(india._id, gujarat._id) : null,
  };
}

/** Source identifiers stored more than once (records without one, such as administrator-made places, are not counted). */
async function repeatedSourceIds(model: typeof City | typeof State) {
  return (await (model as typeof City).aggregate<{ total: number }>([
    { $match: { 'source.externalId': { $type: 'string' } } },
    { $group: { _id: { name: '$source.name', id: '$source.externalId' }, total: { $sum: 1 } } },
    { $match: { total: { $gt: 1 } } }, { $count: 'total' }]).allowDiskUse(true))[0]?.total ?? 0;
}

/** Gaps of the source rather than errors: places without children, and records stored without a source identifier. */
async function coverage() {
  const childless = async (model: typeof Country | typeof State, from: string, field: string) => (await (model as typeof Country).aggregate<{ code: string }>([
    { $lookup: { from, let: { id: '$_id' }, pipeline: [{ $match: { $expr: { $eq: ['$' + field, '$$id'] } } }, { $limit: 1 }, { $project: { _id: 1 } }], as: 'child' } },
    { $match: { child: { $size: 0 } } }, { $project: { _id: 0, code: model === Country ? '$iso2' : { $concat: [{ $toString: '$countryId' }, ':', '$name'] } } }]).allowDiskUse(true));
  const countriesWithoutStates = (await childless(Country, 'states', 'countryId')).map(row => row.code).sort();
  const statesWithoutCities = await childless(State, 'cities', 'stateId');
  const [statesWithoutSourceId, citiesWithoutSourceId] = await Promise.all([
    State.countDocuments({ 'source.externalId': { $not: { $type: 'string' } } }), City.countDocuments({ 'source.externalId': { $not: { $type: 'string' } } })]);
  return { countriesWithoutStates: { total: countriesWithoutStates.length, iso2: countriesWithoutStates },
    statesWithoutCities: statesWithoutCities.length, statesWithoutSourceId, citiesWithoutSourceId };
}

const GUJARAT_CITIES = ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Gandhinagar', 'Bhavnagar', 'Jamnagar', 'Junagadh', 'Anand', 'Bharuch'];
/** The verification cities, looked up as stored: each must be in Gujarat and India. */
async function gujaratCheck(indiaId: Types.ObjectId, gujaratId: Types.ObjectId) {
  const rows = await City.find({ normalizedName: { $in: GUJARAT_CITIES.map(fold) }, countryId: indiaId })
    .select('name normalizedName stateId latitude longitude population source.externalId').lean();
  return GUJARAT_CITIES.map(name => {
    const found = rows.filter(row => row.normalizedName === fold(name));
    const inGujarat = found.find(row => row.stateId.equals(gujaratId));
    return { name, inGujarat: Boolean(inGujarat), otherStates: found.filter(row => !row.stateId.equals(gujaratId)).length,
      geonameId: inGujarat?.source?.externalId ?? null, latitude: inGujarat?.latitude ?? null, longitude: inGujarat?.longitude ?? null, population: inGujarat?.population ?? null };
  });
}

export async function seedLocations(sources: Sources, options: { countries?: string[]; dryRun?: boolean; overwriteVerified?: boolean; report?: string } = {}) {
  const undivided = undividedCountries(sources.countries, sources.divisions);
  const isoCodes = new Set(sources.iso.map(row => row.alpha_2));
  // Such a country gets one state with its own name, so that Country → State → City still works for it.
  const populated = new Set(sources.cities.map(line => line.split('\t')[8]));
  const single = [...undivided].filter(([code]) => isoCodes.has(code) && populated.has(code)).map(([code, name]) => [code + '.' + NO_DIVISION, name, name, ''].join('\t'));
  const steps: [Provider, string[], string, string[] | undefined][] = [
    [isoCountries(sources.iso, readTimezones(sources.timezones)), sources.countries, 'countryInfo.txt', undefined],
    [geonamesAdmin1(), [...sources.divisions, ...single], 'admin1CodesASCII.txt', options.countries],
    [worldCities(new Set(undivided.keys())), sortCities(sources.cities), 'cities', options.countries],
  ];
  const results: (ReturnType<typeof summary> & { importId: string })[] = [];
  for (const [provider, lines, fileName, countries] of steps) {
    const rejected: RejectedRow[] = [], started = Date.now();
    const result = await runImport(provider, lines, { dryRun: options.dryRun, overwriteVerified: options.overwriteVerified, countries, fileName,
      sourceVersion: sources.version, onRejected: row => rejected.push(row),
      onProgress: counts => process.stderr.write(`  ${provider.kind}: ${counts.read} read, ${counts.inserted} inserted, ${counts.updated} updated\r`) });
    if (options.report) await appendFile(options.report, rejected.map(row => JSON.stringify({ kind: provider.kind, ...row }) + '\n').join(''));
    const row = { ...summary(provider.kind, result, rejected, started), importId: result.importId };
    log(`${row.kind}: ${row.inserted} inserted, ${row.updated} updated, ${row.skipped} skipped, ${row.failed} failed (${row.seconds} s)`);
    results.push(row);
    if (result.status === 'FAILED') { log('Stopped: ' + result.failure + '. Run the command again to continue.'); break; }
  }
  return results;
}

function summary(kind: string, result: ImportResult, rejected: RejectedRow[], started: number) {
  const { counts } = result, reasons: Record<string, number> = {};
  for (const row of rejected) reasons[row.code] = (reasons[row.code] ?? 0) + 1;
  return { kind, status: result.status, read: counts.read, inserted: counts.inserted, updated: counts.updated,
    skipped: counts.unchanged + counts.skippedVerified + counts.duplicates,
    skippedDetail: { unchanged: counts.unchanged, verified: counts.skippedVerified, duplicates: counts.duplicates },
    failed: counts.rejected - counts.duplicates, rejectedByReason: reasons, seconds: Math.round((Date.now() - started) / 100) / 10 };
}

async function main() {
  const { values } = parseArgs({ options: {
    'source-dir': { type: 'string' }, cities: { type: 'string' }, country: { type: 'string' }, refresh: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
    'overwrite-verified': { type: 'boolean' }, report: { type: 'string' }, 'verify-only': { type: 'boolean' },
  } });
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  const size = values.cities ?? process.env.LOCATIONS_CITIES ?? '500';
  if (!citySizes.includes(size)) throw new Error('--cities must be one of ' + citySizes.join(', '));
  const sources = await readSources({ sourceDir: values['source-dir'] ?? process.env.LOCATIONS_SOURCE_DIR, size, refresh: values.refresh, withCities: !values['verify-only'] });
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    // Host and database only: the connection string holds the password.
    log(`Database: ${mongoose.connection.name} on ${mongoose.connection.host}`);
    await Promise.all(locationModels.map(model => model.createIndexes()));
    const imports = values['verify-only'] ? [] : await seedLocations(sources, { dryRun: values['dry-run'], overwriteVerified: values['overwrite-verified'],
      report: values.report, countries: values.country?.split(',').map(value => value.trim()).filter(Boolean) });
    const verification = await verifyLocations(sources.iso);
    process.stdout.write(JSON.stringify({ imports, verification }, null, 2) + '\n');
    const broken = imports.some(row => row.status === 'FAILED' || row.rejectedByReason.CONFLICT || row.rejectedByReason.WRITE_FAILED);
    if (broken || (!values['dry-run'] && !verification.passed)) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch(error => {
    // A malformed connection string would be quoted in the driver's message.
    const message = error instanceof Error ? error.message : 'Import failed';
    process.stderr.write(message.replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://…') + '\n');
    process.exitCode = 1;
  });
}
