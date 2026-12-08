import createQrCode from 'qrcode-generator';
import { Platform } from 'react-native';
import type { HelperInput, HelperStatus, HelperType, IdentityType } from '../utils/dailyHelp';
import { apiRequest } from './api';
import { query, type Pagination } from './notices';

/* Daily help of the active flat. The server takes the society and flat from the session. */
export type Helper = { id: string; fullName: string; helperType: HelperType | null; category: string; otherWorkType: string | null; mobileNumber: string | null; maskedMobile: string | null; flat: string | null; status: HelperStatus; isActive: boolean;
  verificationStatus: string; rejectionReason: string | null; hasPhoto: boolean; editable: boolean; address: string | null; identityType: IdentityType | null; identityLast4: string | null; emergencyContact: { name: string; mobileNumber: string } | null;
  workingDays: string[]; preferredArrivalTime: string | null; preferredDepartureTime: string | null; inside: boolean; lastEntryAt: string | null; lastExitAt: string | null; suspensionRequestedAt: string | null };
export type HelperList = { items: Helper[]; summary: { total: number; approved: number; pending: number; inactive: number }; canManage: boolean };
export type HelperVisit = { id: string; inAt: string; outAt: string | null; durationMinutes: number | null; status: 'INSIDE' | 'COMPLETED'; entryGate: string | null; exitGate: string | null; entryMethod: string | null };
export type HelperAttendance = { items: HelperVisit[]; days: { date: string; visits: number; minutes: number }[]; summary: { visits: number; daysPresent: number; totalMinutes: number }; pagination: Pagination };
export type HelperQr = { token: string | null; expiresAt: string | null };

const base = '/resident/daily-help';
const send = <T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object) => apiRequest<T>(base + path, { method, ...(body && { body: JSON.stringify(body) }) });
export const listHelpers = (signal?: AbortSignal) => apiRequest<HelperList>(base, { signal });
export const getHelper = (id: string, signal?: AbortSignal) => apiRequest<Helper & { canManage: boolean }>(base + '/' + id, { signal });
export const saveHelper = (input: HelperInput, id?: string) => send<Helper>(id ? 'PATCH' : 'POST', id ? '/' + id : '', input);
export const setHelperActive = (id: string, active: boolean) => send<Helper>('PATCH', '/' + id + (active ? '/reactivate' : '/deactivate'), {});
export const requestSuspension = (id: string, reason: string) => send<Helper>('POST', '/' + id + '/suspension-request', { reason });
export const helperAttendance = (id: string, input: { from?: string; to?: string; page?: number; limit?: number }, signal?: AbortSignal) => apiRequest<HelperAttendance>(base + '/' + id + '/attendance' + query(input), { signal });
export const helperPhotoPath = (id: string) => base + '/' + id + '/photo';
export const getHelperQr = (id: string, signal?: AbortSignal) => apiRequest<HelperQr>(base + '/' + id + '/qr', { signal });
export const createHelperQr = (id: string) => send<HelperQr>('POST', '/' + id + '/qr', {});
export const revokeHelperQr = (id: string) => send<HelperQr>('DELETE', '/' + id + '/qr');

/** Sends the code to the helper as a picture: the share sheet on a phone, a download in the browser. */
export async function shareHelperQr(token: string) {
  const qr = createQrCode(0, 'M');
  qr.addData(token);
  qr.make();
  const uri = qr.createDataURL(8, 32), name = 'myegate-entry-qr.gif';
  if (Platform.OS === 'web') {
    const link = document.createElement('a');
    link.href = uri;
    link.download = name;
    link.click();
    return;
  }
  const [{ File, Paths }, Sharing] = await Promise.all([import('expo-file-system'), import('expo-sharing')]);
  if (!await Sharing.isAvailableAsync()) throw new Error('This device cannot share pictures from MyEgate.');
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), char => char.charCodeAt(0)));
  await Sharing.shareAsync(file.uri, Platform.OS === 'android' ? { mimeType: 'image/gif', dialogTitle: 'Entry QR code' } : {});
}
