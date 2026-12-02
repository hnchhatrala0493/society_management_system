# Dummy data insertion verification

Six records were requested. Zero were inserted, zero verified, zero failed during insertion, and all six remain blocked at preflight. No collection or index was created or changed. Database persistence, relationships and duplicate prevention remain unverified against MongoDB.

| Collection | Model | Inserted | Verified | Status |
| --- | --- | ---: | ---: | --- |
| societies | Society | 0 | 0 | Blocked |
| blocks | Block | 0 | 0 | Blocked |
| flats | Flat | 0 | 0 | Blocked |
| users | User | 0 | 0 | Blocked |
| societymemberships | SocietyMembership | 0 | 0 | Blocked |
| visitors | Visitor | 0 | 0 | Blocked |

## Guarded commands

Run from web/backend after the connection report identifies an approved and transaction-capable isolated endpoint. The tooling uses canonical schemas and requires that all six collections already exist. It requires a unique 8-40 character lowercase DB_DEMO_RUN_ID for fixture operations. For a write, set DB_PLAN_CONFIRM to the approved DB_PLAN_NAME and explicitly approve all six canonical collection names through DB_PLAN_COLLECTIONS.

- npm run db:seed:demo validates and saves in dependency order inside one transaction. It uses run-derived ObjectIds, checks existing records before reuse and refuses unexpected field or identity differences. It does not overwrite other records. Synthetic phone values use the reserved fictional 202-555-01xx range. An existing unique-key collision fails the transaction.
- npm run db:seed:verify reads the same run-derived IDs and verifies fields, reference IDs and timestamp types without writing. Repeat the seed with the same run ID to check that no duplicate records are inserted.
- npm run db:seed:cleanup requires separate approval. It also requires DB_DEMO_CLEANUP_CONFIRM to match that run ID. It checks identity and fields before deleting those exact records in reverse dependency order within a transaction. Cleanup was not executed.

The membership's existing save hook enforces the resident role and verifies that the flat belongs to the society. Post-write checks include society-to-block, flat-to-block, membership-to-user and visitor-to-flat relationships. Data relationships do not establish API-level tenant authorization. OTP, MPIN, mail, SMS, and push are outside this fixture.

## Atlas-specific approval checkpoint

This pass requested six fixture records and inserted and verified zero. Relationships, transaction rollback, and duplicate prevention remain unverified. The six-record fixture requires a successful approved read-only Atlas check and subsequent write approval. Any missing collection, required index or prerequisite data requires separate approval. Cleanup remains a separately approved operation.
