# Maintenance billing, events and amenities

Every endpoint added or changed for these modules. Schemas live in `backend/src/{billing,events,amenities}/service.ts`; the Postman collection in `docs/postman` is generated from the routes.

## Rules for every endpoint

- **Scope.** Society and flat come from the signed-in session and its approved membership or grant. A `societyId` or `flatId` of the caller in a body is refused as an unknown field. A record of another society or flat answers `404 NOT_FOUND`.
- **Responses.** Success: `{ success, data, ... }`. Error: `{ success: false, error: { code, message } }`.
- **Common errors.** `400 VALIDATION_ERROR` (unknown or wrong field), `401` (no or expired session), `403` (no permission, or `MODULE_DISABLED`), `403 MEMBERSHIP_REQUIRED` / `409 SELECT_MEMBERSHIP` (Resident API), `404 NOT_FOUND`, `409` (the codes below).
- **Money** is an integer in minor units (paise). **Dates** are `YYYY-MM-DD` in the society's time zone; **instants** are ISO 8601.
- **Lists** take `page` (from 1) and `limit` and answer `{ items, pagination: { page, limit, total, hasMore } }`.
- Changes are written to the audit log.

| API | Auth | Base |
| --- | --- | --- |
| Resident | `Authorization: Bearer`; approved resident of the active flat | `/api/v1` |
| Admin | Portal bearer; writes also need the portal origin headers; permission as listed | `/api/v1` |
| Guard | Guard bearer, on a current shift in the society | `/api` |

## Resident API

### Maintenance

| Method and path | Parameters | Success | Errors |
| --- | --- | --- | --- |
| GET `/resident/maintenance` | – | 200: `enabled, applies, today, currency, plan, current, totals { pendingMinor, paidMinor, lateFeeMinor }` | |
| GET `/resident/maintenance/invoices` | query `view` = `CURRENT`, `PENDING`, `PAID`, `HISTORY` (default); `page, limit` | 200: list of invoices | |
| GET `/resident/maintenance/invoices/:id` | – | 200: invoice | 404 |
| GET `/resident/maintenance/invoices/:id/receipts/:paymentId` | – | 200: PDF | 404 (also for a reversed payment) |

Invoice: `id, number, flat, period, periodStart, periodEnd, frequency, currency, lines[], amountMinor, dueDate, instructions, lateFeeMinor, totalMinor, paidMinor, pendingMinor, status, cancelReason, payments[], issuedAt`. Status: `PENDING, PARTIALLY_PAID, OVERDUE, PAID, CANCELLED`.

There is no resident endpoint that pays an invoice: the app has no payment gateway, so only the society office can confirm a payment.

### Events

| Method and path | Parameters | Success | Errors |
| --- | --- | --- | --- |
| GET `/resident/events` | query `phase` = `UPCOMING` (default), `ONGOING`, `PAST`; `page, limit` | 200: list of events | |
| GET `/resident/events/:id` | – | 200: event with own `rsvp` | 404 (also for a draft) |
| GET `/resident/events/:id/image` | – | 200: image | 404 |
| POST `/resident/events/:id/rsvp` | body `adults, children, guests?, guestNames?, notes?`; at least one person, names ≤ guests | 201: event | `EVENT_CANCELLED, EVENT_CLOSED, RSVP_NOT_OFFERED, RSVP_NOT_OPEN, RSVP_CLOSED, GUESTS_NOT_ALLOWED, TOO_MANY_PERSONS, EVENT_FULL, RSVP_EXISTS` |
| PATCH `/resident/events/:id/rsvp` | same body | 200: event | the same, and `RSVP_PAID, RSVP_CHANGED, ALREADY_CHECKED_IN` |
| POST `/resident/events/:id/rsvp/cancel` | body `{}` | 200: event | `ALREADY_CHECKED_IN, RSVP_CHANGED`, and a closed RSVP |

RSVP: `id, adults, children, guests, guestNames, total, notes, status, amountMinor, paymentStatus (NOT_REQUIRED, DUE, PAID), token, tokenStatus (ACTIVE, USED, INVALID, EXPIRED), checkedIn, checkedInAt, cancelReason`. The server calculates `total` and `amountMinor`.

