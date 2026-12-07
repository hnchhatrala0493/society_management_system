import { apiRequest } from './api';

/* Society service directory. The server picks the society and block from the resident's approved membership. */
export type ServiceCategory = { id: string; name: string; slug: string; icon: string };
export type ServiceProvider = {
  id: string; providerName: string; serviceName: string; category: ServiceCategory | null; primaryContact: string; alternateContact: string | null;
  description: string | null; availableTiming: string | null; address: string | null;
};
export type ServicePage = {
  society: { id: string; name: string }; categories: (ServiceCategory & { count: number })[]; items: ServiceProvider[];
  pagination: { page: number; limit: number; total: number; hasMore: boolean };
};

export function getSocietyServices({ page, categoryId, search }: { page: number; categoryId?: string; search?: string }, signal?: AbortSignal) {
  const query = Object.entries({ page: String(page), limit: '20', categoryId, search }).flatMap(([key, value]) => value ? [key + '=' + encodeURIComponent(value)] : []);
  return apiRequest<ServicePage>('/resident/society-services?' + query.join('&'), { signal });
}
