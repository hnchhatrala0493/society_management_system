# 9. Roles and permissions

Two role systems exist, and both are enforced on the server:

- **Portal roles** (`AdminGrant.role`, `web/backend/src/role-catalog.ts`): what an office user can do in the Admin Portal for one society.
- **Membership and API roles** (`backend/src/access/catalog.ts`): what an account can do in the Resident API and Guard API. They come from memberships (resident roles), guard records (`SECURITY_GUARD`) and mapped portal grants.

| Role (code) | How the role is assigned | Sign-in | Application |
|---|---|---|---|
| **Super Admin** (`SUPER_ADMIN`) | Platform operator: user id in `PORTAL_PLATFORM_ADMIN_IDS`, or `platformRoles: SUPER_ADMIN` on the user record. No screen or API assigns it. | Mobile OTP | Admin Portal (Super Admin area) |
| **Society Admin** (`SOCIETY_ADMIN`) | Super Admin assigns by mobile number (approved or pending), or a committee invitation with position `ADMINISTRATOR` | Mobile OTP | Admin Portal; Resident App society settings if also a resident |
| **Society Manager** (`SOCIETY_MANAGER`) | Committee invitation with position `MANAGER`, or Super Admin assigns a role through Roles and Permissions | Mobile OTP | Admin Portal |
| **Committee Member** (`COMMITTEE_MEMBER`); custom roles *Chairman*, *Secretary* | Committee invitation (`CHAIRMAN`, `SECRETARY`, `TREASURER`, `MEMBER` → Committee Member). Custom roles based on Committee Member are created and assigned by Super Admin. | Mobile OTP | Admin Portal |
| **Accountant** (`ACCOUNTANT`); custom role *Treasurer* | Super Admin through Roles and Permissions | Mobile OTP | Admin Portal |
| **Security Supervisor** (`SECURITY_SUPERVISOR`) | Super Admin through Roles and Permissions | Mobile OTP | Admin Portal |
| **Facility Manager** (`MAINTENANCE_MANAGER`); custom role *Helpdesk Executive* | Super Admin through Roles and Permissions | Mobile OTP | Admin Portal |
| **Flat Owner** (`RESIDENT_OWNER`) | Office approves a membership as `OWNER`, or a Society Admin adds the resident | Password / MPIN (first: SMS OTP or office code) | Resident App |
| **Tenant** (`RESIDENT_TENANT`) | Office approves a membership as `TENANT`, or adds the resident | Same as owner | Resident App |
| **Family Member** (`FAMILY_MEMBER`) | Role exists in the model and permission catalogue, but **no implemented flow creates a family-member membership**. *Family Members* in the app are household records without sign-in. | — | — |
| **Security Guard** (`SECURITY_GUARD`) | Office enrols the guard through the API (Section 6) | First: SMS OTP or office code; then password / MPIN | Guard App |

There is no separate **Secretary** base role. *Secretary* is a custom-role template based on Committee Member (`customTemplates`, `web/backend/src/role-catalog.ts:68`).

**Rules enforced in code**

- **Approving and rejecting residents** needs the Society Admin role plus the permission, whatever a custom role grants (`web/backend/src/resident-onboarding-admin.ts:64`).
- **Committee members** can hold notice and event management only when Super Admin grants it to the role or to a custom role.
- **Visitor decisions** belong to the household: a member of the flat with `visitors:approve` at flat scope. Society staff cannot approve a visitor for a flat (`backend/src/visitors/visits.ts:110`).
- **Resident roles** are never assignable through the role APIs; they come only from membership approval. Nobody can assign a role at or above their own rank (`backend/src/access/catalog.ts:79`).
- **Module switches** remove every permission of a module, including write actions:
  - platform features;
  - society module configuration;
  - society settings such as `maintenanceEnabled`, `amenitiesEnabled`, `parkingEnabled`, `billingEnabled`, `dailyHelpEnabled`.

The full matrices (portal permissions by role, API permissions by role and scope, screens and approval rights) are in **MyEgate_Role_Permission_Matrix.pdf**.

{{pagebreak}}

# 10. Daily society operations

## 10.1 Visitor management

### Walk-in guest: entry request, approval and check-in

{{diagram:guest}}

1. **Guard registers the visitor.**
   - Screen: Guard App → *New Guest Entry* (or *Delivery Entry*, *Cab Entry*, *Service Provider*: the same form with a category).
   - API: `POST /api/v1/guard/visitors`. Body: `flatId`, `name`, `purpose`, `category`, optional `mobileNumber`, `countryCode`, `visitorCount` (1–50), `vehicleNumber`, `company`, photo, `requestApproval`, and a `clientRequestId` (8–64 characters, idempotency key).
   - Required by category:
     - a cab needs a vehicle number;
     - a service provider or contractor needs a mobile number;
     - a delivery needs a delivery category.
