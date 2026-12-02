# Database collection inventory

Source inventory on 2026-12-02. **100 named collection definitions**, consisting of 35 canonical models, 63 new prepared models and 2 previously prepared inactive MPIN schemas. The physical MongoDB collection count is unknown. No database connection or mutation took place. The plan reuses all 35 canonical models and does not rename them.

| Collection | Existing model | Existing fields | Required fields | Shared or independent | Migration required | Status |
| --- | --- | --- | --- | --- | --- | --- |
| users | User | mobileNumber, fullName, countryCode, mobileVerifiedAt, email, avatar, platformRoles, profileCompleted, lastLoginAt, authVersion, status, createdAt, updatedAt | mobileNumber, countryCode, profileCompleted, authVersion, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| sessions | Session | userId, authVersion, channel, refreshHash, expiresAt, device, adminActiveSocietyId, activeMembershipId, revokedAt, createdAt, updatedAt | userId, authVersion, refreshHash, expiresAt, device | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| devices | Device | userId, installationId, platform, createdAt, updatedAt | userId, installationId, platform | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| societies | Society | name, societyCode, slug, societyType, registrationNumber, registrationDate, establishedYear, description, coverImage, addressDetails.addressLine1, addressDetails.addressLine2, addressDetails.area, addressDetails.landmark, addressDetails.city, addressDetails.district, addressDetails.state, addressDetails.country, addressDetails.postalCode, location.latitude, location.longitude, contact.officeMobile, contact.officeEmail, contact.emergencyMobile, contact.securityMobile, contact.website, contact.officeOpeningTime, contact.officeClosingTime, createdBy, updatedBy, deletedAt, deletedBy, address, city, state, postalCode, country, logo, cover, setup, moduleConfig, setupVersion, setupLock, setupLockAt, setupMaterialized, timezone, status, createdAt, updatedAt | name, societyCode, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| blocks | Block | societyId, blockName, blockCode, totalFloors, status, createdAt, updatedAt | societyId, blockName, blockCode, totalFloors, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| flats | Flat | societyId, blockId, flatNumber, floorNumber, flatType, status, createdAt, updatedAt | societyId, blockId, flatNumber, floorNumber, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| societymemberships | SocietyMembership | userId, societyId, flatId, residentType, role, status, approvedBy, approvedAt, moveInDate, moveOutDate, createdAt, updatedAt | userId, societyId, flatId, residentType, role, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| notifications | Notification | userId, societyId, title, message, type, isRead, readAt, createdAt, updatedAt | userId, societyId, title, message, type, isRead | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| visitors | Visitor | societyId, flatId, status, fullName, purpose, expectedAt, checkedInAt, createdAt, updatedAt | societyId, flatId, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| deliveries | Delivery | societyId, flatId, status, carrier, createdAt, updatedAt | societyId, flatId, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| maintenancerequests | MaintenanceRequest | societyId, flatId, status, title, category, priority, createdAt, updatedAt | societyId, flatId, status | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| notices | Notice | societyId, blockId, title, category, publishedAt, expiresAt, createdAt, updatedAt | societyId, publishedAt | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| noticereads | NoticeRead | userId, societyId, noticeId, createdAt, updatedAt | userId, societyId, noticeId | Shared mobile/Admin | Preserve canonical collection; verify live | canonical |
| floors | Floor | societyId, blockId, floorNumber, label, status, createdAt, updatedAt | societyId, blockId, floorNumber, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| gates | Gate | societyId, name, direction, status, createdAt, updatedAt | societyId, name, direction, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| parkingslots | ParkingSlot | societyId, name, visitor, status, createdAt, updatedAt | societyId, name, visitor, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| amenities | Amenity | societyId, name, status, createdAt, updatedAt | societyId, name, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| emergencycontacts | EmergencyContact | societyId, name, phone, status, createdAt, updatedAt | societyId, name, phone, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| societycommittees | SocietyCommittee | societyId, phone, position, userId, acceptedAt, createdAt, updatedAt | societyId, phone, position | Admin canonical | Preserve canonical collection; verify live | canonical |
| societydocuments | SocietyDocument | societyId, name, kind, mime, bytes, uploadedBy, content, createdAt, updatedAt | societyId, name, kind, mime, bytes, uploadedBy, content | Admin canonical | Preserve canonical collection; verify live | canonical |
| auditlogs | AuditLog | societyId, actorId, action, actorRole, resourceType, resourceId, changedFields, createdAt, updatedAt | actorId, action | Admin canonical | Preserve canonical collection; verify live | canonical |
| societysettings | SocietySettings | societyId, visitorApprovalRequired, deliveryApprovalRequired, qrVisitorPassEnabled, residentRegistrationEnabled, maintenanceEnabled, amenitiesEnabled, billingEnabled, parkingEnabled, dailyHelpEnabled, notificationsEnabled, defaultLanguage, timezone, createdAt, updatedAt | societyId | Admin canonical | Preserve canonical collection; verify live | canonical |
| platformsettings | PlatformSetting | category, version, values, changes, updatedBy, updatedByName, reason, requestId, updatedAt | category, version, values, changes, updatedBy, reason, requestId | Admin canonical | Preserve canonical collection; verify live | canonical |
| platformbrandingassets | PlatformBrandingAsset | mime, bytes, uploadedBy, createdAt, updatedAt | mime, bytes, uploadedBy | Admin canonical | Preserve canonical collection; verify live | canonical |
| portalmodules | PortalModule | code, name, description, parentModuleId, icon, route, label, group, category, displayOrder, supportedActions, navigationPermission, isActive, createdAt, updatedAt | code, name | Admin canonical | Preserve canonical collection; verify live | canonical |
| portalpermissions | PortalPermission | moduleId, code, action, description, displayOrder, isActive, createdAt, updatedAt | moduleId, code | Admin canonical | Preserve canonical collection; verify live | canonical |
| portalroletemplates | PortalRoleTemplate | code, name, base, permissions, custom, displayOrder, createdAt, updatedAt | code, name, base | Admin canonical | Preserve canonical collection; verify live | canonical |
| societyrolerevisions | SocietyRoleRevision | societyId, version, roles, assignments, actorId, reason, requestId, details, changedAt | societyId, version, roles, assignments, actorId, reason, requestId | Admin canonical | Preserve canonical collection; verify live | canonical |
| societyrolebaselines | SocietyRoleBaseline | societyId, roles, createdAt, updatedAt | societyId, roles | Admin canonical | Preserve canonical collection; verify live | canonical |
| admingrants | AdminGrant | userId, societyId, role, assignedBy, designation, approvedAt, revokedAt, status, createdAt, updatedAt | userId, societyId, role, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| communityevents | CommunityEvent | societyId, title, venue, image, startsAt, status, createdAt, updatedAt | societyId, title, startsAt, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| amenitybookings | AmenityBooking | societyId, userId, amenityId, startsAt, endsAt, status, createdAt, updatedAt | societyId, userId, amenityId, startsAt, endsAt, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| vehicles | Vehicle | societyId, flatId, registrationNumber, status, createdAt, updatedAt | societyId, flatId, registrationNumber, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| securityguards | SecurityGuard | societyId, userId, status, createdAt, updatedAt | societyId, userId, status | Admin canonical | Preserve canonical collection; verify live | canonical |
| demorequests | DemoRequest | submissionId, referenceNumber, fullName, email, phone, designation, organizationName, organizationType, city, state, totalFlats, existingSoftware, interestedModules, preferredDate, preferredTime, requirements, consent, source.utm_source, source.utm_medium, source.utm_campaign, status, assignedTo, followUpDate, notes, createdAt, updatedAt | submissionId, referenceNumber | Admin canonical | Preserve canonical collection; verify live | canonical |
| wings | - | - | societyId, blockId, code, name, status | Admin plan | Explicit new collection only | prepared |
| wingfloorplacements | - | - | societyId, wingId, floorId | Admin plan | Explicit new collection only | prepared |
| occupancyperiods | - | - | societyId, membershipId, flatId, userId, occupancyType, startsAt, status | Admin plan | Explicit new collection only | prepared |
| familymembers | - | - | societyId, membershipId, name, relationship, status | Admin plan | Explicit new collection only | prepared |
| rolescopebindings | - | - | societyId, grantId, permission, scope | Admin plan | Explicit new collection only | prepared |
| guardshifts | - | - | societyId, guardId, gateId, startsAt, endsAt, status | Admin plan | Explicit new collection only | prepared |
| guardattendances | - | - | societyId, shiftId, guardId, inAt | Admin plan | Explicit new collection only | prepared |
| securityincidents | - | - | societyId, reportedBy, title, incidentAt, severity, status | Admin plan | Explicit new collection only | prepared |
| visitoridentities | - | - | societyId, displayName | Admin plan | Explicit new collection only | prepared |
| visitorvisitdetails | - | - | societyId, visitId, identityId, gateId | Admin plan | Explicit new collection only | prepared |
| visitorinvitations | - | - | societyId, flatId, invitedBy, validFrom, expiresAt, status | Admin plan | Explicit new collection only | prepared |
| visitordecisions | - | - | societyId, visitId, decidedBy, decision, decidedAt | Admin plan | Explicit new collection only | prepared |
| visitorpasses | - | - | societyId, invitationId, tokenDigest, expiresAt | Admin plan | Explicit new collection only | prepared |
| domesticstaff | - | - | societyId, name, category, status | Admin plan | Explicit new collection only | prepared |
| staffattendances | - | - | societyId, staffId, inAt | Admin plan | Explicit new collection only | prepared |
| parkingassignments | - | - | societyId, slotId, vehicleId, startsAt, status | Admin plan | Explicit new collection only | prepared |
| parkinglogs | - | - | societyId, assignmentId, actorId, action, eventAt | Admin plan | Explicit new collection only | prepared |
| maintenanceconfigs | - | - | societyId, code, amountMinor, currency, effectiveFrom | Admin plan | Explicit new collection only | prepared |
| maintenancebills | - | - | societyId, flatId, billingPeriod, amountMinor, currency, dueAt, status | Admin plan | Explicit new collection only | prepared |
| maintenancebillitems | - | - | societyId, billId, description, amountMinor, currency | Admin plan | Explicit new collection only | prepared |
| maintenanceadjustments | - | - | societyId, billId, amountMinor, currency, direction, reason, createdBy | Admin plan | Explicit new collection only | prepared |
| payments | - | - | societyId, billId, provider, providerAccount, providerTransactionId, amountMinor, currency, status | Admin plan | Explicit new collection only | prepared |
| receipts | - | - | societyId, paymentId, reference, amountMinor, currency, issuedAt | Admin plan | Explicit new collection only | prepared |
| expenses | - | - | societyId, reference, amountMinor, currency, postedAt, description, status | Admin plan | Explicit new collection only | prepared |
| incomes | - | - | societyId, reference, amountMinor, currency, postedAt, description, status | Admin plan | Explicit new collection only | prepared |
| financialyears | - | - | societyId, label, startsAt, endsAt, status | Admin plan | Explicit new collection only | prepared |
| ledgeraccounts | - | - | societyId, code, name, currency, classification | Admin plan | Explicit new collection only | prepared |
| ledgerentries | - | - | societyId, reference, yearId, debitAccountId, creditAccountId, amountMinor, currency, postedAt | Admin plan | Explicit new collection only | prepared |
| referencecategories | - | - | group, code, label | Admin plan | Explicit new collection only | prepared |
| complaints | - | - | societyId, flatId, raisedBy, categoryId, title, description, status | Admin plan | Explicit new collection only | prepared |
| complaintcomments | - | - | societyId, complaintId, authorId, body | Admin plan | Explicit new collection only | prepared |
| complainthistories | - | - | societyId, complaintId, actorId, to | Admin plan | Explicit new collection only | prepared |
| eventparticipants | - | - | societyId, eventId, userId, status | Admin plan | Explicit new collection only | prepared |
| polls | - | - | societyId, title, closesAt, options, status | Admin plan | Explicit new collection only | prepared |
| pollvotes | - | - | societyId, pollId, userId, optionIndex | Admin plan | Explicit new collection only | prepared |
| facilityschedules | - | - | societyId, amenityId, startsAt, endsAt, status | Admin plan | Explicit new collection only | prepared |
| vendors | - | - | societyId, code, name, status | Admin plan | Explicit new collection only | prepared |
| assets | - | - | societyId, tag, name, status | Admin plan | Explicit new collection only | prepared |
| assetmaintenancelogs | - | - | societyId, assetId, serviceAt, details | Admin plan | Explicit new collection only | prepared |
| subscriptionplans | - | - | code, version, name, currency, monthlyMinor, yearlyMinor, maxUnits, trialDays, status | Admin plan | Explicit new collection only | prepared |
| subscriptions | - | - | societyId, planId, planVersion, amountMinor, currency, cycle, startsAt, endsAt, status | Admin plan | Explicit new collection only | prepared |
| subscriptioninvoices | - | - | societyId, subscriptionId, reference, planCode, planVersion, planName, cycle, amountMinor, currency, issuedAt | Admin plan | Explicit new collection only | prepared |
| subscriptionpayments | - | - | societyId, invoiceId, provider, providerAccount, providerTransactionId, amountMinor, currency, status | Admin plan | Explicit new collection only | prepared |
| subscriptionhistories | - | - | societyId, subscriptionId, event | Admin plan | Explicit new collection only | prepared |
| demoschedules | - | - | requestId, scheduledAt, hostId, status | Admin plan | Explicit new collection only | prepared |
| productmedia | - | - | title, application, storageKey, mime, bytes, order | Admin plan | Explicit new collection only | prepared |
| productbrochures | - | - | title, version, status, content | Admin plan | Explicit new collection only | prepared |
| brochurerequests | - | - | reference, submissionId, fullName, email, phone, organizationName, designation, propertyType, totalUnits, totalBuildings, city, state, country, preferredContactMethod, privacyConsentAt, status | Admin plan | Explicit new collection only | prepared |
| brochureemaillogs | - | - | requestId, versionId, idempotencyKey, status, attempts, changedAt | Admin plan | Explicit new collection only | prepared |
| brochurenotes | - | - | requestId, authorId, text | Admin plan | Explicit new collection only | prepared |
| aidocuments | - | - | societyId, title, storageKey, status, uploadedBy | Admin plan | Explicit new collection only | prepared |
| aidocumentchunks | - | - | societyId, documentId, ordinal, content | Admin plan | Explicit new collection only | prepared |
| aiconversations | - | - | societyId, userId, status | Admin plan | Explicit new collection only | prepared |
| aimessages | - | - | societyId, conversationId, role, text | Admin plan | Explicit new collection only | prepared |
| aiusagelogs | - | - | societyId, userId, provider, modelName, inputTokens, outputTokens, status | Admin plan | Explicit new collection only | prepared |
| notificationtemplates | - | - | code, locale, body, channel | Admin plan | Explicit new collection only | prepared |
| notificationpreferences | - | - | societyId, userId, event, channel | Admin plan | Explicit new collection only | prepared |
| notificationdeliverylogs | - | - | societyId, notificationId, recipientId, channel, attempts, status | Admin plan | Explicit new collection only | prepared |
| reportexports | - | - | societyId, requestedBy, reportType, status | Admin plan | Explicit new collection only | prepared |
| securityevents | - | - | event, outcome | Admin plan | Explicit new collection only | prepared |
| backgroundjobs | - | - | kind, referenceId, idempotencyKey, attempts, nextRunAt, status | Admin plan | Explicit new collection only | prepared |
| idempotencykeys | - | - | namespace, keyDigest, expiresAt | Admin plan | Explicit new collection only | prepared |
| databasemigrations | - | - | _id, appliedAt, collectionName | Admin plan | Explicit new collection only | prepared |
| mpincredentials | - | - | userId, digest, salt, version, pepperVersion, generation, lastChangedAt | Admin plan | Excluded until MPIN approval | inactive; excluded from initialization |
| mpintrustedbrowsers | - | - | userId, tokenDigest, credentialGeneration, expiresAt | Admin plan | Excluded until MPIN approval | inactive; excluded from initialization |

