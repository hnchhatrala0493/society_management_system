# MyEgate: Multiple Login Methods (Resident App and Guard App)

Date: 4 December 2026. All test data was fictional and lived in a throwaway database that has since been deleted. This report contains no real OTPs, passwords, tokens or personal data.

## 1. Result

| App | Mobile + password | Username + password | MPIN (trusted phone) | Opens dashboard |
|---|---|---|---|---|
| Resident App | Passed in the web app | Passed in the web app | Passed over HTTP (see 6.3) | Yes, `/home` with society and flat |
| Guard App | Passed in the web app | Passed in the web app | Passed over HTTP (see 6.3) | Yes, `/guard` gate dashboard |

MPIN and biometrics need a real phone, or an Expo development build, before they can be checked in the app UI. They depend on `expo-secure-store`, which does not exist on web, and `requireAuthentication` does not work in Expo Go. The full MPIN flow was run against the same running APIs, and the dashboard opened with the session it returned.

## 2. Design decisions

- **Daily sign-in** uses a password (mobile number or username) or an MPIN. SMS OTP is used only to activate an account and to reset a password or MPIN. It is never used for daily login.
- **Fallback when SMS is off** (`AUTH_SMS_OTP_ENABLED=false`): a Society Admin issues a code for that one person.
  - The code is single-use, lasts 24 hours (`CREDENTIAL_CODE_TTL_HOURS`) and has the form `XXXX-XXXX-XXXX`.
  - It is shown once and only its SHA-256 digest is stored.
  - The person uses it to choose their own password. No default passwords or MPINs exist.
- **MPIN = something you know plus proof of the phone.**
  - MPIN setup issues a 256-bit device secret. The phone keeps it in SecureStore and the server stores only its digest.
  - A device ID alone proves nothing.
  - Wrong MPINs count toward the limit only after the device secret has been proven.
  - After `MPIN_MAX_ATTEMPTS`, that phone needs a password sign-in before MPIN works again.
- **Passwords:**
  - Hashed with Argon2id (Node 24 `crypto.argon2`, m=19456 KiB, t=2, p=1).
  - At least 15 characters; common passwords and passwords containing the username or mobile number are rejected.
  - Hashes made with older settings are upgraded at the next successful login.
- **No account enumeration:**
  - Unknown user, wrong password and locked account all return the same response.
  - The lock is checked *before* the password, so a locked account never reveals whether a password was correct.
  - Forgot-password returns the same shape for unknown accounts.
- **appType is never trusted.** It only says which app the user wants. The server decides from the user's memberships and guard records. A guard who signs in with `appType: RESIDENT`, or a resident with `GUARD`, gets 403 `APP_NOT_AUTHORIZED`.
- **Recent sign-in for sensitive changes.** Setting a password or MPIN requires a sign-in within `RECENT_AUTH_MINUTES`. Each session records `authMethod` and `authenticatedAt`.
- **Accounts that already have a password** are refused OTP sign-in with 409 `USE_CREDENTIALS`, in both APIs. SMS therefore cannot bypass a configured password.
- **Admin Portal sign-in is unchanged.** It is OTP only, and the Admin API forces `AUTH_SMS_OTP_ENABLED=true`. No MPIN sign-in exists for administrators.

## 3. API

Resident API base: `/api/v1/auth`. Guard API base: `/api/guard/auth`. Both expose the same set.

| Method | Path | Purpose |
|---|---|---|
| GET | `/login/methods` | Which methods are enabled; password and MPIN length rules |
| POST | `/login/mobile` · `/login/username` · `/login/mpin` | Sign in |
| POST | `/activate` | First sign-in with an office code; sets the person's own password |
| POST | `/password/forgot` · `/password/reset` | Reset by SMS OTP, or by office code when SMS is off |
| GET | `/credentials` | Own status (no secrets) |
| POST | `/password/setup` · `/password/change` · `/username` | Manage own password and username |
| POST | `/mpin/setup` · `/mpin/change` · `/mpin/reset`; DELETE `/mpin` | Manage MPIN on this phone |
| GET | `/devices`; DELETE `/devices/:id` | List and remove trusted phones |

