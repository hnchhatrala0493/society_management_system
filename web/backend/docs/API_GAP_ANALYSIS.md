# Administrator API gap analysis

Audit date: 2026-12-02. This review records 132 explicit existing REST operations and **105 absent proposed operations**. The missing count is the deduplicated finite backlog below, not an estimate of all possible CRUD permutations. Paths are review proposals; they confer no implementation or approval. MPIN counts all 11 audited prepared contracts, including the revoke-all proposal. Exact present paths and source links are in [the inventory](ADMIN_API_INVENTORY.md).

Each mounted operation is attributed to one primary module. Four parameterized resource operations are counted under Infrastructure Records. Their building/block, floor, flat, gate, parking and facility support is described below without duplicate counts. Vehicle search and counts are under Dashboard; resident, visitor and delivery trend endpoints are under Reports. Role revision reads are under Audit Logs. Zero does not imply that no adjacent model or shared capability exists.

## Module summary

| Module | Existing APIs | Verified APIs | Missing APIs | Frontend Connected | Priority | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Authentication | 9 | 0 | 0 | 7 | P0 | PARTIALLY IMPLEMENTED |
| OTP | 3 | 0 | 0 | 3 | P0 | IMPLEMENTED BUT UNVERIFIED |
| MPIN | 0 | 0 | 11 | 0 | P0 | PLANNED ONLY |
| Dashboard | 6 | 0 | 0 | 3 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Society Management | 20 | 0 | 0 | 17 | P1 | IMPLEMENTED BUT UNVERIFIED |
| User Management | 5 | 0 | 2 | 5 | P1 | PARTIALLY IMPLEMENTED |
| Dynamic Modules | 4 | 0 | 0 | 1 | P1 | PARTIALLY IMPLEMENTED |
| Roles and Permissions | 17 | 0 | 0 | 9 | P0 | IMPLEMENTED BUT UNVERIFIED |
| Buildings | 2 | 0 | 0 | 1 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Wings | 0 | 0 | 3 | 0 | P2 | MISSING |
| Floors | 1 | 0 | 0 | 0 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Flats | 1 | 0 | 0 | 0 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Residents | 5 | 0 | 2 | 4 | P1 | PARTIALLY IMPLEMENTED |
| Family Members | 0 | 0 | 3 | 0 | P2 | MISSING |
| Committee | 3 | 0 | 1 | 3 | P1 | PARTIALLY IMPLEMENTED |
| Security Guards | 1 | 0 | 2 | 1 | P1 | PARTIALLY IMPLEMENTED |
| Gates | 0 | 0 | 0 | 0 | P2 | IMPLEMENTED BUT UNVERIFIED |
| Shifts | 0 | 0 | 3 | 0 | P2 | MISSING |
| Visitors | 2 | 0 | 3 | 1 | P1 | PARTIALLY IMPLEMENTED |
| Visitor Invitations | 0 | 0 | 3 | 0 | P1 | MISSING |
| Deliveries | 1 | 0 | 3 | 1 | P1 | PARTIALLY IMPLEMENTED |
| Domestic Staff | 0 | 0 | 3 | 0 | P2 | MISSING |
| Vehicles | 0 | 0 | 3 | 0 | P2 | MISSING |
| Parking | 0 | 0 | 3 | 0 | P2 | PARTIALLY IMPLEMENTED |
| Maintenance | 2 | 0 | 3 | 1 | P1 | PARTIALLY IMPLEMENTED |
| Payments | 0 | 0 | 3 | 0 | P1 | MISSING |
| Expenses | 0 | 0 | 3 | 0 | P2 | MISSING |
| Income | 0 | 0 | 2 | 0 | P2 | MISSING |
| Complaints | 0 | 0 | 3 | 0 | P1 | MISSING |
| Notices | 1 | 0 | 4 | 0 | P1 | PARTIALLY IMPLEMENTED |
| Events | 1 | 0 | 3 | 0 | P2 | PARTIALLY IMPLEMENTED |
| Facilities | 0 | 0 | 2 | 0 | P2 | PARTIALLY IMPLEMENTED |
| Documents | 4 | 0 | 0 | 4 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Vendors | 0 | 0 | 3 | 0 | P2 | MISSING |
| Assets | 0 | 0 | 3 | 0 | P2 | MISSING |
| Subscriptions | 0 | 0 | 4 | 0 | P1 | MISSING |
| Book a Demo | 7 | 0 | 0 | 7 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Brochure Requests | 0 | 0 | 10 | 0 | P1 | PLANNED ONLY |
| Product Brochure | 0 | 0 | 9 | 0 | P1 | PLANNED ONLY |
| Media Library | 2 | 0 | 4 | 2 | P2 | PARTIALLY IMPLEMENTED |
| AI | 0 | 0 | 1 | 0 | P3 | MOCK DATA |
| Notifications | 5 | 0 | 2 | 4 | P2 | PARTIALLY IMPLEMENTED |
| Reports | 4 | 0 | 1 | 1 | P2 | PARTIALLY IMPLEMENTED |
| Platform Settings | 14 | 0 | 0 | 9 | P1 | IMPLEMENTED BUT UNVERIFIED |
| Audit Logs | 5 | 0 | 0 | 3 | P0 | IMPLEMENTED BUT UNVERIFIED |
| System Health | 3 | 2 | 0 | 1 | P0 | BLOCKED |
| Infrastructure Records | 4 | 0 | 0 | 4 | P1 | IMPLEMENTED BUT UNVERIFIED |

