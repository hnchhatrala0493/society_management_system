# API test report

Executed on 2026-12-04 on Windows 11, Node 24.21. All numbers below come from runs in this session; nothing is estimated.

## Results

| Suite | Command | Result |
|---|---|---|
| Guard API unit and integration (Jest + Supertest, in-memory MongoDB) | `npm test` | **158 passed, 0 failed** (14 suites) |
| Cross-service E2E: central API + Guard API on one database | `npm run test:e2e` (MongoDB replica set + Redis) | **4 passed, 0 failed** |
| Central backend Jest | `npm test` in `backend/` | **50 passed, 0 failed** (5 suites) |
| Central backend integration specs | `node --test tests/*.spec.cjs` in `backend/` | **31 passed, 0 failed** |
| Guard API lint / typecheck (src + tests) / build | `npm run lint`, `npm run typecheck`, `npm run build` | all exit 0 |
| Guard App typecheck / lint | `npx tsc --noEmit`, `npx expo lint` in `guard-app/` | both exit 0 |
| Production dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |

Before this work the Guard API suite had 74 tests, all passing. All 74 still pass; one assertion was updated deliberately, because the OpenAPI servers list now starts with `/api/v1/guard`.

## Endpoint coverage

`npm run docs:api` scans the test sources: **172 of 172** routes are requested by at least one automated test (one of them, `GET /files/:id`, through the signed URL the API returns). This measures whether an endpoint is called, not branch coverage.

## Guard API suites

| File | Tests | Covers |
|---|---|---|
| `auth.test.ts` | 19 | India-only numbers; identical send-otp response for guards, residents and unknown numbers with SMS only to guards; unknown and resident numbers can never verify; `GUARD_INACTIVE`, `ACCOUNT_SUSPENDED`, `SOCIETY_UNAVAILABLE` after a correct code; mobile cross-check; duplicate verify; guard response shape; limits, attempts, expiry, resend; refresh rotation and reuse, logout, `me`, channel isolation |
| `visitors.test.ts` | 20 | registration, approval gating, check-in/out races, cancel, module switches (including the admin-portal default) |
| `passes.test.ts` | 8 | QR verification without consumption, atomic single-use and multi-use redemption, replay, revocation |
| `operations.test.ts` | 14 | parcels, daily help, vehicles, shifts, incidents, notifications, uploads, reports |
| `sync.test.ts` | 7 | offline batch: idempotency, conflicts, no approval bypass |
| `system.test.ts` | 11 | health, readiness, DB outage 503, OpenAPI, envelopes, environment validation, Socket.IO rooms |
| `v1.test.ts` | 33 | every v1 capability (list below) |
| `coverage.test.ts` | 8 | remaining routes: approval resend/cancel, service-provider, cab and delivery exits, history, reports, incident updates and events |
| `sms.test.ts` | 13 | Fast2SMS service with a mocked provider: Quick SMS and DLT payloads, key in the Authorization header, error mapping (invalid key, low balance, template/DLT, provider down, non-JSON), timeout, no key or OTP in errors; configuration validation; one SMS per double tap (send lock), provider failure leaves no challenge, resend invalidates the old code, unknown numbers never reach the provider, hourly limit |
| `shift-authorization.test.ts` | 8 | sign-in before a shift, after it, with no shift, during it; 15 gate operations refused off duty with `GUARD_SHIFT_REQUIRED` while profile, shifts, attendance, notifications and settings work; on-duty operation works; shift ending mid-session and the next shift re-enabling; suspended user and inactive society; society without an active gate; cross-society 404 and caller-only duty status |
| `dev-inbox.test.ts` | 7 | random six-digit codes; provider switching (mock, Fast2SMS, MSG91 with central variable names); inbox and mock refused in production, inbox needs mock; mock records only when enabled; loopback-only route (forged X-Forwarded-For refused); sign-in using a code read from the inbox with the real generator: wrong and replayed codes fail; route absent unless enabled |
| `seed-demo.test.ts` | 4 | demo seed structure, idempotency, sign-in and isolation, reset scope, production refusal |
| `env-example.test.ts` | 2 | `.env.example` lists every validated setting and parses |

### `v1.test.ts` in detail

