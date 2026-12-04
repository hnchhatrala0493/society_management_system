# MyEgate Guard API

The backend for the MyEgate Guard App. It is built with Express 5, TypeScript, Mongoose 9, Zod 4, Socket.IO and Expo Push.

It shares the MyEgate MongoDB database with the Resident API (`../../backend`) and the Society Admin backend (`../../web/backend`). There is one source of truth for every shared record:

- **Shared collections, used as they are:** `users`, `sessions`, `societies`, `blocks`, `flats`, `societymemberships`, `notifications`, `visitors`, `deliveries`, `securityguards`, `gates`, `guardshifts`, `guardattendances`, `domesticstaff`, `staffattendances`, `visitorinvitations`, `visitorpasses`, `securityincidents` and `auditlogs`.
- **Guard-owned collections:** `guardotpchallenges`, `guardratelimits`, `devicetokens`, `guardpreferences`, `shifthandovers`, `syncrecords`, `vehiclevisits`, `guarduploads` and `guarddevices`.

The API only adds optional fields and indexes to the shared collections. Every index it adds is named with a `guard_` prefix. It never drops anything.

## Run locally

```bash
cd guard-app/backend
npm install
cp .env.example .env      # then fill in MONGODB_URI and the four secrets
npm run dev               # http://localhost:5002
npm run seed:dev          # optional: small society GUARDDEMO, guard +919876500001, a QR pass token
npm run seed:demo         # full demo: Green Valley Residency (60 flats) + Silver Oak Heights; needs a *demo* database
```

See [docs/DEMO_SETUP_GUIDE.md](docs/DEMO_SETUP_GUIDE.md) for the demo accounts and the allowlisted demo OTP.

**Secrets:** generate each of the four secrets separately, for example with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. The four values must differ. `.env` is git-ignored.

**Sharing tokens with the Resident API:** to use the same tokens and hashes as the Resident API, give `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and `AUTH_HASH_SECRET` the same values as `backend/.env`. Guard sessions are still isolated in both directions by the session `channel`:
- A resident token is refused by this API.
- A guard token is refused by the Resident API.

**Signing in during development:** the API never returns OTP codes. With `OTP_PROVIDER=mock` and `OTP_DEV_INBOX=1`, read each code at `http://127.0.0.1:5002/__dev/otp-inbox` on this machine (loopback clients only; refused in production and with real providers). Alternatively, use the demo OTP for allowlisted synthetic numbers: `DEMO_MODE=true DEMO_OTP_ENABLED=true DEMO_OTP=123456 DEMO_OTP_ALLOWLIST=+919000000001` (see docs/DEMO_SETUP_GUIDE.md). Startup refuses this configuration, and the mock provider, in production.

| URL | Purpose |
| --- | --- |
| `GET /api/health`, `GET /api/v1/guard/health` | Liveness check. It does not touch the database. |
| `GET /api/ready`, `GET /api/v1/guard/ready` | Readiness check. It pings MongoDB and returns 503 when the database is down. |
| `/api-docs` and `/api-docs.json` | Swagger UI and the OpenAPI 3.1 document. In production they are disabled unless `API_DOCS_ENABLED=true`, and then they need Basic auth with `API_DOCS_USER` and `API_DOCS_PASSWORD`. |
| `/api/v1/guard/*` | The guard endpoints (API v1). Full list: [docs/GUARD_API_LIST.md](docs/GUARD_API_LIST.md) and Swagger. |
| `/api/guard/*` | The same router, kept as a compatibility alias for app builds released before v1. |
| `/socket.io` | Real-time events. |

## Connecting the Guard App

In `guard-app/.env`, set:

```
EXPO_PUBLIC_API_BASE_URL=http://<your-LAN-IP>:5002/api
```

A physical phone cannot reach `localhost`. Add the app's web origin to `CORS_ORIGINS` only if you use Expo web; native apps do not send an Origin header. Never put backend secrets in `EXPO_PUBLIC_*` variables, because they are bundled into the app.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Watch mode, using tsx. |
| `npm run build` and `npm start` | Compile to `dist/`, then run the compiled server. |
| `npm test` | Jest and Supertest against an in-memory MongoDB (mongodb-memory-server). Tests never use a real database. The first run downloads a MongoDB binary. |
| `npm run lint` | ESLint. |
| `npm run typecheck` | Type-checks `src` and `tests`. |
| `npm run test:e2e` | Builds, then runs the cross-service E2E against the real central backend (needs `TEST_MONGODB_URI` replica set and `TEST_REDIS_URL`; skipped otherwise). |
| `npm run seed:demo`, `npm run demo:reset` | Idempotent demo data; reset removes only the demo societies. Both refuse production and non-demo databases. |
| `npm run docs:api` | Regenerates `docs/GUARD_API_LIST.md` from the route table. |

