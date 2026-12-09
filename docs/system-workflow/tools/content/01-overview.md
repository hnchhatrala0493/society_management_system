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

{{pagebreak}}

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

{{pagebreak}}

# 3. Platform architecture overview

{{arch}}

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

{{pagebreak}}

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

{{screens}}
