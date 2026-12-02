# MyEgate project completion report

Audit date 2026-12-02. Source and offline evidence only.

| Application | Completed | In Progress | Pending | Verified | Remaining criteria | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Admin Web | 25/76 (32.9%) | 18/76 (23.7%) | 33/76 (43.4%) | 0/76 (0.0%) | 51 | Release blocked |
| Admin API | 20/45 (44.4%) | 14/45 (31.1%) | 11/45 (24.4%) | 1/45 (2.2%) | 25 | Release blocked |
| Landing Page | 14/23 (60.9%) | 6/23 (26.1%) | 3/23 (13.0%) | 0/23 (0.0%) | 9 | Release blocked |
| Mobile API | 8/24 (33.3%) | 6/24 (25.0%) | 10/24 (41.7%) | 1/24 (4.2%) | 16 | Release blocked |
| Mobile App | 11/47 (23.4%) | 25/47 (53.2%) | 11/47 (23.4%) | 0/47 (0.0%) | 36 | Release blocked |

The denominator is the acceptance criteria below, weighted equally within each application. C means the scoped functionality exists, I means partial, and P means the business workflow is pending. V means adequate verification for that criterion, P in the verification column means partial evidence, B means blocked and N means untested. Verified counts require both C and V. Deployment and native checks are separate criteria. A prepared schema, draft contract or demo screen earns no credit for its corresponding operational workflow. Rounding can affect percentage sums.

- 301 required explicit operations in the enumerated two-service scope, 155 mounted and 146 absent proposed. Counts use service origin plus method and path. The shared implementation lives in both deployments, and consumer apps add zero duplicate operations. The conditional Admin developer pair and implicit Express HEAD/OPTIONS and Swagger asset handling are excluded.
- 54 connected and 30 unconnected existing screen/workflow entries across the three UI applications in this denominator. Reused pages/dialogs can expose several workflows. Unconnected includes deliberately static pages; it does not by itself indicate a defect. A wired client with incomplete lifecycle still counts as connected.
- 100 collection definitions, 0 physically verified. Physical state remains unknown for all 100, including two excluded inactive definitions. Up to 63 opt-in models may be reviewed later. Canonical and inactive definitions are outside the initialization scope.
- 151 classified automated cases, 128 passed, 0 failed and 23 blocked without execution. The 128 include the prior 114-case baseline plus 14 guard preview cases.

## Verification executed

| Application | Tests passed | Build / types | Lint |
| --- | --- | --- | --- |
| Admin Web | 8 Vitest | TypeScript and Vite passed | Passed |
| Admin API | 67 Jest, including 19 schema and 19 resident guard cases | TypeScript build passed | Passed |
| Landing Page | 18 Vitest | TypeScript, Vite and SEO build passed | Passed via shared ESLint |
| Mobile API | 33 Jest | TypeScript build passed | Passed |
| Mobile App | 2 Node greeting tests | TypeScript no-emit passed | Expo lint passed |

Admin API integration has 13 blocked cases, and Mobile API has 10. Expo Doctor was unavailable locally. No native device, live provider, production endpoint or authenticated browser check was run. Earlier browser/HTTP fixture evidence is cited as partial where applicable. Node VM-module and Mongoose validateSync deprecation warnings did not fail the suites. A tracked Git diff check passed. The limited local secret-pattern scan reported no matching source paths for AWS access-key IDs, PEM private keys, or inline authenticated MongoDB SRV URLs. Env files, dependencies, generated and scratch files were excluded. This was not a full secret-history or advisory scan.

The compiled Express fixtures also confirmed 132 Admin method/path pairs and 23 Mobile operations. No pre-existing project-audit Excel, PDF or HTML reports were found in the repository for the requested updates.

## Acceptance criteria

