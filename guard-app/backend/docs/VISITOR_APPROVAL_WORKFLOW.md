# Visitor approval workflow

One visitor record (`visitors` collection), one state machine, one owner per transition. Every transition is a conditional, atomic `findOneAndUpdate` on the current state, so two devices racing on the same visitor cannot both succeed.

## States

| Stored `status` | Meaning |
|---|---|
| `PENDING` | Registered at the gate, waiting for a resident of the flat |
| `APPROVED` | A resident of the flat approved (`decisionBy` = that resident) |
| `REJECTED` | A resident of the flat rejected |
| `CHECKED_IN` | Inside the society |
| `CHECKED_OUT` | Left |
| `CANCELLED` | Withdrawn by the guard before a decision (visitor left) |

**`EXPIRED` is derived, not stored.** A `PENDING` or `APPROVED` record whose `approvalExpiresAt` (`APPROVAL_EXPIRY_MINUTES`, default 15) has passed is expired. The Guard API returns it as `lifecycleStatus: 'EXPIRED'` and `approvalStatus: 'EXPIRED'`. It is not written to `status` because the central backend's enum does not include it, and the guard and resident must keep reading the same value.

## Transitions and their single owner

```
                 resident approves (Resident API)
   [guard creates] PENDING ───────────────────────────► APPROVED ── guard check-in ──► CHECKED_IN ── guard check-out ──► CHECKED_OUT
                     │  └── resident rejects (Resident API) ──► REJECTED
                     ├── guard cancels ──► CANCELLED
                     └── approvalExpiresAt passes ──► (EXPIRED, derived; guard may re-request)
```

| Transition | Owner | Endpoint | Guarded by |
|---|---|---|---|
| create → `PENDING` | Guard API | `POST /api/v1/guard/visitors` (also `/deliveries`, `/cabs`, `/service-providers/visits`) | flat belongs to the guard's society; the flat has an approved resident; idempotent by `clientRequestId` |
| `PENDING` → `APPROVED` / `REJECTED` | **Resident API only** | `POST /api/v1/visitors/:id/approve` or `/reject` (central backend) | caller is an approved member of that flat with `visitors:approve`; request not expired |
| `PENDING` → `CANCELLED` | Guard API | `POST /visitors/:id/cancel` (or `/cancel-approval`) | still `PENDING` |
| `APPROVED` → `CHECKED_IN` | Guard API | `POST /visitors/:id/check-in` | `status: APPROVED` **and** `decisionBy` set (a resident decided) **and** `approvalExpiresAt` in the future, all in one atomic update; the visitor's gate or society scope |
| `CHECKED_IN` → `CHECKED_OUT` | Guard API | `POST /visitors/:id/check-out` | `status: CHECKED_IN`; any gate of the same society |
| QR pass → `CHECKED_IN` | Guard API | `POST /passes/:id/redeem` / `/passes/check-in` | valid, unrevoked, unexpired pass with uses left; atomic use-count increment; the resident who invited still belongs to the flat |

The central backend also has gate endpoints (`/api/v1/visitors/entry-request`, `/:id/check-in`, `/:id/check-out`) with identical predicates. The Guard App does not use them. They are duplicates that should be deprecated in favour of the Guard API, but they are not removed, because removing them is outside this service.

## What a guard can never do

- **Approve or reject.** There is no approve/reject endpoint in the Guard API (`404`), and the central approve endpoint refuses guards (`403`). `GET /profile/permissions` lists `visitors:approve` under `denied`.
- **Auto-approve on timeout.** No job or setting turns silence into approval (`autoApproveOnTimeout: false` in `/society/settings`). When a request expires the guard is told, the visitor cannot enter, and the guard may send a fresh request.
- **Bypass approval offline.** Offline-created visitors are synced as `PENDING`; offline check-ins are re-validated by the server and rejected with `APPROVAL_PENDING` if no resident approved.

## Waiting, reminders, escalation and expiry

- **Resend:** `POST /visitors/:id/resend-request` (alias `resend-approval`), at most once per 30 s, re-notifies the flat's residents and restarts the expiry window.
- **Escalate:** `POST /approvals/:id/escalate` after `ESCALATION_AFTER_SECONDS` (120) of waiting. It notifies the society's admin roles (`SOCIETY_ADMIN`, `SOCIETY_MANAGER`, `SECURITY_SUPERVISOR`) and the guard's supervisor, and reminds the flat's residents. It is claimed atomically once per request (`ALREADY_ESCALATED` on repeat) and **never changes the status**: an admin cannot approve on a resident's behalf through it either.
- **Expiry:** the `request-expiry` job finds expired `PENDING` requests once per request, publishes `visitor.request.expired` to the gate and notifies the guard (`VISITOR_REQUEST_EXPIRED`). Check-in after expiry fails with `APPROVAL_EXPIRED`.

## How the guard learns the decision

The resident decides in the central API, which has no real-time channel to the gate. The Guard API's `resident-decisions` job (every `JOB_INTERVAL_SECONDS`, default 5 s) picks up decided records it has not yet announced (`guardDecisionNotifiedAt` unset), and for each:

- emits `visitor.approval.updated` to the gate and society rooms,
- writes a `VISITOR_APPROVED` / `VISITOR_REJECTED` notification for the guard (with Expo push).

The app also refreshes the visitor on demand (`GET /visitors/:id/status`), so it works with no socket.

## Timeline

`GET /visitors/:id/timeline` (guard) and `GET /internal/societies/:societyId/visitors/:id/timeline` (admin portal backend) merge the record's timestamps with `auditlogs` entries from both services: `CREATED`, `APPROVAL_REQUESTED`, `APPROVAL_RESENT`, `ESCALATED`, `APPROVED`/`REJECTED` (actor shown as a resident display name), `EXPIRED`, `CHECKED_IN`, `CHECKED_OUT` (with gate names) and `CANCELLED`.

## Error codes the app must handle

`APPROVAL_PENDING`, `APPROVAL_EXPIRED`, `VISITOR_REJECTED`, `VISITOR_STATE_CHANGED`, `VISITOR_LOCKED`, `ALREADY_CHECKED_IN`, `NOT_CHECKED_IN`, `ALREADY_CHECKED_OUT`, `APPROVAL_COOLDOWN` (429), `NOT_ESCALATABLE`, `ALREADY_ESCALATED`, `NO_ACTIVE_RESIDENT`, `MODULE_DISABLED`.
