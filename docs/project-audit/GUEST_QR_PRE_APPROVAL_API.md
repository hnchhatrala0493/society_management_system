# Guest QR pre-approval: API reference

MyEgate · 2026-12-10

This document describes the endpoints of the guest pre-approval and QR entry flow, for app developers. One endpoint is new, `POST /guard/visitors/qr/reject`. All the others already existed and are unchanged. No endpoint was duplicated.

## Conventions

| | Resident API (`backend`) | Guard API (`guard-app/backend`) |
|---|---|---|
| Base path | `/api/v1` | `/api/v1/guard`; older app builds use `/api/guard`, which serves the same routes |
| Authentication | `Authorization: Bearer <resident access token>` | `Authorization: Bearer <guard access token>` |
| Scope | Society and flat come from the caller's **active membership** | Society and gate come from the guard's **current shift** (`assignment` access) |
| Success | `{ success: true, message, data, meta }` | `{ success: true, message, data }` |
| Error | `{ success: false, message, error: { code, details }, requestId }` | `{ success: false, message, error: { code, details } }` |

Common errors on every endpoint:

| Status | Codes | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | The body or query is invalid |
| 401 | Token codes | The caller is not signed in |
| 403 | `GUARD_SHIFT_REQUIRED`, `GATE_NOT_ASSIGNED`, `MODULE_DISABLED` | The guard is off shift, named a gate other than their shift's, or the society switched visitors or QR passes off |
| 404 | `NOT_FOUND` | The record does not exist or belongs to another society or flat; both look the same |
| 429 | `RATE_LIMITED` | Too many requests |

---

## Resident endpoints

Roles: an approved resident (owner, tenant or family member) of the active flat. Inviting and cancelling need the `visitors:invite` permission; reading needs `visitors:read`.

### Create a guest pre-approval

`POST /api/v1/resident/visitors/invitations`, limited to 30 per hour per resident.

```json
{
  "visitorName": "Neha Verma",
  "mobileNumber": "+919876543210",
  "visitorType": "GUEST",
  "purpose": "Dinner",
  "expectedArrivalAt": "2026-12-11T19:30:00+05:30",
  "expectedDepartureAt": "2026-12-11T23:00:00+05:30",
  "visitorCount": 2,
  "vehicleNumber": "GJ05AB1234",
  "company": "Acme",
  "additionalInstructions": "Ring twice"
}
```

- **Required fields:** `visitorName`, `mobileNumber` (with country code), `visitorType`, `purpose` and `expectedArrivalAt`.
- **`visitorType` values:** `GUEST`, `FAMILY`, `FRIEND`, `DELIVERY`, `CAB_DRIVER`, `SERVICE_PROVIDER`, `MAINTENANCE`, `OTHER`.
- **Flat:** never sent in the request. It is taken from the resident's active membership.

**201** returns the invitation and its QR:

```json
{ "id": "…", "status": "ACTIVE", "visitorName": "Neha Verma", "flat": "A-101", "entryPolicy": "SINGLE_ENTRY",
  "validFrom": "…", "expiresAt": "…", "canCancel": true, "hasQr": true,
  "qr": { "qrData": "<random token>", "entryCode": "3F9A1-0C7B2", "expiresAt": "…", "used": false } }
```

`qr` is `null` when the society has switched QR passes off, or when it requires a guest photo that hasn't been added yet.

**Errors (409):**

| Code | When |
|---|---|
| `INVALID_WINDOW` | Arrival is in the past or more than 30 days ahead, or departure is not after arrival |
| `TOO_MANY_GUESTS` | More guests than the society allows |
| `TOO_MANY_INVITATIONS` | 50 or more open invitations |

`INVITATIONS_DISABLED` returns **403**.

### List invitations

`GET /api/v1/resident/visitors/invitations?status=&visitorType=&from=&to=&cursor=&limit=`

- **`status`:** `UPCOMING`, `APPROVED` (opens later), `ACTIVE`, `CHECKED_IN`, `COMPLETED` (used), `EXPIRED` or `CANCELLED`.
- **200:** `{ items: Invitation[], nextCursor }`, newest first.

### Get one invitation

`GET /api/v1/resident/visitors/invitations/:id`

- **200:** the invitation, plus `invitedBy` and its `visits[]`.
- **404:** the invitation is not in the resident's flat.

### Get the QR

`GET /api/v1/resident/visitors/invitations/:id/qr`

- **200:** `{ invitationId, status, validFrom, qrData, entryCode, expiresAt, used }`, sent with `Cache-Control: no-store`.
- **409 `INVITATION_CLOSED`:** the invitation is cancelled, expired or completed.
- The QR holds only a 256-bit random token. The entry code is derived from the token's hash.

### Cancel an invitation

`POST /api/v1/resident/visitors/invitations/:id/cancel`

- **200:** the invitation with `status: "CANCELLED"`.
- **Effect:** every pass of the invitation is revoked at once, and the next scan answers `PASS_REVOKED`.

**Errors (409):**

| Code | When |
|---|---|
| `VISITOR_INSIDE` | The guest is already inside |
| `INVALID_STATUS` | The invitation is already closed |

### Visits (history)

`GET /api/v1/resident/visitors/visits?status=INSIDE|HISTORY|…` and `GET /api/v1/resident/visitors/visits/:id` return entry and exit times, gates and time spent inside.

### Reusable (frequent) passes

These are the older invitation routes, still used by the app's "Frequent" mode:

- `POST /api/v1/visitors/invitations` with `visitorType: "FREQUENT"` (up to 30 days and 60 uses)
- `POST /api/v1/visitors/invitations/:id/pass`

---

