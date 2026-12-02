# Visual Baseline Report

Playwright with installed Chrome, browser sandbox enabled, reduced motion, freshly built local frontend and API, and an isolated MongoDB/Redis fixture. The OTP input was empty and masked. The form was photographed before fixture contact data was entered. The screenshots contain fictional or product fixture data.

| Screens | Viewports |
|---|---|
| Login, OTP verification, Super Admin Dashboard, Society Admin Dashboard, Society Management, Roles & Permissions, Platform Settings, Resident Management, Visitor Management, Book a Demo, Landing Page | 1920×1080, 1440×900, 1280×800, 1024×768, 768×1024, 430×932, 375×812 |

The visual-baseline directory contains 77 PNGs, the measured viewport results, and the admin browser network summary. Image checks found zero broken loaded images. Login had a 391 px document at the 375 px viewport. The remaining 76 captures had matching document and viewport widths. A dedicated Security Guard Management web page was not located. The guards API is present. Native guard verification remains blocked.

For future comparisons, build the current frontend with the isolated API origin, seed a disposable database with the development fixture, reuse the installed Playwright Chrome channel with its sandbox enabled, set the same viewport sizes and reduced motion, wait for the screen and fonts, and capture the matching route and state. Capture any intentional UI change separately and preserve the original screenshots. This baseline establishes current visuals for future comparisons.


## 2026-12-01 ? Independent quality gate rerun

At 375px the original form track was 343px inside the 327px card. The corrected track matches the card. Matched 375?900 screenshots: [before](verification-2026-12-01/login-overflow/login-375-before.png) and [after](verification-2026-12-01/login-overflow/login-375-after.png). The current-build focus screenshot is in the same directory. The authorized baseline remains unchanged.

## 2026-12-01 — Independent gate evidence refresh

All nine widths passed the current Chrome focus and document-width assertions. The 375px correction was already reviewed and recorded in the before/after pair above. All 77 approved baseline PNGs remain unchanged. Authenticated screen comparison remains dependent on the approved database runtime.
