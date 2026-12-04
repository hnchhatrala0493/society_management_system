# Real-time events (Socket.IO)

Endpoint: same host as the API, path `/socket.io`. Requires a long-running process (`REALTIME_PROVIDER=socketio`). On serverless hosts set `REALTIME_PROVIDER=none`; the app then relies on polling and `GET /sync/changes`.

## Connecting

```js
import { io } from 'socket.io-client';
const socket = io(API_ORIGIN, { path: '/socket.io', transports: ['websocket'], auth: { token: accessToken } });
socket.on('ready', ({ rooms }) => { /* joined */ });
socket.on('connect_error', err => { if (err.message === 'UNAUTHORIZED') { /* refresh the token, then reconnect */ } });
```

- The handshake runs the same checks as a REST call: token, guard session, active guard, authorized device.
- **Rooms are chosen by the server.** A socket joins only `user:<userId>` and, while on shift, `society:<societyId>` and `gate:<societyId>:<gateId>` of its current assignment. Clients cannot join other rooms, so another society's events never reach them.
- **Re-validation:** every 5 minutes the server re-resolves the session and assignment. A revoked session, revoked device or deactivated guard is disconnected. Rooms are swapped when the shift or gate changes.
- `socket.emit('assignment:refresh', ack)` re-resolves immediately, for example after the guard picks an assignment.
- Resident and admin tokens are rejected (`UNAUTHORIZED`).

## Events

Every event is emitted **after** the change is committed to MongoDB, under its original name (used by released app builds) **and** its v1 name. The payload is identical in both and always carries `event` (the name it was emitted under) and `emittedAt`.

| Original name | v1 name | Rooms | Emitted when | Payload |
|---|---|---|---|---|
| `visitor:created` | `visitor.request.created` | gate, society | guard registers a visitor/delivery/cab/service visit | `{ visitor }` |
| `visitor:approval-updated` | `visitor.approval.updated` | gate, society | resident decided (decision watcher), guard cancelled, or escalation | `{ visitor }` |
| `visitor:expired` | `visitor.request.expired` | gate, society | a pending request passed `approvalExpiresAt` (expiry job; once per request) | `{ visitor }` |
| `visitor:checked-in` | `visitor.checked_in` | gate, society | check-in (gate or QR pass) | `{ visitor }` |
| `visitor:checked-out` | `visitor.checked_out` | gate, society | check-out | `{ visitor }` |
| `pass:redeemed` | `visitor.pass.redeemed` | gate, society | a QR pass or entry code was redeemed | `{ passId, visitorId, usesRemaining }` |
| `shift:updated` | `guard.shift.updated` | gate, user | shift start/end/break, handover submitted or acknowledged | attendance state, or `{ handoverId, shiftId }` |
| `notification:new` | `notification.created` | user | a notification was written to the guard's inbox | notification view |
| `incident:updated` | `incident.updated` | society | incident reported or an update added | `{ incidentId, status, severity, change }` |
| `delivery:updated` | none | society | parcel logged or handed over | `{ parcel }` |
| `parcel:collected` | none | society | parcel collected | `{ parcel }` |
| `dashboard:updated` | none | gate | counts changed (hint to refetch `/dashboard/summary`) | `{ societyId, gateId? }` |
| `assignment:updated` | `guard.assignment.updated` | none | **Reserved, not emitted.** Assignments change in the Society Admin portal (central API), which has no real-time channel. Changes reach the guard on the next 5-minute socket re-validation, on `assignment:refresh`, and on every REST call. | none |

Visitor payloads use the same view as `GET /visitors/:id` and contain no resident phone numbers.

## Delivery guarantees and recovery

- At most once and best effort. Events are hints; the database is the truth.
- After a reconnect (or when the app returns to the foreground) call `GET /api/v1/guard/sync/changes?since=<last emittedAt>` and refetch the screen you are on.
- Multiple API instances: set `REDIS_URL`. The `@socket.io/redis-adapter` then fans events out across instances. Without Redis each instance reaches only its own sockets, and the recovery call above covers the gap.
- Push notifications (Expo) are sent for notification-worthy events independently of the socket, with retries (see GUARD_APP_INTEGRATION.md).