## Guard endpoints

Roles: a signed-in security guard on a current shift of the society. Gate-scoped actions must name the gate of that shift.

### Validate a scanned QR

`POST /api/v1/guard/visitors/qr/validate`, limited to 30 per minute per guard. **Audited.**

```json
{ "qrToken": "<scanned text>", "intent": "CHECK_IN" }
```

- Send either `qrToken` or `entryCode` (`XXXXX-XXXXX`).
- `intent` is `CHECK_IN` (the default) or `CHECK_OUT`.

**200 for CHECK_IN.** Validating does not use up the pass.

```json
{ "valid": true, "action": "CHECK_IN", "invitationId": "…", "guestName": "Neha Verma", "guestCount": 2, "maskedMobile": "+91******3210",
  "flat": { "id": "…", "label": "101", "blockName": "Tower A" }, "invitedBy": "Asha M.", "society": { "id": "…", "name": "Green Park" },
  "gate": { "id": "…", "name": "Main Gate" }, "purpose": "Dinner", "expectedArrivalAt": "…", "validFrom": "…", "expiresAt": "…",
  "usesRemaining": 1, "confirmBefore": "…", "hasPhoto": false }
```

**200 for CHECK_OUT:** `{ valid: true, action: "CHECK_OUT", visitor }`.

**Errors:**

| Status | Code | Meaning |
|---|---|---|
| 404 | `PASS_INVALID` | Unknown token, or a pass of another society |
| 409 | `PASS_REVOKED` | Cancelled by the resident |
| 409 | `PASS_EXPIRED` | Past its validity |
| 409 | `PASS_NOT_YET_VALID` | Before the visit window |
| 409 | `PASS_ALREADY_USED` | No uses left |
| 409 | `ALREADY_CHECKED_IN` | The guest is inside; scan with `CHECK_OUT` |
| 409 | `NOT_CHECKED_IN` | `CHECK_OUT` scan, but nobody is inside with this pass |
| 403 | `PASS_RESIDENT_UNAUTHORIZED` | The inviting resident no longer lives in the flat |

**Audit entries:**

| Outcome | Action | Resource |
|---|---|---|
| Accepted entry scan | `guard.pass.validated` | the invitation |
| Exit scan | `guard.pass.exit_scanned` | the visit |
| Refused scan | `guard.pass.scan_refused` | `changedFields: [code, intent]` |

The token is never logged.

### Approve entry (check-in)

`POST /api/v1/guard/visitors/check-in`

```json
{ "invitationId": "…", "gateId": "…", "visitorCount": 2, "vehicleNumber": "GJ05AB1234", "verificationNote": "ID checked" }
```

- Only for a QR **this guard** validated **at this gate** within `QR_VALIDATION_MINUTES` (10 by default).
- `gateId` must be the gate of the guard's shift.
- The entry time is the server's time.
- The pass use is consumed atomically and the validation is used up.

**201** returns the visit (`visitStatus: "CHECKED_IN"`, entry time, gate, guard). The household is notified.

**Errors (409):**

| Code | When |
|---|---|
| `QR_VALIDATION_REQUIRED` | No fresh scan by this guard at this gate |
| `ALREADY_CHECKED_IN` | The guest is already inside |
| `PASS_REVOKED` | The resident cancelled after the scan |
| `PASS_ALREADY_USED` | The pass has no uses left |

### Reject entry (new)

`POST /api/v1/guard/visitors/qr/reject`, limited to 30 per minute per guard. **Audited.**

```json
{ "invitationId": "…", "gateId": "…", "reason": "Photo ID does not match" }
```

- **`reason`:** 3–200 characters. It is sent to the household and is not stored anywhere else.
- **Precondition:** the same fresh validation as check-in.
- **Effect:** the validation is used up, so approving afterwards needs a new scan. The pass is **not** consumed and the invitation stays open; the resident can still cancel it.

**200:**

```json
{ "invitationId": "…", "refused": true, "refusedAt": "…", "gate": { "id": "…", "name": "Main Gate" } }
```

**Errors:** **409 `QR_VALIDATION_REQUIRED`** (no fresh scan by this guard at this gate) and **404** (the invitation is not in this society).

**Side effects:**

- Audit entry `guard.pass.entry_refused`.
- A `VISITOR_ENTRY_REFUSED` notification to every resident of the flat. It opens the invitation in the Resident App.
- A realtime `pass:refused` event, alias `visitor.pass.refused`.

### Visitors inside and visitor history

- **Inside:** `GET /api/v1/guard/visitors/inside?page=&limit=&search=&category=` lists who is inside, society-wide.
- **History:** `GET /api/v1/guard/visitors/history?page=&limit=&from=&to=` lists completed, denied, cancelled and expired visits.

### Confirm exit (check-out)

`POST /api/v1/guard/visitors/:id/check-out`

```json
{ "gateId": "…", "verificationNote": "Bag checked" }
```

- **200:** the visit with `visitStatus: "CHECKED_OUT"`, exit time, exit gate and duration. The household is notified.
- **409:** the visitor is not inside.
- The scanner reaches this endpoint after a `CHECK_OUT` scan of the same QR.

### Other existing pass endpoints (unchanged)

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/guard/visitors/expected` | Invited guests expected today who haven't entered |
| `GET /api/v1/guard/visitors/invitations/:id/photo` | Guest photo. Only after this guard's fresh scan |
| `POST /api/v1/guard/passes/verify-qr`, `/passes/verify-code` | Older verify calls; they don't consume the pass |
| `POST /api/v1/guard/passes/:id/redeem`, `GET /passes/:id/status` | Older one-step redeem and pass status |
