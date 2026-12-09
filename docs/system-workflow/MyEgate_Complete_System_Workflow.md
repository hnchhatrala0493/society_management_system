# MyEgate – Complete System Workflow & Operational Documentation

| | |
|---|---|
| Version | 1.0 |
| Generated | 2026-12-09 |
| Source | Repository commit `6d18374` |
| Audience | Society operators, client stakeholders and new team members |
| Companion files | `MyEgate_Complete_System_Workflow.pdf`, `MyEgate_Role_Permission_Matrix.pdf`, `MyEgate_System_Flow_Diagrams.md` |

This document describes how MyEgate works **today**, traced from the source code. Diagrams are written in Mermaid (rendered by GitHub, GitLab, VS Code and most Markdown viewers). No credentials, tokens or personal data appear in it.

## Contents

- 1. Executive summary
- 2. How to read this document
- 3. Platform architecture overview
  - 3.1 Services and responsibilities
  - 3.2 Shared data and sessions
  - 3.3 Notifications and real-time updates
- 4. Applications at a glance
- 5. Society registration and initial setup
  - 5.1 Step 1: Super Admin sign-in
  - 5.2 Step 2: Register a new society
  - 5.3 Step 3: Configure the society structure
  - 5.4 Step 4: Society Admin set-up
- 6. Guard registration and set-up
  - 6.1 Who registers a guard
  - 6.2 Gate assignment
  - 6.3 Shifts
  - 6.4 First-time sign-in in the Guard App
  - 6.5 Duty status and gate operations
- 7. Flat owner / resident registration
  - 7.1 The account and the membership are separate
  - 7.2 Step by step in the Resident App
  - 7.3 Ownership and tenancy are confirmed by the office
  - 7.4 Society office review (Admin Portal)
  - 7.5 Duplicates and several homes
  - 7.6 Residents added by the society office
  - 7.7 Resident sign-in methods
- 8. Society switching and Add Society
  - 8.1 Switch society
  - 8.2 Add another society or flat
- 9. Roles and permissions
- 10. Daily society operations
  - 10.1 Visitor management
  - 10.2 Deliveries and parcels
  - 10.3 Resident management
  - 10.4 Vehicles and parking
  - 10.5 Notice board
  - 10.6 Society services (service directory)
  - 10.7 Other implemented modules
- 11. End-to-end flow diagrams
  - 11.1 New society registration
  - 11.2 Society structure set-up (blocks, floors, flats, gates)
  - 11.3 Society Admin creation and activation
  - 11.4 Guard registration and login
  - 11.5 Resident registration and membership request
  - 11.6 Membership approval by the society office
  - 11.7 Resident login
  - 11.8 Switch society
  - 11.9 Guest approval and check-in
  - 11.10 Guest check-out
- 12. API and database reference
  - 12.1 Society registration and structure (Admin API)
  - 12.2 Guard onboarding and sign-in
  - 12.3 Resident onboarding, approval and switching
  - 12.4 Visitor approval, check-in and check-out
  - 12.5 Database relationships
- 13. Exceptions and troubleshooting
- 14. Implemented vs missing workflows
- 15. Assumptions and items requiring confirmation
- 16. Glossary

# 1. Executive summary

MyEgate is a gated-community management platform. It is made of four user-facing applications and three backend services that share one MongoDB database:

| Application | Who uses it | Technology | Backend it talks to |
|---|---|---|---|
| **Admin Portal** (web) | Super Admin (platform operator) and society office staff (Society Admin, Manager, Committee, Security Supervisor, Accountant, Facility Manager) | React web app (`web/src`) | Admin API (`web/backend`, `/api/v1`) |
| **Resident App** (mobile) | Flat owners and tenants; Society Admins who are also residents (society settings) | Expo / React Native (`app/src`) | Resident API (`backend`, `/api/v1`) |
| **Guard App** (mobile) | Security guards at a gate | Expo / React Native (`guard-app/src`) | Guard API (`guard-app/backend`, `/api/v1/guard`) |
| **Landing website** | Prospective customers | Vite / React (`landingPage`) | Admin API (demo requests and public configuration only) |

How a society goes live, in one paragraph:

1. **Super Admin** signs in to the Admin Portal with a mobile OTP and registers the society (name, type, address and location, contact details, operating status). A society code (`MYE-…`) is generated.
2. Super Admin (or the Society Admin later) builds the **structure**: blocks (used for wings and towers), floors, flats, gates, parking slots, amenities and emergency contacts.
3. Super Admin **assigns a Society Admin** by mobile number. The assignment is either approved immediately (verified account) or pending until that person signs in with their OTP.
4. **Guards** are enrolled by the society office through the Admin API or Resident API, given an authorized gate and scheduled shifts. They then sign in to the Guard App with an OTP or an office activation code and set a password. *There is no Admin Portal screen to register guards, assign gates or schedule shifts today: these steps exist only as APIs (see Section 6 and Section 14).*
5. **Residents** register in the Resident App with an SMS OTP, choose country → state → city → society → block → flat, say whether they are owner or tenant, and submit a **membership request**. The society office approves, rejects or asks for more information in the Admin Portal's *Resident Requests* screen. Only an approved membership gives access to the society's features.
6. Daily operations then run across the three apps: the guard registers a visitor and asks the flat for approval, the resident approves in the app, the guard checks the visitor in and out; plus deliveries, daily help, vehicles and parking, notices, events, amenities, maintenance billing and the service directory.

**Key findings**

- The core journeys are implemented end to end and covered by passing automated tests: society registration, Society Admin assignment, resident self-onboarding and approval, society switching, guard sign-in and duty status, and the guard-to-resident visitor approval cycle.
- **Guard onboarding has no user interface.** Registering a guard, authorizing gates and scheduling shifts are available only as API endpoints (Admin API `/admin/security/*`, Resident API `/guards`). The Admin Portal shows a read-only *Security Guard Assignments* list and can issue a one-time activation code.
- **Resident complaints** (maintenance requests) cannot be raised from the Resident App. The society office can log them in the Admin Portal; residents only see active ones on their dashboard.
- **Online payment collection is not implemented.** Maintenance billing records payments that the office receives.
- **Family members** are household records (name, relationship, contact) kept by the primary resident; they do not become sign-in accounts. The `FAMILY_MEMBER` membership role exists in the data model, but no implemented flow creates it.
- The Guard API and the Resident API must point at the **same database**: a guard's approval request is a `visitors` record that the Resident App reads.

# 2. How to read this document

This document describes the **current implementation**, traced from source code (frontend screens → API calls → backend routes → services → models → authorization checks). Planned features and screen names that are not backed by working code are reported as gaps, not as features.

**Implementation status labels** used throughout (defined in Section 14):

| Label | Meaning |
|---|---|
| **Implemented and verified** | A screen calls the API and at least one automated test exercises the exact API successfully. |
| **Implemented, not runtime verified** | A screen calls the API, but no passing test covers that exact API. |
| **Partially implemented** | Some steps of the workflow work; others are missing. |
| **Backend only** | The API exists (and may be tested) but no application screen uses it. |
| **UI only** | A screen exists but is not connected to a working backend. |
| **Not implemented** | Neither a working screen nor an API exists. |

**Evidence sources.** Source files are cited as `path:line`. Test evidence comes from the test run recorded in the companion *MyEgate Complete API Documentation* (2026-12-09): Resident API Jest 54/54 and specs 169/169, Guard API Jest 226/226 and end-to-end 36/36, Admin API Jest 80/81 (one Postman-sync check) and specs 105/105.

**Companion documents.**

- *MyEgate Complete API Documentation & Integration Audit* (`docs/api-documentation/`): every endpoint (765) with request and response fields, examples and test evidence. This document lists only the endpoints needed to understand each workflow.
- *MyEgate Role & Permission Matrix* (`MyEgate_Role_Permission_Matrix.pdf`, this folder).
- *MyEgate System Flow Diagrams* (`MyEgate_System_Flow_Diagrams.md`, this folder): the ten flowcharts as Mermaid source.

