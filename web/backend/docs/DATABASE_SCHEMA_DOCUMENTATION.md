# Database schema documentation

Fields and index declarations below come from the compiled models. The recursive source schemas remain authoritative for embedded array item fields, custom validators and service-level rules. Missing defaults mean no explicit default. Raw identifiers use ObjectId where declared; a ref is schema metadata and does not enforce existence or tenant ownership. Status, Mongoose type, required flag and defaults describe declarations rather than live database state.

## users

Purpose: Authentication persistence for User. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/super-admin/societies/:id/admins/:userId`, `GET /api/v1/admin/bootstrap`, `GET /api/v1/admin/dashboard/occupancy`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/pending-approvals`, `GET /api/v1/admin/guards`, `GET /api/v1/admin/residents`, `GET /api/v1/admin/residents/export`, `GET /api/v1/admin/search`, `GET /api/v1/admin/societies`, `GET /api/v1/admin/societies/:id/members`, `GET /api/v1/auth/me`, `GET /api/v1/societies/:societyId/roles/:roleId/users`, `GET /api/v1/super-admin/admins`, `GET /api/v1/super-admin/societies/:id/admins`, `GET /api/v1/super-admin/users`, `PATCH /api/demo-requests/:id/assign`, `POST /api/v1/auth/dev/login`, `POST /api/v1/auth/logout-all`, `POST /api/v1/auth/otp/verify`, `POST /api/v1/auth/refresh`, `POST /api/v1/super-admin/societies`, `POST /api/v1/super-admin/societies/:id/admins`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| mobileNumber | String | True | - | {"match":"/^\\+[1-9]\\d{1,14}$/"} | - | False |
| fullName | String | False | - | {"maxlength":100} | - | False |
| countryCode | String | True | - | - | - | False |
| mobileVerifiedAt | Date | False | - | - | - | False |
| email | String | False | - | - | - | False |
| avatar | String | False | - | - | - | False |
| platformRoles | Array | False | [] | {"enum":["SUPER_ADMIN"]} | - | False |
| profileCompleted | Boolean | True | false | - | - | False |
| lastLoginAt | Date | False | - | - | - | False |
| authVersion | Number | True | 0 | - | - | False |
| status | String | True | "active" | {"enum":["active","suspended"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"mobileNumber":1},{"unique":true}]`.

## sessions

Purpose: Authentication persistence for Session. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/auth/sessions/:id`, `DELETE /api/v1/super-admin/societies/:id/admins/:userId`, `GET /api/v1/admin/bootstrap`, `GET /api/v1/admin/societies`, `GET /api/v1/auth/me`, `GET /api/v1/auth/sessions`, `POST /api/v1/auth/dev/login`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/logout-all`, `POST /api/v1/auth/otp/verify`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/switch-society`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | User | False |
| authVersion | Number | True | - | - | - | False |
| channel | String | False | "mobile" | {"enum":["mobile","web-admin"]} | - | False |
| refreshHash | String | True | - | - | - | True |
| expiresAt | Date | True | - | - | - | False |
| device | Embedded | True | - | - | - | False |
| adminActiveSocietyId | ObjectId | False | - | - | Society | False |
| activeMembershipId | ObjectId | False | - | - | SocietyMembership | False |
| revokedAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"userId":1},{}]`, `[{"expiresAt":1},{"expireAfterSeconds":0}]`.

## devices

Purpose: Authentication persistence for Device. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | User | False |
| installationId | String | True | - | - | - | False |
| platform | String | True | - | {"enum":["ios","android","web"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"userId":1,"installationId":1},{"unique":true}]`.

## societies

Purpose: Society and property persistence for Society. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/super-admin/societies/:id`, `GET /api/v1/admin/bootstrap`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/societies`, `GET /api/v1/admin/societies/:id`, `GET /api/v1/admin/societies/:id/settings`, `GET /api/v1/admin/societies/:id/summary`, `GET /api/v1/admin/society`, `GET /api/v1/admin/society-setup`, `GET /api/v1/admin/society/settings`, `GET /api/v1/auth/me`, `GET /api/v1/auth/me/permissions`, `GET /api/v1/societies`, `GET /api/v1/societies/:societyId/modules`, `GET /api/v1/super-admin/admins`, `GET /api/v1/super-admin/dashboard`, `GET /api/v1/super-admin/societies`, `GET /api/v1/super-admin/societies/:id`, `GET /api/v1/super-admin/societies/:id/admins`, `GET /api/v1/super-admin/societies/:id/statistics`, `PATCH /api/v1/admin/societies/:id`, `PATCH /api/v1/admin/societies/:id/settings`, `PATCH /api/v1/admin/societies/:id/status`, `PATCH /api/v1/admin/society/settings`, `PATCH /api/v1/super-admin/societies/:id`, `PATCH /api/v1/super-admin/societies/:id/status`, `POST /api/v1/admin/societies`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/preview`, `POST /api/v1/auth/dev/login`, `POST /api/v1/auth/switch-society`, `POST /api/v1/super-admin/societies`, `POST /api/v1/super-admin/societies/:id/admins`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| name | String | True | - | - | - | False |
| societyCode | String | True | - | - | - | False |
| slug | String | False | - | - | - | False |
| societyType | String | False | - | - | - | False |
| registrationNumber | String | False | - | - | - | False |
| registrationDate | Date | False | - | - | - | False |
| establishedYear | Number | False | - | - | - | False |
| description | String | False | - | - | - | False |
| coverImage | String | False | - | - | - | False |
| addressDetails.addressLine1 | String | False | - | - | - | False |
| addressDetails.addressLine2 | String | False | - | - | - | False |
| addressDetails.area | String | False | - | - | - | False |
| addressDetails.landmark | String | False | - | - | - | False |
| addressDetails.city | String | False | - | - | - | False |
| addressDetails.district | String | False | - | - | - | False |
| addressDetails.state | String | False | - | - | - | False |
| addressDetails.country | String | False | - | - | - | False |
| addressDetails.postalCode | String | False | - | - | - | False |
| location.latitude | Number | False | - | - | - | False |
| location.longitude | Number | False | - | - | - | False |
| contact.officeMobile | String | False | - | - | - | False |
| contact.officeEmail | String | False | - | - | - | False |
| contact.emergencyMobile | String | False | - | - | - | False |
| contact.securityMobile | String | False | - | - | - | False |
| contact.website | String | False | - | - | - | False |
| contact.officeOpeningTime | String | False | - | - | - | False |
| contact.officeClosingTime | String | False | - | - | - | False |
| createdBy | ObjectId | False | - | - | User | False |
| updatedBy | ObjectId | False | - | - | User | False |
| deletedAt | Date | False | - | - | - | False |
| deletedBy | ObjectId | False | - | - | User | False |
| address | String | False | - | - | - | False |
| city | String | False | - | - | - | False |
| state | String | False | - | - | - | False |
| postalCode | String | False | - | - | - | False |
| country | String | False | "IN" | - | - | False |
| logo | String | False | - | - | - | False |
| cover | String | False | - | - | - | False |
| setup | Mixed | False | - | - | - | False |
| moduleConfig | Mixed | False | - | - | - | False |
| setupVersion | Number | False | 0 | - | - | False |
| setupLock | String | False | - | - | - | False |
| setupLockAt | Date | False | - | - | - | False |
| setupMaterialized | Boolean | False | - | - | - | False |
| timezone | String | False | "default" | {"validate":"validTimezone"} | - | False |
| status | String | True | "ACTIVE" | {"enum":["DRAFT","ACTIVE","INACTIVE","SUSPENDED","ARCHIVED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyCode":1},{"unique":true}]`, `[{"slug":1},{"unique":true,"sparse":true}]`, `[{"status":1,"city":1,"state":1},{}]`, `[{"city":1,"state":1},{}]`.

## blocks

