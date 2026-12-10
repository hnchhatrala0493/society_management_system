# MyEgate – Completion Dashboard

**Measured:** 10 December 2026, on the working tree (not deployed). Every figure below comes from a run made on this date. Nothing is estimated.

**Release status: NOT READY.** Automated checks are green. Five items still need the owner, and no real device has been tested (see [FINAL_RELEASE_READINESS.md](FINAL_RELEASE_READINESS.md)).

## 1. How the scores are calculated

| Score | Formula | Source |
|---|---|---|
| **API %** (client app) | Operations the app calls that pass at least one automated test ÷ (operations the app calls + calls with no backend) | `docs/api-documentation/api-inventory.json`, rebuilt from today's test-result files |
| **API %** (backend service) | Working-verified operations ÷ all operations the service registers (+ calls to it that have no route) | same |
| **UI %** | Modules whose screen exists, uses the live API (no placeholder or sample data) and passes type-check, lint and production build or export ÷ all modules of the app | module review in [UI_COMPLETION_TRACKER.md](UI_COMPLETION_TRACKER.md) |
| **Integration %** | Modules marked COMPLETED ÷ all modules of the app. COMPLETED means screen, API and automated tests are all in place and nothing in the workflow is blocked. Partial work counts as zero. | [INTEGRATION_TRACKER.md](INTEGRATION_TRACKER.md) |
| **App overall** | 40% API + 40% UI + 20% Integration | — |

Rules applied:
- No module was removed from a denominator. Blocked, pending and out-of-scope items all stay counted.
- Each backend operation is counted once, under the service that owns it. Apps only *reference* operations, so the shared-backend score does not double-count.
- **UI % is static verification only.** It means the screen compiles, lints, bundles and is wired to the live API. No screen has been tapped on a real phone (QA-01, blocked). The Admin Web pages built today were not exercised in a browser either.

## 2. Application scores

| Application | API % | UI % | Integration % | **Overall** | Baseline module metric (PDF) | Module metric today |
|---|---|---|---|---|---|---|
| Resident App (`app/`) | 154/170 = **90.6%** | 29/31 = **93.5%** | 23/31 = **74.2%** | **88.5%** | 16/31 (52%) | 23/31 (74%) |
| Guard App (`guard-app/`) | 82/93 = **88.2%** | 25/26 = **96.2%** | 19/26 = **73.1%** | **88.4%** | 15/26 (58%) | 19/26 (73%) |
| Admin Web incl. Super Admin (`web/`) | 159/243 = **65.4%** | 30/32 = **93.8%** | 28/32 = **87.5%** | **81.2%** | 22/32 (69%) | 28/32 (88%) |
| Landing Page (`landingPage/`) | 2/6 = **33.3%** | 2/2 = **100%** | 1/2 = **50%** | **63.3%** | 1/2 (50%) | 1/2 (50%) |
| **All modules (PDF metric)** | | | | | **54/91 = 59%** | **71/91 = 78.0%** |

Calculation of the overall score, for example the Resident App: 0.4 × 90.6 + 0.4 × 93.5 + 0.2 × 74.2 = 88.5.

## 3. Backend services (scored on operations, authorization, validation, tests and operational readiness)

| Service | Operations | Working-verified | **API %** | Authorization and cross-society tests | Validation | Tests today | Operational readiness |
|---|---|---|---|---|---|---|---|
| Resident API (`backend/`) | 269 | 243 | **90.3%** | Pass (own flat or society only, 404 or 403 elsewhere) | Zod strict bodies and queries | 246/246 (54 Jest + 192 node:test) | Push needs `EXPO_ACCESS_TOKEN` and an EAS projectId. Fast2SMS DLT IDs missing (DEP-02). |
| Guard API (`guard-app/backend/`) | 205 (412 routes: `/api/v1/guard` and `/api/guard` aliases) | 179 | **87.3%** | Pass (assignment-scoped) | Zod strict | 274/274 (236 Jest + 38 e2e) | Local `.env` refuses to start with a fixed OTP (SEC-03). S3 not configured (DEP-03). |
| Admin API (`web/backend/`) | 319 registered (281 in OpenAPI) | 189 | **59.2%** | Pass (permission plus active society; other society gets 404) | Zod strict | 200/200 (81 Jest + 119 node:test) | Will not start with its `.env` until the Fast2SMS DLT IDs are set (DEP-02). 38 routes are outside OpenAPI (API-02). |
| Landing calls with no route | 4 | 0 | — | — | — | — | Brochure workflow waits for the owner's file and email provider |
| **Shared backend** | **797** (793 implemented + 4 missing) | **611** | **76.7%** | | | **720/720** | |

