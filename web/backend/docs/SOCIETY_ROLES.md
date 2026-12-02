# Society Roles & Permissions

Open **Roles and Permissions** from the Super Admin sidebar. Search for a society by name, code, or city, then choose a role. The matrix lists the actions backed by existing portal APIs. Scope is **Society**. Finer scopes require enforcement for every query, export, aggregate, and record mutation in the affected module.

System roles retain their existing assignment and eligibility rules. The roadmap templates for Chairman, Secretary, Treasurer, and Helpdesk Executive suggest supported portal base roles. New custom roles start with dashboard access. Assigning a custom role requires an existing approved grant for the same base role and society. The editor protects the Society Admin grant from delegation and requires dashboard access for all portal roles. Deleting or deactivating a custom role requires removing its recorded assignments first.

A user's effective permissions are the intersection of the approved base role, the society's system role policy, any matching custom role, platform flags, and existing society settings. Mobile resident and guard roles, subscription entitlements, and finer data scopes require separate integration.

Role policies are append-only MongoDB revisions indexed by society and version. A single insertion publishes the role, assignment, and audit changes together. Allowed codes inside each role represent its allowed RolePermissions. The revision records who made the change, its timestamp, and the previous and new values. Revision zero uses a stored baseline specific to each society. Mutations require the latest version and a change reason. A simultaneous save returns HTTP 409. The backend rechecks the latest policy and active registry with each protected request. The portal refreshes its permission view every 10 seconds while active.

## Registry migration

From `web/backend`, run `npm run build`, then `npm run seed:roles -- --dry-run` to count missing module, permission, role template, and society baseline records. Run `npm run seed:roles` to insert them. The script uses the backend's `MONGODB_URI` and reports pending inserts. Module codes, permission codes, template codes, and society baselines have unique indexes. Existing records, policy revisions, grants, and audit history are preserved on reruns. Server startup seeds missing shared registry entries. Newly created societies get a baseline when first accessed.

## API under `/api/v1`

Administrative endpoints require a platform administrator bearer token. Mutations require the approved portal origin, `X-MyEgate-Portal: 1`, JSON content, `version`, and `reason`. Society IDs are MongoDB IDs. Role IDs are system role codes or generated custom role codes.

| Method | Path | Additional input |
| --- | --- | --- |
| GET | `/societies` | Search and paginate societies the caller can access |
| GET | `/modules`, `/societies/:societyId/modules` | Active registry. Non-platform callers see only modules their society permissions allow |
| GET | `/permissions`, `/permissions/catalog` | Supported actions, scopes, and templates |
| GET, POST | `/societies/:societyId/roles` | Create with `name`, `description`, and `base` |
| GET, PATCH, DELETE | `/societies/:societyId/roles/:roleId` | Edit with `name`, `description`, and `active` |
| GET, PUT | `/societies/:societyId/roles/:roleId/permissions` | Save with `scope: "SOCIETY"` and `changes: [{ code, isAllowed }]`. Full `permissions` lists remain supported for existing API clients |
| GET | `/societies/:societyId/roles/:roleId/permission-matrix` | Saved role, supported actions, and defaults at the current policy version |
| POST | `/societies/:societyId/roles/:roleId/reset-permissions` | Restore the base template |
| POST | `/societies/:societyId/roles/:roleId/duplicate` | New `name` |
| GET | `/societies/:societyId/roles/:roleId/users` | Optional `page` |
| POST | `/societies/:societyId/users/:userId/roles` | Assign with `roleId` |
| DELETE | `/societies/:societyId/users/:userId/roles/:roleId` | Remove the custom assignment |
| GET | `/societies/:societyId/permission-audit-logs` | Optional `page` |
| GET | `/auth/me/permissions` | Effective permissions for the authenticated session's active society |

The template preview copies permission codes as a draft. Saving validates them against the destination base role. It does not copy users, assignments, or source society data.