Purpose: Society and property persistence for Block. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/blocks`, `GET /api/v1/admin/societies/:id/records/:resource`, `GET /api/v1/admin/societies/:id/summary`, `GET /api/v1/admin/society-setup`, `GET /api/v1/societies`, `GET /api/v1/super-admin/dashboard`, `GET /api/v1/super-admin/societies`, `GET /api/v1/super-admin/societies/:id/statistics`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| blockName | String | True | - | - | - | False |
| blockCode | String | True | - | - | - | False |
| totalFloors | Number | True | - | {"min":0,"validate":"isInteger"} | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"blockCode":1},{"unique":true}]`.

## flats

Purpose: Society and property persistence for Flat. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/occupancy`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/pending-approvals`, `GET /api/v1/admin/dashboard/recent-visitors`, `GET /api/v1/admin/flats`, `GET /api/v1/admin/residents`, `GET /api/v1/admin/residents/export`, `GET /api/v1/admin/search`, `GET /api/v1/admin/societies/:id/members`, `GET /api/v1/admin/societies/:id/records/:resource`, `GET /api/v1/admin/societies/:id/summary`, `GET /api/v1/admin/society-setup`, `GET /api/v1/societies`, `GET /api/v1/super-admin/dashboard`, `GET /api/v1/super-admin/societies`, `GET /api/v1/super-admin/societies/:id/statistics`, `PATCH /api/v1/admin/residents/:id/approval`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| blockId | ObjectId | True | - | - | Block | False |
| flatNumber | String | True | - | - | - | False |
| floorNumber | Number | True | - | {"validate":"isInteger"} | - | False |
| flatType | String | False | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"blockId":1,"flatNumber":1},{"unique":true}]`.

## societymemberships

Purpose: Residents and committee persistence for SocietyMembership. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/activities`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/occupancy`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/pending-approvals`, `GET /api/v1/admin/dashboard/resident-growth`, `GET /api/v1/admin/dashboard/summary`, `GET /api/v1/admin/residents`, `GET /api/v1/admin/residents/export`, `GET /api/v1/admin/search`, `GET /api/v1/admin/societies/:id/members`, `GET /api/v1/admin/societies/:id/summary`, `GET /api/v1/admin/society-setup`, `GET /api/v1/societies`, `GET /api/v1/super-admin/dashboard`, `GET /api/v1/super-admin/societies`, `GET /api/v1/super-admin/societies/:id/statistics`, `PATCH /api/v1/admin/residents/:id/approval`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | User | False |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| residentType | String | True | - | {"enum":["OWNER","TENANT","FAMILY_MEMBER"]} | - | False |
| role | String | True | - | {"enum":["RESIDENT_OWNER","RESIDENT_TENANT","FAMILY_MEMBER"]} | - | False |
| status | String | True | "PENDING" | {"enum":["PENDING","APPROVED","REJECTED","SUSPENDED","INACTIVE"]} | - | False |
| approvedBy | ObjectId | False | - | - | User | False |
| approvedAt | Date | False | - | - | - | False |
| moveInDate | Date | False | - | - | - | False |
| moveOutDate | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"userId":1,"societyId":1,"flatId":1},{"unique":true}]`, `[{"userId":1,"status":1},{}]`, `[{"societyId":1,"status":1,"flatId":1},{}]`, `[{"societyId":1,"approvedAt":1},{}]`.

## notifications

Purpose: Notifications persistence for Notification. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/notifications/:id`, `GET /api/v1/admin/bootstrap`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/notifications`, `GET /api/v1/admin/notifications/unread-count`, `GET /api/v1/admin/societies`, `GET /api/v1/auth/me`, `PATCH /api/v1/admin/notifications/:id/read`, `POST /api/v1/admin/notifications/read-all`, `POST /api/v1/auth/dev/login`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | User | False |
| societyId | ObjectId | True | - | - | Society | False |
| title | String | True | - | - | - | False |
| message | String | True | - | - | - | False |
| type | String | True | - | - | - | False |
| isRead | Boolean | True | false | - | - | False |
| readAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"userId":1,"societyId":1,"isRead":1},{}]`, `[{"userId":1,"societyId":1,"createdAt":-1},{}]`.

## visitors

Purpose: Security, visitors and staff persistence for Visitor. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/activities`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/recent-activity`, `GET /api/v1/admin/dashboard/recent-visitors`, `GET /api/v1/admin/dashboard/summary`, `GET /api/v1/admin/dashboard/visitor-activity`, `GET /api/v1/admin/search`, `GET /api/v1/admin/visitors`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| status | String | True | - | - | - | False |
| fullName | String | False | - | - | - | False |
| purpose | String | False | - | - | - | False |
| expectedAt | Date | False | - | - | - | False |
| checkedInAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"flatId":1,"status":1},{}]`, `[{"societyId":1,"createdAt":-1},{}]`, `[{"societyId":1,"checkedInAt":1},{}]`.

## deliveries

Purpose: Security, visitors and staff persistence for Delivery. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/activities`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/delivery-trends`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/recent-activity`, `GET /api/v1/admin/dashboard/summary`, `GET /api/v1/admin/deliveries`, `GET /api/v1/admin/search`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| status | String | True | - | - | - | False |
| carrier | String | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"flatId":1,"status":1},{}]`, `[{"societyId":1,"createdAt":-1},{}]`.

## maintenancerequests

Purpose: Maintenance and finance persistence for MaintenanceRequest. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/activities`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/maintenance-summary`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/recent-activity`, `GET /api/v1/admin/dashboard/summary`, `GET /api/v1/admin/maintenance/requests`, `GET /api/v1/admin/search`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| status | String | True | - | - | - | False |
| title | String | False | - | - | - | False |
| category | String | False | - | - | - | False |
| priority | String | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"flatId":1,"status":1},{}]`, `[{"societyId":1,"createdAt":-1},{}]`.

## notices

Purpose: Community and facilities persistence for Notice. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/activities`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/recent-activity`, `GET /api/v1/admin/dashboard/recent-notices`, `GET /api/v1/admin/search`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| blockId | ObjectId | False | - | - | Block | False |
| title | String | False | - | - | - | False |
| category | String | False | - | - | - | False |
| publishedAt | Date | True | - | - | - | False |
| expiresAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"blockId":1,"publishedAt":1},{}]`, `[{"societyId":1,"publishedAt":-1},{}]`.

## noticereads

Purpose: Community and facilities persistence for NoticeRead. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | User | False |
| societyId | ObjectId | True | - | - | Society | False |
| noticeId | ObjectId | True | - | - | Notice | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"userId":1,"noticeId":1},{"unique":true}]`.

## floors

Purpose: Society and property persistence for Floor. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/floors`, `GET /api/v1/admin/societies/:id/records/:resource`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| blockId | ObjectId | True | - | - | Block | False |
| floorNumber | Number | True | - | {"validate":"isInteger"} | - | False |
| label | String | False | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"blockId":1,"floorNumber":1},{"unique":true}]`.

## gates

Purpose: Security, visitors and staff persistence for Gate. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/societies/:id/records/:resource`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| name | String | True | - | - | - | False |
| direction | String | True | - | {"enum":["ENTRY","EXIT","BOTH"]} | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"name":1},{"unique":true}]`.

## parkingslots

Purpose: Vehicles and parking persistence for ParkingSlot. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/societies/:id/records/:resource`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| name | String | True | - | - | - | False |
| visitor | Boolean | True | false | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"name":1},{"unique":true}]`.

## amenities

Purpose: Community and facilities persistence for Amenity. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/societies/:id/records/:resource`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| name | String | True | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"name":1},{"unique":true}]`.

## emergencycontacts

Purpose: Society and property persistence for EmergencyContact. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `GET /api/v1/admin/societies/:id/records/:resource`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/records/:resource`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| name | String | True | - | - | - | False |
| phone | String | True | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"phone":1},{"unique":true}]`.

## societycommittees

Purpose: Residents and committee persistence for SocietyCommittee. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/committee/:recordId`, `DELETE /api/v1/super-admin/societies/:id/admins/:userId`, `GET /api/v1/admin/societies/:id/committee`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/committee`, `POST /api/v1/auth/otp/verify`, `POST /api/v1/super-admin/societies/:id/admins`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| phone | String | True | - | - | - | False |
| position | String | True | - | - | - | False |
| userId | ObjectId | False | - | - | User | False |
| acceptedAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"phone":1,"position":1},{"unique":true}]`, `[{"phone":1,"acceptedAt":1},{}]`.

