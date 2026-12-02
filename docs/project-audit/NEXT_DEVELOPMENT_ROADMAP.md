# Next development roadmap

Audit date 2026-12-02. Source and offline evidence only.

| Sequence | Priority | Work package | Approval and dependencies | Hours |
| --- | --- | --- | --- | --- |
| 1 | P0 | Provision and approve isolated MongoDB and Redis. Verify separation, topology, access, Redis throttling and timeouts. | Environment owners | 6–12 |
| 2 | P0 | Run collection/index dry run and the 23 blocked integration tests. Document all differences. | 1 | 6–12 |
| 3 | P0 | Resolve resident setup guard inconsistency and define guard/tenant boundaries. Validate negative authorization cases. | 1–2 and authorization policy review | 14–28 |
| 4 | P1 | Approve narrow reference collection dry run and first fixture migration, then independently verify idempotency. | 1–2 and explicit write approval | 6–12 |
| 5 | P1 | Complete brochure request persistence, versioned publication and throttled downloads. | 1–4 and brochure contract approval | 24–44 |
| 6 | P1 | Implement validated PDF output, attachment queue, delivery history and retry. | 5 and approved test mail provider | 20–40 |
| 7 | P1 | Complete resident/guard invitation, approval and visitor lifecycle. | 1–4 and gate permissions | 48–96 |
| 8 | P1 | Implement society billing/payment and subscription slices with reconciliation. | 1–4 and approved payment provider/business rules | 55–110 |
| 9 | P2 | Complete complaints, facilities, notifications, and selected operational workflows. | 1–4, agreed releases and native test devices | 48–96 |
| 10 | P2 | Verify release on devices and production-like staging. Review deployment/rollback. | Completed release scope, Android/iOS and staging access | 18–36 |

## Decision gates

1. Approve isolated infrastructure and the verification-only phase first. Collect readiness, dry-run, and integration evidence before any collection writes.
2. Review the dry run and authorize a named isolated collection set before fixture migration. Preserve production and the current OTP/MPIN policy.
3. Authorize implementation in separate business slices. Prove RBAC, active society isolation and lifecycle behavior against isolated fixtures for each slice.
4. Sign off controlled browser and native workflows, provider delivery and production-like deployment checks before a release decision.

Current quality gate is blocked. Application builds and offline tests are green. Database-backed access, native readiness, provider delivery and production readiness require further evidence.

## Phase 1 decision and smallest proposed change

The attached summary reported 79 completed, 70 in progress and 66 pending. The frozen 215 criterion rows reconcile to 78 completed (36.3%), 69 in progress (32.1%) and 68 pending (31.6%). Two criteria meet the verification standard (0.9%). The 137 remaining criteria include in-progress and pending work. No acceptance state changed during Phase 1.

ADM-SEC-01 affects GET /api/v1/admin/societies/:id/members. The registry also mounts GET /api/v1/admin/residents and GET /api/v1/admin/residents/export as directory aliases with distinct policy. Portal identity establishes the session and actor. For a non-platform actor the setup wrapper checks for an approved SOCIETY_ADMIN grant in an active society, while the handler checks residents:read for the session's active society and compares it with the path ID. The additional setup check delegates to recordFor, which calls canSetup and requires the active society's SOCIETY_ADMIN role for non-platform actors. The current handler conditions that last check on the shape of req.path. The outer grant check can pass on a different society. The membership query still uses the validated active society. No foreign-society access or authenticated impact was verified.

Bind the setup-admin check to the registered setup route so Express matching conventions cannot change its policy. Keep the directory and export variants on their current resident permissions and preserve platform audit actions, response projections, pagination and active-society predicates. Expected scope is setup route registration and focused regression tests. Estimate 6-10 engineering hours for the change and focused tests, included in roadmap package 3; access wait and broader guard policy work are separate.

Regression acceptance criteria for approval:

- An active-society setup administrator with residents:read can list eligible residents through supported URL variants with identical policy and projections.
- A non-platform mixed-grant actor lacking setup rights in the active society is denied on the direct setup-members route before the membership query runs. Assert equivalent decisions across supported Express matching variants.
- A mismatched society ID, missing bearer or missing residents:read fails before the membership query. Approved actors only receive eligible residents of the active society.
- The directory remains available to a scoped resident reader. Export additionally requires residents:export. Verify both platform audit actions and the existing validation and pagination envelopes.
- Use an inert Express fixture for route-policy assertions and approved MongoDB/Redis fixtures for the permission and tenant integration gate. Keep the correction pending until approval and verification.

Both isolated test variables remain unset. The connected dry run and 23 integration cases remain blocked. Proposed first collection scope remains referencecategories plus databasemigrations if the latter is absent. Review dry-run evidence and obtain separate write approval first. The initial infrastructure and dry-run packages remain the recommended next work.

The master dashboard, workbook, PDF and JSON use the reconciled audit data. Their baseline test results were carried forward from the completed audit. No application code, security middleware or data was changed.

## Approved source correction result

ADM-SEC-01 SOURCE CORRECTED — LIVE VERIFICATION PENDING. Setup, directory and export select their policy at route registration. The setup route retains the active-society check and setup-admin requirement. Directory retains residents:read and export additionally requires residents:export. The aggregate and count retain the validated society predicate. Platform audit actions are selected by route variant.

TEST_MONGODB_URI and TEST_REDIS_URL remain unset. No live authentication, database query, Redis operation or migration ran. Verify real session and grant resolution, tenant-scoped queries, alias policies and persisted audit events on approved isolated services before closing ADM-SEC-01.

Next independent task is provisioning and approving isolated MongoDB and Redis. The original ten-package estimate was 245–486 hours. Removing the completed 6–10 hour planned source-and-fixture slice from the corresponding endpoints of that range gives 239–476 hours remaining. Live verification is still included.
