# Database seed guide

The prepared reference vocabulary contains four inactive sample defaults, covering complaint, visitor, vehicle and facility categories. It contains no real people, live notifications, fake financial transactions or unapproved plan prices.

Run npm.cmd --prefix web/backend run db:seed:dry-run for an offline preview. To execute after test-only approval, follow DATABASE_MIGRATION_GUIDE.md, initialize referencecategories, retain the matching DB_PLAN_CONFIRM value, then run npm.cmd --prefix web/backend run db:seed. The command requires the applied collection version and uses a unique group/code key and set-on-insert. Existing custom fields or labels are preserved. Real idempotence remains an integration gate.

Global registry/module/permission seeds are already implemented by the existing Admin API role-registry workflow and were not duplicated. Keep existing roles and grants intact. Platform setting defaults are supplied by the existing validated registry. Review notification template content and localization before adding template seeds; no active default delivery template is seeded here. Development users and approved fixtures remain separate workflows and must never run against production.
