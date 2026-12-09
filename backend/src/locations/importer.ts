/*
 * Repeatable, streaming import of location master data.
 *
 * - Reads line by line and writes in batches (default 1000); a file is never held in memory.
 * - Each record is matched against the stored one first: new records are inserted, changed ones updated, identical
 *   ones left alone. Running the same file twice changes nothing the second time.
 * - Never deletes, never changes isActive of an existing record, never overwrites a manually verified record unless
 *   `overwriteVerified` is set, and never unsets a value the source leaves empty.
 * - References are resolved from the master data already stored (countries → states → cities). A row whose country
 *   or state cannot be found is rejected and reported, not guessed. A postal code whose city cannot be matched is
 *   stored without a city.
 * - Dry run does all of the above except the writes; the counts then say what would happen.
 */
import { createHash } from 'node:crypto';
import type { Model, Types } from 'mongoose';
import { City, Country, fold, LocationImport, normalizeCode, PostalCode, postalCodePattern, State, type ImportKind } from './models.js';
import { isRejection, stripBom, type CityRecord, type CountryRecord, type ParsedRecord, type PostalRecord, type Provider, type StateRecord } from './providers.js';

export type RejectedRow = { line: number; code: string; message: string; value?: string };
export type ImportOptions = {
  dryRun?: boolean; batchSize?: number; overwriteVerified?: boolean; countries?: string[];
  sourceName?: string; sourceVersion?: string; fileName?: string; startedBy?: string;
  /** Receives every rejected row (the import record keeps only the first 500). */
  onRejected?: (row: RejectedRow) => void;
  onProgress?: (counts: Counts) => void;
};
export type Counts = {
  read: number; valid: number; inserted: number; updated: number; unchanged: number; skippedVerified: number;
  duplicates: number; rejected: number; withoutCity: number;
};
export type ImportResult = { importId: string; status: 'COMPLETED' | 'FAILED'; dryRun: boolean; counts: Counts; rejectedRows: RejectedRow[]; failure?: string };

const MAX_STORED_ERRORS = 500;
const singular: Record<ImportKind, string> = { countries: 'country', states: 'state', cities: 'city', 'postal-codes': 'postal code' };
type Doc = Record<string, unknown> & { _id: Types.ObjectId; verified?: boolean };
type Pending = { line: number; record: ParsedRecord };
/** `externalId` is the source's own identifier (GeoNames geonameid, admin1 "IN.09"), kept in `source.externalId`. */
type Planned = { line: number; key: Record<string, unknown>; fields: Record<string, unknown>; label: string; withoutCity?: boolean; externalId?: string };

const models: Record<ImportKind, Model<any>> = { countries: Country, states: State, cities: City, 'postal-codes': PostalCode }; // eslint-disable-line @typescript-eslint/no-explicit-any
const defined = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== ''));
const same = (left: unknown, right: unknown) => left instanceof Date || right instanceof Date
  ? String(left) === String(right) : String(left ?? '') === String(right ?? '') && (left === undefined) === (right === undefined);
const keyOf = (values: Record<string, unknown>) => JSON.stringify(Object.entries(values).map(([key, value]) => [key, String(value ?? '')]));

/** Lookups into the master data already stored, cached for the length of one import. */
class Resolver {
  private countries?: Map<string, Types.ObjectId>;
  private states = new Map<string, { byCode: Map<string, Types.ObjectId>; byName: Map<string, Types.ObjectId> }>();
  private cities = new Map<string, Map<string, Types.ObjectId>>();

  async country(iso2: string) {
    if (!this.countries) {
      const rows = await Country.find().select('iso2').lean();
      this.countries = new Map(rows.map(row => [row.iso2, row._id]));
    }
    return this.countries.get(iso2.toUpperCase());
  }
  async state(countryId: Types.ObjectId, code?: string, name?: string) {
    let entry = this.states.get(String(countryId));
    if (!entry) {
      const rows = await State.find({ countryId }).select('stateCode normalizedName').lean();
      entry = { byCode: new Map(rows.flatMap(row => row.stateCode ? [[row.stateCode, row._id] as const] : [])),
        byName: new Map(rows.map(row => [row.normalizedName, row._id])) };
      this.states.set(String(countryId), entry);
    }
    return (code && entry.byCode.get(code.toUpperCase())) || (name ? entry.byName.get(fold(name)) : undefined);
  }
  async city(stateId: Types.ObjectId, names: string[]) {
    let entry = this.cities.get(String(stateId));
    if (!entry) {
      const rows = await City.find({ stateId }).select('normalizedName').lean();
      entry = new Map(rows.map(row => [row.normalizedName, row._id]));
      this.cities.set(String(stateId), entry);
    }
    for (const name of names) {
      const id = entry.get(fold(name));
      if (id) return id;
    }
    return undefined;
  }
}

