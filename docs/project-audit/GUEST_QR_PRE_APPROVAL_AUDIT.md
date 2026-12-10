# Guest QR pre-approval: audit and changes

MyEgate · 2026-12-10

## Summary

Guest pre-approval and QR entry were already built across the Resident App, the Resident API, the Guard API and the Guard App, and most of the flow was already covered by tests. The audit was done by reading the code and then running the tests, not by looking at screen names.

It found four gaps and one defect. All five are now fixed and covered by tests:

| ID | Type | Finding | Fixed |
|---|---|---|---|
| QR-01 | Gap (P2) | The guard could not **reject** entry. The scan result offered only "Check in" and "Cancel", and Cancel cleared the screen without recording anything or telling the household. | Yes |
| QR-02 | Gap (P2) | QR scans were **not audited**. Only a completed check-in wrote an audit entry, so refused scans (expired, cancelled, used, another society) left no trace. | Yes |
| QR-03 | Gap (P3) | The resident could share only the text entry code. To send the QR itself they had to take a screenshot. | Yes |
| QR-04 | Gap (P3) | The resident's invitation list had no **"Used"** filter, although the API supported it. | Yes |
| QR-05 | Defect (P3) | Tapping an invitation notification ("Visitor invited", "Visitor at the gate", "Invitation cancelled") did nothing in the Resident App. | Yes |

Nothing was deployed or committed, and no database data was changed. The schema is unchanged: there are no new collections and no new fields.

## Existing functionality (verified)

### Resident App and Resident API

| Requirement | Status | Where |
|---|---|---|
| Create a guest pre-approval | Built | `app/src/resident.jsx` `GuestInvitation`, `POST /resident/visitors/invitations` |
| Guest name and mobile number | Built | Name is required; mobile needs a country code (`+91…`) |
| Flat | Built | Always the resident's active membership. The request cannot choose a flat (`residentFlat()`) |
| Visit date and expected arrival | Built | Date and time pickers; optional departure. The server refuses arrivals in the past or more than 30 days ahead |
| Purpose | Built | Required for one-time invitations, optional for frequent ones |
| Unique QR | Built | `randomBytes(32)` base64url token (`newPassToken`). Only its SHA-256 is used for lookup; an AES-256-GCM copy is kept so the resident can show it again |
| QR linked to one invitation | Built | `VisitorPass.invitationId`. Re-issuing revokes earlier passes |
| No database IDs or personal data in the QR | Built | The QR holds only the random token. The entry code is the first 10 hex characters of its hash |
| Active, expired, used, cancelled lists | Built | Statuses APPROVED (later), ACTIVE, CHECKED_IN, COMPLETED, EXPIRED, CANCELLED, worked out from the stored records and the clock. The **"Used"** filter chip was added (QR-04) |
| Cancel an invitation | Built | Takes effect immediately: the passes are revoked in the same request and the next scan answers `PASS_REVOKED` |
| Share | Entry code as text; **QR picture added** (QR-03) | `ShareButton` in `app/src/visitorScreens.tsx` |
| Guest photo (optional) | Built | Up to 512 KB. The guard sees it only after a fresh scan |
| Frequent (reusable) passes | Built | `POST /visitors/invitations` with `FREQUENT`, up to 30 days and 60 uses |

### Guard App and Guard API

| Requirement | Status | Where |
|---|---|---|
| Scanner screen | Built | `guard-app/src/guard/live-scanner.tsx` (menu item "Scan QR") |
| Device camera and permission | Built | `expo-camera`. Covers denied, permanently blocked (button to open phone settings) and camera start failure |
| Flashlight | Built | Torch toggle |
| Manual fallback | Built | Typed entry code `XXXXX-XXXXX` |
| Server-side validation | Built | `POST /guard/visitors/qr/validate`. It never consumes the pass |
| Guest details after validation only | Built | Name, masked mobile, society, block and flat, inviting resident (shortened name), purpose, expected arrival and departure, validity, photo |
| Expired, cancelled, used, other society, not yet valid | Built | `PASS_EXPIRED`, `PASS_REVOKED`, `PASS_ALREADY_USED`, `PASS_INVALID`, `PASS_NOT_YET_VALID`, `PASS_RESIDENT_UNAUTHORIZED` (the resident has moved out) |
| Guard authenticated, on shift, assigned to society and gate | Built | Route access `assignment`. Society and gate come from the guard's active shift, never from the request |
| Approve entry | Built | Confirm dialog, then `POST /guard/visitors/check-in`. Only for a QR this guard validated at this gate within `QR_VALIDATION_MINUTES` |
| Reject entry | **Added** (QR-01) | `POST /guard/visitors/qr/reject` |
| Entry record | Built | `Visitor` with source `PASS`; check-in time, gate, guard, invitation and pass |
| Duplicate entry | Built | Atomic `findOneAndUpdate` on the pass use counter; the validation is used up by the confirmation; idempotent `clientRequestId` |
| Exit | Built | Scanning the same QR again offers check-out; the Inside list also offers check-out |
| Visitor history | Built | Guard: `/guard/visitors/inside` and `/guard/visitors/history`. Resident: Inside and History tabs |
| Rate limiting | Built | QR validation 30 per minute per guard; refusal 30 per minute (new); every other guard write 90 per minute and every read 300 per minute per guard |
| Notifications | Built | Resident is told: invited, at the gate (first scan), entered, left, cancelled, about to expire. **Refused** was added (QR-01) |
| Audit | Partial, then **completed** (QR-02) | Invitation, pass, cancel and check-in were already audited. Every scan is now audited, accepted or refused |
| Realtime | Built | `visitor:checked-in`, `pass:redeemed`; `pass:refused` was added |

