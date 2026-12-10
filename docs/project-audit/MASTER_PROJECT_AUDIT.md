# MyEgate master project audit

Society Management System · audit and fixes of 2026-12-10

This audit continues the one of 7 December 2026 (`MyEgate_Master_Project_Audit.pdf`, `MyEgate_Audit_Data.json`). It re-checked every open issue from that audit against the current code, ran every build, lint and test, fixed what could be fixed safely, and verified each fix.

| Document | Contents |
|---|---|
| [FINAL_PROJECT_STATUS.md](FINAL_PROJECT_STATUS.md) | Final dashboard and module-wise status |
| [MODULE_COMPLETION_REPORT.md](MODULE_COMPLETION_REPORT.md) | All 96 modules with status |
| [BUG_TRACKER.md](BUG_TRACKER.md) | 27 unique issues with root cause, fix and status |
| [MISSING_FEATURES.md](MISSING_FEATURES.md) | What was built today and what is still missing |
| [API_AUDIT_REPORT.md](API_AUDIT_REPORT.md) | The three APIs, today's endpoint changes, documentation gaps |
| [SECURITY_AUDIT_REPORT.md](SECURITY_AUDIT_REPORT.md) | Security findings, the SEC-02 and SEC-03 fixes, dependencies |
| [TESTING_REPORT.md](TESTING_REPORT.md) | Test results, targeted checks, phone checklist |
| [DEPLOYMENT_READINESS.md](DEPLOYMENT_READINESS.md) | Release blockers and per-service configuration |

## Architecture

| Application | Folder | Technology | Talks to |
|---|---|---|---|
| Resident App | `app/` | Expo / React Native, Expo Router | Resident API |
| Guard App | `guard-app/` | Expo / React Native, Expo Router | Guard API (sign-in and gate work) |
| Admin Web (Super Admin and Society Admin) | `web/` | React 19, Vite, TanStack Query | Admin API |
| Landing page | `landingPage/` | React, Vite | Admin API (demo requests) |
| Resident (Mobile) API | `backend/` | Express 5, TypeScript, Mongoose, Zod | MongoDB, Redis, Fast2SMS, Expo push |
| Admin API | `web/backend/` | Express 5, TypeScript; reuses `backend/src` modules | MongoDB, Redis, Fast2SMS (DLT) |
| Guard API | `guard-app/backend/` | Express 5, TypeScript, Socket.IO | MongoDB, Redis (optional), S3, Expo push |

All three APIs share **one MongoDB database** and one account model. The local `.env` files now all name `myegate_staging` (DEP-01 resolved).

## How the roles relate

- **User** (`users`) is one account per mobile number, shared by every society and app. It holds the password, username and MPIN, and optionally the `SUPER_ADMIN` platform role.
- **Resident:** a `SocietyMembership` links a user to a flat of a society (owner, tenant or family member; pending → approved). Resident permissions are per flat.
- **Society Admin and other staff roles:** an `AdminGrant` gives a user a role in one society (Society Admin, Manager, Committee, Security Supervisor, Accountant…). Society roles can be customised per society.
- **Guard:** a `SecurityGuard` record links a user to a society. A `GuardAssignment` authorizes gates, and `GuardShift`s decide when gate work is allowed. Sign-in needs an active guard, an active society and an assignment to an active gate. Gate work also needs a current shift.
- **Super Admin:** the platform role. It manages societies, locations, platform settings and demo requests.

Because the account is shared, account-wide actions (passwords, codes, usernames, suspension) must never be available to one society for a person who also belongs elsewhere. That was the root cause of SEC-02.

## Findings at a glance

- **Modules:** 96 identified. 60 completed, 14 partial, 16 pending, 6 blocked by configuration.
- **Issues:** 27 unique. 8 fixed and verified today, 4 confirmed resolved since 7 December, 1 fixed but not yet run (CI), 9 open, 5 blocked on the owner.
- **Tests:** 762 automated tests run, 761 passed. The failure is a pre-existing flaky test (QA-05).
- **Release:** not ready. The main blockers are SEC-01 (credential in Git history), DEP-02 (Admin SMS settings), no phone testing, and app-store requirements.

## Work done today

| Area | Change |
|---|---|
| Security | SEC-02: cross-society account takeover closed. SEC-03: fixed OTP refused on network-reachable servers with a remote database. |
| Admin Web | New Security Guards page: guards (with username), gate assignments, shifts and weekly schedules, attendance, login access. Checked in Chrome. |
| Resident App and API | Repair requests work end to end (the Submit button used to be permanently disabled). |
| Deployment | Guard API serverless entry for Vercel; Guard App static web build config; iOS bundle ID for the Resident App. |
| Documentation | Admin Postman collection synced (60 operations) with a new `npm run docs:postman`; duplicate `/auth/me/permissions` handler removed. |
| Quality | Flaky shift test fixed (it failed every evening 21:00–24:00 IST); new CI workflow for every package outside `backend/`. |

## Rules followed

No production data was used or changed, no destructive database command was run, and no environment variable or deployment was changed. Local `.env` files were read for setting names and database names only. No secrets appear in these documents.