## Reconciliation with the requested concepts

| Concepts | Resolution |
| --- | --- |
| OTP challenges | Redis only. No MongoDB OTP collection. |
| Buildings, wings, floors, flats and occupancy | blocks/floors/flats stay canonical. WingFloorPlacement adds optional wing placement without changing floor uniqueness. SocietyMembership stays canonical; OccupancyPeriod preserves history in the plan. |
| Residents, family, committee | User + SocietyMembership stay the resident identity/membership model. FamilyMember references membership. societycommittees remains canonical. |
| Modules, permissions, roles, assignments and permission audit | portalmodules, portalpermissions, portalroletemplates, admingrants, societyrolerevisions and societyrolebaselines remain canonical. Embedded revisions retain permissions and assignment history. Society.moduleConfig retains availability. RoleScopeBinding is future additive configuration. |
| Guards, gates, shifts, attendance and incidents | securityguards and gates are canonical; GuardShift, GuardAttendance and SecurityIncident are prepared. |
| Visitor identities, visits, invitations, decisions, passes and deliveries | visitors remains the current visit record and deliveries is retained. VisitorIdentity and VisitorVisitDetail add separated identity and optional gate/guard details. VisitorInvitation, VisitorDecision and VisitorPass are prepared. |
| Domestic staff and vehicles/parking | vehicles and parkingslots stay canonical. DomesticStaff, StaffAttendance, ParkingAssignment and ParkingLog are prepared. |
| Maintenance, accounting and subscriptions | maintenancerequests stays canonical; bills, items, adjustments, ledger and provider records are separate. Plan features are embedded in immutable-version candidates; no plan pricing seed. |
| Complaints and categories | Complaint, ComplaintComment and ComplaintHistory are separate. ReferenceCategory consolidates complaint, vehicle, visitor and facility category vocabularies by group. |
| Notices, events, polls, facilities, assets and documents | notices/noticereads, communityevents, amenities/amenitybookings and societydocuments are canonical. EventParticipant, Poll/Vote, FacilitySchedule, Asset/AssetMaintenanceLog and Vendor are prepared. |
| Demo vs brochure | demorequests retains embedded notes. DemoSchedule is separate. Brochure leads, notes, PDF metadata, media and delivery logs are distinct. PDFs and future media store object keys. |
| AI and notifications | Five AI models are prepared; no external vector store. notifications stays canonical; template, preference and delivery log definitions are prepared. |
| Platform settings, history, flags and integrations | platformsettings already holds versioned categories, including flags, maintenance announcement and defaults. Integration credentials stay in approved secret storage. No duplicate config/history collection; scheduled maintenance orchestration is deferred. |
| Reports, audit, security and login history | auditlogs is retained; exports and security events are prepared. Login events may share the security event collection under a retention policy. |
| Counters, migrations, jobs, idempotency | Existing opaque references avoid counters. DatabaseMigration tracks approved initialization; job and idempotency definitions are inactive. Prefer existing Redis for ephemeral state where appropriate. |
