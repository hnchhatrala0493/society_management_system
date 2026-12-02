# Changelog

## 2026-12-01 — Audit

- Recorded the first entry for the mandatory quality-gate process.
- Verified the available MyEgate snapshot using isolated services and temporary build outputs.
- Logged two portal lint findings and the Git and browser verification blockers. Application source was untouched during the audit.

## 2026-11-27 — Multi-tenant administrator portal

- The earlier implementation inventory and operating guide are recorded in MULTI_TENANT.md.


## 2026-12-01 — Existing bug fixes and verification

- Preserved the demo text validation policy while replacing an ESLint-prohibited regex.
- Retained the caught startup error as the cause of the sanitized wrapper.
- Re-ran lint, builds, 55 automated tests, and authenticated Chrome/Playwright checks on isolated data. Saved seven Roles & Permissions screenshots and logged the unresolved historical baseline blocker.


## 2026-12-01 — Fresh baseline and regression audit

- Established a local baseline with explicit ignore rules and a pre-stage secret scan.
- Created 77 screenshots of current verified fixture screens and recorded the 375 px login overflow.
- Excluded generated Expo bundles from lint discovery. Existing styling and runtime logic were untouched.
- Ran 55 automated tests and recorded outstanding native, browser and dependency-advisory blockers.


## 2026-12-01 ? Independent quality gate rerun

Validated the existing responsive login grid correction, strengthened the Playwright field-focus assertion, and recorded independent release gates and matched login captures.


## 2026-12-01 ? Final verification and commit review

Reverified login responsiveness at nine widths, preserved all baseline images, and recorded the remaining testing and approval requirements.

## 2026-12-01 — Independent gate evidence refresh

- Added a public-browser regression covering nine responsive widths on admin login and demo booking, form validation, and browser-fixture failure, retry and success.
- Updated independent release and development evidence. App source, design, and historical baselines were preserved.


## 2026-12-02 brochure regression audit

- Reject dot-segment brochure download tokens and redirects on brochure submissions.
- Add client security regression tests and record the scope and results of the brochure audit.


## 2026-12-02 Admin API loader fix

- Enable Jest VM modules in the Admin API npm test command so existing CommonJS tests can load the shared ESM code.
