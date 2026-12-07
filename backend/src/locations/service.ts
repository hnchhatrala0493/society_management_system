/*
 * Reads and validation over the location master, shared by the Resident API (backend/src/locations/routes.ts) and
 * the Admin Portal (web/backend/src/location-admin.ts). Must not import backend/src/platform.
 */
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { HttpError } from '../http.js';
import { City, Country, fold, normalizeCode, PostalCode, postalCodePattern, State } from './models.js';

type Row = Record<string, any> & { _id: Types.ObjectId }; // eslint-disable-line @typescript-eslint/no-explicit-any
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const searchText = z.string().trim().min(1).max(60).regex(/^[^\p{Cc}<>]+$/u);
export const statusFilter = z.enum(['active', 'inactive', 'all']).default('active');
const paging = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
const flag = z.enum(['true', 'false']).transform(value => value === 'true');
export const postalCodeText = z.string().trim().min(1).max(20).regex(postalCodePattern, 'Letters, digits, spaces or dashes');

export const locationQueries = {
  countries: z.strictObject({ q: searchText.optional(), status: statusFilter, withSocieties: flag.optional(), ...paging }),
  states: z.strictObject({ countryId: objectId, q: searchText.optional(), status: statusFilter, withSocieties: flag.optional(), ...paging }),
  cities: z.strictObject({ stateId: objectId, q: searchText.optional(), status: statusFilter, withSocieties: flag.optional(), ...paging }),
  postalCodes: z.strictObject({ cityId: objectId, q: searchText.optional(), status: statusFilter, ...paging }),
  postalSearch: z.strictObject({ code: postalCodeText, countryId: objectId.optional(), exact: flag.optional(), status: statusFilter, ...paging }),
  search: z.strictObject({ query: searchText.pipe(z.string().min(2)), countryId: objectId.optional(), limit: z.coerce.number().int().min(1).max(20).default(10) }),
};
const masterList = { search: searchText.optional(), q: searchText.optional(), ...paging };
/** GET /master/...: active places only. `search` and `q` mean the same. */
export const masterQueries = {
  countries: z.strictObject(masterList), states: z.strictObject({ countryId: objectId, ...masterList }),
  cities: z.strictObject({ stateId: objectId, countryId: objectId.optional(), ...masterList }),
};
export type Status = z.infer<typeof statusFilter>;

const active = (status: Status) => status === 'all' ? {} : { isActive: status === 'active' };
const prefix = (q: string | undefined) => q ? { normalizedName: { $regex: '^' + escape(fold(q)) } } : {};
const source = (row: Row) => row.source?.name ? { name: String(row.source.name), version: row.source.version ? String(row.source.version) : null } : null;
const id = (value: unknown) => value ? String(value) : null;

export const views = {
  country: (row: Row) => ({
    id: String(row._id), name: row.name, officialName: row.officialName ?? null, iso2: row.iso2, iso3: row.iso3, numericCode: row.numericCode ?? null,
    phoneCode: row.phoneCode ?? null, currencyCode: row.currencyCode ?? null, currencyName: row.currencyName ?? null, timezone: row.timezone ?? null,
    postalCodeFormat: row.postalCodeFormat ?? null, postalCodeRegex: row.postalCodeRegex ?? null, hasPostalCodes: row.hasPostalCodes ?? null,
    isActive: row.isActive, verified: Boolean(row.verified), source: source(row), updatedAt: row.updatedAt ?? null,
  }),
  state: (row: Row) => ({
    id: String(row._id), countryId: String(row.countryId), name: row.name, stateCode: row.stateCode ?? null, isoCode: row.isoCode ?? null,
    isActive: row.isActive, verified: Boolean(row.verified), source: source(row), updatedAt: row.updatedAt ?? null,
  }),
  city: (row: Row) => ({
    id: String(row._id), countryId: String(row.countryId), stateId: String(row.stateId), name: row.name, cityCode: row.cityCode ?? null,
    latitude: row.latitude ?? null, longitude: row.longitude ?? null, isActive: row.isActive, verified: Boolean(row.verified), source: source(row),
    updatedAt: row.updatedAt ?? null,
  }),
  postalCode: (row: Row) => ({
    id: String(row._id), countryId: String(row.countryId), stateId: id(row.stateId), cityId: id(row.cityId), postalCode: row.postalCode,
    areaName: row.areaName, locality: row.locality ?? null, latitude: row.latitude ?? null, longitude: row.longitude ?? null,
    isActive: row.isActive, verified: Boolean(row.verified), source: source(row), updatedAt: row.updatedAt ?? null,
  }),
};

