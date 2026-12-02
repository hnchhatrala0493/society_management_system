import { Schema, type InferSchemaType, type SchemaDefinition, type IndexDefinition, type IndexOptions, type Connection } from 'mongoose';

const text = (maxlength = 160) => ({ type: String, required: true, trim: true, maxlength } as const);
const note = (maxlength = 1000) => ({ ...text(maxlength), required: false } as const);
const id = (ref: string, required = true) => ({ type: Schema.Types.ObjectId, ref, required } as const);
const date = (required = true) => ({ type: Date, required } as const);
const number = (min = 0) => ({ type: Number, required: true, min, validate: Number.isSafeInteger } as const);
const currency = { type: String, required: true, match: /^[A-Z]{3}$/ } as const;
const state = <T extends string>(values: readonly T[]) => ({ type: String, required: true, enum: values, default: values[0] } as const);
const key = (fields: IndexDefinition, options: IndexOptions = {}) => ({ fields, options });
const unique = (fields: IndexDefinition) => key(fields, { unique: true });
const timeline = key({ societyId: 1, createdAt: -1 });
const owner = { societyId: id('Society') };
const user = id('User');

function define<T extends SchemaDefinition>(collection: string, fields: T, indexes: ReturnType<typeof key>[]) {
  const schema = new Schema(fields, { collection, timestamps: true, strict: 'throw', autoCreate: false, autoIndex: false });
  const hidden = Object.entries(schema.paths).filter(([, path]) => path.options.select === false).map(([path]) => path);
  if (hidden.length) schema.set('toJSON', { transform(_document, result) {
    for (const path of hidden) Reflect.deleteProperty(result, path);
    return result;
  } });
  for (const { fields: keys, options } of indexes) schema.index(keys, options);
  return schema;
}
function tenant<T extends SchemaDefinition>(collection: string, fields: T, indexes: ReturnType<typeof key>[] = [timeline]) {
  return define(collection, { ...owner, ...fields }, indexes);
}

const storageKey = { ...text(512), match: /^(?!\/)(?!.*\.\.)(?!.*:\/\/)[A-Za-z0-9/_\-.]+$/ } as const;
const money = { amountMinor: number(), currency };
const period = { ...text(7), match: /^\d{4}-(0[1-9]|1[0-2])$/ } as const;
const unit = id('Flat');
const domestic = id('DomesticStaff');
const complaint = id('Complaint');
const brochure = id('ProductBrochure');
const document = id('AiDocument');

