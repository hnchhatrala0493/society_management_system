import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiRequest } from '../services/api';
import type { ApiVisitor } from './model';
import { GuardField, GuardText, GuardTitle, guardStyles, useGuardPalette, type IconName } from './ui';

/* Building blocks shared by guest entry, approval status and check-out. */

export const shadow = { shadowColor: '#0B315E', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 } as const;

export function GuestCard({ children, accent }: { children: ReactNode; accent?: string }) {
  const c = useGuardPalette();
  return <View style={[guardStyles.card, shadow, { backgroundColor: c.surface, borderColor: c.line }, accent ? { borderLeftWidth: 5, borderLeftColor: accent } : null]}>{children}</View>;
}

/* Status: colour, icon and words, always from the server's status. */
export type GuestState = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'CHECKED_IN' | 'CHECKED_OUT';
export function guestState(visit: Pick<ApiVisitor, 'approvalStatus' | 'visitStatus'>): GuestState {
  if (visit.visitStatus === 'CHECKED_IN' || visit.visitStatus === 'CHECKED_OUT') return visit.visitStatus;
  return visit.approvalStatus as GuestState;
}
export const guestLook: Record<GuestState, { title: string; copy: string; badge: string; icon: IconName; colour: string; tint: string }> = {
  PENDING: { title: 'Waiting for Flat Owner Approval', copy: 'Keep the visitor at the gate until the resident answers.', badge: 'Pending', icon: 'hourglass-outline', colour: '#B45309', tint: '#FFF2CD' },
  APPROVED: { title: 'Entry approved', copy: 'The resident approved this visit. Confirm the check-in when the visitor enters.', badge: 'Approved', icon: 'checkmark-circle', colour: '#15803D', tint: '#DDF6E7' },
  REJECTED: { title: 'Entry rejected', copy: 'Do not allow entry.', badge: 'Rejected', icon: 'close-circle', colour: '#B91C1C', tint: '#FCE8E9' },
  EXPIRED: { title: 'Request expired', copy: 'The time to answer or enter has passed. Send a new request to ask again.', badge: 'Expired', icon: 'time-outline', colour: '#475569', tint: '#E8EDF3' },
  CANCELLED: { title: 'Request cancelled', copy: 'This visit was cancelled at the gate.', badge: 'Cancelled', icon: 'ban-outline', colour: '#475569', tint: '#E8EDF3' },
  CHECKED_IN: { title: 'Inside the society', copy: 'Record the check-out when the visitor leaves.', badge: 'Inside', icon: 'enter-outline', colour: '#007A7D', tint: '#D9F7ED' },
  CHECKED_OUT: { title: 'Visit completed', copy: 'The visitor has left.', badge: 'Checked out', icon: 'exit-outline', colour: '#1B4E6F', tint: '#DFEEF8' },
};
export function StatePill({ state }: { state: GuestState }) {
  const look = guestLook[state];
  return <View style={[g.pill, { backgroundColor: look.tint }]}><Ionicons name={look.icon} size={14} color={look.colour} /><Text style={{ color: look.colour, fontSize: 12, fontWeight: '800' }}>{look.badge}</Text></View>;
}

const colours = ['#1D4ED8', '#7C3AED', '#0F766E', '#B45309', '#BE185D', '#4338CA', '#15803D', '#B91C1C'];
const colourOf = (name: string) => colours[[...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % colours.length]!;
const initialsOf = (name: string) => { const words = name.trim().split(/\s+/); return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words.at(-1)![0] : '')).toUpperCase(); };

/** The photo taken at the gate; the initials while it loads or when there is none. */
export function GuestPhoto({ visit, size = 52 }: { visit: Pick<ApiVisitor, 'id' | 'name' | 'hasPhoto'>; size?: number }) {
  const [photo, setPhoto] = useState<{ id: string; uri: string }>();
  const { id, hasPhoto } = visit;
  useEffect(() => {
    if (!hasPhoto) return;
    const controller = new AbortController();
    apiRequest<{ photo: string }>('/guard/visitors/' + id + '/photo', { signal: controller.signal }).then(found => { if (!controller.signal.aborted) setPhoto({ id, uri: found.photo }); }, () => {});
    return () => controller.abort();
  }, [id, hasPhoto]);
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (photo?.id === id) return <Image source={{ uri: photo.uri }} style={round} accessibilityLabel={'Photo of ' + visit.name} />;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[round, g.centre, { backgroundColor: colourOf(visit.name) }]}>
    <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.38 }}>{initialsOf(visit.name)}</Text></View>;
}

