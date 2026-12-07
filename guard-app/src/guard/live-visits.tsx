import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useRealtime } from '../hooks/useRealtime';
import { minutes } from './live-operations';
import { apiRequest, newRequestId } from '../services/api';
import type { ApiVisitor, Category, Page } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

type Flat = { id: string; label: string; occupied?: boolean; primaryResident?: string | null };
type Match = { flatId: string; label: string; occupied: boolean; residents: { displayName: string }[] };
type ManualEntry = { visitor: ApiVisitor; approvalRequired: boolean; checkedIn: boolean };
type Mode = 'new' | 'all' | 'history' | 'exit' | 'flats';
/** Categories the Guard API accepts for gate visitors (backend VISITOR_CATEGORIES). */
const visitorCategories = ['Guest', 'Family', 'Friend', 'Delivery', 'Cab', 'Service Provider', 'Maintenance', 'Contractor', 'Other'] as const;
type VisitorCategory = (typeof visitorCategories)[number];
const deliveryCategories = ['Food', 'Grocery', 'Courier', 'E-commerce', 'Other'] as const;
const serviceTypes = ['Electrician', 'Plumber', 'Technician', 'Carpenter', 'Maintenance Contractor', 'Other'] as const;
const toApiCategory = (value: Category | 'All'): VisitorCategory | undefined => ({
  Guest: 'Guest', Delivery: 'Delivery', Cab: 'Cab', 'Service provider': 'Service Provider', Contractor: 'Contractor', Other: 'Other',
} as Partial<Record<Category | 'All', VisitorCategory>>)[value];
const endpoint: Record<Exclude<Mode, 'new' | 'flats'>, string> = { all: '/guard/visitors', history: '/guard/visitors/history', exit: '/guard/visitors/inside' };
const label = (status: string) => status.toLowerCase().replaceAll('_', ' ');
const tone = (visit: ApiVisitor) => visit.approvalStatus === 'REJECTED' || visit.approvalStatus === 'EXPIRED' ? 'error'
  : visit.visitStatus === 'READY_FOR_CHECK_IN' || visit.visitStatus === 'CHECKED_IN' ? 'success' : visit.approvalStatus === 'PENDING' ? 'warning' : 'neutral';

