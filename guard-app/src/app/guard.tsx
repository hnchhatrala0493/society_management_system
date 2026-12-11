import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError, apiRequest, endSession, onShiftRequired, onSocietyMaintenance, useSession } from '../services/api';
import { countdown, OffDutyDashboard, useCountdown, type DutyStatus } from '../guard/off-duty';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { closeRealtime, refreshRealtimeRooms, useRealtime } from '../hooks/useRealtime';
import type { Dashboard, Selection } from '../guard/model';
import { GuardWorkspace } from '../guard/workspace';
import { usePushNotifications } from '../push';
import { translator, useGuardPreferences } from '../guard/preferences';
import { GuardBadge, GuardButton, GuardCard, GuardEmpty, GuardHeader, GuardLoading, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle } from '../guard/ui';
import { GuardStartupLoader } from '../guard/startup-loader';

function LiveGuard() {
  const { preferences } = useGuardPreferences();
  const t = translator(preferences.language);
  const [selection, setSelection] = useState<Selection>();
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [duty, setDuty] = useState<{ status: DutyStatus; receivedAt: number }>();
  const pending = useRef<AbortController | null>(null);

  const load = useCallback(async (shiftId?: string) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = controller.signal;
    setBusy(true); setError('');
    try {
      if (shiftId) {
        await apiRequest('/guard/select-assignment', { method: 'POST', body: JSON.stringify({ shiftId }), signal });
        refreshRealtimeRooms();
      }
      // Server-authoritative duty status first: off duty shows the schedule, never the gate workspace.
      const status = await apiRequest<DutyStatus>('/guard/duty-status', { signal });
      const result = status.onDuty ? await apiRequest<Selection>('/guard/assignments', { signal }) : undefined;
      const next = result?.assignment ? await apiRequest<Dashboard>('/guard/dashboard', { signal }) : undefined;
      if (signal.aborted) return;
      setDuty({ status, receivedAt: Date.now() });
      setSelection(result);
      setDashboard(next);
      setChoosing(status.onDuty && !next);
    } catch (cause) {
      if (signal.aborted) return;
      // Without a connection the workspace stays open, so a half-filled form survives. The server still checks every action.
      if (!(cause instanceof ApiError && cause.status === 0)) {
        setDashboard(undefined);
        setSelection(undefined);
      }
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
  // Keep the dashboard current: server events trigger a quiet refresh (no spinner).
  const quiet = useRef(false);
  const refreshQuietly = useCallback(() => {
    if (quiet.current || pending.current || !dashboard) return;
    quiet.current = true;
    apiRequest<Dashboard>('/guard/dashboard').then(setDashboard).catch(() => {}).finally(() => { quiet.current = false; });
  }, [dashboard]);
  useRealtime(['dashboard:updated', 'visitor:created', 'visitor:approval-updated', 'visitor:checked-in', 'visitor:checked-out'], refreshQuietly);
  useRealtime(['shift:updated'], useCallback(() => void load(), [load]));
  // Ask the server again when it says the duty status changes (shift start or end), and when the app returns to the foreground.
  const changeIn = duty?.status.secondsUntilChange;
  useEffect(() => {
    if (changeIn === null || changeIn === undefined) return;
    const timer = setTimeout(() => void load(), Math.min(changeIn + 2, 6 * 3600) * 1000);
    return () => clearTimeout(timer);
  }, [changeIn, duty?.receivedAt, load]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => subscription.remove();
  }, [load]);
  const left = useCountdown(duty?.status.secondsUntilChange ?? null, duty?.receivedAt ?? 0);
  // A gate action refused because the shift ended: reload so the off-duty screen replaces the workspace.
  useEffect(() => onShiftRequired(() => void load()), [load]);
  // Refused because the society switched the Guard App into maintenance (or back): reload to show the current state.
  useEffect(() => onSocietyMaintenance(() => void load()), [load]);
  // While maintenance is on, ask now and then so the workspace reopens by itself when the Society Admin ends it.
  const maintenance = useMemo(() => duty?.status.maintenance?.enabled ? { ...duty.status.maintenance, checkedAt: duty.status.serverTime } : undefined, [duty]);
  useEffect(() => {
    if (!maintenance) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 60_000);
    return () => clearInterval(timer);
  }, [maintenance, load]);
  useAndroidBack(() => {
    if (!choosing || !dashboard) return false;
    setChoosing(false);
    return true;
  });
  const logout = () => { closeRealtime(); void endSession().catch(() => {}).finally(() => router.replace('/guard-login')); };

  // First dashboard load only: once anything is on screen, refreshes and gate operations keep their inline indicators.
  if (busy && !dashboard && !selection && !duty && !error) return <GuardStartupLoader />;
  if (duty && !duty.status.onDuty) return <OffDutyDashboard duty={duty.status} receivedAt={duty.receivedAt} busy={busy} error={error}
    onRefresh={() => void load()} onLogout={logout} />;
  const current = duty?.status.currentShift;
  const dutyNote = current ? `On duty · ${current.gateName} · until ${new Date(current.endsAt).toLocaleTimeString([], { timeZone: current.timezone, hour: '2-digit', minute: '2-digit' })}`
    + (left !== null ? ` (gate access ends in ${countdown(left)})` : '') : undefined;
  if (dashboard && !choosing) return <GuardWorkspace dashboard={dashboard} busy={busy} error={error} dutyNote={dutyNote} maintenance={maintenance}
    canSelect={(selection?.assignments.length ?? 0) > 1} onSelect={() => setChoosing(true)} onRefresh={() => void load()} onChanged={refreshQuietly} onLogout={logout} />;

  return <GuardTheme theme={preferences.theme}><GuardHeader title={t('Select assignment')} back={dashboard ? () => setChoosing(false) : undefined} />
    <GuardScroll>
      {busy && <GuardLoading label="Checking authorized assignments" />}
      {!!error && <><GuardNotice text={error} error /><GuardButton label={t('Retry')} onPress={() => void load()} /></>}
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
  usePushNotifications(session?.sessionId);
  if (session) return <LiveGuard key={session.sessionId} />;
  return <GuardTheme theme="system"><GuardHeader title="Guard workspace" /><GuardScroll>
    <GuardEmpty icon="shield-outline" title="Sign in to continue" copy="Use the mobile number linked to your guard assignment." />
    <GuardButton label="Sign in" onPress={() => router.replace('/guard-login')} />
  </GuardScroll></GuardTheme>;
}
