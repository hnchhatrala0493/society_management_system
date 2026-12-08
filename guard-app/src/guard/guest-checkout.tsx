import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useRealtime } from '../hooks/useRealtime';
import { apiRequest } from '../services/api';
import { Chip, GuestCard, GuestPhoto, GuestSkeleton, SelectSheet, useBlocks, useFlats, type BlockOption, type Option } from './guest-ui';
import { minutes, post, useAction, when } from './live-operations';
import type { ApiVisitor, Page } from './model';
import { GuardBadge, GuardButton, GuardConfirm, GuardEmpty, GuardField, GuardNotice, GuardText, guardStyles, useGuardPalette } from './ui';

const types = ['Guest', 'Delivery', 'Cab', 'Service Provider', 'Other', 'Family', 'Friend', 'Maintenance', 'Contractor'] as const;
const at = (visit: ApiVisitor) => visit.flat.blockName ? visit.flat.blockName + ' · ' + visit.flat.label : visit.flat.label;

/** Everyone inside the society now, and their check-out. */
export function GuestCheckout({ onChanged }: { onChanged?: () => void }) {
  const c = useGuardPalette();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(false);
  const [type, setType] = useState('');
  const [block, setBlock] = useState<BlockOption>();
  const [flat, setFlat] = useState<Option>();
  const [list, setList] = useState<{ query: string; page: Page<ApiVisitor> }>();
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState<ApiVisitor>();
  const action = useAction();
  const blocks = useBlocks(false);
  const flats = useFlats(block);
  useEffect(() => { const timer = setTimeout(() => setSearch(typed.trim()), 350); return () => clearTimeout(timer); }, [typed]);
  const query = (search ? '&search=' + encodeURIComponent(search) : '') + (type ? '&category=' + encodeURIComponent(type) : '') + (flat ? '&flatId=' + flat.id : block ? '&blockId=' + block.blockId : '');
  const request = useRef(0);
  const load = useCallback(async (page = 1) => {
    const mine = ++request.current;
    try {
      const next = await apiRequest<Page<ApiVisitor>>('/guard/visitors/inside?limit=20&page=' + page + query);
      if (mine !== request.current) return;
      setError('');
      setList(previous => ({ query, page: page > 1 && previous?.query === query ? { ...next, items: [...previous.page.items, ...next.items.filter(item => !previous.page.items.some(row => row.id === item.id))] } : next }));
    } catch (cause) {
      if (mine === request.current) setError(cause instanceof Error ? cause.message : 'Could not load the visitors.');
    }
  }, [query]);
  useEffect(() => {
    const latest = request;
    const kickoff = setTimeout(() => void load(), 0);
    return () => { clearTimeout(kickoff); latest.current++; };
  }, [load]);
  useRealtime(['visitor:checked-in', 'visitor:checked-out', 'dashboard:updated'], () => void load());
  const shown = list?.query === query ? list.page : undefined;
  const filtered = Boolean(search || type || block);

  const checkOut = (visit: ApiVisitor) => action.run(async () => {
    try { await post('/guard/visitors/' + encodeURIComponent(visit.id) + '/check-out'); }
    catch (cause) { void load(); throw cause; }
    setList(previous => previous && { ...previous, page: { ...previous.page, items: previous.page.items.filter(item => item.id !== visit.id), pagination: { ...previous.page.pagination, total: Math.max(0, previous.page.pagination.total - 1) } } });
    void load();
    onChanged?.();
    return visit.name + ' checked out at ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.';
  });

  return <>
    <GuestCard>
      <GuardField label="Search visitor" placeholder="Name, mobile number or vehicle" autoCorrect={false} maxLength={60} value={typed} onChangeText={setTyped} returnKeyType="search" />
      <View style={guardStyles.wrap}><Chip label={filters ? 'Hide filters' : 'Filters' + (type || block ? ' on' : '')} icon="options-outline" selected={filters || Boolean(type || block)} onPress={() => setFilters(!filters)} />
        {filtered && <Chip label="Clear all" icon="close" selected={false} onPress={() => { setTyped(''); setSearch(''); setType(''); setBlock(undefined); setFlat(undefined); }} />}</View>
      {filters && <>
        <SelectSheet label="Wing / Block" placeholder="All blocks" icon="business-outline" options={blocks.items} error={blocks.error} onRetry={blocks.retry} empty="No blocks yet." value={block}
          onChange={option => { if (option.id !== block?.id) setFlat(undefined); setBlock(option as BlockOption); }} onClear={() => { setBlock(undefined); setFlat(undefined); }} />
        <SelectSheet label="Flat" placeholder={block ? 'All flats' : 'Choose a block first'} icon="home-outline" options={flats.items?.map(option => ({ ...option, disabled: false }))} error={flats.error} onRetry={flats.retry} empty="No flats yet." disabled={!block} value={flat} onChange={setFlat} onClear={() => setFlat(undefined)} />
        <GuardText muted>Visitor type</GuardText>
        <View style={guardStyles.wrap}>{types.map(value => <Chip key={value} label={value} selected={type === value} onPress={() => setType(type === value ? '' : value)} />)}</View>
      </>}
    </GuestCard>
    {action.message !== '' && <GuardNotice text={'✓ ' + action.message} />}
    {action.error !== '' && <GuardNotice text={action.error} error />}
    {error !== '' && <><GuardNotice text={error} error /><GuardButton label="Retry" secondary onPress={() => void load()} /></>}
    {!shown && !error && <GuestSkeleton />}
    {shown && <GuardText muted>{shown.pagination.total} {shown.pagination.total === 1 ? 'visitor' : 'visitors'} inside{filtered ? ' for this search' : ''}</GuardText>}
    {shown?.items.map(visit => <GuestCard key={visit.id} accent="#007A7D">
      <View style={guardStyles.row}><GuestPhoto visit={visit} /><View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{visit.name}</Text><Text style={{ color: c.teal, fontSize: 15, fontWeight: '800' }}>{at(visit)}</Text>
        {visit.mobileNumber && <GuardText muted>{visit.mobileNumber}</GuardText>}</View></View>
      <View style={guardStyles.wrap}><GuardBadge label={visit.category} />{visit.durationMinutes !== null && <GuardBadge label={'Inside ' + minutes(visit.durationMinutes)} tone="success" />}{visit.vehicleNumber && <GuardBadge label={visit.vehicleNumber} />}
        {visit.preCheckout.status === 'REQUESTED' && <GuardBadge label="Resident says leaving" tone="warning" />}{visit.preCheckout.status === 'CONFIRMED_BY_GUARD' && <GuardBadge label="Departure noted" tone="warning" />}</View>
      <GuardText muted>Checked in {when(visit.entryTime)}</GuardText>
      <GuardButton label="Check out" icon="exit-outline" disabled={action.busy} onPress={() => setLeaving(visit)} />
      {visit.preCheckout.status === 'REQUESTED' && <GuardButton label="Acknowledge departure" secondary disabled={action.busy} onPress={() => void action.run(async () => { await post('/guard/visitors/' + visit.id + '/pre-checkout/confirm'); await load(); return 'Departure noted.'; })} />}
    </GuestCard>)}
    {shown && !shown.items.length && <GuardEmpty icon={filtered ? 'search-outline' : 'checkmark-done-outline'} title={filtered ? 'No matching visitor' : 'Nobody inside'} copy={filtered ? 'Try another name, number or filter.' : 'Visitors who check in appear here until they leave.'} />}
    {shown?.pagination.hasNextPage && <GuardButton label="Load more" secondary onPress={() => void load(shown.pagination.page + 1)} />}
    {leaving && <GuardConfirm title="Check out this visitor?" confirm="Check out" onCancel={() => setLeaving(undefined)} onConfirm={() => { const visit = leaving; setLeaving(undefined); void checkOut(visit); }}
      copy={[leaving.name + ' · ' + leaving.category, 'Flat ' + at(leaving), 'Checked in ' + when(leaving.entryTime), leaving.durationMinutes === null ? '' : 'Inside for ' + minutes(leaving.durationMinutes)].filter(Boolean).join('\n')} />}
  </>;
}