# 3. Platform architecture overview

```mermaid
flowchart TB
  AP["Admin Portal (web)"] --> AA["Admin API · web/backend · /api/v1"]
  LP["Landing website"] -. "demo requests, public configuration" .-> AA
  RA["Resident App (Expo)"] --> RS["Resident API · backend · /api/v1"]
  GA["Guard App (Expo)"] --> GS["Guard API · guard-app/backend · /api/v1/guard"]
  AA --> DB[("MongoDB · one shared database")]
  RS --> DB
  GS --> DB
  AA -.-> SMS["SMS providers (OTP, invitations)"]
  RS -.-> SMS
  GS -.-> PUSH["Expo push + Socket.IO"]
  AA -.-> R[("Redis · OTP challenges, rate limits")]
  RS -.-> R
```

## 3.1 Services and responsibilities

| Service | Code | Base path | Responsibilities |
|---|---|---|---|
| **Resident API** | `backend/src` | `/api/v1` | Resident sign-in (OTP, password, MPIN, activation code), onboarding and membership requests, society switching, resident features (visitors, invitations and QR passes, family, vehicles and parking, daily help, notices, events, amenities, billing view, service directory, notifications), society settings for Society Admins, location lookups. Also contains older gate endpoints (`/visitors/entry-request`, `/security/*`, `/gates`, `/guards`) that no app uses. |
| **Guard API** | `guard-app/backend/src` | `/api/v1/guard` (alias `/api/guard`) | Guard sign-in and credentials, duty status from assignments and shifts, attendance and handover, visitor entry and approval requests, escalation, QR pass scanning, check-in and check-out, deliveries and parcels, cabs and vehicles, daily help gate operations, incidents, notifications, offline sync, push delivery to residents. |
| **Admin API** | `web/backend/src` (shares models from `backend/src`) | `/api/v1` | Admin Portal sign-in (OTP), Super Admin platform functions (societies, administrators, users, roles, platform settings, location master, audit logs, demo requests), society office functions (dashboard, residents and resident requests, structure records, notices, events, amenities, parking, billing, daily help, service directory, society settings, credential codes, guard-management APIs). |

## 3.2 Shared data and sessions

- **One database.** All three services read and write the same MongoDB collections (`users`, `societies`, `blocks`, `floors`, `flats`, `societymemberships`, `gates`, `securityguards`, `guardassignments`, `guardshifts`, `visitors`, `notifications`, `devicetokens`, `sessions`, `credentialcodes` and others). The Guard API's environment file states that it shares the database connection and JWT secrets with the Resident API (`guard-app/backend/.env`, comment on `MONGODB_URI`).
- **One account per mobile number.** A person has one `users` record keyed by an E.164 mobile number. The same account can be a resident (memberships), a society office user (`AdminGrant` records) and a guard (`SecurityGuard` records). Each app checks the role it serves:
  - the Resident App signs a guard out with "Use the separate MyEgate Guard app to sign in as a security guard." (`app/src/hooks/useOtpLogin.ts:62`);
  - the Guard API rejects non-guards with `GUARD_NOT_AUTHORIZED`;
  - the Admin API requires a platform role or an approved `AdminGrant` (`ADMIN_ACCESS_REQUIRED`).
- **Sessions per channel.** Sessions are stored in the shared `sessions` collection with a channel: `mobile` for the Resident App, `guard` for the Guard App and `web-admin` for the Admin Portal. Access tokens are short-lived bearer tokens; refresh tokens rotate. The Admin Portal keeps its refresh token in an HTTP-only cookie.
- **Active context lives on the session.** The resident's active membership (`activeMembershipId`), the portal user's active society (`adminActiveSocietyId`) and the guard's active gate assignment are stored on the session record, so switching never needs a new token.

## 3.3 Notifications and real-time updates

| Channel | Implementation | Used for |
|---|---|---|
| In-app notifications | `notifications` collection, read through each app's notifications screen | Membership decisions, new resident requests (to Society Admins), visitor approval requests, escalations, check-in and check-out notices |
| Push notifications | Expo push service (`https://exp.host/--/api/v2/push/send`), sent by the Guard API (`guard-app/backend/src/services/push.service.ts`). Resident devices register with `POST /api/v1/notifications/device`. | Visitor waiting at the gate, reminders, decisions |
| Real-time events | Socket.IO in the Guard API (`guard-app/backend/src/sockets`) and an event emitter in the Resident API (`backend/src/core/events.ts`), with rooms per flat and per gate | `visitor:approval-updated`, `visitor:approved`, `visitor:rejected`, check-in and check-out updates |
| SMS | OTP delivery (Fast2SMS / MSG91 providers, or a mock provider in development); optional Society Admin invitation SMS through an MSG91 template | Sign-in codes, administrator invitations |

# 4. Applications at a glance

| | Admin Portal | Resident App | Guard App |
|---|---|---|---|
| **Users** | Super Admin; society office roles | Owners, tenants | Security guards |
| **Sign-in** | Mobile number + 6-digit SMS OTP (web device only). A development-only login exists when `ENABLE_DEV_LOGIN=true` on a loopback server. | Register: SMS OTP. Returning: mobile or username + password, or MPIN on a trusted device. First sign-in of an office-created account: *Activate account* with an SMS code or an office one-time code. | First time: SMS OTP (*First-time sign-in*) or *Activate with office code*. Then mobile or username + password, or MPIN. |
| **Access rule** | Platform Super Admin, or an approved `AdminGrant` for an ACTIVE society | Approved, current membership of an ACTIVE society for society features; a signed-in account without one can only onboard | ACTIVE `SecurityGuard` record in an ACTIVE society with an assignment that authorizes at least one ACTIVE gate; gate operations also need an on-duty shift |
| **Context** | Active society (switchable) | Active membership (society + flat, switchable) | Active gate assignment |

**Admin Portal navigation**

- *Super Admin*: Dashboard; Society Management (All, Add Society, Active, Inactive, Suspended, Archived); Demo Requests; Society Administrators; Platform Users; Roles and Permissions; Audit Logs; Platform Settings; Location Master; Vehicle Search; Reports and Analytics; My Profile. Items appear when the navigation returned by the server lists them (`web/src/components/SuperAdminLayout.tsx:138`).
- *Society office*: Overview; Residents; Visitors; Deliveries; Daily Help; Maintenance; Maintenance Billing; Notices; Events; Amenities; Vehicles & Parking; Security Guards; Society Reports; Service Directory; My profile (`web/backend/src/role-registry.ts:5`). Each item appears only when the user's role holds its permission and the module is enabled for the society.

**Resident App navigation.** Home (community shortcuts), Visitors, a central add button, Notices and Profile. Modules: Visitors and Invite Guest, Deliveries, Notices, Maintenance (billing), Daily Help, Family Members, My Vehicles, Events, Amenities, Service Directory, Notifications, Switch Society, Add Society, Login & Security; plus Society Settings for Society Admins.

**Guard App navigation.** Gate dashboard with quick actions: New Guest Entry, Scan QR Pass, Delivery Entry, Cab Entry, Domestic Staff, Service Provider, Vehicle Entry, Guest Check-out. Also: Visitors, Expected visitors, History, Overstay Visitors, Visitor Timeline, My Shift, Attendance, Shift Handover, Incident Report, Parcels, Event Entry, Flat Directory, Notifications, My Profile, Password/MPIN/devices (`guard-app/src/guard/workspace.tsx`).

![Resident App home](../../landingPage/resident-preview.png)

*Resident App home (product preview image from the repository; development data, shown before a society is connected).*

# 5. Society registration and initial setup

## 5.1 Step 1: Super Admin sign-in

**Who is a Super Admin.** A user is a platform Super Admin when either:

- their user id is listed in the Admin API setting `PORTAL_PLATFORM_ADMIN_IDS` (comma-separated MongoDB ObjectIds, validated at start-up, `web/backend/src/config.ts:30`), or
- their `users` record holds `platformRoles: ['SUPER_ADMIN']` and `status: 'active'` (`web/backend/src/app.ts:135`).

