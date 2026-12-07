import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { HttpError } from '../../../backend/src/http';
import { runImport } from '../../../backend/src/locations/importer';
import { City, Country, fold, importKinds, LocationImport, normalizeCode, PostalCode, postalCodePattern, State, type ImportKind } from '../../../backend/src/locations/models';
import { csvColumns, myegateCsv } from '../../../backend/src/locations/providers';
import { locationQueries, locations, master, masterQueries, pagination, resolveSocietyLocation, societyLocationInput, views } from '../../../backend/src/locations/service';
import { Society } from '../../../backend/src/resident/models';
import { forbidden } from './access';
import { AuditLog } from './setup/models';
import { writableIds, type Actor } from './setup/service';

/*
 * Location Master Management for platform administrators (Super Admin only; society administrators get 403).
 *   /super-admin/locations/{countries|states|cities|postal-codes}   list (filters, search, status, paging), create, edit,
 *                                                                   activate/deactivate, CSV export
 *   /super-admin/locations/imports                                  CSV import (dry run first), history, error report
 *   /super-admin/locations/societies                                link societies to the master
 * Manual creates and edits mark a record `verified`, so later imports leave it alone unless told otherwise.
 * Imports, reads and validation are shared with the Resident API (backend/src/locations).
 */
const base = '/super-admin/locations';
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}<>]+$/u);
const optionalText = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}<>]*$/u).optional();
const status = z.enum(['active', 'inactive', 'all']).default('all');
const paging = { page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) };
const q = z.string().trim().max(60).regex(/^[^\p{Cc}<>]*$/u).optional();
const coordinate = (limit: number) => z.number().min(-limit).max(limit).optional();

const listQueries = {
  countries: z.strictObject({ q, status, ...paging }),
  states: z.strictObject({ countryId: objectId.optional(), q, status, ...paging }),
  cities: z.strictObject({ countryId: objectId.optional(), stateId: objectId.optional(), q, status, ...paging }),
  'postal-codes': z.strictObject({ countryId: objectId.optional(), stateId: objectId.optional(), cityId: objectId.optional(), q, status,
    withoutCity: z.enum(['true', 'false']).optional(), ...paging }),
};
const exportQueries = Object.fromEntries(Object.entries(listQueries).map(([kind, schema]) =>
  [kind, (schema as z.ZodObject).omit({ page: true, limit: true } as never)])) as { [K in ImportKind]: z.ZodObject };

const countryFields = {
  name: text(100), officialName: optionalText(200), iso3: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  numericCode: z.string().regex(/^\d{3}$/).optional(), phoneCode: z.string().regex(/^\+\d{1,4}(?:[ -]\d{1,4})*$/).optional(),
  currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(), currencyName: optionalText(60), timezone: optionalText(64),
  postalCodeFormat: optionalText(60), postalCodeRegex: optionalText(200), hasPostalCodes: z.boolean().optional(), isActive: z.boolean().optional(),
};
const stateFields = { name: text(100), stateCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,20}$/).optional(),
  isoCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/).optional(), isActive: z.boolean().optional() };
const cityFields = { name: text(100), cityCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,20}$/).optional(),
  latitude: coordinate(90), longitude: coordinate(180), isActive: z.boolean().optional() };
const postalFields = { postalCode: z.string().trim().min(1).max(20).regex(postalCodePattern), areaName: text(120), locality: optionalText(120),
  cityId: objectId.optional(), latitude: coordinate(90), longitude: coordinate(180), isActive: z.boolean().optional() };
