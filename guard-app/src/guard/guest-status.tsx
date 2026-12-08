import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { useRealtime } from '../hooks/useRealtime';
import { apiRequest } from '../services/api';
import { Fact, GuestCard, GuestPhoto, GuestSkeleton, guestLook, guestState, Pulse, StatePill, type GuestState } from './guest-ui';
import { Feedback, minutes, post, useAction, when } from './live-operations';
import type { ApiVisitor } from './model';
import { GuardButton, GuardConfirm, GuardNotice, guardStyles, useGuardPalette } from './ui';

type Step = { path: string; label: string; primary?: boolean; copy: string };
/** What the guard may do now. The server checks every action again: entry is never possible before the approval. */
const steps: Record<GuestState, Step[]> = {
  PENDING: [{ path: 'resend-approval', label: 'Remind the resident', copy: 'Send the approval request again.' }, { path: 'cancel-approval', label: 'Cancel request', copy: 'Withdraw the approval request.' }],
  APPROVED: [{ path: 'check-in', label: 'Confirm Guest Check-in', primary: true, copy: 'Record that the visitor enters now.' }, { path: 'cancel', label: 'Cancel visit', copy: 'The visitor will not enter.' }],
  EXPIRED: [{ path: 'request-approval', label: 'Send a new request', primary: true, copy: 'Ask the resident again.' }, { path: 'cancel', label: 'Cancel visit', copy: 'The visitor will not enter.' }],
  CHECKED_IN: [{ path: 'check-out', label: 'Check out', primary: true, copy: 'Record that the visitor leaves now.' }],
  REJECTED: [], CANCELLED: [], CHECKED_OUT: [],
};
const done: Record<string, string> = { 'check-in': 'Guest checked in.', 'check-out': 'Guest checked out.', 'resend-approval': 'Request sent again.', 'request-approval': 'New request sent.', cancel: 'Visit cancelled.', 'cancel-approval': 'Request cancelled.', 'pre-checkout/confirm': 'Departure noted.' };

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** One visit: its approval status, kept current, and the next step. */
export function GuestStatus({ id, initial, onClose, onNew, onChanged }: { id: string; initial?: ApiVisitor; onClose: () => void; onNew?: () => void; onChanged?: () => void }) {
  const c = useGuardPalette();
  const [visit, setVisit] = useState(initial);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Step>();
  const action = useAction();
  const request = useRef(0);
  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const next = await apiRequest<ApiVisitor>('/guard/visitors/' + encodeURIComponent(id));
      if (mine === request.current) { setVisit(next); setError(''); }
    } catch (cause) {
      if (mine === request.current) setError(cause instanceof Error ? cause.message : 'Could not load the status.');
    }
  }, [id]);
  useEffect(() => {
    const latest = request;
    const kickoff = setTimeout(() => void load(), 0);
    return () => { clearTimeout(kickoff); latest.current++; };
  }, [load]);
  // The resident's answer arrives by socket; the timer covers a lost connection and hosting without sockets.
  useRealtime(['visitor:approval-updated', 'visitor:expired', 'visitor:checked-in', 'visitor:checked-out', 'dashboard:updated'], () => void load(), 5000);
  const state = visit && guestState(visit), waiting = state === 'PENDING';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [waiting, load]);
  const now = useNow(waiting);
  const left = visit?.approvalExpiresAt ? Math.max(0, Math.floor((new Date(visit.approvalExpiresAt).getTime() - now) / 1000)) : 0;
  const ended = waiting && left === 0;
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => void load(), 1000);
    return () => clearTimeout(timer);
  }, [ended, load]);
  useAndroidBack(() => { if (!action.busy) onClose(); return true; });

  if (!visit || !state) return <>{error ? <><GuardNotice text={error} error /><GuardButton label="Retry" onPress={() => void load()} /></> : <GuestSkeleton rows={2} />}
    <GuardButton label="Back" secondary onPress={onClose} /></>;
  const look = guestLook[state];
  const icon = <View style={{ width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', backgroundColor: look.tint }}><Ionicons name={look.icon} size={44} color={look.colour} /></View>;
  const departing = state === 'CHECKED_IN' && visit.preCheckout.status === 'REQUESTED';
  const list: Step[] = [...steps[state], ...(departing ? [{ path: 'pre-checkout/confirm', label: 'Acknowledge departure', copy: 'Tell the resident the gate knows.' }] : [])];
  return <>
    <GuestCard accent={look.colour}>
      <View accessibilityLiveRegion="polite" style={{ alignItems: 'center', gap: 10, paddingVertical: 8 }}>
        {waiting ? <Pulse>{icon}</Pulse> : icon}
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 21, fontWeight: '800', textAlign: 'center' }}>{look.title}</Text>
        <Text style={{ color: c.muted, fontSize: 15, textAlign: 'center' }}>{look.copy}</Text>
        {waiting && <Text style={{ color: look.colour, fontSize: 15, fontWeight: '800' }}>{left ? 'Expires in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : 'Checking…'}</Text>}
      </View>
      {state === 'REJECTED' && <GuardNotice error text={visit.rejectionReason ? 'Reason: ' + visit.rejectionReason : 'The resident gave no reason.'} />}
      {state === 'CANCELLED' && visit.cancelReason && <GuardNotice text={visit.cancelReason} />}
      {departing && <GuardNotice text={'The resident said this visitor is leaving' + (visit.preCheckout.expectedDepartureAt ? ' around ' + new Date(visit.preCheckout.expectedDepartureAt).toLocaleTimeString() : '') + (visit.preCheckout.note ? ' · ' + visit.preCheckout.note : '') + '.'} />}
    </GuestCard>
    {!!error && <GuardNotice text={'Showing the last known status. ' + error} error />}
    <Feedback action={action} />
    {list.map(step => <GuardButton key={step.path} label={step.label} secondary={!step.primary} disabled={action.busy} icon={step.path === 'check-in' ? 'enter-outline' : step.path === 'check-out' ? 'exit-outline' : undefined} onPress={() => setConfirm(step)} />)}
    <GuestCard>
      <View style={guardStyles.row}><GuestPhoto visit={visit} size={72} /><View style={{ flex: 1, gap: 6 }}>
        <Text style={{ color: c.text, fontSize: 19, fontWeight: '800' }}>{visit.name}</Text><StatePill state={state} /></View></View>
      <Fact icon="home-outline" label="Flat" value={[visit.flat.blockName, visit.flat.label].filter(Boolean).join(' · ')} />
      <Fact icon="person-outline" label="Resident" value={visit.residentName} />
      <Fact icon="call-outline" label="Visitor's mobile" value={visit.mobileNumber} />
      <Fact icon="pricetag-outline" label="Visitor type" value={visit.category + (visit.visitorCount > 1 ? ' · ' + visit.visitorCount + ' people' : '') + (visit.company ? ' · ' + visit.company : '')} />
      <Fact icon="chatbubble-ellipses-outline" label="Purpose" value={visit.purpose} />
      <Fact icon="car-outline" label="Vehicle" value={[visit.vehicleType, visit.vehicleNumber].filter(Boolean).join(' · ')} />
      <Fact icon="time-outline" label={visit.entryType === 'INVITATION' ? 'Invited entry' : 'Requested'} value={when(visit.approvalRequestedAt ?? visit.createdAt)} />
      <Fact icon="checkmark-done-outline" label="Answered" value={visit.entryType === 'WALK_IN' && visit.decidedAt ? when(visit.decidedAt) : null} />
      <Fact icon="enter-outline" label="Checked in" value={visit.entryTime && when(visit.entryTime)} />
      <Fact icon="exit-outline" label="Checked out" value={visit.exitTime && when(visit.exitTime)} />
      <Fact icon="hourglass-outline" label={visit.exitTime ? 'Stayed' : 'Inside for'} value={visit.durationMinutes === null ? null : minutes(visit.durationMinutes)} />
    </GuestCard>
    {onNew && <GuardButton label="New Guest Entry" icon="person-add-outline" secondary={state !== 'REJECTED'} onPress={onNew} />}
    <GuardButton label="Back" secondary disabled={action.busy} onPress={onClose} />
    {confirm && <GuardConfirm title={confirm.label} copy={visit.name + ' · ' + visit.flat.label + '\n' + confirm.copy} confirm={confirm.label} cancel="Go back" onCancel={() => setConfirm(undefined)} onConfirm={() => {
      const step = confirm;
      setConfirm(undefined);
      void action.run(async () => {
        try {
          const next = await post<ApiVisitor>('/guard/visitors/' + encodeURIComponent(visit.id) + '/' + step.path);
          request.current++;
          setVisit(previous => ({ ...next, residentName: previous?.residentName }));
          setError('');
        } catch (cause) { void load(); throw cause; }
        onChanged?.();
        return done[step.path];
      });
    }} />}
  </>;
}