## societydocuments

Purpose: Documents, assets and vendors persistence for SocietyDocument. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/documents/:recordId`, `GET /api/v1/admin/societies/:id/documents`, `GET /api/v1/admin/societies/:id/documents/:recordId`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/documents`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| name | String | True | - | - | - | False |
| kind | String | True | - | - | - | False |
| mime | String | True | - | - | - | False |
| bytes | Number | True | - | - | - | False |
| uploadedBy | ObjectId | True | - | - | User | False |
| content | Buffer | True | - | - | - | True |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"createdAt":-1},{}]`.

## auditlogs

Purpose: Audit, reporting and system persistence for AuditLog. Status: canonical. Scope: mixed. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/admin/societies/:id/committee/:recordId`, `DELETE /api/v1/admin/societies/:id/documents/:recordId`, `DELETE /api/v1/admin/societies/:id/records/:resource/:recordId`, `DELETE /api/v1/super-admin/societies/:id`, `DELETE /api/v1/super-admin/societies/:id/admins/:userId`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/residents/export`, `GET /api/v1/admin/societies/:id/audit-logs`, `GET /api/v1/admin/visitors`, `GET /api/v1/super-admin/audit-logs`, `GET /api/v1/super-admin/societies/:id/audit-logs`, `GET /api/v1/super-admin/users`, `PATCH /api/v1/admin/residents/:id/approval`, `PATCH /api/v1/admin/societies/:id`, `PATCH /api/v1/admin/societies/:id/records/:resource/:recordId`, `PATCH /api/v1/admin/societies/:id/settings`, `PATCH /api/v1/admin/societies/:id/status`, `PATCH /api/v1/admin/society/settings`, `PATCH /api/v1/super-admin/societies/:id`, `PATCH /api/v1/super-admin/societies/:id/status`, `POST /api/v1/admin/societies`, `POST /api/v1/admin/societies/:id/activate`, `POST /api/v1/admin/societies/:id/committee`, `POST /api/v1/admin/societies/:id/documents`, `POST /api/v1/admin/societies/:id/records/:resource`, `POST /api/v1/super-admin/societies`, `POST /api/v1/super-admin/societies/:id/admins`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | False | - | - | Society | False |
| actorId | ObjectId | True | - | - | User | False |
| action | String | True | - | - | - | False |
| actorRole | String | False | - | - | - | False |
| resourceType | String | False | - | - | - | False |
| resourceId | ObjectId | False | - | - | - | False |
| changedFields | Array | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"createdAt":-1},{}]`.

## societysettings

Purpose: Society and property persistence for SocietySettings. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/society/settings`, `PATCH /api/v1/admin/society/settings`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| visitorApprovalRequired | Boolean | False | true | - | - | False |
| deliveryApprovalRequired | Boolean | False | true | - | - | False |
| qrVisitorPassEnabled | Boolean | False | true | - | - | False |
| residentRegistrationEnabled | Boolean | False | true | - | - | False |
| maintenanceEnabled | Boolean | False | true | - | - | False |
| amenitiesEnabled | Boolean | False | true | - | - | False |
| billingEnabled | Boolean | False | true | - | - | False |
| parkingEnabled | Boolean | False | true | - | - | False |
| dailyHelpEnabled | Boolean | False | true | - | - | False |
| notificationsEnabled | Boolean | False | true | - | - | False |
| defaultLanguage | String | False | "en" | - | - | False |
| timezone | String | False | "Asia/Kolkata" | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1},{"unique":true}]`.

## platformsettings

Purpose: Platform settings persistence for PlatformSetting. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/feature-flags`, `GET /api/v1/platform-settings`, `GET /api/v1/platform-settings/category/:category`, `GET /api/v1/platform-settings/history`, `GET /api/v1/platform-settings/history/:key`, `GET /api/v1/public/branding`, `GET /api/v1/public/landing-config`, `GET /api/v1/public/mobile-config`, `GET /api/v1/public/platform-config`, `PATCH /api/v1/feature-flags/:id`, `PATCH /api/v1/platform-settings/:key`, `PATCH /api/v1/platform-settings/category/:category`, `POST /api/demo-requests`, `POST /api/v1/admin/societies`, `POST /api/v1/platform-settings/reset-category`, `POST /api/v1/platform-settings/rollback`, `POST /api/v1/super-admin/societies`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| category | String | True | - | - | - | False |
| version | Number | True | - | - | - | False |
| values | Mixed | True | - | - | - | False |
| changes | Mixed | True | - | - | - | False |
| updatedBy | ObjectId | True | - | - | User | False |
| updatedByName | String | False | - | - | - | False |
| reason | String | True | - | - | - | False |
| requestId | String | True | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"category":1,"version":-1},{"unique":true}]`, `[{"updatedAt":-1,"_id":-1},{}]`.

## platformbrandingassets

