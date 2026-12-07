# Visitor management

One visitor flow across the Resident App, the Guard App and Admin Web. All three APIs use the same MongoDB collections:
`visitorinvitations`, `visitorpasses`, `visitorinvitationphotos` and `visitors` (one document per visit).

**All three services must use the same database.** The Resident and Guard APIs must also share `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and `AUTH_HASH_SECRET`.
With separate databases, the Guard API answers `PASS_INVALID` for every QR a resident creates.

## States

Status is never sent by an app. Each endpoint makes one transition, and the database update repeats the check on the old status.

### Invitation (derived from stored records and the clock)

| State | Meaning | Leaves to |
|---|---|---|
| `APPROVED` | Invited; the QR window has not opened | `ACTIVE`, `CANCELLED` |
| `ACTIVE` | The QR can be used | `CHECKED_IN`, `CANCELLED`, `EXPIRED` |
| `CHECKED_IN` | The guest is inside | `COMPLETED` |
| `COMPLETED` | The guest has left and the QR is used up | – |
| `EXPIRED` | Nobody came before the window closed | – |
| `CANCELLED` | The resident cancelled it | – |

A resident's own invitation is its approval, so an invited guest is never approved twice.
The window opens `VISITOR_EARLY_ARRIVAL_MINUTES` (60) before the expected arrival. It closes `VISITOR_PASS_HOURS` (12) after the arrival, or at the expected departure if that is earlier.

### Visit

```
walk-in  -> PENDING --resident approves--> APPROVED --guard--> CHECKED_IN --guard--> CHECKED_OUT
               |--resident rejects--> REJECTED
               |--guard cancels-----> CANCELLED
               '--nobody answers----> EXPIRED (derived; can be requested again)
invited  -> scan + confirm ----------------------------------> CHECKED_IN --guard--> CHECKED_OUT
```

A society with `visitorApprovalRequired: false` takes walk-ins straight to `CHECKED_IN`. Entry and exit times are always the server's.

### Pre check-out

```
NOT_REQUESTED -> REQUESTED (resident) -> CONFIRMED_BY_GUARD (guard)
                     '-> CANCELLED (resident) -> REQUESTED
