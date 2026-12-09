# 11. End-to-end flow diagrams

Each flowchart shows which application performs each step (colour and lane). The same diagrams are available as Mermaid source in `MyEgate_System_Flow_Diagrams.md`.

{{diagram-legend}}

{{all-diagrams}}

# 12. API and database reference

Only the endpoints needed to understand each workflow are listed. Full request and response schemas, examples and test evidence for all 760 implemented endpoints (765 inventory entries) are in the *MyEgate Complete API Documentation*.

**Common conventions**

- Every JSON response uses the envelope `{ success, message, data, meta }`. Errors carry `{ success: false, error: { code, message } }`.
- **Authentication column:**
  - "Bearer" means an access token in `Authorization: Bearer …`;
  - Admin Portal requests also carry the refresh cookie for `/auth/refresh`;
  - "Public" endpoints are rate-limited.

## 12.1 Society registration and structure (Admin API)

| Method and path | Auth | Request | Response summary | Collections |
|---|---|---|---|---|
| `POST /api/v1/auth/otp/send` | Public | `{ countryCode, mobileNumber }` | `{ challengeId, expiresIn, resendAfter, maskedMobileNumber }` | Redis (OTP challenge, not MongoDB) |
| `POST /api/v1/auth/otp/verify` | Public | `{ challengeId, otp, device: { deviceId, platform: 'web', appVersion } }` | `{ accessToken, accessExpiresIn, sessionId, account }`, refresh cookie set | `users`, `sessions`, `admingrants`, `societycommittees`, `auditlogs` (challenge in Redis) |
| `GET /api/v1/admin/bootstrap` | Bearer | — | `platformAdmin`, `canSetup`, `activeSociety`, `societies`, `permissions`, `enabledModules`, `navigation`, `requiresSocietySelection`, `administrator` | `admingrants`, `societies`, `societysettings` |
| `POST /api/v1/super-admin/societies` | Bearer, Super Admin | `basic`, `address`, `branding?`, `contact?`, `status?`, `administrator?`, `allowDuplicate?` (Section 5.2) | `{ id, code, name, status, version, invitation? }` | `societies`, `societysettings`, `admingrants`, `users`, `auditlogs` |
| `PATCH /api/v1/super-admin/societies/{id}/status` | Bearer, Super Admin | `{ status }` | — | `societies` |
| `GET/POST/PATCH/DELETE /api/v1/admin/societies/{id}/records/{resource}` | Bearer, Super Admin or Society Admin of the active society | `blocks { blockName, blockCode, totalFloors? }`, `floors { blockId, floorNumber, label? }`, `flats { blockId, floorNumber, flatNumber, flatType?, status? }`, `gates { name, direction }`, `parking { name, visitor? }`, `amenities { name }`, `emergency { name, phone }` | List `{ items, pagination }`; create `{ id }` | `blocks`, `floors`, `flats`, `gates`, `parkingslots`, `amenities`, `emergencycontacts` |
| `POST /api/v1/super-admin/societies/{id}/admins` | Bearer, Super Admin | `{ fullName?, mobileNumber, email?, designation?, status? }` | `{ userId, invitation? }` | `admingrants`, `users`, `auditlogs` |
| `POST /api/v1/auth/switch-society` | Bearer | `{ societyId }` | The selected society with role, permissions and navigation | `sessions` |

## 12.2 Guard onboarding and sign-in

