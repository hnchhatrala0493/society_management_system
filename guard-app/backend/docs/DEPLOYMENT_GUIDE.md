# Deployment guide

Nothing in this repository deploys automatically. Deploying to production, buying hosting or publishing the app to Google Play needs the owner's explicit go-ahead.

## Shape

- One Node 24 process: the REST API, Socket.IO and background jobs.
- It needs a long-running host (container, VM, Render, Railway, Fly). On serverless hosts set `REALTIME_PROVIDER=none` and `JOBS_ENABLED=0`, and run the jobs elsewhere.
- It uses the **same MongoDB** as the central backend. Redis is optional for a single instance and required for more than one.
- Background jobs: resident decisions, request expiry, push retries, shift reminders and upload retention. With several instances, set `JOBS_ENABLED=1` on exactly one. The jobs are idempotent and claim work atomically, but running them once avoids duplicate effort.

## Container

```bash
docker build -t myegate-guard-api guard-app/backend
docker run --env-file guard.env -p 5002:5002 myegate-guard-api
```

- Multi-stage build; production dependencies only; runs as the non-root `node` user.
- Listens on `0.0.0.0:5002`.
- `HEALTHCHECK` calls `/api/v1/guard/health`.
- No configuration is baked into the image; pass everything as environment variables or secrets.

## Health and readiness

| Endpoint | Use |
|---|---|
| `GET /api/health`, `GET /api/v1/guard/health` | Liveness. No database access; stays up during a database outage. |
| `GET /api/ready`, `GET /api/v1/guard/ready` | Readiness. Pings MongoDB; returns 503 `NOT_READY` when the database is down. Reports `maintenanceMode`. |

## Production checklist

1. **Secrets** in the platform's secret store:
   - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and `AUTH_HASH_SECRET` with the **same values as the central backend**;
   - `OTP_HMAC_SECRET`;
   - `INTERNAL_SERVICE_TOKEN`, shared with the admin portal backend only.
2. `NODE_ENV=production`, plus:
   - a real `OTP_PROVIDER` and its key;
   - `STORAGE_PROVIDER=s3` with a **private** bucket;
   - HTTPS `CORS_ORIGINS` (only if a web client exists);
   - `TRUST_PROXY_HOPS` matching the load balancer;
   - `REDIS_URL`.
3. Leave every `DEMO_*` variable unset. Startup fails if any is on.
4. Swagger is off by default in production. To enable it, set `API_DOCS_ENABLED=1` and a `API_DOCS_PASSWORD` of 16+ characters.
5. TLS terminates at the load balancer. Socket.IO needs WebSocket upgrade enabled, and sticky sessions if you allow the polling transport (the app uses WebSocket only).
6. The S3 bucket policy denies public access; the API serves files only through presigned URLs (`SIGNED_URL_TTL_SECONDS`).
7. Index creation is additive: the first start creates the `guard_*` indexes on shared collections and the guard-owned collections. Run the first start against a staging copy of the database, then production.
8. Set `MIN_APP_VERSION` and `LATEST_APP_VERSION` for each app release, and toggle `MAINTENANCE_MODE=1` for planned work.

## Rollout order

1. Deploy the Guard API next to the central backend, sharing the database.
2. Smoke test:
   - `/ready` returns 200;
   - a staging guard signs in;
   - register, approve (Resident API), check in and check out;
   - `/api-docs.json` is unreachable without credentials.
3. Configure the admin portal backend with the API URL and `INTERNAL_SERVICE_TOKEN` (for device revocation and timelines).
4. Release the Guard App build with `EXPO_PUBLIC_API_BASE_URL=https://<guard-api-host>/api` (EAS environment per profile).

## Rollback

- The API adds only optional fields and `guard_` indexes, so rolling back the container image is safe.
- The `/api/guard` alias keeps older app builds working on newer servers.

## Monitoring

- Pino JSON logs with `X-Request-Id`.
- Alert on 5xx rate, readiness failures, `BackgroundJob` rows with `kind: 'guard.push.retry'` and `status: 'FAILED'`, and `OTP_COOLDOWN` / `RATE_LIMITED` spikes.
