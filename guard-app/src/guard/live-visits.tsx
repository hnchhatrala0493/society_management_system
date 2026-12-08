import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useRealtime } from '../hooks/useRealtime';
import { GuestStatus } from './guest-status';
import { minutes } from './live-operations';
import { apiRequest } from '../services/api';
import type { ApiVisitor, Category, Page } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

type Flat = { id: string; label: string; occupied?: boolean; primaryResident?: string | null };
type Mode = 'all' | 'history' | 'flats';
const toApiCategory = (value: Category | 'All'): string | undefined => ({
  Guest: 'Guest', Delivery: 'Delivery', Cab: 'Cab', 'Service provider': 'Service Provider', Contractor: 'Contractor', Other: 'Other',
} as Partial<Record<Category | 'All', string>>)[value];
const endpoint: Record<Exclude<Mode, 'flats'>, string> = { all: '/guard/visitors', history: '/guard/visitors/history' };
const label = (status: string) => status.toLowerCase().replaceAll('_', ' ');
const tone = (visit: ApiVisitor) => visit.approvalStatus === 'REJECTED' || visit.approvalStatus === 'EXPIRED' ? 'error'
  : visit.visitStatus === 'READY_FOR_CHECK_IN' || visit.visitStatus === 'CHECKED_IN' ? 'success' : visit.approvalStatus === 'PENDING' ? 'warning' : 'neutral';

const leavingSoon = (visit: ApiVisitor) => visit.visitStatus === 'CHECKED_IN' && (visit.preCheckout.status === 'REQUESTED' || visit.preCheckout.status === 'CONFIRMED_BY_GUARD');
function VisitBadges({ visit }: { visit: ApiVisitor }) {
  return <><GuardBadge label={visit.entryType === 'WALK_IN' ? 'walk-in' : 'invited'} tone={visit.entryType === 'WALK_IN' ? 'warning' : 'neutral'} />
    {leavingSoon(visit) && <GuardBadge label={visit.preCheckout.status === 'REQUESTED' ? 'resident says leaving' : 'departure noted'} tone="warning" />}</>;
}

export function LiveGateVisits({ mode, category, onNew }: { mode: Mode; category: Category | 'All'; onNew: () => void }) {
  const [rows, setRows] = useState<Page<ApiVisitor>>();
  const [flats, setFlats] = useState<Page<Flat>>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<ApiVisitor>();
  const [search, setSearch] = useState('');
  const pending = useRef<AbortController | null>(null);
  const flatMode = mode === 'flats';
  const filter = toApiCategory(category);

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    try { await task(controller.signal); }
    catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not complete the request.'); }
    finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }
  const load = useCallback(async (signal?: AbortSignal, page = 1) => {
    if (flatMode) {
      const query = '?page=' + page + '&limit=50' + (search.trim() ? '&search=' + encodeURIComponent(search.trim()) : '');
      const next = await apiRequest<Page<Flat>>('/guard/flats' + query, { signal });
      if (!signal?.aborted) setFlats(previous => page > 1 && previous ? { ...next, items: [...previous.items, ...next.items] } : next);
    } else {
      const query = '?page=' + page + '&limit=20' + (filter ? '&category=' + encodeURIComponent(filter) : '')
        + (mode !== 'history' && search.trim() ? '&search=' + encodeURIComponent(search.trim()) : '');
      const next = await apiRequest<Page<ApiVisitor>>(endpoint[mode as keyof typeof endpoint] + query, { signal });
      if (!signal?.aborted) setRows(previous => page > 1 && previous ? { ...next, items: [...previous.items, ...next.items] } : next);
    }
  }, [flatMode, mode, filter, search]);
  useEffect(() => {
    const timer = setTimeout(() => void run(signal => load(signal)), 0);
    return () => { clearTimeout(timer); pending.current?.abort(); pending.current = null; };
    // The caller remounts this screen when the mode, category or assignment changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resident decisions and other gates' actions arrive in real time.
  useRealtime(['visitor:created', 'visitor:approval-updated', 'visitor:checked-in', 'visitor:checked-out', 'dashboard:updated'], () => {
    if (!pending.current && !selected && !flatMode) load().catch(() => {});
  });

  const visible = (rows?.items ?? []).filter(item => !filter || item.category === filter);
  if (selected) return <GuestStatus id={selected.id} onClose={() => { setSelected(undefined); if (!flatMode) void run(signal => load(signal)); }} />;

  return <>
    {!!error && <GuardNotice text={error} error />}
    {busy && <GuardLoading label="Contacting gate services" />}
    {flatMode ? <GuardCard><GuardTitle>Flat directory</GuardTitle>
        <GuardField label="Search flat number" value={search} onChangeText={setSearch} onSubmitEditing={() => void run(signal => load(signal))} returnKeyType="search" />
        <GuardButton label="Search" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
        <View style={guardStyles.wrap}>{(flats?.items ?? []).map(item =>
          <GuardText key={item.id}>{item.label}{item.occupied === false ? ' · vacant' : ''}</GuardText>)}</View>
        {flats?.pagination.hasNextPage && <GuardButton label="Load more flats" secondary disabled={busy}
          onPress={() => void run(signal => load(signal, flats.pagination.page + 1))} />}
        {!busy && flats && !flats.items.length && <GuardText muted>No flats match this search.</GuardText>}
      </GuardCard>
        : <>
          {mode !== 'history' && <><GuardField label="Search name, mobile or vehicle" value={search} onChangeText={setSearch} returnKeyType="search" onSubmitEditing={() => void run(signal => load(signal))} />
            <GuardButton label="Search" secondary disabled={busy} onPress={() => void run(signal => load(signal))} /></>}
          <View style={guardStyles.wrap}><GuardButton label="Refresh" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
            {mode === 'all' && <GuardButton label="New visitor" onPress={onNew} />}</View>
          {visible.map(item => <GuardCard key={item.id}><GuardTitle>{item.name}</GuardTitle>
            <View style={guardStyles.wrap}><GuardBadge label={label(item.visitStatus)} tone={tone(item)} /><VisitBadges visit={item} /></View>
            <GuardText>{item.flat.label} · {item.category}</GuardText>
            <GuardText muted>{new Date(item.entryTime ?? item.createdAt).toLocaleString()}{item.durationMinutes === null ? '' : ' · ' + (item.exitTime ? 'stayed ' : 'inside for ') + minutes(item.durationMinutes)}</GuardText>
            <GuardButton label="View details" secondary disabled={busy} onPress={() => setSelected(item)} /></GuardCard>)}
          {!busy && rows && !visible.length && <GuardEmpty title={mode === 'history' ? 'No completed visits' : 'No visits yet'}
            copy={mode === 'all' ? 'Visitors registered at this gate will appear here.' : 'Pull to refresh or try again later.'} />}
          {rows?.pagination.hasNextPage && <GuardButton label="Load more" secondary disabled={busy} onPress={() => void run(signal => load(signal, rows.pagination.page + 1))} />}
        </>}
  </>;
}