No screen or API grants the Super Admin role. The role catalogue states that it is given "only from the platform operator CLI" (`backend/src/access/catalog.ts:79`), but no such script exists in the repository; the development seed (`web/backend/src/scripts/seed-dev-users.ts`) sets `platformRoles` for its seeded user only. *In practice, Super Admin is configured by the platform operator through the environment setting or directly in the database. See Section 15.*

**Sign-in steps** (Admin Portal → `web/src/Login.tsx`):

1. Open the Admin Portal and enter the mobile number (country code defaults to +91).
2. The portal calls `POST /api/v1/auth/otp/send` and shows "Enter the code sent to" a masked number. *Resend* uses `POST /api/v1/auth/otp/resend` after the cool-down.
3. Enter the 6-digit code. The portal calls `POST /api/v1/auth/otp/verify` with a `web` device.
4. The Admin API (`web/backend/src/app.ts:202`):
   - verifies the code. An unknown number is refused with `ADMIN_ACCESS_REQUIRED`, unless the number has a pending committee invitation for an ACTIVE society, in which case the account is created;
   - refuses suspended accounts (`ACCOUNT_SUSPENDED`);
   - marks the mobile number verified;
   - accepts any pending Society Admin assignments and committee invitations (Section 5.4);
   - checks portal access: Super Admin, a Society Admin of an ACTIVE society, or any approved grant;
   - creates a `web-admin` session (refresh token in an HTTP-only cookie) and writes the audit entry `auth.portal.login`.
5. The response includes the *bootstrap* view: `platformAdmin`, the societies the user may manage, the active society, permissions, enabled modules and navigation. A Super Admin lands on `/super-admin/dashboard`.

**Super Admin dashboard** (`GET /api/v1/super-admin/dashboard`): totals of societies by status (active, inactive, suspended), society administrators, residents, flats, new societies this month, a 12-month registration chart and the latest societies.

![Super Admin dashboard (product preview image from the repository, development data)](../../landingPage/super-admin-preview.png)

*Super Admin dashboard (product preview image from the repository, development data)*

**Society management options available to Super Admin**

| Function | Screen | API |
|---|---|---|
| List and filter societies (status, city, state, search) | Society Management → All / Active / Inactive / Suspended / Archived | `GET /api/v1/super-admin/societies` |
| Register a society | Add Society | `POST /api/v1/super-admin/societies` |
| View and edit a society profile, settings, branding, contact, security and billing preferences | Society profile tabs | `GET/PATCH /api/v1/super-admin/societies/{id}`, `PATCH /api/v1/admin/societies/{id}/settings` |
| Activate, deactivate, suspend, archive | Society list / profile | `POST /api/v1/admin/societies/{id}/activate`, `PATCH /api/v1/admin/societies/{id}/status`, `DELETE /api/v1/super-admin/societies/{id}` (archive) |
| Structure: blocks, floors, flats, gates, parking, amenities, emergency contacts | Society profile → Blocks and Flats / Security / Amenities tabs | `/api/v1/admin/societies/{id}/records/{resource}` |
| Assign or remove Society Admins | Society Administrators; society profile → Administrators tab | `GET/POST /api/v1/super-admin/societies/{id}/admins`, `DELETE …/admins/{userId}` |
| Committee invitations | Society profile → Committee | `GET/POST /api/v1/admin/societies/{id}/committee`, `DELETE …/committee/{recordId}` |
| Documents (logo, cover, registration, PAN, GST, bylaws, rules, fire safety, occupancy, other) | Society profile → Documents | `/api/v1/admin/societies/{id}/documents` |
| Roles and permissions per society, custom roles, assigning a custom role to a user | Roles and Permissions | `/api/v1/societies/{societyId}/roles…`, `POST /api/v1/societies/{societyId}/users/{userId}/roles` (Super Admin only; `403 PLATFORM_ACCESS_REQUIRED` otherwise) |
| Platform settings (registration policy, features, branding, …) | Platform Settings | `/api/v1/platform-settings…` |
| Location master (countries, states, cities, postal codes, imports) | Location Master | `/api/v1/super-admin/locations/*` |
| Audit logs, platform users, demo requests, vehicle search | respective menu items | `/api/v1/super-admin/audit-logs`, `/users`, `/demo-requests`, `/vehicles` |

**Role boundary.** A Super Admin is not a member of any society. The Admin API refuses `SUPER_ADMIN` as a society grant role in society views (`web/backend/src/access.ts:51`). Society operations such as approving residents run in the society office workspace and need a society grant with the right permission. All `/super-admin/*` routes return `ADMIN_ACCESS_REQUIRED` for anyone else (`web/backend/src/setup/routes.ts:366`).

## 5.2 Step 2: Register a new society

**Screen:** Society Management → *Add Society* (`web/src/setup/Registration.tsx`), a four-step form: **Society identity** → **Address and location** → **Office contact** → **Administrator** (optional).
**API:** `POST /api/v1/super-admin/societies` (`web/backend/src/setup/routes.ts:316`, service `registerSociety` in `web/backend/src/setup/registration.ts:62`).

**Fields and which are required** (schema `registration`, `web/backend/src/setup/schemas.ts:82`):

| Group | Field | Required? | Rules |
|---|---|---|---|
| Identity (`basic`) | `name` | **Required** | 1–160 characters |
| | `type` | **Required by the API** | `APARTMENT`, `RESIDENTIAL_COMPLEX`, `BUNGALOW_SOCIETY`, `VILLA_COMMUNITY`, `TOWNSHIP`, `ROW_HOUSE_SOCIETY`, `OTHER` |
| | `registrationNumber`, `registrationDate`, `establishmentYear` (1800–2200), `description`, `email`, `contact`, `alternateContact` (E.164), `website` (HTTPS) | Optional | |
| Address (`address`) | `countryId`, `stateId`, `cityId` (location master) | Required in the form (Country, State and City selects); optional in the API | When any is sent, all three are needed (`LOCATION_INCOMPLETE`: "Select the country, state and city"), and they decide the country, state, city and postal code text (`web/backend/src/setup/location.ts:27`). |
| | `line1` (Address line 1) | Required in the form; optional in the API | |
| | `line2`, `landmark`, `area`, `district`, `city`, `state`, `postalCode`, `postalCodeId`, `latitude`, `longitude` | Optional | Indian PIN code must be six digits |
| | `country` | Defaults to `IN` | ISO 3166 alpha-2 |
| | `timezone` | Defaults to `Asia/Kolkata` | IANA time zone |
| Branding | `logo`, `cover` | Optional | HTTPS image URLs. Files can also be uploaded later as documents of kind `LOGO` / `COVER` (PNG, JPEG, WEBP or PDF up to 2 MB). |
| Office contact (`contact`) | `officeMobile`, `officeEmail`, `emergencyMobile`, `securityMobile`, `website`, `officeOpeningTime`, `officeClosingTime` | Optional | |
| Status | `status` | Defaults to `ACTIVE` | `ACTIVE`, `INACTIVE` or `SUSPENDED` |
| Administrator | `fullName`, `mobileNumber` (required if present), `email`, `designation`, `status` (`PENDING` default, or `APPROVED`) | Optional block | See Section 5.4 |
| | `allowDuplicate` | Optional | Set after the operator confirms a possible duplicate |

**What the server does**

1. Checks the platform setting *registration*:
   - if registration is disabled, it returns `503 SOCIETY_REGISTRATION_PAUSED`;
   - if activation is required, a society submitted as `ACTIVE` is saved as `INACTIVE`.
2. Resolves the address against the location master.
3. Rejects a likely duplicate (same name or registration number in the same place) with `DUPLICATE_SOCIETY`. The portal asks "Save it anyway as a different society?" and resubmits with `allowDuplicate: true` (`web/src/setup/support.ts`).
4. Generates a unique society code `MYE-` + 16 hexadecimal characters and a URL slug.
5. Saves the `societies` record and a default `societysettings` record, assigns the administrator if given, and writes the audit entry `society.created`. On a replica set this runs in a transaction; on a standalone server partial records are removed on failure.
6. Returns `{ id, code, name, status, version, invitation }`. `invitation` is `SENT`, `FAILED` or `NOT_CONFIGURED` when a pending administrator was invited. The portal warns when delivery is unavailable.