const atLeastOne = (value: object) => Object.keys(value).length > 0;
const inputs = {
  countries: { create: z.strictObject({ ...countryFields, iso2: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/) }),
    update: z.strictObject(countryFields).partial().refine(atLeastOne, 'Provide at least one change') },
  states: { create: z.strictObject({ ...stateFields, countryId: objectId }), update: z.strictObject(stateFields).partial().refine(atLeastOne, 'Provide at least one change') },
  cities: { create: z.strictObject({ ...cityFields, stateId: objectId }), update: z.strictObject(cityFields).partial().refine(atLeastOne, 'Provide at least one change') },
  'postal-codes': { create: z.strictObject({ ...postalFields, countryId: objectId, stateId: objectId.optional() }),
    update: z.strictObject(postalFields).partial().refine(atLeastOne, 'Provide at least one change') },
} as const;
const importInput = z.strictObject({
  kind: z.enum(importKinds), csv: z.string().min(1).max(2_500_000), dryRun: z.boolean().default(true), overwriteVerified: z.boolean().default(false),
  fileName: optionalText(120), sourceName: optionalText(120), sourceVersion: optionalText(60),
});
const societyList = z.strictObject({ q, linked: z.enum(['true', 'false']).optional(), ...paging });

const record = z.record(z.string(), z.unknown());
const listOutput = z.object({ items: z.array(record), pagination: z.object({ page: z.number(), limit: z.number(), total: z.number(), hasMore: z.boolean() }) });
const models = { countries: Country, states: State, cities: City, 'postal-codes': PostalCode } as const;
const viewFor = { countries: views.country, states: views.state, cities: views.city, 'postal-codes': views.postalCode } as const;
const label = { countries: 'country', states: 'state', cities: 'city', 'postal-codes': 'postal_code' } as const;
type Row = Record<string, any> & { _id: Types.ObjectId }; // eslint-disable-line @typescript-eslint/no-explicit-any

function activeFilter(value: 'active' | 'inactive' | 'all') { return value === 'all' ? {} : { isActive: value === 'active' }; }
function filterFor(kind: ImportKind, query: Record<string, string | undefined>) {
  const search = query.q ? fold(query.q) : '';
  const name = search ? { normalizedName: { $regex: '^' + escape(search) } } : {};
  const filter: Record<string, unknown> = { ...activeFilter((query.status ?? 'all') as 'all') };
  for (const key of ['countryId', 'stateId', 'cityId'] as const) if (query[key]) filter[key] = new Types.ObjectId(query[key]);
  if (kind === 'countries' && query.q) {
    filter.$or = [name, ...(/^[A-Za-z]{2,3}$/.test(query.q) ? [{ iso2: query.q.toUpperCase() }, { iso3: query.q.toUpperCase() }] : [])];
  } else if (kind === 'postal-codes' && query.q) {
    filter.$or = [{ normalizedCode: { $regex: '^' + escape(normalizeCode(query.q)) } }, { normalizedArea: { $regex: '^' + escape(search) } }];
  } else Object.assign(filter, name);
  if (kind === 'postal-codes' && query.withoutCity === 'true') filter.cityId = { $exists: false };
  return filter;
}
const sortFor = (kind: ImportKind) => kind === 'postal-codes' ? { normalizedCode: 1, normalizedArea: 1 } : { normalizedName: 1 };

/** Country, state and city names for a page of rows, so the table can show where each record belongs. */
async function withParents(items: ReturnType<typeof views.postalCode>[] | Record<string, unknown>[]) {
  const ids = (key: string) => [...new Set(items.map(item => (item as Record<string, unknown>)[key]).filter(Boolean).map(String))];
  const [countries, states, cities] = await Promise.all([
    Country.find({ _id: { $in: ids('countryId') } }).select('name iso2').lean(),
    State.find({ _id: { $in: ids('stateId') } }).select('name').lean(),
    City.find({ _id: { $in: ids('cityId') } }).select('name').lean(),
  ]);
  const map = (rows: { _id: unknown; name: string }[]) => new Map(rows.map(row => [String(row._id), row.name]));
  const countryNames = map(countries), stateNames = map(states), cityNames = map(cities);
  return items.map(item => {
    const row = item as Record<string, unknown>;
    return { ...row, countryName: row.countryId ? countryNames.get(String(row.countryId)) ?? null : undefined,
      stateName: row.stateId ? stateNames.get(String(row.stateId)) ?? null : undefined, cityName: row.cityId ? cityNames.get(String(row.cityId)) ?? null : undefined };
  });
}

