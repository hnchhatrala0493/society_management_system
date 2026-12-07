import { useEffect, useSyncExternalStore } from 'react';
import { apiRequest, ApiError } from './api';
import type { ResidentType } from '../types/dashboard.types';

/* The resident's societies and the one this session is using. The server holds the active society in the session, so
 * switching needs no new tokens, and an app restart or a token refresh keeps the choice. */
export type MySociety = {
  membershipId: string; societyId: string; societyName: string; societyLogo: string | null; city: string | null; state: string | null;
  blockName: string | null; flatNumber: string | null; residentType: ResidentType;
  membershipStatus: 'APPROVED' | 'PENDING' | 'NEEDS_INFORMATION' | 'SUSPENDED';
  isActiveSociety: boolean; isActiveMembership: boolean; canSwitch: boolean;
  unavailableReason: 'PENDING' | 'NEEDS_INFORMATION' | 'SUSPENDED' | 'SOCIETY_INACTIVE' | null;
};
export const getMySocieties = (signal?: AbortSignal) => apiRequest<{ items: MySociety[] }>('/resident/auth/my-societies', { signal });

// ---------- Society context ----------
// Resident screens are keyed by this number (see ResidentOnly): a switch remounts them, which drops everything they had
// loaded for the previous society. Account settings, device settings and saved sign-in details live elsewhere and stay.
let version = 0;
const listeners = new Set<() => void>();
export function useSocietyVersion() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => version, () => 0);
}

let switching: Promise<void> | undefined;
/** Switches society. One switch runs at a time; a second call joins the first. Rejects, changing nothing, when the server refuses. */
export function switchSociety(target: MySociety) {
  switching ??= (async () => {
    try {
      await apiRequest('/resident/auth/switch-society', { method: 'POST',
        body: JSON.stringify({ societyId: target.societyId, membershipId: target.membershipId }) });
    } catch (error) {
      // No answer is not a refusal: the server may have switched before the connection dropped, so ask it.
      const unknown = !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
      const now = unknown ? await getMySocieties().catch(() => undefined) : undefined;
      if (!now?.items.some(item => item.membershipId === target.membershipId && item.isActiveMembership)) throw error;
    }
    version++;
    listeners.forEach(fn => fn());
  })().finally(() => { switching = undefined; });
  return switching;
}

// ---------- Unsaved work ----------
const unsaved = new Set<symbol>();
export const hasUnsavedWork = () => unsaved.size > 0;
/** Marks the calling screen as holding edits that a switch would discard. */
export function useUnsavedWork(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const token = Symbol('unsaved');
    unsaved.add(token);
    return () => { unsaved.delete(token); };
  }, [dirty]);
}
