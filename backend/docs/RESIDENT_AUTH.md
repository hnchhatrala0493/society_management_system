# Resident App authentication

Residents sign in with **mobile number + password** or **username + password**. Both methods use the same `User` record. SMS OTP verifies the mobile number. It is used for first activation and for password recovery, not for daily sign-in.

Base path: `/api/v1/resident/auth`. This API is a facade over the shared account system. It reads and writes the same users, Argon2id password hashes, sessions and refresh-token rotation as `/api/v1/auth`. The `/api/v1/auth/*` routes, including MPIN, office activation codes and session management, are unchanged. The Guard and Admin Web APIs are unaffected.

Every response uses the standard envelope:

```json
{ "success": true, "message": "Signed in successfully", "data": { }, "meta": {} }
{ "success": false, "message": "The details you entered are incorrect", "error": { "code": "INVALID_CREDENTIALS", "details": [] }, "requestId": "…" }
```

The live contract is at `/api/docs` (Swagger UI) and `/api/openapi.json`, under the tag **Resident Authentication**. The Postman collection is `docs/postman/MyEgate.postman_collection.json`.

## Endpoints

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /resident/auth/login` | Public | Sign in with `loginType` `mobile` or `username` |
| `POST /resident/auth/refresh` | Public (refresh token) | Rotate tokens. Each refresh token works once. |
| `POST /resident/auth/forgot-password` | Public | Send a recovery OTP. The response is the same for every number. |
| `POST /resident/auth/forgot-password/verify-otp` | Public | Verify the OTP and get a single-use reset token |
| `POST /resident/auth/reset-password` | Public (reset token) | Set a new password and end every session |
| `GET /resident/auth/me` | Bearer | Profile, roles, memberships and credential state |
| `POST /resident/auth/set-password` | Bearer (recent OTP session) | First password and optional username (activation) |
| `POST /resident/auth/change-password` | Bearer | Change the password. Other sessions end. |
| `POST /resident/auth/switch-society` | Bearer | Activate one of the caller's approved memberships |
| `POST /resident/auth/logout` | Bearer | End this session, or all sessions with `allDevices` |

Activation reuses the existing OTP endpoints: `POST /api/v1/auth/otp/send` and `POST /api/v1/auth/otp/verify`.

### POST /resident/auth/login

```json
{ "loginType": "mobile", "countryCode": "+91", "mobileNumber": "9876543210", "password": "<password>",
  "device": { "deviceId": "b5a1c7e2-0000-4000-8000-000000000001", "platform": "android", "appVersion": "1.0.0" } }
