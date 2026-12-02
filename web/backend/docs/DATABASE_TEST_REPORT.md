# Database test and implementation report

## Observed verification

- 100 source collection definitions: 35 canonical models reused, 63 new prepared models, and 2 prior inactive MPIN schemas.
- 143 declared non-implicit indexes: 54 canonical, 85 new proposed, 4 prior inactive MPIN. No physical collection or index was inspected or created. No existing record or model was changed.
- 85 offline cases passed: 46 baseline (18 Landing Page, 8 Admin Web, 9 Admin API foundation, 11 Mobile API foundation), 20 MPIN preparation, and 19 database-plan cases. The Admin total was 48.
- Admin Web lint and TypeScript/Vite production build passed. Admin API lint, strict TypeScript check and production compile passed. Mobile API and Landing Page production builds passed. A separate clean Windows checkout installed both backend lockfiles and passed Admin compile and 48 Admin tests. The clean run did not load application environment files.
- Offline inventory, schema registration/validation and seed preview ran. Tests covered strict fields, required IDs, exact currency and money, date ranges, publication requirements, empty registration, collection collisions, tenant predicate shape, JSON projections, index declarations, safe target configuration and insert-only seed updates.
- During development the native-driver index declaration type mismatch and lint cause finding were resolved; a reserved Mongoose migration field was renamed before release. The offline tests still emit a Mongoose validateSync deprecation warning. No pre-existing application defect was confirmed or changed.
- MongoDB/Redis integration, database-connected dry-runs, index enforcement, replay/idempotence across database processes, physical cleanup, and observed data preservation were not executed. Both approved isolated test URLs remain unavailable. No production connection, record, credential, payment, subscription or existing deployment setting was used.

## Module inventory

Counts are mutually exclusive by module. Proposed collection count includes canonical, prepared and inactive definitions. Tests are cross-cutting; they are not counted again per module.

| Module | Proposed collections | Existing collections | New models | Updated models | Physical collections verified | Tests passed | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Authentication | 5 | 3 | 0 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Society and property | 8 | 6 | 2 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Residents and committee | 4 | 2 | 2 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Roles and permissions | 7 | 6 | 1 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Security, visitors and staff | 14 | 4 | 10 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Vehicles and parking | 4 | 2 | 2 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Maintenance and finance | 12 | 1 | 11 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Complaints | 4 | 0 | 4 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Community and facilities | 9 | 5 | 4 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Documents, assets and vendors | 4 | 1 | 3 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Subscriptions | 5 | 0 | 5 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Demo and brochure | 7 | 1 | 6 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| AI | 5 | 0 | 5 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Notifications | 4 | 1 | 3 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Platform settings | 2 | 2 | 0 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |
| Audit, reporting and system | 6 | 1 | 5 | 0 | 0 | Cross-cutting offline suite; see notes | BLOCKED for live verification |

## Decisions

| Area | Decision | Basis |
| --- | --- | --- |
| Database architecture | AMBER | Additive design and reconciled inventory, with service contracts and live scope verification pending |
| Mongoose model implementation | GREEN | Offline definition, registry and validation checks passed for the prepared scope |
| Database initialization | BLOCKED | No approved isolated MongoDB endpoint |
| Migration verification | BLOCKED | No connected dry-run, concurrency, idempotence or recovery evidence |
| Integration testing | BLOCKED | Approved MongoDB and Redis unavailable |
| Production readiness | BLOCKED | No live verification, reviewed production migration, or security sign-off |

Next: obtain approved isolated MongoDB and Redis, validate the endpoints, and run the controlled dry-run and narrow initialization smoke tests after explicit approval. No production write command is provided by the prepared CLI.
