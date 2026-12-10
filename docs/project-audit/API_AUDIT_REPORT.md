# API audit report

MyEgate Society Management System · 2026-12-10

## The three APIs

| API | Folder | Used by | Documented operations | Response envelope |
|---|---|---|---:|---|
| Resident (Mobile) API | `backend/` | Resident App, shared models | 256 (OpenAPI = Postman, enforced by a Jest test) | `{ success, message, data }` / `{ success: false, error: { code, details } }` |
| Admin API | `web/backend/` | Admin Web (Super Admin and Society Admin) | 275 in OpenAPI and Postman (enforced by a Jest test); 34 live routes not in OpenAPI | Same |
| Guard API | `guard-app/backend/` | Guard App | 203 route definitions; OpenAPI at `/api-docs.json` (password-protected in production) | Same |

All three share one MongoDB database (`myegate_staging` in the local configuration) and the same user, session and token formats.

## Changes made today

| Endpoint | Change | Test |
|---|---|---|
| `POST /admin/users/:id/credential-codes`, `/username`, `/account-status` | Refused (`409 MULTI_SOCIETY_ACCOUNT` / `409 ADMIN_ACCOUNT`) for shared or administrator accounts (SEC-02) | `credential-admin.spec.cjs` |
| `POST /admin/security/guards` | New optional `username` (4–30 characters; `400 INVALID_USERNAME`, `409 USERNAME_TAKEN`) | `guard-management.spec.cjs` |
| `GET /admin/guards` | Items include `username` | `guard-management.spec.cjs` |
| `GET /admin/security/gates` (new) | The society's ACTIVE gates for the guard screens; `security:read` | `guard-management.spec.cjs` |
| `GET /auth/me/permissions` (Admin) | One handler instead of two; documented shape is now the real one: `{ societyId, role, permissions, scope, version }` (API-04) | `integration.spec.cjs` |
| `GET`, `POST /resident/maintenance-requests` (new, Resident API) | Repair requests of the active flat. Body: `title`, `category` (Plumbing, Electrical, Carpentry, Cleaning, Lift, Security, Common area, Other), `priority` (LOW, MEDIUM, HIGH, URGENT; default MEDIUM), optional `description`. Limits: 10 per hour per user, 20 open per flat; `403 MODULE_DISABLED` when the society switches maintenance off. | `maintenance-requests.spec.cjs` |
| Guard API on Vercel | New serverless entry `guard-app/backend/app.cjs`: `503 CONFIGURATION_UNAVAILABLE` instead of a crash when settings are invalid | Local run |

The `MaintenanceRequest` schema gained `description`, `createdBy` and `source` (ADMIN or RESIDENT). Existing documents are unaffected.

## Documentation

- **Admin Postman** (API-01, fixed): `npm run docs:postman` in `web/backend` (new `scripts/sync-postman.cjs`) adds missing operations and removes stale ones without touching saved requests. 60 operations were added; the sync test passes.
- **Resident Postman**: regenerated with the existing `npm run docs:postman`; 2 operations added.
- **Admin OpenAPI gaps** (API-02, open): 34 live routes are not documented. They are platform settings (10), feature flags (2), public config and branding (5), the permission catalogue, society and module lists (3), and society roles with their permission matrix (14). They are mounted outside the documented route table in `settings-routes.ts` and `society-role-routes.ts`. 267 of 275 documented operations have no tag.
- **Landing page** (API-03, open): the brochure form calls `/api/public/brochure-config`, `/brochure-requests` and `/brochure-download/…`, which no API serves.

## Validation, errors and limits (sampled)

- Request bodies are Zod `strictObject`s, so unknown fields such as a foreign `flatId` are rejected with 400.
- Rate limits are Redis-backed (`limit(namespace, identity, max, seconds)`) on OTP, login, credential and write endpoints sampled today.
- Errors use stable machine codes (`GUARD_NOT_AUTHORIZED`, `MODULE_DISABLED`, `USERNAME_TAKEN`…). The Guard API deliberately returns one `GUARD_NOT_AUTHORIZED` answer for every sign-in eligibility failure, so the response does not reveal which check failed.
