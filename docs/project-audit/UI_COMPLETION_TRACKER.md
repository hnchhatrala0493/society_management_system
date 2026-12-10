# UI Completion Tracker

**Measured:** 10 December 2026. **UI %** = modules whose screen exists, calls the live API (no placeholder and no sample data in signed-in use) and passes type-check, lint and a production build or export, divided by all modules of the app.

**Device verification is a separate column and is 0 for every module.** No screen was tapped on a real phone (QA-01 is blocked on devices). The Admin Web pages built today were type-checked, linted, built and unit-tested with Vitest, but not opened in a browser.

| App | Screens built and wired | UI % | Static checks today |
|---|---|---|---|
| Resident App | 29/31 | 93.5% | `tsc` pass · `expo lint` pass · Android export pass (4.8 MB) · 9/9 unit tests |
| Guard App | 25/26 | 96.2% | `tsc` pass · `expo lint` pass · Android export pass (3.2 MB) |
| Admin Web | 30/32 | 93.8% | `tsc` pass · ESLint pass · `vite build` pass · Vitest 42/42 |
| Landing Page | 2/2 | 100% | `tsc` + `vite build` + SEO pass · Vitest 19/19 · no lint script |

## Screens added or changed in this phase

| App | Screen | File | Data source |
|---|---|---|---|
| Resident | Deliveries (At the gate, Collected, Returned) and parcel details | `app/src/serviceScreens.tsx`, `app/src/app/resident/deliveries/` | `/resident/deliveries` |
| Resident | Helpdesk list, Raise a Complaint, Complaint (timeline, comment, reopen, close) | `serviceScreens.tsx`, `app/src/app/resident/helpdesk/` | `/resident/complaints` |
| Resident | Contact Security (call, email, gates on duty, alert the guards) | `serviceScreens.tsx`, `app/src/app/resident/security.tsx` | `/resident/security-contacts`, `/resident/security-alerts` |
| Resident | Visitor Pass (`/pass`) | `serviceScreens.tsx`, `app/src/app/pass.jsx` | `/resident/visitors/invitations?status=UPCOMING` |
| Resident | Home → Recent activity | `app/src/resident.jsx` | `recentActivity` of `/dashboard/resident` |
| Resident | Delete Account (request, withdraw) | `serviceScreens.tsx`, `app/src/app/resident/delete-account.tsx`, linked from Profile | `/profile/deletion-request` |
| Resident | Removed dead "unavailable" configuration for deliveries, daily help, helpdesk, security, notifications and pass | `app/src/resident.jsx` | — |
| Guard | Gate Reports (Today, Yesterday, My shifts) under More → Duty management | `guard-app/src/guard/live-reports.tsx`, `workspace.tsx` | `/guard/reports/daily`, `/guard/reports/shift-summary` |
| Admin Web | Helpdesk Complaints section (filters, counts, drawer with timeline, status, priority, assignee, note) on Maintenance | `web/src/dashboard/ServiceDesk.tsx`, `Dashboard.tsx` | `/admin/complaints*` |
| Admin Web | Row action "Update" on the Maintenance Register and "Hand over" on the Delivery Register | `ServiceDesk.tsx`, `OperationalRecords.tsx` | `/admin/maintenance/requests/{id}/status`, `/admin/deliveries/{id}/handover` |

Actions appear only when the session has the permission (`maintenance:manage`, `deliveries:manage`). The Admin API checks the permission again on every request.

## Module-wise UI status

### Resident App — UI 29/31

| Module | Screen built and wired (static checks) | API | Device-verified | Status |
|---|---|---|---|---|
| Mobile OTP sign-in | Yes | Yes | No | NEEDS TESTING |
| Username or mobile + password sign-in | Yes | Yes | No | COMPLETED |
| MPIN and biometric unlock | Yes | Yes | No | BLOCKED |
| Session refresh and logout | Yes | Yes | No | COMPLETED |
| Join society and approval status | Yes | Yes | No | COMPLETED |
| Society switching | Yes | Yes | No | COMPLETED |
| Dashboard | Yes | Yes | No | COMPLETED |
| Profile | Yes | Yes | No | COMPLETED |
| Account deletion | Yes | Yes | No | IN PROGRESS |
| Family members | Yes | Yes | No | COMPLETED |
| Vehicles | Yes | Yes | No | COMPLETED |
| Parking, violations and EV charging | Yes | Yes | No | COMPLETED |
| Visitor invitations and QR pass | Yes | Yes | No | NEEDS TESTING |
| Walk-in approval | Yes | Yes | No | BLOCKED |
| Pre-checkout | Yes | Yes | No | COMPLETED |
| Visitor Pass page (/pass) | Yes | Yes | No | COMPLETED |
| Notices | Yes | Yes | No | COMPLETED |
| Maintenance invoices | Yes | Yes | No | COMPLETED |
| Online payment | No | No | No | BLOCKED |
| Events and RSVP | Yes | Yes | No | COMPLETED |
| Amenities and bookings | Yes | Yes | No | COMPLETED |
| Society Settings (Society Admin) | Yes | Yes | No | COMPLETED |
| Services directory | Yes | Yes | No | COMPLETED |
| Deliveries | Yes | Yes | No | COMPLETED |
| Repair requests | Yes | Yes | No | COMPLETED |
| Complaints / Helpdesk | Yes | Yes | No | COMPLETED |
| Daily Help | Yes | Yes | No | COMPLETED |
| Contact Security | Yes | Yes | No | COMPLETED |
| Notifications list | Yes | Yes | No | COMPLETED |
| Push notifications | Yes | Yes | No | BLOCKED |
| Documents | No | No | No | PENDING |

