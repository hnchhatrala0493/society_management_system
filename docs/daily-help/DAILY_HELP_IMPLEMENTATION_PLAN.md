# Daily Help: implementation plan

Written before any code was changed, from an inspection of the repository.

## 1. What exists today

| Part | State found |
| --- | --- |
| Guard API | `GET/POST /guard/daily-help/...` and `/guard/staff/...` list, search by name, check in, check out. Collections `domesticstaff` and `staffattendances`. |
| Guard app | A "Domestic staff" screen (`LiveStaff`) using those endpoints. |
| Resident app | Home tile "Daily Help" leading to a placeholder. No API. |
| Admin web / API | Nothing, apart from the `moduleConfig.dailyHelp` and `dailyHelpEnabled` switches. |
| Registration | **Nothing creates a helper** except the seed scripts, and there is no approval. |

So the gate half exists and the registration, approval and reporting halves are missing. We extend the two existing
collections; no new collection is created for helpers or attendance.

## 2. API ownership

| API | Owns | Code |
| --- | --- | --- |
| Resident API (`backend`) | Registration, editing, switching on/off, QR, the flat's history | `backend/src/daily-help` |
| Admin API (`web/backend`) | Approve, reject, suspend, reactivate, reports | `web/backend/src/daily-help-admin.ts`, logic shared from `backend/src/daily-help` |
| Guard API (`guard-app/backend`) | Search, QR verification, check-in, check-out. The **only** writer of attendance | `services/staff.service.ts` |

## 3. Data relationships

```
Society 1──* DomesticStaff *──1 Flat         one registration per flat and helper
DomesticStaff 1──* StaffAttendance *──1 Gate one row per visit, written by the Guard API
ResidentMedia (kind DAILY_HELP) 1──1 DomesticStaff   photo
```

Decisions:

1. **One record per flat and helper.** Approval is per flat. A person working in three flats has three records with the
   same mobile number, but only **one open visit**: all their flats are told and all see it.
2. **Records without `approvalStatus` count as approved**, as vehicles already do, so existing gate records keep working.
3. **Suspension follows the person.** While any record with a mobile number is suspended in a society, none with that
   number can enter or be approved. A refusal at one flat must not be avoidable by registering at another.
4. **Leaving is never blocked.** A helper who is suspended while inside can still be checked out.
5. **Editing who the helper is** (name, mobile, type, identity, photo) sends an approved helper back for approval.
6. **Identity documents:** only the type and the last 4 characters are stored, never the full number.
7. **QR:** a signed, expiring token. The signing key is random, per helper, and stored with the record, so deleting the
   key revokes the code at once and no new environment secret is needed.
8. **Working days and times are shown to the guard, not enforced.** The specification does not ask for blocking.

## 4. Databases

The three APIs are designed to share one database, and their cross-service tests run that way. The local `.env` files do
not match: Resident and Admin use `myegate_staging`, the Guard API uses `myegate_guard_app`. Until the Guard API is
pointed at the shared database, a helper registered in the Resident app is not visible at the gate.

Integration plan (needs the owner's approval; **not done here**):
1. Back up both databases.
2. Compare their indexes and list anything in `myegate_guard_app` worth keeping (it normally holds seeded demo data).
3. Set the Guard API's `MONGODB_DB_NAME`/`MONGODB_URI` to the shared database, and the same JWT secrets.
4. Start the Guard API; it adds missing indexes and drops none. Resolve any reported index clash by hand.

## 5. Permissions

No role gains access by assumption. Society Admin receives the new permissions; a Super Admin may grant them to Society
Manager and Security Supervisor. All others, including Secretary, Treasurer and committee members, get none.

## 6. Order of work

1. Shared model, service and Resident API. 2. Guard API. 3. Admin API. 4. Tests for each, plus one cross-service test.
5. Resident app, Guard app, Admin web. 6. Type checks, lint, builds, and the remaining documents.

Every added database field is optional and every added index partial or non-unique on existing data, so no migration is needed.
