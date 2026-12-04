# MyEgate Guard

MyEgate Guard is a standalone Expo Router app. It has its own dependencies, native identifiers, environment file, and SecureStore session keys. Both native platforms use `com.myegate.guard`.

From this directory run `npm ci` and `npx expo start --clear`. Copy `.env.example` to `.env` and set `EXPO_PUBLIC_API_BASE_URL` to the Guard API including `/api` (for example `http://192.168.1.20:5002/api`; see `backend/README.md`). A physical phone needs an API host it can reach, so use your computer's LAN IP rather than `localhost`. The Guard App does not connect directly to MongoDB or carry provider credentials. EAS profiles for development, preview, and production use their corresponding environment scopes. Set the public API URL in each EAS environment before building.

The root route restores a secure guard session or opens onboarding and OTP sign-in. After completing or skipping onboarding in development, select **Open development preview**. The preview uses disposable sample records in memory and sends no data to the gate or resident APIs.

## API coverage

| Workflow | Implementation |
| --- | --- |
| OTP request, resend, verification, refresh and logout | Existing Mobile API and mobile SecureStore session flow |
| Guard profile, assignments, current shift and assignment selection | Existing `/api/v1/guard` endpoints in the isolated guard test preview |
| Dashboard activity, registration, approval, check-in, check-out and history | The test-preview Mobile API provides scoped visitor and flat endpoints, resident decisions, gate mutations, and pending/inside counts. The Guard App uses them when the assigned society enables the visitor module. The development simulator remains available independently. |
| QR camera and manual entry | Simulator accepts one sample pass per preview session. Live workflows need a server pass-verification and consumption API. |
| Deliveries, vehicles, cabs, staff and service providers | Filtered sample visitor flows. Live parcel custody, staff profiles and attendance need dedicated API support. |
| Shifts, breaks, handover, incidents, directory and notifications | Preview interactions. Live shift actions, directory authorization and push messaging are pending. |
| Language, theme and onboarding | Preferences stored on the device. Gujarati and Hindi cover the main authentication and navigation controls. Some operational copy still uses English. |
| Offline capture and synchronization | No live offline submissions are enabled. Server-backed approval is required for real entry. |

The plain Node.js service in `backend/` inside this folder remains a separate starter. The app uses the repository's existing Mobile API `../backend/`. Guard production activation requires a separately validated backend release and native testing.

## Visitor API

These routes are under `/api/v1/guard` and use mobile bearer credentials. Guard routes use the currently selected authorized shift and require the society's `visitors` module. The isolated backend enables them with the existing `GUARD_AUTH_TEST_PREVIEW=1` test-only setting.

- `GET /flats`, `GET /visitors` and `GET /visitors/:id` read the authorized directory or gate records. Lists accept a `before` cursor returned by the previous page.
- `POST /visitors` accepts a stable client `submissionId` UUID, `flatId`, `name`, `purpose`, `category`, and `vehicleNumber` where applicable. The server creates a pending request with a 15-minute approval window.
- `POST /visitors/:id/check-in`, `/check-out`, and `/cancel` apply server-validated state transitions. Check-in requires a recorded resident approval within the window.
- `GET /resident-approvals` and `POST /resident-approvals/:id` list and decide requests for the resident's active flat. The decision body is `{ "decision": "APPROVED" }` or `{ "decision": "REJECTED" }`. Resident approval UI and push notification delivery still need integration.
