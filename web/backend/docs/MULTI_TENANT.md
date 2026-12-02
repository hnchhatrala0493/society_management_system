# MyEgate administrator portal

The portal uses the mobile backend's MongoDB identity, society, resident membership, infrastructure, and activity collections. Web administrators sign in through the existing OTP provider and receive channel-specific sessions. Platform operators are provisioned through the existing operator allowlist or the `User.platformRoles` field. The OTP flow can accept a pending assignment previously created by a platform operator.

Each Society Admin request resolves the current approved grant and active society. Explicit society selection uses `POST /api/v1/auth/switch-society`. Older dashboard clients may include a society ID in requests as an assertion of the active society. A platform operator needs a matching society assignment and resident or visitor permission to access private records. Those platform reads are audited.

## Society settings and operational registers

The settings API returns effective values and a `lockedFeatures` list when platform module configuration disables a feature. A society administrator can still update unrelated settings. A request to enable a platform-disabled feature returns HTTP 409 with code `PLATFORM_FEATURE_DISABLED`. The portal shows locked settings as disabled.

The visitor, delivery, maintenance, and security guard registers load paginated records using the active society from the authenticated session. Guard names are resolved only for users in the current page of scoped assignments.

## Registration and invitations

Set `PORTAL_MSG91_INVITATION_TEMPLATE_ID` and `MSG91_AUTH_KEY` to send invitations using the configured MSG91 flow. The template uses a `SOCIETY` variable. The registration and assignment APIs report delivery as `SENT`, `FAILED`, or `NOT_CONFIGURED` when a new pending invitation is stored.

Registration creates the society, default settings, optional pending assignment, and audit event in a MongoDB transaction on replica sets and sharded deployments. Standalone MongoDB uses compensating cleanup for incomplete registration. Existing drafts still use the infrastructure setup flow. Society codes and slugs are generated server-side and protected by unique indexes. Existing society documents keep their mobile-compatible address string and platform registrations also use structured `addressDetails`.

## Implementation files

- New backend files include `src/setup/registration.ts` and `src/setup/invitation.ts`. Merger points are `src/app.ts`, `src/access.ts`, `src/platform.ts`, `src/dashboard.routes.ts`, `src/search.ts`, `src/config.ts`, `src/server.ts`, and the existing `src/setup` schemas, models, routes, and service. The shared database schemas are in the repository's `backend/src/auth/models.ts` and `backend/src/resident/models.ts`.
- New frontend files include `web/src/setup/Registration.tsx`, `web/src/setup/SocietySettings.tsx`, `web/src/dashboard/OperationalRecords.tsx`, the API services in `web/src/services`, and the society query hooks in `web/src/hooks`. The portal, role guard, administrator layouts, dashboard, and existing setup components consume them.
- The existing Postman collection and the backend integration and documentation tests cover the expanded routes. Frontend route selection is covered by `web/src/guard.test.ts`.

## API and tests

- Swagger UI is available at `/api/docs/` and the OpenAPI JSON at `/api/openapi.json`.
- Import `MyEgate.admin.postman_collection.json` and its local environment in Postman. Sign in through the OTP requests to populate the bearer token. The creation response supplies the society ID and the assignment response supplies the administrator user ID.
- Run `npm test` in `web/backend` with `TEST_MONGODB_URI` and `TEST_REDIS_URL` pointing to test services. The suite creates a randomly named MongoDB database with fictional societies and drops it after execution.
- Run `npm test` and `npm run build` in `web` for the portal routing and production bundle.

