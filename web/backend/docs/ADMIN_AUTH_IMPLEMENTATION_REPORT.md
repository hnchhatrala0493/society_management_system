# Admin Portal authentication implementation

3 December 2026

The portal already mounted send, resend, verify, refresh, bootstrap, society listing and switching, and session management. React already provided the OTP and society-picker screens, in-memory access tokens, cookie restoration, protected routes and logout. The missing roles, permissions, modules and navigation endpoints now share the same server-derived bootstrap context.

OTP verification now returns that context with the access credentials. React seeds its bootstrap query from the response and applies platform navigation returned by the server. Existing account authorization uses platform IDs or the canonical user platform-role field for Super Admin, and approved AdminGrant records on active societies for society users. Resident and guard membership alone confer no portal assignment. Chairman, Secretary and Treasurer are custom templates assigned through existing society policy IDs. Custom permissions are bounded by the base role, society policy and registry.

The portal reuses the shared challenge, provider, token and session logic. It provisions an unknown canonical user only for an active committee invitation, preserving invited onboarding. It writes successful logins to the existing audit collection. Session listing and revocation are scoped to the portal channel. Platform society management, demo requests, settings and audit access retain the existing server guards. A commercial subscription entitlement model and management workspace were absent from this implementation and remain open.

Source-declared collections include `users`, `sessions`, `devices`, `societies`, `societymemberships`, `admingrants`, `societycommittees`, `societyrolerevisions`, `societyrolebaselines`, `portalroletemplates`, `portalmodules`, `portalpermissions`, `societysettings` and `auditlogs`. Portal role assignments and permissions live in the existing policy records. The canonical user schema uses normalized international `mobileNumber` and declares a unique index. Physical collection and index inspection remained blocked.

The 215-criterion denominator and aggregate scores stay at 36.3% implemented and 0.9% verified pending live evidence. [Test evidence](ADMIN_AUTH_TEST_REPORT.md)
