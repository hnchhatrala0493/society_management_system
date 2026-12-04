/** Lead pipeline shared with the API (web/backend/src/demo-requests.ts). */
export const leadStatuses = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'TRIAL_STARTED', 'CONVERTED', 'NOT_INTERESTED', 'CLOSED'] as const;
export type LeadStatus = typeof leadStatuses[number];

const labels: Record<LeadStatus, string> = {
  NEW: 'New', CONTACTED: 'Contacted', DEMO_SCHEDULED: 'Demo Scheduled', DEMO_COMPLETED: 'Demo Completed',
  TRIAL_STARTED: 'Trial', CONVERTED: 'Converted', NOT_INTERESTED: 'Not Interested', CLOSED: 'Closed',
};
export const statusLabel = (status: string) => labels[status as LeadStatus] ?? status;
export const statusTone = (status: string) => status === 'CONVERTED' ? 'success' : status === 'DEMO_SCHEDULED' || status === 'TRIAL_STARTED' ? 'info'
  : status === 'NEW' ? 'warning' : status === 'CLOSED' || status === 'NOT_INTERESTED' ? 'muted' : 'neutral';

export type LeadFilters = { q: string; status: string; from: string; to: string; assigned: '' | 'me' | 'unassigned'; city: string };
export const emptyFilters: LeadFilters = { q: '', status: '', from: '', to: '', assigned: '', city: '' };

/** Query parameters for the list and export endpoints; empty values are omitted. */
export function filterParams(filters: LeadFilters) {
  return Object.fromEntries(Object.entries(filters).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)) as Partial<LeadFilters>;
}
export const filtersValid = (filters: LeadFilters) => !filters.from || !filters.to || filters.from <= filters.to;

const deliveryLabels: Record<string, string> = { SENT: 'Sent', FAILED: 'Failed', SKIPPED: 'Not sent', PENDING: 'Sending' };
export const deliveryLabel = (value?: { status?: string } | null) => value?.status ? deliveryLabels[value.status] ?? value.status : '—';

/** Reads the API's JSON error message from a failed blob (file download) response. */
export async function blobErrorMessage(data: unknown) {
  if (typeof Blob === 'undefined' || !(data instanceof Blob)) return undefined;
  try {
    const parsed = JSON.parse(await data.text()) as { message?: unknown };
    return typeof parsed.message === 'string' ? parsed.message : undefined;
  } catch { return undefined; }
}