| Method and path | Auth | Request | Response summary | Collections |
|---|---|---|---|---|
| `POST /api/v1/admin/security/guards` (Admin API) | Bearer, `security:manage` | `{ fullName, countryCode, mobileNumber, employeeCode?, agencyName?, authorizedGateIds?, primaryGateId? }` | `{ id, userId, status, assignment }` | `users`, `securityguards`, `guardassignments`, `auditlogs` |
| `POST /api/v1/admin/security/guards/{id}/assignments` | Bearer, `security:manage` | `{ authorizedGateIds, primaryGateId, assignmentType?, effectiveFrom?, effectiveUntil?, replacesGuardId?, notes? }` | Assignment | `guardassignments` |
| `POST /api/v1/admin/security/shifts` | Bearer, `security:manage` | `{ guardId, gateId, shiftType, date, startTime?, endTime?, name?, replacesShiftId? }` | Shift | `guardshifts` |
| `POST /api/v1/admin/users/{id}/credential-codes` | Bearer, `security:manage` or `residents:approve` | `{ purpose, app? }` | `{ code, purpose, app, expiresAt }` (code shown once) | `credentialcodes` |
| `POST /api/v1/guard/auth/send-otp` → `verify-otp` | Public | `{ mobileNumber, countryCode? }`; `{ challengeId, otp, mobileNumber?, device? }` | `accessToken`, `refreshToken`, `accessExpiresIn`, `refreshExpiresAt`, `sessionId`, `guard`, `assignment`, `assignments`, `nextAction`, `credentials` | `guardotpchallenges`, `sessions` |
| `POST /api/v1/guard/auth/activate` | Public | `{ mobileNumber, code, username?, password, confirmation, appType?, device }` | Same as sign-in | `credentialcodes`, `users`, `sessions` |
| `POST /api/v1/guard/auth/login/mobile` | Public | `{ mobileNumber, password, appType?, device }` | Same as sign-in | `users`, `sessions` |
| `GET /api/v1/guard/duty-status` | Bearer (guard) | — | `onDuty`, `dutyStatus`, `currentShift`, `nextShift`, `allowedOperations`, `secondsUntilChange`, `message` | `guardshifts`, `guardassignments`, `guardattendances` |

## 12.3 Resident onboarding, approval and switching

| Method and path | Auth | Request | Response summary | Collections |
|---|---|---|---|---|
| `POST /api/v1/auth/otp/send` → `/auth/otp/verify` (Resident API) | Public | `{ countryCode, mobileNumber }`; `{ challengeId, otp, device }` | `{ accessToken, refreshToken, accessExpiresIn, sessionId, profileCompleted, membershipStatus, nextAction, user, isNewUser }` | `users`, `sessions` (challenge in Redis) |
| `GET /api/v1/resident-onboarding/countries`, `/states`, `/cities`, `/societies` | Bearer | `countryId`, `stateId`, `cityId`, search | Places and societies that accept registration | `countries`, `states`, `cities`, `societies`, `societysettings` |
| `GET /api/v1/onboarding/societies/{id}/blocks`, `/onboarding/blocks/{id}/flats` | Bearer | — | Active blocks and flats | `blocks`, `flats` |
| `POST /api/v1/resident-onboarding/requests` | Bearer | `{ societyId, blockId, flatId, residentType: 'OWNER' \| 'TENANT' }` | Request view: `id`, `reference`, `status`, `statusMessage`, `residentType`, `society`, `block`, `flat`, … | `societymemberships`, `notifications`, `auditlogs` |
| `POST /api/v1/resident/memberships/request` | Bearer | Same; `residentType` defaults to `TENANT` | Request view | same |
| `GET /api/v1/admin/resident-onboarding/requests` (Admin API) | Bearer, `residents:read` | `status`, `q`, `page`, `limit` | `{ items, pagination, counts }` | `societymemberships`, `users`, `flats` |
| `POST /api/v1/admin/resident-onboarding/requests/{id}/approve` | Bearer, Society Admin + `residents:approve` | `{ residentType, note?, confirmAdditionalOwner? }` | Request detail | `societymemberships`, `notifications`, `sessions`, `auditlogs` |
| `POST …/{id}/reject` / `…/{id}/request-information` | Bearer, Society Admin | `{ reason }` / `{ message }` | Request detail | same |
| `POST /api/v1/resident-onboarding/complete-profile` | Bearer | `{ fullName, email? }` | Completion view (`onboardingStatus`, `missingFields`, …) | `users`, `societymemberships` |
| `GET /api/v1/resident/auth/my-societies` | Bearer | — | `{ items: [{ membershipId, societyId, societyName, blockName, flatNumber, residentType, membershipStatus, isActiveSociety, isActiveMembership, canSwitch, unavailableReason }] }` | `societymemberships`, `societies`, `flats`, `blocks` |
| `POST /api/v1/resident/auth/switch-society` | Bearer | `{ societyId, membershipId? }` | Account view for the selected membership | `sessions`, `auditlogs` |