### Society Admin Web

| Requirement | Status |
|---|---|
| Visitor report with invited and walk-in entry types, plus CSV export | Built (`/admin/visitors/report`) |
| Society switches: QR passes on or off, QR validity hours, frequent pass days, guest photo required, invitations on or off | Built (society settings) |
| A list of a society's invitations for the office | **Not built.** It was not in this brief's workflow, so it is listed under pending items |

## What was changed

### Guard API (`guard-app/backend`)

- `src/services/pass.service.ts`:
  - `validateQr` now audits every scan. An accepted scan writes `guard.pass.validated`, an exit scan writes `guard.pass.exit_scanned`, and a refused scan writes `guard.pass.scan_refused` with the refusal code and intent in `changedFields`. The token is never stored.
  - New `refuse()`. It needs this guard's fresh validation at this gate and clears that validation atomically, so approving afterwards needs a new scan. The pass is not consumed and the invitation stays open.
  - `refuse()` also audits `guard.pass.entry_refused`, notifies every resident of the flat with the reason (`VISITOR_ENTRY_REFUSED`) and publishes `pass:refused`.
- `src/controllers/visitor.controller.ts`: the `refuse` handler, rate limited to 30 per minute per guard.
- `src/validators/visitor.validators.ts`: `qrRefuseBody` with `invitationId`, `gateId` and `reason` (3–200 characters).
- `src/routes/v1.routes.ts`: `POST /visitors/qr/reject`, served at both `/api/v1/guard` and `/api/guard`.
- `src/constants/index.ts`: the `VISITOR_ENTRY_REFUSED` notification type and the `pass:refused` event, alias `visitor.pass.refused`.
- `tests/visitor-management.test.ts`: two new tests, one for refusal and one for scan auditing.
- `tests/e2e/visitor-management.spec.cjs`: two new cross-service tests (21 and 22), plus a check that a visit date more than 30 days ahead is refused.

### Guard App (`guard-app`)

- `src/guard/live-scanner.tsx`:
  - The scan result now offers **Approve entry**, **Reject entry** and **Cancel**.
  - Reject entry has quick reasons ("ID does not match", "Resident not reachable", "Guest declined") or a typed reason, then a confirmation and an "Entry refused" result screen. The Android back button steps out of the reject form.

### Resident App (`app`)

- `src/services/qrShare.ts` (new): `shareQrImage()` opens the share sheet on a phone and downloads the picture in a browser. The code was moved here from daily help so both features use the same function.
- `src/services/dailyHelp.ts`: `shareHelperQr` now calls `shareQrImage`; its behaviour is unchanged.
- `src/visitorScreens.tsx`: a **Share QR Code** button (as a picture), with Share Entry Code kept, and a **Used** filter on the Upcoming tab.
- `src/notificationScreen.tsx`: invitation notifications open the invitation.

### Resident API (`backend`)

No changes were needed.

## Database changes

None. No new collections, fields, indexes or migrations. The new audit entries go to the existing `auditlogs` collection, and refusal notifications go to the existing `notifications` collection.

## Security review of the flow

| Requirement | Result |
|---|---|
| Cryptographically secure, unpredictable tokens | 256-bit `randomBytes` |
| Hashes stored for lookup | SHA-256 digest. The encrypted copy exists only so the resident can show the QR again |
| No reuse after check-in | Single entry by default. Frequent passes need an explicit `maxUses` |
| Concurrent duplicate scans | Atomic conditional increment; tested with 4 parallel check-ins (1 admitted) |
| Society and gate checked on every endpoint | `assignment` access on every guard route; the society is always taken from the shift |
| IDs sent by the app are not trusted | `gateId` must equal the shift's gate. `invitationId` is looked up inside the guard's society and must have this guard's fresh validation |
| Rate limiting | Validation and refusal: 30 per minute per guard. Other guard writes: 90 per minute; reads (including the photo): 300 per minute |
| Minimal personal data | The guard sees a masked mobile number and a shortened resident name. The QR contains no personal data |
| Scan logging | Every scan, accepted or refused, is now audited (QR-02) |
| Immediate cancellation | Tested: a QR cancelled after validation is refused at both validate and confirm |

## Pending items

| Item | Why it's pending |
|---|---|
| Phone run of camera scanning, flashlight and share sheet | Needs real devices. The code paths are type-checked and linted, and the server side is tested (QA-01 in the main audit) |
| Office list of invitations in the Admin Web | Not in this brief's workflow; it would be a new admin page |
| `backend/src/visitors/invitations.ts` still has the older `/visitors/pass/verify` and `/visitors/pass/redeem` guard routes | Kept for compatibility with older app builds. The Guard App uses the Guard API |
| A refusal reason is kept in the notification only | The audit log stores identifiers, never free text (by design). Storing reasons would need a new field |