/** The actions the server allows for a visitor in its current state. The server re-checks every one. */
function actionsFor(visit: ApiVisitor): { path: string; label: string }[] {
  if (visit.visitStatus === 'READY_FOR_CHECK_IN') return [{ path: 'check-in', label: 'Confirm check-in' }, { path: 'cancel', label: 'Cancel visit' }];
  if (visit.visitStatus === 'CHECKED_IN') return [{ path: 'check-out', label: 'Confirm checkout' },
    ...(visit.preCheckout.status === 'REQUESTED' ? [{ path: 'pre-checkout/confirm', label: 'Acknowledge departure' }] : [])];
  if (visit.approvalStatus === 'PENDING') return [{ path: 'resend-approval', label: 'Resend approval request' }, { path: 'cancel-approval', label: 'Cancel request' }];
  if (visit.approvalStatus === 'EXPIRED') return [{ path: 'request-approval', label: 'Request approval again' }, { path: 'cancel', label: 'Cancel visit' }];
  return [];
}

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
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<ApiVisitor>();
  const [confirm, setConfirm] = useState<{ path: string; label: string }>();
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [mobile, setMobile] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [count, setCount] = useState('1');
  const [company, setCompany] = useState('');
  const [kind, setKind] = useState<VisitorCategory>(toApiCategory(category) ?? 'Guest');
  const [delivery, setDelivery] = useState<(typeof deliveryCategories)[number]>('Courier');
  const [service, setService] = useState<(typeof serviceTypes)[number]>('Technician');
  const [flat, setFlat] = useState('');
  const [search, setSearch] = useState('');
  const pending = useRef<AbortController | null>(null);
  const submission = useRef<{ id: string; payload: string } | undefined>(undefined);
  const flatMode = mode === 'new' || mode === 'flats';
  const needsService = kind === 'Service Provider' || kind === 'Contractor';
  const filter = toApiCategory(category);
  const valid = Boolean(flat && name.trim() && purpose.trim() && (kind !== 'Cab' || vehicle.trim()) && /^[6-9]\d{9}$/.test(mobile)
    && (kind !== 'Delivery' || company.trim()) && Number(count) >= 1 && Number(count) <= 50);

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError(''); setNotice('');
    try { await task(controller.signal); }
    catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not complete the request.'); }
    finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }
  const load = useCallback(async (signal?: AbortSignal, page = 1) => {
    if (mode === 'new' && search.trim()) {
      // Finds flats by number or by the resident's name.
      const found = await apiRequest<{ items: Match[] }>('/guard/residents/search?limit=50&q=' + encodeURIComponent(search.trim()), { signal });
      if (!signal?.aborted) setFlats({ items: found.items.map(item => ({ id: item.flatId, label: item.label, occupied: item.occupied,
        primaryResident: item.residents.map(resident => resident.displayName).join(', ') || null })),
        pagination: { page: 1, limit: 50, total: found.items.length, totalPages: 1, hasNextPage: false } });
    } else if (flatMode) {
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
  const selectedId = selected?.id;
  useRealtime(['visitor:created', 'visitor:approval-updated', 'visitor:checked-in', 'visitor:checked-out', 'dashboard:updated'], (_event, payload) => {
    if (pending.current) return;
    const changed = (payload as { visitor?: ApiVisitor } | null)?.visitor;
    if (selectedId) {
      if (changed?.id === selectedId) setSelected(changed);
      else if (!changed) apiRequest<ApiVisitor>('/guard/visitors/' + encodeURIComponent(selectedId)).then(setSelected).catch(() => {});
    } else if (!flatMode) {
      load().catch(() => {});
    }
  });

  async function open(id: string, signal: AbortSignal) {
    const record = await apiRequest<ApiVisitor>('/guard/visitors/' + encodeURIComponent(id), { signal });
    if (!signal.aborted) setSelected(record);
  }
  async function submit(signal: AbortSignal) {
    const value = {
      flatId: flat, name: name.trim(), purpose: purpose.trim(), category: kind,
      mobileNumber: mobile, countryCode: '+91', visitorCount: Number(count),
      ...(vehicle.trim() && { vehicleNumber: vehicle.trim().toUpperCase() }),
      ...(company.trim() && { company: company.trim() }), ...(kind === 'Delivery' && { deliveryCategory: delivery }),
      ...(needsService && { serviceType: service }),
    };
    const payload = JSON.stringify(value);
    // The same key is reused when the guard retries an unchanged form, so a retry never creates a duplicate.
    if (submission.current?.payload !== payload) submission.current = { id: newRequestId(), payload };
    const { visitor, checkedIn } = await apiRequest<ManualEntry>('/guard/visitors/manual-check-in', { method: 'POST', body: JSON.stringify({ ...value, clientRequestId: submission.current.id }), signal });
    if (signal.aborted) return;
    submission.current = undefined;
    setSelected(visitor);
    setNotice(checkedIn ? visitor.name + ' is checked in.' : 'Approval request sent to the residents of ' + visitor.flat.label + '.');
  }
  const visible = (rows?.items ?? []).filter(item => !filter || item.category === filter);
  const actions = selected ? actionsFor(selected) : [];

  return <>
    {error && <GuardNotice text={error} error />}
    {notice && <GuardNotice text={notice} />}
    {busy && <GuardLoading label="Contacting gate services" />}
    {selected ? <GuardCard><GuardTitle>{selected.name}</GuardTitle>
      <View style={guardStyles.wrap}><GuardBadge label={label(selected.visitStatus)} tone={tone(selected)} />
        <GuardBadge label={'approval ' + label(selected.approvalStatus)} /><VisitBadges visit={selected} /></View>
      <GuardText>{selected.flat.label} · {selected.category} · {selected.purpose}</GuardText>
      {selected.visitorCount > 1 && <GuardText>{selected.visitorCount} visitors</GuardText>}
      {selected.company && <GuardText>Company · {selected.company}</GuardText>}
      {selected.vehicleNumber && <GuardText>Vehicle · {selected.vehicleNumber}</GuardText>}
      {selected.mobileNumber && <GuardText muted>Mobile · {selected.mobileNumber}</GuardText>}
      <GuardText muted>Registered {new Date(selected.createdAt).toLocaleString()}</GuardText>
      {selected.entryTime && <GuardText muted>Entered {new Date(selected.entryTime).toLocaleString()}</GuardText>}
      {selected.exitTime && <GuardText muted>Exited {new Date(selected.exitTime).toLocaleString()}</GuardText>}
      {selected.durationMinutes !== null && <GuardText muted>{selected.exitTime ? 'Stayed ' : 'Inside for '}{minutes(selected.durationMinutes)}</GuardText>}
      {leavingSoon(selected) && <GuardNotice text={'The resident said this visitor is leaving' + (selected.preCheckout.expectedDepartureAt ? ' around ' + new Date(selected.preCheckout.expectedDepartureAt).toLocaleTimeString() : '') + (selected.preCheckout.note ? ' · ' + selected.preCheckout.note : '') + '.'} />}
      {selected.approvalStatus === 'PENDING' && <GuardNotice text="Waiting for the resident. Entry is allowed only after the resident approves." />}
      {selected.approvalStatus === 'REJECTED' && <GuardNotice text="The resident rejected this visitor. Do not allow entry." error />}
      <View style={guardStyles.wrap}>
        {actions.map(item => <GuardButton key={item.path} label={item.label} disabled={busy} secondary={item.path.startsWith('cancel')} onPress={() => setConfirm(item)} />)}
        <GuardButton label="Refresh status" secondary disabled={busy} onPress={() => void run(signal => open(selected.id, signal))} />
        <GuardButton label="Back" secondary disabled={busy} onPress={() => { setSelected(undefined); setNotice(''); if (!flatMode) void run(signal => load(signal)); }} />
      </View></GuardCard>
      : flatMode ? <GuardCard><GuardTitle>{mode === 'new' ? 'Manual visitor entry' : 'Flat directory'}</GuardTitle>
        {mode === 'new' && <>
          <View style={guardStyles.wrap}>{visitorCategories.map(value => <GuardButton key={value} label={value} secondary selected={kind === value} onPress={() => setKind(value)} />)}</View>
          <GuardField label="Visitor name" maxLength={80} value={name} onChangeText={setName} />
          <GuardField label="Purpose of visit" maxLength={120} value={purpose} onChangeText={setPurpose} />
          <GuardField label="Mobile number" keyboardType="number-pad" maxLength={10} value={mobile}
            onChangeText={value => setMobile(value.replace(/\D/g, ''))} />
          <GuardField label="Number of visitors" keyboardType="number-pad" maxLength={2} value={count} onChangeText={value => setCount(value.replace(/\D/g, ''))} />
          <GuardField label={kind === 'Cab' ? 'Vehicle number' : 'Vehicle number (optional)'}
            autoCapitalize="characters" maxLength={16} value={vehicle} onChangeText={setVehicle} />
          {(kind === 'Delivery' || kind === 'Cab' || kind === 'Maintenance' || needsService) && <GuardField label={kind === 'Delivery' ? 'Company' : 'Company (optional)'} maxLength={80} value={company} onChangeText={setCompany} />}
          {kind === 'Delivery' && <>
            <View style={guardStyles.wrap}>{deliveryCategories.map(value => <GuardButton key={value} label={value} secondary selected={delivery === value} onPress={() => setDelivery(value)} />)}</View></>}
          {needsService && <View style={guardStyles.wrap}>{serviceTypes.map(value => <GuardButton key={value} label={value} secondary selected={service === value} onPress={() => setService(value)} />)}</View>}
        </>}
        <GuardField label={mode === 'new' ? 'Search resident or flat' : 'Search flat number'} value={search} onChangeText={setSearch} onSubmitEditing={() => void run(signal => load(signal))} returnKeyType="search" />
        <GuardButton label="Search" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
        <View style={guardStyles.wrap}>{(flats?.items ?? []).map(item =>
          mode === 'new' ? <GuardButton key={item.id} label={item.label + (item.primaryResident ? ' · ' + item.primaryResident : '')} disabled={item.occupied === false} selected={flat === item.id} secondary onPress={() => setFlat(item.id)} />
            : <GuardText key={item.id}>{item.label}{item.occupied === false ? ' · vacant' : ''}</GuardText>)}</View>
        {flats?.pagination.hasNextPage && <GuardButton label="Load more flats" secondary disabled={busy}
          onPress={() => void run(signal => load(signal, flats.pagination.page + 1))} />}
        {!busy && flats && !flats.items.length && <GuardText muted>No flats match this search.</GuardText>}
        {mode === 'new' && <GuardButton label="Register visitor" disabled={busy || !valid} onPress={() => void run(submit)} />}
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
            <GuardButton label={mode === 'exit' ? 'Check out' : 'View details'} secondary disabled={busy} onPress={() => void run(signal => open(item.id, signal))} /></GuardCard>)}
          {!busy && rows && !visible.length && <GuardEmpty title={mode === 'exit' ? 'No visitors inside' : mode === 'history' ? 'No completed visits' : 'No visits yet'}
            copy={mode === 'all' ? 'Visitors registered at this gate will appear here.' : 'Pull to refresh or try again later.'} />}
          {rows?.pagination.hasNextPage && <GuardButton label="Load more" secondary disabled={busy} onPress={() => void run(signal => load(signal, rows.pagination.page + 1))} />}
        </>}
    {selected && confirm && <GuardConfirm title={confirm.label} copy={selected.name + ' · ' + selected.flat.label + (confirm.path === 'check-out' && selected.durationMinutes !== null ? ' · inside for ' + minutes(selected.durationMinutes) : '')} confirm={confirm.label}
      onCancel={() => setConfirm(undefined)} onConfirm={() => {
        const action = confirm;
        setConfirm(undefined);
        void run(async signal => {
          const body = action.path.startsWith('cancel') ? JSON.stringify({}) : undefined;
          const record = await apiRequest<ApiVisitor>('/guard/visitors/' + encodeURIComponent(selected.id) + '/' + action.path, { method: 'POST', body, signal });
          if (!signal.aborted) setSelected(record);
        });
      }} />}
  </>;
}
