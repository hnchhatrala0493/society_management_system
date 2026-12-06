# New Resident Onboarding & Society Approval

A new resident verifies their mobile number in the Resident App, finds their society by location, and picks a block and flat. They send a request, and the society office approves it, rejects it with a reason, or asks for more information. After approval the resident completes their profile and reaches the dashboard.

Selecting a flat grants nothing. Resident-only APIs read only `APPROVED` memberships, and the office confirms whether the resident is an owner or a tenant.

## Flow

| Step | Resident App screen | API |
|---|---|---|
| 1 | `/register`: mobile + OTP | `POST /api/v1/auth/otp/send`, `POST /api/v1/auth/otp/verify` (existing). A new verified number becomes an account with no roles and no society access. |
| 2 | `/join-society`: Location | `GET /resident-onboarding/countries`, `/states?countryId=IN`, `/cities?stateId=IN:gujarat` |
| 3 | `/join-society`: Society | `GET /resident-onboarding/societies?cityId=IN:gujarat:ahmedabad&search=` |
| 4 | `/join-society`: Block | `GET /onboarding/societies/:id/blocks` (existing) |
| 5 | `/join-society`: Flat | `GET /onboarding/blocks/:id/flats` (existing) |
| 6 | `/join-society`: Review | `POST /resident-onboarding/requests` |
| — | `/join-status` | `GET /resident-onboarding/profile-completion`, `POST /resident-onboarding/requests/:id/provide-information`, `POST /resident-onboarding/requests/:id/cancel` |
| — | `/complete-profile` | `POST /resident-onboarding/complete-profile`, then `/setup-credentials` if no password is set |
| — | Admin Web → Residents → Resident Requests | `GET/POST /api/v1/admin/resident-onboarding/requests...` (Admin Web API) |

`/connect-society` routes a signed-in resident without a usable membership:

| `onboardingStatus` | Destination |
|---|---|
| `NOT_STARTED` | `/join-society` |
| `PENDING`, `NEEDS_INFORMATION` or `REJECTED` | `/join-status` |
| `APPROVED` | `/complete-profile` |
| `COMPLETED` | `/home` |

The draft in `/join-society` is kept in AsyncStorage, so it survives an app restart. It holds only ids and display names.

## Resident API (`/api/v1`, bearer token, tag *Resident Onboarding*)

| Method | Path | Notes |
|---|---|---|
| GET | `/resident-onboarding/countries` | Countries with societies that accept registration. Each item is `{ id, name, societyCount }`. |
| GET | `/resident-onboarding/states?countryId=IN` | State ids look like `IN:gujarat`. |
| GET | `/resident-onboarding/cities?stateId=IN:gujarat` | City ids look like `IN:gujarat:ahmedabad`. |
| GET | `/resident-onboarding/societies?cityId=…[&countryId&stateId&search]` | Returns public fields only, plus `notListedMessage`. Returns `400 LOCATION_MISMATCH` when the ids disagree. |
| POST | `/resident-onboarding/requests` | Body: `{ societyId, blockId, flatId, residentType: OWNER\|TENANT }`, returns 201. |
| GET | `/resident-onboarding/my-request` | Returns `{ request }`: the open request, else the latest one, else `null`. |
| GET | `/resident-onboarding/requests/:idOrReference` | Own requests only; anyone else's answers 404. |
| POST | `/resident-onboarding/requests/:id/provide-information` | Body: `{ response }`. Moves `NEEDS_INFORMATION` to `PENDING`. |
| POST | `/resident-onboarding/requests/:id/cancel` | Body: `{ reason? }`. Allowed while `PENDING` or `NEEDS_INFORMATION`. |
| GET | `/resident-onboarding/profile-completion` | Returns `onboardingStatus`, `request`, `missingFields`, `values`, `verified` and `passwordConfigured`. |
| POST | `/resident-onboarding/complete-profile` | Body: `{ fullName, email? }`. |

When a request is submitted, the server checks that the society is listed (active and accepting registration) and that the block and flat belong to it. It returns:

| Code | Status | Condition |
|---|---|---|
| `BLOCK_NOT_FOUND` | 404 | The block is not in this society. |
| `FLAT_NOT_FOUND` | 404 | The flat is not in this block. |
| `ALREADY_MEMBER` | 409 | The resident is already a member. |
| `REQUEST_ALREADY_OPEN` | 409 | The resident has another open request (one at a time). |

Sample response for `POST /resident-onboarding/requests`:

```json
{ "success": true, "message": "Registration request submitted", "data": {
  "id": "6b15…", "reference": "MEG-7KQ4-X2PD", "status": "PENDING",
  "statusMessage": "Your request is with your society office for review.", "residentType": "OWNER", "verifiedMobile": "+9198XXXXXXXX",
  "society": { "id": "…", "name": "Palm Residency", "city": "Ahmedabad", "state": "Gujarat", "country": "India" },
  "block": { "id": "…", "name": "A Wing", "code": "A" }, "flat": { "id": "…", "number": "201", "formattedNumber": "A-201" },
  "submittedAt": "2026-12-06T13:46:00.000Z", "reviewedAt": null, "decisionReason": null,
  "requestedInformation": null, "informationResponse": null,
  "history": [{ "status": "PENDING", "at": "2026-12-06T13:46:00.000Z", "note": null }] } }
```

## Admin Web API (`/api/v1`, portal session, tag *admin*)

The society always comes from the administrator's active society. Ids from another society answer 404.