Purpose: Platform settings persistence for PlatformBrandingAsset. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/public/branding/assets/:id`, `POST /api/v1/platform-settings/branding/upload`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| mime | String | True | - | - | - | False |
| bytes | Buffer | True | - | - | - | True |
| uploadedBy | ObjectId | True | - | - | User | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

No additional schema indexes beyond MongoDB collection defaults.

## portalmodules

Purpose: Roles and permissions persistence for PortalModule. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/modules`, `GET /api/v1/permissions`, `GET /api/v1/permissions/catalog`, `GET /api/v1/societies/:societyId/modules`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| code | String | True | - | - | - | False |
| name | String | True | - | - | - | False |
| description | String | False | - | - | - | False |
| parentModuleId | ObjectId | False | - | - | PortalModule | False |
| icon | String | False | - | - | - | False |
| route | String | False | - | - | - | False |
| label | String | False | - | - | - | False |
| group | String | False | - | - | - | False |
| category | String | False | - | - | - | False |
| displayOrder | Number | False | - | - | - | False |
| supportedActions | Array | False | - | - | - | False |
| navigationPermission | String | False | - | - | - | False |
| isActive | Boolean | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"code":1},{"unique":true}]`.

## portalpermissions

Purpose: Roles and permissions persistence for PortalPermission. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/permissions`, `GET /api/v1/permissions/catalog`, `GET /api/v1/societies/:societyId/roles/:roleId/permission-matrix`, `POST /api/v1/societies/:societyId/roles/:roleId/reset-permissions`, `PUT /api/v1/societies/:societyId/roles/:roleId/permissions`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| moduleId | ObjectId | True | - | - | PortalModule | False |
| code | String | True | - | - | - | False |
| action | String | False | - | - | - | False |
| description | String | False | - | - | - | False |
| displayOrder | Number | False | - | - | - | False |
| isActive | Boolean | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"moduleId":1},{}]`, `[{"code":1},{"unique":true}]`.

## portalroletemplates

Purpose: Roles and permissions persistence for PortalRoleTemplate. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/permissions`, `GET /api/v1/permissions/catalog`, `GET /api/v1/super-admin/roles`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| code | String | True | - | - | - | False |
| name | String | True | - | - | - | False |
| base | String | True | - | - | - | False |
| permissions | Array | False | - | - | - | False |
| custom | Boolean | False | - | - | - | False |
| displayOrder | Number | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"code":1},{"unique":true}]`.

## societyrolerevisions

Purpose: Roles and permissions persistence for SocietyRoleRevision. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/societies/:societyId/roles/:roleId`, `DELETE /api/v1/societies/:societyId/users/:userId/roles/:roleId`, `GET /api/v1/auth/me/permissions`, `GET /api/v1/modules`, `GET /api/v1/societies/:societyId/modules`, `GET /api/v1/societies/:societyId/permission-audit-logs`, `GET /api/v1/societies/:societyId/roles`, `GET /api/v1/societies/:societyId/roles/:roleId`, `GET /api/v1/societies/:societyId/roles/:roleId/permission-matrix`, `GET /api/v1/societies/:societyId/roles/:roleId/permissions`, `GET /api/v1/societies/:societyId/roles/:roleId/users`, `PATCH /api/v1/societies/:societyId/roles/:roleId`, `POST /api/v1/societies/:societyId/roles`, `POST /api/v1/societies/:societyId/roles/:roleId/duplicate`, `POST /api/v1/societies/:societyId/roles/:roleId/reset-permissions`, `POST /api/v1/societies/:societyId/users/:userId/roles`, `PUT /api/v1/societies/:societyId/roles/:roleId/permissions`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| version | Number | True | - | - | - | False |
| roles | Array | True | - | - | - | False |
| assignments | Mixed | True | - | - | - | False |
| actorId | ObjectId | True | - | - | User | False |
| reason | String | True | - | - | - | False |
| requestId | String | True | - | - | - | False |
| details | Mixed | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| changedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"version":-1},{"unique":true}]`.

## societyrolebaselines

Purpose: Roles and permissions persistence for SocietyRoleBaseline. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/societies/:societyId/roles/:roleId`, `GET /api/v1/societies/:societyId/roles/:roleId/permission-matrix`, `GET /api/v1/societies/:societyId/roles/:roleId/permissions`, `POST /api/v1/societies/:societyId/roles`, `POST /api/v1/societies/:societyId/roles/:roleId/reset-permissions`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| roles | Array | True | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1},{"unique":true}]`.

## admingrants

Purpose: Roles and permissions persistence for AdminGrant. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `DELETE /api/v1/super-admin/societies/:id/admins/:userId`, `GET /api/v1/admin/bootstrap`, `GET /api/v1/admin/societies`, `GET /api/v1/admin/societies/:id/summary`, `GET /api/v1/admin/society-setup`, `GET /api/v1/auth/me`, `GET /api/v1/auth/me/permissions`, `GET /api/v1/modules`, `GET /api/v1/societies`, `GET /api/v1/societies/:societyId/modules`, `GET /api/v1/societies/:societyId/roles`, `GET /api/v1/societies/:societyId/roles/:roleId/users`, `GET /api/v1/super-admin/admins`, `GET /api/v1/super-admin/dashboard`, `GET /api/v1/super-admin/societies`, `GET /api/v1/super-admin/societies/:id/admins`, `GET /api/v1/super-admin/societies/:id/statistics`, `POST /api/v1/auth/dev/login`, `POST /api/v1/auth/otp/verify`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/switch-society`, `POST /api/v1/societies/:societyId/users/:userId/roles`, `POST /api/v1/super-admin/societies`, `POST /api/v1/super-admin/societies/:id/admins`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | User | False |
| societyId | ObjectId | True | - | - | Society | False |
| role | String | True | - | {"enum":["SUPER_ADMIN","SOCIETY_ADMIN","SOCIETY_MANAGER","COMMITTEE_MEMBER","ACCOUNTANT","SECURITY_SUPERVISOR","MAINTENANCE_MANAGER"]} | - | False |
| assignedBy | ObjectId | False | - | - | User | False |
| designation | String | False | - | - | - | False |
| approvedAt | Date | False | - | - | - | False |
| revokedAt | Date | False | - | - | - | False |
| status | String | True | "APPROVED" | {"enum":["PENDING","APPROVED","REVOKED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"userId":1,"societyId":1},{"unique":true}]`.

## communityevents

Purpose: Community and facilities persistence for CommunityEvent. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/upcoming-events`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| title | String | True | - | - | - | False |
| venue | String | False | - | - | - | False |
| image | String | False | - | - | - | False |
| startsAt | Date | True | - | - | - | False |
| status | String | True | - | {"enum":["DRAFT","PUBLISHED","CANCELLED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"startsAt":1},{}]`.

## amenitybookings

Purpose: Community and facilities persistence for AmenityBooking. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/summary`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| userId | ObjectId | True | - | - | User | False |
| amenityId | ObjectId | True | - | - | Amenity | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | True | - | - | - | False |
| status | String | True | - | {"enum":["PENDING","APPROVED","REJECTED","CANCELLED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"startsAt":1},{}]`.

## vehicles

Purpose: Vehicles and parking persistence for Vehicle. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/dashboard/summary`, `GET /api/v1/admin/search`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| registrationNumber | String | True | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"registrationNumber":1},{"unique":true}]`, `[{"societyId":1,"status":1},{}]`.

## securityguards

Purpose: Security, visitors and staff persistence for SecurityGuard. Status: canonical. Scope: society. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/v1/admin/dashboard/overview`, `GET /api/v1/admin/guards`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| userId | ObjectId | True | - | - | User | False |
| status | String | True | - | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"userId":1},{"unique":true}]`, `[{"societyId":1,"status":1},{}]`.

## demorequests

Purpose: Demo and brochure persistence for DemoRequest. Status: canonical. Scope: platform/account. Migration: Preserve canonical collection; verify live.

Mounted Admin operations that may use this model: `GET /api/demo-requests`, `GET /api/demo-requests/:id`, `GET /api/demo-requests/stats`, `PATCH /api/demo-requests/:id/assign`, `PATCH /api/demo-requests/:id/status`, `POST /api/demo-requests`, `POST /api/demo-requests/:id/notes`.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| submissionId | String | True | - | - | - | True |
| referenceNumber | String | True | - | - | - | False |
| fullName | String | False | - | - | - | False |
| email | String | False | - | - | - | False |
| phone | String | False | - | - | - | False |
| designation | String | False | - | - | - | False |
| organizationName | String | False | - | - | - | False |
| organizationType | String | False | - | - | - | False |
| city | String | False | - | - | - | False |
| state | String | False | - | - | - | False |
| totalFlats | Number | False | - | - | - | False |
| existingSoftware | String | False | - | - | - | False |
| interestedModules | Array | False | - | - | - | False |
| preferredDate | String | False | - | - | - | False |
| preferredTime | String | False | - | - | - | False |
| requirements | String | False | - | - | - | False |
| consent | Boolean | False | - | - | - | False |
| source.utm_source | String | False | - | - | - | False |
| source.utm_medium | String | False | - | - | - | False |
| source.utm_campaign | String | False | - | - | - | False |
| status | String | False | "NEW" | {"enum":["NEW","CONTACTED","DEMO_SCHEDULED","DEMO_COMPLETED","TRIAL_STARTED","CONVERTED","NOT_INTERESTED","CLOSED"]} | - | False |
| assignedTo | ObjectId | False | - | - | User | False |
| followUpDate | Date | False | - | - | - | False |
| notes | Array | False | [] | - | - | True |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |
| __v | Number | False | - | - | - | False |

Declared indexes: `[{"submissionId":1},{"unique":true}]`, `[{"referenceNumber":1},{"unique":true}]`, `[{"status":1,"createdAt":-1},{}]`.

## wings

Purpose: Society and property persistence for Wing. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| blockId | ObjectId | True | - | - | Block | False |
| code | String | True | - | {"maxlength":30} | - | False |
| name | String | True | - | {"maxlength":160} | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"blockId":1,"code":1},{"unique":true}]`.

## wingfloorplacements

Purpose: Society and property persistence for WingFloorPlacement. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| wingId | ObjectId | True | - | - | Wing | False |
| floorId | ObjectId | True | - | - | Floor | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"floorId":1},{"unique":true}]`, `[{"societyId":1,"wingId":1},{}]`.

## occupancyperiods

Purpose: Residents and committee persistence for OccupancyPeriod. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| membershipId | ObjectId | True | - | - | SocietyMembership | False |
| flatId | ObjectId | True | - | - | Flat | False |
| userId | ObjectId | True | - | - | User | False |
| occupancyType | String | True | "OWNER" | {"enum":["OWNER","JOINT_OWNER","TENANT","OCCUPANT"]} | - | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | False | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","ENDED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"membershipId":1,"startsAt":1},{"unique":true}]`, `[{"societyId":1,"membershipId":1},{"unique":true,"partialFilterExpression":{"status":"ACTIVE"}}]`, `[{"societyId":1,"flatId":1,"startsAt":-1},{}]`.

## familymembers

Purpose: Residents and committee persistence for FamilyMember. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| membershipId | ObjectId | True | - | - | SocietyMembership | False |
| name | String | True | - | {"maxlength":160} | - | False |
| relationship | String | True | - | {"maxlength":50} | - | False |
| linkedUserId | ObjectId | False | - | - | User | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"membershipId":1,"status":1},{}]`.

