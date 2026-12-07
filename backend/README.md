# MyEgate backend

Smart Living. Secure Community.

Phase 1 provides mobile OTP sign-in, account session management, and process and dependency health checks. Both new and returning users use the same OTP flow. A verified new account starts without residential permissions.

## Run locally

1. Copy `.env.example` to `.env` and generate a separate secret for each of the four signing and hashing settings. Use `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"` for each.
2. Set `OTP_PROVIDER` and its credentials. Start data services with `docker compose up -d mongo redis`. Run `npm ci` followed by `npm run dev`.
3. Open `http://127.0.0.1:5000/api/docs/`. The API contract is available at `/api/openapi.json`. Import the [Postman collection and environment](docs/postman/) for examples.

For MSG91, use `OTP_PROVIDER=msg91` with an approved Flow template containing the variable `OTP`. Set the template ID and auth key. For Twilio, use `OTP_PROVIDER=twilio-verify` with a Verify service configured for six-digit codes and SMS. The backend verifies by provider SID and cancels prior managed challenges before resending. Confirm both send and verify with a permitted test recipient before rolling out the chosen provider. See [MSG91's SMS API](https://docs.msg91.com/en/sms/send-sms) and [Twilio Verify](https://www.twilio.com/docs/verify/api/verification-check).

Explicit `OTP_PROVIDER=mock` is limited to loopback-bound development and testing. It discards SMS by default. Tests inject an in-memory capture adapter. For manual local testing, set `OTP_DEV_INBOX=1`: each code then appears at `http://127.0.0.1:<PORT>/__dev/otp-inbox` (JSON at `/__dev/otp-inbox.json`), which answers loopback clients only. Codes never appear in API responses or logs, entries expire with the OTP, and configuration refuses the inbox in production or with a real provider. The Admin Portal backend imports the same provider factory (`src/auth/delivery.ts`) and inbox (`src/auth/dev-inbox.ts`) and labels its entries `Admin Web`. The full Compose API container binds to its container interface and requires MSG91 or Twilio. Use host-side `npm run dev` with the Compose data services for mock mode.

## Resident App sign-in

Residents sign in with mobile number + password or username + password at `/api/v1/resident/auth/login`. The same base path provides refresh, logout, `me`, set-password (activation after OTP), change-password, forgot-password by SMS OTP, reset-password and society switching. See [Resident App authentication](docs/RESIDENT_AUTH.md) for requests, responses, error codes, flows and the data model.

New residents register with mobile + OTP, find their society by location, choose block and flat, and send a request that the society office approves, rejects or answers with a question (Admin Web → Residents → Resident Requests). See [New resident onboarding](docs/RESIDENT_ONBOARDING.md).

Countries, states, cities and postal codes come from the location master: imported from documented sources (a real India sample ships for development), managed in Admin Web → Location Master, and used by resident registration. See [Location master](docs/LOCATIONS.md).

## Authentication contract

All routes below except health and readiness are relative to `/api/v1/auth`.

| Method and route | Input or access |
| --- | --- |
| `POST /otp/send` | Calling code and national mobile number. Returns the challenge ID, masked destination, expiry, and resend interval. |
| `POST /otp/resend` | Challenge ID. Wait for the resend interval and replace the displayed challenge ID with the new one. |
| `POST /otp/verify` | Challenge ID, six-digit OTP, and installation ID, platform, and app version. Returns tokens and onboarding state. A suspended account receives `ACCOUNT_SUSPENDED` without tokens. |
| `POST /refresh` | Refresh token. Store both replacement tokens together. Serialize refresh requests to avoid triggering reuse detection. |
| `GET /me` | Bearer access token. Returns the current account and onboarding state. |
| `GET /sessions` | Bearer access token. Optional `before` cursor. Returns up to 50 active sessions and device metadata. |
| `DELETE /sessions/:id` | Bearer access token. Idempotently revokes a session owned by the account. |
| `POST /logout`, `POST /logout-all` | Bearer access token. Revoke this session or all sessions. |

`GET /health` (also `/api/v1/health`) checks liveness. `GET /ready` (also `/api/v1/ready`) pings MongoDB and Redis and returns 503 until both answer.

Redis is required. For local development, start it with `docker compose up -d redis` (or any `redis-server` on `127.0.0.1:6379`) and set `REDIS_URL=redis://127.0.0.1:6380`. Managed Redis usually needs TLS: use `rediss://user:password@host:port`. At startup the API retries Redis `REDIS_STARTUP_ATTEMPTS` times with backoff. If it still can't connect, each `Data dependency unavailable` log entry shows the target (scheme, host, port, TLS, whether credentials are set, never their values), the error class, and a fix hint. Society and flat switching are available through the resident dashboard APIs.

Development seed usage is restricted to the loopback `myegate_dev` database. Set `NODE_ENV=development` and a permitted `SEED_MOBILE_NUMBER`, build, and run `node --env-file-if-exists=.env dist/seed.js`. A seeded profile still requires OTP authentication. The account operator command remains `node --env-file-if-exists=.env dist/account-status.js <user-id> <active|suspended> <change-ticket>`.

## Existing databases

Follow the [two-step migration guide](docs/mobile-auth-migration.md) before serving traffic with a previous database. Start from a backup or isolated clone for initial verification.

## Verification

Run `npm run lint` and `npm test`. Integration tests run when both `TEST_MONGODB_URI` and `TEST_REDIS_URL` are set to disposable services. They create and drop their own randomly named MongoDB database and use isolated Redis keys. The database suite uses Node's runner because the MongoDB driver has a [known Jest handshake issue](https://jira.mongodb.org/browse/NODE-7832).

See the [screen mapping](docs/screen-to-api.md), [phase tracker](docs/roadmap.md), [deployment guide](docs/deployment.md), and [security review](docs/security-review.md).

See [resident dashboard setup and API examples](docs/resident-dashboard.md) for membership switching, profile endpoints, and the development fixture.
