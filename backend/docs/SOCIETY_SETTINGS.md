# Society Settings

Settings of one society, managed only by its Society Admins in Admin Web and the Resident App. Status: complete, tested 2026-12-07.

## Where it is

| Part | Place |
| --- | --- |
| Field list, validation, rules, service | `backend/src/society-settings/` |
| Resident API | `backend/src/society-settings/routes.ts` |
| Admin API | `web/backend/src/society-settings-admin.ts` |
| Guard API rules | `guard-app/backend/src/services/society-rules.ts` |
| Admin Web page, `/admin/society-settings` | `web/src/society-settings/` |
| Resident App, Profile > Society Settings | `app/src/settingsScreens.tsx`, `app/src/app/resident/settings/` |

`config.ts` lists every field. Validation, stored schema and both forms come from that list, so a new field is added in one place. It must still be enforced by the module it concerns.

## Categories

| Category | Path | Settings |
| --- | --- | --- |
| General | `general` | Name, registration number, logo link, description, address, contacts |
| Maintenance | `maintenance` | Billing on/off, frequency, amount, start date, due days, late fee, grace days, payment instructions |
| Visitors | `visitors` | Invitations, guest limit, guest photo, walk-in approval and mobile number, check-out notice, QR passes and validity, entry/exit notifications |
| Vehicles | `vehicles` | Registration, approval, limits per flat, number plate check, guard override |
| Parking | `parking` | Module, slot allocation, parking areas, visitor parking |
| Amenities | `amenities` | Booking, approval, advance limit, bookings per flat, cancellation notice |
| Events | `events` | Events, RSVP, attendees per flat, guests, tokens, cancellation deadline, notifications |
| Notifications | `notifications` | Push, and one switch per kind of notification |
| Notice board | `notice-board` | Module, publishing roles, default expiry, notifications |
| Security & access | `security` | Approved committee roles, join requests, guard attendance, history shown, admin notifications |

Defaults equal the behaviour before this module. Rules apply to new records; existing invoices, bookings, invitations and RSVPs keep theirs. QR settings can shorten a pass, never lengthen it.

## Database

- `SocietySettings` (one document per society): new sub-documents `general`, `visitors`, `vehicles`, `parking`, `amenities`, `events`, `notifications`, `noticeBoard`, `security`; `guardAttendanceRequired`, `createdBy`, `updatedBy`. Older switches stay where the other APIs read them.
- General values stay in `Society`, maintenance values in `MaintenanceSetting`, vehicle policy in `VehiclePolicy`, so there is one copy of each.
- New collection `societysettingchanges`: `societyId`, `category`, `updatedBy`, `source`, `changes[{ field, from, to }]`, `createdAt`. Indexes: `societyId + createdAt`, `societyId + category + createdAt`.
- Amenity bookings keep `cancelHours` and events keep `rsvpCancelHours` as they were when created.
- No migration is needed: missing values read as defaults.

## API

The base is `/api/v1/society/settings` (Resident API, Bearer token) and `/api/v1/admin/society-settings` (Admin API, portal session). The society always comes from the session. No endpoint reads a `societyId`.

| Method | Path | Parameters | Answer |
| --- | --- | --- | --- |
| GET | base | none | `society`, `currency`, `categories[]` with `fields`, `values`, `revision` |
| GET | base`/history` | query: `page`, `limit`, `category` | `items[]`, `pagination` |
| PUT | base`/{path}` | body: `{ revision, values }` | the saved category |

`values` holds every field of the category; unknown keys are refused. `revision` is the one last read.

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A value or key is not allowed; `details` names it |
| 401 | `UNAUTHORIZED` | No valid session |
| 403 | `SOCIETY_ADMIN_REQUIRED` | Not a Society Admin of the active society |
| 409 | `SETTINGS_CHANGED` | Someone saved since the form was read |
| 409 | `PLATFORM_FEATURE_DISABLED` | MyEgate switched that module off |
| 409 | `SELECT_MEMBERSHIP`, `SOCIETY_SELECTION_REQUIRED` | No active society is selected |

## Permissions

| Role | See menu | View | Change | History |
| --- | --- | --- | --- | --- |
| Society Admin, own active society | Yes | Yes | Yes | Yes |
| Society Admin, any other society | No | 403 or own society only | 403 or own society only | No |
| Secretary, Treasurer, Committee Member, Society Manager | No | 403 | 403 | 403 |
| Resident, Guard, platform administrator | No | 403 | 403 | 403 |
| Not signed in | No | 401 | 401 | 401 |

## Isolation tests

In `backend/tests/society-settings.spec.cjs` (Resident API) and `web/backend/tests/society-settings.spec.cjs` (Admin API).

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Admin A updates society A | Pass |
| 2 | Admin A cannot read society B | Pass |
| 3 | Admin A cannot update B by changing `societyId` | Pass |
| 4-8 | Secretary, Treasurer, Committee Member, Resident, Guard denied | Pass |
| 9 | Unauthenticated request rejected | Pass |
| 10 | Switching society loads the right settings | Pass |
| 11 | Switching never shows the previous society's settings | Pass |
| 12 | 401 and 403 are used properly | Pass |

## Test results, 2026-12-07

| Suite | Passed |
| --- | --- |
| Resident API Jest | 54 of 54 |
| Resident API specs, 16 for settings | 147 of 147 |
| Admin API specs, 6 for settings | 97 of 98 |
| Admin API Jest | 77 of 81 |
| Guard API end to end | 23 of 23 |
| Admin Web unit tests, 4 for settings | 38 of 38 |
| Browser checks: Admin Web 15, Resident App 9 | 24 of 24 |

The Admin API failures are not caused by the settings code:

- Four tests (three Jest, one spec) concern developer login and the database plan, whose fixtures use a remote database address where the code requires a local one.
- One Jest test compares the Admin Postman collection with the API. The collection already lacked 47 operations; this module adds 12.

The browser checks ran the Resident App as a web build. It has not been run on a phone.

## Screenshots

In `backend/docs/society-settings/`; files start with `web-` or `app-`.

## Pending

- Logo upload: the logo is an https link for now.
- Session policy per society: sessions are managed by the platform.
- Guest photo at the gate for walk-ins: the Guard App has no camera upload. The photo is required on invitations instead.
- Turning visitor parking off blocks new visitor slots only.
- Push switches affect Guard API pushes, the only ones sent today.
- Two saves in the same instant can both pass the revision check; the later one wins. Both are in the history.
- Admin Postman collection: bring up to date.
