# Priority Task Tracker (P0 → P3)

**Updated:** 10 December 2026. Task IDs follow the Master Project Audit (`MyEgate_Audit_Data.json` → `actions`) and `BUG_TRACKER.md`. "Fixed" means a passing automated test or check shows it; anything that still needs a phone, an account or a decision says so.

Legend: ✅ fixed and verified · 🟡 partly done, with the rest named · ⛔ blocked on the owner or external services · ⬜ not started

## P0

| ID | Task | Status | Evidence / what is left |
|---|---|---|---|
| SEC-01 | Rotate the leaked Atlas password and clean Git history | ⛔ Owner | Needs Atlas and GitHub access. Until then treat the staging cluster as exposed. |
| SEC-02 | Cross-society account takeover via login codes | ✅ | `credential-admin.spec.cjs` (SEC-02 steps refused); passed again today in the 200/200 Admin API run |
| DEP-01 | One database for all three APIs | ✅ | Resolved earlier. Today's shared-collection workflows (deliveries, complaints, notifications) pass. |
| DEP-02 | Admin API does not start: Fast2SMS DLT sender and template IDs | ⛔ Credentials | Needs DLT approval. The code requires them by design. |
| SEC-03 | Guard fixed development OTP | 🟡 | Code refuses a fixed OTP unless the server is loopback-only (`otp-mode.test.ts`). A live SMS provider for guards needs credentials (owner). |
| ADM-01 | Guard, gate and shift screens in Admin Web | ✅ | Security Guards page (add, username, gates, assign, shifts, weekly schedule, attendance); `guard-management.spec.cjs` 8/8 |
| MOB-01 | Resident App store build configuration | 🟡 | `expo config` resolves the IDs; Android export passes today. A signed store build needs an EAS account. |
| MOB-02 | Push alerts when the app is closed | 🟡 | **Server side done today:** `notify()` pushes to the right app's signed-in devices, revokes dead tokens and retries 5xx (`push.spec.cjs` 5/5). Apps already register tokens. **Left:** `eas init` (projectId) and `EXPO_ACCESS_TOKEN` (owner), then a device test. |
| QA-01 | Real-device test run (Android and iOS) | ⛔ Devices | Script items: OTP, camera QR, guest photo, push, network loss, the new Resident screens |

## P1

| ID | Task | Status | Evidence / what is left |
|---|---|---|---|
| RES-01 | Unfinished Resident screens | ✅ | Built: Deliveries, Helpdesk (3 screens), Contact Security, Visitor Pass, Recent activity. Repair Requests and Daily Help were already live. The dead `unavailable` configuration was removed. APIs are tested in `resident-services.spec.cjs`; the app passes tsc, lint and export. |
| MOB-03 | Account deletion | 🟡 | **Request flow done:** request, one pending at a time, withdraw, audit in every society; nothing is deleted (test asserts this). **Left (owner decision):** the erasure and retention policy, and who processes requests. Deleting data is outside the rules of this work. |
| SEC-04 | Loopback-only test fixtures | ✅ | Resolved earlier |
| QA-02 | CI for every app | 🟡 | Workflow exists; every step passes locally. Not yet run on GitHub. |
| DEP-03 | S3 storage for guard uploads | ⛔ Credentials | `STORAGE_PROVIDER=s3` plus a private bucket |
| ROL-01 | One role catalogue | ⛔ Decision | Which roles are real (Accountant, Maintenance Manager, Maintenance Staff, Secretary, Treasurer). Today's additions (`maintenance:manage`, `deliveries:manage`) are permissions, not new roles. |
| SEC-05 | Vulnerable packages | 🟡 | Reassessed: remaining advisories are development tooling only (ESLint/Jest `cross-spawn`, `mongodb-memory-server`, test `socket.io-client`). Update when the tools release fixes. |
| CMP-01 (new) | Complaints for residents and the office | ✅ | Resident and Admin APIs, Resident screens, Admin Web section; 2 specs |
| OPS-01 (new) | Office actions on repairs and parcels | ✅ | `/admin/maintenance/requests/{id}/status`, `/admin/deliveries/{id}/handover` plus register row actions; `service-desk-admin.spec.cjs` |

