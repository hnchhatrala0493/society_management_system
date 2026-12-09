# 6. Guard registration and set-up

> **Important:** every step that *creates* a guard's access (enrolment, gate authorization, shifts, attendance policy) is implemented **only as an API**. No Admin Portal, Resident App or Guard App screen calls these endpoints today. A society office cannot onboard a guard from a screen without an API client. The guard's own steps (first sign-in, password, MPIN, duty status, gate operations) are fully implemented in the Guard App.

## 6.1 Who registers a guard

| Endpoint | Service | Who may call | Status |
|---|---|---|---|
| `POST /api/v1/admin/security/guards` | Admin API (`web/backend/src/guard-management.ts:190`) | Portal user of the active society with `security:manage` (Society Admin, Society Manager, Security Supervisor) | Backend only; no test covers it |
| `POST /api/v1/guards` | Resident API (`backend/src/security/routes.ts:95`) | `guards:manage` in the society (Society Admin, Society Manager, Security Supervisor) | Backend only; tested |

**Request body (Admin API):**

- `fullName`, `countryCode`, `mobileNumber`: required.
- `employeeCode`, `agencyName`: optional.
- `authorizedGateIds`: optional, up to 20 gates of the society.
- `primaryGateId`: optional; must be one of the authorized gates (`INVALID_PRIMARY_GATE`).

**What happens:**

1. **Mobile number → account.** The number is normalised to E.164. If no account exists, a record is created with only the number, country code and name (`profileCompleted: true`). The comment in the code reads: "Only an unverified account record is created; the guard signs in with their own OTP." The office never sets a password.
2. **Checks.**
   - You cannot enrol yourself (`ADMIN_ACCESS_REQUIRED` / `FORBIDDEN`).
   - The account must be active (`ACCOUNT_SUSPENDED`).
   - The number must not already be an active guard of the society (`GUARD_EXISTS`).
3. **Society link.** A `securityguards` record `{ societyId, userId, status: 'ACTIVE', employeeCode?, agencyName? }` is created or reactivated. The audit entry is `guard.registered`.
4. **Gate assignment (optional at this step).** If gates were sent, a `guardassignments` record is created:
   - `assignmentType: 'PERMANENT'`;
   - `authorizedGateIds` and `primaryGateId`;
   - `effectiveFrom: now`, `status: 'ACTIVE'`.

There is **no admin approval step** for guards. The record is active from creation, and access depends on the assignment and shift rules below.

## 6.2 Gate assignment

- **API:** `POST /api/v1/admin/security/guards/{id}/assignments` (Admin API, `security:manage`).
- **Body:**
  - `authorizedGateIds` (1–20) and `primaryGateId` (must be one of them);
  - `assignmentType` `PERMANENT` (default) / `TEMPORARY` / `REPLACEMENT`;
  - `effectiveFrom`, `effectiveUntil` (required for temporary and replacement: `END_DATE_REQUIRED`; must be after the start: `INVALID_PERIOD`);
  - `replacesGuardId` (not the guard themself: `INVALID_REPLACEMENT`), `notes`.
- **Changes:** `PATCH /api/v1/admin/security/assignments/{id}`, for gates, primary gate, end date, and status `ACTIVE` / `SUSPENDED` / `ENDED`.
- **Older route:** the Resident API's `POST /api/v1/guards/{id}/assign-gate` schedules a shift at a gate. If the guard has no assignment yet, it creates one automatically with source `LEGACY_API`.

## 6.3 Shifts

