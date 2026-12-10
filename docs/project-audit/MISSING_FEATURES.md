# Missing and partial features

MyEgate Society Management System · 2026-12-10

These are features that are not built (Pending) or not finished (Partial). Each has one row in [MODULE_COMPLETION_REPORT.md](MODULE_COMPLETION_REPORT.md). Bugs in existing features are in [BUG_TRACKER.md](BUG_TRACKER.md).

## Built during this audit

| Feature | What was added | Verified by | Still needed |
|---|---|---|---|
| Admin Web: guards and gate assignments (was ADM-01, P0) | **Security Guards** page (`web/src/dashboard/GuardManagement.tsx`): add a guard (with an optional username), assign gates, activate or deactivate, open login access. New `GET /admin/security/gates` gives the gate choices. | Guard-management API specs (including the new gates and username checks), type-check, lint, production build; walked through in Chrome against a local database (added a guard with username and gate) | – |
| Admin Web: guard shifts | **Shifts** tab: list shifts with attendance, add one shift, create a weekly schedule, cancel with a reason. | The shift APIs pass their specs; type-check, lint, build; in Chrome a Night shift was added and listed, and an ended Morning shift was refused with "A shift must end in the future" | The form defaults to Morning even after it has ended today |
| Admin Web: guard username at creation | `POST /admin/security/guards` accepts an optional `username`; the guard list shows usernames. | New spec in `guard-management.spec.cjs` | – |
| Resident App: repair requests (part of RES-01) | `GET`/`POST /resident/maintenance-requests` on the Resident API, scoped to the active flat. The app's **Repair Requests** form now submits, and **My Requests** lists the flat's requests. Categories and priorities now match the Admin Portal, so the office sees the same records. | New `backend/tests/maintenance-requests.spec.cjs` (3 tests: create, flat and society isolation, validation, module switch, open-request limit); app type-check and lint | Testing on a phone; a status-change notification to the resident |

## Still pending

| Application | Feature | Why it matters | Dependency |
|---|---|---|---|
| Resident App | Account deletion | Required by the app stores | Product decision on what is kept (visitor logs, invoices) |
| Resident App | Deliveries | Placeholder screen | Resident delivery API (records exist; guards log parcels) |
| Resident App | Helpdesk / complaints | Placeholder screen | Complaint model and API; Admin Web complaints screen |
| Resident App | Contact Security | Placeholder screen | Resident read API for the society's emergency contacts (already managed in Society Setup) |
| Resident App | Visitor Pass page (`/pass`) | Placeholder screen | Pass display from the existing invitations API |
| Resident App | Online payment | Invoices can only be paid offline | Payment gateway account |
| Resident App | Documents | Not built | Storage and permissions design |
| Guard App | Offline use and sync | Gate keeps working without network | `/sync/*` APIs exist; app side not built. Offline gate decisions need a security design. |
| Guard App | Reports | Not built | – |
| Admin Web | Complaints | Not built | Shared with Resident helpdesk |
| Admin Web | Family management | Not built | – |
| Admin Web | Super Admin reports | Not built | – |
| Super Admin | Subscriptions and plans | Only planned database collections | Pricing decision |
| Super Admin | Platform payment management | Not built | Payment gateway |
| Admin Web | Expenses | Not built | – |
| Landing page | Brochure request (API-03) | The form calls `/api/public/brochure-*`, which do not exist | Build the API or remove the form |
