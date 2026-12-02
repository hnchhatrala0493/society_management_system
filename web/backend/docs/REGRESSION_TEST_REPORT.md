# Regression Test Report

## 2026-12-01 — MyEgate audit

| Command or equivalent | Result |
|---|---|
| node node_modules/typescript/bin/tsc --noEmit | PASS in all three TypeScript packages |
| npm run lint | Web and shared backend PASS. Portal backend FAIL, two errors |
| vite build --configLoader runner --outDir <temporary directory> | PASS, 2,581 modules |
| vitest run src --config <temporary read-only-compatible config> --configLoader native | PASS, 8 tests |
| tsc -p <project>/tsconfig.json --outDir <temporary directory> | PASS for both APIs |
| jest --runInBand --no-cache | PASS, 9 tests per backend |
| node --test tests/integration.spec.cjs | PASS, shared 10 and portal 13 with isolated MongoDB and Redis |
| node --test tests/greeting.test.cjs | PASS, 2 mobile tests |
| Run compiled server entry points and GET /api/v1/ready | PASS for both APIs |

The default Vitest command initially hit EPERM while writing the Vite config cache in the read-only copy. The alternate invocation ran all tests without that cache. Browser screenshot capture exited with code 2147483651. Git diff and matched current UI comparisons remain blocked. See IMPLEMENTATION_REPORT.md for workflow coverage and outstanding checks.


## 2026-12-01 — RED gate follow-up

- PASS — npm run lint in web, web/backend, and backend.
- PASS — tsc --noEmit for web, web/backend, backend and landingPage, plus emitted backend builds with temporary outDir.
- PASS — Vite production build with runner config loader and temporary output. Reported 2,583 modules and a 688.84 kB minified main chunk.
- PASS — Vitest with a temporary native config and cache disabled, 8 admin and 4 landing tests. node --test tests/greeting.test.cjs passed 2 mobile tests.
- PASS — jest --runInBand --no-cache, 9 foundation tests per backend. node --test tests/integration.spec.cjs, 10 shared and 13 portal cases against isolated MongoDB and Redis. Total 55 automated tests, excluding Playwright and predicate parity.
- PASS — Existing Playwright installation with Chrome channel and chromiumSandbox enabled. Administrator login, protected routes, refresh, logout, settings and visitor navigation, and role data with two society fixtures verified. Browser 401 responses were expected signed-out refresh attempts.
- PASS — Seven viewport widths with no document-level overflow or broken loaded images in Roles & Permissions. Desktop and mobile screenshots saved.
- BLOCKED — historical source and matched visual comparison. Authenticated E2E on every feature and native device verification were not run.


## 2026-12-01 — Fresh baseline run

- PASS — 55 automated tests using Vitest (8 admin, 4 landing), Jest (9 per API), and Node test runner (10 shared API, 13 portal API, 2 Expo).
- PASS — Both API builds with tsc and temporary outDir. Admin and landing Vite production builds with isolated API origins. ESLint and TypeScript verification documented in MOBILE_VERIFICATION_REPORT.md.
- PASS — Playwright exercise of production builds with isolated data, 77 screenshots, demo validation and success, dynamic permissions, and write persistence after reload. The focused run then stopped at an expectation for the Visitors link after that permission had been revoked. The main browser run passed on an unchanged fixture. Current browser coverage remains partial.
- BLOCKED — full browser matrix, native Android/iOS validation and dependency advisory queries.


## 2026-12-01 ? Independent quality gate rerun

Current pass: 32 tests passed (8 web, 4 landing, 9 per API, 2 app). Both API builds and web/landing production builds passed. Playwright checked nine widths for both web surfaces, login focus and Book a Demo navigation, with no uncaught browser exceptions. Windows Application Control prevented the disposable MongoDB process, so the current 23 integration tests and authenticated Playwright fixture were blocked. Historical passing counts remain above.


## 2026-12-01 ? Final verification and commit review

Reran web and landing production builds and Vitest (8 and 4 cases), both API builds and Jest (9 each), Expo Doctor 20/20, Expo lint, TypeScript and the two mobile greeting tests. Chrome passed the nine login widths and field focus. The 23 integration cases and authenticated browser suite were not rerun because an approved isolated database runtime was unavailable.

## 2026-12-01 — Independent gate evidence refresh

32 tests passed (8 Admin Web, 4 landing, 9 per API and 2 Expo). Both API builds and both production web builds passed. ESLint and TypeScript passed across the applicable projects. Expo Doctor 20/20 with process-local Git trust and the offline flag. Both database integration suites connected to an isolated loopback target, received ECONNREFUSED at setup, and cancelled all 23 assertions after Windows Application Control denied mongod startup.

Sandboxed Chrome with loopback previews ran [public-regression.cjs](../../tests/public-regression.cjs). It checked protected-route login rendering and demo form access at nine widths, navigation, required fields, browser-fixture HTTP 503, retry with the same submission ID, and a fixture success reference. No unexpected console errors were observed by the browser check. Authenticated browser and real submission persistence remain blocked. The public test accepts an installed Playwright browser and the two loopback preview URLs.
