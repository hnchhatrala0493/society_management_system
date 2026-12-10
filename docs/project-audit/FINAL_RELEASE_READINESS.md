# Final Release Readiness

**Date:** 10 December 2026 · **Verdict: NOT READY for production release.**

The code base is in its best measured state so far: 790 automated tests pass, there are no failures, and 71 of 91 modules are complete (59% at the audit baseline). The remaining blockers are not code. They are credentials, device testing and owner decisions, and this work could not resolve them on the owner's behalf. Nothing was deployed, and no hosted database or environment variable was touched.

## 1. Automated verification (done today, all green)

| Check | Resident API | Admin API | Guard API | Resident App | Guard App | Admin Web | Landing |
|---|---|---|---|---|---|---|---|
| Unit and integration tests | 246/246 | 200/200 | 274/274 | 9/9 | — (none exist) | 42/42 | 19/19 |
| Authorization and cross-society tests | Pass | Pass | Pass | — | — | — | — |
| TypeScript | Pass | Pass | Pass | Pass | Pass | Pass | Pass |
| ESLint | Pass | Pass | Pass | Pass | Pass | Pass | No script |
| Production build / export | `tsc` pass | `tsc` pass | `tsc` pass | Android export pass | Android export pass | `vite build` pass | build and SEO pass |

Test environment: in-memory MongoDB replica set and a throwaway Redis container. Fictional data only.

## 2. Real-world verification (not done; kept separate)

| Item | Status | Needs |
|---|---|---|
| Real phones (Android and iOS) for both apps | ⛔ Not run (QA-01) | Devices plus the test script |
| Real OTP SMS (Resident, Admin, Guard) | ⛔ Not run | Fast2SMS DLT IDs (DEP-02); live guard provider (SEC-03) |
| Push delivery to a closed phone | ⛔ Not run | `eas init` projectId, `EXPO_ACCESS_TOKEN`, devices |
| Camera QR scan, guest photo, parking photo | ⛔ Not run | Devices |
| Offline and network-loss behaviour | ⛔ Not run | Devices; offline queue not built (GRD-02) |
| Hosted deployment of these changes | ⛔ Not done (deploying needs your approval) | Your approval |
| GitHub Actions run | ⛔ Not run | A push to GitHub |
| Admin Web pages built today, opened in a browser | Not done | A manual check or an E2E tool |

## 3. Release blockers

| # | Blocker | Owner action |
|---|---|---|
| 1 | SEC-01 leaked Atlas credential in Git history | Rotate the password, restrict network access, clean history |
| 2 | DEP-02 Admin API cannot start without the Fast2SMS DLT IDs | Supply the DLT sender and template IDs |
| 3 | SEC-03 guards have no live OTP provider | Configure SMS for the Guard API |
| 4 | MOB-02 push not configured | `eas init` for both apps; set `EXPO_ACCESS_TOKEN` |
| 5 | QA-01 no device testing | Run the device script on Android and iOS |
| 6 | DEP-03 guard uploads on local disk | S3 bucket and credentials |

Decisions needed (feature scope, not blocking a limited release if accepted): ROL-01 role catalogue · PAY-01 payment gateway · MOB-03 account erasure policy · API-03 brochure file and email provider · Documents and Family management scope.

**Nothing was declared out of scope.** Payments, Documents, Offline sync, Super Admin reports, Family management and the brochure workflow stay in every denominator. If any should be excluded, it needs your written approval and a reason. Only then would the percentages change.

## 4. Changes in this phase (for review)

**Resident API (`backend/`)**
- `src/core/push.ts` (new), `src/core/events.ts`, `src/config.ts` (`EXPO_ACCESS_TOKEN`), `src/app.ts` (mounts, push config, SEC-08)
- `src/resident/deliveries.ts`, `src/resident/security-contacts.ts`, `src/helpdesk/core.ts`, `src/helpdesk/complaints.ts`, `src/residents/account-deletion.ts` (all new)
- `src/resident/models.ts` (optional fields), `src/resident/maintenance-requests.ts` (view includes assignee and office note)
- Tests: `tests/push.spec.cjs`, `tests/resident-services.spec.cjs` (new); `tests/foundation.test.cjs`; `package.json` (also registers the previously unlisted `phase2.spec.cjs`)

**Admin API (`web/backend/`)**
- `src/service-desk-admin.ts` (new), `src/role-catalog.ts` (+2 permissions), `src/app.ts` (mounts, push config, brochure-config, SEC-08), `src/demo-requests.ts` (QA-05)
- Tests: `tests/service-desk-admin.spec.cjs` (new); `tests/integration.spec.cjs` (37 permissions, SEC-08); `package.json`; Postman collection synced

**Guard API:** `tests/coverage.test.ts` (report field checks)

**Resident App:** `src/services/residentServices.ts`, `src/serviceScreens.tsx`, `src/app/resident/{deliveries,helpdesk}/*`, `src/app/resident/security.tsx`, `src/app/resident/delete-account.tsx` (new); `src/app/pass.jsx`, `src/resident.jsx`, `src/ui.jsx`, `src/types/dashboard.types.ts`

**Guard App:** `src/guard/live-reports.tsx` (new), `src/guard/workspace.tsx`

**Admin Web:** `src/dashboard/ServiceDesk.tsx` (new), `src/dashboard/OperationalRecords.tsx`, `src/dashboard/Dashboard.tsx`

**Docs tooling:** `docs/api-documentation/tools/build-inventory.cjs` (placeholder and missing-route lists brought up to date); `api-inventory.json` and the rendered API docs regenerated.

## 5. Data and compatibility notes

- New collections, `complaints` and `accountdeletionrequests`, are created on first use. No migration, nothing dropped, no existing document rewritten.
- Account deletion only records a request. No user data is deleted.
- Behaviour changes at the next deployment, each covered by a test:
  - push notifications are sent (when `EXPO_ACCESS_TOKEN` and device tokens exist);
  - `/api/openapi.json` and `/api/docs` return 404 in production unless `API_DOCS_PUBLIC=true`;
  - the Admin API's start-up role seed grants the two new permissions to uncustomised role templates.
- Existing routes, request bodies and response fields are unchanged; new fields are additive.

## 6. Scores (from [COMPLETION_DASHBOARD.md](COMPLETION_DASHBOARD.md))

| | API | UI (static) | Integration | Overall |
|---|---|---|---|---|
| Resident App | 90.6% | 93.5% | 74.2% | **88.5%** |
| Guard App | 88.2% | 96.2% | 73.1% | **88.4%** |
| Admin Web | 65.4% | 93.8% | 87.5% | **81.2%** |
| Landing Page | 33.3% | 100% | 50% | **63.3%** |
| Shared backend | 611/797 = **76.7%** | | | |
| Module metric | 54/91 (59%) → **71/91 (78.0%)** | | | |

Device-verified: **0%** for both mobile apps until QA-01 runs.