| Method | Path | Permission |
|---|---|---|
| GET | `/admin/resident-onboarding/requests?status=OPEN\|PENDING\|NEEDS_INFORMATION\|APPROVED\|REJECTED\|CANCELLED\|ALL&q=&page=&limit=` | `residents:read` |
| GET | `/admin/resident-onboarding/requests/:id` | `residents:read` |
| POST | `/admin/resident-onboarding/requests/:id/approve` | Society Admin with `residents:approve` |
| POST | `/admin/resident-onboarding/requests/:id/reject` | Society Admin with `residents:reject` |
| POST | `/admin/resident-onboarding/requests/:id/request-information` | Society Admin with `residents:approve` |

Request bodies:
- **approve:** `{ residentType: OWNER|TENANT, note?, confirmAdditionalOwner? }`
- **reject:** `{ reason }` (required, at most 500 characters)
- **request-information:** `{ message }` (at most 1000 characters)

`OPEN` (the default) lists pending and needs-information requests, oldest first. Search with `q` matches:
- name
- mobile digits (phone-like input only)
- flat number, e.g. `A-102`
- request reference

The detail response adds the applicant's verification state, the flat's occupancy (approved owners and tenants, other waiting requests), the information exchange, and the history with actor names. Each history entry is marked as from the resident or the society office.

Approve, reject and request-information follow these rules:
- **Fresh validation:** the flat must still be an active flat of an active block of this society, or the call returns `409 FLAT_INACTIVE`.
- **Owner confirmation:** the office must choose `OWNER` or `TENANT`. A second owner for a flat needs `confirmAdditionalOwner: true`, or the call returns `409 FLAT_HAS_OWNER`. The type the resident asked for is kept in `requestedResidentType`.
- **Idempotent:** repeating the decision already taken returns 200 with `alreadyDecided: true`. A conflicting decision returns `409 INVALID_STATUS`. A concurrent change returns `409 REQUEST_CHANGED`.
- **Atomic:** the status change, the resident's notification (`MEMBERSHIP_APPROVED`, `MEMBERSHIP_REJECTED` or `RESIDENT_INFORMATION_REQUESTED`) and the audit entry commit in one transaction when MongoDB supports transactions. Transactions need a replica set; Atlas is one.
- **No self-review:** an administrator cannot review their own request (`403 SELF_REVIEW`).
- **Audit actions:** `resident.onboarding_approved`, `resident.onboarding_rejected` and `resident.onboarding_information_requested`.

The decision logic lives in `backend/src/resident-onboarding/review.ts` and is shared with the Admin Web API in `web/backend/src/resident-onboarding-admin.ts`.

## Data model (additive only)

`SocietyMembership` is the request; there is no new collection. All new fields are optional, and memberships from other flows never carry them.

- `status` gains `NEEDS_INFORMATION`. `openRequestStatuses` is `PENDING` plus `NEEDS_INFORMATION`.
- `source` (`SELF_ONBOARDING`) and `requestReference` (unique when present).
- `onboardingOpenKey` (`select: false`; a unique partial index allows one open request per user).
- `requestedResidentType`
- `requestedInformation` and `informationRequestedAt`
- `informationResponse` and `informationProvidedAt`
- `reviewedBy` and `reviewedAt`
- `onboardingCompletedAt`
- New indexes: `{ societyId, status, requestedAt }` and `{ flatId, status }`.

Migration: none needed. Mongoose builds the new indexes at startup (`autoIndex`), or run `createIndexes` during deployment. Existing documents are unaffected.

The Guard API mirrors `SocietyMembership` read-only with the older status list. It filters on `APPROVED`, so `NEEDS_INFORMATION` rows are simply not residents there.

## Reused, new and unchanged APIs

- **Reused unchanged:** `/auth/otp/send|verify|resend`, `/onboarding/societies/:id/blocks`, `/onboarding/blocks/:id/flats`, `/resident/auth/*`, `/dashboard/resident`.
- **Unchanged and still working:** `/residents/join-request`, `/residents/join-requests/me`, `/residents/join-requests/:id/cancel|approve|reject`, `PATCH /admin/residents/:id/approval` and `GET /admin/dashboard/pending-approvals`. Regression tests cover these.
- **New:** the `/resident-onboarding/*` routes and `/admin/resident-onboarding/*` routes listed above.
- **Admin Web UI:** the Residents page now shows *Resident Requests* (filters, search, review drawer). It replaces the old *Pending Resident Approvals* panel, which approved without confirming owner or tenant. The overview dashboard widget is unchanged.
- **Resident App routing:** `COMPLETE_PROFILE`, `PENDING_APPROVAL` and `SELECT_SOCIETY` now go to `/connect-society`, which routes as above. Previously `COMPLETE_PROFILE` went straight to `/profile`. The login screen gains a *Register* link.

## Security notes

- OTPs and tokens are never logged. Only HMAC digests of OTPs are stored.
- All request text is length-limited and rejects control characters and angle brackets.
- Search input is regex-escaped.
- Society listing exposes public fields only. Flat lists show no occupancy.
- Per-account write budgets are enforced, and society search is limited to 60 per minute per account.

## Tests

| Command | Expected |
|---|---|
| `backend`: `npm test` with `TEST_MONGODB_URI` (replica set) and `TEST_REDIS_URL` | Jest 54/54 and specs 52/52, including `tests/resident-onboarding.spec.cjs` (10) |
| `web/backend`: `node --test tests/resident-onboarding-admin.spec.cjs` | 6/6 |
| `guard-app/backend`: `npm run test:e2e` | 4/4 |
