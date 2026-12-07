/*
 * Location master reads for signed-in users (Resident App registration and anyone choosing a place):
 *   GET /master/countries | states?countryId= | cities?stateId=    (active records only, same data)
 *   GET /locations/countries | states?countryId= | cities?stateId= | postal-codes?cityId=
 *   GET /locations/postal-codes/search?code=&countryId= | postal-codes/:id | search?query=
 *   GET /locations/societies?countryId=&stateId=&cityId=&postalCodeId=&postalCode=&q=
 * Residents see active records only; `status=inactive|all` is for platform administrators.
 * Nothing here changes the existing onboarding, society or search endpoints.
 */
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectId } from '../auth/schemas.js';
import { isPlatformAdmin } from '../access/authority.js';
import { define, type Limiter } from '../core/routes.js';
import { HttpError } from '../http.js';
import { SocietySettings } from '../platform/models.js';
import { Society } from '../resident/models.js';
import { City, Country, fold, normalizeCode, PostalCode, State } from './models.js';
import { locationQueries, locations, master, masterQueries, pagination, postalCodeText, type SocietyCounts, type Status } from './service.js';

const TAG = 'Locations';
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function allowStatus(userId: string, status: Status) {
  if (status !== 'active' && !await isPlatformAdmin(userId)) {
    throw new HttpError(403, 'FORBIDDEN', 'Only platform administrators can list inactive locations');
  }
}

type ListedSociety = {
  _id: Types.ObjectId; name: string; address?: string | null; locality?: string | null; postalCode?: string | null; logo?: string | null;
  country?: string | null; state?: string | null; city?: string | null;
  countryId?: Types.ObjectId | null; stateId?: Types.ObjectId | null; cityId?: Types.ObjectId | null; postalCodeId?: Types.ObjectId | null;
  addressDetails?: { addressLine1?: string | null; area?: string | null; city?: string | null; state?: string | null; country?: string | null; postalCode?: string | null } | null;
  contact?: { officeMobile?: string | null; officeEmail?: string | null } | null;
};
type Placed = ListedSociety & { place: { countryId?: string; stateId?: string; cityId?: string }; code?: string };

/**
 * Active societies that accept self-service registration, each placed in the master: by its stored references, or,
 * for a society not linked yet, by matching its country code, state name and city name.
 */
async function placedSocieties(nameFilter?: string): Promise<Placed[]> {
  const closed = (await SocietySettings.find({ residentRegistrationEnabled: false }).select('societyId').lean()).map(row => row.societyId);
  const rows = await Society.find({ status: 'ACTIVE', _id: { $nin: closed }, ...(nameFilter ? { name: new RegExp(escape(nameFilter), 'i') } : {}) })
    .select('name address locality postalCode logo country state city countryId stateId cityId postalCodeId addressDetails contact').lean<ListedSociety[]>();
  const text = (row: ListedSociety) => ({
    country: (row.country ?? row.addressDetails?.country ?? 'IN').toUpperCase(),
    state: row.state ?? row.addressDetails?.state ?? '', city: row.city ?? row.addressDetails?.city ?? '',
  });
  const countries = new Map((await Country.find().select('iso2').lean()).map(row => [row.iso2, String(row._id)]));
  const unlinked = rows.filter(row => !row.cityId);
  const states = new Map((await State.find({ normalizedName: { $in: unlinked.map(row => fold(text(row).state)).filter(Boolean) } })
    .select('countryId normalizedName').lean()).map(row => [String(row.countryId) + '|' + row.normalizedName, String(row._id)]));
  const cities = new Map((await City.find({ normalizedName: { $in: unlinked.map(row => fold(text(row).city)).filter(Boolean) } })
    .select('stateId normalizedName').lean()).map(row => [String(row.stateId) + '|' + row.normalizedName, String(row._id)]));
  return rows.map(row => {
    const code = row.postalCode ?? row.addressDetails?.postalCode ?? undefined;
    if (row.cityId) return { ...row, code, place: { countryId: String(row.countryId), stateId: String(row.stateId), cityId: String(row.cityId) } };
    const names = text(row);
    const countryId = countries.get(names.country);
    const stateId = countryId && names.state ? states.get(countryId + '|' + fold(names.state)) : undefined;
    const cityId = stateId && names.city ? cities.get(stateId + '|' + fold(names.city)) : undefined;
    return { ...row, code, place: { countryId, stateId, cityId } };
  });
}