**APIs** (Admin API, `security:manage`):

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/admin/security/shifts` | One shift: `guardId`, `gateId`, `shiftType`, `date`, optional `startTime`, `endTime`, `name`, `replacesShiftId` |
| `POST /api/v1/admin/security/shifts/weekly` | A weekly pattern: `weekdays` (0 = Sunday … 6), `fromDate`, `weeks` (1–8) |
| `PATCH /api/v1/admin/security/shifts/{id}` | Edit a shift |
| `POST /api/v1/admin/security/shifts/{id}/cancel` | Cancel with a reason |
| `GET /api/v1/admin/security/shifts` | List; range at most 62 days |

**Shift types and default local times** (`web/backend/src/guard-management.ts:34`):

| Type | Default hours |
|---|---|
| `MORNING` | 06:00–14:00 |
| `AFTERNOON` | 14:00–22:00 |
| `NIGHT` | 22:00–06:00 |
| `OVERNIGHT` | 20:00–08:00 |
| `CUSTOM` | start and end required (`SHIFT_TIMES_REQUIRED`) |

**Shift rules**

- A shift lasts more than 0 and at most 24 hours (`INVALID_SHIFT`).
- Morning and afternoon shifts cannot cross midnight.
- A shift must end in the future (`SHIFT_IN_PAST`).
- The gate must be authorized by an assignment of the guard for that period.

**Attendance policy.** `PATCH /api/v1/admin/security/policy { attendanceRequired }`. When it is true, gate operations also need an open attendance check-in for the current shift.

**Deactivating a guard.** `PATCH /api/v1/admin/security/guards/{id} { status: 'INACTIVE' }`:

- cancels future scheduled shifts ("Guard deactivated");
- suspends the guard's assignments.

Reactivating restores the suspended assignments.

## 6.4 First-time sign-in in the Guard App

There are two ways to make the first sign-in. Both end with the guard creating their own password.

**A. SMS OTP (*First-time sign-in*)** (`guard-app/src/app/guard-login.tsx`, `POST /api/v1/guard/auth/send-otp` → `verify-otp`):

1. **Before an SMS is sent,** the Guard API checks eligibility (`assertMayRequestOtp`):
   - SMS OTP must be enabled (`SMS_OTP_DISABLED`: "Use the one-time code from your society office").
   - The number must be a 10-digit Indian mobile number (`INVALID_MOBILE`).
   - Rate limits and the resend cool-down apply (`OTP_COOLDOWN`, `RATE_LIMITED`).
2. **After the code is verified,** the same eligibility checks run again (`eligibilityFor`, `guard-app/backend/src/services/auth.service.ts:167`), in this order:
   - account active (`ACCOUNT_SUSPENDED`);
   - at least one guard record (`GUARD_NOT_AUTHORIZED`);
   - an active guard record in an ACTIVE society (`SOCIETY_UNAVAILABLE` or `GUARD_INACTIVE`);
   - an assignment that authorizes at least one ACTIVE gate (`GUARD_ASSIGNMENT_REQUIRED`).
3. If the account already has a password, OTP sign-in is refused with `USE_CREDENTIALS`: "This account signs in with a password or MPIN. Use Forgot Password if you cannot sign in."

**B. Office activation code (*Activate with office code*)** (`POST /api/v1/guard/auth/activate`):

1. The society office opens **Security Guards** in the Admin Portal, opens the guard's *credential access* panel and issues a code:
   - API: `POST /api/v1/admin/users/{id}/credential-codes` `{ purpose: 'ACTIVATION' | 'RESET', app: 'GUARD' | 'RESIDENT' | 'ANY' }`;
   - who: Society Admin (or a role holding `security:manage`) (`web/src/dashboard/CredentialAccess.tsx`).
2. The code is 12 characters, shown once to the office. It is single use, expires after `CREDENTIAL_CODE_TTL_HOURS` (default 24 hours, maximum 72) and is invalidated after 5 wrong attempts.
3. The guard enters mobile number, code, optional username, new password and confirmation. A wrong, used or expired code returns `INVALID_CODE`.

**Session.** A successful sign-in returns:

- tokens;
- the guard profile (society, gate);
- the current assignment and all assignments;
- the duty status;
- `nextAction` (`DASHBOARD`, `SELECT_ASSIGNMENT` or `NO_ACTIVE_SHIFT`);
- `credentials.setupRequired`.

After an OTP sign-in the app opens **guard-setup**: create a password (and optional username), then optionally set up a 6-digit MPIN with fingerprint / Face ID unlock.

**Returning sign-in.** Mobile number + password (`POST /guard/auth/login/mobile`), username + password (`/login/username`) or MPIN on a trusted device (`/login/mpin`). Forgot password works by SMS code, or by an office `RESET` code (`/guard/auth/password/forgot` → `/password/reset`).

## 6.5 Duty status and gate operations

A guard can **sign in without a shift**, but gate operations (visitor entry, approvals, scanning, deliveries, …) are allowed only while on duty (`GUARD_SHIFT_REQUIRED`). `GET /api/v1/guard/duty-status` is the server's answer. The client never decides from its own clock.

| Duty status | Meaning |
|---|---|
| `ON_DUTY` | A `SCHEDULED` shift at an authorized, active gate is in progress (± `SHIFT_GRACE_MINUTES`, default 30) |
| `ATTENDANCE_REQUIRED` | On shift, but the society requires attendance and the guard has not checked in (`ATTENDANCE_REQUIRED`) |
| `SHIFT_NOT_STARTED` / `SHIFT_ENDED` / `NO_SHIFT_SCHEDULED` / `OFF_DUTY` | No current shift: gate operations return `GUARD_SHIFT_REQUIRED` |
| `ASSIGNMENT_REQUIRED` | No assignment authorizes an active gate |

| Situation | Result |
|---|---|
| **Active guard** | `securityguards.status = ACTIVE` in an ACTIVE society |
| **Inactive guard** | Sign-in fails with `GUARD_INACTIVE`. Deactivation cancels future shifts and suspends assignments. |
| **Society not active** | `SOCIETY_UNAVAILABLE`: "Your society is not active on MyEgate. Contact your society office." |
| **No assigned gate** | `GUARD_ASSIGNMENT_REQUIRED`: "You do not have an active gate assignment. Contact your society admin." |
| **Gate not assigned for an operation** | `GATE_NOT_ASSIGNED` |
| **Several current assignments** | `SELECT_ASSIGNMENT`: the guard chooses one |
| **Device revoked by the office** | `DEVICE_REVOKED`: local data is cleared |

The dashboard (`GET /api/v1/guard/dashboard`) shows a time-based greeting, society and gate, an On Duty badge, statistics and the quick actions. `allowedOperations` in the duty status lists the operations available on the shift: `VISITOR_ENTRY`, `VISITOR_EXIT`, `RESIDENT_APPROVAL`, `QR_PASS`, `CAB`, `SERVICE_PROVIDER`, `DELIVERY`, `PARCEL`, `VEHICLE`, `DAILY_HELP`, `ATTENDANCE`, `HANDOVER`, `ESCALATION`. Screens for disabled society modules show "… is not enabled".

**Shift tools in the Guard App:** *My Shift* (start or end a shift, `POST /guard/shifts/start`, `/end`), *Attendance* (check in and out, breaks), *Shift Handover* (notes acknowledged by the incoming guard), *Incident Report*.

{{pagebreak}}