```
```json
{ "loginType": "username", "username": "resident123", "password": "<password>", "device": { } }
```

| Field | Rules |
| --- | --- |
| `loginType` | `mobile` or `username` |
| `countryCode` | Defaults to `+91`. Ignored when `mobileNumber` starts with `+`. |
| `mobileNumber` | National digits, or a full E.164 number. Must be a valid mobile number for the country. |
| `username` | 4–30 characters: a letter first, then letters, digits, `.` or `_`. Matching is case-insensitive. |
| `password` | Required, up to 512 characters |
| `device` | Optional. The Resident App always sends it. Other API clients get a one-off ID. |
| `societyId` | Optional. Signs in to a specific society. The server checks membership (see below). |

Response `200`:

```json
{
  "tokenType": "Bearer", "accessToken": "…", "refreshToken": "…", "accessExpiresIn": 900, "sessionId": "665f…",
  "user": { "id": "665e…", "fullName": "Asha Mehta", "username": "Asha.Mehta", "mobileNumber": "+919876543210", "email": null,
    "accountStatus": "ACTIVE", "isActive": true, "isMobileVerified": true, "profileCompleted": true,
    "roles": ["OWNER"], "lastLoginAt": "2026-12-06T10:00:00.000Z", "passwordChangedAt": "2026-12-01T09:00:00.000Z" },
  "activeMembership": { "id": "6660…", "role": "OWNER", "systemRole": "RESIDENT_OWNER",
    "society": { "id": "665a…", "name": "Palm Residency", "timezone": "Asia/Kolkata" },
    "unit": { "id": "665b…", "number": "A-101", "block": "A Wing", "blockCode": "A", "floor": 1 } },
  "memberships": [ { "…": "same shape as activeMembership" } ],
  "membershipStatus": "APPROVED",
  "nextAction": "DASHBOARD",
  "credentials": { "passwordConfigured": true, "usernameConfigured": true, "setupRequired": false }
}
```

`nextAction` is one of `COMPLETE_PROFILE`, `SELECT_SOCIETY`, `SELECT_MEMBERSHIP`, `PENDING_APPROVAL` or `DASHBOARD`. When the account has several usable memberships, `activeMembership` is `null` and `nextAction` is `SELECT_MEMBERSHIP`. Call `switch-society`, or sign in again with `societyId`.

### Society and membership checks at sign-in

These checks run only after the password has been proven, so they reveal nothing to someone guessing passwords.

| Situation | Result |
| --- | --- |
| Approved membership in an active society | `200`. With one membership, it becomes active. |
| Only a pending request | `200` with `PENDING_APPROVAL`, no memberships and no society data |
| New account with no memberships, or only rejected or cancelled ones | `200` with `SELECT_SOCIETY` |
| Approved memberships, but every society is inactive | `403 SOCIETY_INACTIVE`. No session is created. |
| Every membership is suspended | `403 MEMBERSHIP_NOT_APPROVED` |
| `societyId` given, approved membership, society inactive | `403 SOCIETY_INACTIVE` |
| `societyId` given, no approved membership there | `403 MEMBERSHIP_NOT_APPROVED` |
| Account suspended | `403 ACCOUNT_INACTIVE` |

Society-scoped APIs (dashboard, visitors and others) read the session's active membership. The server sets that membership itself and never takes it from a client-supplied ID.

### POST /resident/auth/refresh

Body: `{ "refreshToken": "…" }`. The response contains `tokenType`, `accessToken`, `refreshToken`, `accessExpiresIn` and `sessionId`. Store both new tokens together, and send one refresh at a time. Replaying a refresh token that has already been used revokes the whole session. Errors: `401 INVALID_REFRESH_TOKEN`, or `401 SESSION_EXPIRED` when the refresh token has expired.

### GET /resident/auth/me

Returns the same fields as the login response, without tokens. `activeMembership` reflects the session's selection.

### POST /resident/auth/set-password (activation)

```json
{ "username": "resident123", "password": "<new password>", "confirmPassword": "<new password>" }
```

`username` is optional. The session must come from OTP verification, an office activation code or recovery, within the last `RECENT_AUTH_MINUTES` (default 10). The endpoint has no account selector: it always acts on the caller's own verified number. Possible errors:

- `409 PASSWORD_ALREADY_SET`
- `403 REAUTHENTICATION_REQUIRED`: the session is too old. Verify the number by OTP again.
- `400 WEAK_CREDENTIAL`, with `details[0].path` set to `password` or `username`. A username that is already taken gets this error with `path` `username`.
- `400 CONFIRMATION_MISMATCH`

Activation flow:

1. `POST /api/v1/auth/otp/send` `{ "countryCode": "+91", "mobileNumber": "9876543210" }`. The provider set by `OTP_PROVIDER` delivers the code. Fast2SMS is the usual provider.
2. `POST /api/v1/auth/otp/verify` `{ "challengeId", "otp", "device" }` returns an OTP session for that number only. An account that already has a password gets `409 USE_CREDENTIALS` instead.
3. `POST /resident/auth/set-password` with that session's bearer token.
4. From then on, the resident signs in with a password. Daily SMS OTP sign-in is refused for accounts that have one.

Society membership comes from the existing join-request and approval flow, or an admin invitation. Creating a password grants no society access.

### POST /resident/auth/change-password

Body: `{ "currentPassword", "newPassword", "confirmPassword" }`. Response: `{ "passwordChanged": true, "otherSessionsRevoked": true }`. The current session stays signed in. Errors:

- `400 INVALID_CREDENTIALS`, with `path` `currentPassword`. This uses `400`, not `401`, so the app does not mistake it for an expired session.
- `409 PASSWORD_NOT_SET`
- `400 WEAK_CREDENTIAL`

### Forgot password (SMS OTP)

1. `POST /resident/auth/forgot-password` `{ "countryCode": "+91", "mobileNumber": "9876543210" }` returns:
   `{ "channel": "SMS", "challengeId": "…", "expiresIn": 300, "resendAfter": 60, "maskedMobileNumber": "+91******3210" }`.
   The response is the same for registered and unknown numbers, and it takes at least 700 ms either way. Throttles apply per number before any lookup:
   - one request per `OTP_RESEND_COOLDOWN_SECONDS`
   - at most `OTP_SMS_HOURLY_LIMIT` per hour
   - at most `OTP_SMS_DAILY_LIMIT` per day

   An SMS throttle on a registered number also produces the generic response. To resend, call this endpoint again after `resendAfter`. With `AUTH_SMS_OTP_ENABLED=false` the answer is `{ "channel": "ADMIN_CODE", "message": … }`, and the resident uses an office reset code (`POST /api/v1/auth/password/reset`).
2. `POST /resident/auth/forgot-password/verify-otp` `{ countryCode, mobileNumber, challengeId, otp, device }` returns `{ "resetToken": "…", "expiresIn": 600 }`. A wrong code, an unknown number and a decoy challenge all return `400 INVALID_OTP`. A challenge sent to one number cannot be redeemed for another account.
3. `POST /resident/auth/reset-password` `{ "resetToken", "newPassword", "confirmPassword" }` returns:
   `{ "passwordReset": true, "sessionsRevoked": true, "nextAction": "LOGIN" }`.
   - A weak password returns `400 WEAK_CREDENTIAL` and does not use up the token.
   - The token works once and expires after 10 minutes. It is also void after any other reset or sign-out-everywhere. A used or invalid token returns `400 INVALID_RESET_TOKEN`.
   - A successful reset ends every session and refresh token (`authVersion` + 1) and clears MPIN lockouts. The resident then signs in again.

### POST /resident/auth/switch-society

Body: `{ "societyId", "membershipId"? }`. Returns the same fields as `/me`, with the new active membership. Errors:

- `403 MEMBERSHIP_NOT_APPROVED`: no approved membership in that society, or the `membershipId` is not the caller's
- `403 SOCIETY_INACTIVE`
- `409 SELECT_MEMBERSHIP`: the caller has several flats in that society and no `membershipId` was given

### POST /resident/auth/logout

The body is optional: `{ "allDevices": true }` ends every session of the account. Response: `{ "loggedOut": true, "allDevices": false }`.

## Error codes

| HTTP | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Body fails the schema: unknown `loginType`, malformed username, empty password, unknown fields |
| 400 | `INVALID_MOBILE` | Not a valid mobile number for the country |
| 400 | `INVALID_OTP` | Wrong, expired or decoy OTP challenge |
| 400 | `INVALID_RESET_TOKEN` | Reset token missing, used, expired or superseded |
| 400 | `WEAK_CREDENTIAL`, `CONFIRMATION_MISMATCH` | Password or username policy (`details[0].path` names the field) |
| 401 | `INVALID_CREDENTIALS` | Wrong password, unknown mobile, unknown username, or no password set. All four are identical. |
| 401 | `SESSION_EXPIRED` | Access token missing, expired or revoked (refresh, then retry), or refresh token expired |
| 401 | `INVALID_REFRESH_TOKEN` | Refresh token invalid, revoked or replayed |
| 403 | `ACCOUNT_INACTIVE` | Suspended account (only shown after a correct password) |
| 403 | `SOCIETY_INACTIVE` | The society is not active |
| 403 | `MEMBERSHIP_NOT_APPROVED` | No approved membership in the requested society |
| 403 | `REAUTHENTICATION_REQUIRED` | `set-password` needs a recent OTP-verified session |
| 403 | `LOGIN_METHOD_DISABLED` | Method turned off by `AUTH_MOBILE_PASSWORD_ENABLED` or `AUTH_USERNAME_PASSWORD_ENABLED` |
| 409 | `PASSWORD_NOT_SET` | `change-password` on an account without a password |
| 409 | `PASSWORD_ALREADY_SET` | `set-password` when one exists |
| 415 | `UNSUPPORTED_BODY` | Body is not `application/json` |
| 429 | `RATE_LIMIT_EXCEEDED` | Per-IP, per-identifier or per-number throttle |

`PASSWORD_NOT_SET` is intentionally never returned by `login`. Reporting it there would reveal which numbers have accounts. A resident who has not activated gets `INVALID_CREDENTIALS`, and the app offers **Activate account**.

## Security controls

- **Hashing.** Passwords are hashed with Argon2id (Node `crypto.argon2`, OWASP profile m=19 MiB, t=2, p=1) and stored in PHC format in `passwordHash`. The hash is never selected by default and never returned. Weaker hashes are re-hashed on the next sign-in.
- **Password policy.** 15–128 characters, passphrases allowed, no composition rules (NIST SP 800-63B). Common, repeated or sequential values are refused, as are values containing the mobile number or based on the username or name.
- **Enumeration resistance.** Unknown accounts, wrong passwords and accounts without a password get the same error, the same Argon2 work and the same rate limits. Account and society states are revealed only after a correct password. Forgot-password answers identically and with a minimum response time.
- **Rate limits.**
  - Per IP: 20 requests per 15 minutes on each credential endpoint.
  - Sign-in per IP: 60 per 15 minutes across sign-in methods.
  - Failed sign-ins per identifier: unknown identifiers are counted too, and the account locks after `LOGIN_MAX_ATTEMPTS` failures (`LOGIN_LOCK_DURATION_MINUTES`).
  - OTP: per-device verify limits and per-challenge attempt limits.
- **Tokens.** Access JWTs (HS256, audience `access`) last `JWT_ACCESS_EXPIRES_IN` (at most 15 minutes). Refresh JWTs use a separate secret and are stored server-side only as an HMAC digest. Every refresh rotates the token, and replaying an old one revokes the session. Logout, password change, reset and sign-out-everywhere all revoke server-side.
- **Monitoring.** Structured log events:
  - `auth.credentials.login`, with outcome `issued`, `failed`, `locked`, `inactive` or `refused`
  - `auth.credentials.recovery.*`
  - `resident.auth`, with the operation and error code

  User IDs and codes are logged. Passwords, OTPs, tokens and request bodies are never logged.
- **Transport.** Production sends HSTS and `upgrade-insecure-requests`. The Resident App refuses a non-HTTPS API URL in release builds. Plain HTTP to a LAN address is allowed only in development builds.
- **Session storage on the device.** Tokens are kept in Expo SecureStore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`), never in AsyncStorage. Passwords are never stored.

