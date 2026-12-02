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
