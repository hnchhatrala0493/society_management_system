# Implementation tracker

| Phase | Work | Status |
| --- | --- | --- |
| 1 | Passwordless OTP, provider adapters, MongoDB and Redis, auth middleware, device sessions, guarded legacy migration | Implemented and locally verified. Nine Jest checks and nine MongoDB/Redis integration tests passed. Live provider acceptance requires configured credentials and an approved test number. |
| 2 | Resident profile, society/flat models, resident role validation and membership switching support the dashboard. Avatar uploads, onboarding requests, and admin approval routes remain pending. | Partial |
| 3 | Dashboard data is implemented. App bootstrap, visitor invitations and approval, QR passes and gates remain pending. | Partial |
| 4 | Deliveries, family, notices, maintenance, notifications, background jobs and authenticated Socket.IO | Pending |
| 5 | OTP login, SecureStore and the dashboard are integrated. Device smoke tests and additional module integration remain pending. | Partial |

Verify each phase before replacing the corresponding mobile demo data. Billing, payments, subscriptions, amenities, and community features are outside the core delivery.