## Data model

There is one `users` collection for every sign-in method. No separate mobile or username user store exists.

| Requested field | Implementation |
| --- | --- |
| `username` | `username` (display form) and `normalizedUsername` (lower-case). `normalizedUsername` has a unique index, partial on string values, so accounts without a username are unaffected. Duplicates return `WEAK_CREDENTIAL` with `path` `username`. |
| `mobileNumber` | `mobileNumber`, E.164 normalised with libphonenumber. Unique index. |
| `passwordHash` | `passwordHash` (Argon2id PHC), plus `passwordConfigured` |
| `accountStatus`, `isActive` | `status` (`active` or `suspended`), shown as `accountStatus` and `isActive` |
| `isMobileVerified` | Derived from `mobileVerifiedAt` |
| `societyMemberships`, `unitMemberships` | The `societymemberships` collection: `userId`, `societyId`, `flatId` (unit), `residentType`, `role`, `status`, `moveOutDate`. Exposed as `memberships[]` with `society` and `unit`. |
| `roles` | Resident roles `OWNER`, `TENANT` and `FAMILY_MEMBER` come from the user's usable memberships. `systemRole` holds the stored role (`RESIDENT_OWNER`, …). |
| `lastLoginAt`, `passwordChangedAt` | Same names on `users` |
| Lockout | `failedLoginAttempts`, `lockedUntil` on `users`, plus Redis counters |
| Sessions | The `sessions` collection: refresh digest, device, `authMethod`, `authenticatedAt`, `activeMembershipId`, `revokedAt`. `users.authVersion` invalidates every session at once. |
| Reset tokens | Redis only: `myegate:recovery:v1:<HMAC>` holding `{userId, authVersion}`, TTL 600 s |