## Response format

Success:

```json
{ "success": true, "message": "…", "data": { } }
```

Error:

```json
{ "success": false, "message": "…", "error": { "code": "APPROVAL_PENDING", "details": [] } }
```

Every response carries an `X-Request-Id` header, which also appears in the server logs.

Lists return `{ items, pagination: { page, limit, total, totalPages, hasNextPage } }`. The maximum `limit` is 100.

## Security model

- **Sign-in:** OTP only. Codes are stored only as an HMAC. Attempts are counted atomically. Resends have a cooldown, and there are hourly per-number and per-IP limits. Refresh tokens rotate on every use, and reusing an old one revokes the session.
- **Tenant scope comes from the server:** the society, gate and guard are always derived from the guard's current shift. A shift counts as current when it is `SCHEDULED` and inside its window, give or take `SHIFT_GRACE_MINUTES`, at an `ACTIVE` gate in an `ACTIVE` society. A `societyId`, `guardId` or `status` sent by the client is rejected, because request bodies are strict.
- **Resident approval:** guards can never approve. Residents decide through the Resident API. Check-in is an atomic transition from `APPROVED` to `CHECKED_IN`, and it requires an unexpired approval recorded by a resident. Supervisor override is deliberately not implemented.
- **QR passes:**
  - Only a SHA-256 digest of each pass token is stored.
  - Each scan checks the society, revocation, the validity window, the use count, and whether the inviting resident still belongs to the flat.
  - A pass is consumed atomically, so it cannot be replayed.
- **Offline sync:** records go through the same services as online requests. They cannot set approval states, and a visitor created offline always starts as `PENDING`.
- **Idempotency:** every create takes a `clientRequestId`. Each sync record is deduplicated per user by its `clientRecordId` and a hash of its payload.
- **Logging:** logs redact authorization headers, tokens, OTPs, passwords, mobile numbers and request bodies. Every write is recorded in `auditlogs` with `actorRole: SECURITY_GUARD`.
- **Privacy:** residents appear only as a display name (for example "Priya S."). Resident phone numbers are never returned.

## Deployment notes

- **Real-time and background jobs:** Socket.IO and the background jobs need a long-running Node process, such as a VM, a container, Render or Railway. On Vercel or other serverless hosts, set `REALTIME_PROVIDER=none` and `JOBS_ENABLED=0`, and run the jobs elsewhere. The jobs are the resident-decision watcher, request expiry, push retries, shift reminders and upload retention. The app polls when the socket is unavailable.
- **Multiple instances:** set `REDIS_URL`. Rate limits are then shared and Socket.IO events fan out across instances through `@socket.io/redis-adapter`. Without it, rate limits are stored in MongoDB and each instance reaches only its own sockets (clients recover with `GET /sync/changes`).
- **Container:** `Dockerfile` (non-root, healthcheck on `/api/v1/guard/health`). See [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md).
- **Production requirements:** a real SMS provider (`fast2sms` or `msg91`), S3 storage, HTTPS `CORS_ORIGINS`, and `TRUST_PROXY_HOPS` set to match your load balancer.

## Documentation

| Document | Contents |
| --- | --- |
| [GUARD_API_LIST.md](docs/GUARD_API_LIST.md) | Generated inventory of all routes: request, response, auth, permissions, collections, implementation and test status |
| [GUARD_DATABASE_SCHEMA.md](docs/GUARD_DATABASE_SCHEMA.md) | Shared and guard-owned collections, added fields and indexes, retention |
| [GUARD_AUTHENTICATION_FLOW.md](docs/GUARD_AUTHENTICATION_FLOW.md) | OTP, tokens, sessions, device binding and revocation, demo OTP |
| [VISITOR_APPROVAL_WORKFLOW.md](docs/VISITOR_APPROVAL_WORKFLOW.md) | The single visitor state machine and who owns each transition |
| [GUARD_APP_INTEGRATION.md](docs/GUARD_APP_INTEGRATION.md) | App configuration, client behaviour, screen-to-endpoint map |
| [SOCKET_EVENTS.md](docs/SOCKET_EVENTS.md) | Rooms, events, payloads and recovery |
| [ENVIRONMENT_SETUP.md](docs/ENVIRONMENT_SETUP.md) | Every setting and the production checks |
| [DEMO_SETUP_GUIDE.md](docs/DEMO_SETUP_GUIDE.md) | Demo data, accounts and script |
| [API_TEST_REPORT.md](docs/API_TEST_REPORT.md) | Executed test results and what is not covered |
| [SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) | Controls, issues fixed, residual risks |
| [DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) | Container, checklist, rollout and rollback |
| [GUARD_BACKEND_STATUS.md](docs/GUARD_BACKEND_STATUS.md) | Readiness by area and open items |
