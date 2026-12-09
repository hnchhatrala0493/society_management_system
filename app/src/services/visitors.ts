import { apiRequest } from './api';

/* Resident visitor invitations and QR gate passes (POST /visitors/invitations, POST /visitors/invitations/:id/pass). */
export type InvitationInput = {
  guestName: string; guestMobile?: string; guestCount?: number; purpose?: string;
  category: 'Guest' | 'Family' | 'Friend' | 'Maintenance' | 'Delivery' | 'Cab' | 'Domestic staff' | 'Service provider' | 'Contractor' | 'Vehicle' | 'Other';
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

/**
 * GET /visitors/invitations/:id/photo answers with the image bytes (not JSON) and needs the session, so it is loaded through
 * loadImage (services/files). Only residents of the invitation's flat get it; anyone else, or a removed or expired photo, gets 404.
 */
export const invitationPhotoPath = (invitationId: string) => '/visitors/invitations/' + encodeURIComponent(invitationId) + '/photo';
/** DELETE /visitors/invitations/:id/photo removes only the photo: the invitation, its pass and its visits stay as they are. */
export const removeInvitationPhoto = (invitationId: string) =>
  apiRequest<{ invitationId: string; hasPhoto: false }>(invitationPhotoPath(invitationId), { method: 'DELETE' });

/*
 * Visitor management (/resident/visitors/*). The server takes the society and flat from the active membership, decides the QR's
 * validity and records every entry and exit time itself.
 */
export const visitorTypeLabels = {
  GUEST: 'Guest', FAMILY: 'Family', FRIEND: 'Friend', DELIVERY: 'Delivery', CAB_DRIVER: 'Cab / Driver',
  SERVICE_PROVIDER: 'Service Provider', MAINTENANCE: 'Maintenance', OTHER: 'Other',
} as const;
export type VisitorType = keyof typeof visitorTypeLabels;
export type ResidentInvitationInput = {
  visitorName: string; mobileNumber: string; visitorType: VisitorType; purpose: string; expectedArrivalAt: string; expectedDepartureAt?: string;
  visitorCount?: number; vehicleNumber?: string; company?: string; additionalInstructions?: string;
};
export type InvitationQr = { qrData: string | null; entryCode: string | null; expiresAt: string; used: boolean };
export type ResidentInvitation = {
  id: string; status: 'APPROVED' | 'ACTIVE' | 'CHECKED_IN' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED'; visitorName: string; mobileNumber: string | null; visitorType: VisitorType;
  purpose: string | null; visitorCount: number; vehicleNumber: string | null; company: string | null; additionalInstructions: string | null; flat: string;
  expectedArrivalAt: string; expectedDepartureAt: string | null; validFrom: string; expiresAt: string; entryPolicy: 'SINGLE_ENTRY' | 'REUSABLE';
  canCancel: boolean; hasQr: boolean; photoUrl: string | null; createdAt: string;
};
export type Visit = {
  id: string; status: 'PENDING' | 'APPROVED' | 'CHECKED_IN' | 'CHECKED_OUT' | 'REJECTED' | 'CANCELLED' | 'EXPIRED'; name: string; mobileNumber: string | null; visitorType: VisitorType;
  category: string; purpose: string | null; visitorCount: number; vehicleNumber: string | null; company: string | null; entryType: 'INVITATION' | 'WALK_IN'; invitationId: string | null;
  createdAt: string; checkedInAt: string | null; checkedOutAt: string | null; checkInGate: string | null; checkOutGate: string | null; durationMinutes: number | null;
  preCheckout: { status: 'NOT_REQUESTED' | 'REQUESTED' | 'CONFIRMED_BY_GUARD' | 'CANCELLED'; expectedDepartureAt: string | null; note: string | null };
  canRequestPreCheckout: boolean; canCancelPreCheckout: boolean;
};
export type VisitorSummary = { todaysVisitors: number; expectedToday: number; inside: number; completedToday: number; upcomingInvitations: number; pendingApprovals: number;
  cancelledLast30Days: number; flat: string };
type List<T> = { items: T[]; nextCursor: string | null };
type ListQuery = { status?: string; visitorType?: string; from?: string; to?: string; cursor?: string };

const base = '/resident/visitors';
const search = (query: ListQuery) => '?' + Object.entries({ ...query, limit: '20' }).flatMap(([key, value]) => value ? [key + '=' + encodeURIComponent(value)] : []).join('&');
export const inviteVisitor = (input: ResidentInvitationInput) => post<ResidentInvitation & { qr: InvitationQr | null }>(base + '/invitations', input);
export const getVisitorSummary = (signal?: AbortSignal) => apiRequest<VisitorSummary>(base + '/summary', { signal });
export const listInvitations = (query: ListQuery, signal?: AbortSignal) => apiRequest<List<ResidentInvitation>>(base + '/invitations' + search(query), { signal });
export const getInvitation = (id: string, signal?: AbortSignal) => apiRequest<ResidentInvitation & { invitedBy: string | null; visits: Visit[] }>(base + '/invitations/' + id, { signal });
export const getInvitationQr = (id: string, signal?: AbortSignal) => apiRequest<InvitationQr>(base + '/invitations/' + id + '/qr', { signal });
export const cancelInvitation = (id: string) => post<ResidentInvitation>(base + '/invitations/' + id + '/cancel', {});
export const listVisits = (query: ListQuery, signal?: AbortSignal) => apiRequest<List<Visit>>(base + '/visits' + search(query), { signal });
export const getVisit = (id: string, signal?: AbortSignal) => apiRequest<Visit>(base + '/visits/' + id, { signal });
export const requestPreCheckout = (id: string, input: { expectedDepartureAt: string; note?: string }) => post<Visit>(base + '/visits/' + id + '/pre-checkout', input);
export const cancelPreCheckout = (id: string) => post<Visit>(base + '/visits/' + id + '/cancel-pre-checkout', {});
/** Walk-ins waiting at the gate for this flat. */
export const getPendingVisits = (signal?: AbortSignal) => listVisits({ status: 'PENDING' }, signal);
export const approveVisit = (id: string) => post<unknown>('/visitors/' + id + '/approve', {});
export const rejectVisit = (id: string, reason?: string) => post<unknown>('/visitors/' + id + '/reject', reason ? { reason } : {});
/** A gate request of any flat the resident belongs to, with what is needed to decide. */
export type VisitorRequest = Pick<Visit, 'id' | 'status' | 'name' | 'mobileNumber' | 'visitorType' | 'purpose' | 'visitorCount' | 'vehicleNumber' | 'company' | 'checkedInAt' | 'checkedOutAt'> & {
  flat: string | null; vehicleType: string | null; rejectionReason: string | null; approvalExpiresAt: string | null; society: string | null; gate: string | null; guardName: string | null;
  requestedAt: string; hasPhoto: boolean; canDecide: boolean };
export const getVisitorRequest = (id: string, signal?: AbortSignal) => apiRequest<VisitorRequest>(base + '/requests/' + id, { signal });