export const pagination = (page: number, limit: number, total: number) => ({ page, limit, total, hasMore: page * limit < total });
async function paged<T>(model: { find: Function; countDocuments: Function }, filter: object, sort: object, page: number, limit: number, view: (row: Row) => T) { // eslint-disable-line @typescript-eslint/no-unsafe-function-type
  const [rows, total] = await Promise.all([
    model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean() as Promise<Row[]>,
    model.countDocuments(filter) as Promise<number>,
  ]);
  return { items: rows.map(view), pagination: pagination(page, limit, total) };
}

/** Restricts a list to places that have societies, adding each one's count. */
export type SocietyCounts = Map<string, number>;
const restricted = (counts?: SocietyCounts) => counts ? { _id: { $in: [...counts.keys()].map(value => new Types.ObjectId(value)) } } : {};
const withCounts = <T extends { id: string }>(result: { items: T[]; pagination: object }, counts?: SocietyCounts) =>
  counts ? { ...result, items: result.items.map(item => ({ ...item, societyCount: counts.get(item.id) ?? 0 })) } : result;

const missing = (what: string) => new HttpError(404, 'NOT_FOUND', what + ' unavailable');
/** A parent must exist; an inactive one is visible only to callers allowed to see inactive records. */
async function parent(model: typeof Country | typeof State | typeof City, value: string, what: string, status: Status) {
  const row = await (model as typeof Country).findById(value).select('isActive').lean();
  if (!row || (status === 'active' && !row.isActive)) throw missing(what);
  return row;
}

export const locations = {
  async countries(query: z.infer<typeof locationQueries.countries>, counts?: SocietyCounts) {
    const q = query.q ? { $or: [prefix(query.q), ...(/^[A-Za-z]{2,3}$/.test(query.q) ? [{ iso2: query.q.toUpperCase() }, { iso3: query.q.toUpperCase() }] : [])] } : {};
    return withCounts(await paged(Country, { ...active(query.status), ...q, ...restricted(counts) }, { normalizedName: 1 }, query.page, query.limit, views.country), counts);
  },
  async states(query: z.infer<typeof locationQueries.states>, counts?: SocietyCounts) {
    await parent(Country, query.countryId, 'Country', query.status);
    return withCounts(await paged(State, { countryId: query.countryId, ...active(query.status), ...prefix(query.q), ...restricted(counts) },
      { normalizedName: 1 }, query.page, query.limit, views.state), counts);
  },
  async cities(query: z.infer<typeof locationQueries.cities>, counts?: SocietyCounts) {
    await parent(State, query.stateId, 'State', query.status);
    return withCounts(await paged(City, { stateId: query.stateId, ...active(query.status), ...prefix(query.q), ...restricted(counts) },
      { normalizedName: 1 }, query.page, query.limit, views.city), counts);
  },
  async postalCodes(query: z.infer<typeof locationQueries.postalCodes>) {
    await parent(City, query.cityId, 'City', query.status);
    const q = query.q ? { $or: [{ normalizedCode: { $regex: '^' + escape(normalizeCode(query.q)) } }, { normalizedArea: { $regex: '^' + escape(fold(query.q)) } }] } : {};
    return paged(PostalCode, { cityId: query.cityId, ...active(query.status), ...q }, { normalizedCode: 1, normalizedArea: 1 }, query.page, query.limit, views.postalCode);
  },
  /** Exact or prefix match on the code, always as text: "01001" never matches "1001". */
  async searchPostalCodes(query: z.infer<typeof locationQueries.postalSearch>) {
    if (query.countryId) await parent(Country, query.countryId, 'Country', query.status);
    const code = normalizeCode(query.code);
    const filter = { ...(query.countryId ? { countryId: query.countryId } : {}), ...active(query.status),
      normalizedCode: query.exact === false ? { $regex: '^' + escape(code) } : code };
    const result = await paged(PostalCode, filter, { normalizedCode: 1, normalizedArea: 1 }, query.page, query.limit, views.postalCode);
    return { ...result, items: await describePostalCodes(result.items) };
  },
  async postalCode(value: string, status: Status) {
    const row = await PostalCode.findById(objectId.parse(value)).lean<Row>();
    if (!row || (status === 'active' && !row.isActive)) throw missing('Postal code');
    return (await describePostalCodes([views.postalCode(row)]))[0]!;
  },
  /** One search box across the master: countries, states, cities (by name) and postal codes (by code). */
  async search(query: z.infer<typeof locationQueries.search>) {
    const name = prefix(query.query), scope = query.countryId ? { countryId: new Types.ObjectId(query.countryId) } : {};
    const looksLikeCode = /\d/.test(query.query) && postalCodePattern.test(query.query.trim());
    const [countries, states, cities, postal] = await Promise.all([
      query.countryId ? [] : Country.find({ isActive: true, ...name }).sort({ normalizedName: 1 }).limit(query.limit).lean<Row[]>(),
      State.find({ isActive: true, ...scope, ...name }).sort({ normalizedName: 1 }).limit(query.limit).lean<Row[]>(),
      City.find({ isActive: true, ...scope, ...name }).sort({ population: -1, normalizedName: 1 }).limit(query.limit).lean<Row[]>(),
      looksLikeCode ? PostalCode.find({ isActive: true, ...scope, normalizedCode: { $regex: '^' + escape(normalizeCode(query.query)) } })
        .sort({ normalizedCode: 1 }).limit(query.limit).lean<Row[]>() : [],
    ]);
    const names = await namesFor([...states, ...cities].map(row => row.countryId), cities.map(row => row.stateId));
    return {
      countries: countries.map(views.country),
      states: states.map(row => ({ ...views.state(row), countryName: names.countries.get(String(row.countryId)) ?? null })),
      cities: cities.map(row => ({ ...views.city(row), stateName: names.states.get(String(row.stateId)) ?? null,
        countryName: names.countries.get(String(row.countryId)) ?? null })),
      postalCodes: await describePostalCodes(postal.map(views.postalCode)),
    };
  },
};