**Society statuses** (`backend/src/resident/models.ts:41`): `DRAFT`, `ACTIVE`, `INACTIVE`, `SUSPENDED`, `ARCHIVED`.

- Only `ACTIVE` societies are usable:
  - residents can find and join them;
  - portal users get a workspace;
  - guards can sign in.
- Super Admin changes status from the society list or profile:
  - **Activate:** `POST …/activate` moves `INACTIVE` or `SUSPENDED` back to `ACTIVE`, and a `DRAFT` to `ACTIVE` after setup checks.
  - **Change status:** `PATCH …/status` with `INACTIVE` / `SUSPENDED` / `ARCHIVED`; the Super Admin route `PATCH /api/v1/super-admin/societies/{id}/status` also accepts `ACTIVE`.
  - **Archive** (`DELETE /api/v1/super-admin/societies/{id}`) is final: archived societies are read-only (`SOCIETY_READ_ONLY`).
  - A `DRAFT` can only be activated or archived (`web/backend/src/setup/service.ts:243`).
- Portal users of a society that is not active see `SOCIETY_SUSPENDED`, `SOCIETY_INACTIVE` or `SOCIETY_ARCHIVED`: "Your society is … Contact platform support for access." (`web/backend/src/access.ts:70`).

**Draft set-up wizard.** The Admin API also supports a draft-first set-up:

- `POST /api/v1/admin/societies` creates a `DRAFT` society; Super Admin only.
- A seven-step wizard (`web/src/setup/Wizard.tsx`) fills basic details, address, infrastructure (blocks with floors and flats per floor, gates, parking), management (committee), security preferences, billing preferences and modules.
- `POST /api/v1/admin/societies/{id}/activate` then:
  - requires a society type, street address, city, time zone and at least one block (`SETUP_INCOMPLETE`);
  - generates the blocks, floors (including basements), flats, entry and exit gates, resident (`P-n`) and visitor (`V-n`) parking slots, amenities and emergency contacts;
  - sends the committee invitations, and sets the society to `ACTIVE` (`web/backend/src/setup/service.ts:184`).

Existing drafts open in this wizard from the society list (`/super-admin/societies/{id}/draft`). The *Add Society* menu item uses the direct registration form above, so new societies are normally created without a draft.

## 5.3 Step 3: Configure the society structure

**Hierarchy** (models in `backend/src/resident/models.ts` and `backend/src/platform/models.ts`):

```mermaid
flowchart TD
  S["Society (societies)"] --> B["Block / wing (blocks)"]
  B --> F["Floor (floors)"]
  F --> U["Flat (flats)"]
  S --> G["Gate (gates)"]
  S --> P["Parking slot (parkingslots)"]
  S --> A["Amenity (amenities)"]
  S --> E["Emergency contact (emergencycontacts)"]
  S --> T["Society settings (societysettings)"]
  U -.-> M["Membership (societymemberships)<br/>OWNER / TENANT"]
  M -.-> R["User (users)"]
  GA["Guard assignment (guardassignments)"] -.-> G
```

| Record | Key fields | Rules |
|---|---|---|
| **Block** (`blocks`) — used for towers, wings and blocks; the portal tab is titled "Blocks & Wings" | `blockName`, `blockCode` (upper-case, `A-Z 0-9 -`, up to 12 characters, unique per society), `totalFloors` (0 = not recorded), `status` | A block that still has floors or flats cannot be deactivated |
| **Floor** (`floors`) | `blockId`, `floorNumber` (−10 to 100; negative numbers are basements), `label` | Unique per block. A floor that still has flats cannot be deactivated. |
| **Flat** (`flats`) | `blockId`, `floorNumber`, `flatNumber` (upper-case, unique per block), `flatType`, `status` | The floor must exist first (`INVALID_FLOOR`) in an active block (`INVALID_BLOCK`). A flat with an approved, pending or needs-information membership cannot be deactivated. Reactivating a flat needs an active block (`BLOCK_INACTIVE`). |
| **Gate** (`gates`) | `name` (unique per society), `direction` `ENTRY` / `EXIT` / `BOTH`, `status` | Guards are authorized for gates; visitor entries record the gate |
| **Parking slot** (`parkingslots`) | `name`, `visitor` (true = visitor parking) | Allocation and vehicle rules are managed in Vehicles & Parking |
| **Amenity** (`amenities`), **Emergency contact** (`emergencycontacts`) | `name`; `name` + `phone` | |

**Flat numbering when generated by the wizard:** floor number + unit number, *COMPACT* (`101`, `102`) or *DASHED* (`1-01`); at most 5,000 flats per set-up (`TOO_MANY_FLATS`).

**How to configure (portal):** Society profile → **Blocks and Flats** tab, which switches between *Blocks*, *Floors*, *Flats*, *Gates*, *Parking*, *Amenities* and *Emergency contacts* (`web/src/setup/SocietySetup.tsx:276`). Each list supports add, edit, deactivate and reactivate through `GET/POST/PATCH/DELETE /api/v1/admin/societies/{id}/records/{resource}`, where `resource` is `blocks`, `floors`, `flats`, `gates`, `parking`, `amenities` or `emergency`. *Delete* deactivates (`status: INACTIVE`); records are not removed. The flats list shows each flat's block and how many approved owners and tenants it has (counts only).

**Who may configure:** a Super Admin for any society, or a Society Admin (approved `SOCIETY_ADMIN` grant) for their **active** society only (`writableIds`, `web/backend/src/setup/service.ts:21`). Other roles get `ADMIN_ACCESS_REQUIRED`.

**Wings.** There is no separate wing record in the central model. A wing is entered as a block. The Guard API declares a read-only `Wing` model (`guard-app/backend/src/models/shared.ts:92`), but no screen or API creates wings.

**Ownership and occupancy.** Flats carry no owner field. Ownership and tenancy come from approved memberships (`residentType` `OWNER` or `TENANT`, Section 7).

## 5.4 Step 4: Society Admin set-up

**Ways a Society Admin is created**

| Path | Who | Screen and API |
|---|---|---|
| During registration | Super Admin | Add Society → step *Administrator* → included in `POST /api/v1/super-admin/societies` |
| After registration | Super Admin | Society Administrators, or society profile → Administrators → `POST /api/v1/super-admin/societies/{id}/admins` with `{ fullName?, mobileNumber, email?, designation?, status: PENDING \| APPROVED }` |
| Committee invitation with position `ADMINISTRATOR` | Super Admin only | Society profile → Committee → `POST /api/v1/admin/societies/{id}/committee` `{ phone, position }`, or in the draft wizard |

**Approved or pending** (`assignAdministrator`, `web/backend/src/setup/registration.ts:19`):

- **APPROVED** needs an *existing, active account whose mobile number is already verified* (the person has signed in to MyEgate before). Otherwise it fails with `VERIFICATION_REQUIRED`: "Only verified active accounts can be approved immediately". The grant is active at once.
- **PENDING** invites by mobile number. If no account exists, one is created with only the mobile number, name and e-mail; no password is ever set by the office. An invitation SMS is sent through MSG91 when a template is configured (`web/backend/src/setup/invitation.ts`).

**Activation of a pending admin.**

1. The invited person signs in to the Admin Portal with their own mobile OTP.
2. At that sign-in, every `PENDING` `SOCIETY_ADMIN` grant for an **ACTIVE** society is approved automatically (`acceptInvitations`, `web/backend/src/setup/service.ts:165`).
3. Committee invitations are claimed the same way. Position `ADMINISTRATOR` → `SOCIETY_ADMIN`, `MANAGER` → `SOCIETY_MANAGER`, any other position → `COMMITTEE_MEMBER`.

There is no separate e-mail or link-based activation.

