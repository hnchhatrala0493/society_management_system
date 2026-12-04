# Guard App integration

How the React Native Guard App (`guard-app/`) uses the API, and what each screen should call.

## Configuration

`guard-app/.env` (bundled into the app, so never put secrets here):

```
EXPO_PUBLIC_API_BASE_URL=http://<your-LAN-IP>:5002/api
```

- The base URL ends at `/api`. `src/services/api.ts` sends every `/guard/...` call to `/api/v1/guard/...`. The server also answers on `/api/guard/...` for app builds released before v1.
- A phone cannot reach `localhost`; use the computer's LAN IP, or the HTTPS API host in EAS environments.
- The variable name must be exactly `EXPO_PUBLIC_API_BASE_URL`. Any other name leaves the app showing "The Guard API URL is not configured".

## Client behaviour implemented in `src/services/api.ts`

| Situation | Behaviour |
|---|---|
| Every request | 15 s timeout; `Authorization: Bearer <access>`; GETs retried once on a network failure |
| `401` | One refresh (`POST /auth/refresh-token`, rotating), then the request is retried; if refresh fails, the stored session is cleared and the guard signs in again |
| `403 DEVICE_REVOKED` (any request or refresh) | Tokens are dropped without calling logout, registered caches are wiped (`onDeviceWipe`), and the sign-in screen shows why (`useSessionNotice`) |
| `503 MAINTENANCE_MODE` | The server message is shown; sign-in is disabled while `GET /app/version` reports `maintenanceMode` |
| `updateRequired` from `GET /app/version?current=<version>` | Sign-in is blocked with an update message; `updateAvailable` shows a non-blocking notice |
| Writes | Carry a `clientRequestId` (`newRequestId()`), so a resubmission after a timeout is deduplicated by the server, never double-created |
| Tokens at rest | `expo-secure-store`, `WHEN_UNLOCKED_THIS_DEVICE_ONLY` |

## Screen to endpoint map

| Screen | Calls |
|---|---|
| Sign in | `GET /app/version`, `POST /auth/send-otp`, `/auth/resend-otp`, `/auth/verify-otp` (with `device`) |
| Start | `GET /auth/session` or `/auth/me`; `GET /assignments` (pick one if several) |
| Dashboard | `GET /dashboard/summary`, `/dashboard/pending`, `/dashboard/inside`, `/dashboard/recent`; socket `dashboard:updated` triggers a refetch |
| Register visitor | `GET /society/visitor-categories` (required fields per category), `GET /units/search?q=A-101` or towers, floors and units, `GET /units/:id/residents` (display names only), `POST /uploads/visitor-photo`, then `POST /visitors` |
| Waiting for approval | `GET /visitors/:id/status`; socket `visitor.approval.updated` / `visitor.request.expired`; `POST /visitors/:id/resend-request`; `POST /approvals/:id/escalate` |
| Check in and out | `POST /visitors/:id/check-in`, `POST /visitors/:id/check-out` |
| QR or code | `POST /passes/verify-qr` or `/passes/verify-code` (does not consume), then `POST /passes/:id/redeem` |
| Deliveries | `POST /deliveries`, `GET /delivery-companies`, `POST /deliveries/:id/handover`, `/parcels/*` |
| Daily help | `GET /daily-help/search`, `POST /daily-help/:id/check-in` / `check-out`, `GET /daily-help/inside` |
| Vehicles | `POST /vehicles/entry`, `GET /vehicles/search`, `POST /vehicles/exit` |
| Shift | `GET /shifts/current`, `POST /shifts/start`, `/shifts/end`, breaks, `POST /shifts/handover`, `POST /shifts/handover/:id/acknowledge` |
| Incidents and SOS | `POST /incidents` (an SOS is an incident with `priority: HIGH`; admins and the supervisor are notified at once), `POST /incidents/:id/updates`, `GET /emergency/contacts` |
| Notifications | `GET /notifications`, `POST /notifications/register-device` (Expo token), `DELETE /notifications/device-token` on sign-out |
| Offline | `GET /sync/bootstrap` (cache it encrypted), `POST /sync/events` to replay queued writes, `GET /sync/changes?since=` after reconnecting |
| Settings | `PATCH /profile/language`, `GET /settings/languages`, `GET /auth/sessions`, `DELETE /auth/sessions/:id` |

## States every screen must handle

Loading, empty (`items: []`), error (show `message`; the `error.code` decides the action), off shift (`GUARD_ASSIGNMENT_REQUIRED` leads to an "assignment" screen), and module disabled (`MODULE_DISABLED` hides the feature).

## Offline rules

- `GET /sync/bootstrap` returns only reference data for the guard's society, with no resident phone numbers and no pass tokens. `cachePolicy` says to encrypt at rest, that offline approval is not possible, and that offline entry needs manual verification.
- Queued writes are replayed with `POST /sync/events` (`clientRecordId` per record). Results are `APPLIED`, `DUPLICATE`, `CONFLICT` (with the error code) or `REJECTED`. A visitor created offline always starts as `PENDING`; an offline check-in of an unapproved visitor comes back as `CONFLICT APPROVAL_PENDING`.

## Current app status (see GUARD_BACKEND_STATUS.md)

- **Done in the app:** the real API for every live screen; the v1 prefix; device-revocation wipe and notice; version and maintenance checks; secure token storage; idempotency keys.
- **Not yet built in the app:** a persistent offline write queue that replays through `/sync/events` (the server side is implemented and tested); push-token registration on sign-in; screens for the v1-only features (escalation, timeline, delivery handover modes, vehicle search).
- **Development preview:** a sample-data workspace (`/guard?preview=1`) exists only in `__DEV__` builds and is labelled "Sample records only". It is compiled out of release builds and never talks to the API.
