# Integration Tracker

**Measured:** 10 December 2026. A module is **COMPLETED** only when its screen is wired to the live API, the API is covered by passing automated tests, and nothing in the workflow is blocked. Partial work counts as zero; no module was removed from the count.

| App | Completed modules | Integration % | PDF baseline |
|---|---|---|---|
| Resident App | 23/31 | 74.2% | 16/31 |
| Guard App | 19/26 | 73.1% | 15/26 |
| Admin Web | 28/32 | 87.5% | 22/32 |
| Landing Page | 1/2 | 50% | 1/2 |
| **Total** | **71/91** | **78.0%** | **54/91 (59%)** |

Status counts today: COMPLETED 71 · BLOCKED 8 · NEEDS TESTING 5 · IN PROGRESS 3 · PENDING 4 · FAILED 0.

## Cross-application workflows verified by automated tests

| Workflow | Apps and services | Test |
|---|---|---|
| Resident raises a complaint → office progresses it → resident is notified, then reopens or closes | Resident App → Resident API → shared `complaints` → Admin API → Admin Web | `backend/tests/resident-services.spec.cjs`, `web/backend/tests/service-desk-admin.spec.cjs` |
| Guard receives a parcel → resident sees it at the gate → office hands it over → resident notified | Guard API → shared `deliveries` → Resident API / Admin API | `resident-services.spec.cjs`, `service-desk-admin.spec.cjs` |
| Resident raises a repair request → office assigns, resolves or closes it → resident notified | Resident API → shared `maintenancerequests` → Admin API | `maintenance-requests.spec.cjs`, `service-desk-admin.spec.cjs` |
| Resident alerts security → only on-duty guards of that society are notified | Resident API → `notifications` (app `guard`) | `resident-services.spec.cjs` |
| Any `notify()` → Expo push to signed-in devices of the right app; dead tokens revoked; retry job on 5xx | Resident and Admin APIs → `devicetokens`, `backgroundjobs` → Guard API retry worker | `backend/tests/push.spec.cjs` |
| Guest QR pre-approval → guard validates, approves or refuses → resident notified | Resident App → Resident API → Guard API → Guard App | `guard-app/backend/tests/e2e/visitor-management.spec.cjs` (earlier phase) |

Cross-society checks run in the same specs: a resident of another society or flat gets 404, an admin of another society gets 404, and a role without `*:manage` gets 403.

## Module-wise status (API / UI / Integration / Tests)

### Resident App — Integration 23/31