Change since the 9 December inventory: 765 endpoints and 577 working-verified, now 797 and 611. Integrated *and* verified: 392.

## 4. Test totals (this run)

| Suite | Passed | Failed | Skipped |
|---|---|---|---|
| Resident API Jest / node:test | 54 / 192 | 0 | 0 |
| Admin API Jest / node:test | 81 / 119 | 0 | 0 |
| Guard API Jest / e2e | 236 / 38 | 0 | 0 |
| Resident App unit (node:test) | 9 | 0 | 0 |
| Admin Web (Vitest) | 42 | 0 | 0 |
| Landing Page (Vitest) | 19 | 0 | 0 |
| **Total** | **790** | **0** | **0** |

Static checks: TypeScript passes in all 7 projects. ESLint passes in Resident API, Admin API, Guard API, Admin Web, Resident App and Guard App; the Landing Page has no lint script. Builds pass: Admin Web, Landing Page and the three APIs (`tsc`). React Native Android export passes for the Resident App (4.8 MB Hermes bundle) and the Guard App (3.2 MB).

**Not verified:** real phones, real SMS, real push delivery, a hosted deployment, and the GitHub Actions run (QA-02 passes locally only).

## 5. What changed in this phase

| Area | Delivered | Verified by |
|---|---|---|
| Push (MOB-02, server side) | Every `notify()` now also sends an Expo push (Resident and Admin APIs). It honours the society's push setting, revokes dead tokens and queues a retry on 5xx. | `backend/tests/push.spec.cjs` (5) |
| Resident Deliveries | `GET /resident/deliveries`, `/:id`, plus the Deliveries list and parcel screens | `resident-services.spec.cjs` |
| Resident Helpdesk | Complaints API (list, raise, detail, comment, reopen within 7 days, close) and three screens. Admin API: list, detail, status, comment, plus the Admin Web Helpdesk Complaints section | `resident-services.spec.cjs`, `service-desk-admin.spec.cjs` |
| Contact Security | Contacts and gates API, an alert to the guards on duty (audited, 5 per hour), and the screen with call buttons | `resident-services.spec.cjs` |
| Visitor Pass page | `/pass` lists usable invitation passes and opens their QR. The placeholder was removed. | type-check, lint, export |
| Home "Recent activity" | Uses `recentActivity` from `/dashboard/resident`. The placeholder was removed. | type-check, lint, export |
| Account deletion | Request and withdraw (`/profile/deletion-request`) plus a screen. It records and audits the request and **deletes nothing**: the erasure policy is the owner's decision. | `resident-services.spec.cjs` |
| Admin repair and parcel actions | `POST /admin/maintenance/requests/:id/status` and `POST /admin/deliveries/:id/handover`, with row actions in the registers. New permissions `maintenance:manage` and `deliveries:manage`. | `service-desk-admin.spec.cjs`, integration spec (37 permissions) |
| Guard Gate Reports | Gate Reports screen (today, yesterday, my shifts) on the existing `/guard/reports/*` | `coverage.test.ts` checks the fields the screen reads |
| Landing brochure | `GET /api/public/brochure-config` reports `enabled: false`, so the form shows "currently unavailable" instead of an error. The other 4 endpoints are pending. | `service-desk-admin.spec.cjs` |
| QA-05 flaky test | Root cause: the acknowledgement cap counted later requests. The count now stops at the current lead. | `demo-requests.spec.cjs`, 3 of 3 runs |
| SEC-08 | Production no longer serves `/api/openapi.json` or `/api/docs` unless `API_DOCS_PUBLIC=true` (both APIs). | `foundation.test.cjs`, `integration.spec.cjs` |

Related documents: [API_COMPLETION_TRACKER.md](API_COMPLETION_TRACKER.md) · [UI_COMPLETION_TRACKER.md](UI_COMPLETION_TRACKER.md) · [INTEGRATION_TRACKER.md](INTEGRATION_TRACKER.md) · [PRIORITY_TASK_TRACKER.md](PRIORITY_TASK_TRACKER.md) · [FINAL_RELEASE_READINESS.md](FINAL_RELEASE_READINESS.md)
