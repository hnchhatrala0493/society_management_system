# MPIN security design

## Trust and authentication

Use an opaque random 256-bit browser secret. Store only a domain-separated digest, and deliver the raw secret only through a host-only Secure, HttpOnly, SameSite=Strict cookie with expiry. Trust requires user ownership, current credential generation, positive expiry and no revocation. Auth transitions must recheck the generation and current user eligibility around session issuance. Use the existing portal authorization and tenant scoping, and deny privileged platform-wide MPIN login by default until its step-up policy is separately approved. A missing or stale device requires OTP enrollment. Browser or IP metadata can inform risk decisions but does not confer trust.

Use Node 24 asynchronous scrypt with a unique random salt and an independent backend-only pepper, versioned KDF metadata and constant-time comparison. Proposed starting point is N=2^17, r=8, p=1 with an explicit memory ceiling above the KDF requirement. Benchmark on Vercel, cap concurrent KDF work per instance and gate it behind Redis admission; the local work cap is resource protection, not the distributed security limit. Reject repeated digits, common PINs, runs and obvious patterns at enrollment. Plan pepper rotation using OTP reprovisioning and revocation.

## Recovery, abuse and revocation

Reserve account, IP and device attempts atomically per bucket in Redis before the KDF. Prefer fail-closed independent per-bucket atomic operations; partial charges are safe. Initial proposed cap is five attempts with a 15-minute initial lockout and bounded escalating backoff. Use Redis TTL and server time rather than request sleeps. Preserve a shared destination SMS quota across purposes, including ordinary OTP. No raw phone, PIN, OTP, cookie or reset token appears in logs. Audit only outcomes and safe internal IDs.

Use reset-specific challenge storage and verify reset purpose before consuming. A Redis namespace alone cannot establish provider-level OTP separation. Managed Verify delivery must have a distinct service for reset and reject cross-purpose verification with the configured provider. Use an opaque reset authorization with atomic single-use consumption, tied to purpose, verified identity and credential state. Replay, expired challenges and Redis faults fail closed. Make account existence responses uniform, including for absent or disabled MPIN, and verify provider behavior and timing in isolated tests.

Advance credential generation on reset/change/disable to invalidate all old trust immediately. Plan portal-only session invalidation with checks that preserve mobile sessions and close the in-flight login or refresh race. Individual browser revocation invalidates MPIN sessions tied to that browser. Keep existing portal origin guards and cookie security. No implementation or security sign-off occurred in this audit.

References: [Node.js 24 crypto](https://nodejs.org/download/release/v24.21.0/docs/api/crypto.html), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).


## 2026-12-02 isolated MPIN implementation

Node asynchronous scrypt was implemented with N=2^17, r=8, p=1, a 160 MiB maxmem setting, per-credential randomness, an independent pepper and constant-time digest comparison. Device tokens use 256 random bits and a domain-separated digest. Tests covered short/weak inputs, invalid configuration, prefix-free credential handling and safe projections. Route admission, KDF concurrency limits, Redis, recent OTP proof, cookie issuance, revocation and provider behavior are still integration work.
