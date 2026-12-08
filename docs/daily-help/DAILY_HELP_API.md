# Daily Help: API

Sample values are fictional. Every call needs a bearer access token of the matching app. The society, flat, gate and guard
come from the session; they are never accepted from the client as proof of access.

Success: `{"success":true,"message":"…","data":{…},"meta":{}}`. Failure: `{"success":false,"message":"…","error":{"code":"…","details":[]},"requestId":"…"}`.

## Resident API: `/api/v1/resident/daily-help` (port 5000)

"Manager" is an owner or the flat's primary member with `daily-help:manage`. "Any" is any approved resident of the active flat.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/?status=` | Any | List, counts and `canManage` |
| POST | `/` | Manager | Register; 201, status PENDING |
| GET | `/:id` | Any | One helper. Contact and identity details for managers only |
| PATCH | `/:id` | Manager | Edit |
| PATCH | `/:id/deactivate`, `/:id/reactivate` | Manager | Switch off or on; body `{}` |
| POST | `/:id/suspension-request` | Manager | `{"reason":"…"}`, once per 24 hours |
| GET | `/:id/attendance?from&to&page&limit` | Any | Visits and daily totals; current month by default, at most one year |
| POST | `/:id/photo` | Manager | Raw JPEG, PNG or WebP body, up to 512 KB |
| GET | `/:id/photo` | Any | The image |
| GET, POST, DELETE | `/:id/qr` | Manager | Show, create or replace (30 days), revoke |

Register:

```json
{ "fullName": "Mina Helper", "mobileNumber": "9833300099", "helperType": "COOK", "address": "12 Example Road",
  "identityType": "PAN", "identityNumber": "ABCDE1234F", "emergencyContact": { "name": "Ravi", "mobileNumber": "9833300098" },
  "workingDays": ["MON", "WED"], "preferredArrivalTime": "07:30", "preferredDepartureTime": "09:30" }
```

Only `fullName`, `mobileNumber` and `helperType` are required.

- `helperType`: HOUSE_MAID, COOK, DRIVER, CLEANER, BABYSITTER, LAUNDRY, GARDENER, CARETAKER, OTHER (which needs `otherWorkType`)
- `identityType`: AADHAAR, PAN, VOTER_ID, DRIVING_LICENCE, PASSPORT, OTHER

Helper in `data`:

```json
{ "id": "665f00000000000000000001", "fullName": "Mina Helper", "helperType": "COOK", "category": "Cook", "otherWorkType": null,
  "mobileNumber": "+919833300099", "maskedMobile": "+91******0099", "flat": "A-101", "flatId": "665f00000000000000000002",
  "status": "PENDING", "approvalStatus": "PENDING", "isActive": true, "verificationStatus": "UNVERIFIED", "rejectionReason": null,
  "hasPhoto": false, "editable": true, "address": "12 Example Road", "identityType": "PAN", "identityLast4": "234F",
  "emergencyContact": { "name": "Ravi", "mobileNumber": "+919833300098" }, "workingDays": ["MON", "WED"],
  "preferredArrivalTime": "07:30", "preferredDepartureTime": "09:30", "inside": false, "lastEntryAt": null, "lastExitAt": null,
  "suspensionRequestedAt": null, "approvedAt": null, "createdAt": "2026-12-08T05:00:00.000Z" }
```

- List `data`: `{ "items": [helper], "summary": { "total", "approved", "pending", "inactive" }, "canManage" }`. Items hold the masked mobile only.
- Attendance `data`: `{ "from", "to", "items": [visit], "days": [{ "date", "visits", "minutes" }], "summary": { "visits", "daysPresent", "totalMinutes" }, "pagination" }`
- Visit: `{ "id", "inAt", "outAt", "durationMinutes", "status": "INSIDE|COMPLETED", "entryGate", "exitGate", "entryMethod": "QR|MANUAL", "exitMethod" }`
- QR `data`: `{ "token": "MEH1.…", "expiresAt": "…" }`, both null when there is no valid code.