| Module | API | UI | Integration | Tests | Status (was) | Evidence / blocker |
|---|---|---|---|---|---|---|
| Mobile OTP sign-in | Yes | Yes | No | API tests pass | **NEEDS TESTING** | Real SMS and a phone run not done (QA-01, DEP-02) |
| Username or mobile + password sign-in | Yes | Yes | Yes | API tests pass | **COMPLETED** | Account takeover SEC-02 is in the Admin code path that issues activation codes |
| MPIN and biometric unlock | Yes | Yes | No | API tests pass | **BLOCKED** | AUTH_MPIN_ENABLED defaults to false; owner decision. Biometrics need a phone |
| Session refresh and logout | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Join society and approval status | Yes | Yes | Yes | API tests pass (10) | **COMPLETED** |  |
| Society switching | Yes | Yes | Yes | API tests pass, incl. refusal cases | **COMPLETED** |  |
| Dashboard | Yes | Yes | Yes | API tests pass; app type-check, lint and export | **COMPLETED** (IN PROGRESS) | Recent activity now reads recentActivity (resident.jsx) |
| Profile | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Account deletion | Yes | Yes | No | resident-services.spec (request, duplicate, withdraw, nothing deleted) | **IN PROGRESS** (PENDING) | Request flow done. Erasure policy = owner decision, so nothing is deleted |
| Family members | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Vehicles | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Parking, violations and EV charging | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Visitor invitations and QR pass | Yes | Yes | No | Cross-service tests pass | **NEEDS TESTING** | Phone-to-phone scan not tested (QA-01) |
| Walk-in approval | Yes | Yes | No | Cross-service and push.spec pass | **BLOCKED** (IN PROGRESS) | Server push done and tested; app needs an EAS projectId (owner: eas init) and a device |
| Pre-checkout | Yes | Yes | Yes | Cross-service tests (no endpoint-path match found in Resident API tests) | **COMPLETED** |  |
| Visitor Pass page (/pass) | Yes | Yes | Yes | Invitation API tests pass; type-check, lint and export | **COMPLETED** (PENDING) | Lists UPCOMING invitations with a QR and opens the pass |
| Notices | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Maintenance invoices | Yes | Yes | Yes | API tests pass | **COMPLETED** | Online payment is listed separately |
| Online payment | No | No | No | None | **BLOCKED** (PENDING) | PAY-01: no gateway chosen (owner decision) |
| Events and RSVP | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Amenities and bookings | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Society Settings (Society Admin) | Yes | Yes | Yes | 16 API tests pass | **COMPLETED** | Logo is a link, not an upload |
| Services directory | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Deliveries | Yes | Yes | Yes | resident-services.spec | **COMPLETED** (PENDING) | serviceScreens.tsx DeliveriesScreen and ParcelScreen |
| Repair requests | Yes | Yes | Yes | maintenance-requests.spec | **COMPLETED** (PENDING) | Form submits to /resident/maintenance-requests (earlier phase) |
| Complaints / Helpdesk | Yes | Yes | Yes | resident-services.spec + service-desk-admin.spec | **COMPLETED** (PENDING) | List, raise and detail (timeline, comment, reopen, close) |
| Daily Help | Yes | Yes | Yes | daily-help.spec + app unit tests | **COMPLETED** (PENDING) | app/resident/daily-help/* (earlier phase) |
| Contact Security | Yes | Yes | Yes | resident-services.spec | **COMPLETED** (PENDING) | Call buttons, gates on duty, alert to guards |
| Notifications list | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Push notifications | Yes | Yes | No | push.spec (5) | **BLOCKED** (PENDING) | Server sending done; app registration exists; EAS projectId and EXPO_ACCESS_TOKEN needed, plus a device |
| Documents | No | No | No | None | **PENDING** | No resident documents API or screen |

### Guard App — Integration 19/26

| Module | API | UI | Integration | Tests | Status (was) | Evidence / blocker |
|---|---|---|---|---|---|---|
| OTP sign-in | Yes | Yes | No | API tests pass | **BLOCKED** | Real SMS provider not configured; local .env uses a fixed dev OTP (SEC-03 refuses non-loopback) |
| Password and MPIN sign-in | Yes | Yes | No | API tests pass | **BLOCKED** | Password works; MPIN switched off (owner decision) |
| Profile | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Active society and assignment | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Gate assignment | Yes | Yes | Yes | guard-management.spec + Guard API tests | **COMPLETED** (BLOCKED) | Admin Web Security Guards page now creates assignments (ADM-01 closed) |
| Shifts and attendance | Yes | Yes | Yes | Guard 236/236 incl. QA-04 time-of-day fix | **COMPLETED** (BLOCKED) | Admin Web roster and weekly schedule exist |
| Off-duty screen | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Dashboard | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Expected visitors | Yes | Yes | Yes | API and cross-service tests pass | **COMPLETED** |  |
| QR scanner | Yes | Yes | No | Server side only | **NEEDS TESTING** | Camera scanning needs a phone |
| QR validation | Yes | Yes | Yes | API and cross-service tests pass | **COMPLETED** |  |
| Visitor check-in and check-out | Yes | Yes | Yes | Cross-service tests pass | **COMPLETED** |  |
| Manual entry | Yes | Yes | Yes | Cross-service tests pass | **COMPLETED** |  |
| Walk-in approval request | Yes | Yes | Yes | Cross-service tests pass | **COMPLETED** | Depends on residents being alerted (MOB-02) |
| Walk-in guest photo | Yes | Yes | Yes | Upload API tested | **COMPLETED** (PENDING) | guest-entry.tsx calls /guard/uploads/visitor-photo |
| Vehicle entry, exit and search | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Parking verification and violations | Yes | Yes | No | API tests pass (verify-tag and violations untested) | **NEEDS TESTING** | Photo capture needs a phone |
| Event token check-in | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Parcels | Yes | Yes | Yes | API tests pass | **COMPLETED** | No matching resident screen |
| Domestic staff | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Incidents and shift handover | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Notifications | Yes | Yes | No | API tests pass | **BLOCKED** (IN PROGRESS) | Push registration exists (usePushNotifications); EAS projectId needed |
| Visitor history | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Reports | Yes | Yes | Yes | coverage.test (field shape) + operations.test | **COMPLETED** (PENDING) | New Gate Reports screen (live-reports.tsx) |
| Offline use and sync | Yes | No | No | Sync API tested | **PENDING** | App has no offline queue; /guard/sync/* unused |
| Live updates | Yes | Yes | No | Not tested here | **NEEDS TESTING** | Needs a phone and a network-loss test |

### Admin Web — Integration 28/32

| Module | API | UI | Integration | Tests | Status (was) | Evidence / blocker |
|---|---|---|---|---|---|---|
| Administrator sign-in | Yes | Yes | No | API tests pass | **BLOCKED** | DEP-02: Admin API refuses to start without the Fast2SMS DLT IDs |
| Super Admin dashboard | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Societies and registration | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Administrators, users and roles | Yes | Yes | Yes | API tests pass | **COMPLETED** | 36 Admin operations are missing from OpenAPI, incl. role routes |
| Audit logs | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Platform settings | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Country, state, city, PIN code | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Demo requests | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Super Admin reports | No | No | No | None | **PENDING** | No dedicated reports |
| Society Admin dashboard | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Society profile and setup | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Committee | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Society Settings | Yes | Yes | Yes | API and 4 web unit tests pass | **COMPLETED** |  |
| Residents and join requests | Yes | Yes | Yes | API tests pass | **COMPLETED** | See SEC-02 for the account-code flaw |
| Login access (credential codes) | Yes | Yes | Yes | credential-admin.spec incl. SEC-02 takeover test | **COMPLETED** (FAILED) | SEC-02 fixed (earlier phase) |
| Blocks, floors and flats | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Family management | No | No | No | None | **PENDING** | No admin view of family members |
| Gates | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Guards | Yes | Yes | Yes | guard-management.spec (8) | **COMPLETED** (IN PROGRESS) | Add guard, username, gates, assign |
| Guard shifts and attendance | Yes | Yes | Yes | guard-management.spec (8) | **COMPLETED** (PENDING) | Shifts, weekly schedule, attendance and handover views |
| Vehicles and parking | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Visitors and register + CSV | Yes | Yes | Yes | API tests pass (6) | **COMPLETED** |  |
| Deliveries | Yes | Yes | Yes | service-desk-admin.spec | **COMPLETED** (IN PROGRESS) | Hand-over action (collected or returned) on the register |
| Maintenance requests | Yes | Yes | Yes | service-desk-admin.spec | **COMPLETED** (IN PROGRESS) | Status, assign and note action on the register |
| Maintenance billing | Yes | Yes | Yes | API tests pass | **COMPLETED** | Payments recorded by hand |
| Events, RSVP and token reports | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Amenities and booking approval | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Notices | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Service directory | Yes | Yes | Yes | API tests pass (11) | **COMPLETED** |  |
| Complaints | Yes | Yes | Yes | service-desk-admin.spec | **COMPLETED** (PENDING) | Helpdesk Complaints section on /maintenance (ServiceDesk.tsx) |
| Notifications | Yes | Yes | Yes | API tests pass | **COMPLETED** |  |
| Society reports | Yes | Yes | No | API tests pass | **IN PROGRESS** | Analytics and visitor CSV; no financial export |

### Landing page — Integration 1/2

| Module | API | UI | Integration | Tests | Status (was) | Evidence / blocker |
|---|---|---|---|---|---|---|
| Marketing site and demo form | Yes | Yes | Yes | 19 unit tests pass | **COMPLETED** |  |
| Brochure request | No | Yes | No | brochure-config test; unit tests use a stub | **IN PROGRESS** (PENDING) | Config endpoint only; 4 endpoints wait for the brochure file and email provider |

