# Module completion report

MyEgate Society Management System · audit of 2026-12-10

Statuses: **Completed** = API and screen exist and automated tests cover the workflow. **Partial** = built, but part of it is missing or not yet verified (for example a new screen not yet exercised in a browser or on a phone). **Pending** = not built. **Blocked** = built, but cannot run until an external setting or credential is supplied.

The list starts from the 91 modules of the 7 December audit (docs/project-audit/MyEgate_Audit_Data.json). Five modules named in the audit brief but missing from that list were added. Statuses changed today are marked with ★.

| Status | Modules |
|---|---:|
| Completed | 60 |
| Partial | 14 |
| Pending | 16 |
| Blocked | 6 |
| **Total** | **96** |

| Application | Completed | Partial | Pending | Blocked |
|---|---:|---:|---:|---:|
| Resident App | 17 | 6 | 7 | 1 |
| Guard App | 16 | 4 | 2 | 4 |
| Admin Web | 25 | 4 | 4 | 1 |
| Landing page | 1 | 0 | 1 | 0 |
| Super Admin | 0 | 0 | 2 | 0 |
| All apps | 1 | 0 | 0 | 0 |

## Resident App

| Module | Status | Notes |
|---|---|---|
| Mobile OTP sign-in | Partial | Real SMS delivery and a phone run were not tested |
| Username or mobile + password sign-in | Completed | Account takeover SEC-02 is in the Admin code path that issues activation codes |
| MPIN and biometric unlock | Blocked | AUTH_MPIN_ENABLED is off in the current backend/.env; biometrics need a phone |
| Session refresh and logout | Completed |  |
| Join society and approval status | Completed |  |
| Society switching | Completed |  |
| Dashboard | Partial | "Recent activity" always shows "Activity unavailable" |
| Profile | Completed |  |
| Account deletion | Pending | No deletion endpoint or screen; app stores normally require one |
| Family members | Completed |  |
| Vehicles | Completed |  |
| Parking, violations and EV charging | Completed |  |
| Visitor invitations and QR pass | Partial | Scanning a pass shown on one phone with another was not tested |
| Walk-in approval | Partial | No push registration in the app, so a resident is not alerted while it is closed; databases differ (DEP-01) |
| Pre-checkout | Completed |  |
| Visitor Pass page (/pass) | Pending | Shows "unavailable"; invitation QR works elsewhere, so connect or remove |
| Notices | Completed |  |
| Maintenance invoices | Completed | Online payment is listed separately |
| Online payment | Pending | No payment gateway in the code; the office records payments |
| Events and RSVP | Completed |  |
| Amenities and bookings | Completed |  |
| Society Settings (Society Admin) | Completed | Logo is a link, not an upload |
| Services directory | Completed |  |
| Deliveries | Pending | Shows "unavailable" |
| Repair requests | Partial ★ | API built and tested 2026-12-10 (3 specs); app screen built, type-checked and linted, not device-tested |
| Complaints / Helpdesk | Pending | No complaint API; plan-only schema exists |
| Daily Help | Completed ★ | Stale in 7 Dec audit: /resident/daily-help API and screens exist; daily-help spec passes |
| Contact Security | Pending |  |
| Notifications list | Completed |  |
| Push notifications | Partial ★ | Token registration in app/src/push.ts; needs a device and the Firebase file to verify |
| Documents | Pending | No resident documents screen |

## Guard App

