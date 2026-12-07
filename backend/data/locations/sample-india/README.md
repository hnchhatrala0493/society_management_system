# India development sample (location master)

Real extracts of the GeoNames data dumps, downloaded on 2026-12-06. They are not complete:

| File | Source | Contents |
|---|---|---|
| `countryInfo.txt` | https://download.geonames.org/export/dump/countryInfo.txt | All 252 countries (unchanged copy) |
| `timeZones.txt` | https://download.geonames.org/export/dump/timeZones.txt | Time zones (unchanged copy) |
| `admin1-IN.txt` | https://download.geonames.org/export/dump/admin1CodesASCII.txt | The 36 Indian states and union territories (`IN.*` rows) |
| `cities-IN.txt` | https://download.geonames.org/export/dump/cities15000.zip | Indian places with 15,000+ people in Gujarat, and 100,000+ elsewhere. The alternate-names column is emptied to save space |
| `postal-IN.txt` | https://download.geonames.org/export/zip/IN.zip | Postal (PIN) codes of Gujarat (admin code 09) and Delhi (07) |

Licence: GeoNames, Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/).
Credit GeoNames (https://www.geonames.org) wherever this data is shown.

Load it with `npm run locations:seed-sample` (from `backend/`, with `MONGODB_URI` set). For full or other countries,
see `backend/docs/LOCATIONS.md`.
