# Database migration and initialization guide

## Scope and prerequisites

The database-plan CLI is deliberately restricted to dedicated loopback test instances. It does not accept production, hosted runtime, SRV URLs, remote hosts or ambiguous database paths. An authorized operator must confirm that the loopback server is disposable and does not tunnel to a shared or production deployment. Use Node.js 24 and the existing lockfiles in both backend and web/backend. Obtain approved MongoDB/Redis infrastructure before executing integration workflows. Existing built-in runtime initialization is unchanged and does not import the plan.

From the repository root, offline commands are:

```powershell
npm.cmd --prefix web/backend run db:inventory
npm.cmd --prefix web/backend run db:validate
npm.cmd --prefix web/backend run db:test
npm.cmd --prefix web/backend run db:seed:dry-run
```

Inventory and validation describe the source and compile/register disconnected models. They do not prove live validators or indexes. Seed preview prints the inactive reference entries.

With confirmed dedicated services only, set the following in the test shell. The values are examples for the approved infrastructure, not application environment values:

```powershell
$env:DB_PLAN_ENV = 'test'
$env:DB_PLAN_NAME = 'myegate_db_test_fixture_01'
$env:TEST_MONGODB_URI = 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27018/'
$env:DB_PLAN_COLLECTIONS = 'wings,wingfloorplacements,referencecategories'
npm.cmd --prefix web/backend run db:init:dry-run
npm.cmd --prefix web/backend run db:migrate:status
npm.cmd --prefix web/backend run db:migrate:dry-run
npm.cmd --prefix web/backend run db:indexes:check
```

These database-connected read modes list collections, versions or observed indexes. They create no server-side schema, metadata or document. An explicit port, test-name prefix and direct connection are enforced. Supply any approved database credentials via an ignored process environment or secret manager, and keep the URI out of terminal recordings. Redis is needed by the existing backend integration suites, not the MongoDB CLI.

## Additive changes after approval

```powershell
$env:DB_PLAN_CONFIRM = $env:DB_PLAN_NAME
npm.cmd --prefix web/backend run db:init
npm.cmd --prefix web/backend run db:migrate
npm.cmd --prefix web/backend run db:migrate:status
npm.cmd --prefix web/backend run db:indexes:check
```

The two write commands currently run the same versioned additive plan. Select each approved collection explicitly. Existing canonical and MPIN collections are excluded. A migration history collection is created on the first write, and a unique lock record serializes cooperating writers. Each selected collection has a pending marker before creation, and an applied version only after index creation succeeds. A rerun skips applied collections and resumes an unfinished owned empty collection. Untracked existing collections and nonempty pending collections require review. No drops, renames or destructive index synchronization are implemented. Only control markers are removed by the CLI.

If a process exits unexpectedly the lock can survive. Confirm no writer is active, compare migration status and physical collections and obtain approval before clearing the exact control lock record. Do not clear the lock or retry a nonempty pending collection automatically. No rollback script deletes user data. Production requires a separate reviewed workflow, explicit approval, a verified backup/restore drill, index duplicate audit and a maintenance plan. This CLI rejects production writes.

## Verification limits

No connected commands were executed in this pass. Server-side unique index enforcement, migration idempotence across real processes, history/lock recovery, integrity during partial writes and connection lifecycle under failures require approved isolated services. Do not run them using local application .env values.