const csvCell = (value: unknown) => {
  const textValue = value === undefined || value === null ? '' : String(value);
  // Quote, and defuse spreadsheet formulas (a cell starting with = + - @ is read as a formula by spreadsheet tools).
  const safe = /^[=+\-@\t\r]/.test(textValue) && !/^-?\d/.test(textValue) ? "'" + textValue : textValue;
  return /[",\n\r]/.test(safe) || safe !== textValue ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};

async function audit(actor: Actor, action: string, resourceId?: unknown, changedFields?: string[]) {
  await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', action, resourceType: 'Location',
    resourceId: resourceId ? new Types.ObjectId(String(resourceId)) : undefined, changedFields });
}
const duplicate = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
const conflict = () => new HttpError(409, 'DUPLICATE_LOCATION', 'A record with the same name or code already exists here');

/** The derived match keys and parent checks for a create or an edit. */
async function prepare(kind: ImportKind, input: Record<string, unknown>, existing?: Row) {
  const values: Record<string, unknown> = { ...input };
  if (typeof input.name === 'string') values.normalizedName = fold(input.name);
  if (kind === 'states' && !existing) {
    if (!await Country.exists({ _id: input.countryId })) throw new HttpError(400, 'LOCATION_NOT_FOUND', 'The country does not exist');
  }
  if (kind === 'cities' && !existing) {
    const state = await State.findById(input.stateId).select('countryId').lean();
    if (!state) throw new HttpError(400, 'LOCATION_NOT_FOUND', 'The state does not exist');
    values.countryId = state.countryId;
  }
  if (kind === 'postal-codes') {
    const countryId = existing?.countryId ?? input.countryId, stateId = existing ? existing.stateId : input.stateId;
    const country = await Country.findById(countryId).select('name hasPostalCodes postalCodeRegex postalCodeFormat').lean();
    if (!country) throw new HttpError(400, 'LOCATION_NOT_FOUND', 'The country does not exist');
    if (country.hasPostalCodes === false) throw new HttpError(400, 'POSTAL_CODE_NOT_USED', country.name + ' does not use postal codes');
    if (!existing && stateId && !await State.exists({ _id: stateId, countryId })) throw new HttpError(400, 'LOCATION_MISMATCH', 'The state is not in this country');
    if (typeof input.postalCode === 'string') {
      if (country.postalCodeRegex) {
        let pattern: RegExp | undefined;
        try { pattern = new RegExp(country.postalCodeRegex); } catch { pattern = undefined; }
        if (pattern && !pattern.test(input.postalCode)) {
          throw new HttpError(400, 'INVALID_POSTAL_CODE', 'Not a valid postal code for ' + country.name + (country.postalCodeFormat ? ' (' + country.postalCodeFormat + ')' : ''));
        }
      }
      values.normalizedCode = normalizeCode(input.postalCode);
    }
    if (typeof input.areaName === 'string') values.normalizedArea = fold(input.areaName);
    if (input.cityId) {
      if (!stateId) throw new HttpError(400, 'LOCATION_MISMATCH', 'Choose the state before the city');
      if (!await City.exists({ _id: input.cityId, stateId, countryId })) throw new HttpError(400, 'LOCATION_MISMATCH', 'The city is not in this state');
    }
  }
  // Switching a record on or off is not a data change; anything else marks it verified by an administrator.
  const edited = Object.keys(input).some(key => key !== 'isActive');
  return edited ? { ...values, verified: true, source: { name: 'Manual (Admin Portal)' } } : values;
}

