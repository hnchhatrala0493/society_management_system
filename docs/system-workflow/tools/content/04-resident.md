# 7. Flat owner / resident registration

## 7.1 The account and the membership are separate

- **Account (`users`).** One per mobile number. It is created when the number is first verified by SMS OTP. An office-created account starts as an unverified placeholder; see Section 7.6.
- **Membership (`societymemberships`).** Links the account to **one society and one flat**, with:
  - `residentType`: `OWNER`, `TENANT` or `FAMILY_MEMBER`;
  - the matching `role`: `RESIDENT_OWNER`, `RESIDENT_TENANT` or `FAMILY_MEMBER`;
  - a `status`.

  A unique index allows **one membership record per account, society and flat** (`backend/src/resident/models.ts:93`).
- **Access to society features** needs an **APPROVED** membership with no past move-out date, in an **ACTIVE** society, for an **ACTIVE** flat. Without one, a signed-in resident can only use onboarding screens.

**Membership statuses** (`membershipStatuses`, `backend/src/resident/models.ts:69`):

| Status | Meaning | Set by |
|---|---|---|
| `PENDING` | Request waiting for the society office | Resident submits; resident replies to an information request |
| `NEEDS_INFORMATION` | Office asked a question; still open | Office → *Request information* |
| `APPROVED` | Resident of the flat | Office → *Approve*; or an office-created resident when the creator is a Society Admin |
| `REJECTED` | Declined, with a reason shown to the resident | Office → *Reject* |
| `CANCELLED` | Withdrawn by the resident | Resident → *Withdraw* |
| `SUSPENDED`, `INACTIVE` | Not usable. `INACTIVE` is also used for a resident who moved out. | Office |

Declined, withdrawn or inactive records are **reopened in place** when the same person asks again for the same flat, keeping one record per person and flat with its full `statusHistory`.

## 7.2 Step by step in the Resident App

| # | Step | Screen | API | Notes |
|---|---|---|---|---|
| 1 | Download and open the Resident App; tap **Register** | `app/login.jsx` → `app/register.jsx` | — | |
| 2 | Enter the mobile number (country code selectable, default +91) | Register — "Step 1 of 6 · Verify your mobile" | `POST /api/v1/auth/otp/send` | Rate-limited, with a resend cool-down |
| 3 | Enter the 6-digit SMS code | Same | `POST /api/v1/auth/otp/verify` (`device` required) | Creates the account on first verification and returns tokens with `isNewUser`. An account that already has a password gets `USE_CREDENTIALS`: "This mobile number is already registered with a password. Sign in with your password, or use Forgot Password." Guards are signed out and told to use the Guard App. |
| 4–6 | Choose **country → state → city** | Connect society → *Location* (`app/connect-society.tsx`, `src/onboarding/join.tsx`) | `GET /api/v1/resident-onboarding/countries`, `/states`, `/cities` | Only places that have at least one society accepting registration are listed |
| 7 | Search and select the **society** | *Society* | `GET /api/v1/resident-onboarding/societies` | Only **ACTIVE** societies whose setting `residentRegistrationEnabled` is not `false` are listed. When the society is missing, the app says: "Not listed? Your society may not be on MyEgate yet, or may have closed new registrations. Ask your society office to add you or to register the society." |
| 8 | Select the **block / wing** | *Block* | `GET /api/v1/onboarding/societies/{id}/blocks` | Active blocks only |
| 9 | Select the registered **flat** (searchable) | *Flat* | `GET /api/v1/onboarding/blocks/{id}/flats` | Active flats only. With none: "This block has no flats listed yet." |
| 10 | Choose **Owner** ("I own this flat") or **Tenant** ("I rent this flat"), review and **submit** | *Review* | `POST /api/v1/resident-onboarding/requests` `{ societyId, blockId, flatId, residentType }` | Creates a `PENDING` membership with a request reference such as `MEG-7KQ4-X2PD` and `source: SELF_ONBOARDING`. At most 10 submissions an hour. |
| 11 | Society Admins are notified | — | In-app notification `RESIDENT_REQUEST_SUBMITTED` to every approved Society Admin of the society | "A resident asked to join a flat (MEG-…). Review it in Resident Requests." |
| 12 | Office reviews: approve / reject / request information | Admin Portal → *Residents* → Resident Requests (`web/src/dashboard/ResidentRequests.tsx`) | See Section 7.4 | |
| — | Resident follows the status; replies or withdraws | Join status (`app/join-status.tsx`) | `GET /api/v1/resident-onboarding/my-request`, `GET …/requests/{id}`, `POST …/requests/{id}/provide-information { response }`, `POST …/requests/{id}/cancel { reason? }` | A reply returns the request to `PENDING` and notifies the Society Admins (`RESIDENT_REQUEST_UPDATED`) |
| 13 | After approval the resident can enter the society | In-app notification `MEMBERSHIP_APPROVED`: "Your request for … is approved. Open MyEgate to complete your profile." | | |
| 14 | **Complete the profile**: full name required, e-mail optional; verified details are never asked again | Complete profile (`app/complete-profile.tsx`) | `GET /api/v1/resident-onboarding/profile-completion`, `POST /api/v1/resident-onboarding/complete-profile` | Marks the onboarding `COMPLETED` |
| 15 | **Create a password** (optional username), optionally an MPIN; then **Home** | Setup credentials (`app/setup-credentials.jsx`) | `POST /api/v1/resident/auth/set-password`, `POST /api/v1/auth/mpin/setup` | Next sign-ins use the password or MPIN |

