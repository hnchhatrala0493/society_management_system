# Society Setup

The portal uses the existing MyEgate OTP and session service. Society creation requires a verified user whose ObjectId an operator explicitly provisions in `PORTAL_PLATFORM_ADMIN_IDS`. A `SOCIETY_ADMIN` or `SUPER_ADMIN` grant can manage only its assigned society. A manager or committee member can sign in after invitation and OTP verification and receives the corresponding scoped role. The portal never sends an invitation SMS. Share the invitation with its recipient through the society office.

## Screens

- **All Societies** shows server-side filtering by name, code or city, sorting by name or creation date, pagination, status totals, and a grid/table toggle.
- **Add Society** saves an eight-step draft and resumes at the last saved step. Review and activation require society type, street address, city, timezone and at least one block. The server assigns the unique society code.
- **Society Profile** displays scoped infrastructure, occupancy, residents, committee assignments, security, amenities, documents, billing settings, module toggles and setup history.
- **Infrastructure and facilities** support adding and editing blocks, floor records, flats, gates, parking slots, amenities and emergency contacts. Deactivation preserves IDs and refuses blocks or floors still referenced by flats, and flats with approved or pending memberships.
- **Documents** accepts private PNG, JPEG, WEBP and PDF uploads up to 2 MB and validates content signatures. Admin profile branding can display uploaded images. Existing mobile branding continues to use the configured HTTPS logo URL.
- **Status** supports activation, deactivation, suspension and archival. Suspension, reactivation and archival require a platform operator. Archive is refused when there are approved or pending members, visitor history or recognized billing/payment records.

## API reference

There is one existing `GET /api/v1/admin/societies` for active assignments used by the navbar. The management listing is separate because it includes drafts and inactive records. All paths below start at `/api/v1/admin`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /society-setup | Management listing and totals. Query by q, status, sort, page and limit. |
| POST | /societies | Create a draft. Platform only. |
| GET, PATCH | /societies/:id | Profile and optimistic draft save. PATCH accepts version and data. |
| GET, PATCH | /societies/:id/settings | Read or update settings using the same versioned service. |
| GET | /societies/:id/summary | Live wing, flat, occupancy and resident counts. |
| GET | /societies/:id/members | Approved current memberships, with page and limit. |
| POST | /societies/:id/preview | Generate and validate proposed unit numbers. |
| POST | /societies/:id/activate | Materialize a valid plan and publish the society. |
| PATCH | /societies/:id/status | Deactivate, suspend or archive through guarded transitions. |
| GET, POST | /societies/:id/committee | List assignments or create a mobile invitation. |
| DELETE | /societies/:id/committee/:recordId | Withdraw a pending invitation. |
| GET, POST | /societies/:id/documents | List metadata or upload private content. |
| GET, DELETE | /societies/:id/documents/:recordId | Download or remove a tenant-scoped document. |
| GET | /societies/:id/audit-logs | Setup history with page and limit. |
| GET, POST | /societies/:id/records/:resource | List or create blocks, floors, flats, gates, parking, amenities and emergency contacts. |
| PATCH, DELETE | /societies/:id/records/:resource/:recordId | Edit mutable fields or deactivate. |

See Swagger at `/api/docs/` and the updated administrator Postman collection for request examples. JSON mutations use the existing origin and portal header protection.

## Storage and rollout

Society setup, security settings, billing settings and module configuration are validated sections of the authoritative shared Society record. Separate tenant-scoped collections hold Floor, Gate, ParkingSlot, Amenity, EmergencyContact, SocietyCommittee, SocietyDocument and AuditLog. Block, Flat, SocietyMembership, User and administrator grants are reused. Floor and flat uniqueness use their tenant and block keys. Draft activation writes normalized records idempotently and uses an activation lease and version check before exposing the society as active. An interrupted activation can retry the same plan. Uploaded files are stored in the local MongoDB at this stage. Large-scale object storage and document malware scanning are deployment work.

Existing supported portal data APIs enforce module flags through the scoped permission resolver. The mobile resident dashboard suppresses counts from disabled visitor, delivery, notice and maintenance modules while preserving its response shape. The Expo screens and resident OTP flow remain in place. Billing settings do not initiate payments, and configurable flags for future modules will require enforcement as those modules are implemented.

## Source inventory

- Added `web/backend/src/setup/{models,routes,schemas,service}.ts` and the portal `web/src/setup/` list, wizard, profile, record, document and form components.
- Updated portal bootstrap/access, API registration, startup index initialization, permissions and setup navigation, plus Postman and API integration tests.
- Added backward-compatible shared Society setup fields and mobile dashboard module checks in `backend/src/resident/`.
- No new npm dependencies.

## Verification

All 39 automated checks passed. This includes seven portal frontend checks, five portal API foundation checks, eight portal integration tests and nineteen resident-backend regression checks. Portal and resident API builds, the portal production build and lint checks passed. The Society Setup integration test covered draft authorization, version conflicts, duplicate codes, preview validation, shared flat generation, private documents, OTP invitation acceptance, module access controls, occupied-record protections and mobile data consistency. A browser smoke test used fixed local OTP to open the eight-step wizard and switch the live MongoDB listing from grid to table without creating a society.