## 12.4 Visitor approval, check-in and check-out

| Method and path | Auth | Request | Response summary | Collections |
|---|---|---|---|---|
| `POST /api/v1/guard/visitors` | Bearer (guard on duty) | `{ flatId, name, purpose, category, mobileNumber?, countryCode?, visitorCount?, vehicleNumber?, vehicleType?, company?, notes?, requestApproval?, clientRequestId? }` (selected fields) | Visitor view: `id`, `flat`, `status`, `approvalStatus`, `visitStatus`, `approvalExpiresAt`, … | `visitors`, `notifications`, `devicetokens`, `auditlogs` |
| `POST /api/v1/guard/visitors/{id}/resend-approval`, `/cancel-approval`, `POST /guard/approvals/{id}/escalate` | Bearer (guard on duty) | `{ reason? }` (escalate) | Visitor view; escalation adds `notified { supervisors, residents }` | `visitors`, `notifications` |
| `GET /api/v1/resident/visitors/requests/{id}` | Bearer (approved resident of the flat) | — | Request detail for the decision screen | `visitors` |
| `POST /api/v1/visitors/{id}/approve` / `/reject` | Bearer (approved member of the visitor's flat) | `{ reason? }` (reject) | Visitor | `visitors`, `auditlogs` |
| `POST /api/v1/guard/visitors/{id}/check-in` / `/check-out` | Bearer (guard on duty) | — | Visitor | `visitors`, `notifications` |
| `POST /api/v1/resident/visitors/invitations`, `GET …/{id}/qr` | Bearer (approved resident) | `{ visitorName, mobileNumber, visitorType, purpose, expectedArrivalAt, expectedDepartureAt?, … }` | Invitation, QR pass | `visitorinvitations`, `visitorpasses` |
| `POST /api/v1/guard/visitors/qr/validate` → `/guard/visitors/check-in` | Bearer (guard on duty) | `{ qrToken?, entryCode?, intent? }` | Pass status; visitor checked in | `visitorpasses`, `visitors` |
| `GET /api/v1/guard/visitors/overstay`, `/{id}/timeline` | Bearer (guard) | `minutes?` | Visitors inside past the threshold; timeline events | `visitors`, `auditlogs` |

## 12.5 Database relationships

{{er}}

| Collection | Holds | Key relationships |
|---|---|---|
| `users` | One account per E.164 mobile number; profile; credential state (password hash, username, login methods, lock-out); `platformRoles`; status `active` / `suspended` | Referenced by memberships, grants, guard records, sessions |
| `societies` | Society profile, address, location references, contact, branding, `moduleConfig`, `status` | Parent of every society-scoped record (`societyId`) |
| `societysettings` | Per-society switches and settings: visitor approval, registration open or closed, modules, overstay minutes, … | 1 : 1 with society |
| `blocks` → `floors` → `flats` | Structure | `flats.blockId` → `blocks`; floor numbers are matched by `(blockId, floorNumber)` |
| `gates`, `parkingslots`, `amenities`, `emergencycontacts` | Society facilities | `societyId` |
| `societymemberships` | Resident ↔ flat link with type, role, status, history, request reference | `userId`, `societyId`, `flatId`; unique `(userId, societyId, flatId)` |
| `admingrants` | Office role per user and society (`role`, `status` PENDING / APPROVED / REVOKED) | `userId`, `societyId`; unique per pair |
| `societycommittees` | Committee invitations by phone and position | `societyId`, `userId` once accepted |
| `securityguards` | Guard ↔ society (`status`, employee code, agency, supervisor) | `userId`, `societyId` |
| `guardassignments` | Authorized gates, primary gate, period, type, status | `guardId`, `societyId`, `authorizedGateIds[]` → `gates` |
| `guardshifts`, `guardattendances`, `shifthandovers` | Schedule and duty records | `guardId`, `gateId`, `assignmentId` |
| `visitors` | Every gate visit with approval, check-in and check-out data | `societyId`, `flatId`, `gateId`, `decisionBy`, `invitationId`, `passId` |
| `visitorinvitations`, `visitorpasses` | Resident invitations and QR passes | `flatId`, `createdBy` |
| `sessions` | Sessions per channel with `activeMembershipId` / `adminActiveSocietyId` / guard assignment | `userId` |
| `credentialcodes` | One-time activation / reset codes (digest only) | `userId`, `societyId`, `issuedBy` |
| `notifications`, `devicetokens` | In-app notifications; push tokens per app and session | `userId`, `societyId`, `sessionId` |
| `auditlogs` | Who did what, where | `actorId`, `societyId`, `resourceId` |

{{pagebreak}}

# 13. Exceptions and troubleshooting

Messages are quoted from the code. "Office" means the Admin Portal society workspace.

| Case | Code and message | Why it happens | Who resolves, where |
|---|---|---|---|
| Society not in the resident's search | (not listed) "Not listed? Your society may not be on MyEgate yet, or may have closed new registrations…" | Society not `ACTIVE`, or `residentRegistrationEnabled` is false | Super Admin activates the society (Society Management); Society Admin re-opens registration (Society settings) |
| Society inactive, suspended or archived | Portal: `SOCIETY_INACTIVE` / `SOCIETY_SUSPENDED` / `SOCIETY_ARCHIVED` "Your society is … Contact platform support for access." Guard: `SOCIETY_UNAVAILABLE`. Resident: `SOCIETY_INACTIVE`; switch list shows `SOCIETY_INACTIVE`. | Super Admin changed the status | Super Admin → Society Management → Activate / Reactivate |
| Registration paused | `503 SOCIETY_REGISTRATION_PAUSED` "New society registration is temporarily unavailable" | Platform setting *registration* disabled | Super Admin → Platform Settings |
| Possible duplicate society | `409 DUPLICATE_SOCIETY` | Same name or registration number in the same place | Super Admin confirms in the dialog (`allowDuplicate`) |
| Flat unavailable | `404 FLAT_NOT_FOUND` "This flat is not part of the selected block. Contact your society office to add it." / `409 FLAT_INACTIVE` | Flat missing or inactive | Society Admin or Super Admin → Society profile → Blocks and Flats |
| Duplicate membership | `409 ALREADY_MEMBER`, `ALREADY_REQUESTED`, `REQUEST_ALREADY_OPEN`, `TOO_MANY_REQUESTS` | Section 7.5 | Resident checks *My request* or withdraws it |
| Membership pending | App shows the join-status screen; society features return `MEMBERSHIP_REQUIRED` "An approved active flat membership is required" | Office has not decided | Society Admin → Resident Requests |
| Membership needs information | Status `NEEDS_INFORMATION` "Your society office needs more information. Reply below to continue." | Office asked a question | Resident replies in the app |
| Membership rejected | Status `REJECTED` with the office's reason | Office decision | Resident may submit a new request (the record is reopened) |
| Flat already has an owner | `409 FLAT_HAS_OWNER` | Second owner | Office confirms an additional owner, or approves as tenant |
| Reviewing own request | `403 SELF_REVIEW` | Office user is the applicant | Another Society Admin decides |
| Unauthorized (portal) | `403 ADMIN_ACCESS_REQUIRED` "Administrator access is required…" | No grant, missing permission, or a Super Admin-only action | Super Admin assigns the role or permission |
| No society chosen (portal) | `409 SOCIETY_SELECTION_REQUIRED` | Several societies, none active | User selects a society in the portal header |
| Wrong app | Resident App: "Use the separate MyEgate Guard app…"; Guard API: `APP_NOT_AUTHORIZED` "Use the MyEgate Resident app to sign in as a resident"; Resident API: `APP_NOT_AUTHORIZED` "Use the MyEgate Guard app to sign in as security staff" | The account's role does not match the app | User opens the right app |
| Not a guard | `403 GUARD_NOT_AUTHORIZED` "This mobile number is not registered as an active guard" | No guard record | Office enrols the guard (API, Section 6) |
| Guard inactive | `403 GUARD_INACTIVE` | Guard record deactivated | Office reactivates (`PATCH /admin/security/guards/{id}`) |
| Guard not assigned to a gate | `403 GUARD_ASSIGNMENT_REQUIRED`; `GATE_NOT_ASSIGNED` for a specific gate | No assignment with an active gate | Office creates an assignment (API) |
| Guard shift required | `403 GUARD_SHIFT_REQUIRED` "You are currently off duty. Gate operations will be available during your authorized shift." | No current shift | Office schedules a shift (API) |
| Attendance required | `403 ATTENDANCE_REQUIRED` "Check in to your shift before using gate operations." | Society requires attendance | Guard → Attendance → check in |
| Invalid OTP | `400 INVALID_OTP` "Verification code is invalid or expired"; `OTP_EXPIRED`; `429 OTP_ATTEMPTS_EXCEEDED`; `OTP_COOLDOWN` | Wrong, expired or reused code | User requests a new code |
| SMS unavailable | `503 SMS_OTP_DISABLED` "Use the one-time code from your society office"; `DELIVERY_*` provider errors | SMS disabled or provider failure | Office issues an activation or reset code (credential access) |
| Invalid office code | `400 INVALID_CODE` "The code is invalid or has expired" | Wrong, used, expired (24 h default) or 5 attempts | Office issues a new code |
| Password already set | `409 USE_CREDENTIALS` / `CREDENTIALS_CONFIGURED` | OTP or set-up used on an account with a password | User signs in with the password or uses Forgot Password |
| Token expired | Guard: `401 TOKEN_EXPIRED`; Resident: `401 SESSION_EXPIRED` "Your session has expired. Sign in again."; `INVALID_REFRESH_TOKEN` | Access token expired or session revoked | App refreshes automatically; otherwise sign in again |
| Account locked or suspended | `TOO_MANY_ATTEMPTS`, `MPIN_LOCKED`, `ACCOUNT_SUSPENDED` | Repeated failures; office suspended the account | Wait, or sign in with the password; office reactivates (credential access → account status) |
| Device revoked | `403 DEVICE_REVOKED` | Office revoked trusted devices | Sign in again with the password |
| Visitor approval pending | `409 APPROVAL_PENDING` "Resident approval is still pending" (check-in attempted) | Resident has not decided | Guard waits, resends or escalates |
| Approval expired | `409 APPROVAL_EXPIRED` "Resident approval expired. Request approval again." | 15-minute window passed | Guard → Resend approval |
| Visitor rejected | `409 VISITOR_REJECTED` "Resident rejected this visitor" | Resident rejected | Guard refuses entry |
| No approver | `409 NO_APPROVER` "Nobody in this flat may approve visitors. Contact the society office." | Flat has no approved current resident | Office approves a resident for the flat |
| Escalation | `429 ESCALATION_TOO_EARLY`, `409 ALREADY_ESCALATED`, `NOT_ESCALATABLE` | Section 10.1 | Guard waits or resends first |
| Duplicate gate entry | `409 DUPLICATE_ENTRY` "This visitor already has an open entry for this flat" | Open entry exists | Guard uses the existing entry |
| Society data restriction | Resident: `404` for records of other flats or societies ("Someone else's request answers exactly like a missing one"); `FORBIDDEN` "Only a member of this flat can decide"; office: `REQUEST_NOT_FOUND` for another society | Every query is scoped to the active society and flat | Switch to the right society or flat |
| Module disabled | `VISITOR_MODULE_DISABLED`, `INVITATIONS_DISABLED`, `PASS_DISABLED`, `PLATFORM_FEATURE_DISABLED`; Guard App "… is not enabled" | Society or platform switched the module off | Society Admin (settings) or Super Admin (platform features) |

{{pagebreak}}

# 14. Implemented vs missing workflows

**Classification rules.**

- A workflow is *verified* only when its screens call the APIs **and** passing tests exercise those APIs.
- A route or screen existing on its own is never enough.
- Integration was checked by reading the screens, not only by the automated scan, because the scan misses paths assembled in code: society status changes and structure records are called from the portal, and `/auth/otp/verify` from the Resident App.

| # | Workflow | Classification | Evidence |
|---|---|---|---|
| 1 | Super Admin portal sign-in (OTP) | Implemented and verified | `web/src/Login.tsx` → `POST /auth/otp/send`, `/verify`; tests `foundation.test.cjs`, `integration.spec.cjs` |
| 2 | Register a society (Add Society) | Implemented and verified | `web/src/setup/Registration.tsx` → `POST /super-admin/societies`; `integration.spec.cjs`, `society-location.spec.cjs` |
| 3 | Society status changes (activate, deactivate, suspend, archive) | Implemented and verified | `web/src/setup/SocietySetup.tsx:68,242` → `/activate`, `/status`; `society-location.spec.cjs` (activate) |
| 4 | Society structure (blocks, floors, flats, gates, parking, amenities, emergency contacts) | Implemented and verified | `web/src/setup/Records.tsx` → `/admin/societies/{id}/records/{resource}`; `society-location.spec.cjs` |
| 5 | Draft set-up wizard with activation | Partially implemented | Wizard and activation work (`Wizard.tsx`, tested activation); the Super Admin menu creates societies with the registration form, and new drafts are only reachable through older `/setup` routes that redirect for Super Admins |
| 6 | Society Admin assignment (approved / pending) and acceptance at first sign-in | Implemented and verified | `SuperAdminLayout.tsx` Administrators → `POST /super-admin/societies/{id}/admins`; `society-location.spec.cjs`; acceptance in `acceptInvitations` |
| 7 | Society Admin invitation SMS | Implemented, not runtime verified | MSG91 template provider (`setup/invitation.ts`); returns `NOT_CONFIGURED` without a template |
| 8 | Committee invitations | Implemented, not runtime verified (UI) | `Records.tsx` Committee → `/admin/societies/{id}/committee`; POST covered by a test |
| 9 | Custom roles and role assignment (Super Admin) | Implemented, not runtime verified | `components/SocietyRoles.tsx` → `/societies/{societyId}/roles…`; 0 of 16 routes covered by passing tests |
| 10 | **Guard registration** | **Backend only** | `POST /admin/security/guards` (no screen, no test); `POST /guards` (Resident API, tested, no screen) |
| 11 | **Guard gate assignment and shift scheduling; attendance policy** | **Backend only** | `/admin/security/guards/{id}/assignments`, `/admin/security/shifts…`, `/admin/security/policy`; no screen; most not covered by tests |
| 12 | Guard list for the office | Implemented, not runtime verified | `OperationalRecords.tsx` → `GET /admin/guards` (read-only) |
| 13 | Office activation / reset codes (guards and residents) | Implemented and verified | `CredentialAccess.tsx` → `POST /admin/users/{id}/credential-codes`; `credential-admin.spec.cjs` |
| 14 | Guard first sign-in (OTP or activation code), password, MPIN | Implemented and verified | Guard App credential screens; `auth.test.ts`, `credentials.test.ts` |
| 15 | Guard duty status and shift rules | Implemented and verified | `GET /guard/duty-status`; `assignments.test.ts`, `shift-authorization.test.ts` |
| 16 | Resident registration (SMS OTP) | Implemented and verified | `app/src/hooks/useOtpLogin.ts` → `/auth/otp/verify`; `integration.spec.cjs`, `otp-inbox.spec.cjs` |
| 17 | Society / block / flat selection and membership request | Implemented and verified | `onboarding/join.tsx` → `/resident-onboarding/*`; `resident-onboarding.spec.cjs` |
| 18 | Office review: approve / reject / request information | Implemented and verified | `ResidentRequests.tsx` → `/admin/resident-onboarding/requests/*`; `resident-onboarding-admin.spec.cjs` |
| 19 | Profile completion and password set-up | Implemented and verified | `complete-profile.tsx`, `setup-credentials.jsx`; resident onboarding and auth specs |
| 20 | Office-created resident and activation | Implemented and verified | `POST /admin/residents`; `POST /auth/activate` |
| 21 | Resident sign-in (password, MPIN), forgot password | Implemented and verified | `resident-auth.spec.cjs`, credential specs |
| 22 | Switch society | Implemented and verified | `switch-society.tsx` → `/resident/auth/my-societies`, `/switch-society`; `resident-auth.spec.cjs`, `add-society.spec.cjs` |
| 23 | Add another society | Implemented, not runtime verified | `addSociety.tsx` → `POST /resident/memberships/request`; `add-society.spec.cjs` ran but no passing request matched the exact API |
| 24 | Guest entry → resident approval → check-in → check-out | Implemented and verified | Guard App `guest-entry.tsx`, Resident App `visitorRequest.tsx`; `cross-service.spec.cjs`, `guest-approval.spec.cjs`, `visitor-management.spec.cjs` |
| 25 | Approval resend, cancel, escalation | Implemented and verified | `v1.test.ts` (escalate), guard coverage tests |
| 26 | Resident invitation and QR pass; guard scan | Implemented and verified | `invite.jsx`, `live-scanner.tsx`; `visitor-management.spec.cjs` |
| 27 | Overstay list, visitor timeline, pre check-out | Implemented and verified | `live-overstay.tsx`, `visitor-timeline.tsx`; `v1.test.ts` |
| 28 | Automatic approval on time-out | Not implemented | `autoApproveOnTimeout: false` (`guard-app/backend/src/services/society.service.ts:99`) |
| 29 | Parcels at the gate | Implemented and verified | `/guard/parcels…`; guard tests |
| 30 | Dedicated delivery endpoints (`/guard/deliveries…`) | Backend only | Not called by the Guard App (deliveries are visitors of category Delivery) |
| 31 | Vehicles, parking slots, tags, violations, EV charging | Implemented and verified (most APIs) | Resident vehicle screens, `ParkingManagement.tsx`; `household.spec.cjs` and parking specs |
| 32 | Notice board | Implemented and verified | `NoticeManagement.tsx`, `noticeScreens.tsx`; `community-admin.spec.cjs` |
| 33 | Service directory | Implemented and verified | `ServiceDirectory.tsx`, `serviceDirectory.tsx` |
| 34 | Daily help | Implemented and verified | Resident daily-help screens, `DailyHelpManagement.tsx`, `live-daily-help.tsx` |
| 35 | Maintenance billing (invoices, recorded payments, receipts) | Implemented and verified (most APIs) | `BillingManagement.tsx`, `billingScreens.tsx` |
| 36 | **Online payment collection** | **Not implemented** | Only an `onlinePaymentsRequested` preference in the set-up data; no payment gateway |
| 37 | Events and RSVP with gate check-in | Implemented and verified (most APIs) | `EventManagement.tsx`, `eventScreens.tsx`, `live-events.tsx` |
| 38 | Amenity booking and approval | Implemented and verified (most APIs) | `AmenityManagement.tsx`, `amenityScreens.tsx` |
| 39 | **Resident complaints / maintenance requests** | **Partially implemented** | Office can log (`POST /admin/maintenance/requests`); residents see active requests on the dashboard; no resident screen or API to raise one |
| 40 | Family members (household records) | Implemented and verified | `familyScreens.tsx` → `/resident/family-members` |
| 41 | **Family member sign-in / `FAMILY_MEMBER` membership** | **Not implemented** | Role defined; no flow creates the membership; onboarding and approval accept only `OWNER` and `TENANT` |
| 42 | Incident reporting | Implemented, office side backend only | Guard App `Incident Report`; no office screen |
| 43 | Guard reports (`/guard/reports/*`), offline sync, devices | Backend only | Not called by the Guard App |
| 44 | Older Resident API gate endpoints (`/visitors/entry-request`, `/security/*`, `/gates`, `/guards`) | Backend only | Tested; superseded by the Guard API |
| 45 | Landing brochure API (`/api/public/brochure-config`, …) | Not implemented | The landing page calls routes that no backend registers |
| 46 | Guard App development preview workspace | UI only (by design) | Sample data with the banner "Development preview · Sample records only…" |
| 47 | Admin Portal development login | Development only | `POST /auth/dev/login`, only with `ENABLE_DEV_LOGIN=true` on loopback with the mock provider |

{{pagebreak}}

# 15. Assumptions and items requiring confirmation

1. **Super Admin provisioning.** The code allows the environment list `PORTAL_PLATFORM_ADMIN_IDS` or `platformRoles: SUPER_ADMIN`. The catalogue mentions a "platform operator CLI" that is not in the repository. Confirm the production procedure.
2. **Guard onboarding without a screen.** Confirm how society offices are expected to enrol guards, authorize gates and schedule shifts until a portal screen exists (API client, support team, or a planned screen).
3. **Shared database.** The design requires the Guard API and the Resident API to use the same database (shared collections and JWT secrets). A deployment with separate databases breaks the visitor approval cycle.
4. **Draft wizard reachability.** The draft wizard is reachable for existing drafts; whether new drafts should be creatable from the Super Admin menu needs confirmation.
5. **Test evidence date.** Runtime status reflects the automated test run of 2026-12-09 recorded in the API documentation, not a manual end-to-end test on production. Push notification delivery and SMS delivery depend on external providers and were not verified.
6. **Role display names.** "Secretary", "Chairman", "Treasurer" and "Helpdesk Executive" are custom-role templates; their permissions depend on what Super Admin configures per society.
7. **Configuration values.**
   - The approval window (15 min), escalation delay (120 s), overstay threshold (240 min), shift grace (30 min) and code lifetime (24 h) are defaults.
   - The approval window and escalation delay are set per Guard API deployment.
   - The overstay threshold can also be set per society.
   - The shift grace is a Guard API setting; the code lifetime is an Admin API setting.
   - Actual production values were not inspected.
8. **Automated integration scan.** The scan behind the API documentation under-reports some calls built from path fragments. This document's integration statements were checked by reading the screens.

# 16. Glossary

| Term | Meaning |
|---|---|
| **Active society** | The society the portal session works on (`adminActiveSocietyId`) |
| **Active membership** | The resident session's current society and flat (`activeMembershipId`) |
| **AdminGrant** | A user's office role in one society (Society Admin, Manager, Committee Member, …) with status |
| **Approval window** | Time a resident has to decide on a gate request (`approvalExpiresAt`) |
| **Assignment** | Which gates a guard may work at, and for which period (`guardassignments`) |
| **Block** | A tower, wing or block of flats |
| **Credential access** | Office panel to issue one-time codes, set usernames, revoke devices and change account status |
| **Duty status** | Server-computed state of a guard (`ON_DUTY`, `OFF_DUTY`, …) |
| **Escalation** | Guard alert to society staff and the guard supervisor when residents do not answer |
| **Membership** | A resident's link to one flat in one society, with type, role and status |
| **MPIN** | 6-digit PIN for quick sign-in on a trusted device |
| **Office code / one-time code** | 12-character code issued by the society office for activation or password reset |
| **Overstay** | A visitor inside longer than the society's threshold |
| **Pre check-out** | A resident's notice that a visitor will leave; the guard still records the exit |
| **Request reference** | Human-readable membership request number, e.g. `MEG-7KQ4-X2PD` |
| **Shift** | A scheduled period at a gate (`guardshifts`) |
| **Society code** | Unique identifier `MYE-…` generated at registration |
| **Super Admin** | Platform operator with access to every society's set-up |
