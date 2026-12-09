/*
 * Source formats the location importer understands. A provider turns one line of its source file into one record in
 * a common shape, or into a rejection. Providers never invent data: a value the source does not give stays unset.
 *
 * Supported sources (see backend/docs/LOCATIONS.md for download links and licences):
 * - geonames-countries   GeoNames countryInfo.txt (+ optional timeZones.txt)          → countries
 * - geonames-admin1      GeoNames admin1CodesASCII.txt                                → states
 * - geonames-cities      GeoNames cities500/1000/5000/15000.txt or a country dump    → cities
 * - geonames-postal      GeoNames postal code dump (allCountries.txt or IN.txt, …)    → postal codes
 * - india-post           India Post "All India Pincode Directory" CSV (data.gov.in)   → postal codes
 * - csv                  The MyEgate CSV template, for any kind (also the Admin Portal import and export format)
 */
import type { ImportKind } from './models.js';

export type CountryRecord = {
  iso2: string; iso3: string; name: string; numericCode?: string; officialName?: string; phoneCode?: string; currencyCode?: string;
  currencyName?: string; timezone?: string; postalCodeFormat?: string; postalCodeRegex?: string; hasPostalCodes?: boolean; externalId?: string;
};
export type StateRecord = { country: string; name: string; stateCode?: string; isoCode?: string; externalId?: string };
export type CityRecord = {
  country: string; stateCode?: string; stateName?: string; name: string; cityCode?: string; latitude?: number; longitude?: number;
  population?: number; externalId?: string;
};
export type PostalRecord = {
  country: string; stateCode?: string; stateName?: string;
  /** Names to try, in order, when looking for the city in the master data (city, then district, then sub-district …). */
  cityCandidates: string[];
  postalCode: string; areaName: string; locality?: string; latitude?: number; longitude?: number;
};
export type ParsedRecord = CountryRecord | StateRecord | CityRecord | PostalRecord;
/** `country`, when known, lets a run limited to some countries ignore other countries' rejected rows. */
export type Rejection = { reject: string; message: string; country?: string };
export type ParseResult = ParsedRecord | Rejection | null;

export type Provider = {
  name: string; kind: ImportKind; sourceName: string; sourceUrl?: string; license?: string;
  /** Called once with the first line when the format has a header row. */
  header?: (line: string) => void;
  parse: (line: string) => ParseResult;
};

/** Drops a UTF-8 byte order mark (U+FEFF) that spreadsheet tools put at the start of a CSV file. */
export const stripBom = (line: string) => line.charCodeAt(0) === 0xfeff ? line.slice(1) : line;
export const isRejection =(value: ParseResult): value is Rejection => Boolean(value && 'reject' in value);
const clean = (value: string | undefined) => {
  const text = value?.trim();
  return text && !/^(na|n\/a|null|-)$/i.test(text) ? text : undefined;
};
const number = (value: string | undefined) => {
  const text = clean(value);
  if (text === undefined) return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const coordinates = (lat: string | undefined, lon: string | undefined) => {
  const latitude = number(lat), longitude = number(lon);
  // (0, 0) is how several sources write "unknown".
  if (latitude === undefined || longitude === undefined || (latitude === 0 && longitude === 0)) return {};
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return {};
  return { latitude, longitude };
};
const reject = (code: string, message: string, country?: string): Rejection => ({ reject: code, message, ...(country && { country }) });

/** Splits one CSV line (RFC 4180 quoting, no line breaks inside fields). */
export function splitCsv(line: string) {
  const fields: string[] = [];
  let field = '', quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') { fields.push(field); field = ''; }
    else field += char;
  }
  fields.push(field);
  return fields;
}

/** A CSV reader keyed by header names (case and punctuation insensitive). */
function csvReader(required: string[]) {
  let columns: Map<string, number> | undefined;
  const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return {
    header(line: string) {
      columns = new Map(splitCsv(stripBom(line)).map((name, index) => [key(name), index]));
      const missing = required.filter(name => !columns!.has(key(name)));
      if (missing.length) throw new Error('The CSV header is missing: ' + missing.join(', '));
    },
    row(line: string) {
      const values = splitCsv(line);
      return (name: string) => { const index = columns?.get(key(name)); return index === undefined ? undefined : clean(values[index]); };
    },
  };
}

// ---------- GeoNames (https://www.geonames.org, CC BY 4.0) ----------
const GEONAMES = { sourceName: 'GeoNames', license: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)' };

/** countryInfo.txt: ISO, ISO3, ISO-Numeric, fips, Country, Capital, Area, Population, Continent, tld, CurrencyCode,
 *  CurrencyName, Phone, Postal Code Format, Postal Code Regex, Languages, geonameid, neighbours, EquivalentFipsCode */
