# MyEgate production release checklist

- [x] Requested Git baseline verified as an ancestor of main. No history rewrite or push.
- [x] Admin and landing production web builds and both backend TypeScript builds.
- [x] Admin, APIs, landing and mobile lint and TypeScript.
- [x] Expo Doctor 20/20 after process-local Git trust correction.
- [x] Thirty-two standalone tests and nine-width responsive checks for admin login and landing.
- [x] Matched login screenshots reviewed alongside the existing baseline. Retain the original 77 image files.
- [ ] All 23 integration tests and current isolated database integrity checks.
- [ ] Authenticated Playwright regression, role and tenant transitions, demo submission and persistence.
- [ ] Dependency inventory advisory coverage and exploitability/exposure assessment.
- [ ] Android development or release build, device tests and native sign-off.
- [ ] iOS development or release build, simulator/device tests and native sign-off.
- [ ] Review and approve commit. No staging, commit, push or remote upload occurred.

## Native verification requirements

Android needs an approved Android Studio installation, the project-compatible JDK and Android SDK platform and build tools, ADB platform-tools, and either an AVD image or a USB-debuggable Android device. Install and test an Expo development build with the project?s native modules. Confirm ADB can see the chosen device before testing OTP, session recovery, navigation, API requests and permissions.

iOS needs an approved macOS runner with the compatible Xcode toolchain and simulator runtime, or a signed development build on a provisioned iPhone. Use EAS Build only after approval for any source upload, account use, or build charges. Verify native OTP, session recovery, navigation, API requests and permissions on the resulting build.


## 2026-12-01 ? Final verification and commit review

Commit approval was provided for the reviewed correction and reports. The original reference commit remains an ancestor. The final commit ID is reported separately since the checked-in document cannot contain its own hash.

## 2026-12-01 — Independent gate evidence refresh

- [x] Baseline ancestor, clean starting worktree, and corrected login layout reconfirmed.
- [x] Admin, landing and both API builds; repository lint checks; mobile TypeScript, lint, Expo Doctor 20/20.
- [x] 32 standalone tests; nine-width login and booking form checks; fixture demo validation, error and retry.
- [ ] Rerun 23 integrations and verify database integrity using approved disposable MongoDB and Redis.
- [ ] Run authenticated browser CRUD, platform settings, tenant switching, revocation, expiration, resident and visitor flows; complete applicable remaining coverage.
- [ ] Verify real demo submission and persistence.
- [ ] Obtain and assess authorized dependency advisory results.
- [ ] Obtain Android and iOS native build and device evidence using the requirements above.
- [ ] Approve the current test and report changes before staging or committing.