export async function runImport(provider: Provider, lines: AsyncIterable<string> | Iterable<string>, options: ImportOptions = {}): Promise<ImportResult> {
  const kind = provider.kind, model = models[kind];
  const dryRun = Boolean(options.dryRun), batchSize = Math.min(Math.max(options.batchSize ?? 1000, 1), 5000);
  const countryFilter = options.countries?.length ? new Set(options.countries.map(value => value.toUpperCase())) : undefined;
  const counts: Counts = { read: 0, valid: 0, inserted: 0, updated: 0, unchanged: 0, skippedVerified: 0, duplicates: 0, rejected: 0, withoutCity: 0 };
  const rejectedRows: RejectedRow[] = [];
  const hash = createHash('sha256');
  const resolver = new Resolver();
  const seen = kind === 'postal-codes' ? undefined : new Set<string>();
  const run = await LocationImport.create({
    kind, provider: provider.name, sourceName: options.sourceName ?? provider.sourceName, sourceVersion: options.sourceVersion,
    sourceUrl: provider.sourceUrl, license: provider.license, fileName: options.fileName, dryRun, overwriteVerified: Boolean(options.overwriteVerified),
    countryFilter: countryFilter ? [...countryFilter] : undefined, status: 'RUNNING', startedBy: options.startedBy, startedAt: new Date(),
  });
  const source = defined({ name: options.sourceName ?? provider.sourceName, version: options.sourceVersion, importId: run._id });
  const withId = (item: Planned) => item.externalId ? { ...source, externalId: item.externalId } : source;

  const rejectRow = (row: RejectedRow) => {
    counts.rejected++;
    const value = row.value?.slice(0, 200);
    if (rejectedRows.length < MAX_STORED_ERRORS) rejectedRows.push({ ...row, value });
    options.onRejected?.({ ...row, value });
  };

  /** Turns a parsed record into the stored key and fields, resolving its references. */
  async function plan(item: Pending): Promise<Planned | RejectedRow> {
    const { line, record } = item;
    const fail = (code: string, message: string, value?: string): RejectedRow => ({ line, code, message, value });
    if (kind === 'countries') {
      const row = record as CountryRecord;
      return { line, label: row.iso2, externalId: row.externalId, key: { iso2: row.iso2.toUpperCase() }, fields: defined({
        name: row.name, normalizedName: fold(row.name), iso3: row.iso3.toUpperCase(), numericCode: row.numericCode, officialName: row.officialName,
        phoneCode: row.phoneCode, currencyCode: row.currencyCode, currencyName: row.currencyName, timezone: row.timezone,
        postalCodeFormat: row.postalCodeFormat, postalCodeRegex: row.postalCodeRegex, hasPostalCodes: row.hasPostalCodes }) };
    }
    const countryCode = (record as StateRecord | CityRecord | PostalRecord).country;
    const countryId = await resolver.country(countryCode);
    if (!countryId) return fail('COUNTRY_NOT_FOUND', 'Import the country first', countryCode);
    if (kind === 'states') {
      const row = record as StateRecord;
      return { line, label: row.name, externalId: row.externalId, key: { countryId, normalizedName: fold(row.name) },
        fields: defined({ name: row.name, stateCode: row.stateCode, isoCode: row.isoCode }) };
    }
    if (kind === 'cities') {
      const row = record as CityRecord;
      const stateId = await resolver.state(countryId, row.stateCode, row.stateName);
      if (!stateId) return fail('STATE_NOT_FOUND', 'No state ' + (row.stateCode ?? row.stateName ?? '') + ' in ' + countryCode + '. Import states first', row.name);
      return { line, label: row.name, externalId: row.externalId, key: { countryId, stateId, normalizedName: fold(row.name) },
        fields: defined({ name: row.name, cityCode: row.cityCode, latitude: row.latitude, longitude: row.longitude, population: row.population }) };
    }
    const row = record as PostalRecord;
    if (!postalCodePattern.test(row.postalCode)) return fail('INVALID_POSTAL_CODE', 'Letters, digits, spaces or dashes, up to 20 characters', row.postalCode);
    let stateId: Types.ObjectId | undefined;
    if (row.stateCode || row.stateName) {
      stateId = await resolver.state(countryId, row.stateCode, row.stateName);
      if (!stateId) return fail('STATE_NOT_FOUND', 'No state ' + (row.stateName ?? row.stateCode) + ' in ' + countryCode, row.postalCode);
    }
    const cityId = stateId && row.cityCandidates.length ? await resolver.city(stateId, row.cityCandidates) : undefined;
    return { line, label: row.postalCode, withoutCity: !cityId,
      key: { countryId, stateId, normalizedCode: normalizeCode(row.postalCode), normalizedArea: fold(row.areaName) },
      fields: defined({ postalCode: row.postalCode, areaName: row.areaName, cityId, locality: row.locality, latitude: row.latitude, longitude: row.longitude }) };
  }

  /** Stored records that may match the planned ones, by natural key. */
  async function existing(planned: Planned[]) {
    const pick = (field: string) => [...new Set(planned.map(item => String(item.key[field])))];
    const filter: Record<string, unknown> =
      kind === 'countries' ? { iso2: { $in: pick('iso2') } }
        : kind === 'states' ? { countryId: { $in: pick('countryId') }, $or: [{ normalizedName: { $in: pick('normalizedName') } },
          { stateCode: { $in: planned.flatMap(item => item.fields.stateCode ? [String(item.fields.stateCode)] : []) } }] }
          : kind === 'cities' ? { stateId: { $in: pick('stateId') }, normalizedName: { $in: pick('normalizedName') } }
            : { countryId: { $in: pick('countryId') }, normalizedCode: { $in: pick('normalizedCode') } };
    const rows = await model.find(filter).lean<Doc[]>();
    const byKey = new Map<string, Doc>();
    for (const row of rows) {
      byKey.set(keyOf(Object.fromEntries(Object.keys(planned[0]!.key).map(field => [field, row[field]]))), row);
      // A state that already has the source's code is the same state even if it was renamed.
      if (kind === 'states' && row.stateCode) byKey.set('code:' + String(row.countryId) + ':' + String(row.stateCode), row);
    }
    return byKey;
  }

  async function flush(batch: Pending[]) {
    if (!batch.length) return;
    const unique = new Map<string, Planned>();
    for (const item of batch) {
      const planned = await plan(item);
      if ('code' in planned) { rejectRow(planned); continue; }
      const id = keyOf(planned.key);
      if (seen?.has(id)) {
        counts.duplicates++;
        rejectRow({ line: planned.line, code: 'DUPLICATE', message: 'Same ' + singular[kind] + ' as an earlier row; the earlier row is kept', value: planned.label });
        continue;
      }
      seen?.add(id);
      if (unique.has(id)) counts.duplicates++;
      unique.set(id, planned); // within a batch the later row wins (postal codes listed twice)
    }
    const items = [...unique.values()];
    if (!items.length) return;
    // Validate against the schema before anything is written.
    const valid: Planned[] = [];
    for (const item of items) {
      const error = await new model({ ...item.key, ...item.fields }).validate()
        .then(() => undefined, (failure: { errors?: Record<string, unknown> }) => failure);
      if (error) {
        const path = Object.keys(error.errors ?? {})[0] ?? 'record';
        rejectRow({ line: item.line, code: 'INVALID_VALUE', message: 'Invalid ' + path, value: item.label });
      } else valid.push(item);
    }
    if (!valid.length) return;
    counts.valid += valid.length;
    const stored = await existing(valid);
    const operations: object[] = [], lineOf: number[] = [];
    /** Identifier-only writes on verified records: counted as skipped, so a failure must not change the other counts. */
    const identifierOnly = new Set<number>();
    for (const item of valid) {
      if (item.withoutCity) counts.withoutCity++;
      const current = stored.get(keyOf(item.key))
        ?? (kind === 'states' && item.fields.stateCode ? stored.get('code:' + String(item.key.countryId) + ':' + String(item.fields.stateCode)) : undefined);
      if (!current) {
        counts.inserted++;
        if (!dryRun) {
          operations.push({ updateOne: { filter: item.key, update: { $setOnInsert: { ...item.fields, isActive: true, verified: false, source: withId(item) } }, upsert: true } });
          lineOf.push(item.line);
        }
        continue;
      }
      const changes = Object.fromEntries(Object.entries({ ...item.fields, ...(kind === 'states' ? { normalizedName: item.key.normalizedName } : {}) })
        .filter(([field, value]) => !same(current[field], value)));
      const storedId = (current.source as { externalId?: string } | undefined)?.externalId;
      const idMissing = Boolean(item.externalId) && storedId !== item.externalId;
      if (!Object.keys(changes).length) {
        if (!idMissing) { counts.unchanged++; continue; }
        // Only the source identifier is new (records stored before identifiers were kept): record it, change nothing else,
        // and leave an administrator's verification as it is.
        counts.updated++;
        if (!dryRun) {
          operations.push({ updateOne: { filter: { _id: current._id }, update: { $set: { 'source.externalId': item.externalId } } } });
          lineOf.push(item.line);
        }
        continue;
      }
      if (current.verified && !options.overwriteVerified) {
        counts.skippedVerified++;
        // The administrator's values stay; the identifier is not one of them, so it is still recorded.
        if (idMissing && !dryRun) {
          identifierOnly.add(operations.length);
          operations.push({ updateOne: { filter: { _id: current._id }, update: { $set: { 'source.externalId': item.externalId } } } });
          lineOf.push(item.line);
        }
        continue;
      }
      counts.updated++;
      if (!dryRun) {
        operations.push({ updateOne: { filter: { _id: current._id }, update: { $set: { ...changes, verified: false, source: withId(item) } } } });
        lineOf.push(item.line);
      }
    }
    if (!operations.length) return;
    try {
      await model.bulkWrite(operations as never, { ordered: false });
    } catch (error) {
      const failures = (error as { writeErrors?: { index: number; errmsg?: string; code?: number }[] }).writeErrors;
      if (!Array.isArray(failures)) throw error;
      for (const failure of failures) {
        const update = (operations[failure.index] as { updateOne: { upsert?: boolean } }).updateOne;
        if (identifierOnly.has(failure.index)) counts.skippedVerified--;
        else if (update.upsert) counts.inserted--; else counts.updated--;
        counts.valid--;
        rejectRow({ line: lineOf[failure.index] ?? 0, code: failure.code === 11000 ? 'CONFLICT' : 'WRITE_FAILED',
          message: failure.code === 11000 ? 'Conflicts with a stored record (same code or name)' : 'Could not be saved' });
      }
    }
  }

  let status: 'COMPLETED' | 'FAILED' = 'COMPLETED', failure: string | undefined;
  try {
    let line = 0, batch: Pending[] = [];
    for await (const raw of lines) {
      line++;
      hash.update(raw + '\n');
      const text = line === 1 ? stripBom(raw) : raw;
      if (line === 1 && provider.header) { provider.header(text); continue; }
      const parsed = provider.parse(text);
      if (!parsed) continue;
      counts.read++;
      if (isRejection(parsed)) {
        if (countryFilter && parsed.country && !countryFilter.has(parsed.country.toUpperCase())) { counts.read--; continue; }
        rejectRow({ line, code: parsed.reject, message: parsed.message });
        continue;
      }
      const country = 'iso2' in parsed ? parsed.iso2 : parsed.country;
      if (countryFilter && !countryFilter.has(country.toUpperCase())) { counts.read--; continue; }
      batch.push({ line, record: parsed });
      if (batch.length >= batchSize) {
        await flush(batch);
        batch = [];
        options.onProgress?.({ ...counts });
      }
    }
    await flush(batch);
  } catch (error) {
    status = 'FAILED';
    failure = error instanceof Error ? error.message.slice(0, 500) : 'Import failed';
  }
  await LocationImport.updateOne({ _id: run._id }, { $set: {
    status, counts, rejectedRows, fileSha256: hash.digest('hex'), finishedAt: new Date(), ...(failure ? { failure } : {}),
  } });
  return { importId: String(run._id), status, dryRun, counts, rejectedRows, failure };
}