export function geonamesCountries(timezones?: Map<string, string>): Provider {
  return { ...GEONAMES, name: 'geonames-countries', kind: 'countries', sourceUrl: 'https://download.geonames.org/export/dump/countryInfo.txt',
    parse(line) {
      if (!line.trim() || line.startsWith('#')) return null;
      const f = line.split('\t');
      const [iso2, iso3, numericCode, , name] = f;
      if (!iso2 || !/^[A-Z]{2}$/.test(iso2) || !iso3 || !/^[A-Z]{3}$/.test(iso3) || !clean(name)) return reject('INVALID_COUNTRY', 'Country code or name missing');
      const phone = clean(f[12])?.replace(/^\+/, '').split(/\s+and\s+|,/)[0]?.trim();
      const format = clean(f[13]), regex = clean(f[14]);
      return {
        iso2, iso3, name: clean(name)!, numericCode: numericCode && /^\d{1,3}$/.test(numericCode) ? numericCode.padStart(3, '0') : undefined,
        phoneCode: phone && /^\d{1,4}(?:-\d{1,4})?$/.test(phone) ? '+' + phone : undefined,
        currencyCode: clean(f[10]) && /^[A-Z]{3}$/.test(f[10]!) ? f[10] : undefined, currencyName: clean(f[11]),
        timezone: timezones?.get(iso2), postalCodeFormat: format, postalCodeRegex: regex, hasPostalCodes: Boolean(format || regex) || undefined,
        externalId: clean(f[16]),
      };
    } };
}

/** timeZones.txt: CountryCode, TimeZoneId, … The first zone listed for a country is taken as its primary one. */
export function readTimezones(lines: Iterable<string>) {
  const zones = new Map<string, string>();
  for (const line of lines) {
    const [country, zone] = line.split('\t');
    if (country && /^[A-Z]{2}$/.test(country) && zone && !zones.has(country)) zones.set(country, zone.trim());
  }
  return zones;
}

/** admin1CodesASCII.txt: "IN.09", name, ascii name, geonameid. */
export function geonamesAdmin1(): Provider {
  return { ...GEONAMES, name: 'geonames-admin1', kind: 'states', sourceUrl: 'https://download.geonames.org/export/dump/admin1CodesASCII.txt',
    parse(line) {
      if (!line.trim()) return null;
      const [code, name, , id] = line.split('\t');
      const match = /^([A-Z]{2})\.([A-Z0-9]{1,20})$/.exec(code ?? '');
      if (!match || !clean(name)) return reject('INVALID_STATE', 'Division code or name missing');
      return { country: match[1]!, stateCode: match[2]!, name: clean(name)!, externalId: clean(id) };
    } };
}

/** GeoNames gazetteer rows (cities*.txt or a country dump). Only populated places (feature class P) are cities. */
export function geonamesCities(minPopulation = 0): Provider {
  return { ...GEONAMES, name: 'geonames-cities', kind: 'cities', sourceUrl: 'https://download.geonames.org/export/dump/',
    parse(line) {
      if (!line.trim()) return null;
      const f = line.split('\t');
      if (f[6] !== 'P') return null;
      if (/^PPL(?:H|Q|W|X)$/.test(f[7] ?? '')) return null; // historical, abandoned, destroyed places and city sections
      const population = number(f[14]) ?? 0;
      if (population < minPopulation) return null;
      const country = f[8], admin1 = clean(f[10]);
      if (!country || !/^[A-Z]{2}$/.test(country) || !clean(f[1])) return reject('INVALID_CITY', 'Country or name missing');
      if (!admin1 || admin1 === '00') return reject('STATE_MISSING', 'The source gives no state for ' + f[1], country);
      return { country, stateCode: admin1, name: clean(f[1])!, population: population || undefined, externalId: clean(f[0]), ...coordinates(f[4], f[5]) };
    } };
}

/** GeoNames postal codes: country, code, place, admin name1, code1, name2, code2, name3, code3, lat, lon, accuracy. */
export function geonamesPostal(): Provider {
  return { ...GEONAMES, name: 'geonames-postal', kind: 'postal-codes', sourceUrl: 'https://download.geonames.org/export/zip/',
    parse(line) {
      if (!line.trim()) return null;
      const f = line.split('\t');
      const country = f[0], code = clean(f[1]), place = clean(f[2]);
      if (!country || !/^[A-Z]{2}$/.test(country) || !code || !place) return reject('INVALID_POSTAL_CODE', 'Country, code or place missing');
      return {
        country, postalCode: code, areaName: place, stateName: clean(f[3]), stateCode: clean(f[4]),
        cityCandidates: [f[5], f[7], place].flatMap(value => clean(value) ? [clean(value)!] : []), locality: clean(f[7]),
        ...coordinates(f[9], f[10]),
      };
    } };
}

