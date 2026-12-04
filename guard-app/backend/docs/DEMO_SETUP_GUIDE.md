# Demo setup guide

Synthetic, idempotent demo data for showing the Guard App end to end. Every identity is fake (`+91 90000 xxxxx`). Never point the demo at a production database: the scripts refuse to.

## 1. Database and API

Use a database whose name contains `demo`, for example `MONGODB_DB_NAME=myegate_demo`. The seed refuses any other name, and refuses `NODE_ENV=production`.

In `guard-app/backend/.env` (development or staging only):

```
NODE_ENV=development
MONGODB_DB_NAME=myegate_demo
OTP_PROVIDER=mock
DEMO_MODE=1
DEMO_OTP_ENABLED=1
DEMO_OTP=123456
DEMO_OTP_ALLOWLIST=+919000000011,+919000000012,+919000000013,+919000000014,+919000000015,+919000000021
```

The fixed `DEMO_OTP` works only for the allowlisted numbers. No SMS is sent to them, and any other number still needs a real code. With `NODE_ENV=production` the API refuses to start if any demo variable is set.

## 2. Seed

```bash
cd guard-app/backend
npm run seed:demo      # creates or refreshes; safe to run again
npm run demo:reset     # deletes ONLY the two demo societies and their synthetic users, then re-seeds
```

Re-running updates records in place (deterministic ids). It also moves time-relative data (today's shifts, pending-request expiry) to now, so the demo always starts fresh.

The script prints the QR tokens and manual entry codes of the expected visitors.

## 3. What is created

**Green Valley Residency** (`DEMOGVR`, Ahmedabad)

| Item | Data |
|---|---|
| Structure | Towers A, B, C × 5 floors × 4 flats = **60 flats** (A-101 … C-504) |
| Gates | Main Gate (MAIN), Service Gate (SERVICE) |
| Society admin | Priya Mehta `+919000000001` (receives escalations and incident alerts) |
| Residents | 40 approved (A-101 … B-504; every fifth one a tenant), `+919000000100`–`+919000000139`; 4 pending approval in tower C (`+919000000200`–`203`) |
| Guards | Main day Ramesh Yadav `+919000000011` (06:00–18:00 IST), Main night Suresh Pal `+919000000012` (18:00–06:00), Service day Mohan Singh `+919000000013`, Service night Imran Shaikh `+919000000014`; deactivated guard `+919000000015` (sign-in refused) |
| Visitors | 3 pending (guest, Swiggy delivery, plumber), 2 approved (guest, Ola cab), 1 rejected, 1 inside, 1 overstaying contractor (inside 6 h), 5 completed today |
| Expected visitors | 3 resident invitations with QR passes (one 4-use event pass) |
| Daily help | 5 staff (maid, cook, driver, nanny, cleaner) assigned to flats; the maid is inside |
| Vehicles | 6 resident vehicles; GJ01AB1234 is inside |
| Parcels | 1 waiting at the gate |
| Incidents | 1 resolved (night), 1 open HIGH (boom barrier) |

**Silver Oak Heights** (`DEMOSOH`, Pune): 4 flats, a Main Gate, admin `+919000000002`, resident `+919000000301`, guard Ganesh Pawar `+919000000021` (all-day shift), and one pending visitor "Isolation Test Visitor". A Green Valley guard must never see that visitor, and the Silver Oak guard must never see Green Valley data. Use this society to demonstrate tenant isolation.

## 4. Demo script

1. Sign in to the Guard App as the guard on duty now: before 18:00 IST `+919000000011`, otherwise `+919000000012`. Use OTP `123456`.
2. The dashboard shows real counts: pending approvals, inside, today's visitors and expected visitors.
3. Register a visitor for **A-101**. The resident `+919000000100` approves in the Resident App (or through `POST /api/v1/visitors/:id/approve` on the central API). Within about 5 s the gate sees the decision; check the visitor in, then out.
4. Wait 2 minutes on a pending request and press **Escalate**. Priya (admin) is notified, and the request stays pending.
5. Scan or enter a printed pass code (from the seed output). Verification does not use it up; redemption does, exactly once.
6. Sign in as the Silver Oak guard `+919000000021` and show that Green Valley data is invisible.
7. Revoke the guard's device from the admin portal backend (`/internal/.../devices/:id/revoke`). The app is signed out with an explanation.

## Safety summary

- The demo is refused in production and in any database not named for demos.
- Reset deletes only the two demo societies (by society code) and the synthetic users listed above.
- The demo OTP works only for allowlisted numbers, and never in production.