/** A softly pulsing view: the waiting indicator and the loading placeholders. */
export function Pulse({ children }: { children: ReactNode }) {
  const [value] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const native = Platform.OS !== 'web';
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(value, { toValue: 0.45, duration: 800, useNativeDriver: native }), Animated.timing(value, { toValue: 1, duration: 800, useNativeDriver: native }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [value]);
  return <Animated.View style={{ opacity: value }}>{children}</Animated.View>;
}
export function GuestSkeleton({ rows = 3 }: { rows?: number }) {
  const c = useGuardPalette();
  return <View accessibilityLabel="Loading" accessibilityRole="progressbar" style={{ gap: 12 }}>{Array.from({ length: rows }, (_, index) => <Pulse key={index}><GuestCard>
    <View style={guardStyles.row}><View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.line }} />
      <View style={{ flex: 1, gap: 8 }}><View style={[g.bar, { width: '62%', backgroundColor: c.line }]} /><View style={[g.bar, { width: '40%', backgroundColor: c.line }]} /></View></View>
  </GuestCard></Pulse>)}</View>;
}

export function Fact({ icon, label, value }: { icon: IconName; label: string; value?: string | number | null }) {
  const c = useGuardPalette();
  if (value === undefined || value === null || value === '') return null;
  return <View style={[guardStyles.row, { alignItems: 'flex-start' }]}>
    <View style={[g.factIcon, g.centre, { backgroundColor: c.tint }]}><Ionicons name={icon} size={17} color={c.teal} /></View>
    <View style={{ flex: 1 }}><Text style={{ color: c.muted, fontSize: 12, fontWeight: '700' }}>{label}</Text><Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{value}</Text></View>
  </View>;
}

export function Steps({ labels, current }: { labels: readonly string[]; current: number }) {
  const c = useGuardPalette();
  return <View accessibilityLabel={'Step ' + (current + 1) + ' of ' + labels.length + ': ' + labels[current]} style={{ flexDirection: 'row', gap: 8 }}>{labels.map((label, index) => <View key={label} style={{ flex: 1, gap: 6 }}>
    <View style={{ height: 6, borderRadius: 3, backgroundColor: index <= current ? c.teal : c.line }} />
    <Text numberOfLines={1} style={{ color: index === current ? c.teal : c.muted, fontSize: 12, fontWeight: '800' }}>{index + 1}. {label}</Text>
  </View>)}</View>;
}

export function Chip({ label, icon, selected, onPress }: { label: string; icon?: IconName; selected: boolean; onPress: () => void }) {
  const c = useGuardPalette();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress}
    style={[g.chip, { backgroundColor: selected ? '#0B315E' : c.surface, borderColor: selected ? '#0B315E' : c.line }]}>
    {icon && <Ionicons name={icon} size={18} color={selected ? '#B1F8EF' : c.teal} />}<Text style={{ color: selected ? '#fff' : c.text, fontWeight: '700', fontSize: 14 }}>{label}</Text></Pressable>;
}

export type Option = { id: string; label: string; detail?: string; disabled?: boolean };

/** A dropdown that opens a searchable bottom sheet. `options` is undefined while they load. */
export function SelectSheet({ label, placeholder, icon, options, value, error, empty, disabled = false, onRetry, onChange, onClear }: {
  label: string; placeholder: string; icon: IconName; options?: Option[]; value?: Option; error?: string; empty: string; disabled?: boolean;
  onRetry?: () => void; onChange: (option: Option) => void; onClear?: () => void;
}) {
  const c = useGuardPalette();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const close = () => { setOpen(false); setSearch(''); };
  const wanted = search.trim().toLowerCase();
  const shown = (options ?? []).filter(option => !wanted || (option.label + ' ' + (option.detail ?? '')).toLowerCase().includes(wanted));
  const text = value?.label ?? placeholder;
  return <View style={{ gap: 6 }}>
    <Text style={{ color: c.text, fontWeight: '800' }}>{label}</Text>
    <View style={guardStyles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={label + ': ' + text} accessibilityState={{ disabled, expanded: open }} disabled={disabled} onPress={() => setOpen(true)}
        style={[g.select, { backgroundColor: c.surface, borderColor: value ? c.teal : c.line, opacity: disabled ? 0.55 : 1 }]}>
        <Ionicons name={icon} size={20} color={c.teal} /><Text numberOfLines={1} style={{ flex: 1, fontSize: 16, color: value ? c.text : c.muted, fontWeight: value ? '700' : '400' }}>{text}</Text>
        <Ionicons name="chevron-down" size={18} color={c.muted} /></Pressable>
      {value && onClear && <Pressable accessibilityRole="button" accessibilityLabel={'Clear ' + label} hitSlop={8} onPress={onClear}><Ionicons name="close-circle" size={24} color={c.muted} /></Pressable>}
    </View>
    <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={g.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close the list" onPress={close} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={[g.sheet, { backgroundColor: c.canvas, paddingBottom: Math.max(insets.bottom, 14) }]}>
          <View style={[g.handle, { backgroundColor: c.line }]} />
          <View style={[guardStyles.row, { justifyContent: 'space-between' }]}><GuardTitle>{label}</GuardTitle>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={close}><Ionicons name="close" size={26} color={c.text} /></Pressable></View>
          <GuardField label="Search" value={search} onChangeText={setSearch} autoCorrect={false} maxLength={40} />
          {error ? <View style={{ gap: 8 }}><GuardText>{error}</GuardText>{onRetry && <Chip label="Try again" icon="refresh" selected onPress={onRetry} />}</View>
            : !options ? <GuestSkeleton rows={4} />
              : <FlatList data={shown} keyExtractor={option => option.id} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 9, paddingBottom: 10 }}
                ListEmptyComponent={<GuardText muted>{options.length ? 'Nothing matches your search.' : empty}</GuardText>}
                renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={item.label + (item.detail ? ', ' + item.detail : '')} accessibilityState={{ selected: item.id === value?.id, disabled: item.disabled }} disabled={item.disabled}
                  onPress={() => { onChange(item); close(); }} style={[g.option, { backgroundColor: c.surface, borderColor: item.id === value?.id ? c.teal : c.line, opacity: item.disabled ? 0.5 : 1 }]}>
                  <View style={{ flex: 1 }}><Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>{item.label}</Text>{item.detail ? <Text style={{ color: c.muted, fontSize: 13 }}>{item.detail}</Text> : null}</View>
                  {item.id === value?.id && <Ionicons name="checkmark-circle" size={22} color={c.teal} />}</Pressable>} />}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </View>;
}