2. **Approval request.**
   - With `requestApproval: true` (or later `POST /guard/visitors/{id}/request-approval`), the visitor becomes `PENDING` with `approvalExpiresAt` = now + `APPROVAL_EXPIRY_MINUTES` (default 15).
   - The approvers are the flat's approved, current members with a household role (owner, tenant, family member, unless a role override removes `visitors:approve`). With none, the request fails with `NO_APPROVER`: "Nobody in this flat may approve visitors. Contact the society office."
   - Approvers receive an in-app notification and an Expo push, and the flat and gate rooms receive a real-time event.
3. **Resident decides.**
   - Screen: Resident App → visitor request (`app/src/app/visitor-request/[id].tsx`), from the notification.
   - APIs: `GET /api/v1/resident/visitors/requests/{id}` (and its photo), then `POST /api/v1/visitors/{id}/approve` or `POST /api/v1/visitors/{id}/reject` `{ reason? }`.
   - Only a member of that flat may decide (`FORBIDDEN`: "Only a member of this flat can decide"), only while the request is pending and not expired.
   - The decision is pushed back in real time (`visitor:approved`, `visitor:rejected`).
4. **While waiting**, the guard can:
   - **resend** (`POST /guard/visitors/{id}/resend-approval`): a new 15-minute window, at most 5 requests per visitor (`APPROVAL_REQUEST_LIMIT`), with a cool-down (`APPROVAL_COOLDOWN`);
   - **escalate** (`POST /guard/approvals/{id}/escalate`): see below;
   - **cancel the request** (`POST /guard/visitors/{id}/cancel-approval`) or **cancel the visit** (`POST /guard/visitors/{id}/cancel`).
5. **Physical check-in.** `POST /api/v1/guard/visitors/{id}/check-in` succeeds only for an `APPROVED` visitor decided by a resident **within the approval window**. Otherwise:
   - `APPROVAL_PENDING`: still waiting;
   - `APPROVAL_EXPIRED`: "Resident approval expired. Request approval again.";
   - `VISITOR_REJECTED`: "Resident rejected this visitor".

   The visitor becomes `CHECKED_IN` with the gate and guard recorded; residents get a "Visitor entered" notification.
6. **Societies that do not require approval** (`visitorApprovalRequired: false`): *manual check-in* (`POST /guard/visitors/manual-check-in`, mobile number required, optional verification note) admits the visitor directly. Where approval is required, the same call creates a pending approval request instead.

**Visitor statuses:** `PENDING` → `APPROVED` / `REJECTED` → `CHECKED_IN` → `CHECKED_OUT`; `CANCELLED` at any open stage. A second open entry for the same mobile number and flat is refused (`DUPLICATE_ENTRY`).

**Escalation.**

- **When.** Allowed only while the visitor is `PENDING`, after `ESCALATION_AFTER_SECONDS` (default 120 s; earlier attempts get `ESCALATION_TOO_EARLY`), and once per approval window (`ALREADY_ESCALATED`).
- **Who is notified.**
  - Society Admins, Society Managers and Security Supervisors of the society;
  - the guard's supervisor;
  - the flat's residents again ("Reminder: visitor waiting at the gate").
- **Effect.** Escalation **does not approve** the visitor; a resident decision is still needed. There is no automatic approval on time-out (`autoApproveOnTimeout: false`).

### Pre-approved guest: invitation and QR pass

1. **Resident invites.**
   - Screen: Resident App → *Invite Guest* (`app/src/app/invite.jsx`).
   - API: `POST /api/v1/resident/visitors/invitations` with guest details and an expected arrival and departure window (at most 30 days ahead; `INVALID_WINDOW`).
   - Optional guest photo; a society can require one (`GUEST_PHOTO_REQUIRED`).
   - The society can switch invitations off (`INVITATIONS_DISABLED`) and limit the number of guests (`TOO_MANY_GUESTS`).
2. **Resident shares the QR pass:** `GET /api/v1/resident/visitors/invitations/{id}/qr`. QR passes can be disabled per society (`PASS_DISABLED`).
3. **Guard admits the guest.**
   - Screen: Guard App → *Expected visitors* / *Scan QR Pass*.
   - APIs: `POST /api/v1/guard/visitors/qr/validate`, then `POST /api/v1/guard/visitors/check-in`.
   - No approval request is needed: the invitation is the resident's approval.
4. **Resident cancels if needed:** `POST /api/v1/resident/visitors/invitations/{id}/cancel`.

### Visitor timeline, overstay and check-out

- **Timeline.** `GET /api/v1/guard/visitors/{id}/timeline` lists:
  - created, approval requested, approval resent, escalated;
  - approved or rejected;
  - checked in, pre check-out requested or confirmed;
  - checked out, cancelled.
