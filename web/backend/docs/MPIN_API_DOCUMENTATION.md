# Proposed MPIN API contract

All paths below are under /api/v1/auth/mpin. Use strict Zod input, existing portal origin/header checks and response envelopes. MPIN values are six-character digit strings. Public login denies account, PIN and device failures with the same 401 response. Throttling uses a generic 429. Redis or dependencies unavailable returns 503 and no session or reset grant.

| Method and path | Gate and request | Result |
| --- | --- | --- |
| GET /status | Authenticated web-admin session | Availability, enabled status, recent OTP requirement, permitted actions and change/use timestamps for this user |
| POST /setup | Authenticated web-admin session and an unused recent OTP proof. Body pin and confirmation | Create credential only if absent. Where already enabled, verify the current PIN under limits before registering a browser. Never overwrite here. Issue a trusted cookie on trusted enrollment |
| POST /login | Origin checked, body countryCode, mobileNumber, pin and existing device metadata format, valid trusted cookie, Redis limits and current portal eligibility | Existing access/session response and existing HttpOnly refresh cookie |
| POST /change | Authenticated web-admin session, unused recent OTP proof, rate-limited currentPin, new pin and confirmation | Change credential by generation compare-and-set, revoke old trust, clear its cookie and apply web session revocation |
| POST /forgot | Public rate-limited body countryCode and mobileNumber | Uniform accepted response and opaque reset challenge reference, with no enrollment disclosure |
| POST /verify-otp | Public rate-limited body challengeId and otp plus backend-bound browser context | Short-lived opaque, purpose-bound authorization, held only in memory. No access or refresh token |
| POST /reset | Single-use reset authorization and pin/confirmation | Change credential by generation compare-and-set, revoke all trust and apply web session revocation. Existing OTP login required to enroll again |
| POST /disable | Authenticated web-admin session and unused recent OTP proof | Disable credential, invalidate device generation, clear trusted cookie and invalidate MPIN-derived sessions as approved |
| GET /devices | Authenticated web-admin session | Paginated owned browser metadata, with no token hashes |
| DELETE /devices/:deviceId | Authenticated web-admin session and ownership-conditional update | Revoke trust and linked MPIN sessions; uniform not-found behavior |
| DELETE /devices | Authenticated web-admin session and unused recent OTP proof | Revoke all owned trusted browsers and apply the same session policy |

First implementation proposal: reuse fresh successful portal OTP login for step-up rather than add duplicate OTP login endpoints. Record a short-lived, single-use server proof keyed to user ID, live session ID and authVersion. Never infer recency from access-token issue time, refresh or development login. Candidate proof TTL is five minutes. Errors and payload names above are draft contracts, pending implementation and integration.


## 2026-12-02 isolated MPIN implementation

The 11 draft operation contracts are encoded in src/mpin/contracts.ts, including the previously proposed revoke-all operation. Their Zod schemas and typed service interface are independent of Express. The active app was verified to return 404 with no cookie for a POST to the MPIN login route. OTP, reset and trust workflows have no handler, data store or provider binding in this phase.
