# Phase 1 deployment

The Compose stack is for local development. In a deployment, run the image as a persistent service behind a TLS-terminating reverse proxy. Route readiness to `GET /api/v1/ready` and liveness to `GET /api/v1/health`. The process handles SIGTERM and gives in-flight requests up to 15 seconds. Allow at least 20 seconds before the orchestrator sends SIGKILL.

Use private TLS-enabled MongoDB and Redis, managed credentials, and a secret manager. Grant the MongoDB deployment identity index creation privileges for Phase 1 startup. Redis must allow the commands used by the OTP Lua scripts. Keep the Redis service isolated by environment and use a no-eviction policy so throttling keys survive memory pressure. Set `TRUST_PROXY_HOPS` to the exact trusted topology and block direct ingress to the app. Browser origins must be explicit HTTPS origins. Keep server clocks synchronized.

Set the four independently generated secrets and configure the selected OTP provider. Phase 1 uses MSG91 SMS or Twilio Verify in production. Test sandbox number enrollment, delivery, refresh and revocation before admitting residents. Monitor structured request IDs, latency, readiness failures, and provider errors centrally. Retain and rotate logs according to your organization's retention policy.

Enable encrypted MongoDB snapshots or point-in-time restore with a defined RPO and RTO. Practice restoring to a separate environment. Restored data may contain previously revoked sessions or legacy credential fields from a pre-migration snapshot. Consult the mobile authentication migration guide when restoring such a snapshot. Before exposing a restored system, rotate JWT, refresh digest and OTP HMAC secrets, clear restored auth challenge state using a fresh dedicated Redis instance, and review account changes after the restore point. Use separate provider credentials for staging, and restrict network access to restores that contain real account data.

Phase 1 local data services listen on loopback.