## Findings by module

### Authentication

OTP and token lifecycle exist. Resolve account-wide versus web-only session management and test current cookie behavior.

### OTP

Provider-bound login exists. Full delivery, anti-replay and session issuance require isolated integration. No new OTP route assumed.

### MPIN

Isolated contracts and preview exist. No route is mounted.

- `POST /api/v1/auth/mpin/setup`
- `POST /api/v1/auth/mpin/login`
- `GET /api/v1/auth/mpin/status`
- `POST /api/v1/auth/mpin/change`
- `POST /api/v1/auth/mpin/forgot`
- `POST /api/v1/auth/mpin/verify-otp`
- `POST /api/v1/auth/mpin/reset`
- `POST /api/v1/auth/mpin/disable`
- `GET /api/v1/auth/mpin/devices`
- `DELETE /api/v1/auth/mpin/devices/:deviceId`
- `DELETE /api/v1/auth/mpin/devices`

### Dashboard

Operational overview and platform rollup exist. Database-backed aggregates and role redaction remain unverified.

### Society Management

Setup, registration, activation, archive and settings exist. Verify lifecycle and alias semantics before extending.

### User Management

Platform lists and society admin grant operations exist, but no platform user detail or audited account status change. Shared operator CLI is not HTTP.

- `GET /api/v1/super-admin/users/:id`
- `PATCH /api/v1/super-admin/users/:id/status`

### Dynamic Modules

Modules are visible and some settings are feature-flagged. Existing setup PATCH can manage module values. Reuse it before proposing separate module writes.

### Roles and Permissions

Role ceilings, assignments and revision controls exist. Verify against live scope and stale grants before adding routes.

### Buildings

Blocks are the building abstraction. Four shared infrastructure routes manage this resource and the dedicated route lists it.

### Wings

No first-class Wing model or operations. Confirm whether Block is the required abstraction before creating a hierarchy.

- `GET /api/v1/admin/wings`
- `POST /api/v1/admin/wings`
- `PATCH /api/v1/admin/wings/:id`

### Floors

Dedicated list and four shared infrastructure operations apply.

### Flats

Dedicated list and four shared infrastructure operations apply.

### Residents

Directory, CSV-facing JSON window, approval and dashboard queue exist. Missing direct resident details and a scoped account/membership edit.

