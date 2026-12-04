# Guard API database schema

The Guard API shares one MongoDB database with the central MyEgate API (`backend/`, used by the Resident App, Society Admin portal and Super Admin) and the admin portal backend (`web/backend/`). There is exactly one record for every real-world thing: a visitor registered at the gate is the same `visitors` document the resident approves and the admin reports on.

Models: `src/models/shared.ts` (collections owned by other services) and `src/models/guard.ts` (guard-owned).

## Rules for shared collections

- The Guard API declares each shared collection as a **compatible superset**: same collection name, same field names and enums, plus optional guard-only fields that other services ignore.
- `strict: 'throw'` on writes, so a typo can never create a stray field; `autoIndex: false` and `autoCreate: false`, so the Guard API never builds or drops another service's indexes.
- Additional indexes the Guard API needs are created explicitly in `src/config/database.ts` (`ensureIndexes`), are additive only, and are all named with a `guard_` prefix.
- Nothing is ever dropped or renamed.

## Shared collections (owner: central backend)

| Collection | Guard access | Guard-only optional fields |
|---|---|---|
| `users` | read; update own name/photo | none |
| `sessions` | read/write rows with `channel: 'guard'` only | none (channel isolates guard sessions) |
| `societies`, `societysettings` | read | settings may carry `parcelHandoverPolicy`, `dailyHelpNotifications`, `overstayMinutes`, `deliveryCompanies`, `emergencyContacts` (read if present) |
| `blocks`, `floors`, `wings`, `flats` | read | none |
| `societymemberships` | read (to find a flat's approved residents) | none |
| `gates` | read | `gateType` (MAIN/SERVICE/…; inferred from name/direction when absent) |
| `securityguards`, `guardshifts` | read (the current SCHEDULED shift is the guard's assignment) | none |
| `guardattendances` | read/write | `gateId`, `userId`, `state`, `open`, `breaks` |
| `visitors` | read/write (gate-side transitions only) | `mobileNumber`, `visitorCount`, `vehicleType`, `photoKey`, `notes`, `company`, `deliveryCategory`, `serviceType`, `source`, `passId`, `invitationId`, `createdBy`, `approvalRequestedAt`, `approvalRequestCount`, `cancelledAt`, `cancelReason`, `checkInGateId`, `checkOutGateId`, `guardDecisionNotifiedAt`, `escalatedAt`, `escalationCount`, `expiryNotifiedAt` |
| `deliveries` (Parcel) | read/write | `gateId`, `guardId`, `receivedBy`, `deliveryCategory`, `description`, `packageCount`, `trackingRef`, `photoKey`, `notes`, `deliveryVisitorId`, `collectedAt`, `collectedByName`, `collectionHandledBy` |
| `vehicles` | read | none |
| `domesticstaff` | read | none |
| `staffattendances` | read/write | `guardId`, `checkedInBy`, `checkedOutBy`, `checkOutGateId`, `open`, `clientRequestId` |
| `visitorinvitations`, `visitorpasses` | read; pass use counters written atomically | none |
| `securityincidents` | read/write | `category`, `location`, `guardId`, `attachmentKeys`, `comments`, `clientRequestId` |
| `notifications` | write (to residents/admins/guards); read own | none |
| `admingrants` | read (who receives escalations and incident alerts) | none |
| `auditlogs` | write; read for visitor timelines | none |
| `backgroundjobs` | write/read `kind: 'guard.push.retry'` only | none |

### Visitor status (the one state machine)

Stored `status` values are the central enum: `PENDING`, `APPROVED`, `REJECTED`, `CHECKED_IN`, `CHECKED_OUT`, `CANCELLED`. `EXPIRED` is **derived** (a `PENDING`/`APPROVED` record whose `approvalExpiresAt` has passed) and never stored, because the central enum does not contain it. The Guard API returns it as `lifecycleStatus`. See VISITOR_APPROVAL_WORKFLOW.md.

## Guard-owned collections

| Collection | Purpose | Key indexes |
|---|---|---|
| `guardotpchallenges` | OTP challenges; the code is stored only as an HMAC | TTL on `expiresAt`; `mobileNumber` |
| `guardratelimits` | Rate-limit counters when Redis is not configured | TTL; unique `{scope, identity, window}` |
| `guarddevices` | Device registry: binding, heartbeat, revocation | unique `{userId, deviceId}`; `{societyId, lastSeenAt}` |
| `devicetokens` | Expo push tokens (guard app) | unique `token` |
| `guardpreferences` | Language, theme, notification categories | unique `userId` |
| `shifthandovers` | Handover notes and acknowledgement | `{societyId, gateId, createdAt}` |
| `syncrecords` | Offline sync idempotency (`clientRecordId` + payload hash) | unique `{userId, clientRecordId}` |
| `vehiclevisits` | Vehicle entry/exit log | unique `{societyId, clientRequestId}`; unique partial `{societyId, vehicleNumber}` while `INSIDE` |
| `guarduploads` | Upload metadata (photo/attachment keys, owner, society, size, type) | `{societyId, createdAt}` |

## Additive indexes on shared collections (`guard_` prefix)

Created by `ensureIndexes()` at startup (idempotent):

- `visitors`: decision watcher, expiry watcher (partial on `PENDING`), visitors inside, per-gate lists, deterministic idempotency ids.
- `visitorpasses`: `guard_pass_digest` on `tokenDigest`.
- `backgroundjobs`: `guard_job_due` for push retries.
- `staffattendances`, `guardattendances`: open-record uniqueness (partial on `open: true`).

## Data retention

- Visitor and parcel photos: deleted after `UPLOAD_RETENTION_DAYS` (default 90) by the `upload-retention` job, which also unsets `visitors.photoKey`.
- Incident attachments: kept at least 365 days.
- OTP challenges and rate-limit counters expire by TTL.
- Visitor, delivery, attendance and audit records are never deleted by the Guard API.