**Onboarding status** shown to the resident (`onboardingStatus`): `NOT_STARTED`, `PENDING`, `NEEDS_INFORMATION`, `REJECTED`, `APPROVED`, `COMPLETED`.

## 7.3 Ownership and tenancy are confirmed by the office

- **Choosing a flat makes the resident nothing.** Submitting creates a **pending request** only.
- **The office confirms the type.** The type the resident asked for is stored as `requestedResidentType`. On approval the office confirms `OWNER` or `TENANT`, and may change it, with an optional note (the history records "Approved as tenant" when changed).
- **No documents are checked by the system.** Self-onboarding does not upload ownership documents or a rent agreement. Verification is whatever the office does before approving.
- **Second owner.** If the flat already has an approved owner, approving another owner fails with `FLAT_HAS_OWNER`: "This flat already has an approved owner. Confirm to add another owner, or approve as tenant." The office must send `confirmAdditionalOwner: true`.
- **Family member** cannot be requested or approved through onboarding (only `OWNER` and `TENANT` are accepted).

## 7.4 Society office review (Admin Portal)

**Screen:** Residents → *Resident Requests* (`web/src/dashboard/ResidentRequests.tsx`). Logic is shared with the Resident API (`backend/src/resident-onboarding/review.ts`); routes are in `web/backend/src/resident-onboarding-admin.ts`.

| Action | API | Permission | Result |
|---|---|---|---|
| List (filter `OPEN`, `PENDING`, `NEEDS_INFORMATION`, `APPROVED`, `REJECTED`, `CANCELLED`, `ALL`; search by name, mobile digits, flat number or reference) | `GET /api/v1/admin/resident-onboarding/requests` | `residents:read` | Counts of pending and needs-information requests |
| Detail (resident, flat, existing owners and tenants, other open requests for the flat, history) | `GET …/requests/{id}` | `residents:read` | |
| **Approve** `{ residentType, note?, confirmAdditionalOwner? }` | `POST …/requests/{id}/approve` | **Society Admin** with `residents:approve` | `APPROVED`, move-in date today, notification to the resident |
| **Reject** `{ reason }` | `POST …/requests/{id}/reject` | **Society Admin** with `residents:reject` | `REJECTED` with the reason shown to the resident |
| **Request information** `{ message }` | `POST …/requests/{id}/request-information` | **Society Admin** with `residents:approve` | `NEEDS_INFORMATION`, notification to the resident |

**Rules**

- A reviewer cannot decide their own request (`SELF_REVIEW`).
- Only open requests can change (`INVALID_STATUS`: "This request is … and cannot be changed").
- The flat must still be active in an active block (`FLAT_INACTIVE`).
- Concurrent changes return `REQUEST_CHANGED`.
- A request id from another society answers `REQUEST_NOT_FOUND`.

## 7.5 Duplicates and several homes

| Situation | Result |
|---|---|
| Already a resident of this flat | `409 ALREADY_MEMBER`: "You are already a resident of this flat" (the app goes to Home) |
| New user with a request already open | `409 REQUEST_ALREADY_OPEN`: "You already have a request in progress (MEG-…). Check its status or withdraw it first." A person without a home has **one** open request at a time. |
| Second request for the same flat | `409 ALREADY_REQUESTED` |
| Existing resident adding another home | Allowed through *Add Society* (Section 8). Up to **3** open requests, one per flat (`TOO_MANY_REQUESTS`). |
| Block or flat not part of the society | `404 BLOCK_NOT_FOUND`, `404 FLAT_NOT_FOUND`: "This flat is not part of the selected block. Contact your society office to add it." |
| Society not listed (inactive or registration closed) | `404` (society not found) |

**One mobile number, several societies.** Yes. Each approved membership is a separate home; the resident switches between them (Section 8). The same number can also be a guard or office user; each app checks its own role.

## 7.6 Residents added by the society office

The office can also add a resident directly: Admin Portal → Residents → *Add resident* → `POST /api/v1/admin/residents`, permission `residents:create`.

**Body**

- Required: `fullName`, `countryCode`, `mobileNumber`, `flatId`, `residentType` (`OWNER` or `TENANT`).
- Optional: `email`, `moveInDate` (at most 90 days ahead), `username`.

