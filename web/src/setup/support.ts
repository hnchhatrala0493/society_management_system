import { queryClient } from '../api';
export const adminSocieties = '/admin/societies';
export const pathFor = (id: string) => adminSocieties + '/' + id;
export function refreshSetup() {
  return Promise.all(['setup', 'bootstrap', 'society'].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
}