### Guard App — UI 25/26

| Module | Screen built and wired (static checks) | API | Device-verified | Status |
|---|---|---|---|---|
| OTP sign-in | Yes | Yes | No | BLOCKED |
| Password and MPIN sign-in | Yes | Yes | No | BLOCKED |
| Profile | Yes | Yes | No | COMPLETED |
| Active society and assignment | Yes | Yes | No | COMPLETED |
| Gate assignment | Yes | Yes | No | COMPLETED |
| Shifts and attendance | Yes | Yes | No | COMPLETED |
| Off-duty screen | Yes | Yes | No | COMPLETED |
| Dashboard | Yes | Yes | No | COMPLETED |
| Expected visitors | Yes | Yes | No | COMPLETED |
| QR scanner | Yes | Yes | No | NEEDS TESTING |
| QR validation | Yes | Yes | No | COMPLETED |
| Visitor check-in and check-out | Yes | Yes | No | COMPLETED |
| Manual entry | Yes | Yes | No | COMPLETED |
| Walk-in approval request | Yes | Yes | No | COMPLETED |
| Walk-in guest photo | Yes | Yes | No | COMPLETED |
| Vehicle entry, exit and search | Yes | Yes | No | COMPLETED |
| Parking verification and violations | Yes | Yes | No | NEEDS TESTING |
| Event token check-in | Yes | Yes | No | COMPLETED |
| Parcels | Yes | Yes | No | COMPLETED |
| Domestic staff | Yes | Yes | No | COMPLETED |
| Incidents and shift handover | Yes | Yes | No | COMPLETED |
| Notifications | Yes | Yes | No | BLOCKED |
| Visitor history | Yes | Yes | No | COMPLETED |
| Reports | Yes | Yes | No | COMPLETED |
| Offline use and sync | No | Yes | No | PENDING |
| Live updates | Yes | Yes | No | NEEDS TESTING |

### Admin Web — UI 30/32

| Module | Screen built and wired (static checks) | API | Device-verified | Status |
|---|---|---|---|---|
| Administrator sign-in | Yes | Yes | No | BLOCKED |
| Super Admin dashboard | Yes | Yes | No | COMPLETED |
| Societies and registration | Yes | Yes | No | COMPLETED |
| Administrators, users and roles | Yes | Yes | No | COMPLETED |
| Audit logs | Yes | Yes | No | COMPLETED |
| Platform settings | Yes | Yes | No | COMPLETED |
| Country, state, city, PIN code | Yes | Yes | No | COMPLETED |
| Demo requests | Yes | Yes | No | COMPLETED |
| Super Admin reports | No | No | No | PENDING |
| Society Admin dashboard | Yes | Yes | No | COMPLETED |
| Society profile and setup | Yes | Yes | No | COMPLETED |
| Committee | Yes | Yes | No | COMPLETED |
| Society Settings | Yes | Yes | No | COMPLETED |
| Residents and join requests | Yes | Yes | No | COMPLETED |
| Login access (credential codes) | Yes | Yes | No | COMPLETED |
| Blocks, floors and flats | Yes | Yes | No | COMPLETED |
| Family management | No | No | No | PENDING |
| Gates | Yes | Yes | No | COMPLETED |
| Guards | Yes | Yes | No | COMPLETED |
| Guard shifts and attendance | Yes | Yes | No | COMPLETED |
| Vehicles and parking | Yes | Yes | No | COMPLETED |
| Visitors and register + CSV | Yes | Yes | No | COMPLETED |
| Deliveries | Yes | Yes | No | COMPLETED |
| Maintenance requests | Yes | Yes | No | COMPLETED |
| Maintenance billing | Yes | Yes | No | COMPLETED |
| Events, RSVP and token reports | Yes | Yes | No | COMPLETED |
| Amenities and booking approval | Yes | Yes | No | COMPLETED |
| Notices | Yes | Yes | No | COMPLETED |
| Service directory | Yes | Yes | No | COMPLETED |
| Complaints | Yes | Yes | No | COMPLETED |
| Notifications | Yes | Yes | No | COMPLETED |
| Society reports | Yes | Yes | No | IN PROGRESS |

### Landing page — UI 2/2

| Module | Screen built and wired (static checks) | API | Device-verified | Status |
|---|---|---|---|---|
| Marketing site and demo form | Yes | Yes | No | COMPLETED |
| Brochure request | Yes | No | No | IN PROGRESS |


## Screens still missing (kept in the denominator)

| App | Module | Why |
|---|---|---|
| Resident | Online payment | No payment gateway decided (PAY-01) |
| Resident | Documents | No resident documents API or screen |
| Guard | Offline use and sync | No offline queue in the app; the `/guard/sync/*` API exists and is tested |
| Admin Web | Super Admin reports | No dedicated report pages |
| Admin Web | Family management | No admin view of family members |