| Module | Status | Notes |
|---|---|---|
| OTP sign-in | Blocked | Fixed development OTP in guard-app/backend/.env is now refused on a network-reachable server with Atlas (SEC-03); switch to OTP_MODE=live with Fast2SMS, then test on a phone |
| Password and MPIN sign-in | Blocked | Password works; MPIN is off in guard-app/backend/.env |
| Profile | Completed |  |
| Active society and assignment | Completed |  |
| Gate assignment | Blocked | Admin Web screen to assign gates built today (ADM-01); needs an end-to-end run: admin assigns, guard signs in |
| Shifts and attendance | Blocked | Admin Web shift screen built today (ADM-01); needs an end-to-end run on a phone |
| Off-duty screen | Completed |  |
| Dashboard | Completed |  |
| Expected visitors | Completed |  |
| QR scanner | Partial | Camera scanning needs a phone |
| QR validation | Completed |  |
| Visitor check-in and check-out | Completed |  |
| Manual entry | Completed |  |
| Walk-in approval request | Completed | Depends on residents being alerted (MOB-02) |
| Walk-in guest photo | Completed ★ | guest-entry.tsx uploads to /guard/uploads/visitor-photo; upload API covered by Guard Jest |
| Vehicle entry, exit and search | Completed |  |
| Parking verification and violations | Partial | Photo capture needs a phone |
| Event token check-in | Completed |  |
| Parcels | Completed | No matching resident screen |
| Domestic staff | Completed |  |
| Incidents and shift handover | Completed |  |
| Notifications | Partial | List works; no push registration |
| Visitor history | Completed |  |
| Reports | Pending | No call to /reports found in the app |
| Offline use and sync | Pending | No call to /sync found in the app |
| Live updates | Partial | Socket with 30-second polling fallback; needs a phone and network-loss test |

## Admin Web

| Module | Status | Notes |
|---|---|---|
| Administrator sign-in | Blocked | Admin API refuses to start with web/backend/.env: two Fast2SMS settings are missing |
| Super Admin dashboard | Completed |  |
| Societies and registration | Completed |  |
| Administrators, users and roles | Completed | 36 Admin operations are missing from OpenAPI, incl. role routes |
| Audit logs | Completed |  |
| Platform settings | Completed |  |
| Country, state, city, PIN code | Completed |  |
| Demo requests | Completed |  |
| Super Admin reports | Pending | No dedicated reports |
| Society Admin dashboard | Completed |  |
| Society profile and setup | Completed |  |
| Committee | Completed |  |
| Society Settings | Completed |  |
| Residents and join requests | Completed | See SEC-02 for the account-code flaw |
| Login access (credential codes) | Completed ★ | SEC-02 fixed 2026-12-10; regression spec passes |
| Blocks, floors and flats | Completed |  |
| Family management | Pending | No admin view of family members found |
| Gates | Completed |  |
| Guards | Completed ★ | Security Guards page built 2026-12-10: add (with username), assign gates, activate/deactivate, login access. API specs pass; checked in Chrome against a local database |
| Guard shifts and attendance | Completed ★ | Shifts tab built 2026-12-10: list with attendance, add, weekly schedule, cancel. API specs pass; adding a shift and the past-shift error checked in Chrome |
| Vehicles and parking | Completed |  |
| Visitors and register + CSV | Completed |  |
| Deliveries | Partial | No status change from the register |
| Maintenance requests | Partial | No assign or close action on the register |
| Maintenance billing | Completed | Payments recorded by hand |
| Events, RSVP and token reports | Completed |  |
| Amenities and booking approval | Completed |  |
| Notices | Completed |  |
| Service directory | Completed |  |
| Complaints | Pending |  |
| Notifications | Completed |  |
| Society reports | Partial | Analytics and visitor CSV only; no financial export found |
| Expenses | Pending ★ | No expense API or screen |
| Emergency contacts | Partial ★ | Setup resource in Society Setup; no dedicated test |

## Landing page

| Module | Status | Notes |
|---|---|---|
| Marketing site and demo form | Completed |  |
| Brochure request | Pending | The page calls /api/public/brochure-*, which no API provides |

## Super Admin

| Module | Status | Notes |
|---|---|---|
| Subscriptions and plans | Pending ★ | Only planned collections in web/backend/src/database-plan/schemas.ts; no API or screen |
| Platform payment management | Pending ★ | No payment gateway or platform billing API |

## All apps

| Module | Status | Notes |
|---|---|---|
| Maintenance mode | Completed ★ | backend tests/maintenance-mode.spec.cjs (11 tests) passes; guard and resident apps react to it |

