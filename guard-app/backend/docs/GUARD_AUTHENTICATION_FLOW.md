# Guard authentication flow

Passwordless mobile OTP. Guards are provisioned by the Society Admin (central API `POST /api/v1/guards`, then `assign-gate`); nobody can self-register as a guard.

## Sign-in

1. **`POST /api/v1/guard/auth/send-otp`** `{ "mobileNumber": "9876543210" }`
   - India only: exactly 10 digits starting 6–9; the server adds `+91`. Anything else is `400 VALIDATION_ERROR`. (`countryCode: "+91"` is still accepted from older app builds; any other country code is refused.)
   - **Eligibility is checked before any challenge or SMS:** an active user account, an `ACTIVE` `securityguards` record in an `ACTIVE` society, and at least one `ACTIVE` gate in that society. **A current shift is not required to sign in** (see "Shift authorization" below). Unknown numbers, residents, inactive or suspended guards, closed societies and societies without a gate all get the same `403 GUARD_NOT_AUTHORIZED` with one message, so the response never says which check failed. Unknown numbers are never registered. Requests are limited to 20 per IP per 15 minutes, which limits probing.
   - A 6-digit code is generated with Node's `crypto`, stored only as an HMAC (`OTP_HMAC_SECRET`) and sent by the configured provider (`fast2sms` or `msg91`; `mock` only outside production).
   - **Fast2SMS** (`src/services/fast2sms.service.ts`, `sendOtpSms`): HTTPS POST to `SMS_OTP_API_URL` (used exactly as configured) with `FAST2SMS_API_KEY` in `Authorization`. `FAST2SMS_ROUTE=q` (Quick SMS, the central backend's working default) or `dlt` with `FAST2SMS_SENDER_ID` and `FAST2SMS_MESSAGE_ID` (`variables_values` = OTP). Timeout `SMS_TIMEOUT_MS`. Provider errors become `SMS_PROVIDER_AUTH_FAILED`, `SMS_BALANCE_LOW`, `SMS_CONFIGURATION_ERROR`, `SMS_PROVIDER_TIMEOUT` or `OTP_DELIVERY_UNAVAILABLE` (all 503); no challenge is stored when delivery fails.
   - **Duplicate protection:** a per-number send lock in the shared store lets one send through at a time across instances; a concurrent duplicate gets `OTP_COOLDOWN` and costs no SMS.
   - Note: while the SMS provider is failing, registered guards see a 503 and other numbers still see the generic 200. That difference exists only during a provider outage. **Codes are never returned by the API or written to logs, in any environment.**
   - Limits: resend cooldown `OTP_RESEND_COOLDOWN_SECONDS` (30), `OTP_SMS_HOURLY_LIMIT` per number per hour (5), 20 sends per IP per 15 min.
   - Response (message `OTP sent successfully`) `data`: `{ challengeId, expiresIn: 300, resendAfter: 30, maskedMobileNumber }`.
2. **`POST /auth/resend-otp`** `{ challengeId }`: same limits; eligibility is checked again before a new code is sent.
3. **`POST /auth/verify-otp`** `{ challengeId, otp, mobileNumber?, device? }`
   - `mobileNumber` (optional) must match the challenge's number, or the attempt counts as a wrong code (`INVALID_OTP`).
   - `device: { deviceId, platform, appVersion }` is always sent by the Guard App. API clients without it (Postman) get a stable per-challenge device id.
   - After a correct code everything is checked again, because it may have changed since the send: `403 ACCOUNT_SUSPENDED`, `GUARD_NOT_AUTHORIZED`, `GUARD_INACTIVE`, `SOCIETY_UNAVAILABLE` or `GUARD_ASSIGNMENT_REQUIRED` (no active gate left in the society). Verify is also limited per number (30 per 15 min) besides IP and device. No session is created in these cases.
   - Attempts are counted atomically; after `OTP_MAX_ATTEMPTS` (5) the challenge is dead. Codes expire after `OTP_EXPIRY_MINUTES` (5). 60 verifies per IP and 20 per device per 15 min.
   - **Device binding:** the device is registered in `guarddevices`. A device the society admin revoked gets `403 DEVICE_REVOKED`, even with a valid OTP.
   - A `sessions` row with `channel: 'guard'` is created and tokens are issued.
   - Response (message `Login successful`): `accessToken`, `refreshToken`, `sessionId`, `accessExpiresIn`, `refreshExpiresAt`, `nextAction` (`DASHBOARD`, `SELECT_ASSIGNMENT` or `NO_ACTIVE_SHIFT`), the current `assignment`, and
     `guard: { id, userId, fullName, mobileNumber (masked), employeeCode, role: "SECURITY_GUARD", roles, status, society: { id, name }, gate: { id, name } | null }`, all read from the database (`gate` is `null` until a shift is current).
4. **`POST /auth/refresh`** `{ refreshToken }` rotates both tokens; **`POST /auth/logout`** revokes the session; **`GET /auth/me`** returns the session, profile and assignment.

OTP challenges are stored in MongoDB (`guardotpchallenges`: HMAC of the code, TTL index, atomic attempt counter), not Redis. This is a deliberate deviation: the shared database is the only store every instance is guaranteed to have, and the TTL index plus atomic updates give the same expiry, single use and attempt guarantees. Rate limits use Redis when `REDIS_URL` is set.

## Tokens

- Same format as the central API (HS256, issuer `myegate`, audience `access`/`refresh`, claims `{ sub, sid, v }`), signed with `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`.
- Access token: `JWT_ACCESS_EXPIRY` (15 min). Refresh token: `JWT_REFRESH_EXPIRY` (7 days), stored only as a digest (`AUTH_HASH_SECRET`).
- **Rotation:** `POST /auth/refresh` (alias `/auth/refresh-token`) returns a new pair and invalidates the old refresh token. Reusing an old refresh token revokes the session (theft detection).
- **Channel isolation:** a resident (`mobile`) or admin (`web-admin`) session token is refused by the Guard API, and a guard session is refused by resident endpoints, even though the secrets may be shared.

## Every authenticated request checks

1. Signature, audience, expiry.
2. The session exists, is not revoked and is on the `guard` channel.
3. `users.authVersion` matches `v` (bumped by the admin to force sign-out everywhere) and the user is not `suspended`.
4. The guard is `ACTIVE` (`403 GUARD_NOT_AUTHORIZED` once deactivated).
5. The session's device is not revoked (`403 DEVICE_REVOKED`).
6. For gate operations (`assignment` routes): a current `SCHEDULED` shift (± `SHIFT_GRACE_MINUTES`) at an `ACTIVE` gate. The society and gate come from that shift, never from the request (`403 GUARD_ASSIGNMENT_REQUIRED` when off shift).

## Sessions and devices

- `GET /auth/me`: user, roles, profile and assignment.
- `GET /auth/sessions`: this guard's live sessions (`current: true` marks this one). `DELETE /auth/sessions/:id` signs another device out. Only the caller's own sessions can be listed or revoked.
- `POST /auth/logout`: revokes the current session.
- `POST /devices/register`, `GET /devices/current`, `POST /devices/heartbeat`: the authorized device is always the session's device; a device id in the body cannot claim another device.
- **Admin revocation** (Society Admin portal backend, server-to-server): `POST /api/v1/guard/internal/societies/:societyId/devices/:id/revoke` with `Authorization: Bearer <INTERNAL_SERVICE_TOKEN>`. It revokes every guard session of that device and its push tokens and writes an audit entry. The app then receives `DEVICE_REVOKED`, wipes its stored session and shows the reason.

## Provider switching and the development inbox

`OTP_PROVIDER` selects `mock`, `fast2sms` or `msg91` (`src/services/otp-provider.ts`; the Resident API and Admin Portal use the central `backend/src/auth/delivery.ts`, which also offers `twilio-verify`). The Guard API accepts the central variable names (`FAST2SMS_API_KEY`, `FAST2SMS_API_URL`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `OTP_EXPIRY_SECONDS`), so one `.env` can configure every API.

The mock provider never sends an SMS and is refused in production. With `OTP_DEV_INBOX=1` (development and tests only, mock only) each code is recorded in an in-memory inbox shown at `GET /__dev/otp-inbox` (HTML, auto-refresh) and `/__dev/otp-inbox.json`. The route exists only when enabled and answers only loopback socket addresses (a forged `X-Forwarded-For` does not help). Entries show the masked number, expire with the code, and hold at most 50. A code read there still goes through normal verification, attempts and expiry: there is no universal code.

## Shift authorization (separate from sign-in)

- `GET /api/v1/guard/duty-status` (any signed-in guard): `onDuty`, `society`, `gate` (current shift's, else the next, else the most recent), `currentShift`, `nextShift`, `secondsUntilChange` (until the shift window opens or closes) and the off-duty `message`. Computed from server time; the app re-asks when `secondsUntilChange` elapses and never authorizes from the device clock.
- Every gate operation (all `assignment` routes: visitors, approvals and escalation, passes, deliveries, parcels, cabs, vehicles, daily help and staff, service providers, handover, sync, uploads) requires a current `SCHEDULED` shift (± `SHIFT_GRACE_MINUTES`) at an active gate, checked by the route middleware (`routes/builder.ts`). Otherwise `403 GUARD_SHIFT_REQUIRED` ("You are currently off duty. Gate operations will be available during your authorized shift.").
- Off duty, a guard keeps: profile, settings, shifts (today, upcoming, schedule, history), attendance, notifications, sessions and devices.
- A shift ending during a session does not end the session; operations stop until the next shift window.

## OTP modes

| | `OTP_MODE=live` (default; production) | `OTP_MODE=development` |
|---|---|---|
| Code | random, `crypto.randomInt` | `DEV_OTP` for numbers in `DEV_OTP_ALLOWED_MOBILES`; random for everyone else |
| Delivery | `OTP_PROVIDER` (fast2sms, msg91) | none (`OTP_PROVIDER=mock` required) |
| Allowed when | always | `NODE_ENV=development` (or test) on a local machine; startup fails in production and on hosted/staging platforms (`APP_ENV=staging`, Vercel, Render, Railway, Fly.io, Cloud Run, Heroku, Azure, AWS) |
| Number not in the list | n/a | `503 OTP_DELIVERY_NOT_CONFIGURED` (no undeliverable random code), unless `OTP_DEV_INBOX=1` |
| Provider down | `503`, never a fixed-code fallback | n/a |

Development mode is built on the demo OTP checks below (it sets `DEMO_MODE`, `DEMO_OTP_ENABLED`, `DEMO_OTP`, `DEMO_OTP_ALLOWLIST`). The fixed code is verified on the server like any other: same challenge, expiry, attempts and single use, and the same eligibility checks.

## Demo sign-in (never in production)

For demos, a fixed OTP can be accepted for **synthetic numbers only**:

- All of these must hold: `NODE_ENV` is not `production`, `DEMO_MODE=1`, `DEMO_OTP_ENABLED=1`, `DEMO_OTP` set (6 digits) and the number listed in `DEMO_OTP_ALLOWLIST`.
- No SMS is sent to allowlisted numbers, and `send-otp` returns `demoAccount: true`.
- Every other number still gets a random code by SMS.
- Startup fails (`ConfigurationError`) if any demo setting is enabled with `NODE_ENV=production`. This is covered by an automated test.

## Error codes

`VALIDATION_ERROR` (400), `INVALID_OTP`, `OTP_EXPIRED`, `OTP_ATTEMPTS_EXCEEDED`, `OTP_COOLDOWN` (429), `RATE_LIMITED` (429), `GUARD_NOT_AUTHORIZED` (403), `GUARD_INACTIVE` (403), `ACCOUNT_SUSPENDED` (403), `SOCIETY_UNAVAILABLE` (403), `OTP_DELIVERY_UNAVAILABLE` (503), `DEVICE_REVOKED` (403), `UNAUTHORIZED` (401), `GUARD_ASSIGNMENT_REQUIRED` (403), `MAINTENANCE_MODE` (503).
