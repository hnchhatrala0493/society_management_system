# Location Master: countries, states, cities and postal codes

MyEgate keeps one master list of places in four collections. It is used to:

- set society addresses (Admin Portal, Location Master → Societies);
- let new residents find their society by country → state → city (Resident App registration);
- search societies by postal code.

Data comes from documented open sources through a repeatable importer, or from administrators.

> **Data status.** The repository ships only a development sample for India. `npm run seed:locations` (section 3)
> loads the worldwide data into one database and checks it. A database has global coverage only after that command
> has finished there with `"passed": true`.

## 1. Repository impact

| Area | Change | Existing behaviour |
|---|---|---|
| `backend/src/locations/` (new) | Models, importer, source providers, CLI, society-link migration, shared read and validation service, Resident API routes | — |
| `backend/src/resident/models.ts` | `Society` gains optional `countryId`, `stateId`, `cityId`, `postalCodeId` and `locality`, plus a partial index `{ cityId, status }` | Unchanged. The text fields `country`, `state`, `city`, `postalCode` and `address` stay, and every existing reader uses them |
| `backend/src/app.ts` | Mounts `locationRoutes` | No existing route changed |
| `web/backend/src/location-admin.ts` (new) | Super Admin management API | — |
| `web/backend/src/app.ts` | Registers the routes. Adds the **Location Master** item to the platform navigation. Allows a 3 MB JSON body on `POST /super-admin/locations/imports` (Super Admin only). The route runner no longer re-sends a response a route has already streamed, which the CSV export needs. | All other routes behave as before |
| `web/src/components/LocationMaster.tsx` (new) | Screen under `/super-admin/locations` | — |
| `app/src/services/onboarding.ts`, `app/src/onboarding/join.tsx` | Registration uses the master when the server has it, and confirms the society's postal code | Falls back to the old `/resident-onboarding/*` lists when the master is empty or the server is older |
| Guard API | None. It reads `Society` with its own schema; the new fields are ignored | Unchanged |

No existing model was duplicated: there was no country, state, city or postal model anywhere in the repository.

## 2. Collections, models and indexes

Models live in `backend/src/locations/models.ts` and are exported as `locationModels`.

