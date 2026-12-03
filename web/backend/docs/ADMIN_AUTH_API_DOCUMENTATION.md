# Admin Portal authentication API

All paths below are relative to `/api/v1`. Successful responses use the existing `success`, `message`, `data` and `meta` envelope. Mutations require an exact allowlisted browser origin and `X-MyEgate-Portal: 1`. Requests with a body use JSON.

| Method | Path | Contract |
| --- | --- | --- |
| POST | `/auth/otp/send` | Accepts `countryCode` and `mobileNumber`. Returns `challengeId`, `expiresIn`, `resendAfter` and `maskedMobileNumber`. Delivery is independent of account lookup. |
| POST | `/auth/otp/resend` | Accepts `challengeId`. Returns a replacement challenge when permitted. |
| POST | `/auth/otp/verify` | Accepts `challengeId`, six-digit `otp` and the existing web `device` object. Returns `accessToken`, `accessExpiresIn`, `sessionId` and `account`. Sets the HttpOnly refresh cookie. |
| POST | `/auth/refresh` | Rotates the refresh cookie and returns access credentials. |
| GET | `/auth/me` | Returns the account bootstrap. `/admin/bootstrap` is the existing equivalent. |
| GET | `/admin/societies` | Returns currently authorized societies. |
| POST | `/auth/switch-society` | Accepts `societyId`, revalidates access and returns the bound society. |
| GET | `/auth/me/roles` | Returns the platform role or active society base role and any active custom role ID. Returns an empty array while society selection is pending. |
| GET | `/auth/me/permissions` | Returns current effective permission identifiers. |
| GET | `/auth/me/modules` | Returns currently accessible module identifiers. |
| GET | `/auth/me/navigation` | Returns permitted navigation entries with `path`, `label`, `icon`, `group` and `permission`. |
| GET | `/auth/sessions` | Lists live portal sessions. Accepts the optional `before` cursor. |
| DELETE | `/auth/sessions/:id` | Revokes the caller's matching portal session. |
| POST | `/auth/logout` | Revokes the cookie's portal session and clears the cookie. |
| POST | `/auth/logout-all` | Revokes the caller's live portal sessions and clears the cookie. |

The `GET /auth/me*`, society, session and logout-all operations use bearer access credentials. The 14 normal `/auth` operations and `GET /admin/societies` cover the 15 requested capabilities. Two developer operations remain conditional on the existing local development checks.

Use `account.platformAdmin`, `account.activeSociety` and `account.requiresSocietySelection` to resolve the initial workspace. Expected public failures include 400 for malformed requests or invalid OTP, 401 for invalid credentials, 403 for denied portal access, 429 for limits and 503 for unavailable dependencies.
