import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { router } from 'expo-router';
import { apiRequest, endSession, useSession } from '../services/api';
import { Button, Frame, Header, Row, s } from '../ui';
import { getTimeBasedGreeting } from '../utils/getTimeBasedGreeting';

type Assignment = {
  id: string; societyName: string; timezone: string | null; gateName: string; startsAt: string; endsAt: string;
};
type Selection = { assignment: Assignment | null; assignments: Assignment[] };
type Dashboard = { profile: { fullName: string | null }; assignment: Assignment };

export default function GuardScreen() {
  const session = useSession();
  const [selection, setSelection] = useState<Selection>();
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async (shiftId?: string) => {
    setBusy(true);
    setError('');
    setDashboard(undefined);
    setSelection(undefined);
    try {
      if (shiftId) await apiRequest('/guard/select-assignment', { method: 'POST', body: JSON.stringify({ shiftId }) });
      const result = await apiRequest<Selection>('/guard/assignments');
      if (result.assignment) setDashboard(await apiRequest<Dashboard>('/guard/dashboard'));
      setSelection(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load guard assignments.'); }
    finally { setBusy(false); }
  }, []);
  const sessionId = session?.sessionId;
  useEffect(() => {
    if (!sessionId) return;
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [sessionId, load]);
  const assignment = dashboard?.assignment;
  return <Frame header={<Header title="Guard Dashboard" />}>
    {!session ? <Button label="Sign in" onPress={() => router.replace('/login')} /> : <>
      {busy && <ActivityIndicator accessibilityLabel="Loading guard assignments" />}
      {error && <><Text accessibilityRole="alert" style={s.error}>{error}</Text><Button label="Retry" onPress={() => void load()} /></>}
      {dashboard && assignment && <>
        <Text style={s.heading}>{getTimeBasedGreeting(assignment.timezone).text}{dashboard.profile.fullName ? ', ' + dashboard.profile.fullName : ''}</Text>
        <Text style={s.body}>{assignment.societyName}</Text>
        <Text style={s.body}>{assignment.gateName}</Text>
        <Text style={s.body}>Shift {new Date(assignment.startsAt).toLocaleString()} to {new Date(assignment.endsAt).toLocaleString()}</Text>
      </>}
      {selection && selection.assignments.length > 1 && <>
        <Text style={s.heading}>Select assignment</Text>
        {selection.assignments.map(row => <Row key={row.id} title={row.societyName} subtitle={row.gateName}
          selected={row.id === assignment?.id} onPress={() => { if (!busy) void load(row.id); }} />)}
      </>}
      <Button label="Log out" variant="outline" onPress={() => { void endSession().finally(() => router.replace('/login')); }} />
    </>}
  </Frame>;
}
