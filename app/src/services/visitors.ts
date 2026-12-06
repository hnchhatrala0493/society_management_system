import { apiRequest } from './api';

/* Resident visitor invitations and QR gate passes (POST /visitors/invitations, POST /visitors/invitations/:id/pass). */
export type InvitationInput = {
  guestName: string; guestMobile?: string; guestCount?: number; purpose?: string;
  category: 'Guest' | 'Delivery' | 'Cab' | 'Domestic staff' | 'Service provider' | 'Contractor' | 'Vehicle' | 'Other';
  vehicleNumber?: string; visitorType: 'ONE_TIME' | 'FREQUENT'; validFrom: string; validUntil: string; maxUses?: number;
};
export type Invitation = { id: string; flat: string | null; guestName: string; guestMobile: string | null; category: string; visitorType: string };
export type Pass = { passId: string; token: string | null; qrData: string | null; expiresAt: string; maxUses: number; useCount: number; consumed: boolean };

const post = <T>(path: string, body: object) => apiRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const createInvitation = (input: InvitationInput) => post<Invitation>('/visitors/invitations', input);
export const issuePass = (invitationId: string) => post<Pass>('/visitors/invitations/' + invitationId + '/pass', {});

/** Shrinks a camera photo to a small JPEG (the API accepts up to 512 KB) and uploads it as the guest photo of an invitation. */
export async function uploadGuestPhoto(invitationId: string, uri: string) {
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const image = await ImageManipulator.manipulate(uri).resize({ width: 640 }).renderAsync();
  const saved = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
  const blob = await (await fetch(saved.uri)).blob();
  return apiRequest<{ invitationId: string; hasPhoto: boolean; photoUrl: string; bytes: number }>(
    '/visitors/invitations/' + invitationId + '/photo', { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
}
