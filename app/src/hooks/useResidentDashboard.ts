import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useSession } from '../services/api';
import { getResidentDashboard } from '../services/dashboard.service';
import type { DashboardResult } from '../types/dashboard.types';

type State = { sessionId: string; data?: DashboardResult; error?: string };

export function useResidentDashboard() {
  const sessionId = useSession()?.sessionId;
  const [state, setState] = useState<State>();
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!sessionId) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setState({ sessionId });
    setBusy(true);
    try {
      const data = await getResidentDashboard(request.signal);
      if (!request.signal.aborted) setState({ sessionId, data });
    } catch (error) {
      if (!request.signal.aborted) setState({ sessionId, error: error instanceof Error ? error.message : 'Dashboard unavailable.' });
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }, [sessionId]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]));

  const current = state?.sessionId === sessionId ? state : undefined;
  return { data: current?.data, error: current?.error, busy: Boolean(sessionId && (busy || !current)), refresh: load };
}
