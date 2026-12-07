# Notice board, family members, vehicles and parking

Society, block and flat always come from the signed-in session, never from the request. Answers use the usual envelope
(`{ success, data }` or `{ success: false, message, error: { code } }`).

**All three services must use the same database.** With separate databases a vehicle registered in the Resident App never reaches the administrator or the gate.

## Who may do what

| Task | Allowed |
|---|---|
| Read notices, vehicles, family, history | every approved resident of the flat |
| Change vehicles | any owner, or the primary member, with `vehicles:manage` |
| Change family members | the primary member, with `family:manage` |
| Manage notices | `notices:create`, `notices:update`, `notices:publish`, `notices:archive`, each on its own. Committee members have none by default; a Society Admin can give them to a custom role such as Secretary |
| View vehicles and parking | `parking:read` |
| Approve, reject, block vehicles | `parking:approve` |
| Slots, tags, violations, EV stations, rules | `parking:manage` |
| Gate operations | a guard on a current shift, in that shift's society and gate |
| Search every society's vehicles | Super Admin; each lookup is audited |

Primary member: the flat's earliest-approved owner, otherwise its earliest-approved tenant.

## Vehicle states

`PENDING → APPROVED | REJECTED`, `any → BLOCKED → previous`, and the resident can switch a vehicle off (`INACTIVE`) and on.
Changing the number or type asks for approval again. A rejected vehicle is resubmitted by editing it. Removing is a soft delete that frees the slot and tags.
Vehicles registered before this feature have no approval status and count as approved.

## Resident API — `/api/v1/resident`

| Endpoint | Parameters |
|---|---|
| `GET /notices` | `page, limit, category, priority` (`NORMAL`, `IMPORTANT`, `URGENT`)`, unread` (`true`, `false`)`, search` |
| `GET /notices/:id`, `POST /notices/:id/read` | – |
| `GET /notices/:id/attachments/:attachmentId` | answers the file itself |
| `GET /family-members`, `GET /family-members/permissions` | – |
| `POST /family-members`, `PATCH /family-members/:id` | `fullName*, relationship*, mobileNumber, email, dateOfBirth, gender, isEmergencyContact` |
| `GET, DELETE /family-members/:id` | – |
| `POST, GET /family-members/:id/photo` | raw JPEG, PNG or WebP up to 512 KB |
| `GET /vehicles` | `status` |
| `POST /vehicles`, `PATCH /vehicles/:id` | `vehicleType*, registrationNumber*, isElectric, brand, model, colour, ownershipType, familyMemberId, parkingPreference, notes` |
| `GET, DELETE /vehicles/:id`, `POST /vehicles/:id/activate`, `/deactivate` | – |
| `POST, GET /vehicles/:id/photo` | raw image |
| `GET /vehicles/search` | `number` (whole number; answers the flat only) |
| `GET /vehicles/history` | `page, limit, from, to, vehicleId` |
| `GET /vehicles/:id/tags`, `POST /vehicles/:id/qr`, `POST /vehicle-tags/:id/lost` | – |
| `GET /parking-violations/flats` | `q*` ("101", "A-101", "Tower A 101"), `limit`; flats of the active society with owner and tenant names |
| `GET, POST /parking-violations` | `vehicleNumber, reportedFlatId, location*, description*` |
| `POST, GET /parking-violations/:id/photo` | raw image |
| `GET /ev/stations` | `from*, to*` |
| `GET, POST /ev/bookings` | `stationId*, vehicleId*, startsAt*, endsAt*` (whole half hours, at most 6 hours) |
| `POST /ev/bookings/:id/cancel`, `/start`, `/stop` | – |

`GET /resident/notices?unread=true`:

```json
{ "success": true, "data": {
  "items": [{ "id": "…", "title": "Water supply off on Sunday", "description": "Tank cleaning from 10 AM to 2 PM.", "category": "Water / Electricity",
    "priority": "IMPORTANT", "isPinned": true, "publishAt": "2026-12-07T10:44:00.000Z", "expiryAt": null,
    "attachments": [{ "id": "…", "name": "plan.pdf", "mime": "application/pdf", "bytes": 48211 }], "read": false }],
  "unreadCount": 1, "pagination": { "page": 1, "limit": 20, "total": 1, "hasMore": false } } }
```

`POST /resident/vehicles` with `{ "vehicleType": "FOUR_WHEELER", "registrationNumber": "gj 05 cd 4321", "brand": "Tata" }`:

```json
{ "success": true, "data": { "id": "…", "registrationNumber": "GJ05CD4321", "vehicleType": "FOUR_WHEELER", "isElectric": false, "brand": "Tata", "flat": "A-101",
  "status": "ACTIVE", "approvalStatus": "PENDING", "displayStatus": "PENDING", "decisionReason": null, "hasPhoto": false, "parkingSlot": null, "createdAt": "…" } }
```

`POST /resident/family-members` with `{ "fullName": "Nisha Mehta", "relationship": "SPOUSE", "mobileNumber": "9812399999" }`:

