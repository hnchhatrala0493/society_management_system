# Deployment readiness

MyEgate Society Management System · 2026-12-10

**Verdict: not ready for production.** Two critical items need the owner (SEC-01 credential rotation, DEP-02 SMS IDs), and no mobile flow has been run on a phone. Nothing was deployed and no environment variable was changed by this audit.

## Release blockers

| # | Item | Owner action |
|---|---|---|
| 1 | SEC-01: Atlas credential in Git history | Change the database password, restrict Atlas network access, review access logs, make the repository private or rewrite history |
| 2 | DEP-02: Admin API will not start | Add `FAST2SMS_SENDER_ID` and `FAST2SMS_MESSAGE_ID` (approved DLT route) to the Admin API environment |
| 3 | QA-01: no device testing | Run the phone checklist in [TESTING_REPORT.md](TESTING_REPORT.md) on Android and iOS |
| 4 | Store builds | Run EAS builds for both apps (identifiers are now `com.myegate.resident` and `com.myegate.guard`) |
| 5 | Account deletion | Required by the app stores; not built |
| 6 | SEC-07 | Remove test accounts from `PORTAL_PLATFORM_ADMIN_IDS` |

## Per service

| Service | Host | Build | Configuration needed | State |
|---|---|---|---|---|
| Resident API (`backend/`) | Vercel (Express) or Docker | `npm run build` passes | Existing | The deployed `/api/v1/ready` answered `CONFIGURATION_UNAVAILABLE` (4 Dec, not re-checked); see its Vercel logs |
| Admin API (`web/backend/`) | Vercel (Express, `app.cjs`) | Build passes | DLT IDs (DEP-02); Redis | Blocked |
| Admin Web (`web/`) | Vercel (static, SPA rewrite) | Build passes | API URL | Ready to build |
| Guard API (`guard-app/backend/`) | Vercel (Express, new `app.cjs`) | Build passes | See below | Runs on Vercel (answered `GUARD_NOT_AUTHORIZED`, so it reaches the database) |
| Guard App web (`guard-app/`) | Vercel (static, new `vercel.json`) | `expo export -p web` passes | `EXPO_PUBLIC_API_BASE_URL` | Ready to build |
| Resident App, Guard App | App stores via EAS | Type-check and lint pass | Production API URLs (HTTPS), Firebase file for Android push | Not built |
| Landing page | Static | Build passes | – | Brochure form has no API (API-03) |

## Guard API on Vercel

Set in the Vercel project's environment (Root Directory `guard-app/backend`):

| Setting | Value |
|---|---|
| `MONGODB_URI` | The same database as the Resident and Admin APIs |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_HASH_SECRET`, `OTP_HMAC_SECRET` | The same values as the Resident API |
| `OTP_PROVIDER` | `fast2sms` with `FAST2SMS_API_KEY` and `FAST2SMS_ROUTE=q`, or `AUTH_SMS_OTP_ENABLED=false` |
| `OTP_MODE` | `live` (`DEMO_MODE` and `DEMO_OTP_ENABLED` off) |
| `STORAGE_PROVIDER` | `s3` with a private bucket, or `none` (DEP-03) |
| `REALTIME_PROVIDER`, `JOBS_ENABLED` | `none`, `0` (no sockets or interval jobs on serverless) |
| `CORS_ORIGINS` | HTTPS origins only |

The function logs `Environment validation failed` with the names of any settings that are wrong.

A guard can sign in only if they exist in that database with an ACTIVE guard record, an ACTIVE society and an assignment to an ACTIVE gate. Add guards in **Admin Web → Security Guards** (built today).

## Local development notes

- `guard-app/backend/.env` will no longer start as it is (SEC-03): use `HOST=127.0.0.1` for a fixed OTP, or `OTP_MODE=live` with Fast2SMS for phone testing.
- `app/.env` points at `192.168.29.210`; this PC is currently `192.168.1.82`. `guard-app/.env` defines `EXPO_PUBLIC_API_BASE_URL` twice (DEP-04).
- CI: `.github/workflows/myegate-apps.yml` (new) runs build, lint and unit tests for everything outside `backend/`. It has not yet run on GitHub.
