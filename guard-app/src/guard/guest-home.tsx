import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, Text, View } from 'react-native';
import { GuestCard, guestLook, shadow, StatePill, type GuestState } from './guest-ui';
import type { Activity, ApiVisitor, Statistics } from './model';
import { GuardText, GuardTitle, guardStyles, useGuardPalette } from './ui';

type Target = 'Visitors' | 'Visitor exit' | 'History' | 'New visitor';
const cards = [
  ['Today’s Visitors', 'todaysVisitors', 'people', '#1D4ED8', '#DCEFFF', 'Visitors'], ['Currently Inside', 'visitorsInside', 'enter', '#007A7D', '#D9F7ED', 'Visitor exit'],
  ['Pending Approvals', 'pendingApprovals', 'hourglass', '#B45309', '#FFF2CD', 'Visitors'], ['Checked Out', 'completedVisits', 'exit', '#7C3AED', '#EAE5FC', 'History'],
] as const;

export function GuestSummary({ stats, onOpen }: { stats: Statistics; onOpen: (screen: Target) => void }) {
  const c = useGuardPalette();
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{cards.map(([label, key, icon, colour, tint, target]) => <Pressable key={key} accessibilityRole="button" accessibilityLabel={label + ' ' + stats[key]} onPress={() => onOpen(target)}
    style={({ pressed }) => [guardStyles.card, shadow, { flexGrow: 1, flexBasis: '45%', backgroundColor: c.surface, borderColor: c.line, opacity: pressed ? 0.8 : 1 }]}>
    <View style={[guardStyles.row, { justifyContent: 'space-between' }]}><View style={{ width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: tint }}><Ionicons name={icon} size={22} color={colour} /></View>
      <Text style={{ color: c.text, fontSize: 28, fontWeight: '800' }}>{stats[key]}</Text></View>
    <Text style={{ color: c.muted, fontSize: 13, fontWeight: '700' }}>{label}</Text></Pressable>)}</View>;
}

export function GuestButtons({ onOpen }: { onOpen: (screen: Target) => void }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{([['New Guest Entry', 'person-add', '#007A7D', 'New visitor'], ['Guest Check-out', 'exit', '#0B315E', 'Visitor exit']] as const).map(([label, icon, colour, target]) =>
    <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={() => onOpen(target)}
      style={({ pressed }) => [shadow, { flexGrow: 1, flexBasis: '45%', minHeight: 84, borderRadius: 19, padding: 14, gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colour, opacity: pressed ? 0.85 : 1 }]}>
      <Ionicons name={icon} size={26} color="#fff" /><Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }}>{label}</Text></Pressable>)}</View>;
}

/** The dashboard reports the visit status; the pill uses the approval wording. */
const stateOf = (status: string): GuestState => ({ AWAITING_APPROVAL: 'PENDING', READY_FOR_CHECK_IN: 'APPROVED', DENIED: 'REJECTED' } as Record<string, GuestState>)[status] ?? (status in guestLook ? status as GuestState : 'CANCELLED');

function Line({ name, detail, state, onPress }: { name: string; detail: string; state: GuestState; onPress: () => void }) {
  const c = useGuardPalette();
  return <Pressable accessibilityRole="button" accessibilityLabel={name + ', ' + guestLook[state].badge} onPress={onPress}><GuestCard accent={guestLook[state].colour}>
    <View style={guardStyles.row}><View style={{ flex: 1, gap: 2 }}><Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>{name}</Text><GuardText muted>{detail}</GuardText></View><StatePill state={state} /></View></GuestCard></Pressable>;
}

export function GuestActivity({ pending, activity, format, onVisit }: { pending: ApiVisitor[]; activity: Activity[]; format: (date: string) => string; onVisit: (id: string) => void }) {
  const visits = activity.filter(item => item.type === 'VISITOR').slice(0, 6);
  return <>
    <GuardTitle>Pending Approvals</GuardTitle>
    {pending.length ? pending.map(item => <Line key={item.id} name={item.name} detail={item.flat.label + ' · ' + item.category + ' · ' + format(item.createdAt)} state="PENDING" onPress={() => onVisit(item.id)} />) : <GuardText muted>No pending approvals.</GuardText>}
    <GuardTitle>Recent Visitor Activity</GuardTitle>
    {visits.length ? visits.map(item => <Line key={item.id} name={item.title} detail={item.subtitle + ' · ' + format(item.at)} state={stateOf(item.status)} onPress={() => onVisit(item.id)} />) : <GuardText muted>No visitors yet.</GuardText>}
  </>;
}
