import { request } from '../api';

export const settingLabels = {
  visitorApprovalRequired: 'Require visitor approval', deliveryApprovalRequired: 'Require delivery approval',
  qrVisitorPassEnabled: 'Enable QR visitor passes', residentRegistrationEnabled: 'Enable resident registration',
  maintenanceEnabled: 'Enable maintenance', amenitiesEnabled: 'Enable amenities', billingEnabled: 'Enable billing',
  parkingEnabled: 'Enable parking', dailyHelpEnabled: 'Enable daily help', notificationsEnabled: 'Enable notifications',
} as const;
export type SocietySettings = Record<keyof typeof settingLabels, boolean> & { defaultLanguage: string; timezone: string };
type SocietySettingsResponse = SocietySettings & { lockedFeatures?: Array<keyof typeof settingLabels> };
export const getSocietySettings = (signal?: AbortSignal) => request<SocietySettingsResponse>('/admin/society/settings', { signal });
export const saveSocietySettings = (data: Partial<SocietySettings>) => request<SocietySettingsResponse>('/admin/society/settings', { method: 'PATCH', data });
