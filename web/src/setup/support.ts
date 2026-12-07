import { errorCode, errorMessage, queryClient } from '../api';
export const adminSocieties = '/admin/societies';
export const pathFor = (id: string) => adminSocieties + '/' + id;
/** Saves, and asks before saving a society that looks like one already registered. */
export async function confirmingDuplicate<T>(canConfirm: boolean, save: (allowDuplicate?: true) => Promise<T>) {
  try { return await save(); }
  catch (error) {
    if (!canConfirm || errorCode(error) !== 'DUPLICATE_SOCIETY' || !window.confirm(errorMessage(error) + '\n\nSave it anyway as a different society?')) throw error;
    return save(true);
  }
}
export function refreshSetup() {
  return Promise.all(['setup', 'bootstrap', 'society'].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
}
