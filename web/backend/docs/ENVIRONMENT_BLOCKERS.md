# Environment blockers

## 2026-12-02

- Windows Application Control blocked the approved-path workspace MongoDB executable before it could listen. Existing disposable MongoDB/Redis integration and authenticated browser checks were therefore blocked. No execution-policy workaround or production database was used.
- Approval to transmit private dependency metadata was not supplied. No network advisory scan was run.
- Native Android and iOS verification remain blocked by the native toolchain and device prerequisites in [the mobile verification report](MOBILE_VERIFICATION_REPORT.md).
- The brochure backend workflows are absent in this checkout. This is a product implementation gap rather than a runtime environment failure.

See [historical development readiness](DEVELOPMENT_READINESS_REPORT.md) and [quality gates](APPLICATION_QUALITY_GATES.md).


## 2026-12-02 Admin API loader fix

The test loader fix does not resolve Windows Application Control or database availability. TEST_MONGODB_URI and TEST_REDIS_URL were unset during Phase 1. No database services were started or rechecked as part of Phase 2.


## 2026-12-02 Phase 2 infrastructure review

No MongoDB or Redis Windows service, matching loopback listener, Docker CLI or installation, installed WSL runtime, dedicated test URLs, or active isolated CI runner was found. The prior Windows Application Control denial remains the last execution evidence for the bundled MongoDB binary. It was not retried. See [test infrastructure setup](TEST_INFRASTRUCTURE_SETUP.md).


## 2026-12-02 change-based QA rerun

Both test environment variables were unset. No matching loopback listeners or database services were found during change-based QA. The blocked MongoDB executable was not retried. The local browser fixture was used for public UI only. Brochure persistence, PDF generation, email attachments, and admin brochure workflows remain absent from the checkout and could not be exercised.


## 2026-12-02 MPIN Phase 1

MPIN Phase 1 found no approved local test endpoints or configured test connection variables. The previously blocked MongoDB executable was not retried. Later gates also need an approved authenticated HTTPS browser and provider sandbox.


## 2026-12-02 isolated MPIN implementation

The isolated pass used no live data services. The previous MongoDB execution block and lack of approved MongoDB/Redis test endpoints remain unresolved. Verify dedicated services, HTTPS browser and OTP provider fixtures before integrating the MPIN route or migrating any data.

## 2026-12-02 resident guard verification blocker

TEST_MONGODB_URI and TEST_REDIS_URL remain unset. No live authentication, database query, Redis operation or migration ran. Verify real session and grant resolution, tenant-scoped queries, alias policies and persisted audit events on approved isolated services before closing ADM-SEC-01. The Windows Application Control denial was not retried. Source correction and offline evidence are recorded in the security and regression reports.
