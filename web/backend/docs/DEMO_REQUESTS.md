# Book a Demo: demo requests

This module has three parts:
- A public booking form on the landing site at `/book-demo`.
- A demo-request API in the Admin Portal backend.
- A **Demo Requests** workspace for Super Admins at `/super-admin/demo-requests`.

All leads are stored in one MongoDB collection, `demorequests`. Code lives in:
- `src/demo-requests.ts`: model, routes and OpenAPI.
- `src/demo-email.ts`: email configuration and templates.

## Endpoints

Interactive documentation is available at `/api/docs`, and the raw spec at `/api/openapi.json`. The Postman collection `docs/MyEgate.admin.postman_collection.json` contains every request below.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/api/demo-requests` | Public | Submit a request. Returns only `{ referenceNumber }`. |
| GET | `/api/demo-requests` | Super Admin | List requests. See the filters below. |
| GET | `/api/demo-requests/stats` | Super Admin | Counts for the dashboard cards. |
| GET | `/api/demo-requests/export.csv` | Super Admin | Download the requests that match the filters as CSV. |
| GET | `/api/demo-requests/:id` | Super Admin | One request, with its follow-up notes. |
| PATCH | `/api/demo-requests/:id/status` | Super Admin | Change `{ status, followUpDate }`. |
| PATCH | `/api/demo-requests/:id/assign` | Super Admin | Change `{ assignedTo }` (a Super Admin, or `null`). |
| POST | `/api/demo-requests/:id/notes` | Super Admin | Add a follow-up note `{ text }`. Each request holds at most 100 notes. |

**Authentication.** Administrative endpoints need an Admin Portal bearer token for a user with the `SUPER_ADMIN` platform role, or a user listed in `PORTAL_PLATFORM_ADMIN_IDS`.
- Without a token, they return `401`.
- For any other user, they return `403 PLATFORM_ACCESS_REQUIRED`.

### List and export filters

| Parameter | Meaning |
| --- | --- |
| `q` | Searches name, society, email, city and reference. |
| `status` | One of the pipeline statuses below. |
| `city` | Exact city match, ignoring case. |
| `from`, `to` | Received date range, as IST calendar days (`YYYY-MM-DD`). |
| `assigned` | `me` or `unassigned`. |
| `page`, `limit` | Pagination. List only; `limit` is at most 100. |

The list response is `{ items, total, page, limit, totalPages }`.

### Lead statuses

| Value | Shown as |
| --- | --- |
| `NEW` | New |
| `CONTACTED` | Contacted |
| `DEMO_SCHEDULED` | Demo Scheduled |
| `DEMO_COMPLETED` | Demo Completed |
| `TRIAL_STARTED` | Trial |
| `CONVERTED` | Converted |
| `CLOSED` | Closed |
| `NOT_INTERESTED` | Not Interested (kept for existing records) |

New requests start as `NEW`, or as `CONTACTED` if the platform setting `demo.defaultStatus` says so.

### Dashboard statistics

`/stats` returns these counts:
- `total`
- `pending`: requests that are `NEW` or `CONTACTED`
- `scheduled`
- `upcomingDemos`: scheduled demos whose time is in the future
- `completed`, `trial`, `converted` and `last30Days`
- `conversionRate`, as a percentage
- `statuses`: a count for each status

## Public form protections

- **Validation:** the API checks every field with a strict Zod schema, and rejects unknown fields and control characters. Consent must be `true`. The preferred date and time must be given together.
- **Rate limiting:** each client IP can submit 8 requests per hour. The counter is kept in Redis and the limit returns `429`. Behind a proxy, set `TRUST_PROXY_HOPS` so the real client IP is used.
- **Duplicate submissions are blocked at three levels:**
  1. While a request is in flight, the form ignores further clicks.
  2. Each browser session sends one `submissionId`. Retrying with it returns the original reference with status `200`.
  3. A new request with the same email and society name within 24 hours also returns the original reference without creating a lead. Case and spacing in the name are ignored. This applies only while that request is still open.
- **Privacy:** the public response contains only the reference number.
  - Contact details are readable only by Super Admins.
  - Matching uses a SHA-256 hash, not another copy of the email address.
  - Logs never contain form data.
- **Booking can be switched off** with the platform setting `demoBooking`. While off, the form shows "temporarily unavailable" and the API returns `503 DEMO_BOOKING_UNAVAILABLE`.

## Email notifications

Email is configured only through environment variables and is **off by default**.

| Variable | Meaning |
| --- | --- |
| `EMAIL_PROVIDER` | `none` (the default), `smtp`, or `log`. `log` is for development only: it records that an email would be sent, without the recipient or the content. Startup fails if `log` is set in production. |
| `EMAIL_FROM` | Sender. Required when the provider is `smtp`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | SMTP connection. Port 587 requires STARTTLS. Port 465 uses implicit TLS. |
| `DEMO_NOTIFICATION_EMAILS` | Comma-separated internal addresses, at most 20. |
| `DEMO_REQUESTER_EMAILS` | `true` by default. Controls the emails sent to the requester. |

The portal checks these settings at startup and refuses to start if they are invalid.

**Messages sent:**
1. **New lead alert:** sent to `DEMO_NOTIFICATION_EMAILS`. It includes the lead's contact details, so send it only to internal addresses.
2. **Acknowledgement:** sent to the requester. It contains only their name and the reference number.
   - At most 3 per recipient address per day, so the public form can't be used to flood an inbox.
   - Not sent for duplicate submissions.
3. **Demo scheduled:** sent to the requester when a Super Admin sets `DEMO_SCHEDULED` with a future `followUpDate`. A save that doesn't change the time doesn't send it again.

**Delivery:**
- Email is sent after the API has responded. A slow or failing mail server never delays or fails a submission.
- Each lead records the result for each message under `emailDelivery.team`, `.requester` and `.scheduled`. The result is `SENT`, `FAILED` or `SKIPPED`, and the drawer shows it.
- Failures are logged by error code only.

User input is HTML-escaped in templates. CR and LF characters are removed from subjects to prevent header injection. Nodemailer runs with file and URL access disabled.

## CSV export

**Export CSV** downloads every request that matches the current filters, not just the visible page.
- It has a UTF-8 BOM so spreadsheets read the encoding correctly.
- Cells that start with `=`, `+`, `-` or `@` get a leading apostrophe, which protects against CSV formula injection.
- Each export is written to `auditlogs` as `demo_request.exported`, along with the filters used.
- An export is limited to 5,000 rows. Larger requests return `422 EXPORT_TOO_LARGE`.

Status changes, assignments and notes are also audited, as `demo_request.status_changed`, `.assigned` and `.note_added`.

## Test data

```bash
npm run seed:demo-leads                 # 30 fictional leads (example.test emails); refuses to run in production
npm run seed:demo-leads -- --cleanup    # removes only the seeded leads
```

## Tests

| File | What it covers |
| --- | --- |
| `tests/demo-email.test.cjs` (Jest, no services) | Email configuration validation; escaping in templates; privacy of the acknowledgement; CSV escaping; duplicate key; OpenAPI coverage. |
| `tests/demo-requests.spec.cjs` (node:test) | Runs against MongoDB and Redis. Covers: validation, idempotency, the 24-hour duplicate window, rate limiting, email outcomes (sent, failed, skipped, per-recipient cap), 401 and 403 access control, filters and pagination, statistics, the scheduling email, audit logging, and CSV export. |
| `web/src/components/demo-leads.test.ts` (Vitest) | Status labels, filter parameters, and readable error messages. |
| `landingPage/demo-form.test.ts` (Vitest) | Validation on the public form. |

The integration tests need disposable services:

```bash
TEST_MONGODB_URI=mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27017 TEST_REDIS_URL=redis://127.0.0.1:6380/15 npm test
```

Each run creates its own randomly named database and drops it at the end. Never point these variables at shared or production services.
