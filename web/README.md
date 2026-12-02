# MyEgate Administrator Portal

Smart Living. Secure Community.

This workspace contains the Vite administrator frontend and its Express API. The portal uses the same MongoDB records and Redis OTP service as the resident application. It requires an approved administrator assignment for the selected society. The portal is a separate HTTP listener with shared models and authentication logic compiled from the repository backend.

## Local setup

With Node 24, run `npm ci` in each of the repository's `backend/`, `web/backend/`, and `web/` directories. Keep both services pointed at the same MongoDB database and Redis instance. The shared backend source is a build dependency of the portal API.

1. Copy `web/backend/.env.example` to `web/backend/.env`. Configure the same MongoDB, Redis and authentication settings used by the resident backend. The administrator API defaults to `127.0.0.1:5001`.
2. Copy `web/.env.example` to `web/.env`. Start the frontend with `npm run dev` from `web/` and the API with `npm run dev` from `web/backend/`.
3. Provision a verified user and an approved society assignment using the operator workflow below. Visit `http://localhost:5173` and sign in with that user's mobile number. Use the existing approved SMS provider. The development mock follows the mobile backend's debugger-only capture setup.
4. For API documentation, open `http://localhost:5001/api/docs/` or use `/api/openapi.json`. Import the [Postman collection](backend/docs/MyEgate.admin.postman_collection.json) and [environment template](backend/docs/MyEgate.admin.local.postman_environment.json). Keep the Postman cookie jar enabled for refresh and logout. The environment sends the expected local origin and portal header on mutations.

Run frontend and backend lint, build and tests from their respective folders. Portal API integration tests use `TEST_MONGODB_URI` and `TEST_REDIS_URL`. The tests create and drop a randomly named fixture database. Use dedicated test services.

## If the portal cannot reach the API

Open `http://localhost:5001/api/v1/health` to check the listener and `/api/v1/ready` to check its MongoDB and Redis connections. Vite on port 5173 serves the page separately from the API. If the listener is absent, run `npm run dev` from `web/backend/` and check the startup log for missing settings. Copy `.env.example` into that folder and supply the shared Redis URL, signing and hashing secrets, and the selected OTP provider configuration. Match the browser's exact origin in `CORS_ORIGINS`.

## Provision access

A database operator can grant access after the user has verified their mobile number and the society exists in the shared database. Using the desired environment in `web/backend/`, run `npm run build` and then:

```text
npm run grant -- VERIFIED_USER_OBJECT_ID SOCIETY_OBJECT_ID SOCIETY_ADMIN APPROVED
```

Use `REVOKED` to remove access. Production operators should route grant command output to the deployment audit sink. The browser cannot self-assign roles. Every assignment is tied to one society, including the `SUPER_ADMIN` tier. Role management UI and platform-wide operations are later phases.

For a functional local fixture, the resident backend's existing development seed creates the society and flat. Provision a verified test user through OTP and explicitly grant the user access in the fixture database.

## Auth, tenant scope and rollout

- Resident and portal sessions use the same `sessions` collection. Portal sessions are identified by an additive `channel` field. Existing records with no channel continue to authenticate on the mobile API.
- Portal access tokens live in browser memory. Refresh tokens rotate through a Strict, HttpOnly cookie, with a Secure `__Host-` prefix in production. Browser mutations require both the configured `Origin` and `X-MyEgate-Portal: 1`. Refresh reuse is detected by the shared session service.
- Use an HTTPS reverse proxy for production. Serve the portal and API on the same HTTPS site, set the exact browser origin in `CORS_ORIGINS`, and forward SPA paths to `index.html`. Use the exact trusted proxy hop count. The production mock provider is disabled.
- Dashboard, chart, notification and detail queries require `societyId` and recheck membership and permissions on the server. The frontend scopes cached queries by session ID and society ID. A society switch discards the previous society cache.
- `admingrants` is the new collection for staff access. `communityevents`, `amenitybookings` and `vehicles` are the canonical new dashboard data sources. Shared visitor, delivery, maintenance and notice models gained optional display fields and tenant/date indexes. Existing documents need no backfill. Portal startup checks the prior mobile migration before serving traffic.
- Records with no display metadata can still be counted. Visitor analytics group record creation dates in the society timezone and show current visitor status categories. The only KPI comparison is with yesterday's visitor count. Other cards show a neutral period label.

## Phase report