- `GET /api/v1/admin/residents/:id`
- `PATCH /api/v1/admin/residents/:id`

### Family Members

No mounted family management path. Do not infer a family resource from resident memberships.

- `GET /api/v1/admin/residents/:id/family`
- `POST /api/v1/admin/residents/:id/family`
- `PATCH /api/v1/admin/residents/:id/family/:memberId`

### Committee

List, invite and withdraw pending invitation exist. No edits to current member position.

- `PATCH /api/v1/admin/societies/:id/committee/:recordId`

### Security Guards

Scoped guard assignments list exists. No dedicated guard creation or status update.

- `POST /api/v1/admin/guards`
- `PATCH /api/v1/admin/guards/:id`

### Gates

Four shared infrastructure routes cover gates. Dedicated separate routes are unnecessary for the audited capability.

### Shifts

No guard shift routes or scheduling service mounted.

- `GET /api/v1/admin/shifts`
- `POST /api/v1/admin/shifts`
- `PATCH /api/v1/admin/shifts/:id`

### Visitors

Scoped register and recent activity exist. No admin detail, check-in or check-out.

- `GET /api/v1/admin/visitors/:id`
- `POST /api/v1/admin/visitors/:id/check-in`
- `POST /api/v1/admin/visitors/:id/check-out`

### Visitor Invitations

Committee invitations are not visitor passes. No mounted admin invitation workflow.

- `GET /api/v1/admin/visitor-invitations`
- `POST /api/v1/admin/visitor-invitations`
- `POST /api/v1/admin/visitor-invitations/:id/revoke`

### Deliveries

Register and trend exist. No admin intake, detail, or collection state mutation.

- `GET /api/v1/admin/deliveries/:id`
- `POST /api/v1/admin/deliveries`
- `PATCH /api/v1/admin/deliveries/:id/status`

### Domestic Staff

Settings may describe daily help, but no admin staff CRUD exists.

- `GET /api/v1/admin/domestic-staff`
- `POST /api/v1/admin/domestic-staff`
- `PATCH /api/v1/admin/domestic-staff/:id`

### Vehicles

Vehicle model, entitlement-scoped search and counts exist; no dedicated directory or mutation.

- `GET /api/v1/admin/vehicles`
- `POST /api/v1/admin/vehicles`
- `PATCH /api/v1/admin/vehicles/:id`

### Parking

Parking slots are managed by the shared infrastructure routes. No assignment workflow.

- `GET /api/v1/admin/parking/assignments`
- `POST /api/v1/admin/parking/assignments`
- `POST /api/v1/admin/parking/assignments/:id/release`

### Maintenance

Register and status totals exist. No dedicated admin lifecycle/detail.

- `GET /api/v1/admin/maintenance/requests/:id`
- `POST /api/v1/admin/maintenance/requests`
- `PATCH /api/v1/admin/maintenance/requests/:id`

### Payments

No admin payment, reconciliation or provider endpoint found.

- `GET /api/v1/admin/payments`
- `GET /api/v1/admin/payments/:id`
- `POST /api/v1/admin/payments/:id/reconcile`

### Expenses

No admin expenses ledger API.

- `GET /api/v1/admin/expenses`
- `POST /api/v1/admin/expenses`
- `PATCH /api/v1/admin/expenses/:id`

### Income

No admin income ledger API.

- `GET /api/v1/admin/income`
- `POST /api/v1/admin/income`

### Complaints

Maintenance is not a separate complaint moderation and resolution workflow.

- `GET /api/v1/admin/complaints`
- `POST /api/v1/admin/complaints`
- `PATCH /api/v1/admin/complaints/:id/status`

### Notices

Published recent notices and search exist. No full admin publish/edit workflow.

- `GET /api/v1/admin/notices`
- `POST /api/v1/admin/notices`
- `PATCH /api/v1/admin/notices/:id`
- `POST /api/v1/admin/notices/:id/publish`