## rolescopebindings

Purpose: Roles and permissions persistence for RoleScopeBinding. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| grantId | ObjectId | True | - | - | AdminGrant | False |
| permission | String | True | - | {"maxlength":120} | - | False |
| scope | String | True | "OWN" | {"enum":["OWN","FLAT","WING","BUILDING","ASSIGNED","SOCIETY"]} | - | False |
| targetId | ObjectId | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"grantId":1,"permission":1,"scope":1,"targetId":1},{"unique":true}]`.

## guardshifts

Purpose: Security, visitors and staff persistence for GuardShift. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| guardId | ObjectId | True | - | - | SecurityGuard | False |
| gateId | ObjectId | True | - | - | Gate | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | True | - | - | - | False |
| status | String | True | "SCHEDULED" | {"enum":["SCHEDULED","CANCELLED","COMPLETED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"guardId":1,"startsAt":1},{}]`.

## guardattendances

Purpose: Security, visitors and staff persistence for GuardAttendance. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| shiftId | ObjectId | True | - | - | GuardShift | False |
| guardId | ObjectId | True | - | - | SecurityGuard | False |
| inAt | Date | True | - | - | - | False |
| outAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"shiftId":1},{"unique":true}]`.

## securityincidents

Purpose: Security, visitors and staff persistence for SecurityIncident. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| reportedBy | ObjectId | True | - | - | User | False |
| gateId | ObjectId | False | - | - | Gate | False |
| title | String | True | - | {"maxlength":160} | - | False |
| incidentAt | Date | True | - | - | - | False |
| severity | String | True | "LOW" | {"enum":["LOW","MEDIUM","HIGH"]} | - | False |
| status | String | True | "OPEN" | {"enum":["OPEN","RESOLVED"]} | - | False |
| details | String | False | - | {"maxlength":1000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"incidentAt":-1},{}]`.

## visitoridentities

Purpose: Security, visitors and staff persistence for VisitorIdentity. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| displayName | String | True | - | {"maxlength":160} | - | False |
| contactDigest | String | False | - | {"maxlength":64} | - | True |
| lastVisitAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"lastVisitAt":-1},{}]`.

## visitorvisitdetails

Purpose: Security, visitors and staff persistence for VisitorVisitDetail. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| visitId | ObjectId | True | - | - | Visitor | False |
| identityId | ObjectId | True | - | - | VisitorIdentity | False |
| gateId | ObjectId | True | - | - | Gate | False |
| guardId | ObjectId | False | - | - | SecurityGuard | False |
| checkedInAt | Date | False | - | - | - | False |
| checkedOutAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"visitId":1},{"unique":true}]`, `[{"societyId":1,"checkedInAt":-1},{}]`.

## visitorinvitations

Purpose: Security, visitors and staff persistence for VisitorInvitation. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| identityId | ObjectId | False | - | - | VisitorIdentity | False |
| flatId | ObjectId | True | - | - | Flat | False |
| invitedBy | ObjectId | True | - | - | User | False |
| validFrom | Date | True | - | - | - | False |
| expiresAt | Date | True | - | - | - | False |
| status | String | True | "PENDING" | {"enum":["PENDING","ACCEPTED","REVOKED","EXPIRED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"flatId":1,"expiresAt":-1},{}]`.

## visitordecisions

Purpose: Security, visitors and staff persistence for VisitorDecision. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| visitId | ObjectId | True | - | - | Visitor | False |
| decidedBy | ObjectId | True | - | - | User | False |
| decision | String | True | "APPROVED" | {"enum":["APPROVED","REJECTED"]} | - | False |
| decidedAt | Date | True | - | - | - | False |
| reason | String | False | - | {"maxlength":1000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"visitId":1,"decidedAt":-1},{}]`.

## visitorpasses

Purpose: Security, visitors and staff persistence for VisitorPass. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| invitationId | ObjectId | True | - | - | VisitorInvitation | False |
| tokenDigest | String | True | - | {"maxlength":64} | - | True |
| expiresAt | Date | True | - | - | - | False |
| consumedAt | Date | False | - | - | - | False |
| revokedAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"tokenDigest":1},{"unique":true}]`, `[{"expiresAt":1},{"expireAfterSeconds":0}]`.

## domesticstaff

Purpose: Security, visitors and staff persistence for DomesticStaff. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| name | String | True | - | {"maxlength":160} | - | False |
| category | String | True | - | {"maxlength":80} | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"createdAt":-1},{}]`.

## staffattendances

Purpose: Security, visitors and staff persistence for StaffAttendance. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| staffId | ObjectId | True | - | - | DomesticStaff | False |
| gateId | ObjectId | False | - | - | Gate | False |
| inAt | Date | True | - | - | - | False |
| outAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"staffId":1,"inAt":-1},{}]`.

## parkingassignments

Purpose: Vehicles and parking persistence for ParkingAssignment. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| slotId | ObjectId | True | - | - | ParkingSlot | False |
| vehicleId | ObjectId | True | - | - | Vehicle | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | False | - | - | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","RELEASED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"slotId":1},{"unique":true,"partialFilterExpression":{"status":"ACTIVE"}}]`, `[{"societyId":1,"vehicleId":1,"startsAt":-1},{}]`.

## parkinglogs

Purpose: Vehicles and parking persistence for ParkingLog. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| assignmentId | ObjectId | True | - | - | ParkingAssignment | False |
| actorId | ObjectId | True | - | - | User | False |
| action | String | True | "ASSIGNED" | {"enum":["ASSIGNED","RELEASED"]} | - | False |
| eventAt | Date | True | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"assignmentId":1,"eventAt":-1},{}]`.

## maintenanceconfigs

Purpose: Maintenance and finance persistence for MaintenanceConfig. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| code | String | True | - | {"maxlength":50} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| effectiveFrom | Date | True | - | - | - | False |
| description | String | False | - | {"maxlength":1000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"code":1,"effectiveFrom":1},{"unique":true}]`.

## maintenancebills

Purpose: Maintenance and finance persistence for MaintenanceBill. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| billingPeriod | String | True | - | {"match":"/^\\d{4}-(0[1-9] / 1[0-2])$/","maxlength":7} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| dueAt | Date | True | - | - | - | False |
| status | String | True | "DRAFT" | {"enum":["DRAFT","FINALIZED","REVERSED"]} | - | False |
| finalizedAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"flatId":1,"billingPeriod":1},{"unique":true}]`, `[{"societyId":1,"status":1,"dueAt":1},{}]`.

## maintenancebillitems

Purpose: Maintenance and finance persistence for MaintenanceBillItem. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| billId | ObjectId | True | - | - | MaintenanceBill | False |
| description | String | True | - | {"maxlength":160} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"billId":1},{}]`.

## maintenanceadjustments

Purpose: Maintenance and finance persistence for MaintenanceAdjustment. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| billId | ObjectId | True | - | - | MaintenanceBill | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| direction | String | True | "CREDIT" | {"enum":["CREDIT","DEBIT"]} | - | False |
| reason | String | True | - | {"maxlength":500} | - | False |
| createdBy | ObjectId | True | - | - | User | False |
| reversesId | ObjectId | False | - | - | MaintenanceAdjustment | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"billId":1,"createdAt":-1},{}]`.

## payments

