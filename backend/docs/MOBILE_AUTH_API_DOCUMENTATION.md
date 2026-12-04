# Mobile authentication API

Base path is /api/v1. The Expo client uses its existing public API URL configuration, with no backend secrets. All listed operations were mounted before this change. No alias or duplicate authentication route was added.

| Method and path | Contract |
| --- | --- |
| POST /auth/otp/send | countryCode and mobileNumber. Sends the same challenge-shaped response regardless of enrollment. |
| POST /auth/otp/resend | challengeId. Rotates the challenge under cooldown and quota rules. |
| POST /auth/otp/verify | challengeId, six-digit otp, and device metadata. Returns tokens, user, isNewUser, membershipStatus and nextAction. A correct OTP for an unknown number creates a restricted account (no roles, no society access, nextAction COMPLETE_PROFILE); a wrong OTP never creates anything. Society access follows only from join-request approval. Suspended accounts retain ACCOUNT_SUSPENDED and receive no tokens. |
| POST /auth/refresh | refreshToken. Rotates the token on the existing mobile session. |
| GET /auth/me | Mobile bearer. Returns the account and current membership context. |
| GET /auth/sessions | Mobile bearer. Account session list with optional before cursor. |
| DELETE /auth/sessions/:id | Mobile bearer. Revokes an owned session under the existing policy. |
| POST /auth/logout | Mobile bearer. Revokes current session. |
| POST /auth/logout-all | Mobile bearer. Account-wide revocation. |
| GET /residents/me/memberships | Mobile bearer. Lists authorized active resident memberships. |
| POST /auth/switch-society | Mobile bearer and societyId. Selects an authorized society with a single eligible flat. |
| POST /auth/switch-membership | Mobile bearer and membershipId. Selects an authorized membership. |

There are nine core auth-router operations and three existing selection or membership operations. Resident dashboard data is separately served by GET /dashboard/resident. Authorization uses database membership, society, flat and block checks. JWT identity does not assert a guard role. Guard login and guard dashboard are still pending.

## Isolated guard preview

The header above describes the deployed resident API. Six guard operations are registered only with GUARD_AUTH_TEST_PREVIEW=1 in NODE_ENV=test. Existing OTP, refresh, me and logout operations are reused. OTP and me report SECURITY_GUARD in the existing roles array only for an eligible assignment. The preview never grants Admin access.

| Method | Path relative to /api/v1 | Result |
| --- | --- | --- |
| GET | /guard/profile | Safe guard account projection |
| GET | /guard/assignments | Eligible shifts and current selection |
| GET | /guard/gates | Deduplicated gates from eligible shifts |
| GET | /guard/current-shift | Active shift, or 409 when selection is needed |
| POST | /guard/select-assignment | Select a verified shiftId for this mobile session |
| GET | /guard/dashboard | Projected guard profile and active assignment |

All six require a mobile bearer session and recheck assignment eligibility. Unassigned users receive 403. A multi-assignment account must select a shift before reading the dashboard. These preview operations are absent from production and the existing production API inventory.