**What happens**

- **Account.** An account is created for a new number; an existing account keeps its own profile.
- **Status of the membership.** A **Society Admin** creates it `APPROVED`; other roles create it `PENDING`.
- **Duplicates.** A second record for the same number and flat returns `RESIDENT_EXISTS`.
- **Sign-in.** No password is set by the office. The resident activates the account in the Resident App with **Activate account**:
  - either an SMS code;
  - or a one-time office code issued from the resident's *credential access* panel (`POST /api/v1/admin/users/{id}/credential-codes`, purpose `ACTIVATION`).

  The resident then creates their own password.

## 7.7 Resident sign-in methods

| Method | Screen | API |
|---|---|---|
| Mobile number or username + password | Login | `POST /api/v1/resident/auth/login` |
| MPIN (6 digits, optional fingerprint / Face ID) on a trusted device | Login | `POST /api/v1/auth/login/mpin` |
| Activate account (office-created accounts): SMS code or office code, then new password | Activate | `POST /api/v1/auth/otp/send` + `verify`, or `POST /api/v1/auth/activate` |
| Forgot password: SMS code, or "I have a code from my society office" | Forgot password | `POST /api/v1/resident/auth/forgot-password` → `/forgot-password/verify-otp` → `/reset-password`, or `POST /api/v1/auth/password/reset` |
| Which methods are enabled | — | `GET /api/v1/auth/login/methods`; disabled methods return `LOGIN_METHOD_DISABLED` |

**Sessions**

- **Refresh.** Access tokens refresh with `POST /api/v1/resident/auth/refresh`.
- **Expiry.** An expired or revoked session returns `SESSION_EXPIRED`: "Your session has expired. Sign in again."
- **Password reset or change.** Signs the account out on other devices.
- **Lock-outs.** Repeated failures lock the account (`TOO_MANY_ATTEMPTS`) or the MPIN on that device (`MPIN_LOCKED`).
- **Demo mode.** The Login screen has a *Continue with Demo* button only when a demo mode is available in the build (`app/src/auth/screens.jsx:223`).

{{pagebreak}}

# 8. Society switching and Add Society

## 8.1 Switch society

**Screen:** Profile → **Switch Society** (`app/src/app/switch-society.tsx`, `src/switchSociety.tsx`).

1. **List.** `GET /api/v1/resident/auth/my-societies` returns the caller's homes, usable ones first. Each item has:
   - `membershipId`, `societyId`, `societyName`, logo, city and state;
   - `blockName`, `flatNumber`, `residentType`, `membershipStatus`;
   - `isActiveSociety`, `isActiveMembership`, `canSwitch`;
   - `unavailableReason`: `SOCIETY_INACTIVE` for an approved home in a society that is no longer active, or the pending or suspended status.
2. **Switch.** Choosing one calls `POST /api/v1/resident/auth/switch-society { societyId, membershipId? }` (`backend/src/resident-auth/service.ts:331`):
   - the society id is treated as a request and re-checked: the membership must be the caller's own, approved and current (`MEMBERSHIP_NOT_APPROVED`);
   - with several flats in one society and no `membershipId`, the server answers `409 SELECT_MEMBERSHIP`: "Select one of your flats in this society";
   - an audit entry `resident.society_switched` is written;
   - the session's `activeMembershipId` is updated.
3. **Token handling.** No new token is issued. The same access token now resolves to the new society and flat, because the active membership is read from the session on every request. If the session is no longer live, the answer is `SESSION_EXPIRED`.
4. **Refresh.** The response is the account view for the new membership. The app reloads society-specific data (dashboard, visitors, notices, family, vehicles, …) for the newly active home.

Pinning: before a resident who already has one home receives a second approval, their existing sessions are pinned to the first home (`keepCurrentHome`), so an approval never moves them out of the society they are using.

## 8.2 Add another society or flat

**Screen:** Profile → **Add Society** (`app/src/app/add-society.tsx`, `src/addSociety.tsx`). It is the same location → society → block → flat → review steps as onboarding.

- **API:** `POST /api/v1/resident/memberships/request { societyId, blockId, flatId, residentType }` (`residentType` defaults to `TENANT`).
- **Success message:** "Your request has been submitted successfully. Society Admin will review your request."
- **Rules:** the duplicate rules in Section 7.5 apply; up to three open requests at a time.
- **Approval:** the society office approves it exactly like a first request (Section 7.4).
- **Switching:** the new home appears in *Switch Society* once approved (`canSwitch: true`).

The Resident API also keeps an older join-request API (`POST /api/v1/residents/join-request`, `GET /residents/join-requests/me`, office decisions at `/residents/join-requests/{id}/approve|reject`). The app reads the "me" list for history only; new requests use the endpoints above.

{{pagebreak}}