Purpose: Maintenance and finance persistence for Payment. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| billId | ObjectId | True | - | - | MaintenanceBill | False |
| provider | String | True | - | {"maxlength":40} | - | False |
| providerAccount | String | True | - | {"maxlength":100} | - | False |
| providerTransactionId | String | True | - | {"maxlength":180} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| status | String | True | "PENDING" | {"enum":["PENDING","CONFIRMED","FAILED","REVERSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"provider":1,"providerAccount":1,"providerTransactionId":1},{"unique":true}]`, `[{"societyId":1,"billId":1,"createdAt":-1},{}]`.

## receipts

Purpose: Maintenance and finance persistence for Receipt. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| paymentId | ObjectId | True | - | - | Payment | False |
| reference | String | True | - | {"maxlength":80} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| issuedAt | Date | True | - | - | - | False |
| storageKey | String | False | - | {"match":"/^(?!\\/)(?!.*\\.\\.)(?!.*:\\/\\/)[A-Za-z0-9/_\\-.]+$/","maxlength":512} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"reference":1},{"unique":true}]`, `[{"societyId":1,"paymentId":1},{"unique":true}]`.

## expenses

Purpose: Maintenance and finance persistence for Expense. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| reference | String | True | - | {"maxlength":80} | - | False |
| vendorId | ObjectId | False | - | - | Vendor | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| postedAt | Date | True | - | - | - | False |
| description | String | True | - | {"maxlength":160} | - | False |
| status | String | True | "DRAFT" | {"enum":["DRAFT","POSTED","REVERSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"reference":1},{"unique":true}]`, `[{"societyId":1,"postedAt":-1},{}]`.

## incomes

Purpose: Maintenance and finance persistence for Income. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| reference | String | True | - | {"maxlength":80} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| postedAt | Date | True | - | - | - | False |
| description | String | True | - | {"maxlength":160} | - | False |
| status | String | True | "DRAFT" | {"enum":["DRAFT","POSTED","REVERSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"reference":1},{"unique":true}]`, `[{"societyId":1,"postedAt":-1},{}]`.

## financialyears

Purpose: Maintenance and finance persistence for FinancialYear. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| label | String | True | - | {"maxlength":40} | - | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | True | - | - | - | False |
| status | String | True | "OPEN" | {"enum":["OPEN","CLOSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"label":1},{"unique":true}]`.

## ledgeraccounts

Purpose: Maintenance and finance persistence for LedgerAccount. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| code | String | True | - | {"maxlength":50} | - | False |
| name | String | True | - | {"maxlength":160} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| classification | String | True | "ASSET" | {"enum":["ASSET","LIABILITY","EQUITY","INCOME","EXPENSE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"code":1},{"unique":true}]`.

## ledgerentries

Purpose: Maintenance and finance persistence for LedgerEntry. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| reference | String | True | - | {"maxlength":80} | - | False |
| yearId | ObjectId | True | - | - | FinancialYear | False |
| debitAccountId | ObjectId | True | - | - | LedgerAccount | False |
| creditAccountId | ObjectId | True | - | - | LedgerAccount | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| postedAt | Date | True | - | - | - | False |
| reversesId | ObjectId | False | - | - | LedgerEntry | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"reference":1},{"unique":true}]`, `[{"societyId":1,"yearId":1,"postedAt":1},{}]`.

## referencecategories

Purpose: Complaints persistence for ReferenceCategory. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| group | String | True | "COMPLAINT" | {"enum":["COMPLAINT","VISITOR","VEHICLE","FACILITY"]} | - | False |
| code | String | True | - | {"maxlength":50} | - | False |
| label | String | True | - | {"maxlength":160} | - | False |
| active | Boolean | False | true | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"group":1,"code":1},{"unique":true}]`.

## complaints

Purpose: Complaints persistence for Complaint. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| flatId | ObjectId | True | - | - | Flat | False |
| raisedBy | ObjectId | True | - | - | User | False |
| categoryId | ObjectId | True | - | - | ReferenceCategory | False |
| title | String | True | - | {"maxlength":160} | - | False |
| description | String | True | - | {"maxlength":4000} | - | False |
| status | String | True | "OPEN" | {"enum":["OPEN","IN_PROGRESS","RESOLVED","CLOSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"createdAt":-1},{}]`.

## complaintcomments

Purpose: Complaints persistence for ComplaintComment. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| complaintId | ObjectId | True | - | - | Complaint | False |
| authorId | ObjectId | True | - | - | User | False |
| body | String | True | - | {"maxlength":4000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"complaintId":1,"createdAt":1},{}]`.

## complainthistories

Purpose: Complaints persistence for ComplaintHistory. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| complaintId | ObjectId | True | - | - | Complaint | False |
| actorId | ObjectId | True | - | - | User | False |
| from | String | False | - | {"maxlength":30} | - | False |
| to | String | True | - | {"maxlength":30} | - | False |
| reason | String | False | - | {"maxlength":1000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"complaintId":1,"createdAt":1},{}]`.

## eventparticipants

Purpose: Community and facilities persistence for EventParticipant. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| eventId | ObjectId | True | - | - | CommunityEvent | False |
| userId | ObjectId | True | - | - | User | False |
| status | String | True | "GOING" | {"enum":["GOING","CANCELLED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"eventId":1,"userId":1},{"unique":true}]`.

## polls

Purpose: Community and facilities persistence for Poll. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| title | String | True | - | {"maxlength":160} | - | False |
| closesAt | Date | True | - | - | - | False |
| options | Array | True | - | {"validate":"validate"} | - | False |
| status | String | True | "DRAFT" | {"enum":["DRAFT","OPEN","CLOSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"closesAt":1},{}]`.

## pollvotes

Purpose: Community and facilities persistence for PollVote. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| pollId | ObjectId | True | - | - | Poll | False |
| userId | ObjectId | True | - | - | User | False |
| optionIndex | Number | True | - | {"min":0,"max":19,"validate":"isSafeInteger"} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"pollId":1,"userId":1},{"unique":true}]`.

## facilityschedules

Purpose: Community and facilities persistence for FacilitySchedule. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| amenityId | ObjectId | True | - | - | Amenity | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | True | - | - | - | False |
| status | String | True | "AVAILABLE" | {"enum":["AVAILABLE","BLOCKED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"amenityId":1,"startsAt":1},{}]`.

## vendors

Purpose: Documents, assets and vendors persistence for Vendor. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| code | String | True | - | {"maxlength":50} | - | False |
| name | String | True | - | {"maxlength":160} | - | False |
| contact | String | False | - | {"maxlength":1000} | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","INACTIVE"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"code":1},{"unique":true}]`.

## assets

Purpose: Documents, assets and vendors persistence for Asset. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| tag | String | True | - | {"maxlength":80} | - | False |
| name | String | True | - | {"maxlength":160} | - | False |
| vendorId | ObjectId | False | - | - | Vendor | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","RETIRED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"tag":1},{"unique":true}]`.

## assetmaintenancelogs

Purpose: Documents, assets and vendors persistence for AssetMaintenanceLog. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| assetId | ObjectId | True | - | - | Asset | False |
| vendorId | ObjectId | False | - | - | Vendor | False |
| serviceAt | Date | True | - | - | - | False |
| details | String | True | - | {"maxlength":1000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"assetId":1,"serviceAt":-1},{}]`.

## subscriptionplans

Purpose: Subscriptions persistence for SubscriptionPlan. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| code | String | True | - | {"maxlength":50} | - | False |
| version | Number | True | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| name | String | True | - | {"maxlength":160} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| monthlyMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| yearlyMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| maxUnits | Number | True | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| maxSocieties | Number | False | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| trialDays | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| status | String | True | "DRAFT" | {"enum":["DRAFT","PUBLISHED","ARCHIVED"]} | - | False |
| features | Array | False | - | {"validate":"validate"} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"code":1,"version":1},{"unique":true}]`, `[{"status":1,"code":1},{}]`.

## subscriptions

Purpose: Subscriptions persistence for Subscription. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| planId | ObjectId | True | - | - | SubscriptionPlan | False |
| planVersion | Number | True | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| cycle | String | True | "MONTHLY" | {"enum":["MONTHLY","YEARLY"]} | - | False |
| startsAt | Date | True | - | - | - | False |
| endsAt | Date | True | - | - | - | False |
| renewAt | Date | False | - | - | - | False |
| status | String | True | "TRIAL" | {"enum":["TRIAL","ACTIVE","ENDED","CANCELLED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"endsAt":1},{}]`.

## subscriptioninvoices

Purpose: Subscriptions persistence for SubscriptionInvoice. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| subscriptionId | ObjectId | True | - | - | Subscription | False |
| reference | String | True | - | {"maxlength":80} | - | False |
| planCode | String | True | - | {"maxlength":50} | - | False |
| planVersion | Number | True | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| planName | String | True | - | {"maxlength":160} | - | False |
| cycle | String | True | "MONTHLY" | {"enum":["MONTHLY","YEARLY"]} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| issuedAt | Date | True | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"reference":1},{"unique":true}]`, `[{"societyId":1,"subscriptionId":1,"issuedAt":-1},{}]`.

## subscriptionpayments

Purpose: Subscriptions persistence for SubscriptionPayment. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| invoiceId | ObjectId | True | - | - | SubscriptionInvoice | False |
| provider | String | True | - | {"maxlength":40} | - | False |
| providerAccount | String | True | - | {"maxlength":100} | - | False |
| providerTransactionId | String | True | - | {"maxlength":180} | - | False |
| amountMinor | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| currency | String | True | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| status | String | True | "PENDING" | {"enum":["PENDING","CONFIRMED","FAILED","REVERSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"provider":1,"providerAccount":1,"providerTransactionId":1},{"unique":true}]`, `[{"societyId":1,"invoiceId":1},{}]`.

## subscriptionhistories

Purpose: Subscriptions persistence for SubscriptionHistory. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| subscriptionId | ObjectId | True | - | - | Subscription | False |
| event | String | True | "STARTED" | {"enum":["STARTED","RENEWED","UPGRADED","DOWNGRADED","CANCELLED"]} | - | False |
| fromPlanId | ObjectId | False | - | - | SubscriptionPlan | False |
| toPlanId | ObjectId | False | - | - | SubscriptionPlan | False |
| actorId | ObjectId | False | - | - | User | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"subscriptionId":1,"createdAt":-1},{}]`.

## demoschedules

Purpose: Demo and brochure persistence for DemoSchedule. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| requestId | ObjectId | True | - | - | DemoRequest | False |
| scheduledAt | Date | True | - | - | - | False |
| hostId | ObjectId | True | - | - | User | False |
| status | String | True | "SCHEDULED" | {"enum":["SCHEDULED","COMPLETED","CANCELLED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"requestId":1,"scheduledAt":-1},{}]`.

