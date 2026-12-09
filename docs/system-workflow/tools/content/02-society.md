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

{{screenshot:landingPage/super-admin-preview.png|Super Admin dashboard (product preview image from the repository, development data)}}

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

{{diagram:structure}}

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

{{screenshot:landingPage/admin-preview.png|Society office workspace (product preview image from the repository, development data)}}
