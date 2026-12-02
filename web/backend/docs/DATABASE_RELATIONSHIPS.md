# Database relationships

Canonical shared models are imported by the Admin API from backend/src. The proposed models are opt-in definitions in web/backend/src/database-plan. They are not on either application's startup path.

```mermaid
erDiagram
  USER ||--o{ SESSION : authenticates
  USER ||--o{ DEVICE : installs
  USER ||--o{ SOCIETY_MEMBERSHIP : holds
  SOCIETY ||--o{ SOCIETY_MEMBERSHIP : scopes
  SOCIETY ||--o{ BLOCK : contains
  BLOCK ||--o{ FLOOR : contains
  BLOCK ||--o{ WING : optionally_contains
  WING ||--o{ WING_FLOOR_PLACEMENT : places
  FLOOR ||--o| WING_FLOOR_PLACEMENT : optional
  FLOOR ||--o{ FLAT : locates_by_block_and_number
  FLAT ||--o{ SOCIETY_MEMBERSHIP : home
  SOCIETY_MEMBERSHIP ||--o{ OCCUPANCY_PERIOD : preserves_history
  SOCIETY_MEMBERSHIP ||--o{ FAMILY_MEMBER : relates
  SOCIETY ||--o{ ADMIN_GRANT : grants
  USER ||--o{ ADMIN_GRANT : assigned
  SOCIETY ||--o{ SOCIETY_ROLE_REVISION : configures
  ADMIN_GRANT ||--o{ ROLE_SCOPE_BINDING : proposed_scope
  SOCIETY ||--o{ VISITOR : records_visits
  VISITOR ||--o| VISITOR_VISIT_DETAIL : additive_detail
  VISITOR_IDENTITY ||--o{ VISITOR_VISIT_DETAIL : identifies
  GATE ||--o{ VISITOR_VISIT_DETAIL : records
  FLAT ||--o{ MAINTENANCE_BILL : billed
  MAINTENANCE_BILL ||--o{ MAINTENANCE_BILL_ITEM : contains
  MAINTENANCE_BILL ||--o{ PAYMENT : settles
  PAYMENT ||--o| RECEIPT : acknowledges
  SUBSCRIPTION_PLAN ||--o{ SUBSCRIPTION : versions
  SUBSCRIPTION ||--o{ SUBSCRIPTION_INVOICE : snapshots
  PRODUCT_BROCHURE ||--o{ BROCHURE_EMAIL_LOG : attached_version
  BROCHURE_REQUEST ||--o{ BROCHURE_EMAIL_LOG : tracks
  AI_DOCUMENT ||--o{ AI_DOCUMENT_CHUNK : splits
  AI_CONVERSATION ||--o{ AI_MESSAGE : contains
```

Wing placement is optional and retains existing block/floor numbering. Duplicating floor numbers within a block across wings would need an approved index and query migration. Current residency remains based on User, SocietyMembership and Flat. OccupancyPeriod is a future history extension, with one active history period per membership. Non-overlap, floor/block consistency and cross-reference ownership must be enforced by future service transactions, not by the diagram.

Global role templates and platform admins remain separate from society grants. Scope bindings do not confer permissions by themselves. Existing permission ceilings and active society checks remain authoritative. Proposed visitor detail separates identity/passage links from current Visitor records without moving existing documents.
