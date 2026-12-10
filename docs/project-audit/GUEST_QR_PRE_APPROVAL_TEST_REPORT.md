# Guest QR pre-approval: test report

MyEgate · 2026-12-10

All results below come from real runs on this machine against an isolated in-memory MongoDB replica set and a throwaway Redis container. No staging or production database was used. Nothing was deployed.

## The 15 requested scenarios

| # | Scenario | Backend (automated) | Frontend |
|---|---|---|---|
| 1 | Valid QR code | Pass. Guard E2E tests 4 and 9; `passes.test.ts` "verifies a valid pass"; `visitor-management.test.ts` full flow | Type-checked and linted. Not run on a phone (see below) |
| 2 | Invalid QR code | Pass. `PASS_INVALID` for an unknown token (`passes.test.ts`, new audit test) | Server message shown |
| 3 | Expired QR code | Pass. `PASS_EXPIRED` (E2E test 5, `passes.test.ts`) | Server message shown |
| 4 | Cancelled invitation | Pass. `PASS_REVOKED`, also after validation (E2E test 6) | Server message shown |
| 5 | Already-used QR code | Pass. `PASS_ALREADY_USED` and a replay test | Server message shown |
| 6 | QR from another society | Pass. `PASS_INVALID` (E2E test 17, `passes.test.ts`) | – |
| 7 | Guard from another society | Pass (E2E tests 8 and 17) | – |
| 8 | Guard without a gate assignment or shift | Pass. A guard with no current shift gets 403 when validating or admitting (E2E test 7). A guard naming a gate they are not assigned to gets 403 `GATE_NOT_ASSIGNED` (E2E test 8) | The off-duty screen is shown |
| 9 | Unauthorized user | Pass. No token, a resident token, or another guard's confirmation are all refused (E2E test 7, full-flow test) | – |
| 10 | Duplicate simultaneous scans | Pass. 4 parallel check-ins give 1 entry (`passes.test.ts`); concurrent confirmations admit 1 (E2E test 19) | The confirm button is disabled while busy |
| 11 | Resident cancels while the guest is arriving | Pass. Cancelled after validation is refused at both validate and confirm (E2E test 6). After a refusal, cancellation still works (new E2E test 21) | – |
| 12 | Guest entry and exit | Pass. Check-in, pre check-out, check-out and duration (E2E tests 13–15, full-flow test). Used invitations are listed under COMPLETED (new E2E test 22) | – |
| 13 | Network failure during scanning | Not automatable here. By code review: a failed request shows the error and keeps the scanned guest on screen, so the guard can retry. Repeating a confirmation that already succeeded answers `ALREADY_CHECKED_IN` rather than admitting twice | Needs a phone run |
| 14 | Camera permission denied | Not automatable here. By code review: there's a message for a denied permission, an "Open phone settings" button for a blocked one, and a typed entry code fallback | Needs a phone run |
| 15 | Invalid visit date | Pass. Arrival in the past, departure before arrival, and **more than 30 days ahead (new)** all return 409 `INVALID_WINDOW` (E2E test 1) | The form refuses past dates before sending |

## New tests added

| File | Test |
|---|---|
| `guard-app/backend/tests/visitor-management.test.ts` | Guard refuses entry after a scan. The refusal needs a fresh scan; a short reason is refused; it is audited and the household is notified with the reason; the validation is used up; nothing is consumed; a new scan still admits |
| `guard-app/backend/tests/visitor-management.test.ts` | Every scan is audited, accepted or refused, and the token never appears in the audit log |
| `guard-app/backend/tests/e2e/visitor-management.spec.cjs` | 21. Refusal across both APIs: another guard cannot refuse; both residents of the flat are notified and the neighbour is not; the invitation stays ACTIVE; the resident can still cancel; the cancelled QR is refused |
| `guard-app/backend/tests/e2e/visitor-management.spec.cjs` | 22. A used invitation moves from CHECKED_IN to COMPLETED and drops out of UPCOMING |
| `guard-app/backend/tests/e2e/visitor-management.spec.cjs` | Test 1 extended: a visit more than 30 days ahead is refused |

During development one new assertion failed because the test pass was stored without a `useCount` field, which counts as 0. The assertion was corrected to check the effective count. That was a test problem, not a product bug.

## Full regression run (after all changes)

| Step | Result |
|---|---|
| Resident API: build, lint | Pass |
| Resident API: Jest | 54 / 54 |
| Resident API: integration specs | 182 / 182 |
| Admin API: build, lint | Pass |
| Admin API: Jest | 81 / 81 |
| Admin API: specs | 114 / 114 |
| Admin Web: build, lint | Pass |
| Admin Web: Vitest | 42 / 42 |
| Guard API: type-check, lint | Pass |
| Guard API: Jest | 236 / 236 (was 234) |
| Guard API: cross-service E2E | 38 / 38 (was 36) |
| Guard App: type-check, lint | Pass |
| Guard App: web export | Pass |
| Resident App: type-check, lint | Pass |
| Resident App: web export | Pass |
| Landing page: build | Pass |
| Landing page: tests | 19 / 19 |
| **Total tests** | **766 passed, 0 failed** |

The Admin API demo-request spec, which failed intermittently earlier today (QA-05), passed in this run.

## Not verified

These need a physical phone and are part of QA-01 in [TESTING_REPORT.md](TESTING_REPORT.md):

- Camera scanning of a real printed or on-screen QR, and the flashlight.
- The camera permission prompt, and the denied and blocked states.
- The share sheet with the QR picture on Android and iOS.
- The scanner's behaviour with the network switched off.

## Phone checklist for this feature

1. On the Resident App, invite a guest. Check that a QR and an entry code are shown.
2. Tap **Share QR Code** and send the picture to another phone. Tap **Share Entry Code** too.
3. On the Guard App, open **Scan QR** and deny the camera permission. Check the message, then allow it.
4. Scan the shared picture. Check the guest details, the masked mobile number and the flat.
5. Tap **Reject entry**, pick "ID does not match" and confirm. Check that the resident receives "Entry refused at the gate" and that tapping it opens the invitation.
6. Scan again and tap **Approve entry**. Check that the resident receives "Visitor arrived".
7. Scan again. Check that it offers check-out, then confirm the exit.
8. Scan once more. Check that it shows "This pass has already been used".
9. Invite another guest, cancel the invitation, then scan it. Check that it shows "cancelled by the resident".
10. Turn on airplane mode and scan. Check that the error is shown and that scanning works again once the network is back.