- v1 prefix shares the router with `/api/guard`; health, readiness, app version, languages; no stack traces in errors.
- Maintenance mode blocks operations but not health or version.
- Demo OTP works only for allowlisted numbers, and production refuses demo configuration.
- Unregistered numbers get the generic response and can never verify; refresh alias rotation; `me`; session list and revocation of another session.
- Invalid token gives 401; deactivated guard gives `GUARD_NOT_AUTHORIZED`; suspended user gives 401.
- Device binding, heartbeat, session-authoritative device registration.
- Internal API: 401 without the token, another society's revoke gives 404; revoked device locked out at API and at sign-in.
- Society, gates (types and operations), settings (`autoApproveOnTimeout: false`), category codes and required fields, permissions (`visitors:approve` denied), delivery companies, emergency contacts, language.
- Towers, floors, unit search (`A-101`), residents as display names with no phone numbers; cross-society unit 404.
- Category codes and conditional fields; strict bodies reject a client `societyId` or `status`; search by name and by 6+ phone digits; status; resend cooldown; lifecycle filter.
- **Full workflow:**
  - create, then pending list, then no guard approve (404), then check-in blocked (`APPROVAL_PENDING`);
  - resident approves, then approved list, then check-in, then duplicate check-in (`ALREADY_CHECKED_IN`);
  - another society cannot check out (404), but the same society's other gate checks out; then `ALREADY_CHECKED_OUT`;
  - timeline with resident actor and gate names, and the same timeline through the internal API.
- Rejection is final; a gate cannot check in a visitor registered at another gate.
- Escalation notifies the admin once, never approves, `ALREADY_ESCALATED`.
- Expiry job: once per request, `EXPIRED` lifecycle, `APPROVAL_EXPIRED` on check-in, a late approval cannot apply.
- Overstay list; dashboard counts per society; today view.
- Passes: verify by code, redeem idempotently by `clientRequestId`, replay gives `PASS_ALREADY_USED`, status `USED`; pass id with another pass's token gives 404; other society 404; multi-use limits.
- Delivery handover modes and the `GATE_ONLY` policy.
- Daily help entry/exit notifications, masked phone, cross-society 404.
- Vehicle entry (resident vehicle), unknown vehicle refused, search, exit by number.
- Shift current, start (409 on repeat), schedule, handover with pending visitors, own-handover refusal, acknowledgement, end, history.
- Push token register/remove; a failed push is kept in the inbox and retried until delivered.
- Uploads: fake image refused, signed URL works with `no-store`, tampered signature gives 403, other society 404, PDF attachment.
- Sync bootstrap: no phone numbers, no pass tokens, no other society; offline visitor `PENDING`, duplicate detection, offline check-in gives `CONFLICT APPROVAL_PENDING`.
- Events emitted under the original and v1 names.

## Cross-service E2E (`tests/e2e/cross-service.spec.cjs`)

Real central API and real Guard API, one MongoDB replica set, Redis. Nothing mocked between the two services.

1. A super admin creates two societies through the central API.
2. Each society admin creates a tower, flats, gate and guard, and assigns the gate.
3. Residents join flats.
4. The guard signs in to the Guard API and gets the admin-assigned society and gate; a resident token is refused by the Guard API.
5. The guard starts a shift, finds unit A-101 and registers a visitor.
6. The resident sees the same record in the central `GET /visitors/pending`; the neighbour does not; the shared inbox holds `VISITOR_REQUESTED`.
7. Check-in before approval is refused. Approval is refused for the guard (404), the neighbour (404) and the admin (403). The resident approves through the central API.
8. The decision watcher notifies the guard (`VISITOR_APPROVED`), and `canCheckIn` becomes true.
9. Another society's guard is refused (404); check-in works; a second check-in gets `ALREADY_CHECKED_IN`; check-out works.
10. The resident and the admin read the same single record (`CHECKED_OUT`) from the central API; another society's admin gets 404.
11. The internal timeline shows `CREATED`, `APPROVED`, `CHECKED_IN` and `CHECKED_OUT` from both services' audit logs.
12. A rejection in the central API makes the gate refuse entry (`VISITOR_REJECTED`).
13. A guard cancellation makes a later resident approval fail (409).

This run found a real defect (societies created in the admin portal had the visitors module treated as disabled by the Guard API). It was fixed and a regression test added. See SECURITY_AUDIT.md.

## Not covered by automated tests

- The Socket.IO **Redis adapter** across two instances. The single-instance socket path is tested; the multi-instance path needs a staging check.
- Real SMS delivery: Fast2SMS is tested with a mocked HTTP provider; the account key and wallet were checked with the Fast2SMS wallet API (no SMS sent). MSG91 and real S3 are not exercised. The adapters are exercised only through the mock OTP provider and local storage.
- Guard App UI flows on a device (there is no automated mobile UI test). Typecheck and lint only.

## How to reproduce

```bash
cd guard-app/backend
npm ci && npm test && npm run lint && npm run typecheck
# E2E: start a MongoDB replica set and Redis, then
TEST_MONGODB_URI=<replica-set-uri> TEST_REDIS_URL=redis://127.0.0.1:6380/15 npm run test:e2e
```
