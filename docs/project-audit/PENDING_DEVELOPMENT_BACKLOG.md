# Prioritized implementation backlog

Audit date 2026-12-02. Source and offline evidence only.

Operation proposal totals by priority are P0 13, P1 72, P2 60, P3 1. These are missing contracts, distinct from the source findings tracked below. Estimates for the ten work packages are **245–486 engineering hours**. They are indicative ranges for the listed slices and exclude access wait time, full backlog completion, optional AI work and production rollout. MPIN remains deferred behind separate security and feature approvals.

| Order | Priority | Work package | Dependencies | Estimated hours |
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

## Defect and verification triage

The existing Admin security register contains 14 entries, including policy and verification observations. Severity counts are one P0, four P1, eight P2 and one P3. The P0 is a source-confirmed inconsistent guard, with authenticated impact unverified. The historical P3 small-width selector clipping remains unverified in this pass and is tracked separately. No new runtime defect was reproduced. The two brochure client findings and Admin test loader finding remain previously fixed.

- P0 ADM-SEC-01. Review route-specific setup guard; require mixed-grant integration.
- P1 ADM-SEC-02 through 05. Resolve session channel policy, serverless throttling, settings policy and membership search filtering.
- P2 ADM-SEC-06 through 12 and 14. Review branding visibility, lead mutation policy, pagination, deletion/audit semantics, validation, Swagger drift, cookie topology and public response rules.
- P3 ADM-SEC-13 and historical MYE-QA-003. Review read-side state changes and narrow-width selector clipping.

[Prior security evidence](../../web/backend/docs/API_SECURITY_AUDIT.md)

## Resident guard status update

ADM-SEC-01 SOURCE CORRECTED — LIVE VERIFICATION PENDING. Setup, directory and export select their policy at route registration. The setup route retains the active-society check and setup-admin requirement. Directory retains residents:read and export additionally requires residents:export. The aggregate and count retain the validated society predicate. Platform audit actions are selected by route variant.

TEST_MONGODB_URI and TEST_REDIS_URL remain unset. No live authentication, database query, Redis operation or migration ran. Verify real session and grant resolution, tenant-scoped queries, alias policies and persisted audit events on approved isolated services before closing ADM-SEC-01.

P0 remains open for live verification. Remaining roadmap estimate is 239–476 engineering hours after removing the planned 6–10 hour source-and-fixture slice from package 3.
