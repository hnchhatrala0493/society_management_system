import { SocietySettings } from '../models/shared';

/** The society settings the gate follows (backend/src/society-settings/config.ts). A missing value means the default. */
type Rules = { visitors?: { walkInMobileRequired?: boolean; entryExitNotifications?: boolean }; notifications?: { push?: boolean; visitors?: boolean } };
export const societyRules = async (societyId: string) => (await SocietySettings.findOne({ societyId }).select('visitors notifications').lean<Rules>()) ?? {};

/** Somebody is waiting at the gate for an answer: always sent. */
const urgent = new Set(['VISITOR_REQUESTED', 'DELIVERY_REQUEST', 'VISITOR_APPROVAL_ESCALATED', 'SECURITY_INCIDENT', 'VEHICLE_UNAUTHORIZED']);
export async function residentDelivery(societyId: string, type: string) {
  if (urgent.has(type)) return { inbox: true, push: true };
  const { visitors, notifications } = await societyRules(societyId);
  const inbox = !type.startsWith('VISITOR_') || (notifications?.visitors !== false
    && !(visitors?.entryExitNotifications === false && ['VISITOR_CHECKED_IN', 'VISITOR_CHECKED_OUT', 'VISITOR_ARRIVED'].includes(type)));
  return { inbox, push: notifications?.push !== false };
}
