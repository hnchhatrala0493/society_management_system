# Bug Backlog

## 2026-12-01 — MyEgate audit

### MYE-QA-001 — P3 — Demo request validation

- Description — ESLint no-control-regex error at web/backend/src/demo-requests.ts:10.
- Steps — Run npm run lint in web/backend.
- Expected — ESLint exits zero and demo text still rejects the disallowed characters.
- Actual — ESLint reports an unexpected control-character regex.
- Root cause — The validator encodes a control-character policy in a regex prohibited by ESLint.
- Affected file — web/backend/src/demo-requests.ts.
- Recommended fix — Use an equivalent character-code check and add coverage for permitted and disallowed whitespace.
- Status — Open. The available source is outside the writable workspace and baseline attribution is unavailable.

### MYE-QA-002 — P3 — Portal startup diagnostics

- Description — ESLint preserve-caught-error at web/backend/src/server.ts:55.
- Steps — Run npm run lint in web/backend.
- Expected — The startup error keeps the caught cause and the public message remains sanitized.
- Actual — The wrapper throws a new error without the original cause.
- Root cause — The catch block creates a replacement Error without passing cause.
- Affected file — web/backend/src/server.ts.
- Recommended fix — Attach cause while continuing to log only a sanitized public message.
- Status — Open. The available source is outside the writable workspace and baseline attribution is unavailable.


## 2026-12-01 — RED gate follow-up

- MYE-QA-001 — Resolved. Equivalent validator behavior verified over all UTF-16 code units and mixed strings. Lint and integration suites pass.
- MYE-QA-002 — Resolved. The portal retains the original error cause and the sanitized error message. Lint, builds, and isolated portal startup pass.

### MYE-QA-003 — P3 — Roles & Permissions society selector

- Description — The trailing status is clipped in the closed native select at 375 px. The society name and code are visible.
- Steps — Open Roles & Permissions in a 375 × 812 viewport and select Development Society.
- Expected — The selected value's useful metadata remains available on a narrow viewport.
- Actual — The closed option hides the final status characters. The society summary below still displays Active.
- Root cause — The combined option label exceeds the available text width in the native control.
- Affected file — web/src/components/SocietyRoles.tsx.
- Recommended fix — If separately authorized, use a shorter selected label or move secondary metadata outside the select.
- Status — Open, non-blocking. UI changes were outside the authorized fix scope.


## 2026-12-01 — Fresh baseline findings

### MYE-QA-004 — P2 — Login overflow at 375 px

- Reproduce — open admin login at 375×812 before entering a phone number.
- Expected — document width matches viewport.
- Actual — document scroll width 391 px. See visual-baseline/login-375x812.png.
- Root cause — the narrow login layout extends 16 px beyond the viewport. Exact CSS rule was not isolated.
- Affected area — web/src/Login.tsx and the login layout styles.
- Recommended fix — inspect the login element widths at the 375 px breakpoint and correct the narrow-width constraint after UI change approval.
- Status — Open. UI/CSS was protected by the task scope.

### MYE-QA-005 — P3 — Expo lint traversed generated bundles

- Reproduce — lint the Expo project root with existing generated .expo bundles.
- Expected — lint application sources.
- Actual — the ignore config covered dist but not .expo. ESLint attempted to process Metro outputs.
- Root cause — missing generated-folder exclusion in app/eslint.config.js.
- Fix — add .expo to the existing generated-folder ignore. The full app-root ESLint check passed.
- Status — Resolved.


## 2026-12-01 ? Independent quality gate rerun

Login responsive grid overflow is corrected in the working tree. At 375px the old form was 343px inside a 327px card. At 320px and 360px the old document overflowed. These widths now pass. Native, database and dependency gates are environment or approval blockers.


## 2026-12-01 ? Final verification and commit review

P2 login correction reconfirmed in Chrome. No new application defect was confirmed. Database startup, advisory verification and native testing remain environment or approval blockers.

## 2026-12-01 — Independent gate evidence refresh

- P0 and P1. No new application defects confirmed in executed checks.
- P2. Login overflow is resolved by b9ceebe and passed Chrome at all nine requested widths.
- P3. No new application defects confirmed in executed checks.

Windows Application Control, absent approved native toolchains/devices and missing advisory approval are verification blockers. Remaining database-dependent flows cannot be assigned a passing status.

P3 MYE-QA-003 remains open. The closed Roles & Permissions society selector can clip trailing status at 375px. The society summary still displays the status. The authenticated view was unavailable for a fresh browser check, so this pass preserved the control.


## 2026-12-02 brochure regression audit

| ID / priority | Reproduction and expected result | Actual result and root cause | Fix and evidence | Status |
| --- | --- | --- | --- | --- |
| MYE-BR-QA-001 / P1 | Submit against a fixture with a redirected POST. The request must fail without following the redirect. | Fetch defaulted to following redirects, allowing the contact payload to be replayed on a body-preserving redirect if the destination permits it. | Added `redirect: 'error'` to the brochure POST in `landingPage/brochure-api.ts`. The request-option regression case failed before and passed after. No real data was sent. | Fixed |
| MYE-BR-QA-002 / P2 | Return `.` or `..` as the download token. The client must reject the receipt. | The token regex accepted both. URL normalization could resolve them outside the intended token-bearing route. | Reject both tokens in `landingPage/brochure-api.ts`. Two regression cases failed before and passed after. | Fixed |
| MYE-ADMIN-QA-001 / P1 | Run `npm test` in `web/backend`. The foundation suite should load and execute. | The CommonJS Jest graph fails while loading the shared emitted ESM auth module, before any test executes. This path predates the landing-only brochure commit. | Reproduced in the existing test command. No Admin API code or test tooling changed in this audit. | Open, unrelated |

MYE-QA-003 (P3) remains in the historical backlog. Authenticated browser verification was blocked, so its current state was not reconfirmed.


## 2026-12-02 Admin API loader fix

MYE-ADMIN-QA-001 (P1) is resolved. Reproduction: the original npm test failed before assertions while requiring the compiled shared ESM auth module. The npm test command now enables Node VM modules. All nine existing cases reached their assertions and passed. No tests or runtime paths changed.


## 2026-12-02 change-based QA rerun

No new defect was confirmed. MYE-BR-QA-001, MYE-BR-QA-002 and MYE-ADMIN-QA-001 were reconfirmed fixed. MYE-QA-003 remains unverified because the authenticated browser prerequisites did not change. No UI code or visual baseline was modified.


## 2026-12-02 MPIN Phase 1

The MPIN audit identified implementation requirements for trust enrollment, recent OTP proof and provider purpose separation. These are next-phase security design gates. No new product defect was confirmed.


## 2026-12-02 isolated MPIN implementation

Fixed a strict TypeScript error in the new fixture navigation by using charAt for the first character of each label. The production build now passes. No existing authentication or design defect was confirmed.

## 2026-12-02 focused P0 update

ADM-SEC-01 SOURCE CORRECTED — LIVE VERIFICATION PENDING. Setup, directory and export select their policy at route registration. The setup route retains the active-society check and setup-admin requirement. Directory retains residents:read and export additionally requires residents:export. The aggregate and count retain the validated society predicate. Platform audit actions are selected by route variant.

TEST_MONGODB_URI and TEST_REDIS_URL remain unset. No live authentication, database query, Redis operation or migration ran. Verify real session and grant resolution, tenant-scoped queries, alias policies and persisted audit events on approved isolated services before closing ADM-SEC-01.
