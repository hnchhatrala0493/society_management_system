# Testing report

MyEgate Society Management System · final run 2026-12-10, after all fixes

## Environment

- Windows 11, Node 24.
- **Databases:** a throwaway MongoDB 7.0 replica set (`mongodb-memory-server`, loopback) and a throwaway Redis 7 container (loopback). No staging or production database was used, nothing destructive ran against shared data, and both were stopped afterwards.
- **Browser check:** the Admin API ran against that throwaway database with the seeded development accounts, and headless Chrome drove the Admin Web.

## Results

| Package | Step | Result |
|---|---|---|
| Resident API `backend/` | build · lint | pass · pass |
| | Jest | **54 / 54** |
| | integration specs (`tests/*.spec.cjs`) | **182 / 182** (includes 3 new repair-request tests) |
| Admin API `web/backend/` | build · lint | pass · pass |
| | Jest | **81 / 81** (the Postman sync test failed before today's fix) |
| | integration specs | **113 / 114**: one flaky test (QA-05), which passed 3/3 when rerun alone |
| Admin Web `web/` | build · lint | pass · pass |
| | Vitest | **42 / 42** |
| Guard API `guard-app/backend/` | type-check · lint | pass · pass |
| | Jest | **234 / 234** (includes the new SEC-03 test and the fixed QA-04 test) |
| | cross-service E2E (Guard and Resident APIs on one database) | **36 / 36** |
| Guard App `guard-app/` | type-check · lint · web export | pass · pass · pass |
| Resident App `app/` | type-check · lint · web export | pass · pass · pass |
| Landing page | build · Vitest | pass · **19 / 19** |

**Total automated tests: 762 run, 761 passed, 1 failed (flaky, pre-existing).** All 6 builds or web exports, 6 lint runs and 3 separate type-checks pass.

The first full run of the day started before most fixes. It picked up the SEC-02 and SEC-03 changes made while it ran, so it is not a clean "before" picture. Its only failure was Admin API Jest 80/81, the Postman sync test (API-01). The demo-requests test passed in that run.

## Targeted checks for today's fixes

| Fix | Check | Result |
|---|---|---|
| SEC-02 | Spec replays the attack: a resident of another society, another society's admin and a Super Admin registered here; codes for all app scopes, username, suspension | All refused; no code stored |
| SEC-03 | Unit test: fixed OTP with `HOST=0.0.0.0` and Atlas or a mixed host list is refused; loopback host or local database is accepted; live OTP is accepted | Pass |
| QA-04 | `shift-authorization.test.ts` with the clock faked to 22:30 IST, and at real time | 8/8 and 8/8 |
| NEW-01 | Guard API serverless entry with Vercel-style settings, then with development settings | 503 `CONFIGURATION_UNAVAILABLE` naming 4 settings; then 200 `/api/health` |
| NEW-02 | `expo export -p web` for the Guard App | Exported |
| ADM-01 | Chrome against a local database: open Security Guards, add a guard with username `gate.ramesh`, employee code and gate; add a Night shift; try an ended Morning shift | Guard listed with username and gate; shift listed; ended shift refused with "A shift must end in the future"; no console errors |
| Repair requests | 3 specs: create and audit, flat and society isolation, input validation (including a foreign `flatId`), module switch, open-request limit | Pass |
| MOB-01 | `expo config` | Resolves `com.myegate.resident` for iOS and Android |

## Not tested (blocked)

| Area | Why | What to run |
|---|---|---|
| Phones (Android and iOS) | No device or emulator here | Below |
| Push delivery | Needs a device and the Firebase file | Resident receives a walk-in approval with the app closed |
| SMS OTP | Needs live Fast2SMS credentials; never used in tests | Resident and Guard sign-in with a real number |
| Admin API with its own `.env` | Refuses to start (DEP-02) | After adding the DLT IDs |
| Vercel deployments | Not deployed by this audit | Guard API `/api/health`, then a guard sign-in |
| New CI workflow | Not run on GitHub | Push a branch and check the "MyEgate apps" workflow |

## Phone checklist (QA-01)

1. Resident: sign in by OTP, password and MPIN; switch society; sign out.
2. Resident: invite a visitor and share the QR pass; the guard scans it with the camera and checks the visitor in.
3. Guard: register a walk-in with a photo; the resident approves from a push notification with the app closed.
4. Guard: sign in off duty (sees next shift), then during a shift; gate actions only work on shift.
5. Resident: raise a repair request; see it in My Requests; the office sees it in Admin Web → Maintenance.
6. Both apps: turn off the network mid-action and check the error and retry messages.

## How to rerun

1. Start MongoDB (replica set, loopback) and Redis (loopback). Set `TEST_MONGODB_URI` and `TEST_REDIS_URL`. Without both, the integration specs skip silently.
2. `backend/`: `npm run build`, then `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand` and `node --test --test-concurrency=1 tests/*.spec.cjs`.
3. `web/backend/`: the same commands.
4. `guard-app/backend/`: `npx jest --runInBand` (starts its own MongoDB) and `npm run test:e2e`.
5. `web/`: `npm run build`, `npm run lint`, `npx vitest run src`.
6. `app/`, `guard-app/`: `npx tsc --noEmit`, `npx expo lint`.
