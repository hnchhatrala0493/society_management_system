import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRealtime } from '../hooks/useRealtime';
import { apiRequest } from '../services/api';
import { Chip, Fact, GuestCard, GuestPhoto, GuestSkeleton, shadow, StatePill } from './guest-ui';
import { minutes, when } from './live-operations';
import type { OverstayVisitor, Page } from './model';
import { GuardButton, GuardEmpty, GuardField, GuardNotice, GuardText, guardStyles, useGuardPalette } from './ui';

/*
 * GET /guard/visitors/overstay. The server decides who is overstaying (its own limit, society-wide) and measures the time inside;
 * this screen only searches, filters and orders that list. Mobile numbers arrive masked from the server.
 */

const PAGE = 100, MAX_PAGES = 5;
const path = (page: number, limit = PAGE) => '/guard/visitors/overstay?limit=' + limit + '&page=' + page;
const hours = (value: number) => value % 60 === 0 ? value / 60 + ' h' : minutes(value);

/** Every page of the list (up to MAX_PAGES), with loading, error and quiet refresh on gate events. */
function useOverstay() {
  const [state, setState] = useState<{ items: OverstayVisitor[]; total: number; at: number }>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async (quiet = false) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    if (!quiet) setError('');
    try {
      const items: OverstayVisitor[] = [];
      let total = 0;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const next = await apiRequest<Page<OverstayVisitor>>(path(page), { signal: controller.signal });
        items.push(...next.items);
        total = next.pagination.total;
        if (!next.pagination.hasNextPage) break;
      }
      if (!controller.signal.aborted) { setState({ items, total, at: Date.now() }); setError(''); }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load overstaying visitors.');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }, []);
  useEffect(() => {
    const kickoff = setTimeout(() => void load(), 0);
    return () => { clearTimeout(kickoff); active.current?.abort(); };
  }, [load]);
  useRealtime(['visitor:checked-in', 'visitor:checked-out'], () => void load(true));
  return { ...state, busy, error, reload: load };
}

type Sort = 'longest' | 'recent';