| Model | Collection | Key fields |
|---|---|---|
| `Country` | `countries` | `name`, `officialName`, `iso2`, `iso3`, `numericCode` (text, `"004"`), `phoneCode`, `currencyCode`, `currencyName`, `timezone`, `postalCodeFormat`, `postalCodeRegex`, `hasPostalCodes` (`true` / `false` / unset = unknown), `isActive` |
| `State` | `states` | `countryId`, `name`, `stateCode` (the source's division code, for example GeoNames `09` = Gujarat), `isoCode` (ISO 3166-2, optional), `isActive` |
| `City` | `cities` | `countryId`, `stateId`, `name`, `cityCode`, `latitude`, `longitude`, `population`, `isActive` |
| `PostalCode` | `postal_codes` | `countryId`, `stateId` (optional), `cityId` (optional), `postalCode` (text, exactly as published), `areaName`, `locality`, `latitude`, `longitude`, `isActive` |
| `LocationImport` | `location_imports` | Import history: provider, source name, version, URL, licence, file name, SHA-256, dry run, counts, first 500 rejected rows, who started it, when |

Every master record also has:

- `normalizedName`, or `normalizedCode` and `normalizedArea`: matching keys that ignore case, accents and punctuation; codes ignore spaces and dashes;
- `verified`: true when an administrator created or edited the record;
- `source`: `{ name, version, importId }`;
- `createdAt` and `updatedAt`.

| Collection | Indexes |
|---|---|
| `countries` | `{ iso2 }` unique; `{ iso3 }` unique; `{ name }`; `{ isActive, normalizedName }` |
| `states` | `{ countryId, normalizedName }` unique; `{ countryId, stateCode }` unique where `stateCode` is set |
| `cities` | `{ countryId, stateId, normalizedName }` unique; `{ stateId, isActive, normalizedName }`; `{ normalizedName }` |
| `postal_codes` | `{ countryId, normalizedCode }`; `{ cityId, postalCode }`; `{ countryId, stateId, cityId, postalCode, areaName }`; **unique** `{ countryId, stateId, normalizedCode, normalizedArea }` |
| `location_imports` | `{ startedAt: -1 }`; `{ kind, startedAt: -1 }` |
| `societies` | Adds `{ cityId, status }`, partial, only where `cityId` is set |

Postal code rules:

- **Codes are text.** `01001` stays `01001`, and a search for `1001` does not find it.
- **One code can serve many areas, and one area many codes.** Uniqueness is code + area within a state.
- **`cityId` is deliberately not part of the unique key.** A code first imported without a city is later linked to that city, instead of being stored twice.
- **No postal codes is valid.** A country can have `hasPostalCodes: false`, and then a society there cannot be given one.
- **No city is valid.** A code is stored without one when no city of the master matches. It is never linked to a guessed city.

### Migration

- **Schema:** nothing to migrate. All new fields are optional. Mongoose builds the indexes at startup (`autoIndex`), and the importer CLI also creates them. In production, run `createIndexes` as part of deployment.
- **Existing societies:** `npm run locations:link-societies` (backend) lists which societies match the master; it writes nothing. `npm run locations:link-societies -- --apply` stores the references. A society is linked only when:
  - its country code, state name and city name each match exactly one active record;
  - its postal code, if any, passes the same checks as the Admin Portal.

  Its text fields are never changed. Societies the script can't link are listed with the reason; fix them in the Admin Portal.
- **Unlinked societies still work.** Resident search matches them by their text city, state and country, so the app works before any migration.

## 3. Importing data

### Worldwide countries, states and cities: `npm run seed:locations`

```bash
cd backend
npm run seed:locations                    # writes to MONGODB_URI; .env is used when the variable is not set
npm run seed:locations -- --verify-only   # only check what is stored
```

It downloads the sources once into `backend/.cache/locations` (not in git), then imports countries, states and cities in that order and checks the result. It prints the target host and database, never the connection string. It deletes nothing. If it is interrupted, run it again and it continues.

| Option or variable | Meaning |
|---|---|
| `--source-dir <dir>`, `LOCATIONS_SOURCE_DIR` | Read `iso_3166-1.json`, `countryInfo.txt`, `timeZones.txt`, `admin1CodesASCII.txt` and `cities500.txt` (or `.zip`) from a folder; never download |
| `--cities 500\|1000\|5000\|15000`, `LOCATIONS_CITIES` | Which GeoNames city file to use. Default 500: places with more than 500 people, or seats of local government |
| `--refresh` | Download again |
| `--country IN,US` | States and cities of these countries only |
| `--dry-run`, `--overwrite-verified`, `--report <file>` | As for `locations:import` below |
| `LOCATIONS_GEONAMES_URL`, `LOCATIONS_ISO_URL` | Other download addresses (https only) |

It exits 1 when a step fails, a write is refused or a check does not pass. Rows the source gives no usable state for are counted as failed, but do not fail the run.

How source gaps are handled:

- **Not in ISO 3166-1.** The withdrawn codes `AN` and `CS` are skipped. Kosovo (`XK`, user-assigned) is kept.
- **Countries without states** (Singapore, Gibraltar, ...): one state with the country's name and code `00`, so Country → State → City still works.
- **Cities the source gives no valid state**: rejected and reported, not guessed.
- **The same city name twice in a state**: the most populous is kept.

Result on 2026-12-07 (local MongoDB, empty database, about 90 s; rerun about 20 s with no changes; about 100 MB of data and indexes):

| | Inserted | Skipped (repeated name) | Failed (no valid state) | Stored |
|---|---|---|---|---|
| Countries | 250 | 0 | 0 | 250 (249 ISO + Kosovo) |
| States | 3,884 | 0 | 0 | 3,884 |
| Cities | 220,368 | 6,108 | 221 | 220,368 |

Each state and city keeps its GeoNames id in `source.externalId` (unique per source when present), so a renamed place is still recognised on a later import.

**Atlas free tier (M0, 512 MB).** The worldwide city set needs about 145 MB of data and indexes, which does not fit next to the rest of the data on M0: on 2026-12-09 the import stopped at the quota with writes blocked. The staging database (`myegate_staging`) therefore holds all 250 countries and 3,884 states, but cities for India only (`--country=IN`: 7,130 cities, 136 repeated names skipped, 0 failed; cluster at about 475 MB afterwards). To load other countries' cities, add them with `--country` while space allows, or move to a larger cluster and run without `--country`. A backup taken before the import is in `backend/.cache/db-backups/` (not in git).

### Single files

```bash
cd backend && npm run build
# Development sample (real GeoNames extracts for India, see data/locations/sample-india/README.md)
npm run locations:seed-sample                     # add -- --dry-run to only check
# Any source file
npm run locations:import -- --provider <name> --file <path> [options]
```

| Option | Meaning |
|---|---|
| `--provider` | One of `geonames-countries`, `geonames-admin1`, `geonames-cities`, `geonames-postal`, `india-post` or `csv` (needs `--kind countries\|states\|cities\|postal-codes`) |
| `--file` | Unzipped UTF-8 source file. It is read as a stream, one line at a time, so files of any size work |
| `--timezones` | GeoNames `timeZones.txt`, to fill each country's primary time zone |
| `--country IN,US` | Only these countries |
| `--min-population N` | Cities: skip smaller places |
| `--source-version` | The release or download date. Stored on every record and in the history |
| `--batch-size N` | Records per write (default 1000, at most 5000) |
| `--dry-run` | Validate and count without writing. The run is still recorded |
| `--overwrite-verified` | Also update records an administrator verified (off by default) |
| `--report rejected.jsonl` | Write every rejected row with its line number and reason |

The command prints a JSON summary. It exits with status 1 if the import failed or rows were rejected for reasons other than duplicates.

Import in order (each level resolves its parent from what is already stored):

1. countries: `countryInfo.txt`
2. states: `admin1CodesASCII.txt`
3. cities: `cities15000.txt`, or `cities500/1000/5000`, or a country dump
4. postal codes: GeoNames postal `IN.txt` / `allCountries.txt`, or India Post

Guarantees:

| Guarantee | What it means |
|---|---|
| Idempotent and incremental | A record is inserted when new and updated only when a field differs; otherwise it's counted as unchanged. Running the same file twice changes nothing. A newer file updates only what changed. Nothing is deleted. |
| No invented data | A row whose country or state is not in the master is rejected (`COUNTRY_NOT_FOUND`, `STATE_NOT_FOUND`). An empty source value never erases a stored one. |
| Manual work is kept | `verified` records are skipped (`skippedVerified`) unless `--overwrite-verified` is given. `isActive` of an existing record is never changed by an import. |
| Duplicates | A city name repeated within a state keeps the first row and reports the rest (`DUPLICATE`). A postal code + area repeated in one batch keeps the last row. |
| Validation | Every record is checked against the schema before writing (`INVALID_VALUE`, `INVALID_POSTAL_CODE`). Write conflicts are reported per row (`CONFLICT`). |
| Matching | Postal rows find their state by code first, then by name, and their city by an exact match on city, then district, then sub-district name. Codes left without a city are counted in `withoutCity`. |

Measured on this development machine (local MongoDB) with the India sample:

| Data | First import | Second import |
|---|---|---|
| 252 countries | 0.2 s | 0.2 s, all unchanged |
| 36 states | < 0.1 s | < 0.1 s, all unchanged |
| 711 cities | 0.3 s; 2 duplicate names reported (Māndvi, Kālol) | 0.2 s, all unchanged |
| 9,479 postal codes | 14 s; 1,483 without a city (the sample has only larger cities) | 1.4 s, all unchanged |

Smaller files (up to 2.4 MB) can also be imported in the Admin Portal: Location Master → any list → Import CSV. Check the file first, then import. The CSV columns are:

| Kind | Columns |
|---|---|
| countries | `iso2,iso3,name,officialName,numericCode,phoneCode,currencyCode,currencyName,timezone,postalCodeFormat,postalCodeRegex,hasPostalCodes` |
| states | `country,name,stateCode,isoCode` |
| cities | `country,state,name,cityCode,latitude,longitude` |
| postal codes | `country,state,city,postalCode,areaName,locality,latitude,longitude` |

`country` is the ISO alpha-2 code, and `state` a state code or name. Exports use the same columns plus status and source columns, so an export re-imports unchanged.

## 4. Data sources

| Source | What | Licence and notes |
|---|---|---|
| iso-codes (Debian), https://salsa.debian.org/iso-codes-team/iso-codes | ISO 3166-1 country list: codes and official names (`seed:locations`) | LGPL-2.1-or-later. Downloaded when seeding; not stored in this repository. |
| GeoNames, https://download.geonames.org/export/dump/ | `countryInfo.txt` (ISO codes, phone, currency, postal format and pattern), `admin1CodesASCII.txt` (first-level divisions), `cities500/1000/5000/15000.zip`, per-country dumps, `timeZones.txt` | CC BY 4.0; credit GeoNames. Has no official country names and no ISO 3166-2 codes, so those fields stay empty. |
| GeoNames postal codes, https://download.geonames.org/export/zip/ | About 120 countries | CC BY 4.0. Several countries are partial (for example only the first part of the code for CA, NL and GB in `allCountries`; only major codes for BR). Read the bundled `readme.txt` before relying on a country. |
| India Post, All India Pincode Directory, https://www.data.gov.in/catalog/all-india-pincode-directory | Every post office with its PIN code, district and state (`india-post` provider) | Government Open Data License – India. Use it as the authoritative Indian source; GeoNames is fine for development. |
| Other national postal or statistics offices | Through the `csv` provider, after converting to the template | Check each licence. For example, the UK ONS Postcode Directory is under the Open Government Licence. US Census ZCTAs only approximate ZIP codes, and full USPS ZIP data is licensed. |

Record the source and its version with `--source-version` (or the import dialog). Keep the downloaded files and the import report with your release notes.

## 5. Resident API (`/api/v1`, bearer token, tag *Locations*)

Short paths, also on the Admin API (Super Admins and Society Admins). Active places only; `search` (or `q`), `page`, `limit`:

| Method | Path | Parameters |
|---|---|---|
| GET | `/master/countries` | |
| GET | `/master/states` | `countryId` (required) |
| GET | `/master/cities` | `stateId` (required); `countryId` (optional; must match, else `400 LOCATION_MISMATCH`) |

Every list returns `{ items, pagination: { page, limit, total, hasMore } }`, where `limit` is at most 100 (default 50).

Filters on every list:

- `status`: `active` by default. `inactive` and `all` return `403 FORBIDDEN` unless the caller is a platform administrator.
- `q`: prefix search, ignoring case and accents.
- `withSocieties=true` (countries, states, cities): only places with societies that accept registration; each item gains `societyCount`.

| Method | Path | Parameters |
|---|---|---|
| GET | `/locations/countries` | `q` (name, or ISO2/ISO3), `status`, `withSocieties`, `page`, `limit` |
| GET | `/locations/states` | `countryId` (required), `q`, `status`, `withSocieties`, `page`, `limit` |
| GET | `/locations/cities` | `stateId` (required), `q`, `status`, `withSocieties`, `page`, `limit` |
| GET | `/locations/postal-codes` | `cityId` (required), `q` (code or area prefix), `status`, `page`, `limit` |
| GET | `/locations/postal-codes/search` | `code` (required), `countryId`, `exact` (default `true`; `false` = prefix), `status`, `page`, `limit`. Each item includes `country`, `state` and `city` |
| GET | `/locations/postal-codes/{postalCodeId}` | Active code with `country`, `state` and `city` |
| GET | `/locations/search` | `query` (2 to 60 characters), `countryId`, `limit` (at most 20). Returns `{ countries, states, cities, postalCodes }` |
| GET | `/locations/societies` | At least one of `countryId`, `stateId`, `cityId`, `postalCodeId`, `postalCode`, `q` (name), plus `page` and `limit` (at most 50). Societies that accept registration, public fields only |

Errors:

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A malformed id, an unknown parameter, or a missing parent |
| 404 | `NOT_FOUND` | An unknown or inactive parent or record |
| 400 | `LOCATION_MISMATCH` | Filters that contradict each other, for example a city that is not in the given state |

Sample: `GET /locations/postal-codes/search?code=380009` (one of the areas this code serves in the India sample; `limit=1`)

```json
{ "success": true, "message": "Request completed successfully", "data": {
  "items": [{ "id": "…", "countryId": "…", "stateId": "…", "cityId": "…", "postalCode": "380009", "areaName": "Ashram Road P.O",
    "locality": "City Ahmedabad", "latitude": 23.0333, "longitude": 72.6181, "isActive": true, "verified": false,
    "source": { "name": "GeoNames", "version": "geonames-2026-12-06" }, "updatedAt": "…",
    "country": { "id": "…", "name": "India", "iso2": "IN" }, "state": { "id": "…", "name": "Gujarat" }, "city": { "id": "…", "name": "Ahmedabad" } }],
  "pagination": { "page": 1, "limit": 1, "total": 4, "hasMore": true } }, "meta": {} }
```

Sample `/locations/societies` item:

```json
{ "id": "…", "name": "Palm Residency", "address": "12 Ring Road", "locality": "Navrangpura", "city": "Ahmedabad", "state": "Gujarat",
  "country": "India", "countryCode": "IN", "postalCode": "380009", "postalArea": "Navrangpura", "logo": null, "contact": null,
  "location": { "countryId": "…", "stateId": "…", "cityId": "…", "postalCodeId": "…" }, "linked": true }
```

## 6. Admin Portal API (`/api/v1/super-admin/locations`, Super Admin only)

Society administrators and residents get `403 ADMIN_ACCESS_REQUIRED`. Write requests need the portal `Origin` and `X-MyEgate-Portal: 1` headers, like every other portal write.

| Method | Path | Notes |
|---|---|---|
| GET | `/summary` | Counts, inactive counts, postal codes without a city, linked societies, last five imports |
| GET | `/{countries\|states\|cities\|postal-codes}` | `q`, `status` (default `all`), `countryId`, `stateId`, `cityId`, `withoutCity=true` (postal codes), `page`, `limit` (at most 100). Items include `countryName`, `stateName` and `cityName` |
| POST | same | Create. Bodies: `{ iso2, iso3, name, … }`, `{ countryId, name, stateCode?, isoCode? }`, `{ stateId, name, … }`, `{ countryId, stateId?, cityId?, postalCode, areaName, … }`. The record is marked `verified` |
| PATCH | `/{kind}/{id}` | Edit any field, or `{ isActive }` to deactivate or reactivate. A data edit marks the record `verified`; a status switch does not |
| GET | `/{kind}/export` | CSV with the list filters, streamed. Cells that a spreadsheet would read as formulas are neutralised |
| POST | `/imports` | `{ kind, csv, dryRun (default true), overwriteVerified, fileName?, sourceName?, sourceVersion? }`, CSV up to 2.5 MB. Returns counts and up to 100 rejected rows |
| GET | `/imports`, `/imports/{id}` | History (`kind`, `page`, `limit`) and one run with its first 500 rejected rows |
| GET | `/societies` | `q`, `linked=true\|false`, `page`, `limit` |
| PATCH | `/societies/{id}` | `{ countryId, stateId, cityId, postalCodeId?, postalCode?, locality?, address? }`. Validated, then stored as references plus matching text fields (`country`, `state`, `city`, `postalCode`, `addressDetails.*`) |

Society location checks (`resolveSocietyLocation`, shared with the migration):

| Code | When |
|---|---|
| `LOCATION_NOT_FOUND` | An id does not exist |
| `LOCATION_INACTIVE` | A chosen record is inactive |
| `LOCATION_MISMATCH` | The state is not in the country, or the city is not in the state and country |
| `POSTAL_CODE_MISMATCH` | The postal code is in another country, state or city, or a typed code differs from the chosen one |
| `INVALID_POSTAL_CODE` | A typed code does not fit the country's published pattern |
| `POSTAL_CODE_NOT_USED` | The country has no postal codes |

A typed code that the master does not know is accepted if it fits the country's format. One the master knows must serve the selected state, and the selected city when it is linked to one.

Audit actions:

- `location.<country|state|city|postal_code>_<created|updated|activated|deactivated|exported>`
- `location.import_checked` and `location.import_applied`
- `society.location_linked`

## 7. Admin Portal screens

Super Admin → **Location Master** (`/super-admin/locations`) has summary cards and six tabs:

| Tab | What it offers |
|---|---|
| Countries, States, Cities, Postal codes | Search; status filter; cascading country → state → city filters; *only codes without a city*; add, edit, activate and deactivate; CSV export; CSV import (check first, then import, with an optional *overwrite verified* switch); a template download |
| Societies | Linked or not linked; *Link location* with cascading selects, a postal code list for the chosen city or a typed code, and locality |
| Imports | History with counts. Details show the rejected rows with line numbers |

## 8. Resident App

Registration (`/join-society`) follows these steps:

1. Choose the country, then the state, then the city. Each is a searchable list from `/locations/*?withSocieties=true`, so only places with societies appear.
2. Choose the society from `/locations/societies?cityId=…`.
3. Choose the block, then the flat (unchanged).
4. **Review:** the society's postal code and area are shown, and the resident must tick *This is my society's postal code* before the request can be sent. *Not right? Choose a different society* goes back. A society with no postal code on record shows a note instead.

Other behaviour:

- **No location data in the app.** All of it comes from the API.
- **Cache:** full lists are cached on the device for one hour (AsyncStorage `@myegate/locations:v1:*`). Searches are not cached.
- **Long lists:** above 100 entries, typing searches on the server.
- **Fallback:** when the master has no countries, or the server predates `/locations`, the app uses the earlier `/resident-onboarding/*` lists. Drafts remember which source their ids came from.
- **Name search:** a society found by name gets its postal code looked up on the review step.

## 9. Test report (2026-12-06)

| Suite | Result |
|---|---|
| `backend`: `npm test` (MongoDB replica set, Redis) | Jest 54/54; integration specs 78/78, including `tests/locations.spec.cjs` (13) |
| `web/backend`: `node --test tests/location-admin.spec.cjs` | 5/5 |
| `web/backend`: other specs | integration 12/13 (dev-login, failing before this work); admin-actions 10, guard-management 8, credential-admin 5, resident-onboarding-admin 6, demo-requests 11, all passing |
| `web/backend`: Jest | 77/81. The same four failures as before this work: the Postman sync is still missing 14 `/admin/security/*` routes, and three dev-login or database-plan tests whose fixtures contain an Atlas URI. All location routes are in the collection. |
| `guard-app/backend`: `npm run test:e2e` | 4/4 |
| Admin web front end | `tsc` and `vite build` succeed; lint is clean. Vitest cannot start in this environment ("reading 'config'" for every suite, including files untouched here) |
| Resident App | `tsc` and `expo lint` are clean; the Android export bundles. Not yet tried on a device |

`tests/locations.spec.cjs` covers:

- country listing, search, paging and inactive filtering, with 403 for residents;
- state and city filtering, malformed (400) and unknown (404) ids;
- postal codes by city, by exact code and by prefix, detail and global search;
- leading zeros (`01001` ≠ `1001`);
- rejected rows, repeat imports, duplicate rows and dry runs that write nothing;
- verified records kept unless overwritten explicitly, and `isActive` never changed by an import;
- GeoNames state-by-code and city-by-district matching;
- society validation for every mismatch, inactive records, a country without postal codes, and an unknown but valid code;
- society search by each filter, with contradictory filters rejected and `withSocieties` counts;
- the link migration in report and apply modes;
- regressions on `GET /societies/:id`, `/resident-onboarding/states` and `/societies/search`.

`web/backend/tests/location-admin.spec.cjs` covers:

- Super Admin-only access on every route, including the large-body import route;
- CSV import: check, apply, repeat, history and error report;
- create, edit, conflict, deactivate and reactivate, verified marking and audit entries;
- filters, paging, and an export that keeps leading zeros and re-imports unchanged;
- society linking with mismatches rejected.

## 10. Existing APIs left unchanged

These are unchanged and covered by the regression tests above:

- `/auth/*`
- `/resident-onboarding/*` (countries, states, cities, societies, requests, profile completion)
- `/onboarding/societies/:id/blocks` and `/onboarding/blocks/:id/flats`
- `/societies/search`
- `/residents/join-request*`
- `POST /societies`, `GET` / `PATCH /societies/:id`
- every `/admin/*` and `/super-admin/*` route of the Admin Portal
- the Guard API

The `Society` response shapes did not change.

## Society registration

The Admin Portal's Add Society, draft and General Settings forms choose the location from the master. Typing a postal code fills in the state, city and locality.

| Method and path (Admin API, `/api/v1`) | Purpose |
|---|---|
| `GET /locations/countries`, `/states?countryId=`, `/cities?stateId=`, `/postal-codes?cityId=`, `/postal-codes/search?code=&countryId=` | Active places, for Super Admins and Society Admins (read only) |
| `POST /super-admin/societies`, `POST /admin/societies`, `PATCH /super-admin/societies/:id`, `PATCH /admin/societies/:id` and its `/settings` | `address` now also accepts `countryId`, `stateId`, `cityId`, `postalCodeId` |

- **Validation.** Any reference needs at least country, state and city (`LOCATION_INCOMPLETE`). They must belong together (`LOCATION_MISMATCH`, `POSTAL_CODE_MISMATCH`), exist (`LOCATION_NOT_FOUND`) and be active (`LOCATION_INACTIVE`). The stored names come from the master, whatever text the client sent.
- **Text-only addresses still work.** Editing a linked society with text for a different place removes the link.
- **Duplicates.** `409 DUPLICATE_SOCIETY` for the same registration number, or the same name in the same city (and postal code, where both have one). A Super Admin can confirm with `"allowDuplicate": true`. Activating a draft has no override.

```http
POST /api/v1/super-admin/societies
Origin: <allowed origin>
X-MyEgate-Portal: 1

{ "basic": { "name": "Sabarmati Heights", "type": "APARTMENT" },
  "address": { "countryId": "<id>", "stateId": "<id>", "cityId": "<id>", "postalCodeId": "<id>", "area": "Navrangpura", "line1": "12 Test Road" },
  "contact": { "officeMobile": "+917912345678", "officeEmail": "office@example.test" } }
```

```json
{ "success": true, "data": { "id": "<id>", "code": "MYE-...", "name": "Sabarmati Heights", "status": "ACTIVE", "version": 0 } }
```
