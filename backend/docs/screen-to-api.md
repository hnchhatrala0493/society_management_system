# MyEgate screen-to-API mapping

The router lives in `app/src/app`. `VisitProvider` is the demo data source. Onboarding uses AsyncStorage for its completion flag. The provider holds seeded visits, demo sign-in, a profile, a visitor draft and read alerts. Its AsyncStorage path stores demo data. Startup runs local onboarding detection and the 8–10 second branded animation. The dashboard integration adds an HTTP client, native SecureStore session persistence, OTP entry and startup session restoration. The app is an Expo SDK 58 project with Expo Router, a mix of JSX and TypeScript, camera and file pickers, and local QR generation.

| Route or form | Current behavior | Backend mapping and phase |
| --- | --- | --- |
| `/`, `/welcome`, root layout | Branded startup, walkthrough and retry, local completion flag | Health/readiness in 1. Config, version and session-aware bootstrap in 3. Wiring and device smoke tests in 5. |
| `/login` | Mobile + Password and Username + Password tabs (country selector, default +91), MPIN on trusted phones, Forgot Password, Activate account | `POST /resident/auth/login`, `/resident/auth/refresh` and `/resident/auth/logout`. Tokens are kept in SecureStore. See [Resident App authentication](RESIDENT_AUTH.md). |
| `/forgot-password` | Mobile number, then SMS code, then new password, then back to `/login` | `/resident/auth/forgot-password`, `/forgot-password/verify-otp` and `/reset-password`. An office code is the fallback. |
| `/activate`, `/setup-credentials` | OTP verification of the registered number, then password and optional username | `/auth/otp/send`, `/auth/otp/verify`, then `/resident/auth/set-password` |
| `/home` | Resident dashboard with verified resident, selected flat and notification badge | Dashboard, profile, unread count and membership switching are wired. |
| `/invite` | Residential guest form with mode, type, contact, date, time, vehicle and note. Legacy code/scanner component is also present in source. | Visitor invitations and server-generated gate passes in 3. |
| `/visitors`, `/my-visits`, resident visitors | Visitor list and status tabs | Tenant-scoped visitor list, status actions and pagination in 3. |
| `/pass`, `/submitted` | Resident pass placeholder, legacy submission entry point | Server-issued expiring pass, verification and visit details in 3. |
| `/[step]` | Redirects to residential invite. Source retains company, host, business purpose, schedule, visitor contact, photo/document and review forms. | Wire the residential flow only. Residential document upload is a later restricted file service. |
| Resident deliveries, daily help, family, vehicles | Resident module cards, empty states and demo actions | Deliveries and family in 4. Worker attendance, vehicles and parking are outside the core release. |
| `/notices`, resident notices | Notice category tabs | Society/block notices and read status in 4. |
| Resident maintenance | Category, title, description and priority request form, request history surface | Requests and lifecycle actions in 4. |
| Resident amenities, helpdesk, contact security | Booking/support/contact entry points and availability placeholders | Gates in 3. Bookings, support and emergency contacts are outside the core release. |
| `/notifications`, resident notifications | Notification filters and demo read state | Notifications, devices for push, preferences and read status in 4. Phase 1 links device metadata to each OTP session. |
| `/profile` | Demo account details and logout, links to household modules | Profile read/update and sign-out are wired for an API session. |
| Billing, polls, events and platform administration | No dedicated screen in the current router | Platform authorization starts in 2. Billing, polls, and events are outside the core release. |

The API-connected dashboard uses dashboard data from the signed-in resident. Demo routes are available in unconfigured builds.

## Phase 2 APIs (implemented 2026-12-03, not yet wired into screens)

The current router has no onboarding screens past `/login` and no mobile admin screens. These APIs are ready for them. No existing screen was redesigned.