Error codes: DAILY_HELP_DUPLICATE, DAILY_HELP_CHANGED, DAILY_HELP_SUSPENDED, DAILY_HELP_REJECTED, DAILY_HELP_NOT_APPROVED,
ALREADY_REQUESTED, INVALID_IDENTITY, IDENTITY_TYPE_REQUIRED, IDENTITY_NUMBER_REQUIRED, OTHER_WORK_REQUIRED,
PRIMARY_MEMBER_REQUIRED, MODULE_DISABLED, INVALID_DATE_RANGE. A helper of another flat or society is 404.

## Guard API: `/api/v1/guard/daily-help` (port 5002)

Also served under `/api/guard/daily-help`. Needs a guard on a current shift and the `dailyHelp` module. The older `/staff` routes still work.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/`, `/search?q=`, `/inside`, `/attendance?date=` | Lists; search is by name or at least 4 digits of the mobile number |
| GET | `/:id`, `/:id/photo` | Details; photo as `{ "photo": "data:image/…" }` |
| POST | `/scan` | `{"token":"MEH1.…"}`: identifies the helper, records no entry |
| POST | `/:id/check-in` (201), `/:id/check-out` (200) | `{"clientRequestId":"<uuid>","qrToken":"MEH1.…"}`, both optional |

Check-out `data`:

```json
{ "attendanceId": "665f00000000000000000003", "staffId": "665f00000000000000000001", "name": "Mina Helper",
  "inAt": "2026-12-08T02:00:00.000Z", "outAt": "2026-12-08T04:05:00.000Z", "durationMinutes": 125 }
```

Check-in returns the same without a duration. Repeating a request with the same `clientRequestId` returns the first result.

Error codes: 403 STAFF_NOT_APPROVED, STAFF_REJECTED, STAFF_SUSPENDED, STAFF_INACTIVE, STAFF_NO_ASSIGNED_FLAT, STAFF_QR_INVALID,
STAFF_QR_EXPIRED; 409 STAFF_ALREADY_INSIDE, STAFF_NOT_INSIDE.

## Admin API: `/api/v1/admin/daily-help` (port 5001)

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/?page&limit&search&helperType&approvalStatus&active&blockId&flatId&from&to` | dailyHelp:read |
| GET | `/:id`, `/:id/attendance`, `/:id/photo` | dailyHelp:read |
| GET | `/reports?from&to&helperId&helperType&blockId&flatId&inside&search&page&limit` | dailyHelp:read |
| GET | `/reports/export` (same filters, up to 5000 rows, audited) | dailyHelp:read |
| PATCH | `/:id/approve` `{"identityVerified":true}` (optional) | dailyHelp:approve |
| PATCH | `/:id/reject` `{"reason":"…"}` | dailyHelp:approve |
| PATCH | `/:id/suspend` `{"reason":"…"}` | dailyHelp:manage |
| PATCH | `/:id/reactivate` `{}` | dailyHelp:manage |

- List `data`: `items`, `pagination`, `summary: { total, pending, approved, rejected, suspended, todayEntries, inside }`
- Detail adds `resident`, `history`, `otherFlats`, `suspendedElsewhere`, `suspensionRequest`.
- Report `data`: `from`, `to`, `items`, `days: [{ date, visits, helpers, minutes }]`, `summary: { entries, helpers, inside, totalMinutes }`, `pagination`; today by default.

Error codes: 409 INVALID_STATUS (already decided), 409 DAILY_HELP_PERSON_SUSPENDED (suspended at another flat).

## Notifications

In-app type `DAILY_HELP_` plus: REQUESTED and SUSPENSION_REQUESTED (to the Society Admin); APPROVED, REJECTED, SUSPENDED,
REACTIVATED, ENTRY and EXIT (to the flat). `resourceType` is `DailyHelp`.

## Code

`backend/src/daily-help/`, `guard-app/backend/src/services/staff.service.ts`, `web/backend/src/daily-help-admin.ts`.
The Resident and Admin Postman collections include these routes. `guard-app/backend/docs/GUARD_API_LIST.md` does not yet list the two new Guard routes.