```json
{ "success": true, "data": { "id": "…", "fullName": "Nisha Mehta", "relationship": "SPOUSE", "mobileNumber": "+919812399999", "email": null, "dateOfBirth": null,
  "gender": null, "isEmergencyContact": false, "hasPhoto": false, "status": "ACTIVE", "createdAt": "…" } }
```

Errors worth handling: `409 SELECT_MEMBERSHIP`, `403 MEMBERSHIP_REQUIRED`, `403 PRIMARY_MEMBER_REQUIRED`, `403 MODULE_DISABLED`, `403 EV_CHARGING_DISABLED`, `400 INVALID_REGISTRATION`.

## Admin API — `/api/v1/admin`

| Endpoint | Parameters |
|---|---|
| `GET, POST /notices` | list: `page, limit, status, category, priority, search`; create: `title*, description*, category*, priority, targetAudience, targetBlockIds, publishAt, expiryAt, isPinned, status` |
| `GET, PATCH /notices/:id` | any of the create fields except `status` |
| `POST /notices/:id/publish` | `publishAt` to schedule |
| `POST /notices/:id/unpublish`, `/archive`, `GET /notices/:id/read-stats` | – |
| `POST /notices/:id/attachments` | `name, content` (base64, 2 MB, 5 files; PDF, JPEG, PNG, WebP by content) |
| `GET, DELETE /notices/:id/attachments/:recordId` | – |
| `GET /vehicles` | `approvalStatus, status, vehicleType, parking (ASSIGNED, UNASSIGNED), location, search (number, flat or owner), page, limit` |
| `GET /vehicles/:id`, `GET /vehicles/:id/photo` | – |
| `POST /vehicles/:id/approve`, `/unblock` | – |
| `POST /vehicles/:id/reject`, `/block` | `reason*` |
| `POST /vehicles/:id/tags`, `PATCH /vehicle-tags/:id` | `type` (`QR`, `RFID`)`, code`; `status` |
| `GET, POST /parking/slots`, `PATCH /parking/slots/:id` | `name*, location, visitor, blockId, flatId, category, capacity, evCompatible, remarks, status` |
| `POST /parking/slots/:id/assign`, `/release` | `vehicleId, remarks`; `vehicleId, reason` |
| `GET /parking/report`, `GET, PATCH /parking/policy`, `GET /parking/assignees` | – |
| `GET, POST /parking/violations`, `POST /parking/violations/:id/assign`, `/resolve`, `/reject` | `assigneeId`; `resolution` |
| `GET, POST /parking/ev/stations`, `PATCH …/:id`, `GET /parking/ev/bookings`, `POST …/:id/usage`, `GET /parking/ev/report` | – |
| `GET /api/v1/super-admin/vehicles` | `search*` (3 characters or more)`, page, limit` |

## Guard API — `/api/v1/guard`

| Endpoint | Parameters |
|---|---|
| `GET /vehicles/search` | `q` (part of a number) |
| `POST /vehicles/verify-tag` | `code` from a QR or RFID reader; answers the live status, never records an entry |
| `POST /vehicles/entry` | `clientRequestId*, vehicleNumber*, vehicleType*, visitorId, driverName, tagCode, overrideReason` |
| `POST /vehicles/exit` | `vehicleVisitId` or `vehicleNumber` |
| `GET /vehicles/inside`, `GET /vehicles/history` | `kind` (`RESIDENT`, `VISITOR`)`, search, from, to, page, limit` |
| `POST /vehicles/violations` | `clientRequestId*, location*, description*, vehicleNumber, uploadId` |

Errors: `VEHICLE_BLOCKED`, `VEHICLE_NOT_APPROVED`, `VEHICLE_NOT_AUTHORIZED`, `VEHICLE_ALREADY_INSIDE`, `TAG_NOT_VALID`, `OVERRIDE_NOT_ALLOWED`, `GUARD_SHIFT_REQUIRED`.
Photo evidence needs `STORAGE_PROVIDER` (`local` in development, `s3` in production); reports work without it.

## Collections

Extended: `notices`, `noticereads`, `vehicles`, `parkingslots`, `vehiclevisits`. New: `noticeattachments`, `flatfamilymembers`, `residentmedia` (photos),
`vehicleparkingassignments`, `vehicletags`, `vehiclepolicies`, `parkingviolations`, `evstations`, `evbookings`.

Unique indexes prevent two active vehicles with one number in a society (`vehicle_active_registration`), two vehicles in one parking space, two active tags of a type on a vehicle, and overlapping charger bookings. Starting an API only adds indexes.

## Notifications

Resident: notice published; vehicle approved, rejected, blocked; slot assigned or released; vehicle entered or left; tag changed; parking complaint.
Administrators: vehicle waiting, blocked vehicle at the gate, override, violation, tag lost.
A scheduled notice appears at its time, but sends no notification then because there is no scheduler.

## Hardware

QR needs only a phone camera. An RFID reader that types like a keyboard works in the Guard App's tag field. Automatic RFID gates, boom barriers, number-plate cameras
and chargers need their own integration; `setChargerAdapter` in `src/vehicles/ev.ts` is the place for chargers.
