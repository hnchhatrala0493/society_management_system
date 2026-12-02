# MongoDB connection verification

| Check | Result |
| --- | --- |
| Connection | FAILED at the target preflight. No network connection attempted. |
| Sanitized preflight error | TEST_MONGODB_URI is required in the process environment. The remote SRV test URI declared in the Admin env file also fails the isolated loopback guard. |
| Database name, connection state and response time | Unmeasured |
| Existing collections and indexes | Unmeasured |
| Read and write permissions, transaction support | Unverified |
| Atlas reachability | Unverified |

## Configuration and compatibility

Both backend env files declare remote MongoDB SRV runtime URIs with explicit database paths. The Admin env file additionally declares a remote SRV test URI. The process did not have TEST_MONGODB_URI or TEST_REDIS_URL set. An env-file entry does not establish target ownership or approval. No credentials, database names, or complete URIs were logged.

Both runtime backends use Mongoose and share the canonical auth and resident schemas. The Admin server uses its own cached runtime initializer and pool of up to 20. Mobile uses its data-services initializer and pool of up to 10. Both select the runtime database from their configured MongoDB URI, disable automatic index creation and set a 5-second server selection timeout. Compatibility is confirmed in source. Shared physical database and index compatibility remain unverified.

The connection command uses the existing database-plan isolation policy and a 4-second server selection, connect and ping limit. On an approved connection it reports database identity, state, connect-plus-ping time, topology, collection count and index inventory. Read operations establish read permissions. Successful transactional fixture writes are needed to verify write permissions. The CLI does not load the application env files or fall back to MONGODB_URI.

## Next step

Provide an approved, transaction-capable loopback test database, with an explicit port and a database name that satisfies the existing policy. Set DB_PLAN_ENV to test, DB_PLAN_NAME to the approved name, and TEST_MONGODB_URI through the process environment. Run npm run db:connection:test from web/backend. A remote Atlas target requires separate review of the current loopback-only policy. Do not reuse either runtime URI.

Redis-dependent authentication and integration tests remain blocked. No production readiness gate changed.

## Atlas policy proposal and approval gate

The four fixture commands now use Node 24's existing --env-file-if-exists=.env convention from web/backend. An explicitly supplied process value takes precedence over the env file, including an empty value. The CLI reads TEST_MONGODB_URI and has no MONGODB_URI fallback. Existing environment files and the loopback guard were preserved.

Proposed remote read-only exception, pending approval:

1. Record the exact Atlas project and cluster owner, exact SRV hostname and exact database name in a separately approved target definition. Match the parsed hostname and URI path exactly against those values. Reject arbitrary hosts, aliases, absent database paths, production/Vercel execution, and unsafe URI options including TLS disabling or invalid-certificate allowances.
2. Confirm with the environment owner that the approved target is isolated from production, with no production data or applications and separate credentials. Require a dedicated test user with read access scoped to that exact database. Have the owner confirm the role grants and authorized network source out of band. A name containing test is insufficient.
3. Keep TLS certificate and hostname verification enabled. After explicit authorization, check SRV resolution, TLS/authentication, ping, selected database, collection/index metadata and topology. Record only sanitized errors, elapsed time and inventory totals. Topology can indicate transaction capability. Actual transaction and write privileges remain unverified until an approved write phase.
4. Use separate, database-scoped credentials and explicit approval for any fixture write. Confirm the exact run ID and six existing collections before writing. Retain the existing confirmation and cleanup gates and require separate cleanup approval.

Approval is required before modifying the guard or connecting. No DNS, TLS or Atlas session was attempted. Connection status is BLOCKED pending approval, and database name, timing, collection count and index count remain unmeasured. The exact approved hostname and database name must be supplied or confirmed through the approved channel without sending credentials.
