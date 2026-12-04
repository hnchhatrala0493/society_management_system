# Guard backend status

As of 2026-12-04. The classifications rest on the executed test results in API_TEST_REPORT.md: 122 Guard API tests, 4 cross-service E2E tests, and the central backend's 43 + 28 regression tests, all passing. No percentages are claimed.

**Overall: READY WITH LIMITATIONS.** The server side is complete and verified against the real central backend. What remains is mainly client-side (Guard App and Resident App) and production infrastructure verification.

| # | Area | Status | Notes |
|---|---|---|---|
| 1 | API inventory and contract (`/api/v1/guard`, envelopes, pagination, OpenAPI) | **READY** | 171 routes, generated inventory, Swagger; `/api/guard` kept as an alias for released app builds |
| 2 | Authentication (OTP, tokens, sessions, rate limits) | **READY** | Rotation with reuse detection; channel isolation verified across services. OTP challenges are in MongoDB (HMAC + TTL), not Redis: a documented deviation |
| 3 | Demo OTP | **READY** | Allowlisted synthetic numbers only; production refuses it at startup (tested) |
| 4 | Device management and revocation | **READY WITH LIMITATIONS** | Server and app wipe are done; the admin portal has no UI yet (internal API only) |
| 5 | Profile, assignment, permissions, language | **READY** | Assignment always from the server-side shift |
| 6 | Society, gates, settings, categories, directory | **READY** | Resident data limited to display names |
| 7 | Visitor registration and categories | **READY** | Category codes plus stored values; conditional required fields; idempotent |
| 8 | Resident approval workflow (one record, one owner per transition) | **READY WITH LIMITATIONS** | Verified end to end against the central API. The Resident App does not yet call `/visitors/pending` or register push tokens, so residents depend on in-app inbox polling until that ships |
| 9 | Check-in and check-out state machine | **READY** | Atomic; duplicates refused; cross-gate and cross-society rules tested |
| 10 | Escalation and expiry | **READY** | Never auto-approves; once per request; admins notified |
| 11 | QR passes and entry codes | **READY** | Non-consuming verification; atomic, idempotent redemption; no personal data in the QR |
| 12 | Deliveries and parcels, daily help, vehicles, service providers, cabs | **READY** | Handover policy, resident notifications, vehicle search and exit |
| 13 | Shifts, attendance, handover | **READY** | Acknowledgement by the incoming guard only |
| 14 | Notifications and push | **READY WITH LIMITATIONS** | Inbox plus Expo push with a retry queue (tested with a stubbed Expo endpoint); real Expo delivery not tested here |
| 15 | Real-time events | **READY WITH LIMITATIONS** | Server-chosen rooms, v1 aliases, recovery via `/sync/changes`. The Redis adapter for multiple instances is untested. `guard.assignment.updated` is reserved (assignments change in the central API, which has no real-time channel) |
| 16 | Offline sync | **READY WITH LIMITATIONS** | Server bootstrap and replay are tested and cannot bypass approval. **The Guard App has no persistent offline queue yet** |
| 17 | Uploads, storage, retention | **READY WITH LIMITATIONS** | Content checks, signed URLs, retention job; S3 presigning not exercised against real S3 |
| 18 | Deployment, configuration, demo data, documentation | **READY WITH LIMITATIONS** | Dockerfile, health and readiness, validated env, idempotent demo seed and reset, 13 docs. Not deployed anywhere (needs owner authorization); first production start should be rehearsed on a staging copy of the database |

Nothing is classified **NOT READY** on the server side. These client items are not started:

- a Guard App offline write queue;
- Guard App screens for the v1-only features (escalation button, timeline, handover modes, vehicle search);
- Resident App push-token registration and a pending-approvals screen;
- an admin portal device-management UI.

## Changes outside `guard-app/backend`

- `guard-app/src/services/api.ts`:
  - all calls go to `/api/v1/guard`;
  - `DEVICE_REVOKED` wipes the session and registered caches and shows a notice;
  - `checkAppStatus()` added.
- `guard-app/src/app/guard-login.tsx`: forced-update and maintenance notices block sign-in; shows the revocation notice.
- No central backend or admin portal code was changed.

## Decisions to review

1. **Module default.** The Guard API now treats a missing `moduleConfig.visitors` as enabled, matching the canonical central approve path. The older central `backend/src/guard/visitors.ts` still requires `true`. Recommend aligning or removing it in the central backend.
2. **Duplicate gate endpoints.** The central backend's `/api/v1/visitors/entry-request|check-in|check-out` duplicate the Guard API with identical rules. Recommend deprecating them after the Guard App release.
3. **`EXPIRED` is derived, not stored,** because the central `visitors.status` enum lacks it. Adding it centrally would let both services store it.

## Local configuration note

`guard-app/.env` defines `EXPO_PUBLIC_GUARD_API_URL`, but the app reads `EXPO_PUBLIC_API_BASE_URL` (as in `.env.example`). Rename the variable locally, or the app will report that the API is not configured.
