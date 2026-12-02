# Resident dashboard

The existing `/home` screen renders the name of the signed-in resident, the resident's approved flat and type, and the unread notification badge. The local greeting uses the society timezone, with device-time fallback. It recalculates when the app returns to the foreground and at each minute boundary. The splash duration and artwork are unchanged.

## Setup

- Start the existing API and set `OTP_PROVIDER` to a configured SMS provider. The mock provider can be used for local development with the debugger instructions in the [backend README](../README.md).
- Copy `app/.env.example` to `app/.env.local` and set the reachable API base URL ending in `/api/v1`. Use HTTPS outside local development. The API URL is public configuration. Keep all provider credentials on the server.
- For the fictional fixture, use a separate local `myegate_dev` database and set `SEED_MOBILE_NUMBER` to a permitted test number. Run the existing seed command from the README to add Rajesh Kumar Patel, Green Valley Residency, A Wing, flat 302 on floor 3, and an approved OWNER membership. The seed creates no credentials. OTP verification is still required.
- Expo stores native session tokens in SecureStore. Web sessions stay in memory for the current tab. The dashboard loads as soon as a verified session has a complete profile and an approved membership. Where no approved flat exists, the membership screen reports pending approval or connects the resident with the society office. Society-office approval and self-service requests are separate workflows.

## API

Every endpoint uses a bearer access token. All paths are relative to `/api/v1`.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/dashboard/resident` | Authorized active membership, resident and five dashboard counts, or an onboarding action |
| GET | `/auth/me` | Current resident and active role using the existing endpoint |
| GET, PATCH | `/profile` | Read or update the authenticated resident's profile. A non-empty full name completes the profile. |
| GET | `/residents/me` | Current profile, selected membership and next action |
| GET | `/residents/me/memberships` | Current resident's usable approved memberships |
| GET | `/flats/:id` | Flat, society and block fields for an approved membership |
| GET | `/notifications/unread-count` | Current resident's unread count for the selected society |
| POST | `/auth/switch-society` | Select a society by `societyId` when it has one approved flat. Returns 409 when a flat must be chosen. |
| POST | `/auth/switch-membership` | Select an approved flat membership by `membershipId` |

The session stores the selected membership ID. The API rechecks account status, readable membership status, tenant hierarchy and resident role on subsequent requests. With one usable membership and no stored selection, it automatically resolves that membership. Profiles without an assigned flat receive an action instead of private dashboard fields. Foreign flat IDs return 404. Foreign membership/society switches return 403. A notice must be published, unexpired and available to the active block or whole society. Notification counts apply to the signed-in resident and active society. Visitor, delivery and maintenance counts apply to the selected flat within that society.

## Example responses

Example values are from the fictional fixture. The server computes counts from MongoDB and returns approved memberships in the full response.

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": {
    "nextAction": "DASHBOARD",
    "membershipId": "656dfeabd754a01ad9db5310",
    "resident": { "id": "656dfeabd754a01ad9db5311", "fullName": "Rajesh Kumar Patel", "avatar": null, "type": "OWNER" },
    "society": { "id": "656dfeabd754a01ad9db5312", "name": "Green Valley Residency", "timezone": "Asia/Kolkata" },
    "block": { "id": "656dfeabd754a01ad9db5313", "name": "A Wing", "code": "A" },
    "flat": { "id": "656dfeabd754a01ad9db5314", "number": "302", "formattedNumber": "A-302", "floorNumber": 3, "type": null },
    "memberships": [{
      "id": "656dfeabd754a01ad9db5310", "residentType": "OWNER", "role": "RESIDENT_OWNER",
      "society": { "id": "656dfeabd754a01ad9db5312", "name": "Green Valley Residency", "timezone": "Asia/Kolkata" },
      "block": { "id": "656dfeabd754a01ad9db5313", "name": "A Wing", "code": "A" },
      "flat": { "id": "656dfeabd754a01ad9db5314", "number": "302", "formattedNumber": "A-302", "floorNumber": 3, "type": null }
    }],
    "counts": {
      "pendingVisitorCount": 0, "pendingDeliveryCount": 0, "unreadNoticeCount": 0,
      "activeMaintenanceRequestCount": 0, "unreadNotificationCount": 0
    }
  },
  "meta": {}
}
```

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": { "nextAction": "PENDING_APPROVAL", "memberships": [] },
  "meta": {}
}
```

## MongoDB models

| Model | Purpose and indexes |
| --- | --- |
| User | Existing account, verified mobile, profile, last sign-in and avatar. Unique normalized mobile number. |
| Session | Existing JWT session with its selected membership ID. |
| Society | Public-facing name and address metadata, unique society code and validated IANA timezone. Indian societies default to Asia/Kolkata. |
| Block | Society-owned wing with unique society and block code. |
| Flat | Society-owned unit and floor with unique society, block and number. Model saves check the block's society. |
| SocietyMembership | User, society, flat, resident type, role, status and approval/move dates. Unique user, society and flat. User/status lookup index. |
| Notification | User and society notification, read state and timestamps. Index on user, society and unread state. |
| Visitor, Delivery, MaintenanceRequest | Dashboard status projections indexed by society, flat and status. |
| Notice, NoticeRead | Published notice scope and per-resident read receipts for unread counts. |

## File inventory

- Backend source changes in `src/auth/{models,routes,service}.ts`, `src/{app,openapi,seed,server}.ts`, and new `src/resident/{models,routes,service}.ts`.
- Backend test and docs updates in `tests/{foundation.test,integration.spec}.cjs`, `docs/postman/*.json`, `docs/{resident-dashboard,screen-to-api,roadmap}.md` and `README.md`.
- Expo updates in `src/resident.jsx`, `src/screens.jsx`, `src/startup/initializeApp.ts`, `app.json`, `package.json`, and `package-lock.json`.
- Expo additions in `src/app/connect-society.tsx`, `src/services/{api,dashboard.service}.ts`, `src/hooks/{useResidentDashboard,useOtpLogin}.ts`, `src/components/dashboard/{DashboardHeader,ResidentProfile}.tsx`, `src/types/dashboard.types.ts`, `src/utils/getTimeBasedGreeting.ts`, `tests/greeting.test.cjs`, and `.env.example`.

## Verification

Nineteen backend checks passed, including ten API integration tests against disposable MongoDB and Redis. Two Expo greeting tests passed at the four time boundaries and with a timezone fallback. Frontend and backend lint and TypeScript checks passed. The Expo web export passed. At a 360px browser viewport, the fixture API smoke test verified OTP sign-in, the skeleton, API error and retry, a long resident name without header overlap, the formatted flat, avatar initials and unread badge. Live SMS and on-device SecureStore behavior still require a device acceptance run.