Every successful sign-in returns the standard response: `accessToken`, `refreshToken`, `user`, `society` and `nextAction`, plus the credential status.

Admin API (Society Admin; Security Supervisor for guards):

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/users/:id/credentials` | Status flags only |
| POST | `/admin/users/:id/credential-codes` | Issue an activation or reset code, shown once |
| POST | `/admin/users/:id/trusted-devices/revoke` | Remove trusted phones and end their sessions |
| POST | `/admin/users/:id/username` | Set or change the username |
| POST | `/admin/users/:id/account-status` | Suspend or reactivate the account |

Admin API rules:
- Access is limited to people in the administrator's own society, through an approved or pending membership or a guard record.
- Making changes requires `residents:approve` for residents and `security:manage` for guards.
- Suspending an account is refused if the person also belongs to another society.
- Every action is written to the audit log.

Swagger is updated in the Guard API and the Admin API. Postman collections are regenerated: Resident API 114 requests; Admin API 5 new requests plus a `credentialUserId` variable.

## 4. MongoDB changes

- **`users`**: new optional fields `username`, `normalizedUsername`, `passwordHash` (never selected by default), `passwordConfigured`, `passwordChangedAt`, `enabledLoginMethods`, `failedLoginAttempts`, `lockedUntil` and `credentialSetupRequired`.
  - No defaults, so OTP-only accounts are unchanged.
  - New unique index on `normalizedUsername`, applied only where a username exists.
- **`sessions`**: new fields `authMethod` and `authenticatedAt`.
- **New collection `devicecredentials`**: user, app, device ID, device-secret digest, MPIN hash, attempts, lock and status.
- **New collection `credentialcodes`**: code digest, purpose, app, society, issued by, expiry and used/revoked time.
- **No existing user was deleted.**

## 5. Rollout

1. Set the new variables. They are listed in `backend/.env.example` and `guard-app/backend/.env.example`.
   - Defaults: password login on, **MPIN off**, SMS OTP on.
   - To turn on MPIN, set `AUTH_MPIN_ENABLED=true` and `MPIN_PEPPER_SECRET` (at least 32 random characters, kept server-side only).
   - `OTP_PROVIDER` is required only when SMS OTP is on.
2. Run `npm run migrate:credentials -- --report` in `backend/`. It is read-only and prints counts.
3. Run `npm run migrate:credentials -- --prepare`.
   - It builds the indexes and marks accounts without a password as `credentialSetupRequired`.
   - It is safe to run again; the second run marked 0 accounts.
   - It stops if two accounts would share a username.
4. Deploy the APIs, then the apps. Existing OTP sign-in routes stay in place until the migration is confirmed.
5. Users activate their accounts by SMS code. Where SMS is off, the office uses **Residents → Manage** or **Security Guards → Manage** to issue a code.

## 6. Verification

### 6.1 Automated tests

| Area | Result |
|---|---|
| Resident API: Jest | 54 / 54 |
| Resident API: integration specs, including 11 new credential tests | 42 / 42 |
| Guard API: Jest, including 7 new credential tests and a check that the shared credential code is identical in both APIs | 183 / 183 |
| Guard API: E2E | 4 / 4 |
| Admin API: Jest | 80 / 81. The failure was there before this work: 14 `/admin/security/*` routes missing from the Postman collection. |
| Admin API: integration specs, including 5 credential-admin tests | 47 / 47 |
| Admin portal (web): unit tests | 16 / 16 |
| Lint and type checks: all three APIs and both apps, plus the web portal | Clean |

### 6.2 Browser check (headless Chrome, web builds of each app)

All screenshots are in `screenshots/`:

- **Resident App**
  - `resident-01-login-mobile.png`: the "Welcome Back" sign-in screen.
  - `resident-02-login-username.png`: the Username tab, filled in.
  - `resident-03-dashboard-after-mobile.png` and `resident-04-dashboard-after-username.png`: the home dashboard (society, flat UIA-101).
- **Guard App**
  - `guard-01-login-mobile.png` and `guard-02-login-username.png`: the sign-in screens.
  - `guard-03-after-mobile.png` and `guard-04-after-username.png`: the gate dashboard, on duty at Main Gate.
- **Admin portal**
  - `admin-01-resident-directory.png`: the new "Login access" column.
  - `admin-02-login-access-panel.png`: status flags only.
  - `admin-03-code-shown-once.png`: a reset code from the throwaway database, now void.
  - `admin-04-guard-login-access.png`: the same panel for a guard.

No console errors were logged in any run.

### 6.3 MPIN over HTTP (same running servers)

Both apps gave the same results:

| Step | Result |
|---|---|
| Sign in with password | 200 |
| Set up MPIN | 200; a 43-character device secret is issued |
| MPIN with the wrong device secret | 401 `DEVICE_NOT_TRUSTED` |
| MPIN with the right secret | 200, `DASHBOARD` |
| Open the dashboard with that session | 200 |
| Correct password but the other app's `appType` | 403 `APP_NOT_AUTHORIZED` |

## 7. Problems found

1. **Index name clash between the Guard API and the Resident API (already there before this work; needs a decision before staging).**
   - Both APIs create the same indexes on shared collections under different names:
     - `notifications`: `guard_inbox`
     - `guardassignments`: `guard_assignment_guard` and `guard_assignment_society`
   - Whichever API starts second on the same database fails at startup with `IndexOptionsConflict`. The Resident API logs it as "Data dependency unavailable".
   - For the browser check I dropped the Guard-named copies in the throwaway database only. Nothing in the code was changed.
   - Fix: make both services use the same index names, or let only one service own those indexes.
2. **The Admin API's Postman collection is missing 14 `/admin/security/*` routes.** This was there before and is the one failing Admin test. It was left alone because it belongs to other work in progress.
3. **Vitest in `web/` fails on Windows when started from a lower-case `d:\` path.** It loads vitest twice and every suite fails with "reading 'config'". Run it from `D:\`. This is not caused by the code.

## 8. Remaining work

- **Real-device check of MPIN and biometrics** (Face ID / fingerprint). This needs an Expo development build on a phone.
- **Breached-password check.** Passwords are checked against a local list of common passwords. An online breach check (such as Have I Been Pwned's k-anonymity API) is not added.
- **Vercel environment variables.** The setup carried over from the earlier "Service Configuration Unavailable" fix still needs updating in the Vercel dashboard. The new MPIN and pepper variables need the same.
- **Your own phone sign-in check** on Wi-Fi against the local Resident API is still to be done.

## 9. Files

**New**
- **Resident API:** `backend/src/credentials/{core,models,service,routes}.ts`, `backend/src/migrate-credentials.ts`, `backend/tests/credentials.spec.cjs`.
- **Guard API:** `guard-app/backend/src/credentials/{core,models}.ts`, `guard-app/backend/src/routes/credential.routes.ts`, `guard-app/backend/src/services/credential.service.ts`, `guard-app/backend/tests/credentials.test.ts`.
- **Admin API:** `web/backend/src/credential-admin.ts`, `web/backend/tests/credential-admin.spec.cjs`.
- **Admin portal:** `web/src/dashboard/CredentialAccess.tsx`.
- **Resident App:** `app/src/services/credentials.ts`, `app/src/auth/screens.jsx`, and the routes `activate`, `setup-credentials`, `forgot-password` and `security`.
- **Guard App:** `guard-app/src/services/credentials.ts`, `guard-app/src/guard/credential-screens.tsx`, and the routes `guard-setup`, `guard-forgot` and `guard-security`.

**Changed:** the auth models, service, routes and config in each API; OTP delivery (no provider is started when SMS is off); `.env.example` files; Postman collections; both apps' sign-in screens and Settings ("Login & Security"); `app.json` (Face ID permission text); and the Admin resident directory (adds `userId` for the Manage button).
