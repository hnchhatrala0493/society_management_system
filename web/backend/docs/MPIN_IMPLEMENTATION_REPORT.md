# MPIN implementation report

## Phase 1 audit

The Admin Web uses Login.tsx and services/auth.service.ts. The Admin API's app.ts defines the OTP routes, portal authorization check, session cookie helper and bootstrap. The shared backend's AuthService already exposes createSession and checks active users, authVersion and live sessions. Session.channel separates mobile and web-admin. The existing Device model stores session metadata and does not validate ownership of a browser-held secret. Challenges supports named Redis keys. Existing Platform Settings does not expose a dedicated MPIN authentication category.

Phase 2 should add Admin API credential and trusted-browser models and services with no changes to mobile OTP defaults. Phase 3 should wire proof consumption, the existing portal eligibility checks, AuthService.createSession and the existing refresh-cookie response. Phase 4 should add OTP/MPIN tabs, optional setup, recovery and security management using the existing components and in-memory MPIN inputs. Phase 5 should evaluate bounded settings separately. Later phases own security tests, all ten browser viewports and clean Vercel verification. Each phase needs its checkpoint approval.

## Additive database migration

Use Admin API-owned collections for credentials (unique userId; pin digest, random salt, KDF parameters, pepper version, enablement, credential generation, change and use timestamps) and trusted browsers (unique opaque token digest; userId, credential generation, timestamps, expiry and revocation). Use excluded secret fields, a lookup index for user and device state, and an expiry TTL index with a separate Date field. Check expiry in queries because TTL removal is asynchronous. Keep browser labels untrusted and optional.

Any optional portal session fields for authentication method, web security generation and trusted-device ID must be additive. Old sessions confer no recent OTP proof. Existing User, Session and Device data needs no migration or rehash. Create and verify indexes in an isolated test database before enabling the flag. Roll back by disabling the flag, denying existing MPIN-derived sessions under the approved revocation policy, and retaining records. Existing OTP routes and mobile sessions remain compatible.


## 2026-12-02 isolated MPIN implementation

Added six fixture screens in web/src/mpin, a reusable six-digit control, and a separate loopback Vite development entry at /mpin-preview.html. The production build contains neither that entry nor its MPIN strings. The Admin API has isolated contracts, security helpers and review-only Mongoose schemas under src/mpin. The existing OTP and session routes were not edited.
