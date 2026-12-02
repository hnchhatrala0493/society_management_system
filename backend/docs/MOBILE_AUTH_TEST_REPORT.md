# Mobile authentication test report

| Check | Result |
| --- | --- |
| Mobile API Jest | 19 passed, 0 failed, including eight new mobile OTP tests |
| Admin API Jest | 67 passed, 0 failed |
| Mobile API lint and TypeScript build | Passed |
| Admin API TypeScript build | Passed |
| Expo lint and no-emit TypeScript | Passed |
| Expo Doctor | Unavailable locally |
| Git diff check and limited local secret scan | Passed |

The five new offline cases cover rejected challenge, unknown account, suspended account, restricted onboarding for a provisioned account, and the existing Admin callback and session channel. Test doubles replace OTP and MongoDB operations. The read-only source review also confirmed existing number validation, OTP replay and cooldown controls, token refresh and revocation, and tenant checks. These observations do not establish live behavior.

Ten Mobile and thirteen Admin integration cases remain blocked without approved isolated TEST_MONGODB_URI and TEST_REDIS_URL. Existing integration fixtures were adapted to provision their accounts explicitly, and the unknown-number integration assertion now expects denial. They were syntax-checked but not executed. OTP TTL, retry limits, replay with real Redis, active and multiple memberships with real MongoDB, unauthorized society selection, cross-society boundaries, refresh, logout and dependency failure behavior still require integrated verification. Guard login is not implemented. Native network failure and device navigation were not exercised.

Three additional mocked membership cases passed: one approved membership selects the resident dashboard, multiple memberships require selection, and a flat with a mismatched society yields no resident privileges. Live verification remains blocked.

## Guard preview regression

This run executed 100 unique offline cases: 33 Mobile API (14 new guard cases, 19 existing), and 67 Admin API. Zero failed. The 14 guard cases cover eligibility, cross-society references, shift boundaries, multi-assignment filtering, selection binding and production flag rejection. The 23 database-backed integration cases remained blocked and were not rerun. Native navigation, active/suspended account behavior through real OTP, Admin separation, refresh and revocation under concurrent changes still require isolated integration. The new guard preview cases bring the cumulative project baseline to 128 offline passes.
