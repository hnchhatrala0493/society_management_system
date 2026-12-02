# Mobile OTP implementation report

Mobile verification now looks up the existing account after OTP verification and never upserts a user. It resolves resident membership before session creation and conditionally updates the active account with the observed authVersion. Existing provisioned accounts without an approved membership retain restricted onboarding and receive no resident role. Resident data endpoints continue to enforce active, authorized membership. Admin login keeps its existing authorization callback and session channel.

The Expo sign-in already sends, resends and verifies against the mounted endpoints. It uses its existing number and OTP UI, secure storage, request timeout, session restoration, and membership navigation. No mobile screen source was changed.

The canonical Admin SecurityGuard record links user and society. Gate and shift assignments are prepared schemas, and there is no integrated guard dashboard or verified guard authorization flow. This pass does not infer guard rights from phone ownership, a UI choice, or a role label. Guard enrollment, current gate and shift resolution, permissions, enabled modules, role navigation, and authorized native verification remain pending. Resident wing and full dynamic capability projections also remain pending. No new database collections or routes were added.

## Guard preview implementation

The approved guard account link is read from the existing securityguards collection. Shifts, gates and societies are read from their canonical collections. The preview requires an active guard, gate and society plus a scheduled shift in the half-open interval startsAt <= now < endsAt. An optional shift ID on the existing mobile session carries the selection through normal token refresh. The new screen uses existing components and OTP/session transport to display a greeting, guard name, society, gate, shift, assignment selection and logout. The current operational schemas do not provide gate-scoped visitor, delivery and staff counts, so the dashboard omits those counts. Native navigation, automatic guard dashboard routing after a cold restart and real permissions/persistence verification remain open.