**Society-level access.** After sign-in, the bootstrap lists every ACTIVE society where the user holds an approved grant:

- With **one** society, it becomes the active society automatically.
- With **several**, the portal asks the user to choose (`requiresSocietySelection`), and `POST /api/v1/auth/switch-society { societyId }` stores the choice on the session.
- Every society API resolves the active society from the session and checks the permission (`requireActiveSociety`, `web/backend/src/access.ts:87`). A missing choice returns `409 SOCIETY_SELECTION_REQUIRED`.

**Society Admin permissions.** A Society Admin holds every portal permission in the catalogue (`web/backend/src/role-catalog.ts`), filtered by:

- the platform feature switches;
- the society's module configuration;
- the society settings, for example maintenance, amenities, parking, billing and daily help can be switched off.

Some actions require the Society Admin role itself, whatever permissions a custom role holds:

- approving and rejecting residents;
- managing the service directory;
- writing society settings;
- set-up writes.

See the *Role & Permission Matrix*.

**Removing a Society Admin:** `DELETE /api/v1/super-admin/societies/{id}/admins/{userId}` (Super Admin).

![Society office workspace (product preview image from the repository, development data)](../../landingPage/admin-preview.png)

*Society office workspace (product preview image from the repository, development data)*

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

# 10. Daily society operations

## 10.1 Visitor management

### Walk-in guest: entry request, approval and check-in

*Flowchart 11.9: Guest approval and check-in*

```mermaid
flowchart TD
  subgraph GA["Guard App"]
    guest_s(["Guard on duty → New Guest Entry (or Delivery, Cab, Service Provider)"])
    guest_frm["Flat, name, purpose, category, mobile, vehicle; request approval<br/><small>POST /guard/visitors</small>"]
    guest_e1["GUARD_SHIFT_REQUIRED / GATE_NOT_ASSIGNED / DUPLICATE_ENTRY"]
    guest_e2["NO_APPROVER: #quot;Nobody in this flat may approve visitors…#quot;"]
    guest_wt["While waiting: resend (new window, max 5), escalate after 120 s (office + supervisor notified; never approves), cancel"]
    guest_ci["Guard taps Check in<br/><small>POST /guard/visitors/{id}/check-in</small>"]
    guest_e3["APPROVAL_PENDING / APPROVAL_EXPIRED / VISITOR_REJECTED"]
    guest_end(["Visitor inside (see Guest check-out)"])
  end
  subgraph GS["Guard API"]
    guest_c1{"On duty at an authorized gate; no open entry?"}
    guest_ap{"Flat has an approver (approved household member)?"}
    guest_nt["In-app notification + Expo push to approvers; real-time event to flat and gate"]
    guest_c2{"APPROVED by a resident within the approval window?"}
  end
  subgraph DB["MongoDB (shared)"]
    guest_v[("visitors PENDING; approvalExpiresAt = now + 15 min")]
    guest_upd[("visitors APPROVED or REJECTED; events visitor:approved / visitor:rejected")]
    guest_in[("CHECKED_IN: gate and guard recorded; residents notified #quot;Visitor entered#quot;")]
  end
  subgraph RS["Resident API"]
    guest_api["Only a member of this flat; pending and not expired<br/><small>POST /visitors/{id}/approve #124; reject</small>"]
  end
  subgraph RA["Resident App"]
    guest_rq["Resident opens the request from the notification<br/><small>GET /resident/visitors/requests/{id}</small>"]
    guest_dc{"Approve or reject?"}
  end
  guest_s --> guest_frm
  guest_frm --> guest_c1
  guest_c1 -->|"no"| guest_e1
  guest_c1 -->|"yes"| guest_ap
  guest_ap -->|"no"| guest_e2
  guest_ap -->|"yes"| guest_v
  guest_v --> guest_nt
  guest_nt --> guest_rq
  guest_nt -->|"waiting"| guest_wt
  guest_rq --> guest_dc
  guest_dc --> guest_api
  guest_api --> guest_upd
  guest_upd --> guest_ci
  guest_ci --> guest_c2
  guest_c2 -->|"no"| guest_e3
  guest_c2 -->|"yes"| guest_in
  guest_in --> guest_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guest_e1,guest_e2,guest_e3 err
  class guest_s,guest_end term
  class guest_c1,guest_ap,guest_dc,guest_c2 dec
```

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

# 11. End-to-end flow diagrams

Each flowchart shows which application performs each step (colour and lane). The same diagrams are available as Mermaid source in `MyEgate_System_Flow_Diagrams.md`.

**Reading the flowcharts.** Each column (lane) is an application or service: Admin Portal, Admin API, Resident App, Resident API, Guard App, Guard API, MongoDB, SMS / push provider, or the society office calling an API directly. Rounded boxes are start and end points, rectangles are steps (with the screen or API underneath), diamonds are checks, cylinders are data written, and red boxes are errors shown to the user.

## 11.1 New society registration

Described in Section 5.1–5.2.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    society_registration_s(["Super Admin opens the Admin Portal"])
    society_registration_otp["Enter mobile number<br/><small>POST /auth/otp/send</small>"]
    society_registration_ver["Enter the code<br/><small>POST /auth/otp/verify (web device)</small>"]
    society_registration_e1["Other users: society workspace if they hold a grant, else ADMIN_ACCESS_REQUIRED"]
    society_registration_form["Society Management → Add Society: identity, address and location, office contact, administrator (optional)<br/><small>Registration.tsx</small>"]
    society_registration_e2["503 SOCIETY_REGISTRATION_PAUSED"]
    society_registration_conf["#quot;Save it anyway as a different society?#quot; → resubmit with allowDuplicate"]
    society_registration_end(["Society saved: response { id, code, name, status, version, invitation }; next: structure"])
  end
  subgraph AA["Admin API"]
    society_registration_ch["Create OTP challenge; send code"]
    society_registration_sa{"Platform Super Admin? (PORTAL_PLATFORM_ADMIN_IDS or platformRoles)"}
    society_registration_pause{"Registration paused by platform setting?<br/><small>POST /super-admin/societies</small>"}
    society_registration_dup{"Likely duplicate (same name or registration number, same place)?"}
    society_registration_val["Resolve location (LOCATION_INCOMPLETE); code MYE-…; ACTIVE, or INACTIVE if activation is required"]
    society_registration_adm{"Administrator block filled in?"}
  end
  subgraph DB["MongoDB (shared)"]
    society_registration_save[("societies + societysettings saved; audit society.created")]
    society_registration_grant[("AdminGrant SOCIETY_ADMIN (PENDING or APPROVED)")]
  end
  subgraph EX["SMS / push provider"]
    society_registration_sms["SMS provider delivers the 6-digit code"]
    society_registration_inv["Invitation SMS (MSG91 template): SENT / FAILED / NOT_CONFIGURED"]
  end
  society_registration_s --> society_registration_otp
  society_registration_otp --> society_registration_ch
  society_registration_ch --> society_registration_sms
  society_registration_sms --> society_registration_ver
  society_registration_ver --> society_registration_sa
  society_registration_sa -->|"no"| society_registration_e1
  society_registration_sa -->|"yes"| society_registration_form
  society_registration_form -->|"submit"| society_registration_pause
  society_registration_pause -->|"yes"| society_registration_e2
  society_registration_pause -->|"no"| society_registration_dup
  society_registration_dup -->|"yes"| society_registration_conf
  society_registration_conf -->|"confirmed"| society_registration_val
  society_registration_dup -->|"no"| society_registration_val
  society_registration_val --> society_registration_save
  society_registration_save --> society_registration_adm
  society_registration_adm -->|"yes"| society_registration_grant
  society_registration_grant -->|"pending"| society_registration_inv
  society_registration_adm -->|"no"| society_registration_end
  society_registration_grant --> society_registration_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class society_registration_e1,society_registration_e2 err
  class society_registration_s,society_registration_end term
  class society_registration_sa,society_registration_pause,society_registration_dup,society_registration_adm dec
