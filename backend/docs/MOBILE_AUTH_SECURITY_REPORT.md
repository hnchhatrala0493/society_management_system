# Mobile OTP security report

OTP issue and resend reuse the configured provider and Redis challenge store with expiration, cooldown and per-destination and per-IP quotas. Verification checks existing attempt and replay controls before account lookup. The production provider policy remains unchanged. Unknown accounts are denied after valid OTP without creating a user or session. Suspended accounts receive no tokens.

Verification emits an operational outcome log containing only the event and result. It omits the mobile number, OTP, proof, device identifiers, and tokens. This is an application log, not a persisted login audit trail. A persisted trail and guard authorization policy remain open.

Resident routes resolve membership server-side before protected reads. Existing JWT rotation, revocation, OTP provider configuration and Admin callbacks remain in place. MPIN stays inactive. Isolated MongoDB, Redis, OTP-provider and native verification remain necessary before release.

## Guard preview boundaries

The flag defaults off and validation rejects it outside NODE_ENV=test, including Vercel. The preview uses the guard assignment as the server-side credential for two read capabilities only. It returns explicitly enabled society module keys for display. It grants no module write or Admin permissions. The database queries and result projection constrain guard, gate and shift joins to the same society. A selected shift is revalidated on every guard request, so expired or revoked assignments cannot serve dashboard data. Actual database role policy, mixed-role behavior, shift changes and revocation still require isolated integration. Do not enable guard access in production.
