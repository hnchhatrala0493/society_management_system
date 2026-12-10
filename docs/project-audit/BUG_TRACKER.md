# Bug tracker

MyEgate Society Management System · updated 2026-12-10

This tracker continues the issue IDs of the 7 December audit (`MyEgate_Audit_Data.json`). New issues found on 2026-12-10 use `NEW-`. Each underlying problem appears once. Missing features (account deletion, offline sync, resident deliveries and so on) are counted in [MISSING_FEATURES.md](MISSING_FEATURES.md) and [MODULE_COMPLETION_REPORT.md](MODULE_COMPLETION_REPORT.md), not here.

Priority: P0 critical (security breach, data loss or a core flow that cannot run), P1 high, P2 medium, P3 low.

Status values:
- **Fixed** – changed today and verified by the test or check named.
- **Resolved** – no longer reproduces; fixed between 7 and 10 December, re-checked today.
- **Fixed, unverified** – changed today but could not be run here.
- **Open** – not fixed.
- **Blocked** – needs a credential, account, device or decision that only the owner can provide.

## Summary

| Priority | Total | Fixed today | Resolved earlier | Fixed, unverified | Open | Blocked |
|---|---:|---:|---:|---:|---:|---:|
| P0 | 5 | 2 | 1 | 0 | 0 | 2 |
| P1 | 5 | 2 | 1 | 1 | 0 | 1 |
| P2 | 9 | 2 | 1 | 0 | 4 | 2 |
| P3 | 8 | 2 | 1 | 0 | 5 | 0 |
| **Total** | **27** | **8** | **4** | **1** | **9** | **5** |

## P0 – critical

| ID | App / module | Issue | Root cause | Affected files | Fix | Status |
|---|---|---|---|---|---|---|
| SEC-01 | All / secrets | A live MongoDB Atlas credential is in Git history on GitHub. | `.env` values were committed in `ba8365a` and `ec64960`. They were removed from the files in `f9f8c8e`, but history still holds them. | Git history | **Owner action:** change the Atlas database password, restrict Atlas network access, review Atlas access logs, then make the repository private or rewrite history. | Blocked (owner) |
| SEC-02 | Admin API / login access | A Society Admin could take over the account of a person in another society, or of an administrator. They registered that person's number as a resident or guard, then issued an activation/reset code or changed the username or account status. | Code issuing only checked that the person had *some* record in the admin's society. | `web/backend/src/credential-admin.ts`, `web/backend/src/app.ts` | New `assertOwnAccount` check: codes, usernames and account status may only be changed for an account with no membership or guard record in another society and no administrator or platform role. Returns `409 MULTI_SOCIETY_ACCOUNT` or `409 ADMIN_ACCOUNT`. | **Fixed** – new spec `SEC-02: registering someone else's number…` in `web/backend/tests/credential-admin.spec.cjs` passes |
| DEP-01 | Guard API / deployment | The Guard API used a different database, so guards and residents did not share visitors. | Separate `MONGODB_URI` database name. | `guard-app/backend/.env` | All three local `.env` files now name `myegate_staging` (checked, database names only). | Resolved |
| DEP-02 | Admin API / deployment | The Admin API does not start with its `.env`. | Admin OTP over Fast2SMS deliberately requires the DLT route; `FAST2SMS_SENDER_ID` and `FAST2SMS_MESSAGE_ID` are not set. | `web/backend/.env` | **Owner action:** add the approved DLT sender ID and message ID from Fast2SMS DLT Manager. For local work use `.env.development.local` (mock OTP, loopback database). | Blocked (credentials) |
| MOB-01 | Resident App / release build | Resident App could not be built for the stores. | iOS bundle identifier missing (Android package and `eas.json` were added before today). | `app/app.json` | Added `ios.bundleIdentifier: com.myegate.resident`, matching the Guard App's `com.myegate.guard`. | **Fixed** – `expo config` resolves both IDs. A store build was not run (needs an EAS account). |

## P1 – high