export function locationAdminRoutes(actorFor: (req: Request) => Promise<Actor>) {
  const platformActor = async (req: Request) => {
    const actor = await actorFor(req);
    if (!actor.platform) throw forbidden();
    return actor;
  };
  const common = { authenticated: true, permission: 'platform administrator (locations:manage)', queryParameters: [] as unknown[] };

  const kindRoutes = importKinds.flatMap(kind => {
    const model = models[kind] as unknown as typeof Country, view = viewFor[kind];
    return [
      { ...common, method: 'get' as const, path: base + '/' + kind, output: listOutput, async run(req: Request) {
        await platformActor(req);
        const query = listQueries[kind].parse(req.query) as unknown as Record<string, string | undefined> & { page: number; limit: number };
        const filter = filterFor(kind, query);
        const [rows, total] = await Promise.all([
          model.find(filter).sort(sortFor(kind) as never).skip((query.page - 1) * query.limit).limit(query.limit).lean<Row[]>(),
          model.countDocuments(filter),
        ]);
        return { items: await withParents(rows.map(row => view(row))), pagination: pagination(query.page, query.limit, total) };
      } },
      { ...common, method: 'post' as const, path: base + '/' + kind, body: inputs[kind].create, output: record, async run(req: Request) {
        const actor = await platformActor(req);
        const input = inputs[kind].create.parse(req.body) as Record<string, unknown>;
        try {
          const row = await model.create(await prepare(kind, input));
          await audit(actor, 'location.' + label[kind] + '_created', row._id);
          return view(row.toObject() as Row);
        } catch (error) { throw duplicate(error) ? conflict() : error; }
      } },
      { ...common, method: 'patch' as const, path: base + '/' + kind + '/:id', id: true, body: inputs[kind].update, output: record, async run(req: Request) {
        const actor = await platformActor(req);
        const id = objectId.parse(req.params.id);
        const input = inputs[kind].update.parse(req.body) as Record<string, unknown>;
        const existing = await model.findById(id).lean<Row>();
        if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Location unavailable');
        try {
          const row = await model.findOneAndUpdate({ _id: id }, { $set: await prepare(kind, input, existing) }, { returnDocument: 'after', runValidators: true }).lean<Row>();
          const action = Object.keys(input).length === 1 && 'isActive' in input ? (input.isActive ? '_activated' : '_deactivated') : '_updated';
          await audit(actor, 'location.' + label[kind] + action, id, Object.keys(input));
          return view(row!);
        } catch (error) { throw duplicate(error) ? conflict() : error; }
      } },
      { ...common, method: 'get' as const, path: base + '/' + kind + '/export', output: z.string(), async run(req: Request, res: Response) {
        const actor = await platformActor(req);
        const filter = filterFor(kind, exportQueries[kind].parse(req.query) as Record<string, string | undefined>);
        const columns = [...csvColumns[kind], 'isActive', 'verified', 'sourceName', 'sourceVersion'];
        res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="myegate-' + kind + '.csv"', 'Cache-Control': 'no-store' });
        res.write(columns.join(',') + '\n');
        const countries = new Map((await Country.find().select('iso2').lean()).map(row => [String(row._id), row.iso2]));
        const states = new Map<string, string>(), cities = new Map<string, string>();
        if (kind === 'cities' || kind === 'postal-codes') {
          for (const row of await State.find(filter.countryId ? { countryId: filter.countryId } : {}).select('stateCode name').lean()) states.set(String(row._id), row.stateCode ?? row.name);
        }
        let exported = 0;
        for await (const row of model.find(filter).sort(sortFor(kind) as never).lean<Row>().cursor()) {
          if (kind === 'postal-codes' && row.cityId && !cities.has(String(row.cityId))) {
            const city = await City.findById(row.cityId).select('name').lean();
            cities.set(String(row.cityId), city?.name ?? '');
          }
          const values: Record<string, unknown> = { ...row, country: countries.get(String(row.countryId)), state: row.stateId ? states.get(String(row.stateId)) : undefined,
            city: row.cityId ? cities.get(String(row.cityId)) : undefined, sourceName: row.source?.name, sourceVersion: row.source?.version };
          if (!res.write(columns.map(column => csvCell(values[column])).join(',') + '\n')) await new Promise(resolve => res.once('drain', resolve));
          exported++;
        }
        res.end();
        await audit(actor, 'location.' + label[kind] + '_exported', undefined, [String(exported)]);
      } },
    ];
  });

  return [
    { ...common, method: 'get' as const, path: base + '/summary', output: record, async run(req: Request) {
      await platformActor(req);
      const [countries, states, cities, postalCodes, inactive, linked, societies, imports] = await Promise.all([
        Country.countDocuments(), State.countDocuments(), City.countDocuments(), PostalCode.countDocuments(),
        Promise.all([Country, State, City, PostalCode].map(model => (model as unknown as typeof Country).countDocuments({ isActive: false }))),
        Society.countDocuments({ cityId: { $exists: true }, status: { $ne: 'ARCHIVED' } }), Society.countDocuments({ status: { $ne: 'ARCHIVED' } }),
        LocationImport.find().sort({ startedAt: -1 }).limit(5).select('-rejectedRows').lean(),
      ]);
      return { counts: { countries, states, cities, postalCodes }, inactive: { countries: inactive[0], states: inactive[1], cities: inactive[2], postalCodes: inactive[3] },
        postalCodesWithoutCity: await PostalCode.countDocuments({ cityId: { $exists: false } }),
        societies: { total: societies, linked }, recentImports: imports.map(importView) };
    } },
    ...kindRoutes,
    { ...common, method: 'get' as const, path: base + '/imports', output: listOutput, async run(req: Request) {
      await platformActor(req);
      const query = z.strictObject({ kind: z.enum(importKinds).optional(), ...paging }).parse(req.query);
      const filter = query.kind ? { kind: query.kind } : {};
      const [rows, total] = await Promise.all([
        LocationImport.find(filter).sort({ startedAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).select('-rejectedRows').lean(),
        LocationImport.countDocuments(filter),
      ]);
      return { items: rows.map(importView), pagination: pagination(query.page, query.limit, total) };
    } },
    { ...common, method: 'get' as const, path: base + '/imports/:id', id: true, output: record, async run(req: Request) {
      await platformActor(req);
      const row = await LocationImport.findById(objectId.parse(req.params.id)).lean();
      if (!row) throw new HttpError(404, 'NOT_FOUND', 'Import unavailable');
      return { ...importView(row), rejectedRows: row.rejectedRows ?? [] };
    } },
    { ...common, method: 'post' as const, path: base + '/imports', body: importInput, output: record, async run(req: Request) {
      const actor = await platformActor(req);
      const input = importInput.parse(req.body);
      const provider = myegateCsv(input.kind as ImportKind, input.sourceName || 'Admin Portal CSV');
      const result = await runImport(provider, input.csv.split(/\r?\n/), { dryRun: input.dryRun, overwriteVerified: input.overwriteVerified,
        fileName: input.fileName, sourceName: input.sourceName || 'Admin Portal CSV', sourceVersion: input.sourceVersion, startedBy: actor.id });
      await audit(actor, 'location.import_' + (input.dryRun ? 'checked' : 'applied'), result.importId, [input.kind]);
      return { ...result, rejectedRows: result.rejectedRows.slice(0, 100) };
    } },
    { ...common, method: 'get' as const, path: base + '/societies', output: listOutput, async run(req: Request) {
      await platformActor(req);
      const query = societyList.parse(req.query);
      const filter: Record<string, unknown> = { status: { $ne: 'ARCHIVED' } };
      if (query.q) filter.name = new RegExp(escape(query.q), 'i');
      if (query.linked) filter.cityId = { $exists: query.linked === 'true' };
      const [rows, total] = await Promise.all([
        Society.find(filter).sort({ name: 1 }).skip((query.page - 1) * query.limit).limit(query.limit)
          .select('name societyCode status country state city postalCode locality address addressDetails countryId stateId cityId postalCodeId').lean<Row[]>(),
        Society.countDocuments(filter),
      ]);
      const items = rows.map(row => ({
        id: String(row._id), name: row.name, societyCode: row.societyCode, status: row.status,
        address: row.address ?? row.addressDetails?.addressLine1 ?? null, locality: row.locality ?? null,
        country: row.country ?? row.addressDetails?.country ?? null, state: row.state ?? row.addressDetails?.state ?? null,
        city: row.city ?? row.addressDetails?.city ?? null, postalCode: row.postalCode ?? row.addressDetails?.postalCode ?? null,
        countryId: row.countryId ? String(row.countryId) : null, stateId: row.stateId ? String(row.stateId) : null,
        cityId: row.cityId ? String(row.cityId) : null, postalCodeId: row.postalCodeId ? String(row.postalCodeId) : null, linked: Boolean(row.cityId),
      }));
      return { items, pagination: pagination(query.page, query.limit, total) };
    } },
    { ...common, method: 'patch' as const, path: base + '/societies/:id', id: true, body: societyLocationInput, output: record, async run(req: Request) {
      const actor = await platformActor(req);
      const id = objectId.parse(req.params.id);
      const society = await Society.findById(id).select('status').lean();
      if (!society) throw new HttpError(404, 'NOT_FOUND', 'Society unavailable');
      if (society.status === 'ARCHIVED') throw new HttpError(409, 'SOCIETY_READ_ONLY', 'Archived societies are read-only');
      const resolved = await resolveSocietyLocation(societyLocationInput.parse(req.body));
      await Society.updateOne({ _id: id }, { $set: { ...resolved.set, updatedBy: actor.id }, ...(Object.keys(resolved.unset).length ? { $unset: resolved.unset } : {}) });
      await AuditLog.create({ actorId: actor.id, actorRole: 'SUPER_ADMIN', societyId: id, action: 'society.location_linked', resourceType: 'Society',
        resourceId: id, changedFields: Object.keys(resolved.set) });
      return { id, country: resolved.country, state: resolved.state, city: resolved.city, postalCode: resolved.postalCode };
    } },
  ];
}

const choice = { status: true, withSocieties: true } as const;
const choiceQueries = {
  countries: locationQueries.countries.omit(choice), states: locationQueries.states.omit(choice), cities: locationQueries.cities.omit(choice),
  postalCodes: locationQueries.postalCodes.omit({ status: true }), postalSearch: locationQueries.postalSearch.omit({ status: true }),
  masterCountries: masterQueries.countries, masterStates: masterQueries.states, masterCities: masterQueries.cities,
};

/** Active places to choose from in the society address forms, for platform and society administrators. Read only. */
export function locationChoiceRoutes(actorFor: (req: Request) => Promise<Actor>) {
  const active = { status: 'active' as const };
  const entry = <K extends keyof typeof choiceQueries>(path: string, key: K, read: (query: z.infer<typeof choiceQueries[K]>) => Promise<unknown>) => ({
    method: 'get' as const, path, output: listOutput, authenticated: true, permission: 'platform or society administrator',
    queryParameters: Object.entries(choiceQueries[key].shape).map(([name, schema]) => ({ name, in: 'query',
      required: !(schema as z.ZodType).safeParse(undefined).success, schema: z.toJSONSchema(schema as z.ZodType, { io: 'input', unrepresentable: 'any' }) })),
    async run(req: Request) {
      const actor = await actorFor(req);
      if (!actor.platform && !(await writableIds(actor.id)).length) throw forbidden();
      return read(choiceQueries[key].parse(req.query) as z.infer<typeof choiceQueries[K]>);
    },
  });
  return [
    entry('/master/countries', 'masterCountries', query => master.countries(query)),
    entry('/master/states', 'masterStates', query => master.states(query)),
    entry('/master/cities', 'masterCities', query => master.cities(query)),
    entry('/locations/countries', 'countries', query => locations.countries({ ...query, ...active })),
    entry('/locations/states', 'states', query => locations.states({ ...query, ...active })),
    entry('/locations/cities', 'cities', query => locations.cities({ ...query, ...active })),
    entry('/locations/postal-codes', 'postalCodes', query => locations.postalCodes({ ...query, ...active })),
    entry('/locations/postal-codes/search', 'postalSearch', query => locations.searchPostalCodes({ ...query, ...active })),
  ];
}

function importView(row: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  return { id: String(row._id), kind: row.kind, provider: row.provider, sourceName: row.sourceName, sourceVersion: row.sourceVersion ?? null,
    fileName: row.fileName ?? null, dryRun: row.dryRun, overwriteVerified: Boolean(row.overwriteVerified), status: row.status, counts: row.counts ?? {},
    failure: row.failure ?? null, startedBy: row.startedBy ? String(row.startedBy) : null, startedAt: row.startedAt, finishedAt: row.finishedAt ?? null };
}