- **Overstay.** *Overstay Visitors* (`GET /api/v1/guard/visitors/overstay`) lists visitors inside longer than the society's `overstayMinutes` (default `OVERSTAY_MINUTES` = 240), with minutes inside. It is a list for the guard; no automatic action is taken.
- **Pre check-out by the resident.** `POST /api/v1/resident/visitors/visits/{id}/pre-checkout` announces an expected departure (`INVALID_DEPARTURE` outside now … 30 days); it can be cancelled. The guard acknowledges it with `POST /guard/visitors/{id}/pre-checkout/confirm`. It **never changes the visit status**: only the guard records the exit.
- **Check-out.** Guard App → *Guest Check-out* → `POST /api/v1/guard/visitors/{id}/check-out` → `CHECKED_OUT`, with the exit gate and the duration. A visitor who is not inside gets `NOT_CHECKED_IN`; a second check-out gets `ALREADY_CHECKED_OUT`.
- **Resident history.** `GET /api/v1/resident/visitors/visits` and `/summary` (screens *My visits*, *Visitors*).

**Office view.** Admin Portal → Visitors: register and report (`GET /api/v1/admin/visitors/report`), visitor activity chart. A role with `visitors:create` can issue a pre-approved pass for a flat at an entry gate (`POST /api/v1/admin/visitors/invitations`).

## 10.2 Deliveries and parcels

| Who | App | What | API |
|---|---|---|---|
| Guard | Guard App → *Delivery Entry* | Delivery person at the gate, recorded as a visitor of category Delivery with resident approval | `POST /api/v1/guard/visitors` |
| Guard | Guard App → *Parcels* | Parcel left at the gate, then collected by an approved resident of the flat (`COLLECTOR_NOT_AUTHORIZED` otherwise). The society's handover policy decides whether the gate may hold parcels (`HANDOVER_POLICY`). | `POST /api/v1/guard/parcels`, `GET /guard/parcels/pending`, `POST /guard/parcels/{id}/collect` |
| Office | Admin Portal → Deliveries | Delivery register; log a delivery awaiting collection (`deliveries:create`) | `GET/POST /api/v1/admin/deliveries` |

The Guard API also has dedicated delivery endpoints (`/guard/deliveries…`, check-in, check-out, door handover) that the Guard App does not call.

## 10.3 Resident management

- **Profile.** Resident App → Profile (`GET/PATCH /api/v1/profile`): name, e-mail, avatar. The verified mobile number cannot be edited.
- **Family members.**
  - Resident App → Family Members (`/api/v1/resident/family-members`).
  - Everyone in the flat can see the list; only the primary member (`family:manage`) can add, edit or remove; there is a maximum per flat (`TOO_MANY_MEMBERS`).
  - Removing deactivates the record and never touches a user account or membership.
  - Family members do not get their own sign-in.
- **Multiple society memberships.** See Section 8.
- **Office.** Admin Portal → Residents: directory (`GET /api/v1/admin/residents`), export (`residents:export`), add resident (Section 7.6), and credential access per user:
  - issue an activation or reset code;
  - set a username;
  - revoke trusted devices;
  - suspend or reactivate the account (`/api/v1/admin/users/{id}/…`).

## 10.4 Vehicles and parking

| Step | Who | App | API |
|---|---|---|---|
| Register a vehicle (two-wheeler or four-wheeler and other types configured by the society), photo | Owner or primary member (`vehicles:manage`) | Resident App → My Vehicles | `POST /api/v1/resident/vehicles` |
| Approve, reject, block, unblock | Office (`parking:approve`) | Admin Portal → Vehicles & Parking | `POST /api/v1/admin/vehicles/{id}/approve` etc. |
| Parking slots (including basement or visitor slots defined by name), assign and release a slot | Office (`parking:manage`) | Admin Portal → Vehicles & Parking | `GET/POST /api/v1/admin/parking/slots`, `POST …/{id}/assign`, `/release` |
| QR / RFID tags; report a lost tag | Office; resident | Portal; Resident App | `POST /admin/vehicles/{id}/tags`; `POST /resident/vehicles/{id}/qr`, `/resident/vehicle-tags/{id}/lost` |
| Gate entry and exit; tag verification | Guard | Guard App → Vehicle Entry | `POST /api/v1/guard/vehicles/entry`, `/exit`. A pending vehicle is refused (`VEHICLE_NOT_APPROVED`), a blocked one too (`VEHICLE_BLOCKED`). Guard override depends on the policy (`OVERRIDE_NOT_ALLOWED`). |
| Parking violations | Resident, guard, office | All three | `/resident/parking-violations`, `/guard/vehicles/violations`, `/admin/parking/violations` |
| EV charging stations and bookings | Office; resident | Portal; Resident App → Charging | `/admin/parking/ev/*`; `/resident/ev/*` |

