# Security audit report

MyEgate Society Management System · 2026-12-10

No secrets, OTPs, passwords or database addresses are reproduced here. Environment files were inspected for setting **names** and database **names** only.

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| SEC-01 | Critical | A live MongoDB Atlas credential is in Git history (commits `ba8365a`, `ec64960`) on GitHub. The current files are clean (removed in `f9f8c8e`), and no `.env` file is tracked. | **Owner action required**: change the Atlas password, restrict network access, review access logs, make the repository private or rewrite history. |
| SEC-02 | Critical | A Society Admin could take over another society's resident, or an administrator. They added the victim's mobile number as a resident or guard, then issued a one-time activation/reset code, set a username or suspended the account. | **Fixed.** See below. |
| SEC-03 | High | The Guard API accepted a fixed development OTP while listening on all interfaces and connected to the shared Atlas database. | **Fixed.** Startup refuses this combination. |
| SEC-04 | High | Tests could write to the staging database. | Resolved: loopback test database locally and in CI. |
| SEC-05 | Medium → Low | `npm audit` critical/high entries. | Reassessed: development tooling only (see below). |
| SEC-06 | Medium | Server secrets in mobile `.env` files. | Resolved: only `EXPO_PUBLIC_*` URLs remain. |
| SEC-07 | Medium | `PORTAL_PLATFORM_ADMIN_IDS` grants Super Admin outside role records and includes the test account. | Open: review before release. |
| SEC-08 | Low | Resident and Admin `GET /api/openapi.json` are public in production. | Open |
| SEC-09 | Low | Structure lists are open to every admin role of the society. | Open: confirm intended |
| SEC-10 | Low | Resident API sets security headers by hand. | Open: add a header test |

## SEC-02 fix in detail

The account (`User`) is shared by every society and both apps, so changing its credentials is an account-wide action. `web/backend/src/credential-admin.ts` now runs `assertOwnAccount` before:

- issuing an activation or reset code (`POST /admin/users/:id/credential-codes`),
- setting a username (`POST /admin/users/:id/username`),
- suspending or activating the account (`POST /admin/users/:id/account-status`).

It refuses with `409` when the person:

- has an approved or pending membership, or a guard record, in another society (`MULTI_SOCIETY_ACCOUNT`), or
- holds any approved or pending administrator grant, or the Super Admin platform role (from `User.platformRoles` or `PORTAL_PLATFORM_ADMIN_IDS`) (`ADMIN_ACCOUNT`).

Such people recover access themselves (SMS OTP or Forgot Password). Regression test: `web/backend/tests/credential-admin.spec.cjs`, test `SEC-02: registering someone else's number does not hand over their account`. It reproduces the attack for a resident of another society (all three app scopes, username, suspension), another society's admin and a Super Admin, and checks that no code is stored.

Remaining exposure (by design): a Society Admin can still issue an activation code for an account that exists only in their society and has never set a password. That is the intended offline-onboarding path.

## SEC-03 fix in detail

`guard-app/backend/src/config/env.ts` refuses a fixed OTP (`OTP_MODE=development` or `DEMO_OTP_ENABLED`) unless `HOST` is loopback **or** every MongoDB host is local (`mongodb+srv` always counts as remote). Hosted platforms and production were already refused. Test: `guard-app/backend/tests/otp-mode.test.ts`, `SEC-03: a fixed OTP is refused…`.

**Effect on local development:** the current `guard-app/backend/.env` (fixed OTP, `HOST=0.0.0.0`, Atlas) will no longer start. Phone testing over Wi-Fi should use `OTP_MODE=live` with Fast2SMS, the setup already chosen for the Resident API.

## Dependency advisories (SEC-05)

| Package | Highest | Advisory sits in | Runtime impact |
|---|---|---|---|
| backend | 1 critical, 18 moderate | `cross-spawn` via ESLint/Jest | None (developer tooling) |
| web | 1 critical, 1 low | `cross-spawn` | None |
| web/backend | 4 critical, 18 moderate | `cross-spawn`; `mongodb@6.22` inside `mongodb-memory-server` | None. The runtime driver is `mongodb@7.9.1` (patched). |
| guard-app/backend | 3 critical, 3 high, 18 moderate | `mongodb-memory-server`; `ws@8.21.3` inside test-only `socket.io-client` | None. The server's `ws` is 8.23.1 (patched). |
| app | 6 moderate | – | Not reviewed in detail |
| guard-app | 3 moderate | – | Not reviewed in detail |
| landingPage | 0 | – | – |

## Isolation and authorization checks made today

- **Admin API record lookups by id:** the lookups without a society filter are for platform-wide records (locations, branding, migrations). Society records use `societyId` from the session.
- **Resident API:** every unscoped `findById` on a society record (memberships, guards, blocks, flats, floors, gates, visits) is followed by a permission check against the record's own society, so a foreign id gets 403/404.
- **New endpoints today** (`/admin/security/gates`, `/resident/maintenance-requests`) take the society and flat from the session only. The repair-request spec checks that another flat and another society see nothing, and that a `flatId` field in the body is refused.
- **Guard sign-in** requires an active user, an active guard record in an active society and an assignment to an active gate. A current shift is required for gate operations.
