# Daily Help: test report

Run on 2026-12-08 on Windows with an isolated in-memory MongoDB, local Redis and no real SMS or push.

## Results

| Suite | Passed | Failed | Before this work |
| --- | --- | --- | --- |
| Resident API, Jest | 54 | 0 | 54 / 0 |
| Resident API, integration | 152 | 0 | 147 / 0 |
| Admin API, Jest | 77 | **4** | 77 / 4, the same tests |
| Admin API, integration | 104 | **1** | 97 / 1, the same test |
| Guard API, Jest | 214 | 0 | 201 / 0 |
| Cross-service (Guard and Resident) | 24 | 0 | 23 / 0 |
| Admin Web, Vitest | 42 | 0 | 38 / 0 |
| Resident app | 6 | 0 | |
| **Total** | **673** | **5** | |

The integration and Jest rows include the feature's own tests: `backend/tests/daily-help.spec.cjs`,
`web/backend/tests/daily-help-admin.spec.cjs`, `guard-app/backend/tests/daily-help.test.ts`,
`guard-app/backend/tests/e2e/cross-service.spec.cjs` (last test), `web/src/dashboard/daily-help.test.ts`, `app/tests/daily-help.test.cjs`.

Existing failures, all in the Admin API:
- "administration requires a bearer and the documentation…": the Postman collection lacks billing, event, amenity, security and settings routes. No Daily Help route is missing.
- "developer login is opt-in…", "developer route checks inputs…", "requires an explicit test endpoint…", and integration "developer login uses only seeded administrators…": probably the edited database addresses in those tests; not investigated further.

One existing Guard test (signed URL tampering, `v1.test.ts`) fails at random about 1 run in 16, when the signature already starts with 0. It passed in the final run.

## Static checks and builds

| Project | TypeScript | Lint | Build |
| --- | --- | --- | --- |
| Resident API, Admin API, Guard API | Pass | Pass | Pass |
| Admin Web | Pass | Pass | Pass |
| Resident app, Guard app | Pass | Pass | Android bundle exported |

## Requirement coverage

| Area | Covered by automated tests |
| --- | --- |
| Resident | Add, update, other flat, other society, duplicate (also simultaneous), deactivate, reactivate, QR, attendance, module off |
| Guard | Check-in, check-out, pending, rejected, suspended, duplicate entry, exit without entry, unassigned guard, other society, forged/expired/revoked QR, retries |
| Admin | Approve, reject, suspend, reactivate, unauthorized roles, other society, filters, reports, export |
| End to end | Register, refused, approve, QR, entry, suspend, exit, history, notifications. Approval here calls the shared service; the Admin HTTP route is tested separately |
| Frontend | Form validation, request building, allowed decisions, CSV, formatting |

## Not tested

- **Screens**: no component test library is installed, so loading, error and button behaviour has no automated test, and the new screens have **not been viewed running**.
- **Physical phones**: camera scanning, photo capture, QR sharing and push are **pending**.
- Load and performance.

## Phone checklist

1. Resident app: add a helper with a photo; check the Pending label.
2. Admin Web: approve it; the resident is notified.
3. Resident app: create the QR code and share it.
4. Guard app, Daily Help: scan it, confirm entry; the resident is notified and sees "inside".
5. Guard app: check out; check the duration in the history.
6. Admin Web: suspend; the guard must now be refused.
7. Guard app: deny camera access, and go offline, and check the messages.

## Running the tests

**Always set `TEST_MONGODB_URI`.** Without it `backend/tests/environment.cjs` falls back to a remote database.

```bash
export TEST_MONGODB_URI=mongodb://127.0.0.1:<port>/ TEST_REDIS_URL=redis://127.0.0.1:6380/15
cd backend && npm test
cd ../web/backend && npm run build && node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand
node --test --test-concurrency=1 tests/*.spec.cjs   # separately: npm test stops at the existing Jest failures
cd ../../guard-app/backend && npm test && npm run test:e2e
cd ../../web && npm test
cd ../app && node --test tests/*.cjs
```