const listing = ({ search, q, page, limit }: z.infer<typeof masterQueries.countries>) => ({ q: search ?? q, page, limit, status: 'active' as const });
/** The lists behind /master/countries, /states and /cities of both APIs. */
export const master = {
  countries: (query: z.infer<typeof masterQueries.countries>) => locations.countries(listing(query)),
  states: (query: z.infer<typeof masterQueries.states>) => locations.states({ ...listing(query), countryId: query.countryId }),
  async cities(query: z.infer<typeof masterQueries.cities>) {
    const state = await State.findById(query.stateId).select('countryId isActive').lean();
    if (!state?.isActive || !await Country.exists({ _id: state.countryId, isActive: true })) throw missing('State');
    if (query.countryId && query.countryId !== String(state.countryId)) {
      throw new HttpError(400, 'LOCATION_MISMATCH', 'The state does not belong to the selected country');
    }
    return locations.cities({ ...listing(query), stateId: query.stateId });
  },
};

async function namesFor(countryIds: unknown[], stateIds: unknown[], cityIds: unknown[] = []) {
  const unique = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String))];
  const [countries, states, cities] = await Promise.all([
    Country.find({ _id: { $in: unique(countryIds) } }).select('name iso2').lean(),
    State.find({ _id: { $in: unique(stateIds) } }).select('name').lean(),
    City.find({ _id: { $in: unique(cityIds) } }).select('name').lean(),
  ]);
  return {
    countries: new Map(countries.map(row => [String(row._id), row.name])), iso2: new Map(countries.map(row => [String(row._id), row.iso2])),
    states: new Map(states.map(row => [String(row._id), row.name])), cities: new Map(cities.map(row => [String(row._id), row.name])),
  };
}

/** Adds the names of the country, state and city to postal code views. */
export async function describePostalCodes<T extends { countryId: string; stateId: string | null; cityId: string | null }>(items: T[]) {
  const names = await namesFor(items.map(item => item.countryId), items.map(item => item.stateId), items.map(item => item.cityId));
  return items.map(item => ({
    ...item,
    country: { id: item.countryId, name: names.countries.get(item.countryId) ?? null, iso2: names.iso2.get(item.countryId) ?? null },
    state: item.stateId ? { id: item.stateId, name: names.states.get(item.stateId) ?? null } : null,
    city: item.cityId ? { id: item.cityId, name: names.cities.get(item.cityId) ?? null } : null,
  }));
}

// ---------- Society location ----------
export const societyLocationInput = z.strictObject({
  countryId: objectId, stateId: objectId, cityId: objectId,
  postalCodeId: objectId.optional(), postalCode: postalCodeText.optional(),
  locality: z.string().trim().max(120).regex(/^[^\p{Cc}<>]*$/u).optional(),
  address: z.string().trim().max(300).regex(/^[^\p{Cc}<>]*$/u).optional(),
});
export type SocietyLocationInput = z.infer<typeof societyLocationInput>;
const invalid = (code: string, message: string) => new HttpError(400, code, message);

