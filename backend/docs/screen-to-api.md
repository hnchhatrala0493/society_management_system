# MyEgate screen-to-API mapping

The router lives in `app/src/app`. `VisitProvider` is the demo data source. Onboarding uses AsyncStorage for its completion flag. The provider holds seeded visits, demo sign-in, a profile, a visitor draft and read alerts. Its AsyncStorage path stores demo data. Startup runs local onboarding detection and the 8–10 second branded animation. The dashboard integration adds an HTTP client, native SecureStore session persistence, OTP entry and startup session restoration. The app is an Expo SDK 58 project with Expo Router, a mix of JSX and TypeScript, camera and file pickers, and local QR generation.

| Route or form | Current behavior | Backend mapping and phase |
| --- | --- | --- |
| `/`, `/welcome`, root layout | Branded startup, walkthrough and retry, local completion flag | Health/readiness in 1. Config, version and session-aware bootstrap in 3. Wiring and device smoke tests in 5. |
| `/login` | Phone input with country selector and local demo entry | OTP send, verify and resend, native secure storage, and session restore are wired. Approval is handled by the society office. |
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