The new fields have no defaults and no migration is needed. Existing OTP-only residents keep working: they activate a password through the OTP flow above.

## Configuration

No new environment variables. These existing settings apply (see `.env.example`):

| Variable | Default | Effect |
| --- | --- | --- |
| `AUTH_MOBILE_PASSWORD_ENABLED`, `AUTH_USERNAME_PASSWORD_ENABLED` | `true` | Turn each sign-in method on or off |
| `AUTH_SMS_OTP_ENABLED`, `OTP_PROVIDER` (`fast2sms`, `msg91`, `twilio-verify`; `mock` only for loopback development and tests) | `true` | Activation and recovery OTP |
| `FAST2SMS_API_KEY`, `FAST2SMS_ROUTE`, `FAST2SMS_SENDER_ID`, `FAST2SMS_MESSAGE_ID` | | Fast2SMS delivery |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_IN` | `15m` / `30d` | Token lifetimes |
| `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_DURATION_MINUTES` | `10`, `15` | Lockout |
| `RECENT_AUTH_MINUTES` | `10` | How recent an OTP session must be for `set-password` |
| `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_SMS_HOURLY_LIMIT`, `OTP_SMS_DAILY_LIMIT` | `60`, `5`, `10` | Recovery throttles |
| `TRUST_PROXY_HOPS` | `0` (`1` on Vercel) | Must match the deployment, so per-IP limits see client addresses |

In the Resident App, set `EXPO_PUBLIC_API_URL` to the API base including `/api/v1`. Release builds must use an `https://` URL.

## Tests

`tests/resident-auth.spec.cjs` runs as part of `npm test` and needs `TEST_MONGODB_URI` and `TEST_REDIS_URL`. It covers:

- mobile and username sign-in to the same account
- wrong password, unknown mobile, unknown username and no-password-set returning identical responses
- validation
- inactive accounts, pending approval and inactive societies
- multiple memberships, society switching and cross-society denial
- refresh rotation and replay revocation
- logout and logout-all
- change password
- activation
- forgot password with uniform responses and throttles, OTP verification, single-use reset tokens and session revocation
- per-identifier and per-IP rate limits
- OpenAPI coverage

All test data is fictional.