function countBy(rows: Placed[], level: 'countryId' | 'stateId' | 'cityId'): SocietyCounts {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = row.place[level];
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

const societyQuery = z.strictObject({
  countryId: objectId.optional(), stateId: objectId.optional(), cityId: objectId.optional(), postalCodeId: objectId.optional(),
  postalCode: postalCodeText.optional(), q: z.string().trim().min(2).max(60).regex(/^[^\p{Cc}<>]+$/u).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20),
}).refine(value => value.countryId || value.stateId || value.cityId || value.postalCodeId || value.postalCode || value.q,
  'Give a location or a society name');

const mismatch = (message: string) => new HttpError(400, 'LOCATION_MISMATCH', message);

/** Validates that the filters agree with each other before any society is matched. */
async function checkFilters(query: z.infer<typeof societyQuery>) {
  const [city, state, postal] = await Promise.all([
    query.cityId ? City.findById(query.cityId).select('countryId stateId isActive').lean() : null,
    query.stateId ? State.findById(query.stateId).select('countryId isActive').lean() : null,
    query.postalCodeId ? PostalCode.findById(query.postalCodeId).select('countryId stateId cityId normalizedCode isActive').lean() : null,
  ]);
  if ((query.cityId && !city?.isActive) || (query.stateId && !state?.isActive) || (query.postalCodeId && !postal?.isActive)) {
    throw new HttpError(404, 'NOT_FOUND', 'Location unavailable');
  }
  if (query.countryId && !await Country.exists({ _id: query.countryId, isActive: true })) throw new HttpError(404, 'NOT_FOUND', 'Location unavailable');
  if (state && query.countryId && String(state.countryId) !== query.countryId) throw mismatch('The state does not belong to the selected country');
  if (city && ((query.stateId && String(city.stateId) !== query.stateId) || (query.countryId && String(city.countryId) !== query.countryId))) {
    throw mismatch('The city does not belong to the selected state and country');
  }
  if (postal && ((query.countryId && String(postal.countryId) !== query.countryId) || (query.stateId && postal.stateId && String(postal.stateId) !== query.stateId) ||
    (query.cityId && postal.cityId && String(postal.cityId) !== query.cityId))) {
    throw mismatch('The postal code does not belong to the selected location');
  }
  if (postal && query.postalCode && normalizeCode(query.postalCode) !== postal.normalizedCode) throw mismatch('postalCode differs from postalCodeId');
  return { postal };
}

