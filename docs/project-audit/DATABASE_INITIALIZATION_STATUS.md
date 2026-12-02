# Database initialization and isolated infrastructure status

Audit date 2026-12-02. Source and offline evidence only.

**Blocked.** Both test environment variables were unset. No approved MongoDB or Redis target was available to connect to. Endpoint ownership, permissions, topology/transactions, runtime timeout recovery, Redis rate limiting and all physical collections/indexes remain unverified. Existing logs record a Windows Application Control blocker for the prior MongoDB executable. The unchanged integration suites and guarded dry runs were skipped.

| Registry status | Definitions | Declared indexes |
| --- | --- | --- |
| canonical | 35 | 54 |
| prepared | 63 | 85 |
| inactive; excluded from initialization | 2 | 4 |

The compiled inventory and validator agree with the baseline of 100 collections and 143 declared indexes. Shared auth and resident models are imported into the Admin registry alongside Admin-specific models. Registration of prepared models uses an unconnected Mongoose connection in validation, tests duplicate collection names, and reuses registered models on the same connection. Static uniqueness is verified. Conflicts with live index options, legacy documents or existing migration history cannot be assessed. No physical collection was confirmed present or absent.

The guarded CLI requires a dedicated loopback database with an explicit test name and port and refuses production/Vercel context. It disables Mongoose auto-create and auto-index, bounds server selection at four seconds, and separates read-only commands from writes. Migration writes use a lock and pending/applied markers; seed upserts are insert-only by group and code. Applied migrations skip index reconciliation. A crash can leave the lock in place for operator review. There is no live evidence of concurrent migration recovery. The control collection `databasemigrations` is separate from the business selection and is created by the write path when absent.

Once approved isolated endpoints are supplied, verify service identity and access roles, then run the existing `db:init:dry-run`, `db:migrate:status` and `db:indexes:check` commands. Compare key order and options, including unique/partial/TTL settings. Confirm expected migrations and read-only permissions before requesting write authority. Proposed first selection is only `referencecategories` plus the CLI's migration control collection if absent. Existing canonical collections and both inactive MPIN definitions stay outside the selection. Seed approval is separate. The policy defines inactive reference rows COMPLAINT/GENERAL, VISITOR/GUEST, VEHICLE/CAR and FACILITY/COMMON_AREA. No seed, migration or collection creation ran.

[Registry](../../web/backend/src/database-plan/inventory.ts) · [CLI](../../web/backend/src/database-plan/cli.ts) · [Target and seed policy](../../web/backend/src/database-plan/policy.ts)

## MongoDB fixture target checkpoint

A remote SRV test URI declaration was found in the Admin env file. Approval and isolation are unverified, and the current database-plan guard rejects remote targets. A permitted loopback endpoint and explicit collection approval are required before the six-record fixture is attempted. The read-only preflight and fixture instructions are in [the MongoDB connection report](MONGODB_CONNECTION_TEST_REPORT.md).