/**
 * Checks that the chosen state is in the country, the city in the state, and the postal code (by id, or by text when
 * the master knows the country's codes) serves that city. Returns the fields to store on the society: the references
 * and the matching text copies that existing screens read.
 */
export async function resolveSocietyLocation(input: SocietyLocationInput) {
  const [country, state, city] = await Promise.all([
    Country.findById(input.countryId).lean<Row>(), State.findById(input.stateId).lean<Row>(), City.findById(input.cityId).lean<Row>(),
  ]);
  if (!country || !state || !city) throw invalid('LOCATION_NOT_FOUND', 'The selected ' + (!country ? 'country' : !state ? 'state' : 'city') + ' does not exist');
  if (!country.isActive || !state.isActive || !city.isActive) throw invalid('LOCATION_INACTIVE', 'The selected location is inactive');
  if (String(state.countryId) !== String(country._id)) throw invalid('LOCATION_MISMATCH', 'The state does not belong to the selected country');
  if (String(city.stateId) !== String(state._id) || String(city.countryId) !== String(country._id)) {
    throw invalid('LOCATION_MISMATCH', 'The city does not belong to the selected state and country');
  }
  let postal: Row | null = null;
  if (input.postalCodeId) {
    postal = await PostalCode.findById(input.postalCodeId).lean<Row>();
    if (!postal) throw invalid('LOCATION_NOT_FOUND', 'The selected postal code does not exist');
    if (!postal.isActive) throw invalid('LOCATION_INACTIVE', 'The selected postal code is inactive');
    if (input.postalCode && normalizeCode(input.postalCode) !== postal.normalizedCode) throw invalid('POSTAL_CODE_MISMATCH', 'postalCode differs from the selected postal code');
  } else if (input.postalCode) {
    if (country.hasPostalCodes === false) throw invalid('POSTAL_CODE_NOT_USED', country.name + ' does not use postal codes');
    if (country.postalCodeRegex) {
      let pattern: RegExp | undefined;
      try { pattern = new RegExp(country.postalCodeRegex); } catch { pattern = undefined; }
      if (pattern && !pattern.test(input.postalCode)) throw invalid('INVALID_POSTAL_CODE', 'Not a valid postal code for ' + country.name + (country.postalCodeFormat ? ' (' + country.postalCodeFormat + ')' : ''));
    }
    const code = normalizeCode(input.postalCode);
    const candidates = await PostalCode.find({ countryId: country._id, normalizedCode: code, isActive: true }).lean<Row[]>();
    postal = candidates.find(row => String(row.cityId) === String(city._id)) ?? null;
    if (!postal && candidates.length) {
      // The master knows this code. Accept it only where it serves the selected state, and only when it is not linked to another city.
      const inState = candidates.filter(row => String(row.stateId) === String(state._id));
      if (!inState.length) throw invalid('POSTAL_CODE_MISMATCH', 'This postal code is not in ' + state.name);
      if (inState.every(row => row.cityId)) throw invalid('POSTAL_CODE_MISMATCH', 'This postal code serves another city');
    }
  }
  if (postal) {
    if (String(postal.countryId) !== String(country._id)) throw invalid('POSTAL_CODE_MISMATCH', 'The postal code is in another country');
    if (postal.stateId && String(postal.stateId) !== String(state._id)) throw invalid('POSTAL_CODE_MISMATCH', 'The postal code is in another state');
    if (postal.cityId && String(postal.cityId) !== String(city._id)) throw invalid('POSTAL_CODE_MISMATCH', 'The postal code serves another city');
  }
  const code = postal?.postalCode ?? input.postalCode;
  return {
    country: views.country(country), state: views.state(state), city: views.city(city), postalCode: postal ? views.postalCode(postal) : null,
    set: {
      countryId: country._id, stateId: state._id, cityId: city._id, ...(postal ? { postalCodeId: postal._id } : {}),
      country: country.iso2, state: state.name, city: city.name, ...(code ? { postalCode: code } : {}),
      ...(input.locality ? { locality: input.locality } : {}), ...(input.address ? { address: input.address } : {}),
      'addressDetails.country': country.iso2, 'addressDetails.state': state.name, 'addressDetails.city': city.name,
      ...(code ? { 'addressDetails.postalCode': code } : {}), ...(input.address ? { 'addressDetails.addressLine1': input.address } : {}),
    },
    unset: postal ? {} : { postalCodeId: '' as const },
  };
}