Changing a vehicle's number or type sends it back for approval. A basement is not a separate record: parking slots are named records, and floors below zero exist only in the block structure.

## 10.5 Notice board

| Step | Who | API |
|---|---|---|
| Create a draft (`title`, `description`, `category`, `priority`, `targetAudience`, `targetBlockIds`, `publishAt`, `expiryAt`, `isPinned`) | `notices:create` (Society Admin, Manager; Committee roles when granted) | `POST /api/v1/admin/notices` |
| Edit, pin, attach files (up to the body limit) | `notices:update` | `PATCH /api/v1/admin/notices/{id}`, `POST …/attachments` |
| Publish, schedule, unpublish | `notices:publish` | `POST …/publish`, `…/unpublish` |
| Archive | `notices:archive` | `POST …/archive` |
| Read statistics | `notices:read` | `GET …/read-stats` |
| Residents read notices and attachments; reading is recorded | Approved resident (`notices:read`) | `GET /api/v1/resident/notices`, `GET …/{id}`, `POST …/{id}/read` |

## 10.6 Society services (service directory)

| Step | Who | API |
|---|---|---|
| Add, edit, activate or deactivate, archive providers (plumbers, electricians, …) with categories | **Society Admin** (`services:manage`) | `POST/PUT/DELETE /api/v1/admin/society-services…`, `PATCH …/{id}/status`; categories `GET /api/v1/service-categories` |
| Residents see active providers that cover them, with contact details | Approved resident | `GET /api/v1/resident/society-services` (Resident App → Services) |

## 10.7 Other implemented modules

| Module | Initiated by / app | Approval | Outcome and key APIs |
|---|---|---|---|
| **Daily help (domestic staff)** | Owner or primary member registers a helper in the Resident App | Office approves or rejects (`dailyHelp:approve`); office can suspend; residents can ask for a suspension | Helper gets a 30-day entry QR; guard scans and checks them in and out (`/guard/daily-help/scan`, `/{id}/check-in`, `/check-out`); attendance for resident and office. APIs: `/resident/daily-help…`, `/admin/daily-help…` |
| **Maintenance billing** | Office configures billing and issues invoices in the Admin Portal (`billing:manage`) | — | Residents view bills and download receipts (`/resident/maintenance/invoices…`). Payments are **recorded by the office** (`POST /admin/billing/invoices/{id}/payments`, reverse). **No online payment.** |
| **Events** | Office creates and publishes events (`events:manage`) | — | Residents RSVP and get an entry token (`/resident/events/{id}/rsvp`); guard admits with the token (`/guard/events/check-in`); office checks in RSVPs and records payment |
| **Amenities** | Office configures amenities, slots, charges and rules (`amenities:manage`) | Office approves, rejects or cancels bookings | Residents view slots and book (`/resident/amenities/{id}/bookings`), cancel within the policy; office can book on behalf (`amenities:book`) |
| **Maintenance requests / complaints** | Office logs a request on behalf of a flat (`POST /admin/maintenance/requests`, `maintenance:create`) | — | Office list in Admin Portal → Maintenance; residents see active requests on their dashboard. **Residents cannot raise complaints from the app.** |
| **Incidents** | Guard reports an incident (Guard App → Incident Report, `POST /guard/incidents`) | — | Listed in the Guard App; the society roles that are notified of escalations are also used for incidents (`INCIDENT_NOTIFY_ROLES`). There is no office screen for incidents. |
| **Shift handover and attendance** | Guard | Incoming guard acknowledges the handover | `/guard/shifts/handover…`, `/guard/attendance`; office reads attendance and handovers only through the API (`/admin/security/attendance`, `/handovers`) |
| **Notifications** | System | — | In-app lists in all three apps; push to resident and guard devices |
| **Society settings** | Society Admin: Admin Portal → Society settings, or Resident App → Society Settings | — | Sections general, maintenance, visitors, vehicles, parking, amenities, events, notifications, notice board, security; change history (`/admin/society-settings…`, `/society/settings…`). Platform-disabled features cannot be enabled (`PLATFORM_FEATURE_DISABLED`). |
| **Reports and dashboard** | Office | — | Dashboard overview, visitor activity, delivery trends, maintenance summary, visitor report, daily help reports; guard-side reports exist only as APIs (`/guard/reports/*`) |
| **Demo requests (landing website)** | Prospect fills *Book a demo* on the landing site | Super Admin follows up in Demo Requests | Public `POST /api/demo-requests` on the Admin API; Super Admin lists, assigns, adds notes, updates status and exports (`/api/demo-requests…`) |

{{pagebreak}}
