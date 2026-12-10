# API Completion Tracker

**Measured:** 10 December 2026. Source: `docs/api-documentation/api-inventory.json`, rebuilt from today's test-result files with the tools in `docs/api-documentation/tools/` (`extract-specs` → `scan-clients` → `scan-tests` → `build-inventory <results>` → `render-docs`).

"Working-verified" means at least one automated test calls the operation and every such test passed. An operation with no test is **not verified**, even if it works.

## 1. Per service

| Service | Operations | Working-verified | Not verified | Used by an app | Not used by any app | Not in OpenAPI | API % |
|---|---|---|---|---|---|---|---|
| Resident API | 269 | 243 | 26 | 169 | 100 | 0 | **90.3%** |
| Guard API | 205 | 179 | 26 | 92 | 113 | 0 | **87.3%** |
| Admin API (incl. Super Admin, demo requests) | 319 | 189 | 130 | 237 | 82 | 38 | **59.2%** |
| Called but not implemented | 4 | 0 | 4 | 4 (Landing) | — | — | 0% |
| **Shared backend** | **797** | **611** | **186** | 498 | 295 | 38 | **76.7%** |

Baseline (PDF): Resident API 232 operations, Admin API 294, Guard API 200. Since then the Resident API has grown to 269 (deliveries, complaints, security contacts, account deletion and others), the Admin API to 319 registered routes, and the Guard API to 205.

## 2. Per client app (operations the app actually calls)

| App | Calls placed | Verified | Not verified | Unresolved calls (scanner could not place) | API % |
|---|---|---|---|---|---|
| Resident App | 170 | 154 | 16 | 19 | 90.6% |
| Guard App | 93 | 82 | 11 | 2 | 88.2% |
| Admin Web + Super Admin | 243 | 159 | 84 | 62 | 65.4% |
| Landing Page | 2 + 4 missing | 2 | 4 | 24 | 33.3% |

Unresolved calls are composed URLs, socket.io and route fragments; they are listed in `api-inventory.json` → `unresolvedClientCalls`. They are not counted as verified.

## 3. Operations added in this phase (all verified)

| Service | Operation | Permission or scope | Test |
|---|---|---|---|
| Resident | `GET /resident/deliveries`, `GET /resident/deliveries/{id}` | Approved resident of the active flat; `MODULE_DISABLED` when deliveries are off | resident-services.spec |
| Resident | `GET /resident/security-contacts`, `POST /resident/security-alerts` | Same; 409 `NO_GUARD_ON_DUTY`; 5 alerts per hour; audited | resident-services.spec |
| Resident | `GET/POST /resident/complaints`, `GET /resident/complaints/{id}`, `POST …/comments`, `…/reopen`, `…/close` | Same; 10 per hour; at most 20 open per flat | resident-services.spec |
| Resident | `GET/POST /profile/deletion-request`, `POST /profile/deletion-request/cancel` | Signed-in user; 3 per day; one pending at a time; audited in each society | resident-services.spec |
| Admin | `GET /admin/complaints`, `GET /admin/complaints/{id}` | `maintenance:read` + active society | service-desk-admin.spec |
| Admin | `POST /admin/complaints/{id}/status`, `POST /admin/complaints/{id}/comments` | `maintenance:manage` | service-desk-admin.spec |
| Admin | `POST /admin/maintenance/requests/{id}/status` | `maintenance:manage` | service-desk-admin.spec |
| Admin | `POST /admin/deliveries/{id}/handover` | `deliveries:manage`; only from PENDING (409 `ALREADY_HANDLED`) | service-desk-admin.spec |
| Admin | `GET /api/public/brochure-config` | Public, CORS limited to the landing origin | service-desk-admin.spec |

Also newly verified (the test now calls the path literally): `GET /profile/deletion-request`, `POST /profile/deletion-request`, `GET /guard/reports/shift-summary`, `GET /guard/reports/staff-attendance`.

## 4. Known API gaps (kept in the denominator)

| ID | Gap | Status |
|---|---|---|
| Landing | `GET /api/public/product-features`, `GET /api/public/subscription-plans`, `POST /api/public/brochure-requests`, `GET /api/public/brochure-download/{token}` | **Pending owner:** brochure file and email provider |
| API-02 | 38 Admin API routes are mounted outside the documented route table, so they are missing from OpenAPI | Open |
| Resident | 26 operations without a test, for example `PUT /society/settings/*` (5), MPIN reset and delete, event RSVP, attachment and image downloads | Open (listed in the inventory) |
| Guard | 26 operations without a test, for example MPIN change and reset, password change, `POST /guard/uploads`, `POST /guard/vehicles/verify-tag`, `POST /guard/vehicles/violations`, `GET /guard/shifts/handover` | Open |
| Admin | 130 operations without a test (mostly settings, the role registry and Super Admin platform pages) | Open |
| PAY-01 | No payment-gateway API | Blocked (owner decision) |
| Documents | No resident documents API | Pending (not started) |
| Offline sync | `/guard/sync/*` exists and is tested; the app does not use it | Pending (UI side) |

## 5. Compatibility

- No existing route was removed or renamed.
- New request fields are optional.
- New collections, `complaints` and `accountdeletionrequests`, are created on first write. No migration runs and no existing data is changed.
- New optional fields: `MaintenanceRequest.assignedTo`, `officeNote` and `resolvedAt`; `Delivery.collectedAt`, `collectedByName` and `collectionHandledBy`.
- Notifications now always carry `data.app`. Readers ignore unknown fields.
- `/api/openapi.json` and `/api/docs` are **off in production** unless `API_DOCS_PUBLIC=true` (SEC-08). This is a behaviour change at the next deployment.
- Postman: the Admin collection was synced (+6 requests, 281 in total) and the Resident collection regenerated (269 requests).