## P2

| ID | Task | Status | Evidence / what is left |
|---|---|---|---|
| GRD-01 | Guard guest photo | ✅ | `guest-entry.tsx` uploads to `/guard/uploads/visitor-photo` (re-checked today) |
| GRD-02 | Guard offline use (`/guard/sync/*`) | ⬜ | The API is tested; the app has no offline queue. Estimate 5–8 days plus a network-loss device test. |
| GRD-03 (new) | Guard reports screen | ✅ | Gate Reports (today, yesterday, my shifts); `coverage.test.ts` checks the fields the screen reads |
| API-01 | Postman and OpenAPI | ✅ | Admin Postman synced (+6, 281 requests), Resident regenerated (269); API inventory rebuilt from today's results |
| API-02 | 38 Admin routes outside OpenAPI | ⬜ | Move settings, feature-flag and role routes into the documented table |
| API-03 | Landing brochure calls | 🟡 | **Acceptance "no failing call" met:** `/api/public/brochure-config` answers `enabled: false`, so the form shows "currently unavailable" and makes no other call. **Left (owner input):** brochure file, email provider, then 4 endpoints. |
| PAY-01 | Online payment | ⛔ Decision | Gateway choice and merchant account |
| SEC-08 | Public OpenAPI in production | ✅ | Off in production unless `API_DOCS_PUBLIC=true` (both APIs); tests in `foundation.test.cjs` and `integration.spec.cjs` |
| SEC-07 | `PORTAL_PLATFORM_ADMIN_IDS` includes the test account | ⬜ Owner review | Environment value; review before release |
| SEC-09 | Structure lists answer every admin role | ⬜ Decision | Confirm whether this is intended |
| DEP-04 | Stale LAN or public HTTP API addresses in local app `.env` files | ⬜ Owner | Local files, not committed |

## P3

| ID | Task | Status | Evidence |
|---|---|---|---|
| QA-03 | Remote test fixtures | ✅ | Resolved earlier |
| QA-04 | Guard time-of-day test | ✅ | Passes at any hour; Guard Jest 236/236 today |
| QA-05 | Flaky `demo-requests.spec.cjs` (acknowledgement cap) | ✅ | **Root cause fixed in code:** emails are sent after the response, so the cap also counted requests made later. It now counts only up to the current lead (`web/backend/src/demo-requests.ts`). The spec passed 3 of 3 runs plus the full suite. |
| API-04 | Duplicate `/auth/me/permissions` route | ✅ | Fixed earlier |
| SEC-10 | Header regression test (Resident API) | ✅ | `foundation.test.cjs` asserts the security headers in production |
| DEP-05 | Local Redis on 6380 | ⬜ | Not re-checked; tests used a throwaway Redis |
| Duplicate guard routes | `/api/v1/guard` and `/api/guard` both mounted (412 routes for 205 operations) | Kept on purpose | Removing the alias would break older Guard App builds. Remove after every installed app uses `/api/v1/guard`. |

## Owner actions that unblock the most

1. Rotate the Atlas password and clean history (SEC-01).
2. Fast2SMS DLT sender and template IDs (DEP-02), and a live guard OTP (SEC-03).
3. `eas init` for both apps and `EXPO_ACCESS_TOKEN` on the Resident, Admin and Guard APIs (MOB-02).
4. Run the device test script (QA-01).
5. Decisions: role catalogue (ROL-01), payment gateway (PAY-01), account erasure policy (MOB-03), brochure file and email provider (API-03).
6. Note for the next deployment: on start-up the Admin API runs its existing role-registry seed (`web/backend/src/runtime.ts`). That seed grants the new `maintenance:manage` and `deliveries:manage` once, to role baselines nobody has customised (Security Supervisor and Maintenance Manager templates; Society Admin has every permission). Customised society roles are unchanged; their admins can grant the permissions in Roles & Permissions. Nothing was run against any hosted database in this work.