| ID | App / module | Issue | Root cause | Affected files | Fix | Status |
|---|---|---|---|---|---|---|
| NEW-01 | Guard API / Vercel | Deployed Guard API answered `500 FUNCTION_INVOCATION_FAILED` and logged nothing useful. | `src/server.ts` is written for a long-running server (listen, Socket.IO, interval jobs). On Vercel, startup errors were swallowed. | `guard-app/backend/app.cjs` (new), `guard-app/backend/vercel.json` (new) | Serverless entry builds the app on first request. An invalid environment gives `503 CONFIGURATION_UNAVAILABLE` and logs the failing setting names (never values). | **Fixed** – local run: 503 with Vercel settings, 200 `/api/health` with dev settings. The redeployed API answered `GUARD_NOT_AUTHORIZED`, so it runs. |
| SEC-03 | Guard API / OTP | Fixed development OTP on a server reachable from the network and using the shared Atlas database. | Only hosted platforms were refused. | `guard-app/backend/src/config/env.ts` | Startup now refuses a fixed OTP unless `HOST` is loopback or MongoDB is local. | **Fixed** – new test in `tests/otp-mode.test.ts`. **Your current `guard-app/backend/.env` will now refuse to start:** set `HOST=127.0.0.1`, or use `OTP_MODE=live` with Fast2SMS as the Resident API does. |
| SEC-04 | Tests / CI | Tests could be pointed at the staging database. | `TEST_MONGODB_URI` was Atlas. | `web/backend/.env`, `.github/workflows/myegate-backend.yml` | Test URI is loopback; CI uses a local MongoDB service. | Resolved |
| QA-01 | Mobile apps / testing | No device tests (OTP, camera QR, photo, network loss, push). | No device or emulator in this environment. | – | Run the device checklist in [TESTING_REPORT.md](TESTING_REPORT.md). | Blocked (device) |
| QA-02 | CI | CI checked `backend/` only. | Single workflow. | `.github/workflows/myegate-apps.yml` (new) | New workflow builds, lints and unit-tests the Admin API, Admin Web, Guard API, both mobile apps (type-check and lint) and the landing page. | Fixed, unverified – not run on GitHub. Each step passes locally. |

## P2 – medium

| ID | App / module | Issue | Root cause | Affected files | Fix | Status |
|---|---|---|---|---|---|---|
| NEW-02 | Guard App / Vercel | Vercel build of the Guard App folder failed with `No entrypoint found`. | The Vercel project used a Node server preset for an Expo app. | `guard-app/vercel.json` (new) | Static Expo web export (`expo export -p web`, output `dist`, SPA rewrite). | **Fixed** – export builds locally. |
| API-01 | Admin API / docs | Postman collection lacked 59 operations (failing Jest test). | Collection maintained by hand. | `web/backend/scripts/sync-postman.cjs` (new), `docs/MyEgate.admin.postman_collection.json`, `tests/foundation.test.cjs` | `npm run docs:postman` adds missing operations and removes stale ones; 60 added. | **Fixed** – Admin API Jest 81/81. |
| API-02 | Admin API / docs | 34 live routes are not in OpenAPI; 267 of 275 operations have no tag. | Platform settings, feature flags, public config and society-role routes are mounted outside the documented route table. | `web/backend/src/settings-routes.ts`, `society-role-routes.ts`, `app.ts` | Move these routes into the documented table or document them separately; add tags. | Open (measured today) |
| ROL-01 | APIs / roles | The two role catalogues differ: `ACCOUNTANT` and `MAINTENANCE_MANAGER` exist only in the Admin API; `MAINTENANCE_STAFF` only in the Resident API. | Two catalogues. | `backend/src/access/catalog.ts`, `web/backend/src/role-catalog.ts` | **Decision needed:** which roles are real. Committee notice rights now agree. | Blocked (decision) |
| DEP-03 | Guard API / files | Uploads use local disk, which serverless hosts lose. | `STORAGE_PROVIDER=local`. | Guard API environment | Set `STORAGE_PROVIDER=s3` with a private bucket (or `none`). Production refuses `local`. | Blocked (S3 credentials) |
| DEP-04 | Mobile apps / config | Apps point at stale or unsafe addresses: Resident App `192.168.29.210` (this PC is now `192.168.1.82`); Guard App defines `EXPO_PUBLIC_API_BASE_URL` twice, both plain HTTP to a public IP. | Local `.env` files. | `app/.env`, `guard-app/.env` (not committed) | Update to the current LAN IP for development; use the HTTPS Vercel URL for builds. Not changed by this audit because these are your local files. | Open |
| DEP-05 | Admin API / config | Redis on port 6380 was not running (7 Dec). | Local service. | – | Not re-checked; tests today used a throwaway Redis container. | Open (not re-verified) |
| SEC-06 | Mobile apps / secrets | Mobile `.env` files held server secrets. | – | `app/.env`, `guard-app/.env` | Both now hold only `EXPO_PUBLIC_*` URLs (names checked). | Resolved |
| SEC-07 | Admin API / access | Super Admin access is also granted by `PORTAL_PLATFORM_ADMIN_IDS`, which includes the test account. | Environment list outside role records. | `web/backend/src/config.ts` | Review the list before release; prefer stored `platformRoles`. | Open |

