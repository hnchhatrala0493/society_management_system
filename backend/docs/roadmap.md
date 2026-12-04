# Implementation tracker

| Phase | Work | Status |
| --- | --- | --- |
| 1 | Passwordless OTP, provider adapters (MSG91, Twilio Verify, Fast2SMS, local mock), MongoDB and Redis, auth middleware, device sessions with rotating refresh tokens, guarded legacy migration. Self-registration: a verified unknown number becomes a restricted account. | Done. Verified 2026-12-03 against MongoDB 7 and Redis 8. |
| 2 | Profile completion and avatar, society search and restricted discovery, join requests with history, admin approval/rejection, resident status and move-out, societies and settings, blocks, floors, flats, flat members, role catalog with OWN/FLAT/SOCIETY/PLATFORM scopes, escalation-safe role assignment. | Done. Verified 2026-12-03 (`tests/phase2.spec.cjs`). |
| 3 | App config/version/bootstrap, recent activity and pending actions, visitor invitations and approvals, QR passes, gates, guards and gate assignment, security dashboard. | Done. Verified 2026-12-03 (`tests/phase3.spec.cjs`). Socket.IO events are emitted through a no-op hub until Phase 4 attaches the server. |
| 4 | Deliveries, family members, notices, maintenance, notifications, devices and preferences, BullMQ workers, authenticated Socket.IO. | Pending |
| 5 | Mobile integration of Phase 2–4 APIs, device smoke tests, security audit, deployment preparation. | Pending (OTP login, SecureStore, session restore and dashboard were wired earlier) |

Verify each phase before replacing the corresponding mobile demo data. Billing, payments, subscriptions, amenities and community features are outside the core delivery.

## Cross-service ownership

`backend/` owns users, sessions, societies, blocks, flats and memberships. It reads and writes `admingrants`, `societysettings`, `floors`, `gates`, `securityguards`, `guardshifts`, `visitorinvitations`, `visitorpasses` and `auditlogs` using the Admin Portal's field names and index specs (see `src/platform/models.ts`). A join request is a `PENDING` membership, so the Admin Portal approval queue and the mobile approval API act on the same record. Mobile admin authority comes from `admingrants`, so a role granted in either place works in both.

Visitors are shared with the Guard API (`guard-app/backend`). Both use the same visitor statuses, the deterministic idempotent visitor ids, and `VisitorPass.tokenDigest = sha256(token)` with atomic `useCount < maxUses` redemption. A pass issued in the resident app can therefore be scanned by either API. `EXPIRED` is never stored on a visitor: a `PENDING` or `APPROVED` visit becomes expired when `approvalExpiresAt` passes.
