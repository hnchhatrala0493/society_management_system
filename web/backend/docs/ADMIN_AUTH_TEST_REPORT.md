# Admin Portal authentication test report

3 December 2026

| Suite | Passed | Failed | Blocked |
| --- | ---: | ---: | ---: |
| Admin Backend offline | 71 | 0 | 0 |
| Admin Frontend offline | 8 | 0 | 0 |
| Mobile Backend offline | 33 | 0 | 0 |
| Database-backed Admin and Mobile suites | 0 | 0 | 23 |

The 112 passing cases are unique within this checkpoint. They are a current execution count. Earlier checkpoints remain historical. An initial Admin suite attempt timed out during MPIN route verification. A later attempt found an incorrect expected phone number in a new fixture. The final run used a 30-second Jest CLI timeout and the corrected fixture.

Both Admin apps passed ESLint and TypeScript production builds. The Admin Backend was rebuilt in a fresh output directory after Windows denied overwriting existing build files. Git whitespace checks and a local added-line secret pattern scan passed.

Playwright with an intercepted API checked the login and OTP form at 320, 360, 375, 390, 430, 768, 1024, 1280, 1440 and 1920 pixels. Both screens fit every width. The flow covered input validation, OTP rejection, resend, login, society selection, HttpOnly-cookie session restoration and logout.

The offline suites cover normalized phone inputs, unknown and suspended accounts, Redis failure, OTP throttling, session-channel scope, authorization policy and existing mobile regression cases. The isolated integration variables were absent. Live role login, provider delivery, Redis concurrency, physical database indexes, authenticated tenant boundaries, and end-to-end business regressions for dashboards, society management, demo requests and brochure fulfillment remain unverified.
