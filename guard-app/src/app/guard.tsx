import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, endSession, useSession } from '../services/api';
import type { Dashboard, Selection } from '../guard/model';
import { GuardWorkspace } from '../guard/workspace';
import { translator, useGuardPreferences } from '../guard/preferences';
import { GuardBadge, GuardButton, GuardCard, GuardEmpty, GuardHeader, GuardLoading, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle } from '../guard/ui';

function LiveGuard() {
  const { preferences } = useGuardPreferences();
  const t = translator(preferences.language);
  const [selection, setSelection] = useState<Selection>();
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);

  const load = useCallback(async (shiftId?: string) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = controller.signal;
    setBusy(true); setError('');
    try {
      if (shiftId) await apiRequest('/guard/select-assignment', { method: 'POST', body: JSON.stringify({ shiftId }), signal });
      const result = await apiRequest<Selection>('/guard/assignments', { signal });
      const next = result.assignment ? await apiRequest<Dashboard>('/guard/dashboard', { signal }) : undefined;
      if (signal.aborted) return;
      setSelection(result);
      setDashboard(next);
      setChoosing(!next);
    } catch (cause) {
      if (signal.aborted) return;
      setDashboard(undefined);
      setSelection(undefined);
      setError(cause instanceof Error ? cause.message : 'Could not load guard assignments.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!signal.aborted) setBusy(false);
      }
    }
  }, []);
  useEffect(() => {
    const kickoff = setTimeout(() => void load(), 0);
    return () => { clearTimeout(kickoff); pending.current?.abort(); pending.current = null; };
  }, [load]);
  const logout = () => { void endSession().catch(() => {}).finally(() => router.replace('/guard-login')); };

  if (dashboard && !choosing) return <GuardWorkspace dashboard={dashboard} busy={busy} error={error}
    canSelect={(selection?.assignments.length ?? 0) > 1} onSelect={() => setChoosing(true)} onRefresh={() => void load()} onLogout={logout} />;

  return <GuardTheme theme={preferences.theme}><GuardHeader title={t('Select assignment')} back={dashboard ? () => setChoosing(false) : undefined} />
    <GuardScroll>
      {busy && <GuardLoading label="Checking authorized assignments" />}
      {error && <><GuardNotice text={error} error /><GuardButton label={t('Retry')} onPress={() => void load()} /></>}
      {!busy && !error && !selection?.assignments.length && <GuardEmpty icon="shield-outline" title="No eligible assignment" copy="Ask your society office to check your guard, gate and shift assignment." />}
      {!busy && selection?.assignments.map(row => <GuardCard key={row.id}>
        <GuardBadge label={t('Assigned shift')} /><GuardTitle>{row.societyName}</GuardTitle><GuardText>{row.gateName}</GuardText>
        <GuardText muted>{new Date(row.startsAt).toLocaleString()} – {new Date(row.endsAt).toLocaleString()}</GuardText>
        <GuardButton label={t('Select assignment')} onPress={() => void load(row.id)} />
      </GuardCard>)}
      <GuardButton label={t('Log out')} onPress={logout} secondary />
    </GuardScroll>
  </GuardTheme>;
}

export default function GuardScreen() {
  const session = useSession();
  const { preview } = useLocalSearchParams<{ preview?: string }>();
  if (__DEV__ && preview === '1') return <GuardWorkspace preview onLogout={() => router.replace('/guard-login')} />;
  if (session) return <LiveGuard key={session.sessionId} />;
  return <GuardTheme theme="system"><GuardHeader title="Guard workspace" /><GuardScroll>
    <GuardEmpty icon="shield-outline" title="Sign in to continue" copy="Use the mobile number linked to your guard assignment." />
    <GuardButton label="Sign in" onPress={() => router.replace('/guard-login')} />
  </GuardScroll></GuardTheme>;
}