export function locationRoutes(limit: Limiter) {
  return [
    define({ method: 'get', path: '/master/countries', tag: TAG, summary: 'Active countries (search by name or ISO code)',
      query: masterQueries.countries, run: ({ query }) => master.countries(query) }),
    define({ method: 'get', path: '/master/states', tag: TAG, summary: 'Active states of a country',
      query: masterQueries.states, run: ({ query }) => master.states(query) }),
    define({ method: 'get', path: '/master/cities', tag: TAG, summary: 'Active cities of a state',
      query: masterQueries.cities, run: ({ query }) => master.cities(query) }),
    define({ method: 'get', path: '/locations/countries', tag: TAG, summary: 'Countries (search by name or ISO code; withSocieties=true lists only countries with listed societies)',
      query: locationQueries.countries, run: async ({ identity, query }) => {
        await allowStatus(identity.claims.sub, query.status);
        return locations.countries(query, query.withSocieties ? countBy(await placedSocieties(), 'countryId') : undefined);
      } }),
    define({ method: 'get', path: '/locations/states', tag: TAG, summary: 'States or provinces of a country',
      query: locationQueries.states, run: async ({ identity, query }) => {
        await allowStatus(identity.claims.sub, query.status);
        return locations.states(query, query.withSocieties ? countBy(await placedSocieties(), 'stateId') : undefined);
      } }),
    define({ method: 'get', path: '/locations/cities', tag: TAG, summary: 'Cities of a state',
      query: locationQueries.cities, run: async ({ identity, query }) => {
        await allowStatus(identity.claims.sub, query.status);
        return locations.cities(query, query.withSocieties ? countBy(await placedSocieties(), 'cityId') : undefined);
      } }),
    define({ method: 'get', path: '/locations/postal-codes/search', tag: TAG, summary: 'Find postal codes by code (exact by default; exact=false for prefix). Codes are text: leading zeros count',
      query: locationQueries.postalSearch, run: async ({ identity, query }) => {
        await allowStatus(identity.claims.sub, query.status);
        await limit('location-postal-search', identity.claims.sub, 60, 60);
        return locations.searchPostalCodes(query);
      } }),
    define({ method: 'get', path: '/locations/postal-codes/:id', tag: TAG, summary: 'One postal code with its country, state and city',
      run: async ({ params }) => locations.postalCode(params.id!, 'active') }),
    define({ method: 'get', path: '/locations/postal-codes', tag: TAG, summary: 'Postal codes of a city',
      query: locationQueries.postalCodes, run: async ({ identity, query }) => {
        await allowStatus(identity.claims.sub, query.status);
        return locations.postalCodes(query);
      } }),
    define({ method: 'get', path: '/locations/search', tag: TAG, summary: 'Search countries, states, cities (by name) and postal codes (by code) at once',
      query: locationQueries.search, run: async ({ identity, query }) => {
        await limit('location-search', identity.claims.sub, 60, 60);
        return locations.search(query);
      } }),
    define({ method: 'get', path: '/locations/societies', tag: TAG,
      summary: 'Societies that accept registration, filtered by country, state, city, postal code and/or name. Public fields only',
      query: societyQuery, run: async ({ identity, query }) => {
        await limit('location-society-search', identity.claims.sub, 60, 60);
        const { postal } = await checkFilters(query);
        const wanted = query.postalCode ? normalizeCode(query.postalCode) : undefined;
        const rows = (await placedSocieties(query.q)).filter(row =>
          (!query.countryId || row.place.countryId === query.countryId) && (!query.stateId || row.place.stateId === query.stateId) &&
          (!query.cityId || row.place.cityId === query.cityId) &&
          (!wanted || (row.code !== undefined && normalizeCode(row.code) === wanted)) &&
          (!postal || String(row.postalCodeId) === String(postal._id) || (!row.postalCodeId && row.code !== undefined &&
            normalizeCode(row.code) === postal.normalizedCode && (!postal.cityId || row.place.cityId === String(postal.cityId)))))
          .sort((a, b) => a.name.localeCompare(b.name));
        const pageRows = rows.slice((query.page - 1) * query.limit, query.page * query.limit);
        const [countries, states, cities, postalAreas] = await Promise.all([
          Country.find({ _id: { $in: pageRows.map(row => row.place.countryId).filter(Boolean) } }).select('name iso2').lean(),
          State.find({ _id: { $in: pageRows.map(row => row.place.stateId).filter(Boolean) } }).select('name').lean(),
          City.find({ _id: { $in: pageRows.map(row => row.place.cityId).filter(Boolean) } }).select('name').lean(),
          PostalCode.find({ _id: { $in: pageRows.map(row => row.postalCodeId).filter(Boolean) } }).select('areaName').lean(),
        ]);
        const name = (list: { _id: unknown; name: string }[]) => new Map(list.map(row => [String(row._id), row.name]));
        const countryNames = name(countries), stateNames = name(states), cityNames = name(cities);
        const areas = new Map(postalAreas.map(row => [String(row._id), row.areaName]));
        return {
          items: pageRows.map(row => {
            const street = row.address ?? [row.addressDetails?.addressLine1, row.addressDetails?.area].filter(Boolean).join(', ');
            const phone = row.contact?.officeMobile ?? null, email = row.contact?.officeEmail ?? null;
            return {
              id: String(row._id), name: row.name, address: street || null, locality: row.locality ?? null,
              city: (row.place.cityId && cityNames.get(row.place.cityId)) ?? row.city ?? row.addressDetails?.city ?? null,
              state: (row.place.stateId && stateNames.get(row.place.stateId)) ?? row.state ?? row.addressDetails?.state ?? null,
              country: (row.place.countryId && countryNames.get(row.place.countryId)) ?? null,
              countryCode: (row.country ?? row.addressDetails?.country ?? 'IN').toUpperCase(),
              postalCode: row.code ?? null, postalArea: row.postalCodeId ? areas.get(String(row.postalCodeId)) ?? null : null,
              logo: row.logo ?? null, contact: phone || email ? { phone, email } : null,
              location: { countryId: row.place.countryId ?? null, stateId: row.place.stateId ?? null, cityId: row.place.cityId ?? null,
                postalCodeId: row.postalCodeId ? String(row.postalCodeId) : null },
              linked: Boolean(row.cityId),
            };
          }),
          pagination: pagination(query.page, query.limit, rows.length),
          notListedMessage: 'Not listed? Your society may not be on MyEgate yet, or may have closed new registrations. Ask your society office to add you or to register the society.',
        };
      } }),
  ];
}
