import { useSyncExternalStore } from 'react';
import { ApiError, apiRequest } from './api';

/** GET /app/maintenance: the Resident App maintenance mode of the active society, as its Society Admin set it. */
export type MaintenanceStatus = {
  societyId: string | null; societyName: string | null; enabled: boolean; title: string | null; message: string | null;
  expectedEndAt: string | null; contact: { phone: string | null; email: string | null } | null; checkedAt: string;
};
/**
 * The last answer is kept until a newer one arrives. A failed check never turns maintenance on or off: being offline is
 * shown as a connection problem, not as maintenance.
 */
type State = { status: MaintenanceStatus | null; checking: boolean; error: string | null };
let state: State = { status: null, checking: false, error: null };
const listeners = new Set<() => void>();
const publish = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach(fn => fn()); };

export function useMaintenance() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => state);
}

let running: Promise<void> | undefined;
let generation = 0;
/** Asks the server again. One check runs at a time; a call during a check waits for it. */
export function checkMaintenance() {
  running ??= (async () => {
    const mine = generation;
    publish({ checking: true });
    try {
      const status = await apiRequest<MaintenanceStatus>('/app/maintenance');
      if (mine === generation) publish({ status, error: null });
    } catch (error) {
      // Signed out: forget everything. Anything else keeps the last known status.
      if (mine === generation) publish(error instanceof ApiError && error.status === 401 ? { status: null, error: null }
        : { error: error instanceof Error ? error.message : 'Could not check the society status.' });
    } finally {
      if (mine === generation) publish({ checking: false });
      running = undefined;
    }
  })();
  return running;
}

/** After sign-out or a change of account: nothing from the previous session may show. */
export function resetMaintenance() {
  generation++;
  running = undefined;
  publish({ status: null, checking: false, error: null });
}