## P3 – low

| ID | App / module | Issue | Root cause | Affected files | Fix | Status |
|---|---|---|---|---|---|---|
| QA-04 | Guard API / tests | `shift-authorization.test.ts` failed between 21:00 and 24:00 IST. | The server correctly reports a status change at midnight; the test ignored it. | `guard-app/backend/tests/shift-authorization.test.ts` | Expected time is the earlier of the shift start (minus grace) and midnight. | **Fixed** – 8/8 with the clock at 22:30 IST and at real time. |
| API-04 | Admin API / routes | `GET /auth/me/permissions` was mounted twice; the documented handler never ran and the docs showed the wrong response shape. | Second handler in `society-role-routes.ts`. | `web/backend/src/app.ts`, `society-role-routes.ts` | One documented handler with the real response shape. | **Fixed** – integration spec passes. |
| QA-03 | Admin API / tests | 4 tests failed on fixtures with a remote database address. | Fixtures. | `web/backend/tests` | – | Resolved – Admin API specs 114/114. |
| SEC-05 | All / dependencies | `npm audit` critical/high entries. | Reassessed today: all are in development tooling (ESLint/Jest `cross-spawn`, `mongodb-memory-server`'s own driver, test-only `socket.io-client`). The runtime MongoDB driver (7.9.1) and server `ws` (8.23.1) are patched. | `package-lock.json` files | Update dev tooling when majors allow. | Open |
| SEC-08 | Resident and Admin APIs | `GET /api/openapi.json` is public in production. | – | `backend/src/openapi.ts`, `web/backend/src/app.ts` | Protect or disable in production. | Open |
| SEC-09 | Admin API | Structure lists (`/admin/blocks`, `/floors`, `/flats`) answer every admin role. | `dashboard:read` permission. | `web/backend/src/platform.ts` | Confirm intended. | Open |
| SEC-10 | Resident API | Security headers are set by hand (no helmet). | – | `backend/src/app.ts` | Add a header regression test. | Open |
| QA-05 | Admin API / tests | `demo-requests.spec.cjs` › `duplicates send no email and acknowledgements are capped per recipient` failed once in the full run (expected `SENT, SENT, SENT, SKIPPED`, got `SENT, SENT, SKIPPED, SKIPPED`) and passed 3/3 alone. Also recorded as flaky on 6–9 December, before today's changes. | Test isolation: an acknowledgement cap shared with earlier tests in the same run (suspected). | `web/backend/tests/demo-requests.spec.cjs` | Give the test its own recipient or reset the cap before it. | Open |

## Change log

| Date | Change |
|---|---|
| 2026-12-10 | Audit re-run. Fixed SEC-02, SEC-03, NEW-01, NEW-02, API-01, API-04, QA-04, MOB-01; added CI (QA-02). Confirmed DEP-01, SEC-04, SEC-06, QA-03 resolved. Logged QA-05 (flaky spec). |
