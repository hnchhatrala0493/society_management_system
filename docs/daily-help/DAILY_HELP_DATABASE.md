# Daily Help: database

No new collection and no data migration: two existing collections gained optional fields, and photos use an existing one.

```
Society 1──* domesticstaff *──1 Flat
domesticstaff 1──* staffattendances *──1 Gate
domesticstaff 1──0..1 residentmedia (kind DAILY_HELP)
```

Models: `backend/src/daily-help/models.ts`, mirrored in `guard-app/backend/src/models/shared.ts`. **Change both together**: the schemas reject unknown fields.

## `domesticstaff`: one record per flat and helper

| Fields | Notes |
| --- | --- |
| societyId, name, category, status, flatIds, mobileNumber, photo | Existed. `status` (ACTIVE/INACTIVE) is the household's switch |
| flatId | Owning flat. Absent on older records, which residents can only view |
| helperType, otherWorkType, address, emergencyContact, workingDays, preferredArrivalTime, preferredDepartureTime | Details; days and times are informative |
| identityType, identityLast4 | The full document number is never stored |
| approvalStatus | PENDING, APPROVED, REJECTED, SUSPENDED. **Missing means APPROVED** (older records) |
| verificationStatus, approvalHistory, rejectionReason, createdBy, approvedBy, approvedAt, suspensionRequest | The office's decisions |
| qrKey, qrExpiresAt, qrIssuedAt, qrIssuedBy | `qrKey` is never returned; removing it revokes the code |

## `staffattendances`: one record per visit, written only by the Guard API

| Fields | Notes |
| --- | --- |
| societyId, staffId, gateId, inAt, outAt, guardId, checkedInBy, checkedOutBy, checkOutGateId, clientRequestId | Entry and exit |
| open | Present only while the person is inside |
| personKey | SHA-256 of society and mobile number: one open visit per person |
| linkedStaffIds, flatId, flatIds | All registrations and flats of that person at entry |
| entryMethod, exitMethod, exitRequestId | QR or MANUAL; safe retries |

## Indexes

| Collection | Index | Keys | Kind |
| --- | --- | --- | --- |
| domesticstaff | daily_help_active_mobile | societyId, flatId, mobileNumber | Unique, for ACTIVE records with a flatId |
| domesticstaff | daily_help_approval | societyId, approvalStatus, status | |
| domesticstaff | daily_help_flat | societyId, flatIds | |
| domesticstaff | daily_help_mobile | societyId, mobileNumber | |
| staffattendances | daily_help_person_open | societyId, personKey | Unique, for open visits |
| staffattendances | (default name) | societyId, staffId, inAt desc | |
| staffattendances | daily_help_linked_visits | societyId, linkedStaffIds, inAt desc | |
| staffattendances | guard_staff_open, guard_staff_in | | Existed |

**Each API creates its missing indexes when it starts.** Nothing is dropped. The unique indexes only cover records with the
new fields, so existing records cannot conflict. On 2026-12-08 a running Resident API in watch mode reloaded this code and
so created these indexes in `myegate_staging`. No records were written by that.
