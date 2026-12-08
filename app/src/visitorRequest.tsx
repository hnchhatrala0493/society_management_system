import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { PrivatePhoto } from './components/household';
import { Skeleton } from './components/community';
import { approveVisit, getVisitorRequest, rejectVisit, visitorTypeLabels, type VisitorRequest } from './services/visitors';
import { Badge, Button, Field, Frame, Header, Icon, Row, color, s } from './ui';
import { Facts, message, Notice, useLoad, visitLabels, when } from './visitorScreens';

const outcomes: Record<VisitorRequest['status'], { icon: string; tint: string; background: string; title: string; text: string }> = {
  PENDING: { icon: 'hourglass-outline', tint: '#9e5200', background: '#fff3e3', title: 'Waiting at your gate', text: 'The guard is waiting for your answer.' },
  APPROVED: { icon: 'checkmark-circle', tint: '#08723e', background: '#e7f8ef', title: 'Entry approved', text: 'The guard will confirm when the visitor enters.' },
  REJECTED: { icon: 'close-circle', tint: '#b63243', background: '#fff0f1', title: 'Entry rejected', text: 'The guard will not allow this visitor in.' },
  EXPIRED: { icon: 'time-outline', tint: '#475569', background: '#E9EDF4', title: 'Request expired', text: 'The guard can send a new request.' },
  CANCELLED: { icon: 'ban-outline', tint: '#475569', background: '#E9EDF4', title: 'Request cancelled', text: 'The visit was cancelled at the gate.' },
  CHECKED_IN: { icon: 'enter-outline', tint: '#5338E8', background: '#EEF0FF', title: 'Inside the society', text: 'The guard checked this visitor in.' },
  CHECKED_OUT: { icon: 'exit-outline', tint: '#225fc7', background: '#edf4ff', title: 'Visit completed', text: 'The visitor has left.' },
};

/** A visitor asking to enter. Only a member of the flat with the approval permission sees the answer buttons, and the server checks again. */
export function VisitorRequestScreen() {
  const { id, notice } = useLocalSearchParams<{ id: string; notice?: string }>();
  const { data: visit, error, busy: loading, reload } = useLoad(useCallback((signal: AbortSignal) => getVisitorRequest(id, signal), [id]), true);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(notice ?? '');
  async function decide(answer: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try { await answer(); setRejecting(false); } catch (cause) { setProblem(message(cause, 'Could not save your answer.')); }
    finally { await reload(true); setBusy(false); }
  }
  const look = visit && outcomes[visit.status];
  return <Frame header={<Header title="Guest Entry Request" onBack={() => router.canGoBack() ? router.back() : router.replace('/visitors')} />}
    refreshControl={<RefreshControl refreshing={loading && Boolean(visit)} onRefresh={() => void reload()} tintColor={color.primary} />}
    footer={visit?.canDecide ? rejecting ? <>
      <Field label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={200} placeholder="Not expecting anyone" />
      <View style={r.pair}><View style={s.grow}><Button label="Go back" variant="outline" disabled={busy} onPress={() => setRejecting(false)} /></View>
        <View style={s.grow}><Button label={busy ? 'Saving…' : 'Reject entry'} variant="danger" icon="close" disabled={busy} onPress={() => void decide(() => rejectVisit(id, reason.trim()))} /></View></View>
    </> : <View style={r.pair}>
      <View style={s.grow}><Button label="Reject" variant="danger" icon="close" disabled={busy} onPress={() => setRejecting(true)} /></View>
      <View style={s.grow}><Button label={busy ? 'Saving…' : 'Approve'} icon="checkmark" disabled={busy} onPress={() => void decide(() => approveVisit(id))} /></View>
    </View> : undefined}>
    {error ? <Notice icon="alert-circle-outline" title="Could not open the request" text={error} alert><Button label="Retry" icon="refresh" onPress={() => void reload()} /></Notice>
      : !visit || !look ? <Skeleton label="Loading request" /> : <>
        <View accessibilityLiveRegion="polite" style={[r.banner, { backgroundColor: look.background }]}><Icon name={look.icon} size={28} tint={look.tint} />
          <View style={s.grow}><Text style={[s.section, { color: look.tint }]}>{look.title}</Text>
            <Text style={s.body}>{visit.status === 'PENDING' && visit.approvalExpiresAt ? 'Please answer before ' + when(visit.approvalExpiresAt) + '.' : look.text}</Text></View></View>
        {problem ? <Text accessibilityRole="alert" style={s.error}>{problem}</Text> : null}
        <View style={[s.card, r.person]}>
          <PrivatePhoto path={visit.hasPhoto ? '/resident/visitors/requests/' + id + '/photo' : null} icon="person-outline" label={'Photo of ' + visit.name} name={visit.name} size={132} />
          <Text accessibilityRole="header" style={s.heading}>{visit.name}</Text>
          <Text style={s.body}>{visitorTypeLabels[visit.visitorType]}{visit.visitorCount > 1 ? ' · ' + visit.visitorCount + ' people' : ''}</Text>
          <View style={{ alignSelf: 'center' }}><Badge status={visitLabels[visit.status]} /></View>
        </View>
        <Facts rows={[['Purpose', visit.purpose], ['Mobile', visit.mobileNumber], ['Company', visit.company], ['Vehicle', [visit.vehicleType, visit.vehicleNumber].filter(Boolean).join(' · ') || null],
          ['Reason given', visit.status === 'REJECTED' ? visit.rejectionReason : null], ['Checked in', visit.checkedInAt && when(visit.checkedInAt)], ['Checked out', visit.checkedOutAt && when(visit.checkedOutAt)]]} />
        <Facts rows={[['Society', visit.society], ['Flat', visit.flat], ['Gate', visit.gate], ['Guard', visit.guardName], ['Requested', when(visit.requestedAt)]]} />
        {visit.status === 'PENDING' && !visit.canDecide && <Notice icon="lock-closed-outline" title="You cannot answer this request" text="Ask a member of your flat who may approve visitors." />}
        {visit.status !== 'PENDING' && <Row icon="people-outline" title="All visitors" onPress={() => router.push('/visitors')} />}
      </>}
  </Frame>;
}

const r = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 12 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, padding: 16 },
  person: { alignItems: 'center', paddingVertical: 24 },
});
