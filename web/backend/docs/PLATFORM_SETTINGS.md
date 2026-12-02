# Platform Settings

Open **Platform Settings** from the Super Admin sidebar or visit `/super-admin/platform-settings`. The previous settings URL redirects here. Existing Society Settings continue to use their society-scoped APIs.

The registry covers general identity and locale defaults, branding, landing content, mobile metadata, demo intake, feature flags, and public maintenance announcements. The demo switch and `demoBooking` feature flag both apply at the public submission API. Other registry flags can restrict permissions for supported society portal modules. Society assignments and local settings remain required even when the platform flag is on. These flags apply to the web portal and do not change mobile routes. The landing site uses the saved public copy and branding. A maintenance announcement is informational. Platform-wide read-only mode and mobile version enforcement are separate capabilities.

All administrative routes require a web-admin bearer token with platform administrator access. Mutations require the configured portal origin and `X-MyEgate-Portal: 1`. Write requests include a current integer `version` and a `reason` of at least five characters. Use the current snapshot after a `409 SETTING_VERSION_CONFLICT`. Saved revisions are append-only. Rollback and reset create new revisions with changes, actor, time, and request ID. Version 0 represents registry defaults. Instances refresh cached category snapshots after two seconds.

| Method | Endpoint under `/api/v1` | Inputs |
| --- | --- | --- |
| GET | `/platform-settings`, `/platform-settings/categories`, `/platform-settings/category/:category` | Categories, field descriptors and snapshots |
| PATCH | `/platform-settings/category/:category` | `version`, `reason`, `values` containing changed fields |
| PATCH | `/platform-settings/:key` | A qualified key such as `general.name`, plus `version`, `reason`, `value` |
| GET | `/platform-settings/history`, `/platform-settings/history/:key` | Optional `page`; category filter on the history list |
| POST | `/platform-settings/rollback` | `category`, `version`, `targetVersion`, `reason` |
| POST | `/platform-settings/reset-category` | `category`, `version`, `reason` |
| POST | `/platform-settings/branding/upload` | Image MIME and base64 `data`; max 2 MiB PNG, JPEG or WebP |
| GET / PATCH | `/feature-flags`, `/feature-flags/:id` | Registry-backed switches; patch with `version`, `reason`, `enabled` |
| GET | `/public/platform-config`, `/public/branding`, `/public/mobile-config`, `/public/landing-config` | Explicit public response fields |

Uploaded branding assets are public. Clearing a setting removes its active use, while earlier revisions keep assets needed for rollback. Native launcher and splash changes require a new mobile build. Build-generated social metadata still uses the deployment configuration, while browser-loaded metadata uses supported public overrides.

Society registration can be paused for both new registrations and drafts. The separate activation setting creates new registrations as inactive when they would otherwise start active. Existing society statuses and tenant access are unaffected.

For a same-origin landing deployment, forward `/api/v1/public/` and `/api/demo-requests` to the portal API. For separate origins, set `VITE_DEMO_API_ORIGIN` on the landing app. Existing secure environment configuration continues to manage operational OTP providers, session policy and credentials. The settings API accepts no provider credentials.
