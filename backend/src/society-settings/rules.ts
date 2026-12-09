import mongoose from 'mongoose';
import { storedCategories } from './config.js';

/*
 * The rules other modules follow when they create something new. Read from the database every time, so both apps act on the
 * latest saved settings; nothing already created is changed.
 * SocietySettings is registered by each API itself, so it is looked up by name.
 */
export type Rules = {
  visitors: { invitationsEnabled: boolean; maxGuests: number | null; guestPhotoRequired: boolean; preCheckoutEnabled: boolean; qrValidityHours: number | null; frequentPassDays: number | null; entryExitNotifications: boolean };
  vehicles: { registrationEnabled: boolean };
  parking: { slotManagementEnabled: boolean; areas: string[]; visitorParkingAvailable: boolean };
  amenities: { bookingEnabled: boolean; approvalRequired: boolean; maxAdvanceDays: number | null; maxActivePerFlat: number | null; minCancelHours: number };
  events: { enabled: boolean; rsvpRequired: boolean; maxPerFlat: number | null; guestsAllowed: boolean; tokensEnabled: boolean; rsvpCancelHours: number; notify: 'ALL' | 'CHANGES' };
  notifications: { push: boolean; visitors: boolean; maintenance: boolean; events: boolean; amenities: boolean; noticeBoard: boolean };
  noticeBoard: { enabled: boolean; publishingRoles: string[]; defaultExpiryDays: number | null; notify: 'ALL' | 'IMPORTANT' | 'NONE' };
  security: { committeeRoles: string[]; historyDays: string; adminActionNotifications: boolean };
  residentAppMaintenance: MaintenanceValues;
  guardAppMaintenance: MaintenanceValues;
};
/** expectedEndAt is an ISO time, or '' when none was given. */
export type MaintenanceValues = { enabled: boolean; title: string; message: string; expectedEndAt: string };
type Doc = Record<string, unknown> | null;
export const settingsDocument = async (societyId: string) => (await mongoose.models.SocietySettings?.findOne({ societyId }).lean() ?? null) as Doc;
export function rulesFrom(doc: Doc) {
  return Object.fromEntries(storedCategories.map(category => {
    const saved = doc?.[category.key] as Record<string, unknown> | undefined;
    return [category.key, Object.fromEntries(category.fields.filter(field => !field.store).map(field => [field.key, saved?.[field.key] ?? field.default]))];
  })) as unknown as Rules;
}
export const rulesOf = async (societyId: string) => rulesFrom(await settingsDocument(societyId));

/** Needs a person to act at the gate, or concerns the settings themselves: never switched off. */
const always = new Set(['VISITOR_REQUESTED', 'SOCIETY_SETTINGS_CHANGED']);
const prefixes = [['VISITOR_', 'visitors'], ['MAINTENANCE_BILL', 'maintenance'], ['MAINTENANCE_PAYMENT', 'maintenance'], ['EVENT_', 'events'], ['AMENITY_', 'amenities'], ['NOTICE_', 'noticeBoard']] as const;
/** Whether the society wants its residents told about this. */
export async function notificationAllowed(societyId: string, type: string) {
  const category = prefixes.find(([prefix]) => type.startsWith(prefix))?.[1];
  if (!category || always.has(type)) return true;
  const rules = await rulesOf(societyId);
  if (!rules.notifications[category]) return false;
  if (type === 'VISITOR_CHECKED_IN' || type === 'VISITOR_CHECKED_OUT') return rules.visitors.entryExitNotifications;
  return !(type === 'EVENT_PUBLISHED' && rules.events.notify === 'CHANGES');
}