```

## 11.2 Society structure set-up (blocks, floors, flats, gates)

Described in Section 5.3.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    structure_setup_s(["Super Admin or Society Admin opens the society profile → Blocks and Flats tab"])
    structure_setup_e1["ADMIN_ACCESS_REQUIRED"]
    structure_setup_blk["Add blocks / wings: blockName, blockCode, totalFloors<br/><small>POST …/records/blocks</small>"]
    structure_setup_flr["Add floors: blockId, floorNumber (−10 to 100), label<br/><small>POST …/records/floors</small>"]
    structure_setup_flt["Add flats: blockId, floorNumber, flatNumber, flatType<br/><small>POST …/records/flats</small>"]
    structure_setup_e2["INVALID_FLOOR / INVALID_BLOCK"]
    structure_setup_gate["Add gates (name, ENTRY / EXIT / BOTH), parking slots, amenities, emergency contacts<br/><small>POST …/records/gates #124; parking #124; amenities #124; emergency</small>"]
    structure_setup_del["Delete = deactivate (status INACTIVE); records still in use cannot be deactivated"]
    structure_setup_end(["Residents can pick block and flat; guards can be authorized for gates"])
  end
  subgraph AA["Admin API"]
    structure_setup_who{"Super Admin, or Society Admin of the active society?"}
    structure_setup_chk{"Floor exists in an active block?"}
  end
  subgraph DB["MongoDB (shared)"]
    structure_setup_db1[("blocks, floors, flats saved (unique codes and numbers)")]
    structure_setup_db2[("gates, parkingslots, amenities, emergencycontacts")]
  end
  structure_setup_s --> structure_setup_who
  structure_setup_who -->|"no"| structure_setup_e1
  structure_setup_who -->|"yes"| structure_setup_blk
  structure_setup_blk --> structure_setup_flr
  structure_setup_flr --> structure_setup_flt
  structure_setup_flt --> structure_setup_chk
  structure_setup_chk -->|"no"| structure_setup_e2
  structure_setup_chk -->|"yes"| structure_setup_db1
  structure_setup_db1 --> structure_setup_gate
  structure_setup_gate --> structure_setup_db2
  structure_setup_gate --> structure_setup_del
  structure_setup_del --> structure_setup_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class structure_setup_e1,structure_setup_e2 err
  class structure_setup_s,structure_setup_end term
  class structure_setup_who,structure_setup_chk dec
```

## 11.3 Society Admin creation and activation

Described in Section 5.4.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    society_admin_s(["Super Admin: Society Administrators, or society profile → Administrators"])
    society_admin_frm["Mobile number (required), name, e-mail, designation; status APPROVED or PENDING<br/><small>POST /super-admin/societies/{id}/admins</small>"]
    society_admin_e1["VERIFICATION_REQUIRED: #quot;Only verified active accounts can be approved immediately#quot;"]
    society_admin_in["The administrator signs in to the Admin Portal with their own mobile OTP"]
    society_admin_sel["Several: choose a society (requiresSocietySelection)<br/><small>POST /auth/switch-society</small>"]
    society_admin_end(["Society office workspace for the active society"])
  end
  subgraph AA["Admin API"]
    society_admin_st{"Status APPROVED?"}
    society_admin_ver{"Existing active account with a verified mobile?"}
    society_admin_acc["acceptInvitations: PENDING grants and committee invitations of ACTIVE societies → APPROVED"]
    society_admin_cnt{"How many active societies?"}
  end
  subgraph DB["MongoDB (shared)"]
    society_admin_pend[("Account by mobile if new (no password); AdminGrant PENDING")]
    society_admin_ok[("AdminGrant SOCIETY_ADMIN APPROVED (active at once)")]
  end
  subgraph EX["SMS / push provider"]
    society_admin_sms["Invitation SMS (MSG91 template, when configured)"]
  end
  society_admin_s --> society_admin_frm
  society_admin_frm --> society_admin_st
  society_admin_st -->|"yes"| society_admin_ver
  society_admin_st -->|"no (PENDING)"| society_admin_pend
  society_admin_ver -->|"no"| society_admin_e1
  society_admin_ver -->|"yes"| society_admin_ok
  society_admin_pend --> society_admin_sms
  society_admin_ok --> society_admin_in
  society_admin_sms --> society_admin_in
  society_admin_in --> society_admin_acc
  society_admin_acc --> society_admin_cnt
  society_admin_cnt -->|"several"| society_admin_sel
  society_admin_cnt -->|"one"| society_admin_end
  society_admin_sel --> society_admin_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class society_admin_e1 err
  class society_admin_s,society_admin_end term
  class society_admin_st,society_admin_ver,society_admin_cnt dec
```

## 11.4 Guard registration and login

Described in Section 6. The office steps exist only as API endpoints: no Admin Portal screen registers guards, authorizes gates or schedules shifts.

```mermaid
flowchart TD
  subgraph OF["Society office (API only)"]
    guard_s(["Office user with security:manage"])
    guard_reg["Enrol guard: fullName, countryCode, mobileNumber, gates<br/><small>POST /admin/security/guards</small>"]
    guard_asg["Authorize gates and primary gate<br/><small>POST /admin/security/guards/{id}/assignments</small>"]
    guard_sh["Schedule shifts (MORNING, AFTERNOON, NIGHT, OVERNIGHT, CUSTOM)<br/><small>POST /admin/security/shifts[/weekly]</small>"]
    guard_code["Admin Portal → Security Guards → credential access: 12-character activation code (24 h default)<br/><small>POST /admin/users/{id}/credential-codes</small>"]
  end
  subgraph AA["Admin API"]
    guard_chk["Checks: not yourself, account active, not already a guard (GUARD_EXISTS)"]
  end
  subgraph DB["MongoDB (shared)"]
    guard_db1[("users (created if new, no password); securityguards ACTIVE; guardassignments if gates sent")]
    guard_db2[("guardassignments, guardshifts")]
  end
  subgraph GS["Guard API"]
    guard_elg["Eligibility: ACCOUNT_SUSPENDED → GUARD_NOT_AUTHORIZED → SOCIETY_UNAVAILABLE / GUARD_INACTIVE → GUARD_ASSIGNMENT_REQUIRED"]
    guard_ok{"Eligible?"}
    guard_ses["Session (channel guard): tokens, guard, assignment(s), nextAction"]
    guard_duty["Duty status: ON_DUTY only during a scheduled shift (± 30 min) at an authorized gate<br/><small>GET /guard/duty-status</small>"]
  end
  subgraph GA["Guard App"]
    guard_open["Guard opens the Guard App"]
    guard_how{"First-time sign-in method?"}
    guard_otp["First-time sign-in: mobile → SMS code<br/><small>POST /guard/auth/send-otp → verify-otp</small>"]
    guard_act["Activate with office code: mobile, code, new password<br/><small>POST /guard/auth/activate</small>"]
    guard_err["Sign-in refused with the code and message"]
    guard_set["After OTP: guard-setup → create password, optional MPIN"]
    guard_end(["Dashboard: gate operations while on duty; otherwise GUARD_SHIFT_REQUIRED"])
  end
  guard_s --> guard_reg
  guard_reg --> guard_chk
  guard_chk --> guard_db1
  guard_db1 --> guard_asg
  guard_asg --> guard_sh
  guard_sh --> guard_db2
  guard_db2 --> guard_open
  guard_open --> guard_how
  guard_how -->|"SMS OTP"| guard_otp
  guard_how -->|"office code"| guard_code
  guard_code --> guard_act
  guard_otp --> guard_elg
  guard_act --> guard_elg
  guard_elg --> guard_ok
  guard_ok -->|"no"| guard_err
  guard_ok -->|"yes"| guard_ses
  guard_ses --> guard_set
  guard_set --> guard_duty
  guard_duty --> guard_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guard_err err
  class guard_s,guard_end term
  class guard_how,guard_ok dec
