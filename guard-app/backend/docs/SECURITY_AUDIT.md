# Guard API security audit

Scope: `guard-app/backend` and its integration with the central backend and the Guard App, as of 2026-12-04. Every control below is enforced in code. Where an automated test covers it, the test file is named.

## Controls

| Area | Control | Evidence |
|---|---|---|
| HTTP headers | Helmet-based secure headers on every API, health, readiness and docs response; `x-powered-by` off; `Cache-Control: no-store` on API responses | `src/middlewares/security.ts`, `src/app.ts` |
| CORS | Allowlist only (`CORS_ORIGINS`); HTTPS-only in production; native apps need none | `env.ts` production checks |
| Body limits | JSON 256 KB; strict Zod schemas (unknown fields rejected), so a client cannot inject `societyId`, `guardId`, `status` or `decisionBy` | `v1.test.ts` (strict bodies) |
| Authentication | OTP stored only as an HMAC; atomic attempt counting; per-number, per-IP and per-device limits; rotating refresh tokens with reuse detection | `auth.test.ts` |
| Session isolation | `channel: 'guard'`; resident and admin tokens refused, and vice versa | `system.test.ts`, `cross-service.spec.cjs` |
| Authorization | Society and gate derived from the guard's current shift, never from the client; cross-society ids give `404` | `v1.test.ts`, `operations.test.ts`, `cross-service.spec.cjs` |
| Approval integrity | Guards cannot approve (no endpoint; the central API also refuses guards); check-in requires `APPROVED` + `decisionBy` + unexpired, atomically; no auto-approval on timeout; escalation never changes status | `v1.test.ts`, `visitors.test.ts`, `cross-service.spec.cjs` |
| Offline sync | Same services as online; offline visitors start `PENDING`; unapproved check-in comes back `CONFLICT`; per-record idempotency | `sync.test.ts`, `v1.test.ts` |
| QR passes | Only SHA-256 digests stored; the QR carries an opaque token only; verification does not consume; redemption is atomic and idempotent; manual code is derived from the digest; id alone is never enough | `passes.test.ts`, `v1.test.ts` |
| Device control | Device binding at sign-in; admin revocation kills sessions and push tokens; revoked device refused at sign-in, refresh, every request and socket re-validation | `v1.test.ts` |
| Internal API | Disabled (404) unless `INTERNAL_SERVICE_TOKEN` is set; timing-safe comparison; separate rate limit; society-scoped | `v1.test.ts` |
| Privacy | Residents shown only as display names; resident phone numbers never returned (directory, bootstrap, visitor views); daily-help numbers masked; no ID documents or financial data handled | `v1.test.ts` |
| Uploads | Magic-byte type check (JPEG/PNG/WebP/PDF), size limits, per-society keys, private storage; short-lived signed URLs (HMAC locally, S3 presigned in production); tamper gives 403; retention job | `v1.test.ts`, `operations.test.ts` |
| Biometrics | No facial recognition or biometric identification anywhere | code review |
| Logging | Pino with redaction of authorization headers, tokens, OTPs, passwords, phone numbers and bodies; request ids; audit log of every write | `src/config/logger.ts` |
| Errors | Uniform envelope; no stack traces, connection strings or internals in responses | `v1.test.ts` |
| Configuration | Zod validation at startup; production refuses mock OTP, local storage, demo OTP, non-HTTPS CORS and short or reused secrets | `system.test.ts`, `v1.test.ts`, `env-example.test.ts` |
| Demo data | Synthetic numbers only; demo OTP only for allowlisted numbers outside production; seed and reset refuse production and non-demo databases | `seed-demo.test.ts` |
| Dependencies | `npm audit --omit=dev`: **0 vulnerabilities** (2026-12-04) | command output |

## Issues found and fixed during this work

1. **Module rule mismatch (functional and availability).** The Guard API required `moduleConfig.visitors === true`, but the canonical Resident API treats a missing switch as enabled. Every society created through the admin portal was therefore locked out of the Guard App. The cross-service E2E caught it. The rule now matches the central backend (enabled unless explicitly `false`), with a regression test.
2. **Broken regexes.** In `directory.service.ts` and `vehicle.service.ts`, `'\s'` inside string literals produced a literal `s`, so whitespace-tolerant tower and vehicle-number matching did not work. Fixed to `\\s`.
3. **Unemitted events.** `incident.updated` was declared but never published. It is now emitted on create and update, with a test.

## Residual risks and recommendations

| Risk | Severity | Recommendation |
|---|---|---|
| The central backend still exposes its own gate endpoints (`/api/v1/visitors/entry-request`, `/check-in`, `/check-out`) alongside the Guard API | Low (identical predicates, same record) | Deprecate them once the Guard App ships on v1 |
| The legacy central `backend/src/guard/visitors.ts` path still requires `visitors === true` | Low (the Resident App does not call it) | Align or remove in the central backend |
| OTP challenges live in MongoDB (HMAC + TTL), not Redis as the spec suggested | Low | Acceptable; switch only if OTP volume requires it |
| The Redis Socket.IO adapter is not covered by an automated test | Medium for multi-instance deployments | Verify in staging with two instances before scaling out |
| Without `REDIS_URL`, rate limits use MongoDB counters | Low | Set `REDIS_URL` in production |
| The Guard App has no persistent offline queue yet | Medium (operational) | Build the queue on `/sync/events`; the server side is ready |
| The Resident App does not yet register push tokens or show pending approvals | High for the end-to-end experience | Resident App work: call `/api/v1/visitors/pending` and register Expo tokens |
| Device revocation is API-only | Medium | Add the admin portal UI on the `/internal` endpoints |
