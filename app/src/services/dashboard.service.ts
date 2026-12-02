import { apiRequest } from './api';
import type { DashboardResult } from '../types/dashboard.types';

export const getResidentDashboard = (signal: AbortSignal) => apiRequest<DashboardResult>('/dashboard/resident', { signal });
export const switchMembership = (membershipId: string) =>
  apiRequest('/auth/switch-membership', { method: 'POST', body: JSON.stringify({ membershipId }) });
export const completeProfile = (fullName: string) =>
  apiRequest('/profile', { method: 'PATCH', body: JSON.stringify({ fullName }) });
