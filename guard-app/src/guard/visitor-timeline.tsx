import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { GuestCard, GuestSkeleton, guestLook, StatePill, type GuestState } from './guest-ui';
import { useResource } from './live-operations';
import type { Timeline, TimelineEvent } from './model';
import { GuardBadge, GuardButton, GuardEmpty, GuardNotice, GuardText, guardStyles, useGuardPalette, type IconName } from './ui';

/*
 * GET /guard/visitors/:id/timeline. Only what the server returns is shown: its event types, times, actors and gates, in its order
 * (oldest first). Nothing is inferred or filled in.
 */

type Tone = 'neutral' | 'success' | 'warning' | 'error';
type Look = { title: string; icon: IconName; tone: Tone; important?: boolean };
const looks: Record<string, Look> = {
  CREATED: { title: 'Visitor request created', icon: 'person-add-outline', tone: 'neutral' },
  MANUAL_ENTRY: { title: 'Walk-in registered at the gate', icon: 'create-outline', tone: 'neutral' },
  APPROVAL_REQUESTED: { title: 'Approval requested', icon: 'paper-plane-outline', tone: 'warning' },
  APPROVAL_RESENT: { title: 'Approval request sent again', icon: 'refresh-outline', tone: 'warning' },
  ESCALATED: { title: 'Approval escalated to admin', icon: 'alert-circle-outline', tone: 'warning', important: true },
  APPROVED: { title: 'Resident approved', icon: 'checkmark-circle-outline', tone: 'success', important: true },
  REJECTED: { title: 'Resident rejected', icon: 'close-circle-outline', tone: 'error', important: true },
  PASS_REDEEMED: { title: 'QR pass used at the gate', icon: 'qr-code-outline', tone: 'success' },
  CHECKED_IN: { title: 'Guest checked in', icon: 'enter-outline', tone: 'success', important: true },
  CHECKED_OUT: { title: 'Guest checked out', icon: 'exit-outline', tone: 'neutral', important: true },
  CANCELLED: { title: 'Visit cancelled', icon: 'ban-outline', tone: 'error' },
  EXPIRED: { title: 'Approval request expired', icon: 'time-outline', tone: 'neutral' },
  DETAILS_UPDATED: { title: 'Visitor details updated', icon: 'pencil-outline', tone: 'neutral' },
  PRE_CHECKOUT_REQUESTED: { title: 'Resident announced departure', icon: 'walk-outline', tone: 'neutral' },
  PRE_CHECKOUT_CANCELLED: { title: 'Departure notice withdrawn', icon: 'arrow-undo-outline', tone: 'neutral' },
  PRE_CHECKOUT_CONFIRMED: { title: 'Gate acknowledged departure', icon: 'checkmark-done-outline', tone: 'neutral' },
};
const toneColours: Record<Tone, [string, string]> = { neutral: ['#DFEEF8', '#1B4E6F'], success: ['#DDF6E7', '#15803D'], warning: ['#FFF2CD', '#B45309'], error: ['#FCE8E9', '#B91C1C'] };
const toneLabel: Record<Tone, string> = { neutral: 'Recorded', success: 'Completed', warning: 'Attention', error: 'Stopped' };
const words = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/^\w/, letter => letter.toUpperCase());
const roles: Record<string, string> = { SECURITY_GUARD: 'Guard', RESIDENT: 'Resident', STAFF: 'Society staff', SOCIETY_ADMIN: 'Society admin' };
export const lookOf = (type: string): Look => looks[type] ?? { title: words(type), icon: 'ellipse-outline', tone: 'neutral' };
const actorOf = (event: TimelineEvent) => event.actor ? [event.actor.name, roles[event.actor.role] ?? words(event.actor.role)].filter(Boolean).join(' · ') : null;
const stamp = (iso: string) => { const date = new Date(iso); return { day: date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), time: date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }; };

function Event({ event, last }: { event: TimelineEvent; last: boolean }) {
  const c = useGuardPalette();
  const look = lookOf(event.type);
  const [tint, colour] = toneColours[look.tone];
  const size = look.important ? 38 : 30;
  const at = stamp(event.at);
  const actor = actorOf(event);
  return <View style={t.row} accessible accessibilityLabel={[look.title, at.day, at.time, actor, event.gate].filter(Boolean).join(', ')}>
    <View style={t.rail}>
      <View style={[t.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint, borderColor: look.important ? colour : c.line }]}>
        <Ionicons name={look.icon} size={look.important ? 20 : 16} color={colour} /></View>
      {!last && <View style={[t.line, { backgroundColor: c.line }]} />}
    </View>
    <View style={[t.body, { paddingBottom: last ? 0 : 18 }]}>
      <View style={[guardStyles.card, { backgroundColor: c.surface, borderColor: look.important ? colour : c.line, gap: 6, padding: 13 }]}>
        <View style={[guardStyles.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
          <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '800' }}>{look.title}</Text>
          <GuardBadge label={toneLabel[look.tone]} tone={look.tone} /></View>
        <Text style={{ color: c.muted, fontSize: 13, fontWeight: '700' }}>{at.day} · {at.time}</Text>
        {actor && <View style={guardStyles.row}><Ionicons name="person-circle-outline" size={16} color={c.teal} /><Text style={{ color: c.text, fontSize: 14 }}>{actor}</Text></View>}
        {event.gate && <View style={guardStyles.row}><Ionicons name="location-outline" size={16} color={c.teal} /><Text style={{ color: c.text, fontSize: 14 }}>{event.gate}</Text></View>}
      </View>
    </View>
  </View>;
}

export function VisitorTimeline({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, busy, error, reload } = useResource<Timeline>('/guard/visitors/' + encodeURIComponent(id) + '/timeline',
    ['visitor:approval-updated', 'visitor:checked-in', 'visitor:checked-out', 'visitor:expired']);
  const state = data && (data.lifecycleStatus in guestLook ? data.lifecycleStatus as GuestState : undefined);
  return <>
    {busy && !data ? <GuestSkeleton rows={4} />
      : error && !data ? <><GuardNotice text={error} error /><GuardButton label="Retry" icon="refresh" onPress={reload} /></>
        : data && <>
          <GuestCard accent={state ? guestLook[state].colour : undefined}>
            <View style={[guardStyles.row, { justifyContent: 'space-between' }]}>
              <View style={{ flex: 1, gap: 4 }}><GuardText muted>Current status</GuardText>{state ? <StatePill state={state} /> : <GuardBadge label={words(data.lifecycleStatus)} />}</View>
              <GuardButton label={busy ? 'Refreshing…' : 'Refresh'} icon="refresh" secondary disabled={busy} onPress={reload} />
            </View>
            <GuardText muted>{data.events.length} {data.events.length === 1 ? 'event' : 'events'} · oldest first</GuardText>
          </GuestCard>
          {!!error && <GuardNotice text={'Showing the last loaded timeline. ' + error} error />}
          {data.events.length ? <View>{data.events.map((event, index) => <Event key={event.type + event.at + index} event={event} last={index === data.events.length - 1} />)}</View>
            : <GuardEmpty icon="git-commit-outline" title="No timeline events yet" copy="Events appear here as the guard and resident act on this visit." />}
        </>}
    <GuardButton label="Back to visitor" icon="chevron-back" secondary onPress={onBack} />
  </>;
}

const t = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  rail: { width: 38, alignItems: 'center' },
  dot: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  line: { width: 2, flex: 1, marginTop: 4, borderRadius: 1 },
  body: { flex: 1 },
});