| App | Module | Unit | Acceptance criterion | Screen or API | Implementation | Verification | API client | Gap / evidence | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WEB | Authentication | screen | OTP login and country code | /login entry via Portal | C | B | Y | Real API client; authenticated browser blocked | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | OTP verification and resend | Login verify state | C | B | Y | Real API and retry UI; provider not exercised | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Active MPIN login | No active route | P | B | N | Local-only MPIN preview excluded from production | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Set and confirm MPIN | No active route | P | B | N | Isolated forms only | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Forgot and reset MPIN | No active route | P | B | N | Synthetic callbacks only | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Change or disable MPIN | No active route | P | B | N | Preview only | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Trusted-browser management | No active route | P | B | N | Preview list and revoke dialog only | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Session management | Account sessions dialog | C | B | Y | Lists and revokes sessions; cross-channel policy review | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Logout and session-expired UI | Portal account menu | C | B | Y | Cookie flow wired | web/src/Login.tsx; web/src/api.ts |
| WEB | Authentication | screen | Account security overview | Profile and sessions views | I | B | Y | No active MPIN status or trusted-browser panel | web/src/Login.tsx; web/src/api.ts |
| WEB | Super Admin | screen | Platform dashboard | /super-admin/dashboard | C | B | Y | Database aggregates wired | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Society list and registration | /super-admin/societies/* | C | B | Y | Search, filters, pagination, registration and status workflows | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Platform user management | /super-admin/users | I | B | Y | Paginated read; no scoped account status workflow | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Society administrator grants | /super-admin/administrators; /super-admin/societies/:id/admins | C | B | Y | Assign/revoke and lists | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Dynamic modules and permission matrix | /super-admin/roles | C | B | Y | Module read and dynamic policy editor | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Custom role creation and assignments | /super-admin/roles | C | B | Y | Versioned writes, user selection, role templates and revision history | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Society module assignment | Society setup/settings | C | B | Y | Existing setup PATCH with platform guard | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Subscription plans | Absent | P | N | N | Schema preparation only | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Society subscriptions | Absent | P | N | N | No UI/API workflow | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Revenue reports | Absent | P | N | N | Reports route reuses operational dashboard | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Book a Demo lead management | /super-admin/demo-requests | C | B | Y | Stats, filters, detail, assignment and notes wired | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Brochure requests administration | Absent | P | N | N | Public form is a separate surface | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Product brochure publication | Absent | P | N | N | No PDF or version management screen | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Product media library | Absent | P | N | N | Branding upload is separate | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Email delivery history | Absent | P | N | N | No brochure provider/queue | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Platform settings and revision history | /super-admin/platform-settings | C | B | Y | Edit, history, rollback, upload and preview | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Feature flag controls | Platform settings features category | C | B | Y | Category write; standalone flag endpoints need not be used | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | System readiness display | Platform settings | C | P | Y | Real /ready client; only unavailable branch verified | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Super Admin | screen | Platform audit log | /super-admin/audit-logs | C | B | Y | Paginated platform projection | web/src/components/SuperAdminLayout.tsx; web/src/components/SocietyRoles.tsx; web/src/components/PlatformSettings.tsx |
| WEB | Society administration | screen | Society dashboard | /dashboard | C | B | Y | Active-society overview and chart wired | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Buildings and blocks | Setup records | C | B | Y | Scoped CRUD and deactivate through shared records API | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Wings | Absent | P | N | N | Prepared wing model only | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Floors | Setup records | C | B | Y | Scoped list, create, edit and deactivate | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Flats | Setup records | C | B | Y | Scoped list, create, edit and deactivate | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Occupancy management | Society detail and residents | I | B | Y | Current membership and summary exist; history lifecycle inactive | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Resident directory and approvals | /residents | C | B | Y | Pagination, resident filters, export and decision actions | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Family members | Absent | P | N | N | Prepared model only | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Committee management | Setup committee | I | B | Y | List, invite and withdraw pending only | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Society users | Society profile and grants | I | B | Y | Membership read and selected platform grant tools; no dedicated tenant user lifecycle | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Society roles and permissions | Super Admin society role editor | C | B | Y | Platform-governed editing; tenant context is separate | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Society administration | screen | Society settings | /society-settings | C | B | Y | Active scope and feature-lock-aware controls | web/src/components/AdminLayout.tsx; web/src/setup/Records.tsx; web/src/setup/SocietySetup.tsx |
| WEB | Visitor and security | screen | Visitors and history | /visitors | I | B | Y | Scoped register only; lifecycle and richer search missing | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Administrator visitor approval | Absent | P | N | N | Resident approval is a different approved capability | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Visitor invitations | Absent | P | N | N | No admin visitor invite workflow | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Visitor passes | Absent | P | N | N | No admin pass validation UI | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Security guards | /guards | I | B | Y | Scoped guard list without full workflow | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Gates | Setup records | C | B | Y | Scoped gate CRUD/deactivation | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Guard shifts | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Guard attendance | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Deliveries | /deliveries | I | B | Y | Register read only | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Domestic staff | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Security incidents | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Vehicles | Dashboard search/count | I | B | Y | No dedicated registry UI | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Visitor and security | screen | Parking | Setup records | I | B | Y | Slot management; assignments missing | web/src/dashboard/OperationalRecords.tsx; web/src/setup/Records.tsx; web/src/components/AdminLayout.tsx |
| WEB | Finance | screen | Maintenance configuration | /maintenance register | I | B | Y | Request register exists; charges and billing settings absent | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Maintenance bills | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Payments | Absent | P | N | N | No collection or reconciliation UI | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Receipts | Absent | P | N | N | No receipt workflow | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Expenses | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Income | Absent | P | N | N | Prepared schema only | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Accounting and ledger | Absent | P | N | N | No posting or reversal UI | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Finance | screen | Financial reports | Absent | P | N | N | No finance reporting surface | web/src/dashboard/OperationalRecords.tsx; web/backend/src/database-plan/schemas.ts |
| WEB | Community and operations | screen | Complaints and helpdesk | Absent | P | N | N | Maintenance register is separate | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Notice board | Dashboard notices | I | B | Y | Published preview only | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Events | Dashboard upcoming events | I | B | Y | Read preview, no lifecycle | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Polls | Absent | P | N | N | Prepared schema only | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Facilities | Setup amenities | I | B | Y | Amenities setup; schedules and booking operations absent | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Facility bookings | Dashboard counts | I | B | Y | No connected booking screen | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Documents | Society setup documents | C | B | Y | Import/list/read/delete wired | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Asset inventory | Absent | P | N | N | Prepared schema only | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Vendors | Absent | P | N | N | Prepared schema only | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Emergency management | Setup emergency contacts | I | B | Y | CRUD contacts; alert response workflow absent | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | AI assistant and knowledge base | Absent | P | N | N | Prepared collections only | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Notifications | Admin layout inbox | C | B | Y | List, mark and delete wired | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Operational reports | /super-admin/reports; dashboard chart | I | B | Y | Summary and charts, no report exports workflow | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| WEB | Community and operations | screen | Profile and account settings | /super-admin/profile; account menu | I | N | Y | Identity and sessions; no comprehensive editable profile | web/src/components/AdminLayout.tsx; web/src/setup/Documents.tsx; web/src/setup/Records.tsx |
| ADMIN | Authentication | feature | OTP send, resend and verification | 3 mounted portal OTP operations | C | P | Y | Provider negative contract tested; persistence blocked | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Authentication | feature | Refresh cookie lifecycle | auth refresh and logout | C | P | Y | Origin gate fixture; production same-site test pending | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Authentication | feature | Web session issuance and revocation | AuthService and portal routes | C | B | Y | Live session and channel policy verification pending | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Authentication | feature | Portal eligibility and active society resolution | access.ts and bootstrap | C | B | Y | Code present; mixed-grant verification blocked | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Authentication | feature | MPIN validation and trusted-browser design | src/mpin only | I | P | N | Crypto and schemas unit-tested; feature disabled | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Authentication | feature | Mounted MPIN enrollment and login | Absent | P | B | N | Eleven prepared contracts but no usable endpoint | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Authentication | feature | Purpose-bound MPIN recovery and revocation | Absent | P | B | N | Redis and provider binding pending | web/backend/src/app.ts; backend/src/auth |
| ADMIN | Platform and tenant APIs | feature | Platform society registration and onboarding | Platform and setup routes | C | B | Y | Scoped service and audit code present | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Society settings and feature locks | Setup and active routes | C | B | Y | Server policy and revisions present | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Property resource APIs | records family | C | B | Y | Tenant and related-block filters; enforcement not runtime-verified | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Occupancy and people lifecycle | Membership and role APIs | I | B | Y | Directory and decisions work in source; wider lifecycle missing | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Society admin grant assignment | Platform grants | C | B | Y | Dedicated reads and mutations | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Platform user account lifecycle | Users list only | I | B | Y | No detail/status management route | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Module and role registry | Role catalog and registry | C | B | Y | Canonical data and setup seeding path | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Role matrix and scoped revisions | Society role router | C | B | Y | Versioned guard and role ceilings | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Fine-grained role and subscription scopes | Tenant checks / prepared scope bindings | I | B | Y | No runtime flat, wing or commercial entitlement enforcement | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Dashboards and scoped search | Dashboard APIs | C | B | Y | Read pipelines and current permissions | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Scoped resident member endpoint consistency | Setup members | I | B | Y | SOURCE CORRECTED — LIVE VERIFICATION PENDING; 19 related offline fixture cases passed | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Visitor, guard and delivery APIs | Read operational registers | I | B | Y | Write lifecycle and workflows missing | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Parking, vehicle and staff APIs | Slot records and search only | I | B | Y | Assignments and staff operations not mounted | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Maintenance API | Read requests and aggregates | I | B | Y | Write lifecycle, bills and finance APIs missing | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Payments, receipts and finance APIs | Absent | P | N | N | Schema definitions only | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Complaints and helpdesk APIs | Absent | P | N | N | No mounted workflow | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Notice, event, facility and polling APIs | Dashboard, amenities | I | B | Y | Read/partial configuration; no community lifecycle | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Document operations | Setup docs router | C | B | Y | Scoped upload/read/delete | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Asset and vendor operations | Absent | P | N | N | Prepared schemas only | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Notification management | Dashboard notifications | C | B | Y | User-owned mark and delete code | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Reporting and exports | Dashboard trends and resident export | I | B | Y | No common reporting and export job APIs | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Audit reads and revision history | Setup/platform/role routes | C | B | Y | Audit coverage and live data blocked | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Platform settings revision API | Settings router | C | B | Y | Validated categories and history | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Platform and tenant APIs | feature | Fine-grained platform settings security | Settings guard | I | B | Y | Coarse platform gating; review required | web/backend/docs/ADMIN_API_INVENTORY.md; API_SECURITY_AUDIT.md |
| ADMIN | Commercial operations | feature | Book a Demo submission and lead persistence | DemoRequest | C | B | Y | Idempotency and data handlers exist; end-to-end blocked | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Commercial operations | feature | Demo assignment, notes and statistics | Demo admin routes | C | B | Y | Live lead and authorization coverage blocked | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Commercial operations | feature | Approved plan catalog and subscription lifecycle | Absent | P | N | N | Prepared models only | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Commercial operations | feature | Brochure public configuration and lead persistence | Absent | P | N | N | Landing client calls unmounted paths | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Commercial operations | feature | PDF, publication and product media APIs | Absent | P | N | N | No generator, renderer or publication handler | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Commercial operations | feature | Email attachments, attempts and delivery webhooks | Absent | P | N | N | No provider delivery workflow | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Commercial operations | feature | AI and vector search APIs | Absent | P | N | N | No authorized retrieval service | web/backend/src/demo-requests.ts; web/backend/docs/API_GAP_ANALYSIS.md |
| ADMIN | Data and operations | feature | Canonical collection registry and compatibility | 35 source models | C | P | N | Offline shared import and schema verified; physical unknown | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| ADMIN | Data and operations | feature | Additive collection plans and initialization tooling | 63 isolated models and guarded CLI | I | P | N | Offline validations pass; no connected run | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| ADMIN | Data and operations | feature | Physical index, migration and seed verification | No live test evidence | P | B | N | Dedicated services required | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| ADMIN | Data and operations | feature | HTTP liveness and OpenAPI JSON | GET /api/v1/health and /api/openapi.json | C | V | N | Fixture 200 for both | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| ADMIN | Data and operations | feature | Dependency readiness and serverless boot | GET /api/v1/ready and app.cjs | C | B | N | Readiness 503 fixture only; real startup blocked | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| ADMIN | Data and operations | feature | Complete and current OpenAPI contract | Swagger and separate audit draft | I | P | N | Direct mounts omitted by current Swagger | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| ADMIN | Data and operations | feature | Distributed abuse limits and defensive controls | Global limiter + OTP protection | I | P | N | Some Redis admission, general limiter process-local | web/backend/docs/DATABASE_TEST_REPORT.md; web/backend/vercel.json; web/backend/src/app.ts |
| LAND | Public routes | screen | Home and product positioning | / | C | P | N | Static editorial content and approved brand assets | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Features page | /features | C | P | N | Static availability descriptions | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Solutions page | /solutions | C | N | N | Static marketing content | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | About page | /about | C | N | N | Static editorial content | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Pricing page | /pricing | I | N | N | Proposed static early-access figures; no approved catalog | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Contact page | /contact | C | N | N | Contact link and working decision path through demo CTA; no independent contact form | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Book a Demo form | /book-demo | C | P | Y | Real API call and validation; fixture persistence only | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Request Brochure form | /request-brochure | I | P | N | Valid fixture flow; public APIs absent | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | AI Assistant information | /ai-assistant | I | N | N | Sample responses; planned capability disclosed | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | FAQ section | /pricing#faq | C | N | N | Static approved-scope FAQ surface | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Privacy Policy page | /privacy-policy | C | N | N | Text present; legal approval not assessed | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Public routes | screen | Terms page | /terms | C | N | N | Text present; legal approval not assessed | landingPage/main.tsx; landingPage/seo.mjs |
| LAND | Presentation and integration | feature | Header, footer and navigation | Public layout | C | P | N | Branded links, menus and accessible skip link present | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Product screenshots | Device previews | C | P | N | Existing assets; prototypes labelled where present | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Product demo video | Video component | I | N | N | Conditional URL; production video configuration unverified | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Live landing settings and public branding integration | platform-config.ts | C | P | Y | Wired with graceful fallback; no live settings data verified | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Brochure persistence, approved versions and download | Public brochure contract | P | B | N | No server routes | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Brochure PDF generation | Absent | P | B | N | No sample production PDF | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Email attachment, retry and lead management | Absent | P | B | N | No provider worker or admin module | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | SEO, Open Graph, sitemap and robots | Compiled SEO outputs | C | P | N | Build present; canonical origin deployment setting unverified | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Consent-aware analytics plumbing | marketing.ts | C | N | N | Optional public endpoint; vendor connection unverified | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Responsive, accessibility and performance sign-off | Public screens | I | P | N | Prior layout coverage scoped to fixtures; accessibility/performance certification absent | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| LAND | Presentation and integration | feature | Production deployment verification | Vite build and route pages | I | B | N | Windows build passes; current live release unverified | landingPage/main.tsx; landingPage/content.ts; landingPage/seo.mjs; landingPage/README.md |
| MAPI | Auth and account | feature | OTP challenge lifecycle | /api/v1/auth/otp/* | C | P | Y | Provisioned accounts only; offline enrollment and suspension tests passed; live Redis and provider blocked | backend/src/app.ts; backend/src/auth/routes.ts; backend/src/auth/service.ts |
| MAPI | Auth and account | feature | Refresh, logout and sessions | /api/v1/auth/* | C | P | Y | Real session handlers; live DB unverified | backend/src/app.ts; backend/src/auth/routes.ts; backend/src/auth/service.ts |
| MAPI | Auth and account | feature | Profile setup and updates | /api/v1/profile | C | P | Y | Owned read and update | backend/src/app.ts; backend/src/auth/routes.ts; backend/src/auth/service.ts |
| MAPI | Auth and account | feature | Membership and flat scope | Resident scope routes | C | B | Y | Server authorization present; isolated success gate blocked | backend/src/app.ts; backend/src/auth/routes.ts; backend/src/auth/service.ts |
| MAPI | Auth and account | feature | Resident dashboard and unread counts | /api/v1/dashboard/resident | C | P | Y | Actual DB aggregation code, no fresh integrated success | backend/src/app.ts; backend/src/auth/routes.ts; backend/src/auth/service.ts |
| MAPI | Auth and account | feature | Device registration lifecycle | Auth session metadata and Device model | I | B | Y | Store metadata; no full push/device management routes | backend/src/app.ts; backend/src/auth/routes.ts; backend/src/auth/service.ts |
| MAPI | Visitor and society operations | feature | Guard dashboard API | Absent | P | N | N | No guard API route | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Visitor approval and rejection mutations | Absent | P | N | N | Read summaries only | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Visitor invitations and QR pass verification | Absent | P | N | N | No secure issue or verify route | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Visitor entry and exit | Absent | P | N | N | No guard lifecycle writes | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Delivery management | Dashboard summary only | I | B | Y | Missing dedicated mobile detail/lifecycle | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Domestic staff API | Absent | P | N | N | No mobile routes | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Vehicles and parking API | Absent | P | N | N | No mobile routes | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Maintenance request context | Dashboard summary only | I | B | Y | No dedicated mobile request creation or bill operations | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Bills, payments and receipts API | Absent | P | N | N | No mobile finance lifecycle routes | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Complaints API | Absent | P | N | N | No mobile complaint routes | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Notices and community events | Resident dashboard summaries | I | B | Y | Dedicated notice/event detail and actions absent | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Facilities and documents API | Absent | P | N | N | No dedicated mobile routes | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | Notification inbox and push | Unread count only | I | B | Y | Device delivery, read markers and inbox missing | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Visitor and society operations | feature | AI assistant and emergency alerts | Absent | P | N | N | No mobile API endpoints | backend/src/resident/routes.ts; backend/src/resident/service.ts |
| MAPI | Operations | feature | HTTP liveness and OpenAPI metadata | Explicit health/docs routes | C | V | N | Foundation fixture covers liveness | backend/src/app.ts; backend/src/data-services.ts; backend/docs/deployment.md |
| MAPI | Operations | feature | Database and Redis readiness | /api/v1/ready | C | B | N | Real pings implemented; success unverified | backend/src/app.ts; backend/src/data-services.ts; backend/docs/deployment.md |
| MAPI | Operations | feature | Serverless app and local listener | src/app.ts and serve.ts | C | P | N | Build, callable export and runtime config unit evidence | backend/src/app.ts; backend/src/data-services.ts; backend/docs/deployment.md |
| MAPI | Operations | feature | Production mobile API verification | Vercel deployment workflow | I | P | N | No current Linux or live dependency evidence | backend/src/app.ts; backend/src/data-services.ts; backend/docs/deployment.md |
| MOB | Common | screen | Splash and startup | / | C | B | N | Expo startup present; no native device evidence | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Onboarding | /welcome | C | B | N | Local onboarding state and navigation | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Mobile login and verification | /login | C | B | Y | Real OTP, resend and verification client | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Society selection | /connect-society; resident membership UI | I | B | Y | Existing membership selection; onboarding request workflow incomplete | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Flat membership switching | /home membership picker | C | B | Y | Real switch-membership endpoint | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Profile | /profile and resident profile | I | B | Y | Resident name update exists; visitor profile state can be local | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Account settings | Profile surface | I | B | N | Limited controls, no complete account settings flow | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Notifications | /notifications | I | B | N | Legacy demo local read tracking; real unread count available on dashboard | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Help and support | /resident/helpdesk | I | N | N | Link and UI surface, no connected case workflow | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Common | screen | Logout and session recovery | Profile/startup | C | B | Y | Real API session path plus separate demo path | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| MOB | Resident | screen | Resident dashboard | /home | C | B | Y | Real scoped dashboard API | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Greeting, resident name and flat number | /home header | C | P | Y | Greeting unit tests passed; account and flat data from API | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Visitor approvals | /visitors and dashboard | I | B | Y | Pending summaries; decision workflow absent | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Visitor history | /my-visits | I | N | N | Local demo history; no real backend lifecycle | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Invite visitor | /invite | I | N | N | Resident form exists, submit disabled | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | QR visitor pass | /pass | I | N | N | Local demo pass preview; no secure backend issuance | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Deliveries | /resident/deliveries | I | B | Y | Dashboard summary informs display; full workflow absent | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Domestic staff | /resident/[module] | I | N | N | UI destination or display only | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Family members | /resident/family | I | N | N | UI destination without persistence | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Vehicles and parking | /resident/[module] | I | N | N | No dedicated live workflows | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Maintenance requests and bills | /resident/maintenance | I | N | N | Form display with submit disabled; no bills integration | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Payments and receipts | Absent | P | N | N | No functional native workflow | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Complaints | /resident/helpdesk | I | N | N | UI only, no API | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Notices and events | /notices; /resident/[module] | I | B | Y | Dashboard summaries plus incomplete detail flows | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Facility booking | /resident/[module] | I | N | N | No live booking service | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Documents | Absent as operational feature | P | N | N | No connected native document workflow | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | AI assistant | /resident/[module] | I | N | N | UI/marketing capability for later work; no live provider | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Resident | screen | Emergency contacts and alert | /resident/[module] | I | N | N | No authenticated alert workflow | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| MOB | Guard | screen | Guard login and role-specific redirect | No verified guard route | P | B | N | Test-only guard OTP preview implemented; eligible shifts and native behavior need live verification | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | Guard dashboard and gate selection | Absent | P | B | N | Test-only assignment/dashboard APIs and mobile screen implemented; native verification and counts pending | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | Guard visitor registration and photo capture | Shared visit demo steps | I | B | N | Camera/visitor UI exists without guard assignment and real persistence | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | Guard check-in and check-out | Absent | P | B | N | No gate-scoped visit mutation | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | Resident approval status and visitor history | Shared demo views | I | B | N | Local workflow only; guard data unverified | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | QR code scanner | /visitors scanner surface | I | B | N | Local lookup; no secure server pass validation | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | Guard delivery, staff and vehicle entry | Absent | P | N | N | No operational integration | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Guard | screen | Shift, attendance and incident workflows | Absent | P | N | N | No guard-native operations | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| MOB | Technical | feature | Expo Router, app state and startup configuration | app/src/app | C | P | N | Build configuration and source exist | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | API client, refresh and native secure storage | services/api.ts | C | B | Y | Transport and token management present; native sign-off blocked | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Camera and QR permissions | Scanner and registration | I | B | N | Native interaction and runtime permission tests blocked | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Location permission and behavior | No approved verified workflow | P | B | N | Native policy/requirement review | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Push notifications | Absent | P | B | N | Push registration/delivery not implemented | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Deep linking | Expo scheme and file routes | I | B | N | Route configuration present; OS/links unverified | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Network errors and loading states | API and dashboards | C | P | N | Source handles loading/error; native behavior pending | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Offline behavior | Local demo/cache paths | I | N | N | No verified offline sync policy | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Icons, splash and Android/iOS configuration | app.json and assets | C | B | N | Configuration present, native build not run | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | EAS release profiles and signing | No eas.json found | P | B | N | Approved profiles, team credentials and signing needed | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| MOB | Technical | feature | Native Android and iOS verification | No device test | P | B | N | Requires toolchains and devices | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |

## Master plan baseline reconciliation

The frozen 215 criteria total 78 completed, 69 in progress and 68 pending. Overall implementation is 36.3% completed, 32.1% in progress and 31.6% pending. Two criteria are fully verified (0.9%). There are 137 remaining criteria. These totals supersede the figures quoted in the master-plan brief. Application-level figures are unchanged. The master workbook, PDF, HTML and JSON were generated during the subsequent Phase 1 planning pass.

## Focused resident guard correction

ADM-SEC-01 SOURCE CORRECTED — LIVE VERIFICATION PENDING. Setup, directory and export select their policy at route registration. The setup route retains the active-society check and setup-admin requirement. Directory retains residents:read and export additionally requires residents:export. The aggregate and count retain the validated society predicate. Platform audit actions are selected by route variant.

19 new Express fixture cases passed. They cover allowed and denied roles, canonical and supported path variants, mixed grants, missing permissions, invalid and foreign IDs, denial before queries, directory and export, pagination, tenant predicates and platform audit labels. Fixtures stub identity, active-society resolution and model I/O. Admin API lint and no-emit TypeScript passed. Four production builds passed. Overall 106 offline tests passed, 0 failed and 23 existing integration cases remain blocked (13 Admin, 10 Mobile).

The affected criterion remains in progress and blocked for live verification. The 215-criterion denominator, 36.3% implementation completion, 0.9% verified and 137 remaining criteria are unchanged.

## MongoDB connection and six-record fixture checkpoint

The test target remained blocked before connection. Both process test variables were unset. The remote SRV test URI in the Admin env file falls outside the existing loopback-only database-plan guard. No collection, index or fixture record was created or verified. Implementation completion remains 36.3% and verified completion remains 0.9%. The two database reports record tooling and remaining prerequisites.

[MongoDB connection report](MONGODB_CONNECTION_TEST_REPORT.md) and [dummy fixture report](DUMMY_DATA_INSERTION_REPORT.md).

## Atlas preflight review

The fixture commands now load the Admin env file with process-variable precedence. The existing loopback guard remains in force. The proposed remote policy is documented in the [MongoDB report](MONGODB_CONNECTION_TEST_REPORT.md). Atlas connectivity, writes, and Redis-dependent integration remain blocked. No acceptance criterion or completion percentage changed.

## Mobile OTP implementation checkpoint

Provisioned-account enforcement passed offline. Sixteen Mobile API and 67 Admin API cases passed in this change. The 114 cumulative offline cases retain evidence from previously verified applications. Guard integration and native OTP remain blocked or pending. The frozen 215 criteria remain unchanged at 36.3% implemented and 0.9% verified. See the [mobile OTP result](../../backend/docs/MOBILE_AUTH_TEST_REPORT.md).

The Mobile API suite subsequently passed 19 cases, with three additional mocked membership cases. The implementation and verification percentages are unchanged.

## Mobile API configuration checkpoint

The deployed liveness check returned HTTP 200. Readiness returned HTTP 503 CONFIGURATION_UNAVAILABLE. Local production-mode validation identified OTP_PROVIDER. The exact deployed setting still requires Vercel runtime-log access. Offline validation and the live release gate remain separate. No project percentage changed.

[Configuration error report](../../backend/docs/CONFIGURATION_ERROR_REPORT.md) and [environment audit](../../backend/docs/VERCEL_ENVIRONMENT_VARIABLES.md).

## Guard authentication preview

Six guarded routes and the mobile dashboard exist in an isolated test preview. Production counts and current 215-criterion release scoring stay unchanged at 36.3% complete and 0.9% verified. The guard workflows remain pending activation and do not satisfy integrated acceptance criteria.