### Amenities

| Method and path | Parameters | Success | Errors |
| --- | --- | --- | --- |
| GET `/resident/amenities` | – | 200: `items` of active amenities | |
| GET `/resident/amenities/:id` | – | 200: amenity | 404 |
| GET `/resident/amenities/:id/image` | – | 200: image | 404 |
| GET `/resident/amenities/:id/slots` | query `date` | 200: `date, message, slots[{ startTime, endTime, startsAt, endsAt, available, left }]` | |
| POST `/resident/amenities/:id/bookings` | body `date, startTime (HH:MM), persons (1+), purpose (≤120), notes? (≤500), acceptTerms: true` | 201: booking | `NOT_BOOKABLE, INVALID_DATE, INVALID_SLOT, TOO_MANY_PERSONS, BOOKING_LIMIT, ALREADY_BOOKED, SLOT_UNAVAILABLE` |
| GET `/resident/amenity-bookings` | query `status` = `PENDING, APPROVED, REJECTED, CANCELLED, COMPLETED`; `page, limit` | 200: list of bookings of the flat | |
| GET `/resident/amenity-bookings/:id` | – | 200: booking | 404 |
| POST `/resident/amenity-bookings/:id/cancel` | body `reason?` (≤300) | 200: booking | `CANCELLATION_CLOSED, INVALID_STATUS` |

### Notifications

| Method and path | Parameters | Success |
| --- | --- | --- |
| GET `/notifications` | query `page`, `limit` (1–50) | 200: the caller's own notifications of the active society: `id, title, message, type, read, createdAt, resourceType, resourceId` |
| POST `/notifications/read` | body `{}` | 200: `{ read }`, the number marked as read |

## Admin API

### Maintenance billing

| Method and path | Permission | Parameters | Errors |
| --- | --- | --- | --- |
| GET `/admin/billing/settings` | billing:read | – | |
| POST `/admin/billing/settings` | billing:manage | body `enabled, frequency (MONTHLY, QUARTERLY, YEARLY), amountMinor, charges[{ name, amountMinor }], billingStart (day 1–28), dueDays (0–90), instructions, lateFeeEnabled, lateFeeMinor, graceDays (0–90), appliesTo (ALL, SELECTED), flatIds[], overrides[{ flatId, amountMinor }], version` | `SETTINGS_CHANGED, PERIOD_ALREADY_BILLED, INVALID_BILLING_START, INVALID_FLAT` |
| GET `/admin/billing/invoices` | billing:read | query `status, periodStart, search, page, limit`; adds `summary` | |
| POST `/admin/billing/invoices` | billing:manage | body `periodStart`; issues the missing invoices of that period | `BILLING_DISABLED, INVALID_PERIOD` |
| GET `/admin/billing/invoices/:id` | billing:read | – | |
| POST `/admin/billing/invoices/:id/payments` | billing:manage | body `submissionId (UUID), amountMinor, method (UPI, BANK_TRANSFER, CHEQUE, CASH, OTHER), reference (not for cash), receivedOn, remarks?`; the same `submissionId` records one payment | `AMOUNT_TOO_HIGH, INVOICE_CANCELLED, INVALID_DATE, INVOICE_CHANGED` |
| POST `/admin/billing/invoices/:id/payments/:recordId/reverse` | billing:manage | body `reason` | `INVALID_STATUS` |
| GET `/admin/billing/invoices/:id/receipts/:recordId` | billing:read | – ; `{ mime, content }` (base64 PDF) | |
| POST `/admin/billing/invoices/:id/cancel` | billing:manage | body `reason` | `INVOICE_HAS_PAYMENTS, INVALID_STATUS` |

Invoices of the period in progress are issued when somebody opens them (a resident: the own flat; the admin list: every flat). Earlier periods are issued only with POST `/admin/billing/invoices`. An issued invoice keeps its amount, lines and frequency whatever is saved later.

### Events (all need `events:manage`)