### Events

Dashboard offers upcoming published events. No admin management lifecycle.

- `GET /api/v1/admin/events`
- `POST /api/v1/admin/events`
- `PATCH /api/v1/admin/events/:id`

### Facilities

Amenities are covered by four shared infrastructure routes. Dashboard counts bookings, but does not manage them.

- `GET /api/v1/admin/facility-bookings`
- `PATCH /api/v1/admin/facility-bookings/:id/status`

### Documents

Upload, list, scoped download and hard delete exist. Retention and safe deletion need review; avoid creating redundant routes.

### Vendors

No vendor operations found.

- `GET /api/v1/admin/vendors`
- `POST /api/v1/admin/vendors`
- `PATCH /api/v1/admin/vendors/:id`

### Assets

Branding images and documents are not a society asset register.

- `GET /api/v1/admin/assets`
- `POST /api/v1/admin/assets`
- `PATCH /api/v1/admin/assets/:id`

### Subscriptions

No mounted commercial plan, pricing snapshot, or subscription management path. Proposed landing prices are not approved data.

- `GET /api/public/subscription-plans`
- `GET /api/admin/subscription-plans`
- `POST /api/admin/subscription-plans`
- `PATCH /api/admin/subscription-plans/:id`

### Book a Demo

Public submit and six admin lead operations exist. Confirm real persistence and permission scope on isolates.

### Brochure Requests

Landing form has a real client contract, but no mounted submission, lead persistence, download or email queue in the Admin API.

- `GET /api/public/brochure-config`
- `POST /api/public/brochure-requests`
- `GET /api/public/brochure-download/:token`
- `GET /api/admin/brochure-requests`
- `GET /api/admin/brochure-requests/stats`
- `GET /api/admin/brochure-requests/:id`
- `PATCH /api/admin/brochure-requests/:id/status`
- `PATCH /api/admin/brochure-requests/:id/assign`
- `POST /api/admin/brochure-requests/:id/notes`
- `POST /api/admin/brochure-requests/:id/resend`

### Product Brochure

No approved catalog, publication, PDF generator or email attachment workflow is mounted.

- `GET /api/public/product-features`
- `GET /api/admin/product-brochures`
- `POST /api/admin/product-brochures`
- `PATCH /api/admin/product-brochures/:id`
- `POST /api/admin/product-brochures/:id/preview`
- `POST /api/admin/product-brochures/:id/generate`
- `POST /api/admin/product-brochures/:id/publish`
- `POST /api/admin/product-brochures/:id/archive`
- `POST /api/admin/product-brochures/:id/test-email`

### Media Library

Branding assets upload and read exist. Product media library, ordering and publication-reference protection are missing.

- `GET /api/admin/product-media`
- `POST /api/admin/product-media`
- `PATCH /api/admin/product-media/:id`
- `DELETE /api/admin/product-media/:id`

### AI

Landing assistant preview uses sample answers. No Admin AI API or authorized retrieval backend.

- `POST /api/v1/admin/ai/queries`

### Notifications

Inbox, count, mark and delete exist. No dispatch or preference routes.

- `GET /api/v1/admin/notifications/preferences`
- `PATCH /api/v1/admin/notifications/preferences`

### Reports

Dates, trends and occupancy are read APIs. No general report export or stored report management.

- `GET /api/v1/admin/reports/export`

### Platform Settings

Versioned updates, rollback and public projections exist. Permission labels are currently coarse platform gating.

### Audit Logs

Platform, scoped and role revision reads exist. Coverage, retention and audit-write reliability need verification.

### System Health

HTTP liveness verified. Successful dependency readiness remains blocked.

### Infrastructure Records

Four shared path templates support seven typed resource values.

An absent proposed route remains a gap. Standalone integration coverage, data lifecycle and product scope decisions may change these proposals before implementation.