export const schemas = {
  Wing: tenant('wings', { blockId: id('Block'), code: text(30), name: text(), status: state(['ACTIVE', 'INACTIVE']) },
    [unique({ societyId: 1, blockId: 1, code: 1 })]),
  WingFloorPlacement: tenant('wingfloorplacements', { wingId: id('Wing'), floorId: id('Floor') },
    [unique({ societyId: 1, floorId: 1 }), key({ societyId: 1, wingId: 1 })]),
  OccupancyPeriod: tenant('occupancyperiods', { membershipId: id('SocietyMembership'), flatId: unit, userId: user,
    occupancyType: state(['OWNER', 'JOINT_OWNER', 'TENANT', 'OCCUPANT']), startsAt: date(), endsAt: date(false),
    status: state(['ACTIVE', 'ENDED']) }, [unique({ societyId: 1, membershipId: 1, startsAt: 1 }),
    key({ societyId: 1, membershipId: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } }),
    key({ societyId: 1, flatId: 1, startsAt: -1 })]),
  FamilyMember: tenant('familymembers', { membershipId: id('SocietyMembership'), name: text(), relationship: text(50),
    linkedUserId: id('User', false), status: state(['ACTIVE', 'INACTIVE']) }, [key({ societyId: 1, membershipId: 1, status: 1 })]),
  // Future scope bindings complement the existing role/grant system. The runtime does not read them.
  RoleScopeBinding: tenant('rolescopebindings', { grantId: id('AdminGrant'), permission: text(120),
    scope: state(['OWN', 'FLAT', 'WING', 'BUILDING', 'ASSIGNED', 'SOCIETY']), targetId: Schema.Types.ObjectId },
    [unique({ societyId: 1, grantId: 1, permission: 1, scope: 1, targetId: 1 })]),
  GuardShift: tenant('guardshifts', { guardId: id('SecurityGuard'), gateId: id('Gate'), startsAt: date(), endsAt: date(),
    status: state(['SCHEDULED', 'CANCELLED', 'COMPLETED']) }, [key({ societyId: 1, guardId: 1, startsAt: 1 })]),
  GuardAttendance: tenant('guardattendances', { shiftId: id('GuardShift'), guardId: id('SecurityGuard'), inAt: date(), outAt: date(false) },
    [unique({ societyId: 1, shiftId: 1 })]),
  SecurityIncident: tenant('securityincidents', { reportedBy: user, gateId: id('Gate', false), title: text(),
    incidentAt: date(), severity: state(['LOW', 'MEDIUM', 'HIGH']), status: state(['OPEN', 'RESOLVED']), details: note() },
    [key({ societyId: 1, status: 1, incidentAt: -1 })]),
  VisitorIdentity: tenant('visitoridentities', { displayName: text(), contactDigest: { ...note(64), select: false }, lastVisitAt: date(false) },
    [key({ societyId: 1, lastVisitAt: -1 })]),
  VisitorVisitDetail: tenant('visitorvisitdetails', { visitId: id('Visitor'), identityId: id('VisitorIdentity'),
    gateId: id('Gate'), guardId: id('SecurityGuard', false), checkedInAt: date(false), checkedOutAt: date(false) },
    [unique({ societyId: 1, visitId: 1 }), key({ societyId: 1, checkedInAt: -1 })]),
  VisitorInvitation: tenant('visitorinvitations', { identityId: id('VisitorIdentity', false), flatId: unit, invitedBy: user,
    validFrom: date(), expiresAt: date(), status: state(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']) },
    [key({ societyId: 1, flatId: 1, expiresAt: -1 })]),
  VisitorDecision: tenant('visitordecisions', { visitId: id('Visitor'), decidedBy: user, decision: state(['APPROVED', 'REJECTED']),
    decidedAt: date(), reason: note() }, [key({ societyId: 1, visitId: 1, decidedAt: -1 })]),
  VisitorPass: tenant('visitorpasses', { invitationId: id('VisitorInvitation'), tokenDigest: { ...text(64), select: false },
    expiresAt: date(), consumedAt: date(false), revokedAt: date(false) },
    [unique({ tokenDigest: 1 }), key({ expiresAt: 1 }, { expireAfterSeconds: 0 })]),
  DomesticStaff: tenant('domesticstaff', { name: text(), category: text(80), status: state(['ACTIVE', 'INACTIVE']) }),
  StaffAttendance: tenant('staffattendances', { staffId: domestic, gateId: id('Gate', false), inAt: date(), outAt: date(false) },
    [key({ societyId: 1, staffId: 1, inAt: -1 })]),
  ParkingAssignment: tenant('parkingassignments', { slotId: id('ParkingSlot'), vehicleId: id('Vehicle'), startsAt: date(),
    endsAt: date(false), status: state(['ACTIVE', 'RELEASED']) }, [
    key({ societyId: 1, slotId: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } }),
    key({ societyId: 1, vehicleId: 1, startsAt: -1 })]),
  ParkingLog: tenant('parkinglogs', { assignmentId: id('ParkingAssignment'), actorId: user, action: state(['ASSIGNED', 'RELEASED']), eventAt: date() },
    [key({ societyId: 1, assignmentId: 1, eventAt: -1 })]),
  MaintenanceConfig: tenant('maintenanceconfigs', { code: text(50), ...money, effectiveFrom: date(), description: note() },
    [unique({ societyId: 1, code: 1, effectiveFrom: 1 })]),
  MaintenanceBill: tenant('maintenancebills', { flatId: unit, billingPeriod: period, ...money, dueAt: date(),
    status: state(['DRAFT', 'FINALIZED', 'REVERSED']), finalizedAt: date(false) },
    [unique({ societyId: 1, flatId: 1, billingPeriod: 1 }), key({ societyId: 1, status: 1, dueAt: 1 })]),
  MaintenanceBillItem: tenant('maintenancebillitems', { billId: id('MaintenanceBill'), description: text(), ...money },
    [key({ societyId: 1, billId: 1 })]),
  MaintenanceAdjustment: tenant('maintenanceadjustments', { billId: id('MaintenanceBill'), ...money,
    direction: state(['CREDIT', 'DEBIT']), reason: text(500), createdBy: user, reversesId: id('MaintenanceAdjustment', false) },
    [key({ societyId: 1, billId: 1, createdAt: -1 })]),
  Payment: tenant('payments', { billId: id('MaintenanceBill'), provider: text(40), providerAccount: text(100),
    providerTransactionId: text(180), ...money, status: state(['PENDING', 'CONFIRMED', 'FAILED', 'REVERSED']) },
    [unique({ provider: 1, providerAccount: 1, providerTransactionId: 1 }), key({ societyId: 1, billId: 1, createdAt: -1 })]),
  Receipt: tenant('receipts', { paymentId: id('Payment'), reference: text(80), ...money, issuedAt: date(), storageKey: { ...storageKey, required: false } },
    [unique({ societyId: 1, reference: 1 }), unique({ societyId: 1, paymentId: 1 })]),
  Expense: tenant('expenses', { reference: text(80), vendorId: id('Vendor', false), ...money, postedAt: date(), description: text(),
    status: state(['DRAFT', 'POSTED', 'REVERSED']) }, [unique({ societyId: 1, reference: 1 }), key({ societyId: 1, postedAt: -1 })]),
  Income: tenant('incomes', { reference: text(80), ...money, postedAt: date(), description: text(),
    status: state(['DRAFT', 'POSTED', 'REVERSED']) }, [unique({ societyId: 1, reference: 1 }), key({ societyId: 1, postedAt: -1 })]),
  FinancialYear: tenant('financialyears', { label: text(40), startsAt: date(), endsAt: date(), status: state(['OPEN', 'CLOSED']) },
    [unique({ societyId: 1, label: 1 })]),
  LedgerAccount: tenant('ledgeraccounts', { code: text(50), name: text(), currency,
    classification: state(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']) }, [unique({ societyId: 1, code: 1 })]),
  LedgerEntry: tenant('ledgerentries', { reference: text(80), yearId: id('FinancialYear'), debitAccountId: id('LedgerAccount'),
    creditAccountId: id('LedgerAccount'), ...money, postedAt: date(), reversesId: id('LedgerEntry', false) },
    [unique({ societyId: 1, reference: 1 }), key({ societyId: 1, yearId: 1, postedAt: 1 })]),
  ReferenceCategory: define('referencecategories', { group: state(['COMPLAINT', 'VISITOR', 'VEHICLE', 'FACILITY']),
    code: text(50), label: text(), active: { type: Boolean, default: true } }, [unique({ group: 1, code: 1 })]),
  Complaint: tenant('complaints', { flatId: unit, raisedBy: user, categoryId: id('ReferenceCategory'), title: text(),
    description: text(4000), status: state(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']) }, [key({ societyId: 1, status: 1, createdAt: -1 })]),
  ComplaintComment: tenant('complaintcomments', { complaintId: complaint, authorId: user, body: text(4000) },
    [key({ societyId: 1, complaintId: 1, createdAt: 1 })]),
  ComplaintHistory: tenant('complainthistories', { complaintId: complaint, actorId: user, from: note(30), to: text(30), reason: note() },
    [key({ societyId: 1, complaintId: 1, createdAt: 1 })]),
  EventParticipant: tenant('eventparticipants', { eventId: id('CommunityEvent'), userId: user, status: state(['GOING', 'CANCELLED']) },
    [unique({ societyId: 1, eventId: 1, userId: 1 })]),
  Poll: tenant('polls', { title: text(), closesAt: date(), options: { type: [String], required: true, validate: (a: string[]) => a.length >= 2 && a.length <= 20 && a.every(x => x.trim().length > 0 && x.length <= 160) },
    status: state(['DRAFT', 'OPEN', 'CLOSED']) }, [key({ societyId: 1, status: 1, closesAt: 1 })]),
  PollVote: tenant('pollvotes', { pollId: id('Poll'), userId: user, optionIndex: { ...number(), max: 19 } },
    [unique({ societyId: 1, pollId: 1, userId: 1 })]),
  FacilitySchedule: tenant('facilityschedules', { amenityId: id('Amenity'), startsAt: date(), endsAt: date(),
    status: state(['AVAILABLE', 'BLOCKED']) }, [key({ societyId: 1, amenityId: 1, startsAt: 1 })]),
  Vendor: tenant('vendors', { code: text(50), name: text(), contact: note(), status: state(['ACTIVE', 'INACTIVE']) },
    [unique({ societyId: 1, code: 1 })]),
  Asset: tenant('assets', { tag: text(80), name: text(), vendorId: id('Vendor', false), status: state(['ACTIVE', 'RETIRED']) },
    [unique({ societyId: 1, tag: 1 })]),
  AssetMaintenanceLog: tenant('assetmaintenancelogs', { assetId: id('Asset'), vendorId: id('Vendor', false), serviceAt: date(), details: text(1000) },
    [key({ societyId: 1, assetId: 1, serviceAt: -1 })]),
  SubscriptionPlan: define('subscriptionplans', { code: text(50), version: number(1), name: text(), currency, monthlyMinor: number(),
    yearlyMinor: number(), maxUnits: number(1), maxSocieties: { ...number(1), required: false }, trialDays: number(), status: state(['DRAFT', 'PUBLISHED', 'ARCHIVED']), features: { type: [String], validate: (a: string[]) => a.length <= 100 && a.every(x => /^[a-z][a-z0-9_-]{0,79}$/i.test(x)) } },
    [unique({ code: 1, version: 1 }), key({ status: 1, code: 1 })]),
  Subscription: tenant('subscriptions', { planId: id('SubscriptionPlan'), planVersion: number(1), ...money,
    cycle: state(['MONTHLY', 'YEARLY']), startsAt: date(), endsAt: date(), renewAt: date(false), status: state(['TRIAL', 'ACTIVE', 'ENDED', 'CANCELLED']) },
    [key({ societyId: 1, status: 1, endsAt: 1 })]),
  SubscriptionInvoice: tenant('subscriptioninvoices', { subscriptionId: id('Subscription'), reference: text(80), planCode: text(50),
    planVersion: number(1), planName: text(), cycle: state(['MONTHLY', 'YEARLY']), ...money, issuedAt: date() },
    [unique({ societyId: 1, reference: 1 }), key({ societyId: 1, subscriptionId: 1, issuedAt: -1 })]),
  SubscriptionPayment: tenant('subscriptionpayments', { invoiceId: id('SubscriptionInvoice'), provider: text(40),
    providerAccount: text(100), providerTransactionId: text(180), ...money, status: state(['PENDING', 'CONFIRMED', 'FAILED', 'REVERSED']) },
    [unique({ provider: 1, providerAccount: 1, providerTransactionId: 1 }), key({ societyId: 1, invoiceId: 1 })]),
  SubscriptionHistory: tenant('subscriptionhistories', { subscriptionId: id('Subscription'), event: state(['STARTED', 'RENEWED', 'UPGRADED', 'DOWNGRADED', 'CANCELLED']),
    fromPlanId: id('SubscriptionPlan', false), toPlanId: id('SubscriptionPlan', false), actorId: id('User', false) },
    [key({ societyId: 1, subscriptionId: 1, createdAt: -1 })]),
  DemoSchedule: define('demoschedules', { requestId: id('DemoRequest'), scheduledAt: date(), hostId: user,
    status: state(['SCHEDULED', 'COMPLETED', 'CANCELLED']) }, [key({ requestId: 1, scheduledAt: -1 })]),
  ProductMedia: define('productmedia', { title: text(), description: note(), application: text(60),
    moduleCode: note(80), storageKey, mime: state(['image/png', 'image/jpeg', 'image/webp']), bytes: { ...number(1), max: 5 * 1024 * 1024 },
    order: number(), active: { type: Boolean, default: false } }, [unique({ storageKey: 1 }), key({ active: 1, order: 1 })]),
  ProductBrochure: define('productbrochures', { title: text(), version: number(1), status: state(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
    content: { ...text(50_000), select: false }, storageKey: { ...storageKey, required: false }, pdfBytes: { ...number(1), required: false },
    publishedAt: date(false), mediaIds: [{ type: Schema.Types.ObjectId, ref: 'ProductMedia' }],
    plans: [{ _id: false, code: text(50), version: number(1), currency, monthlyMinor: number(), yearlyMinor: number() }] },
    [unique({ version: 1 }), key({ status: 1, publishedAt: -1 })]),
  BrochureRequest: define('brochurerequests', { reference: text(80), submissionId: text(80), fullName: text(100),
    email: { ...text(254), lowercase: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ }, phone: { ...text(24), match: /^\+[1-9]\d{1,14}$/ }, organizationName: text(),
    designation: text(100), propertyType: text(100), totalUnits: { ...number(1), max: 999999 },
    totalBuildings: { ...number(1), max: 999999 }, city: text(), state: text(), country: text(),
    postalCode: note(20), existingSoftware: note(), additionalRequirements: note(2000),
    interestedFeatures: { type: [String], validate: (a: string[]) => a.length <= 50 && a.every(x => x.length > 0 && x.length <= 128) },
    interestedPlanId: id('SubscriptionPlan', false), implementationTimeline: note(80),
    preferredContactMethod: state(['Email', 'Phone']),
    source: { utm_source: note(100), utm_medium: note(100), utm_campaign: note(100) },
    privacyConsentAt: date(), marketingConsentAt: date(false), versionId: id('ProductBrochure', false), assignedTo: id('User', false),
    followUpAt: date(false), status: state(['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'CONVERTED', 'CLOSED']) },
    [unique({ submissionId: 1 }), unique({ reference: 1 }), key({ status: 1, createdAt: -1 })]),
  BrochureEmailLog: define('brochureemaillogs', { requestId: id('BrochureRequest'), versionId: brochure,
    idempotencyKey: text(120), status: state(['QUEUED', 'SUBMITTED', 'DELIVERED', 'FAILED']), attempts: number(),
    providerMessageId: note(180), errorCode: note(60), changedAt: date() },
    [unique({ idempotencyKey: 1 }), key({ requestId: 1, createdAt: -1 })]),
  BrochureNote: define('brochurenotes', { requestId: id('BrochureRequest'), authorId: user, text: text(2000) },
    [key({ requestId: 1, createdAt: -1 })]),
  AiDocument: tenant('aidocuments', { title: text(), storageKey, status: state(['PENDING', 'INDEXED', 'FAILED', 'ARCHIVED']), uploadedBy: user },
    [key({ societyId: 1, status: 1, createdAt: -1 })]),
  AiDocumentChunk: tenant('aidocumentchunks', { documentId: document, ordinal: number(), content: { ...text(20_000), select: false }, embeddingRef: note(300) },
    [unique({ societyId: 1, documentId: 1, ordinal: 1 })]),
  AiConversation: tenant('aiconversations', { userId: user, title: note(), status: state(['ACTIVE', 'ARCHIVED']) },
    [key({ societyId: 1, userId: 1, updatedAt: -1 })]),
  AiMessage: tenant('aimessages', { conversationId: id('AiConversation'), role: state(['USER', 'ASSISTANT']), text: { ...text(30_000), select: false } },
    [key({ societyId: 1, conversationId: 1, createdAt: 1 })]),
  AiUsageLog: tenant('aiusagelogs', { userId: user, provider: text(50), modelName: text(100), inputTokens: number(), outputTokens: number(),
    status: state(['SUCCEEDED', 'FAILED']), costMinor: { ...number(), required: false },
    costKind: { type: String, enum: ['ESTIMATED', 'MEASURED'] }, currency: { ...currency, required: false } },
    [key({ societyId: 1, userId: 1, createdAt: -1 })]),
  NotificationTemplate: define('notificationtemplates', { code: text(80), locale: text(15), body: text(4000),
    channel: state(['IN_APP', 'EMAIL', 'SMS']), active: { type: Boolean, default: false } }, [unique({ code: 1, locale: 1, channel: 1 })]),
  NotificationPreference: tenant('notificationpreferences', { userId: user, event: text(80),
    channel: state(['IN_APP', 'EMAIL', 'SMS']), enabled: { type: Boolean, default: false } },
    [unique({ societyId: 1, userId: 1, event: 1, channel: 1 })]),
  NotificationDeliveryLog: tenant('notificationdeliverylogs', { notificationId: id('Notification'), recipientId: user,
    channel: state(['IN_APP', 'EMAIL', 'SMS']), attempts: number(), status: state(['QUEUED', 'SUBMITTED', 'DELIVERED', 'FAILED']) },
    [key({ societyId: 1, notificationId: 1, createdAt: -1 })]),
  ReportExport: tenant('reportexports', { requestedBy: user, reportType: text(70), storageKey: { ...storageKey, required: false },
    expiresAt: date(false), status: state(['QUEUED', 'READY', 'FAILED', 'EXPIRED']) }, [key({ societyId: 1, requestedBy: 1, createdAt: -1 })]),
  SecurityEvent: define('securityevents', { userId: id('User', false), societyId: id('Society', false), event: text(80),
    outcome: state(['DENIED', 'ALLOWED', 'ERROR']), requestId: note(80) }, [key({ societyId: 1, createdAt: -1 }), key({ userId: 1, createdAt: -1 })]),
  BackgroundJob: define('backgroundjobs', { societyId: id('Society', false), kind: text(80), referenceId: { type: Schema.Types.ObjectId, required: true },
    idempotencyKey: text(160), attempts: number(), nextRunAt: date(), lockedUntil: date(false), status: state(['QUEUED', 'RUNNING', 'COMPLETE', 'FAILED']) },
    [unique({ idempotencyKey: 1 }), key({ status: 1, nextRunAt: 1 })]),
  IdempotencyKey: define('idempotencykeys', { namespace: text(80), keyDigest: { ...text(64), select: false }, expiresAt: date(),
    ownerId: id('User', false), societyId: id('Society', false) },
    [unique({ namespace: 1, keyDigest: 1 }), key({ expiresAt: 1 }, { expireAfterSeconds: 0 })]),
  DatabaseMigration: define('databasemigrations', { _id: text(160), appliedAt: date(), collectionName: text(100) }, []),
} as const;

for (const [schema, start, end] of [
  [schemas.OccupancyPeriod, 'startsAt', 'endsAt'],
  [schemas.GuardShift, 'startsAt', 'endsAt'],
  [schemas.GuardAttendance, 'inAt', 'outAt'],
  [schemas.StaffAttendance, 'inAt', 'outAt'],
  [schemas.VisitorInvitation, 'validFrom', 'expiresAt'],
  [schemas.VisitorVisitDetail, 'checkedInAt', 'checkedOutAt'],
  [schemas.ParkingAssignment, 'startsAt', 'endsAt'],
  [schemas.FinancialYear, 'startsAt', 'endsAt'],
  [schemas.FacilitySchedule, 'startsAt', 'endsAt'],
  [schemas.Subscription, 'startsAt', 'endsAt'],
] as const) {
  schema.path(end).validate(function (this: { get(path: string): unknown }, endTime: Date | undefined) {
    const startTime = this.get(start);
    return !endTime || (startTime instanceof Date && endTime > startTime);
  }, end + ' must follow ' + start);
}

schemas.LedgerEntry.path('creditAccountId').validate(function (this: { get(path: string): unknown }, credit: unknown) {
  return String(credit) !== String(this.get('debitAccountId'));
}, 'Debit and credit accounts must differ');

schemas.ProductBrochure.path('status').validate(function (this: { get(path: string): unknown }, status: string) {
  return status !== 'PUBLISHED' || Boolean(this.get('storageKey') && this.get('pdfBytes') && this.get('publishedAt'));
}, 'Publication requires a stored PDF and publication date');

export type PreparedModel = keyof typeof schemas;
export type DatabaseRecords = { [K in PreparedModel]: InferSchemaType<(typeof schemas)[K]> };

export function registerPreparedModels(connection: Connection) {
  return (Object.keys(schemas) as PreparedModel[]).map(name => {
    const schema = schemas[name] as Schema;
    const existing = connection.models[name];
    if (existing) {
      if (existing.schema !== schema || existing.collection.name !== schema.options.collection) throw new Error('Model registration conflict: ' + name);
      return existing;
    }
    return connection.model(name, schema);
  });
}
