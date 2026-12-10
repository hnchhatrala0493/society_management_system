import { apiRequest } from './api';

/** Repair requests of the active flat (/resident/maintenance-requests). The society office progresses them in the Admin Portal. */
export type RepairRequest = { id: string; title: string; category: string | null; priority: string | null; description: string | null; status: string; raisedByMe: boolean;
  createdAt: string; updatedAt: string };
export type RepairInput = { title: string; category: string; priority: 'LOW' | 'MEDIUM' | 'URGENT'; description?: string };

/** The Admin Portal's categories, each with its icon. */
export const repairCategories = [['Plumbing', 'water-outline'], ['Electrical', 'flash-outline'], ['Lift', 'swap-vertical-outline'], ['Cleaning', 'sparkles-outline'],
  ['Carpentry', 'hammer-outline'], ['Security', 'shield-outline'], ['Common area', 'business-outline'], ['Other', 'ellipsis-horizontal-outline']] as const;
export const repairPriorities = [['Low', 'LOW'], ['Normal', 'MEDIUM'], ['Urgent', 'URGENT']] as const;
export const repairStatusLabels: Record<string, string> = { OPEN: 'Open', ASSIGNED: 'Assigned', IN_PROGRESS: 'In progress', REOPENED: 'Reopened', RESOLVED: 'Resolved',
  CLOSED: 'Closed', CANCELLED: 'Cancelled' };

const base = '/resident/maintenance-requests';
export const listRepairs = (signal?: AbortSignal) => apiRequest<{ items: RepairRequest[] }>(base, { signal });
export const raiseRepair = (input: RepairInput) => apiRequest<RepairRequest>(base, { method: 'POST', body: JSON.stringify(input) });