/** India Post, All India Pincode Directory (https://www.data.gov.in, Government Open Data Licence – India). */
export function indiaPost(): Provider {
  const csv = csvReader(['officename', 'pincode', 'district', 'statename']);
  return { name: 'india-post', kind: 'postal-codes', sourceName: 'India Post – All India Pincode Directory',
    sourceUrl: 'https://www.data.gov.in/catalog/all-india-pincode-directory', license: 'Government Open Data License – India',
    header: csv.header,
    parse(line) {
      if (!line.trim()) return null;
      const get = csv.row(line);
      const code = get('pincode'), office = get('officename'), state = get('statename');
      if (!code || !office || !state) return reject('INVALID_POSTAL_CODE', 'PIN code, office or state missing');
      if (!/^[1-9]\d{5}$/.test(code)) return reject('INVALID_POSTAL_CODE', 'An Indian PIN code has six digits');
      const district = get('district');
      return { country: 'IN', postalCode: code, areaName: office.replace(/\s+[BSH]\.?O\.?$/i, '').trim() || office, stateName: state,
        cityCandidates: district ? [district] : [], locality: district, ...coordinates(get('latitude'), get('longitude')) };
    } };
}

/** The MyEgate CSV template. "country" is an ISO alpha-2 code, "state" a state code or name. */
export const csvColumns: Record<ImportKind, string[]> = {
  countries: ['iso2', 'iso3', 'name', 'officialName', 'numericCode', 'phoneCode', 'currencyCode', 'currencyName', 'timezone', 'postalCodeFormat', 'postalCodeRegex', 'hasPostalCodes'],
  states: ['country', 'name', 'stateCode', 'isoCode'],
  cities: ['country', 'state', 'name', 'cityCode', 'latitude', 'longitude'],
  'postal-codes': ['country', 'state', 'city', 'postalCode', 'areaName', 'locality', 'latitude', 'longitude'],
};
const requiredColumns: Record<ImportKind, string[]> = {
  countries: ['iso2', 'iso3', 'name'], states: ['country', 'name'], cities: ['country', 'state', 'name'],
  'postal-codes': ['country', 'postalCode', 'areaName'],
};

export function myegateCsv(kind: ImportKind, sourceName = 'MyEgate CSV'): Provider {
  const csv = csvReader(requiredColumns[kind]);
  return { name: 'csv', kind, sourceName, header: csv.header,
    parse(line) {
      if (!line.trim()) return null;
      const get = csv.row(line);
      const country = get('country')?.toUpperCase();
      if (kind !== 'countries' && (!country || !/^[A-Z]{2}$/.test(country))) return reject('INVALID_COUNTRY', 'country must be an ISO alpha-2 code');
      const state = get('state');
      // A state is looked up by code first, then by name.
      const stateRef = state ? { stateCode: /^[A-Za-z0-9-]{1,20}$/.test(state) ? state.toUpperCase() : undefined, stateName: state } : {};
      switch (kind) {
        case 'countries': {
          const iso2 = get('iso2')?.toUpperCase(), iso3 = get('iso3')?.toUpperCase(), name = get('name');
          if (!iso2 || !iso3 || !name) return reject('INVALID_COUNTRY', 'iso2, iso3 and name are required');
          const flag = get('hasPostalCodes')?.toLowerCase();
          return { iso2, iso3, name, officialName: get('officialName'), numericCode: get('numericCode'), phoneCode: get('phoneCode'),
            currencyCode: get('currencyCode')?.toUpperCase(), currencyName: get('currencyName'), timezone: get('timezone'),
            postalCodeFormat: get('postalCodeFormat'), postalCodeRegex: get('postalCodeRegex'),
            hasPostalCodes: flag === 'true' ? true : flag === 'false' ? false : undefined };
        }
        case 'states': {
          const name = get('name');
          if (!name) return reject('INVALID_STATE', 'name is required');
          return { country: country!, name, stateCode: get('stateCode')?.toUpperCase(), isoCode: get('isoCode')?.toUpperCase() };
        }
        case 'cities': {
          const name = get('name');
          if (!name || !state) return reject('INVALID_CITY', 'state and name are required');
          return { country: country!, ...stateRef, name, cityCode: get('cityCode')?.toUpperCase(), ...coordinates(get('latitude'), get('longitude')) };
        }
        case 'postal-codes': {
          const code = get('postalCode'), area = get('areaName'), city = get('city');
          if (!code || !area) return reject('INVALID_POSTAL_CODE', 'postalCode and areaName are required');
          return { country: country!, ...(state ? stateRef : {}), postalCode: code, areaName: area, cityCandidates: city ? [city] : [],
            locality: get('locality'), ...coordinates(get('latitude'), get('longitude')) };
        }
      }
    } };
}

export const providerNames = ['geonames-countries', 'geonames-admin1', 'geonames-cities', 'geonames-postal', 'india-post', 'csv'] as const;