export function LiveOverstay({ onOpen }: { onOpen: (id: string) => void }) {
  const c = useGuardPalette();
  const { items, total = 0, at, busy, error, reload } = useOverstay();
  const [search, setSearch] = useState('');
  const [block, setBlock] = useState<string>('All');
  const [sort, setSort] = useState<Sort>('longest');
  const threshold = items?.[0]?.overstayThresholdMinutes;
  const blocks = [...new Set((items ?? []).map(item => item.flat.blockName).filter((name): name is string => Boolean(name)))].sort();
  const wanted = search.trim().toLowerCase();
  const shown = (items ?? [])
    .filter(item => block === 'All' || item.flat.blockName === block)
    .filter(item => !wanted || [item.name, item.flat.label, item.flat.blockName, item.mobileNumber, item.vehicleNumber, item.company]
      .some(value => value?.toLowerCase().includes(wanted)))
    .sort((a, b) => sort === 'longest' ? (b.insideMinutes ?? -1) - (a.insideMinutes ?? -1)
      : new Date(b.entryTime ?? 0).getTime() - new Date(a.entryTime ?? 0).getTime());

  if (!items) return busy ? <GuestSkeleton rows={3} />
    : <><GuardNotice text={error || 'Could not load overstaying visitors.'} error /><GuardButton label="Retry" icon="refresh" onPress={() => void reload()} /></>;

  return <>
    <GuestCard accent={total ? '#B45309' : '#15803D'}>
      <View style={[guardStyles.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 30, fontWeight: '800' }}>{total}</Text>
          <GuardText muted>{total === 1 ? 'visitor is' : 'visitors are'} inside longer than allowed{threshold ? ' (' + hours(threshold) + ' limit)' : ''}</GuardText>
        </View>
        <GuardButton label={busy ? 'Refreshing…' : 'Refresh'} icon="refresh" secondary disabled={busy} onPress={() => void reload()} />
      </View>
      {at && <GuardText muted>Updated {new Date(at).toLocaleTimeString()}</GuardText>}
    </GuestCard>
    {!!error && <GuardNotice text={'Showing the last loaded list. ' + error} error />}
    {items.length < total && <GuardNotice text={'Showing the ' + items.length + ' longest stays of ' + total + '.'} />}
    {items.length > 0 && <>
      <GuardField label="Search" placeholder="Name, flat, mobile or vehicle" value={search} onChangeText={setSearch} autoCorrect={false} maxLength={60} />
      {blocks.length > 0 && <View style={{ gap: 6 }}><Text style={{ color: c.text, fontWeight: '800' }}>Wing / Block</Text>
        <View style={guardStyles.wrap}>{['All', ...blocks].map(name => <Chip key={name} label={name === 'All' ? 'All blocks' : name} selected={block === name} onPress={() => setBlock(name)} />)}</View></View>}
      <View style={guardStyles.wrap}>
        <Chip label="Longest overstay" icon="hourglass-outline" selected={sort === 'longest'} onPress={() => setSort('longest')} />
        <Chip label="Recent check-in" icon="enter-outline" selected={sort === 'recent'} onPress={() => setSort('recent')} />
      </View>
    </>}
    {!items.length ? <GuardEmpty icon="checkmark-circle-outline" title="No visitors overstaying" copy="Everyone inside is within the society's time limit." />
      : !shown.length ? <GuardEmpty icon="search-outline" title="No matches" copy="Change the search or the block filter." />
        : shown.map(item => {
          const over = item.insideMinutes !== null ? item.insideMinutes - item.overstayThresholdMinutes : null;
          return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={'Open ' + item.name + ', ' + item.flat.label} onPress={() => onOpen(item.id)}
            style={({ pressed }) => [guardStyles.card, shadow, { backgroundColor: c.surface, borderColor: c.line, borderLeftWidth: 5, borderLeftColor: '#B45309', opacity: pressed ? 0.8 : 1 }]}>
            <View style={guardStyles.row}><GuestPhoto visit={item} size={56} />
              <View style={{ flex: 1, gap: 5 }}><Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{item.name}</Text><StatePill state="CHECKED_IN" /></View>
              <Ionicons name="chevron-forward" size={22} color={c.muted} /></View>
            {over !== null && over > 0 && <View style={{ alignSelf: 'flex-start', backgroundColor: '#FFF2CD', borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5 }}>
              <Text style={{ color: '#744500', fontSize: 13, fontWeight: '800' }}>Over the limit by {minutes(over)}</Text></View>}
            <Fact icon="home-outline" label="Flat" value={[item.flat.blockName, item.flat.label].filter(Boolean).join(' · ')} />
            <Fact icon="call-outline" label="Mobile" value={item.mobileNumber} />
            <Fact icon="enter-outline" label="Checked in" value={item.entryTime && when(item.entryTime)} />
            <Fact icon="walk-outline" label="Expected departure" value={item.preCheckout.expectedDepartureAt && when(item.preCheckout.expectedDepartureAt)} />
            <Fact icon="hourglass-outline" label="Inside for" value={item.insideMinutes === null ? null : minutes(item.insideMinutes)} />
          </Pressable>;
        })}
  </>;
}

/** Dashboard tile: the overstay count from the server (total of the same list), refreshed with the dashboard. */
export function OverstayCard({ version, onOpen }: { version: unknown; onOpen: () => void }) {
  const c = useGuardPalette();
  const [count, setCount] = useState<number | null>();
  const load = useCallback((signal?: AbortSignal) => apiRequest<Page<OverstayVisitor>>(path(1, 1), { signal })
    .then(page => { if (!signal?.aborted) setCount(page.pagination.total); }, () => { if (!signal?.aborted) setCount(current => current ?? null); }), []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);
  useRealtime(['visitor:checked-in', 'visitor:checked-out'], () => void load());
  const alert = Boolean(count);
  return <Pressable accessibilityRole="button" accessibilityLabel={'Overstay visitors ' + (count ?? 'unavailable')} onPress={onOpen}
    style={({ pressed }) => [guardStyles.card, shadow, { backgroundColor: c.surface, borderColor: alert ? '#B45309' : c.line, opacity: pressed ? 0.8 : 1 }]}>
    <View style={guardStyles.row}>
      <View style={{ width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: alert ? '#FFF2CD' : '#D9F7ED' }}>
        <Ionicons name="alarm-outline" size={22} color={alert ? '#B45309' : '#007A7D'} /></View>
      <View style={{ flex: 1 }}><Text style={{ color: c.text, fontSize: 16, fontWeight: '800' }}>Overstay Visitors</Text>
        <Text style={{ color: c.muted, fontSize: 13, fontWeight: '700' }}>{count === undefined ? 'Checking…' : count === null ? 'Unavailable · tap to retry' : alert ? 'Inside longer than allowed' : 'No one over the limit'}</Text></View>
      <Text style={{ color: alert ? '#B45309' : c.text, fontSize: 28, fontWeight: '800' }}>{count ?? '–'}</Text>
      <Ionicons name="chevron-forward" size={20} color={c.muted} />
    </View>
  </Pressable>;
}