/* Society master data for the dropdowns. */
type Buildings = { buildings: { id: string; name: string; code: string; wings: { id: string; name: string; code: string }[] }[] };
type FlatRow = { id: string; label: string; floorNumber: number; occupied: boolean; primaryResident: string | null };
export type BlockOption = Option & { blockId: string; wingId?: string };

function useList<T>(key: string | null, load: (signal: AbortSignal) => Promise<T[]>) {
  const [state, setState] = useState<{ key: string; attempt: number; items?: T[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  useEffect(() => { loader.current = load; });
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    loader.current(controller.signal).then(items => { if (!controller.signal.aborted) setState({ key, attempt, items }); },
      cause => { if (!controller.signal.aborted) setState({ key, attempt, error: cause instanceof Error ? cause.message : 'Could not load the list.' }); });
    return () => controller.abort();
  }, [key, attempt]);
  const current = state?.key === key && state.attempt === attempt ? state : undefined;
  return { items: current?.items, error: current?.error, retry: () => setAttempt(value => value + 1) };
}

/** Blocks, and the wings inside a block that has them. */
export const useBlocks = (wings = true) => useList<BlockOption>('blocks', async signal => {
  const { buildings } = await apiRequest<Buildings>('/guard/wings', { signal });
  return buildings.flatMap(block => [{ id: block.id, blockId: block.id, label: block.name, detail: 'Block ' + block.code + (wings && block.wings.length ? ' · all wings' : '') },
    ...(wings ? block.wings.map(wing => ({ id: wing.id, blockId: block.id, wingId: wing.id, label: block.name + ' · ' + wing.name, detail: 'Wing ' + wing.code })) : [])]);
});
/** Every flat of the block or wing; a flat nobody lives in cannot be chosen for a visit. */
export const useFlats = (block?: BlockOption) => useList<Option>(block?.id ?? null, async signal => {
  const flats: FlatRow[] = [];
  for (let page = 1, more = true; more; page++) {
    const next = await apiRequest<{ items: FlatRow[]; pagination: { hasNextPage: boolean } }>('/guard/flats?limit=100&page=' + page + '&blockId=' + block!.blockId + (block!.wingId ? '&wingId=' + block!.wingId : ''), { signal });
    flats.push(...next.items);
    more = next.pagination.hasNextPage;
  }
  return flats.map(flat => ({ id: flat.id, label: flat.label, detail: 'Floor ' + flat.floorNumber + ' · ' + (flat.primaryResident ?? 'No registered resident'), disabled: !flat.occupied }));
});

const g = StyleSheet.create({
  centre: { alignItems: 'center', justifyContent: 'center' },
  pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5 },
  bar: { height: 12, borderRadius: 6 },
  factIcon: { width: 36, height: 36, borderRadius: 11 },
  chip: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderRadius: 14, paddingHorizontal: 13 },
  select: { flex: 1, minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 13, paddingHorizontal: 13 },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#071A36B0' },
  sheet: { width: '100%', maxWidth: 720, height: '80%', alignSelf: 'center', borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 18, paddingTop: 10, gap: 13 },
  handle: { width: 44, height: 5, borderRadius: 3, alignSelf: 'center' },
  option: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 13 },
});
