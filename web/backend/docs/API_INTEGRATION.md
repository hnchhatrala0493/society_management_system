# Administrator portal data audit

The existing portal is already API-backed in normal mode. The offline demo is the only source of fictional business data. It supplies a name, society, flat, six KPIs, visitor series and records for residents, notices, maintenance, deliveries and events. Static labels, route IDs, role definitions and style tokens describe the interface and stay in source.

| Screen | Existing endpoints and collections | Integration gap |
| --- | --- | --- |
| Sign-in, account, sessions | Shared OTP and rotating sessions; users, sessions, admin grants | Remove offline entry; preserve OTP |
| Society selection and navbar | Admin bootstrap and assigned societies; societies, grants, sessions, notifications | Store the selected society with the portal session |
| Overview | Dashboard summary and activity APIs; shared memberships, users, flats, visitors, deliveries, maintenance requests, notices, events, bookings, vehicles, notifications | Canonical overview endpoint with session scope, actual check-in timestamps, report dates and expanded statistics |
| Visitor chart | Visitor activity using the visitor collection | Reporting presets and true check-in aggregation while preserving the legacy shape |
| Resident, visitor, delivery, maintenance, notice and event workspaces | Permission-filtered read sections from the same aggregate | Management forms and lifecycle APIs are outside this phase |
| Amenities and parking | Count workspaces backed by bookings and vehicles | Management forms and lifecycle APIs are outside this phase |
| Activity and notifications | Shared notifications; dashboard status summaries | Durable historical activity requires recorded events, which are absent |
| Search | Permission-filtered navigation links | Record search requires tenant-scoped queries and projections |
| Billing, staff, floors, guards and audit history | No existing management screen or authoritative billing, guard, floor or audit collection in use | Implement with their corresponding workflow phases |

The shared mobile API holds resident profiles, memberships and dashboard projections. Several operational mobile screens remain demo or placeholder flows. Shared collection names alone cannot synchronize workflows that do not yet write records. No Expo UI changes are part of this implementation.

A runtime check found no `web/backend/.env` in this workspace. Integration testing uses disposable MongoDB and Redis services instead of the configured remote mobile URI.

## Phase 2 delivery

| Feature | Live contract |
| --- | --- |
| Session and header | Bootstrap returns the signed-in administrator, grants, active society, role, permissions, enabled modules and unread count. Society switching persists a revalidated selection on the existing web session. Single assignments are selected automatically until an explicit selection is stored. |
| Dashboard | GET /api/v1/admin/dashboard/overview uses the session society and accepts startDate and endDate or a period. Existing dashboard and summary routes retain their previous response and metric semantics. |
| Reporting | Visitor activity, resident growth and delivery trends accept today, last7, last30, thisMonth, lastMonth or custom. Custom ranges are inclusive and capped at 93 days. Occupancy and maintenance summary are current snapshots. |
| Search | GET /api/v1/admin/search?q=keyword returns up to five permitted results per category. The portal debounces input and links to the existing authorized read workspaces. |
| Activity | GET /api/v1/admin/activities returns actual stored timestamps for resident approval, visitor check-in, delivery logging, maintenance creation and notice publication. Actor IDs appear only when recorded. Historic transitions without stored timestamps require a future event source. |
| Notifications | The existing list, unread count and read actions are reused. DELETE /api/v1/admin/notifications/:id removes only a notification owned by the authenticated user in the authorized society. |

The live overview counts distinct active resident users, current approved owner and tenant memberships, active flats, approved occupancy, and actual check-ins using checkedInAt. Legacy records lacking a check-in time are excluded from check-in totals. Bookings use their start timestamp within the reporting window and the existing PENDING and APPROVED statuses. Resident growth counts recorded membership approval timestamps. Delivery trends use recorded creation dates. Changes are null when there is no previous-period denominator. January-to-December calendar dates are interpreted in the society timezone, while MongoDB stores UTC instants.

Pending resident approvals come from the existing PENDING membership queue. Billing summaries depend on an authoritative billing module that is not present. Admin activity history for updates, checkout, delivery collection and role changes depends on later lifecycle and audit events. Real-time subscriptions and management mutations remain in their workflow phases.

### Files and models

- Added web/backend/src/database.ts and search.ts. The connection helper reuses Mongoose with bounded pooling and leaves startup validation, readiness and graceful shutdown in place.
- Updated administrator app, access, dashboard routes, services and models. Added a canonical SecurityGuard collection for the active staff metric.
- Added an optional adminActiveSocietyId to the shared Session model. Added visitor check-in and membership approval indexes to the shared models. Existing records need no rewrite. Auth channel and mobile API responses are preserved.
- Removed web/src/DemoPortal.tsx and the demo login and rendering branches. Updated portal bootstrap, account state, dashboard, visitor chart, navbar search and notifications without changing the portal theme or Expo UI.
- Updated OpenAPI, Postman, router tests and integration tests. No new dependencies were installed.

### Verification

The portal passed seven frontend tests, three API foundation tests and seven API integration tests. The shared resident backend passed all nineteen tests. Both backend builds, the frontend production build and all three lint runs passed. The compiled portal was checked for demo identifiers and sample dashboard strings. The database-dependent checks ran on disposable MongoDB and Redis. Live SMS and the deployment database remain unverified because the portal environment is absent.
