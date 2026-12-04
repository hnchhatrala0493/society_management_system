/** Request schemas for the API v1 (spec-named) endpoints. All objects are strict: unknown fields are rejected. */
import { z } from 'zod';
import { device } from './auth.validators';
import { clientRequestId, dateRange, multiline, objectId, page, storageKey, text, vehicleNumber } from './common';

const expoToken = z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/, 'Invalid Expo push token');
const deviceId = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);
const semver = z.string().regex(/^\d+\.\d+\.\d+$/, 'Use a version such as 1.2.0');

export const sessionParams = z.strictObject({ id: objectId });
export const languageBody = z.strictObject({ language: z.enum(['en', 'hi', 'gu']) });
export const appVersionQuery = z.strictObject({ current: semver.optional() });

export const unitSearchQuery = z.strictObject({ ...page, tower: text(40).optional(), number: text(20).optional(), q: text(40).optional() })
  .refine(value => value.tower || value.number || value.q, 'Provide tower, number or q');

export const passCodeBody = z.strictObject({ code: z.string().trim().min(10).max(14).regex(/^[A-Fa-f0-9 -]+$/, 'Invalid pass code') });
export const passRedeemBody = z.strictObject({
  token: z.string().trim().min(16).max(512).optional(), code: z.string().trim().min(10).max(14).optional(), clientRequestId,
  visitorCount: z.number().int().min(1).max(50).optional(), vehicleNumber: vehicleNumber.optional(), notes: multiline(500).optional(),
}).refine(value => Boolean(value.token) !== Boolean(value.code), 'Provide exactly one of token or code');

export const deliveryHandoverBody = z.strictObject({
  clientRequestId, mode: z.enum(['LEFT_AT_GATE', 'HANDED_TO_RESIDENT', 'DELIVERED_TO_DOOR']),
  packageCount: z.number().int().min(1).max(50).default(1), description: text(200).optional(), collectedByName: text(80).optional(),
  notes: multiline(300).optional(), photoKey: storageKey.optional(),
});

export const searchQuery = z.strictObject({ ...page, q: text(60, 1) });
export const vehicleSearchQuery = z.strictObject({ q: text(16, 2), limit: z.coerce.number().int().min(1).max(50).default(20) });
export const vehicleExitBody = z.strictObject({ vehicleVisitId: objectId.optional(), vehicleNumber: vehicleNumber.optional() })
  .refine(value => Boolean(value.vehicleVisitId) !== Boolean(value.vehicleNumber), 'Provide exactly one of vehicleVisitId or vehicleNumber');

export const scheduleQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(31).default(7) });
export const historyQuery = z.strictObject({ ...page, ...dateRange });

/** Accepts the device-authorization shape and, for older builds, an Expo push token in the same call. */
export const deviceRegisterBody = z.strictObject({
  deviceId, platform: z.enum(['ios', 'android', 'web']), appVersion: device.shape.appVersion.optional(), model: text(80).optional(), token: expoToken.optional(),
});
export const heartbeatBody = z.strictObject({ appVersion: device.shape.appVersion.optional(), pendingSyncCount: z.number().int().min(0).max(100_000).optional() }).default({});
export const pushTokenBody = z.strictObject({ token: expoToken, platform: z.enum(['ios', 'android', 'web']), deviceId });
export const removeTokenBody = z.strictObject({ token: expoToken });

export const fileQuery = z.strictObject({ expires: z.coerce.number().int().positive(), signature: z.string().regex(/^[a-f0-9]{64}$/) });
export const emptyBody = z.strictObject({});

// Internal (server-to-server, Society Admin portal)
export const internalSocietyParams = z.strictObject({ societyId: objectId });
export const internalDeviceParams = z.strictObject({ societyId: objectId, id: objectId });
export const internalVisitorParams = z.strictObject({ societyId: objectId, id: objectId });
export const internalRevokeBody = z.strictObject({ actorUserId: objectId, reason: text(200).optional() });
