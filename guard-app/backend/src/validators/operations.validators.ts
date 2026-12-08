import { z } from 'zod';
import { DELIVERY_CATEGORIES, INCIDENT_CATEGORIES, INCIDENT_PRIORITIES, STAFF_CATEGORIES, VEHICLE_TYPES } from '../constants';
import { clientRequestId, dateRange, day, isoDate, looseEnum, multiline, objectId, page, storageKey, text, vehicleNumber } from './common';

export const passTokenBody = z.strictObject({ token: z.string().trim().min(16).max(512) });
export const passCheckInBody = z.strictObject({
  token: z.string().trim().min(16).max(512), clientRequestId,
  visitorCount: z.number().int().min(1).max(50).optional(), vehicleNumber: vehicleNumber.optional(), notes: multiline(500).optional(),
});
export const expectedVisitorsQuery = z.strictObject({ ...page, date: day.optional() });

export const createParcelBody = z.strictObject({
  clientRequestId, flatId: objectId, carrier: text(80), deliveryCategory: looseEnum(DELIVERY_CATEGORIES).default('Courier'),
  description: text(200).optional(), packageCount: z.number().int().min(1).max(50).default(1), trackingRef: text(80).optional(),
  photoKey: storageKey.optional(), notes: multiline(500).optional(), deliveryVisitorId: objectId.optional(),
});
export const collectParcelBody = z.strictObject({ collectedByName: text(80), collectorUserId: objectId.optional(), notes: multiline(300).optional() });
export const parcelListQuery = z.strictObject({ ...page, ...dateRange, flatId: objectId.optional() });

export const vehicleCheckInBody = z.strictObject({
  clientRequestId, vehicleNumber, vehicleType: looseEnum(VEHICLE_TYPES), flatId: objectId.optional(),
  visitorId: objectId.optional(), driverName: text(80).optional(),
  tagCode: text(80).optional(), overrideReason: text(300, 5).optional(),
});
export const vehicleTagBody = z.strictObject({ code: text(80, 4) });
export const eventTokenBody = z.strictObject({ code: text(512, 4) });
export const eventCheckInBody = z.strictObject({ code: text(512, 4), persons: z.number().int().min(1).max(100).optional(), clientRequestId });
export const vehicleViolationBody = z.strictObject({ clientRequestId, vehicleNumber: vehicleNumber.optional(), location: text(120), description: multiline(1000), uploadId: objectId.optional() });
export const vehicleListQuery = z.strictObject({ ...page, ...dateRange, search: text(16).optional(), kind: z.enum(['RESIDENT', 'VISITOR']).optional() });

export const staffListQuery = z.strictObject({ ...page, category: looseEnum(STAFF_CATEGORIES).optional(), flatId: objectId.optional(),
  search: text(60).optional(), inside: z.enum(['true', 'false']).transform(value => value === 'true').optional() });
export const staffMovementBody = z.strictObject({ clientRequestId: clientRequestId.optional(), qrToken: text(200, 10).optional() }).default({});
export const staffScanBody = z.strictObject({ token: text(200, 10) });
export const staffAttendanceQuery = z.strictObject({ ...page, date: day.optional() });
export const staffHistoryQuery = z.strictObject({ ...page, ...dateRange, staffId: objectId.optional() });

export const startShiftBody = z.strictObject({ shiftId: objectId.optional() }).default({});
export const endShiftBody = z.strictObject({ notes: multiline(500).optional() }).default({});
export const handoverBody = z.strictObject({ notes: multiline(2000), keysHandedOver: z.boolean().default(false), equipmentNotes: multiline(500).optional() });
export const attendanceQuery = z.strictObject({ ...page, ...dateRange });
export const summaryQuery = z.strictObject({ ...dateRange });
export const upcomingQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(31).default(7) });

export const createIncidentBody = z.strictObject({
  clientRequestId, category: looseEnum(INCIDENT_CATEGORIES), title: text(160).optional(), description: multiline(4000),
  priority: looseEnum(INCIDENT_PRIORITIES), location: text(120), incidentAt: isoDate.optional(),
  attachmentKeys: z.array(storageKey).max(5).optional(),
});
export const incidentListQuery = z.strictObject({ ...page, ...dateRange, status: z.enum(['OPEN', 'RESOLVED']).optional(),
  priority: looseEnum(INCIDENT_PRIORITIES).optional(), category: looseEnum(INCIDENT_CATEGORIES).optional(), mine: z.enum(['true', 'false']).optional() });
export const commentBody = z.strictObject({ body: multiline(2000) });

export const notificationListQuery = z.strictObject({ ...page, unreadOnly: z.enum(['true', 'false']).transform(value => value === 'true').optional(), type: text(60).optional() });
export const registerDeviceBody = z.strictObject({
  token: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/, 'Invalid Expo push token'),
  platform: z.enum(['ios', 'android', 'web']), deviceId: z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/),
});

export const flatListQuery = z.strictObject({ ...page, blockId: objectId.optional(), wingId: objectId.optional(), search: text(20).optional(),
  occupied: z.enum(['true', 'false']).transform(value => value === 'true').optional() });
export const residentSearchQuery = z.strictObject({ q: text(60, 1), limit: z.coerce.number().int().min(1).max(50).default(20) });

export const reportRangeQuery = z.strictObject({ ...page, from: isoDate.optional(), to: isoDate.optional() });
export const dailyReportQuery = z.strictObject({ date: day.optional() });