| Method and path | Parameters | Errors |
| --- | --- | --- |
| GET `/admin/events` | query `status` = `DRAFT, PUBLISHED, COMPLETED, CANCELLED`; `search, page, limit` | |
| POST `/admin/events` | body `title, eventType, venue, startsAt, endsAt` and optional `description, rsvpOpensAt, rsvpClosesAt, capacity, maxPerFlat, guestsAllowed, tokensEnabled, singleEntry, feeMinor, instructions`; saved as a draft | `INVALID_TIME, INVALID_CAPACITY` |
| GET `/admin/events/:id` | adds `stats` (registered flats, attendees, adults, children, guests, places left, checked in, pending, cancelled) | |
| PATCH `/admin/events/:id` | any of the fields | `CAPACITY_TOO_LOW, EVENT_HAS_RSVPS, INVALID_STATUS, INVALID_TIME` |
| POST `/admin/events/:id/publish`, `/complete` | body `{}` | `INVALID_STATUS, INVALID_TIME` |
| POST `/admin/events/:id/cancel` | body `reason`; unused tokens become invalid | `INVALID_STATUS` |
| GET, POST `/admin/events/:id/image` | POST body `content` (base64, up to 512 KB of image) | |
| GET `/admin/events/:id/rsvps` | query `status, entry (CHECKED_IN, PENDING), search, page, limit` | |
| POST `/admin/events/:id/rsvps/:recordId/check-in` | body `persons?` | `ALREADY_CHECKED_IN, INVALID_STATUS` |
| POST `/admin/events/:id/rsvps/:recordId/payment` | body `reference` | `INVALID_STATUS` |

### Amenities

| Method and path | Permission | Parameters | Errors |
| --- | --- | --- | --- |
| GET `/admin/amenity-settings`, `/:id`, `/:id/image` | amenities:read | – | |
| POST `/admin/amenity-settings` | amenities:manage | body `name, openDays[0–6], opensAt, closesAt, slotMinutes, maxPersons` and optional `description, location, bookingsPerSlot, maxActivePerFlat, feeMinor, depositMinor, advanceDays, cancelHours, cancellationPolicy, rules, approvalRequired, blockedDates[], status` | `AMENITY_EXISTS, INVALID_TIME` |
| PATCH `/admin/amenity-settings/:id` | amenities:manage | any of the fields | the same |
| POST `/admin/amenity-settings/:id/image` | amenities:manage | body `content` (base64) | |
| GET `/admin/amenity-bookings`, `/:id` | amenities:read | query `status, amenityId, date, search, page, limit` | |
| POST `/admin/amenity-bookings/:id/approve` | amenities:manage | body `remarks?` | `INVALID_STATUS, SLOT_PASSED, AMENITY_INACTIVE` |
| POST `/admin/amenity-bookings/:id/reject`, `/cancel` | amenities:manage | body `reason` (required) | `INVALID_STATUS` |
| POST `/admin/amenity-bookings/:id/remarks` | amenities:manage | body `remarks` | |

Changed: POST `/admin/bookings` (existing quick action) keeps its parameters and answers. It now also reserves the slot, so it cannot overlap a resident's booking.

## Guard API

| Method and path | Parameters | Success | Errors |
| --- | --- | --- | --- |
| POST `/guard/events/verify-token` | body `code` | 200: event, flat, people, `checkedIn, remaining, singleEntry, valid, problem, feeDue`; records nothing | a code that is not an event token of this society is refused |
| POST `/guard/events/check-in` | body `code, persons?, clientRequestId` | 200: the same, after the entry; the same `clientRequestId` counts once | the problem codes of `verify-token` |

Entry is open from 3 hours before the start until the end of the event. Visitor passes are never accepted here, and event tokens are never accepted as visitor passes.

## Roles

| | View bills | Billing settings, invoices, payments | Events | View bookings | Amenities and decisions |
| --- | --- | --- | --- | --- | --- |
| Society Admin | yes | yes | yes | yes | yes |
| Society Manager | yes | when granted | yes | yes | yes |
| Accountant | when granted | when granted | no | no | no |
| Committee Member | no | no | when granted | no | no |
| Security Guard | no | no | check-in only | no | no |
| Resident | own flat | no | published events, own RSVP | own flat | book and cancel own |
