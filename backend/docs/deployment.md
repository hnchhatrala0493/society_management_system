# Phase 1 deployment

The Compose stack is for local development. In a deployment, run the image as a persistent service behind a TLS-terminating reverse proxy. Route readiness to `GET /api/v1/ready` and liveness to `GET /api/v1/health`. The process handles SIGTERM and gives in-flight requests up to 15 seconds. Allow at least 20 seconds before the orchestrator sends SIGKILL.

Use private TLS-enabled MongoDB and Redis, managed credentials, and a secret manager. Grant the MongoDB deployment identity index creation privileges for Phase 1 startup. Redis must allow the commands used by the OTP Lua scripts. Keep the Redis service isolated by environment and use a no-eviction policy so throttling keys survive memory pressure. Set `TRUST_PROXY_HOPS` to the exact trusted topology and block direct ingress to the app. Browser origins must be explicit HTTPS origins. Keep server clocks synchronized.

Set the four independently generated secrets and configure the selected OTP provider. Production supports MSG91 SMS, Twilio Verify, and Fast2SMS. Test sandbox number enrollment, delivery, refresh and revocation before admitting residents. Monitor structured request IDs, latency, readiness failures, and provider errors centrally. Retain and rotate logs according to your organization's retention policy.

Enable encrypted MongoDB snapshots or point-in-time restore with a defined RPO and RTO. Practice restoring to a separate environment. Restored data may contain previously revoked sessions or legacy credential fields from a pre-migration snapshot. Consult the mobile authentication migration guide when restoring such a snapshot. Before exposing a restored system, rotate JWT, refresh digest and OTP HMAC secrets, clear restored auth challenge state using a fresh dedicated Redis instance, and review account changes after the restore point. Use separate provider credentials for staging, and restrict network access to restores that contain real account data.

Phase 1 local data services listen on loopback.

## Vercel

Set Framework Preset to **Express**, Root Directory to `backend`, Node.js Version to **24.x**, Build Command to `npm run build:vercel`, and Install Command to `npm ci`. Leave the Output Directory override disabled. The build checks configuration and reports only setting names and missing or invalid reasons. Vercel discovers the default Express export in `src/app.ts`. For local and container runs, the compiled listener is `dist/serve.js`.

Set `MONGODB_URI`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_HASH_SECRET`, `OTP_HMAC_SECRET`, and `OTP_PROVIDER` in Production. For `msg91`, add `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`. For `twilio-verify`, add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID`. Set `CORS_ORIGINS` to the comma-separated HTTPS origins of the production web clients. Vercel runs the API in production mode and defaults to one trusted proxy hop. Use independent credentials and data services for preview deployments.

For `fast2sms`, set `FAST2SMS_API_KEY`. The Mobile API defaults to `FAST2SMS_API_URL=https://www.fast2sms.com/dev/bulkV2` and `FAST2SMS_ROUTE=q`. Set `FAST2SMS_SENDER_ID` and `FAST2SMS_MESSAGE_ID` if using `FAST2SMS_ROUTE=dlt`. In the Expo production build set `EXPO_PUBLIC_API_URL` to the deployed Mobile API's HTTPS URL including `/api/v1`. Keep provider credentials in the backend environment.

Use a MongoDB database and Redis TCP endpoint reachable from the Vercel function. Allow the function to create the app's MongoDB indexes. If upgrading data created before mobile authentication, follow the [migration guide](mobile-auth-migration.md) before routing production traffic.

After deploying, check that `GET /api/health` returns HTTP 200 on the production domain. Check `GET /api/v1/ready` for MongoDB and Redis connectivity, then test OTP with an approved recipient and verify a protected endpoint using that session.

On Vercel, `GET /api/health` checks whether the Express function can respond. Use `GET /api/v1/ready` for startup validation, MongoDB schema and index checks, and live MongoDB and Redis pings. A readiness failure returns HTTP 503 with `CONFIGURATION_UNAVAILABLE` for invalid environment settings, `INITIALIZATION_FAILED` if the application could not be created, or `NOT_READY` for data dependencies. Check function logs for the setting names and whether they are missing or invalid, or for the dependency and operation that failed. Environment changes need a new deployment.