```

It never ends the visit. Only a guard's check-out does.

## QR code

- The QR holds only a random 32-byte token: no names, numbers or ids.
- The database looks passes up by the SHA-256 of the token. An AES-GCM copy lets the resident show the QR again.
- The entry code `XXXXX-XXXXX` is the start of that hash, for guests who cannot show the QR. Only an on-shift guard of the same society can use it.
- One invitation admits once. The use is counted atomically, so two guards scanning at the same moment admit one guest.
- A scan is only a check. The entry needs a second call by the **same guard at the same gate** within `QR_VALIDATION_MINUTES` (10).
- 30 scans a minute per guard.

## Resident API — `/api/v1/resident/visitors`

Society and flat come from the active membership; sending `societyId` or `flatId` is refused.

| Endpoint | Parameters |
|---|---|
| `GET /summary` | – |
| `POST /invitations` | `visitorName, mobileNumber, visitorType, purpose, expectedArrivalAt`; optional `expectedDepartureAt, visitorCount, vehicleNumber, company, additionalInstructions` |
| `GET /invitations` | `status, visitorType, from, to, cursor, limit` |
| `GET /invitations/:id`, `GET /invitations/:id/qr`, `POST /invitations/:id/cancel` | – |
| `GET /visits` | `status` (also `INSIDE`, `HISTORY`)`, visitorType, from, to, cursor, limit` |
| `GET /visits/:id` | – |
| `POST /visits/:id/pre-checkout` | `expectedDepartureAt`; optional `note` |
| `POST /visits/:id/cancel-pre-checkout` | – |

`visitorType`: `GUEST FAMILY FRIEND DELIVERY CAB_DRIVER SERVICE_PROVIDER MAINTENANCE OTHER`.
Approving or rejecting a walk-in and the guest photo use the existing `/visitors/*` endpoints.

```http
POST /api/v1/resident/visitors/invitations
{ "visitorName": "Anita Sharma", "mobileNumber": "+919812345678", "visitorType": "GUEST", "purpose": "Dinner",
  "expectedArrivalAt": "2026-12-07T13:30:00Z", "visitorCount": 2 }

201 { "success": true, "data": { "id": "…", "status": "ACTIVE", "visitorName": "Anita Sharma", "visitorType": "GUEST", "flat": "A-101",
  "entryPolicy": "SINGLE_ENTRY", "validFrom": "…", "expiresAt": "…", "canCancel": true,
  "qr": { "qrData": "…", "entryCode": "3F9A1-C07BE", "expiresAt": "…", "used": false } } }
```

## Guard API — `/api/v1/guard/visitors`

Every call needs a guard on a current shift. Records of another society answer as if they did not exist.

| Endpoint | Parameters |
|---|---|
| `GET /expected` | `date, page, limit` |
| `POST /qr/validate` | `qrToken` or `entryCode`; `intent` `CHECK_IN` (default) or `CHECK_OUT` |
| `GET /invitations/:id/photo` | – (only for the guard who has just scanned; otherwise 404) |
| `POST /check-in` | `invitationId, gateId`; optional `visitorCount, vehicleNumber, verificationNote` |
| `POST /manual-check-in` | `clientRequestId, flatId, name, mobileNumber, purpose, category`; optional `visitorCount, vehicleNumber, company, gateId, verificationNote` |
| `GET /inside` | `search, category, page, limit` |
| `POST /:id/pre-checkout/confirm` | – |
| `POST /:id/check-out` | optional `gateId, verificationNote` |

| Code | Status | Meaning |
|---|---|---|
| `PASS_INVALID` | 404 | Unknown code, or another society's |
| `PASS_EXPIRED` / `PASS_NOT_YET_VALID` / `PASS_REVOKED` / `PASS_ALREADY_USED` | 409 | Outside the window, cancelled, or used |
| `PASS_RESIDENT_UNAUTHORIZED` | 403 | The inviting resident has left the flat |
| `ALREADY_CHECKED_IN` / `NOT_CHECKED_IN` | 409 | The guest is (not) inside |
| `QR_VALIDATION_REQUIRED` | 409 | Scan again before checking in |
| `GATE_NOT_ASSIGNED` | 403 | Not this guard's gate |
| `DUPLICATE_ENTRY` | 409 | The walk-in already has an open entry for this flat |

```http
POST /api/v1/guard/visitors/qr/validate
{ "qrToken": "…" }

200 { "success": true, "data": { "valid": true, "action": "CHECK_IN", "invitationId": "…", "guestName": "Anita Sharma", "maskedMobile": "…5678",
  "category": "Guest", "purpose": "Dinner", "guestCount": 2, "flat": { "label": "A-101", "blockName": "Tower A" }, "invitedBy": "Asha M.",
  "society": { "id": "…", "name": "Green Valley" }, "gate": { "id": "…", "name": "Main Gate" }, "hasPhoto": false, "expiresAt": "…", "confirmBefore": "…" } }
```

The earlier `/guard/passes/*` endpoints still work for existing app builds.

## Admin API — `/api/v1/admin/visitors/report`

Needs `visitors:read` in the active society. Mobile numbers are masked.

| Endpoint | Parameters |
|---|---|
| `GET /report` | `from, to` (days in the society's time zone)`, status, category, gateId, entryType` (`INVITED`, `WALK_IN`)`, search, page, limit` |
| `GET /report/export` | the same filters; at most 5000 rows, written to the audit log |

## Notifications

Resident: invited, at the gate, entered, left, invitation cancelled, invitation about to expire, departure noted. Guard: visitor leaving soon.

## Data retention

`VISITOR_RETENTION_DAYS` (Guard API, default 0 = keep) removes personal details from old visits. Guest photos are deleted 7 days after the invitation expires.