```

## 11.5 Resident registration and membership request

Described in Section 7.2.

```mermaid
flowchart TD
  subgraph RA["Resident App"]
    resident_registration_s(["Resident App → Register"])
    resident_registration_mob["Enter mobile number<br/><small>POST /auth/otp/send</small>"]
    resident_registration_ver["Enter the 6-digit code<br/><small>POST /auth/otp/verify</small>"]
    resident_registration_e1["Guard: #quot;Use the separate MyEgate Guard app…#quot;; password set: USE_CREDENTIALS"]
    resident_registration_loc["Choose country → state → city<br/><small>GET /resident-onboarding/countries, /states, /cities</small>"]
    resident_registration_soc["Search the society (ACTIVE, registration open)<br/><small>GET /resident-onboarding/societies</small>"]
    resident_registration_flt["Select block → flat<br/><small>GET /onboarding/societies/{id}/blocks, /onboarding/blocks/{id}/flats</small>"]
    resident_registration_sub["Owner or Tenant → review → submit<br/><small>POST /resident-onboarding/requests</small>"]
    resident_registration_e2["ALREADY_MEMBER / ALREADY_REQUESTED / REQUEST_ALREADY_OPEN"]
    resident_registration_end(["Join status screen: waiting for the society office"])
  end
  subgraph RS["Resident API"]
    resident_registration_ch["Create OTP challenge (Redis); send code"]
    resident_registration_who{"Guard account, or password already set?"}
    resident_registration_dup{"Already a member, already requested, or a request open?"}
  end
  subgraph DB["MongoDB (shared)"]
    resident_registration_usr[("users record created on first verification (isNewUser)")]
    resident_registration_mem[("societymemberships PENDING, reference MEG-XXXX-XXXX, source SELF_ONBOARDING")]
    resident_registration_ntf[("Notification RESIDENT_REQUEST_SUBMITTED to every approved Society Admin")]
  end
  subgraph EX["SMS / push provider"]
    resident_registration_sms["SMS provider delivers the code"]
  end
  resident_registration_s --> resident_registration_mob
  resident_registration_mob --> resident_registration_ch
  resident_registration_ch --> resident_registration_sms
  resident_registration_sms --> resident_registration_ver
  resident_registration_ver --> resident_registration_who
  resident_registration_who -->|"yes"| resident_registration_e1
  resident_registration_who -->|"no"| resident_registration_usr
  resident_registration_usr --> resident_registration_loc
  resident_registration_loc --> resident_registration_soc
  resident_registration_soc --> resident_registration_flt
  resident_registration_flt --> resident_registration_sub
  resident_registration_sub --> resident_registration_dup
  resident_registration_dup -->|"yes"| resident_registration_e2
  resident_registration_dup -->|"no"| resident_registration_mem
  resident_registration_mem --> resident_registration_ntf
  resident_registration_ntf --> resident_registration_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class resident_registration_e1,resident_registration_e2 err
  class resident_registration_s,resident_registration_end term
  class resident_registration_who,resident_registration_dup dec
```

## 11.6 Membership approval by the society office

Described in Section 7.3–7.4.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    membership_approval_s(["Society office: Residents → Resident Requests"])
    membership_approval_lst["List open requests; open the detail (flat, existing owners and tenants, history)<br/><small>GET /admin/resident-onboarding/requests</small>"]
    membership_approval_dec{"Approve, reject or request information?"}
    membership_approval_fo["FLAT_HAS_OWNER: confirm another owner, or approve as tenant"]
  end
  subgraph AA["Admin API"]
    membership_approval_chk["Checks: SOCIETY_ADMIN role + permission, SELF_REVIEW, INVALID_STATUS, FLAT_INACTIVE, REQUEST_CHANGED"]
    membership_approval_own{"Approving an OWNER for a flat that already has one?"}
  end
  subgraph DB["MongoDB (shared)"]
    membership_approval_rej[("REJECTED with reason, or NEEDS_INFORMATION with the office message; resident notified")]
    membership_approval_app[("APPROVED as OWNER or TENANT; move-in date today; notification MEMBERSHIP_APPROVED")]
  end
  subgraph RA["Resident App"]
    membership_approval_reply["Resident replies (back to PENDING) or withdraws<br/><small>POST …/provide-information, …/cancel</small>"]
    membership_approval_nt["#quot;Your request for … is approved. Open MyEgate to complete your profile.#quot;"]
    membership_approval_cp["Complete profile: full name (required), e-mail<br/><small>POST /resident-onboarding/complete-profile</small>"]
    membership_approval_pw["Create password (optional username), optional MPIN<br/><small>POST /resident/auth/set-password</small>"]
    membership_approval_end(["Home: society features of the approved flat"])
  end
  membership_approval_s --> membership_approval_lst
  membership_approval_lst --> membership_approval_dec
  membership_approval_dec --> membership_approval_chk
  membership_approval_chk -->|"approve"| membership_approval_own
  membership_approval_chk -->|"reject / ask"| membership_approval_rej
  membership_approval_own -->|"yes"| membership_approval_fo
  membership_approval_own -->|"no"| membership_approval_app
  membership_approval_fo -->|"confirmAdditionalOwner"| membership_approval_app
  membership_approval_rej --> membership_approval_reply
  membership_approval_reply -->|"reply re-queues"| membership_approval_lst
  membership_approval_app --> membership_approval_nt
  membership_approval_nt --> membership_approval_cp
  membership_approval_cp --> membership_approval_pw
  membership_approval_pw --> membership_approval_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class membership_approval_fo err
  class membership_approval_s,membership_approval_end term
  class membership_approval_dec,membership_approval_own dec
```

## 11.7 Resident login

Described in Section 7.7.

```mermaid
flowchart TD
  subgraph RA["Resident App"]
    resident_login_s(["Resident opens the Resident App → Login"])
    resident_login_m{"Sign-in method"}
    resident_login_pw["Mobile or username + password<br/><small>POST /resident/auth/login</small>"]
    resident_login_mp["MPIN on a trusted device<br/><small>POST /auth/login/mpin</small>"]
    resident_login_ac["Office-created account: Activate (SMS or office code)<br/><small>POST /auth/activate</small>"]
    resident_login_e1["Refused: TOO_MANY_ATTEMPTS, MPIN_LOCKED, ACCOUNT_SUSPENDED, LOGIN_METHOD_DISABLED, …"]
    resident_login_cp["COMPLETE_PROFILE"]
    resident_login_sel["SELECT_SOCIETY / SELECT_MEMBERSHIP"]
    resident_login_pa["PENDING_APPROVAL → join status"]
    resident_login_end(["DASHBOARD: Home of the active society"])
  end
  subgraph RS["Resident API"]
    resident_login_chk{"Credentials valid, not locked, account active?"}
    resident_login_nx{"Account view: nextAction"}
    resident_login_rf["Access token refresh; revoked or expired session → SESSION_EXPIRED<br/><small>POST /resident/auth/refresh</small>"]
  end
  subgraph DB["MongoDB (shared)"]
    resident_login_ses[("sessions: new session (channel mobile) with the active membership")]
  end
  resident_login_s --> resident_login_m
  resident_login_m --> resident_login_pw
  resident_login_m --> resident_login_mp
  resident_login_m --> resident_login_ac
  resident_login_pw --> resident_login_chk
  resident_login_mp --> resident_login_chk
  resident_login_ac --> resident_login_chk
  resident_login_chk -->|"no"| resident_login_e1
  resident_login_chk -->|"yes"| resident_login_ses
  resident_login_ses --> resident_login_nx
  resident_login_nx --> resident_login_cp
  resident_login_nx --> resident_login_sel
  resident_login_nx --> resident_login_pa
  resident_login_cp --> resident_login_end
  resident_login_sel --> resident_login_end
  resident_login_end -->|"while signed in"| resident_login_rf
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class resident_login_e1 err
  class resident_login_s,resident_login_end term
  class resident_login_m,resident_login_chk,resident_login_nx dec
```

## 11.8 Switch society

Described in Section 8.1.