## productmedia

Purpose: Demo and brochure persistence for ProductMedia. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| title | String | True | - | {"maxlength":160} | - | False |
| description | String | False | - | {"maxlength":1000} | - | False |
| application | String | True | - | {"maxlength":60} | - | False |
| moduleCode | String | False | - | {"maxlength":80} | - | False |
| storageKey | String | True | - | {"match":"/^(?!\\/)(?!.*\\.\\.)(?!.*:\\/\\/)[A-Za-z0-9/_\\-.]+$/","maxlength":512} | - | False |
| mime | String | True | "image/png" | {"enum":["image/png","image/jpeg","image/webp"]} | - | False |
| bytes | Number | True | - | {"min":1,"max":5242880,"validate":"isSafeInteger"} | - | False |
| order | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| active | Boolean | False | false | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"storageKey":1},{"unique":true}]`, `[{"active":1,"order":1},{}]`.

## productbrochures

Purpose: Demo and brochure persistence for ProductBrochure. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| title | String | True | - | {"maxlength":160} | - | False |
| version | Number | True | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| status | String | True | "DRAFT" | {"enum":["DRAFT","PUBLISHED","ARCHIVED"]} | - | False |
| content | String | True | - | {"maxlength":50000} | - | True |
| storageKey | String | False | - | {"match":"/^(?!\\/)(?!.*\\.\\.)(?!.*:\\/\\/)[A-Za-z0-9/_\\-.]+$/","maxlength":512} | - | False |
| pdfBytes | Number | False | - | {"min":1,"validate":"isSafeInteger"} | - | False |
| publishedAt | Date | False | - | - | - | False |
| mediaIds | Array | False | - | - | - | False |
| plans | Array | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"version":1},{"unique":true}]`, `[{"status":1,"publishedAt":-1},{}]`.

## brochurerequests

Purpose: Demo and brochure persistence for BrochureRequest. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| reference | String | True | - | {"maxlength":80} | - | False |
| submissionId | String | True | - | {"maxlength":80} | - | False |
| fullName | String | True | - | {"maxlength":100} | - | False |
| email | String | True | - | {"match":"/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/","maxlength":254} | - | False |
| phone | String | True | - | {"match":"/^\\+[1-9]\\d{1,14}$/","maxlength":24} | - | False |
| organizationName | String | True | - | {"maxlength":160} | - | False |
| designation | String | True | - | {"maxlength":100} | - | False |
| propertyType | String | True | - | {"maxlength":100} | - | False |
| totalUnits | Number | True | - | {"min":1,"max":999999,"validate":"isSafeInteger"} | - | False |
| totalBuildings | Number | True | - | {"min":1,"max":999999,"validate":"isSafeInteger"} | - | False |
| city | String | True | - | {"maxlength":160} | - | False |
| state | String | True | - | {"maxlength":160} | - | False |
| country | String | True | - | {"maxlength":160} | - | False |
| postalCode | String | False | - | {"maxlength":20} | - | False |
| existingSoftware | String | False | - | {"maxlength":1000} | - | False |
| additionalRequirements | String | False | - | {"maxlength":2000} | - | False |
| interestedFeatures | Array | False | - | {"validate":"validate"} | - | False |
| interestedPlanId | ObjectId | False | - | - | SubscriptionPlan | False |
| implementationTimeline | String | False | - | {"maxlength":80} | - | False |
| preferredContactMethod | String | True | "Email" | {"enum":["Email","Phone"]} | - | False |
| source.utm_source | String | False | - | {"maxlength":100} | - | False |
| source.utm_medium | String | False | - | {"maxlength":100} | - | False |
| source.utm_campaign | String | False | - | {"maxlength":100} | - | False |
| privacyConsentAt | Date | True | - | - | - | False |
| marketingConsentAt | Date | False | - | - | - | False |
| versionId | ObjectId | False | - | - | ProductBrochure | False |
| assignedTo | ObjectId | False | - | - | User | False |
| followUpAt | Date | False | - | - | - | False |
| status | String | True | "NEW" | {"enum":["NEW","CONTACTED","DEMO_SCHEDULED","CONVERTED","CLOSED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"submissionId":1},{"unique":true}]`, `[{"reference":1},{"unique":true}]`, `[{"status":1,"createdAt":-1},{}]`.

## brochureemaillogs

Purpose: Demo and brochure persistence for BrochureEmailLog. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| requestId | ObjectId | True | - | - | BrochureRequest | False |
| versionId | ObjectId | True | - | - | ProductBrochure | False |
| idempotencyKey | String | True | - | {"maxlength":120} | - | False |
| status | String | True | "QUEUED" | {"enum":["QUEUED","SUBMITTED","DELIVERED","FAILED"]} | - | False |
| attempts | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| providerMessageId | String | False | - | {"maxlength":180} | - | False |
| errorCode | String | False | - | {"maxlength":60} | - | False |
| changedAt | Date | True | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"idempotencyKey":1},{"unique":true}]`, `[{"requestId":1,"createdAt":-1},{}]`.

## brochurenotes

Purpose: Demo and brochure persistence for BrochureNote. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| requestId | ObjectId | True | - | - | BrochureRequest | False |
| authorId | ObjectId | True | - | - | User | False |
| text | String | True | - | {"maxlength":2000} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"requestId":1,"createdAt":-1},{}]`.

## aidocuments

