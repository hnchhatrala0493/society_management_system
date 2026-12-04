import { z } from 'zod';
import { objectId, storageKey, text } from './common';

/** Strict: roles, permissions, status and society assignments are not accepted. */
export const updateProfileBody = z.strictObject({
  fullName: text(100, 2).optional(),
  profilePhotoKey: storageKey.nullable().optional(),
}).refine(value => Object.keys(value).length > 0, 'Provide at least one field');
export const updateSettingsBody = z.strictObject({
  language: z.enum(['en', 'hi', 'gu']).optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  notifications: z.strictObject({
    visitorUpdates: z.boolean().optional(), deliveries: z.boolean().optional(),
    shiftReminders: z.boolean().optional(), announcements: z.boolean().optional(),
  }).optional(),
  sound: z.boolean().optional(),
  vibration: z.boolean().optional(),
}).refine(value => Object.keys(value).length > 0, 'Provide at least one setting');
export const selectAssignmentBody = z.union([
  z.strictObject({ shiftId: objectId }),
  z.strictObject({ societyId: objectId, gateId: objectId }),
]);