```mermaid
flowchart TD
  subgraph RA["Resident App"]
    switch_society_s(["Profile → Switch Society"])
    switch_society_lst["List my homes<br/><small>GET /resident/auth/my-societies</small>"]
    switch_society_ch["Choose a home with canSwitch: true<br/><small>POST /resident/auth/switch-society { societyId, membershipId? }</small>"]
    switch_society_e1["MEMBERSHIP_NOT_APPROVED; SESSION_EXPIRED"]
    switch_society_e2["409 SELECT_MEMBERSHIP: #quot;Select one of your flats in this society#quot;"]
    switch_society_end(["Same token now resolves to the new home; app reloads dashboard, visitors, notices…"])
  end
  subgraph RS["Resident API"]
    switch_society_q["Caller's memberships, usable first: canSwitch, unavailableReason"]
    switch_society_ok{"Own, APPROVED, current membership; session live?"}
    switch_society_sev{"Several flats in this society and no membershipId?"}
  end
  subgraph DB["MongoDB (shared)"]
    switch_society_db[("societymemberships, societies, blocks, flats")]
    switch_society_upd[("sessions.activeMembershipId updated; audit resident.society_switched")]
  end
  switch_society_s --> switch_society_lst
  switch_society_lst --> switch_society_q
  switch_society_q --> switch_society_db
  switch_society_lst --> switch_society_ch
  switch_society_ch --> switch_society_ok
  switch_society_ok -->|"no"| switch_society_e1
  switch_society_ok -->|"yes"| switch_society_sev
  switch_society_sev -->|"yes"| switch_society_e2
  switch_society_e2 -->|"choose flat"| switch_society_ch
  switch_society_sev -->|"no"| switch_society_upd
  switch_society_upd --> switch_society_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class switch_society_e1,switch_society_e2 err
  class switch_society_s,switch_society_end term
  class switch_society_ok,switch_society_sev dec
```

## 11.9 Guest approval and check-in

Described in Section 10.1.

```mermaid
flowchart TD
  subgraph GA["Guard App"]
    guest_s(["Guard on duty → New Guest Entry (or Delivery, Cab, Service Provider)"])
    guest_frm["Flat, name, purpose, category, mobile, vehicle; request approval<br/><small>POST /guard/visitors</small>"]
    guest_e1["GUARD_SHIFT_REQUIRED / GATE_NOT_ASSIGNED / DUPLICATE_ENTRY"]
    guest_e2["NO_APPROVER: #quot;Nobody in this flat may approve visitors…#quot;"]
    guest_wt["While waiting: resend (new window, max 5), escalate after 120 s (office + supervisor notified; never approves), cancel"]
    guest_ci["Guard taps Check in<br/><small>POST /guard/visitors/{id}/check-in</small>"]
    guest_e3["APPROVAL_PENDING / APPROVAL_EXPIRED / VISITOR_REJECTED"]
    guest_end(["Visitor inside (see Guest check-out)"])
  end
  subgraph GS["Guard API"]
    guest_c1{"On duty at an authorized gate; no open entry?"}
    guest_ap{"Flat has an approver (approved household member)?"}
    guest_nt["In-app notification + Expo push to approvers; real-time event to flat and gate"]
    guest_c2{"APPROVED by a resident within the approval window?"}
  end
  subgraph DB["MongoDB (shared)"]
    guest_v[("visitors PENDING; approvalExpiresAt = now + 15 min")]
    guest_upd[("visitors APPROVED or REJECTED; events visitor:approved / visitor:rejected")]
    guest_in[("CHECKED_IN: gate and guard recorded; residents notified #quot;Visitor entered#quot;")]
  end
  subgraph RS["Resident API"]
    guest_api["Only a member of this flat; pending and not expired<br/><small>POST /visitors/{id}/approve #124; reject</small>"]
  end
  subgraph RA["Resident App"]
    guest_rq["Resident opens the request from the notification<br/><small>GET /resident/visitors/requests/{id}</small>"]
    guest_dc{"Approve or reject?"}
  end
  guest_s --> guest_frm
  guest_frm --> guest_c1
  guest_c1 -->|"no"| guest_e1
  guest_c1 -->|"yes"| guest_ap
  guest_ap -->|"no"| guest_e2
  guest_ap -->|"yes"| guest_v
  guest_v --> guest_nt
  guest_nt --> guest_rq
  guest_nt -->|"waiting"| guest_wt
  guest_rq --> guest_dc
  guest_dc --> guest_api
  guest_api --> guest_upd
  guest_upd --> guest_ci
  guest_ci --> guest_c2
  guest_c2 -->|"no"| guest_e3
  guest_c2 -->|"yes"| guest_in
  guest_in --> guest_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guest_e1,guest_e2,guest_e3 err
  class guest_s,guest_end term
  class guest_c1,guest_ap,guest_dc,guest_c2 dec
```

## 11.10 Guest check-out

Described in Section 10.1.

```mermaid
flowchart TD
  subgraph GA["Guard App"]
    guest_checkout_s(["Visitor is CHECKED_IN"])
    guest_checkout_ov["Overstay Visitors: inside longer than overstayMinutes (default 240); list only<br/><small>GET /guard/visitors/overstay</small>"]
    guest_checkout_pcc["Guard acknowledges the pre check-out (visit status unchanged)<br/><small>POST /guard/visitors/{id}/pre-checkout/confirm</small>"]
    guest_checkout_co["Guest Check-out: select the visitor<br/><small>POST /guard/visitors/{id}/check-out</small>"]
    guest_checkout_e["NOT_CHECKED_IN / ALREADY_CHECKED_OUT"]
    guest_checkout_end(["Visit closed"])
  end
  subgraph GS["Guard API"]
    guest_checkout_c{"Visitor inside (CHECKED_IN)?"}
  end
  subgraph DB["MongoDB (shared)"]
    guest_checkout_db[("CHECKED_OUT: exit gate and duration; timeline event")]
  end
  subgraph RS["Resident API"]
  end
  subgraph RA["Resident App"]
    guest_checkout_pc["Optional: resident announces the expected departure (pre check-out)<br/><small>POST /resident/visitors/visits/{id}/pre-checkout</small>"]
    guest_checkout_his["Resident history: My visits<br/><small>GET /resident/visitors/visits</small>"]
  end
  guest_checkout_s --> guest_checkout_ov
  guest_checkout_s --> guest_checkout_pc
  guest_checkout_pc --> guest_checkout_pcc
  guest_checkout_ov --> guest_checkout_co
  guest_checkout_pcc --> guest_checkout_co
  guest_checkout_co --> guest_checkout_c
  guest_checkout_c -->|"no"| guest_checkout_e
  guest_checkout_c -->|"yes"| guest_checkout_db
  guest_checkout_db --> guest_checkout_end
  guest_checkout_db --> guest_checkout_his
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guest_checkout_e err
  class guest_checkout_s,guest_checkout_end term
  class guest_checkout_c dec
```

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

```mermaid
erDiagram
  SOCIETIES ||--|| SOCIETYSETTINGS : has
  SOCIETIES ||--o{ BLOCKS : has
  BLOCKS ||--o{ FLOORS : has
  BLOCKS ||--o{ FLATS : "has (by floorNumber)"
  SOCIETIES ||--o{ GATES : has
  FLATS ||--o{ SOCIETYMEMBERSHIPS : "occupied through"
  USERS ||--o{ SOCIETYMEMBERSHIPS : holds
  USERS ||--o{ ADMINGRANTS : holds
  SOCIETIES ||--o{ ADMINGRANTS : grants
  USERS ||--o{ SECURITYGUARDS : "is a guard via"
  SOCIETIES ||--o{ SECURITYGUARDS : employs
  SECURITYGUARDS ||--o{ GUARDASSIGNMENTS : "authorized by"
  SECURITYGUARDS ||--o{ GUARDSHIFTS : scheduled
  GATES ||--o{ GUARDSHIFTS : at
  FLATS ||--o{ VISITORS : visited
  GATES ||--o{ VISITORS : "entered at"
  USERS ||--o{ SESSIONS : "signed in"
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ CREDENTIALCODES : "issued to"
```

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

