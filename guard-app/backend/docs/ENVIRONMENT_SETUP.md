# Environment setup

All settings are validated with Zod at startup (`src/config/env.ts`). An invalid or missing value stops the process with a `ConfigurationError` that names the setting and never prints its value. `.env.example` lists every setting, and an automated test fails if a validated setting is missing from it.

## Required

| Variable | Notes |
|---|---|
| `MONGODB_URI` | `mongodb://` or `mongodb+srv://`. The **same database** as the central backend. |
| `MONGODB_DB_NAME` | Only if the URI has no database name |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_HASH_SECRET` | 32+ chars each. Use the **same values as `backend/.env`** so token formats are compatible. Sessions stay isolated by channel. |
| `OTP_HMAC_SECRET` | 32+ chars; may differ from the central backend's. All four secrets must be different from each other. |
| `OTP_PROVIDER` | `fast2sms` or `msg91` in production (with `OTP_PROVIDER_API_KEY`; MSG91 also needs `OTP_PROVIDER_TEMPLATE_ID`). `mock` is refused in production. |

Generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

## Operational

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | development | `production` enables every production guard below |
| `HOST`, `PORT` | 127.0.0.1, 5002 | use `0.0.0.0` in containers or for phones on the LAN |
| `CORS_ORIGINS` | none | browser origins only (native apps send none); HTTPS in production |
| `TRUST_PROXY_HOPS` | 0 | number of proxies in front (needed for correct per-IP rate limits) |
| `REDIS_URL` | none | shared rate limits and Socket.IO fan-out across instances; MongoDB is used for limits without it |
| `REALTIME_PROVIDER` | socketio | `none` on serverless hosts |
| `JOBS_ENABLED`, `JOB_INTERVAL_SECONDS` | 1, 5 | run jobs in exactly one place |
| `STORAGE_PROVIDER` | none | `s3` in production (`STORAGE_BUCKET`, `AWS_REGION`, credentials or an instance role); `local` (`UPLOAD_DIR`) for development only |
| `EXPO_ACCESS_TOKEN` | none | only if Expo enhanced push security is on |
| `APPROVAL_EXPIRY_MINUTES` | 15 | how long a resident has to decide |
| `SHIFT_GRACE_MINUTES` | 30 | early/late window around a shift |
| `OVERSTAY_MINUTES` | 240 | threshold for `/visitors/overstay` |
| `ESCALATION_AFTER_SECONDS` | 120 | earliest escalation |
| `UPLOAD_RETENTION_DAYS` | 90 | visitor and parcel photo retention |
| `SIGNED_URL_TTL_SECONDS` | 300 | file URL lifetime |
| `INTERNAL_SERVICE_TOKEN` | none | 32+ chars; enables `/internal/*` for the admin portal backend (404 when unset) |
| `MIN_APP_VERSION`, `LATEST_APP_VERSION` | 1.0.0 | forced and optional update |
| `MAINTENANCE_MODE` | 0 | 503 for everything except health, version and languages |
| `API_DOCS_ENABLED`, `API_DOCS_USER`, `API_DOCS_PASSWORD` | on outside production | in production, Swagger needs `API_DOCS_ENABLED=1` and a 16+ char password |
| `LOG_LEVEL` | info | Pino; secrets, tokens, OTPs and phone numbers are redacted |

## Demo only (refused in production)

`DEMO_MODE`, `DEMO_OTP_ENABLED`, `DEMO_OTP`, `DEMO_OTP_ALLOWLIST`. See DEMO_SETUP_GUIDE.md.

## Production checks enforced at startup

- No `mock` OTP provider, no `local` storage, no demo settings.
- HTTPS-only `CORS_ORIGINS`.
- Secrets at least 32 characters and all different.
- A password on Swagger if it is enabled.

## Local test infrastructure

- `npm test` uses mongodb-memory-server; nothing else is needed.
- The cross-service E2E (`npm run test:e2e`) needs `TEST_MONGODB_URI` (a replica set) and `TEST_REDIS_URL`. On Windows machines where App Control blocks the bundled `mongod`, start a `MongoMemoryReplSet` from `guard-app/backend/node_modules/mongodb-memory-server` and use its URI. Start Redis with `redis-server --port 6380 --save ""`.