| Flow step or screen | API | Notes |
| --- | --- | --- |
| After OTP verify, `nextAction: COMPLETE_PROFILE` | `PATCH /profile/complete` | Name required, email optional. |
| Profile photo on `/profile` | `POST /profile/avatar` (raw JPEG/PNG/WebP up to 512 KB), `DELETE /profile/avatar`, `GET /avatars/:id` | Image bytes are checked. Fetch with the bearer header (`Image source={{ uri, headers }}`). |
| `SELECT_SOCIETY` | `GET /societies/search?q=` | Returns name, city, state and logo only. Hides inactive societies and closed registration. |
| Select block or wing | `GET /onboarding/societies/:id/blocks` | |
| `SELECT_FLAT` (client-side step) | `GET /onboarding/blocks/:id/flats` | Flat numbers only. No occupancy or resident data. |
| Owner or tenant, then submit | `POST /residents/join-request` | Up to 3 open requests per user. A previously rejected or cancelled request is reopened. |
| `PENDING_APPROVAL` | `GET /residents/join-requests/me`, `POST /residents/join-requests/:id/cancel` | |
| Approval reaches the device | In-app `Notification` of type `MEMBERSHIP_APPROVED` | Push and Socket.IO `membership:approved` come in Phase 4. |
| Society admin on mobile (future) | `/residents/join-requests[/:id/approve or reject]`, `/residents`, `/residents/:id[/status or move-out]`, `/societies/:id[/settings or summary]`, `/blocks`, `/floors`, `/flats[/:id/members]`, `/roles`, `/permissions`, `/users/:id/roles` | The Admin Portal (`web/`) keeps its own `/admin/*` routes over the same records. |

## Phase 3 APIs (implemented 2026-12-03, not yet wired into screens)

No existing screen was redesigned. The screens below keep their layout; Phase 5 swaps their `VisitProvider` demo data for these calls.

| Screen | API | Notes |
| --- | --- | --- |
| Splash and startup | `GET /app/config`, `GET /app/version?current=` (public), then `GET /app/bootstrap` | Bootstrap returns profile, `nextAction`, active society and flat, roles, permissions, enabled modules, guard assignments and unread count in one call. |
| Resident dashboard | `GET /dashboard/resident`, `/dashboard/recent-activity?before=`, `/dashboard/pending-actions` | The dashboard keeps its earlier fields and adds `pendingVisitors`, `expectedVisitors`, `latestNotices`, `activeMaintenanceRequests`, `pendingDeliveries` and `recentActivity`. |
| `/invite` | `POST /visitors/invitations`, `PATCH` and `POST /:id/cancel` | Flat and society come from the active membership and are never accepted from the client. Types: ONE_TIME, PRE_APPROVED and SERVICE_PROVIDER (up to 24 h), and FREQUENT (up to 30 days, 30 uses by default). Mobile numbers can be national (`98765…`) or `+91…`. |
| Invite pass and QR | `POST /visitors/invitations/:id/pass`, `GET /:id/pass`, `POST /:id/revoke-pass` | The QR holds only a random 256-bit token: no name, number or flat. Issuing a new pass revokes the previous one. |
| `/visitors`, `/my-visits` | `GET /visitors/invitations?status=`, `GET /visitors/history?status=&from=&to=`, `GET /visitors/pending`, `GET /visitors/:id` | Cursor pagination with `before` and `limit`. |
| Approval prompt | `POST /visitors/:id/approve`, `POST /visitors/:id/reject` | Only approved members of the visitor's flat can decide; society staff cannot. |
| Guard gate entry | `POST /visitors/entry-request` (idempotent per `submissionId`), `POST /visitors/:id/check-in` and `check-out` | Requires a current gate shift. Errors: 409 `DUPLICATE_ENTRY`, `ALREADY_CHECKED_IN`, `ALREADY_CHECKED_OUT`, `NOT_APPROVED`, `NOT_INSIDE`; 403 `GUARD_ASSIGNMENT_REQUIRED`. |
| Guard QR scanner | `POST /visitors/pass/verify`, `POST /visitors/pass/redeem` (idempotent per `clientRequestId`) | Errors: `PASS_INVALID`, `PASS_REVOKED`, `PASS_EXPIRED`, `PASS_NOT_YET_VALID`, `PASS_ALREADY_USED`, `PASS_RESIDENT_UNAUTHORIZED`. |
| Guard home | `GET /security/dashboard`, `/security/expected-visitors`, `/security/pending-approvals`, `/security/entry-logs`, `POST /security/select-assignment` | Guards on shift omit `societyId`. Supervisors and admins pass it. Guest numbers are masked for the gate. |
| Society admin (future mobile screens) | `POST/GET /gates`, `PATCH /gates/:id`, `POST/GET /guards`, `PATCH /guards/:id`, `POST /guards/:id/assign-gate` | Guards are enrolled by mobile number and then sign in with their own OTP. Shifts last at most 24 h and cannot overlap. Deactivating a guard or gate cancels future shifts. |
