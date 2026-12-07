# Society service directory

Society Admins list local service providers (plumber, electrician, AC repair, ...). Approved residents see the active ones in the Resident App.

| Method and path (`/api/v1`) | Served by | Who |
| --- | --- | --- |
| `GET /service-categories` | Resident API and Admin API | signed-in account / `services:read` |
| `GET /admin/society-services` | Admin API | `services:read` |
| `GET /admin/society-services/:id` | Admin API | `services:read` |
| `POST /admin/society-services` | Admin API | Society Admin with `services:manage` |
| `PUT /admin/society-services/:id` | Admin API | Society Admin with `services:manage` |
| `PATCH /admin/society-services/:id/status` | Admin API | Society Admin with `services:manage` |
| `DELETE /admin/society-services/:id` (archives) | Admin API | Society Admin with `services:manage` |
| `GET /resident/society-services` | Resident API | approved, current resident |

Shared code: `backend/src/society-services`. Admin routes: `web/backend/src/society-services-admin.ts`.

## Rules

- **Society.** The Admin API uses the administrator's active society; the Resident API uses the active membership. Neither accepts `societyId` or `blockId` from the client (400). An id from another society answers 404.
- **Blocks.** `SELECTED_BLOCKS` needs at least one active block of the society. Residents see a provider when it covers all blocks or their own block.
- **Hidden from residents:** inactive providers, archived providers, and providers whose category is inactive.
- **Contacts** need a country code (`+91 98765 43210`), are checked for validity, and are stored as E.164 text. Landlines and toll-free numbers are allowed. The alternate number is optional and must differ from the primary.
- **PUT** replaces all editable fields: an omitted optional field is cleared. Status changes only through `PATCH .../status`.
- **Audit log:** `service_provider.created`, `.updated` (with changed fields), `.activated`, `.deactivated`, `.archived`.

## Admin: add a provider

Portal writes also need an allowed `Origin` and the header `X-MyEgate-Portal: 1`.

```http
POST /api/v1/admin/society-services
Authorization: Bearer <portal access token>

{
  "categoryId": "6b16434ab75ff7c3e3e49a01",
  "providerName": "Ramesh Plumbing",
  "serviceName": "Tap, pipe and leak repair",
  "primaryContact": "+91 98765 43210",
  "alternateContact": "+91 22 2345 6789",
  "description": "Visiting charge applies",
  "availableTiming": "Mon–Sat, 9 AM – 6 PM",
  "coverage": "SELECTED_BLOCKS",
  "blockIds": ["6b16434ab75ff7c3e3e49a02"],
  "isActive": true
}
```

```json
{
  "success": true,
  "message": "Request completed successfully",
  "data": {
    "id": "6b16434ab75ff7c3e3e49a03",
    "providerName": "Ramesh Plumbing",
    "serviceName": "Tap, pipe and leak repair",
    "category": { "id": "6b16434ab75ff7c3e3e49a01", "name": "Plumbing", "slug": "plumbing", "icon": "plumbing", "isActive": true },
    "primaryContact": "+919876543210",
    "alternateContact": "+912223456789",
    "description": "Visiting charge applies",
    "availableTiming": "Mon–Sat, 9 AM – 6 PM",
    "address": null,
    "coverage": "SELECTED_BLOCKS",
    "blocks": [{ "id": "6b16434ab75ff7c3e3e49a02", "name": "A Wing", "code": "A" }],
    "isActive": true,
    "createdAt": "2026-12-07T05:30:00.000Z",
    "updatedAt": "2026-12-07T05:30:00.000Z"
  },
  "meta": {}
}
```

An invalid number answers 400:

```json
{ "success": false, "message": "Enter a valid contact number with its country code, for example +91 98765 43210",
  "error": { "code": "INVALID_CONTACT", "details": [{ "path": "primaryContact", "code": "invalid" }] }, "requestId": "..." }
```

Other codes: `INVALID_CATEGORY`, `BLOCKS_REQUIRED`, `INVALID_BLOCK`, `VALIDATION_ERROR` (400); `ADMIN_ACCESS_REQUIRED` (403); `SERVICE_PROVIDER_NOT_FOUND` (404).

`GET /admin/society-services?status=active|inactive|all&categoryId=&search=&page=1&limit=20` answers `{ items, counts: { active, inactive }, pagination: { page, limit, total, hasMore } }`.

## Resident: list services

`GET /resident/society-services?categoryId=&search=&page=1&limit=20`. `search` matches provider, service and category names.

```json
{
  "society": { "id": "6b16434ab75ff7c3e3e49a00", "name": "Lake View" },
  "categories": [{ "id": "6b16434ab75ff7c3e3e49a01", "name": "Plumbing", "slug": "plumbing", "icon": "plumbing", "count": 1 }],
  "items": [{ "id": "6b16434ab75ff7c3e3e49a03", "providerName": "Ramesh Plumbing", "serviceName": "Tap, pipe and leak repair",
    "category": { "id": "6b16434ab75ff7c3e3e49a01", "name": "Plumbing", "slug": "plumbing", "icon": "plumbing" },
    "primaryContact": "+919876543210", "alternateContact": "+912223456789", "description": "Visiting charge applies",
    "availableTiming": "Mon–Sat, 9 AM – 6 PM", "address": null }],
  "pagination": { "page": 1, "limit": 20, "total": 1, "hasMore": false }
}
```

(This is `data` in the usual envelope.) `MEMBERSHIP_REQUIRED` (403): no approved membership. `SELECT_MEMBERSHIP` (409): several flats and none selected.

## Categories

Both APIs create the indexes and add missing default categories at startup. A renamed or deactivated category is never reset. To manage them (after `npm run build`, against `MONGODB_URI`):

```
npm run service-categories -- list
npm run service-categories -- add --name "Tailor" --slug tailor --order 125
npm run service-categories -- deactivate --slug tailor
```

## Societies with customised roles

The new permissions are granted once to default roles. A society whose role permissions a Super Admin has already saved keeps its saved set, so the Super Admin must enable **Service directory** for it in the role permission matrix before the menu appears.