Purpose: AI persistence for AiDocument. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| title | String | True | - | {"maxlength":160} | - | False |
| storageKey | String | True | - | {"match":"/^(?!\\/)(?!.*\\.\\.)(?!.*:\\/\\/)[A-Za-z0-9/_\\-.]+$/","maxlength":512} | - | False |
| status | String | True | "PENDING" | {"enum":["PENDING","INDEXED","FAILED","ARCHIVED"]} | - | False |
| uploadedBy | ObjectId | True | - | - | User | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"status":1,"createdAt":-1},{}]`.

## aidocumentchunks

Purpose: AI persistence for AiDocumentChunk. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| documentId | ObjectId | True | - | - | AiDocument | False |
| ordinal | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| content | String | True | - | {"maxlength":20000} | - | True |
| embeddingRef | String | False | - | {"maxlength":300} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"documentId":1,"ordinal":1},{"unique":true}]`.

## aiconversations

Purpose: AI persistence for AiConversation. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| userId | ObjectId | True | - | - | User | False |
| title | String | False | - | {"maxlength":1000} | - | False |
| status | String | True | "ACTIVE" | {"enum":["ACTIVE","ARCHIVED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"userId":1,"updatedAt":-1},{}]`.

## aimessages

Purpose: AI persistence for AiMessage. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| conversationId | ObjectId | True | - | - | AiConversation | False |
| role | String | True | "USER" | {"enum":["USER","ASSISTANT"]} | - | False |
| text | String | True | - | {"maxlength":30000} | - | True |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"conversationId":1,"createdAt":1},{}]`.

## aiusagelogs

Purpose: AI persistence for AiUsageLog. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| userId | ObjectId | True | - | - | User | False |
| provider | String | True | - | {"maxlength":50} | - | False |
| modelName | String | True | - | {"maxlength":100} | - | False |
| inputTokens | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| outputTokens | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| status | String | True | "SUCCEEDED" | {"enum":["SUCCEEDED","FAILED"]} | - | False |
| costMinor | Number | False | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| costKind | String | False | - | {"enum":["ESTIMATED","MEASURED"]} | - | False |
| currency | String | False | - | {"match":"/^[A-Z]{3}$/"} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"userId":1,"createdAt":-1},{}]`.

## notificationtemplates

Purpose: Notifications persistence for NotificationTemplate. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| code | String | True | - | {"maxlength":80} | - | False |
| locale | String | True | - | {"maxlength":15} | - | False |
| body | String | True | - | {"maxlength":4000} | - | False |
| channel | String | True | "IN_APP" | {"enum":["IN_APP","EMAIL","SMS"]} | - | False |
| active | Boolean | False | false | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"code":1,"locale":1,"channel":1},{"unique":true}]`.

## notificationpreferences

Purpose: Notifications persistence for NotificationPreference. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| userId | ObjectId | True | - | - | User | False |
| event | String | True | - | {"maxlength":80} | - | False |
| channel | String | True | "IN_APP" | {"enum":["IN_APP","EMAIL","SMS"]} | - | False |
| enabled | Boolean | False | false | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"userId":1,"event":1,"channel":1},{"unique":true}]`.

## notificationdeliverylogs

Purpose: Notifications persistence for NotificationDeliveryLog. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| notificationId | ObjectId | True | - | - | Notification | False |
| recipientId | ObjectId | True | - | - | User | False |
| channel | String | True | "IN_APP" | {"enum":["IN_APP","EMAIL","SMS"]} | - | False |
| attempts | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| status | String | True | "QUEUED" | {"enum":["QUEUED","SUBMITTED","DELIVERED","FAILED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"notificationId":1,"createdAt":-1},{}]`.

## reportexports

Purpose: Audit, reporting and system persistence for ReportExport. Status: prepared. Scope: society. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | True | - | - | Society | False |
| requestedBy | ObjectId | True | - | - | User | False |
| reportType | String | True | - | {"maxlength":70} | - | False |
| storageKey | String | False | - | {"match":"/^(?!\\/)(?!.*\\.\\.)(?!.*:\\/\\/)[A-Za-z0-9/_\\-.]+$/","maxlength":512} | - | False |
| expiresAt | Date | False | - | - | - | False |
| status | String | True | "QUEUED" | {"enum":["QUEUED","READY","FAILED","EXPIRED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"requestedBy":1,"createdAt":-1},{}]`.

## securityevents

Purpose: Audit, reporting and system persistence for SecurityEvent. Status: prepared. Scope: mixed. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | False | - | - | User | False |
| societyId | ObjectId | False | - | - | Society | False |
| event | String | True | - | {"maxlength":80} | - | False |
| outcome | String | True | "DENIED" | {"enum":["DENIED","ALLOWED","ERROR"]} | - | False |
| requestId | String | False | - | {"maxlength":80} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"societyId":1,"createdAt":-1},{}]`, `[{"userId":1,"createdAt":-1},{}]`.

## backgroundjobs

Purpose: Audit, reporting and system persistence for BackgroundJob. Status: prepared. Scope: mixed. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| societyId | ObjectId | False | - | - | Society | False |
| kind | String | True | - | {"maxlength":80} | - | False |
| referenceId | ObjectId | True | - | - | - | False |
| idempotencyKey | String | True | - | {"maxlength":160} | - | False |
| attempts | Number | True | - | {"min":0,"validate":"isSafeInteger"} | - | False |
| nextRunAt | Date | True | - | - | - | False |
| lockedUntil | Date | False | - | - | - | False |
| status | String | True | "QUEUED" | {"enum":["QUEUED","RUNNING","COMPLETE","FAILED"]} | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"idempotencyKey":1},{"unique":true}]`, `[{"status":1,"nextRunAt":1},{}]`.

## idempotencykeys

Purpose: Audit, reporting and system persistence for IdempotencyKey. Status: prepared. Scope: mixed. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| namespace | String | True | - | {"maxlength":80} | - | False |
| keyDigest | String | True | - | {"maxlength":64} | - | True |
| expiresAt | Date | True | - | - | - | False |
| ownerId | ObjectId | False | - | - | User | False |
| societyId | ObjectId | False | - | - | Society | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"namespace":1,"keyDigest":1},{"unique":true}]`, `[{"expiresAt":1},{"expireAfterSeconds":0}]`.

## databasemigrations

Purpose: Audit, reporting and system persistence for DatabaseMigration. Status: prepared. Scope: platform/account. Migration: Explicit new collection only.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| _id | String | True | - | {"maxlength":160} | - | False |
| appliedAt | Date | True | - | - | - | False |
| collectionName | String | True | - | {"maxlength":100} | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

No additional schema indexes beyond MongoDB collection defaults.

## mpincredentials

Purpose: Authentication persistence for MpinCredential. Status: inactive; excluded from initialization. Scope: platform/account. Migration: Excluded until MPIN approval.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | - | False |
| digest | String | True | - | - | - | True |
| salt | String | True | - | - | - | True |
| version | String | True | - | {"enum":["scrypt-v1"]} | - | False |
| pepperVersion | Number | True | - | {"min":1} | - | False |
| generation | Number | True | - | {"min":1} | - | False |
| enabled | Boolean | False | false | - | - | False |
| lastChangedAt | Date | True | - | - | - | False |
| lastUsedAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"userId":1},{"unique":true,"_autoIndex":false}]`.

## mpintrustedbrowsers

Purpose: Authentication persistence for MpinTrustedBrowser. Status: inactive; excluded from initialization. Scope: platform/account. Migration: Excluded until MPIN approval.

No direct mounted Admin operation was mapped to this model.

| Field | Type | Required | Default | Validation | Reference | Excluded by default |
| --- | --- | --- | --- | --- | --- | --- |
| userId | ObjectId | True | - | - | - | False |
| tokenDigest | String | True | - | - | - | True |
| credentialGeneration | Number | True | - | {"min":1} | - | False |
| name | String | False | "Browser" | {"maxlength":80} | - | False |
| expiresAt | Date | True | - | - | - | False |
| lastUsedAt | Date | False | - | - | - | False |
| revokedAt | Date | False | - | - | - | False |
| _id | ObjectId | False | - | - | - | False |
| createdAt | Date | False | - | - | - | False |
| updatedAt | Date | False | - | - | - | False |

Declared indexes: `[{"tokenDigest":1},{"unique":true,"_autoIndex":false}]`, `[{"userId":1,"credentialGeneration":1,"revokedAt":1},{}]`, `[{"expiresAt":1},{"expireAfterSeconds":0}]`.

