# Guard authentication flow

Passwordless mobile OTP. Guards are provisioned by the Society Admin (central API `POST /api/v1/guards`, then `assign-gate`); nobody can self-register as a guard.

## Sign-in

1. **`POST /api/v1/guard/auth/send-otp`** `{ countryCode, mobileNumber }`
   - The number must belong to a user with an `ACTIVE` `securityguards` row in an `ACTIVE` society. Otherwise `403 GUARD_NOT_AUTHORIZED`, so the endpoint cannot be used to send SMS to arbitrary numbers.
   - A 6-digit code is generated, stored only as an HMAC (`OTP_HMAC_SECRET`) and sent by the configured provider (`fast2sms` or `msg91`; `mock` only outside production).
   - Limits: resend cooldown `OTP_RESEND_COOLDOWN_SECONDS` (60), `OTP_SMS_HOURLY_LIMIT` per number per hour (5), 20 sends per IP per 15 min.
   - Response: `challengeId`, `expiresIn`, `resendAfter`, `maskedMobileNumber`.
2. **`POST /auth/resend-otp`** `{ challengeId }`: same limits.
3. **`POST /auth/verify-otp`** `{ challengeId, otp, device: { deviceId, platform, appVersion, model? } }`
   - Attempts are counted atomically; after `OTP_MAX_ATTEMPTS` (5) the challenge is dead. Codes expire after `OTP_EXPIRY_MINUTES` (5). 60 verifies per IP and 20 per device per 15 min.
   - **Device binding:** the device is registered in `guarddevices`. A device the society admin revoked gets `403 DEVICE_REVOKED`, even with a valid OTP.
   - A `sessions` row with `channel: 'guard'` is created and tokens are issued.
   - Response: `accessToken`, `refreshToken`, `sessionId`, `expiresIn`, `nextAction` (`DASHBOARD`, `SELECT_ASSIGNMENT` or `NO_ACTIVE_SHIFT`), and the current `assignment`.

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

## Demo sign-in (never in production)

For demos, a fixed OTP can be accepted for **synthetic numbers only**:

- All of these must hold: `NODE_ENV` is not `production`, `DEMO_MODE=1`, `DEMO_OTP_ENABLED=1`, `DEMO_OTP` set (6 digits) and the number listed in `DEMO_OTP_ALLOWLIST`.
- No SMS is sent to allowlisted numbers, and `send-otp` returns `demoAccount: true`.
- Every other number still gets a random code by SMS.
- Startup fails (`ConfigurationError`) if any demo setting is enabled with `NODE_ENV=production`. This is covered by an automated test.

## Error codes

`INVALID_OTP`, `OTP_EXPIRED`, `OTP_ATTEMPTS_EXCEEDED`, `OTP_COOLDOWN` (429), `RATE_LIMITED` (429), `GUARD_NOT_AUTHORIZED` (403), `DEVICE_REVOKED` (403), `UNAUTHORIZED` (401), `GUARD_ASSIGNMENT_REQUIRED` (403), `MAINTENANCE_MODE` (503).
