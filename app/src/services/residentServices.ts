import { apiRequest } from './api';

/* Parcels, helpdesk complaints and security contacts of the active flat (Resident API). */

const post = <T>(path: string, body: unknown) => apiRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });
const query = (values: Record<string, string | undefined>) => {
  const parts = Object.entries(values).flatMap(([key, value]) => value ? [key + '=' + encodeURIComponent(value)] : []);
  return parts.length ? '?' + parts.join('&') : '';
};

/* ---------------------------------------------------------------- deliveries */

export type DeliveryStatus = 'PENDING' | 'COLLECTED' | 'RETURNED';
export type Parcel = { id: string; status: DeliveryStatus; carrier: string | null; category: string | null; description: string | null; packageCount: number;
  trackingRef: string | null; gate: string | null; receivedAt: string; collectedAt: string | null; collectedBy: string | null };
export const deliveryStatusLabels: Record<DeliveryStatus, string> = { PENDING: 'At the gate', COLLECTED: 'Collected', RETURNED: 'Returned' };

export const listParcels = (status: DeliveryStatus | undefined, before?: string, signal?: AbortSignal) =>
  apiRequest<{ items: Parcel[]; counts: { pending: number }; nextCursor: string | null }>('/resident/deliveries' + query({ status, before }), { signal });
export const getParcel = (id: string, signal?: AbortSignal) => apiRequest<Parcel>('/resident/deliveries/' + encodeURIComponent(id), { signal });

/* ------------------------------------------------------------------ helpdesk */

export type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
export type ComplaintPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type ComplaintUpdate = { id: string; at: string; side: 'RESIDENT' | 'OFFICE'; status: ComplaintStatus | null; note: string | null; by: string };
export type Complaint = { id: string; reference: string; category: string; title: string; description: string; priority: ComplaintPriority; status: ComplaintStatus;
  flat: string | null; assignedTo: string | null; raisedByMe: boolean; createdAt: string; updatedAt: string; resolvedAt: string | null; closedAt: string | null;
  canReopen: boolean; canClose: boolean; canComment: boolean; updates?: ComplaintUpdate[] };
export type ComplaintInput = { category: string; title: string; description: string; priority: ComplaintPriority };

export const complaintStatusLabels: Record<ComplaintStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', RESOLVED: 'Resolved', CLOSED: 'Closed' };
export const complaintPriorityOptions = [['Low', 'LOW'], ['Normal', 'MEDIUM'], ['High', 'HIGH'], ['Urgent', 'URGENT']] as const;
/** The Resident API's categories (backend/src/helpdesk/core.ts); the list response repeats them. */
export const complaintCategories = ['Security', 'Cleanliness', 'Noise', 'Parking', 'Water supply', 'Electricity', 'Lift', 'Neighbour', 'Staff behaviour', 'Common area', 'Other'] as const;

const helpdesk = '/resident/complaints';
export const listComplaints = (status: ComplaintStatus | 'ACTIVE' | undefined, before?: string, signal?: AbortSignal) =>
  apiRequest<{ items: Complaint[]; nextCursor: string | null; categories: string[] }>(helpdesk + query({ status, before }), { signal });
export const getComplaint = (id: string, signal?: AbortSignal) => apiRequest<Complaint>(helpdesk + '/' + encodeURIComponent(id), { signal });
export const raiseComplaint = (input: ComplaintInput) => post<Complaint>(helpdesk, input);
export const commentOnComplaint = (id: string, note: string) => post<Complaint>(helpdesk + '/' + encodeURIComponent(id) + '/comments', { note });
export const reopenComplaint = (id: string, note: string) => post<Complaint>(helpdesk + '/' + encodeURIComponent(id) + '/reopen', { note });
export const closeComplaint = (id: string) => post<Complaint>(helpdesk + '/' + encodeURIComponent(id) + '/close', {});

/* ------------------------------------------------------------------ security */

export type AlertKind = 'EMERGENCY' | 'SUSPICIOUS' | 'ASSISTANCE' | 'NOISE';
export type SecurityContacts = { society: string | null; contacts: { key: string; label: string; phone: string }[]; officeEmail: string | null;
  officeHours: { opens: string; closes: string } | null; gates: { id: string; name: string; direction: string | null; guardsOnDuty: number }[]; guardsOnDuty: number;
  alertKinds: { code: AlertKind; label: string }[] };

export const getSecurityContacts = (signal?: AbortSignal) => apiRequest<SecurityContacts>('/resident/security-contacts', { signal });
export const alertSecurity = (kind: AlertKind, message?: string) =>
  post<{ kind: AlertKind; guardsAlerted: number; sentAt: string }>('/resident/security-alerts', { kind, ...(message && { message }) });

/* ---------------------------------------------------------- account deletion */

/** A request only: the society office processes it; nothing is deleted automatically. */
export type DeletionRequest = { id: string; status: 'PENDING' | 'CANCELLED' | 'COMPLETED' | 'REJECTED'; reason: string | null; requestedAt: string; cancelledAt: string | null; canCancel: boolean };
export const getDeletionRequest = (signal?: AbortSignal) => apiRequest<{ request: DeletionRequest | null }>('/profile/deletion-request', { signal });
export const requestDeletion = (reason?: string) => post<{ request: DeletionRequest }>('/profile/deletion-request', { confirm: 'DELETE', ...(reason && { reason }) });
export const cancelDeletion = () => post<{ request: DeletionRequest }>('/profile/deletion-request/cancel', {});
