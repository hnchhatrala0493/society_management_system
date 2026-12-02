import { request } from '../api';
import type { Detail, Listing, Page, Summary } from '../setup/types';

export const societyPath = '/super-admin/societies';
export type SocietyFilter = { page: number; q: string; status: string; city: string; state: string; sort: string };
export type AdministratorAssignment = { _id: string; userId?: { _id: string; fullName?: string; mobileNumber: string }; societyId?: { _id: string; name: string }; status: string };
export const listSocieties = (platform: boolean, filter: SocietyFilter, signal?: AbortSignal) =>
  request<Listing>(platform ? societyPath : '/admin/society-setup', { signal, params: { ...filter, status: filter.status || undefined } });
export const societyDetails = (id: string, platform: boolean, signal?: AbortSignal) =>
  request<Detail>((platform ? societyPath : '/admin/societies') + '/' + id, { signal });
export const societyStatistics = (id: string, signal?: AbortSignal) => request<Summary>(societyPath + '/' + id + '/statistics', { signal });
export const societyAdmins = (id: string | undefined, page: number, signal?: AbortSignal) =>
  request<Page<AdministratorAssignment>>(id ? societyPath + '/' + id + '/admins' : '/super-admin/admins', { signal, params: { page } });
export const registerSociety = (data: unknown) => request<{ id: string; invitation?: string }>(societyPath, { method: 'POST', data });