| Phase | Delivered | Verification |
| --- | --- | --- |
| 1 | OTP login, resend, verification, society selection, expired and unauthorized states, session restore, route gating, and operator access grants | 3 Jest checks, 3 MongoDB/Redis API checks and 2 frontend guard tests passed before dashboard implementation |
| 2 | Responsive shell, society selector, dashboard KPIs, visitor chart, scoped activity workspaces, profile, session management, and notification read actions | 3 Jest checks, 6 MongoDB/Redis API checks, 7 frontend tests and 19 existing resident backend checks passed. Frontend and backend TypeScript builds and lint passed. Both production npm audits reported zero known vulnerabilities. |

### Added and modified files

All application files under `web/src/`, `web/backend/src/`, `web/backend/tests/` and `web/backend/docs/` were added. Each of the two web folders now contains its own package manifest, lockfile, TypeScript configuration and environment template. The portal also gained the Vite and lint configuration, HTML entry, and the two copied branding assets. Shared modifications are limited to `backend/src/auth/{models,service}.ts` and `backend/src/resident/models.ts`. See the API docs and Postman collection for the full operation inventory.

### Phase 1 inventory

- Web screens and session integration in `src/{Login,Portal,main}.tsx`, `src/{api,state,guard,types}.ts`, and `src/guard.test.ts`. The portal reused the mobile OTP contract and added bootstrap, assigned society listing, cookie refresh and account session endpoints.
- Express app and operator setup in `backend/src/{app,access,config,grant,server}.ts`. Added the `AdminGrant` model and the additive shared session channel.
- Frontend packages include React, React Router, Redux Toolkit, TanStack Query, Axios, React Hook Form, Zod, Lucide, Sonner, class styling utilities, Vite, Tailwind, ESLint and Vitest. Backend packages include Express 5, Zod, Mongoose, ioredis, JWT, Express Rate Limit, Helmet, CORS, Pino, Swagger UI, Jest and Supertest. Exact versions are pinned in the two lockfiles.

### Phase 2 inventory

- Responsive shell and dashboard views in `src/components/{AdminLayout,Brand}.tsx`, `src/dashboard/`, `src/{format,format.test}.ts` and `src/style.css`. Added Recharts and bundled Inter. The shadcn-style button and theme tokens are shared across the portal.
- Dashboard and inbox endpoints in `backend/src/dashboard.{routes,service,models}.ts`. The three new collections support real event, booking and vehicle reads. The existing shared models supply resident occupancy, visitor, maintenance, notice, delivery and notification records.
- The 1440px dashboard preview and browser checks used a local in-memory fixture. The smoke passed sign-in, the 30-day range control, inbox read state, society switching, tablet navigation, mobile-width layout, session restoration and logout. The MongoDB tests ran separately against disposable services. The approval reviewer blocked a combined browser-and-database cleanup command because it could not verify the cleanup target.

### Remaining phases

Society setup, resident writes and approval actions, visitor and delivery lifecycle operations, assignments, billing, exports, audit log storage, and Socket.IO synchronization remain scheduled for later phases. The dashboard links open the read workspaces available today. Live SMS acceptance and production deployment require the configured infrastructure. The brief was available as text and the reference image was absent, so the design uses the supplied tokens and existing MyEgate artwork.

See [current API and screen mapping](backend/docs/API_INTEGRATION.md) for live dashboard reporting, tenant selection and the data audit.

### Developer sign-in

Start MongoDB and Redis locally. Configure these settings in `web/backend/.env` along with the required signing secrets.

```dotenv
NODE_ENV=development
HOST=127.0.0.1
MONGODB_URI=mongodb://127.0.0.1:27017/myegate_admin_dev
REDIS_URL=redis://127.0.0.1:6379
OTP_PROVIDER=mock
CORS_ORIGINS=http://localhost:5173
ENABLE_DEV_LOGIN=true
DEV_LOGIN_OTP=123456
DEV_LOGIN_ALLOWED_MOBILES=+919000000001,+919000000002
```

From `web/backend`, run `npm run seed:dev` and `npm run dev`. Open the Vite portal, leave the country code set to **+91**, and enter **9000000001** for Super Admin or **9000000002** for Society Admin. Select **Continue**, enter the configured code, and select **Verify OTP**. The seed also creates resident and security guard fixtures while portal access requires an administrator assignment.

The development API provides `GET /api/v1/auth/dev/status` and `POST /api/v1/auth/dev/login` when enabled. Set `ENABLE_DEV_LOGIN=false` for the regular OTP flow. Use the configured SMS provider for real OTP delivery.

See [Society Setup](backend/docs/SOCIETY_SETUP.md) for platform operator provisioning, the registration wizard, management APIs, and rollout details.
