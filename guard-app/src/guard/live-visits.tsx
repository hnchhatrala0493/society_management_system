import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useRealtime } from '../hooks/useRealtime';
import { apiRequest, newRequestId } from '../services/api';
import type { ApiVisitor, Category, Page } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

type Flat = { id: string; label: string; occupied?: boolean };
type Mode = 'new' | 'all' | 'history' | 'exit' | 'flats';
/** Categories the Guard API accepts for gate visitors (backend VISITOR_CATEGORIES). */
const visitorCategories = ['Guest', 'Delivery', 'Cab', 'Service Provider', 'Contractor', 'Other'] as const;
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
  if (visit.visitStatus === 'CHECKED_IN') return [{ path: 'check-out', label: 'Confirm checkout' }];
  if (visit.approvalStatus === 'PENDING') return [{ path: 'resend-approval', label: 'Resend approval request' }, { path: 'cancel-approval', label: 'Cancel request' }];
  if (visit.approvalStatus === 'EXPIRED') return [{ path: 'request-approval', label: 'Request approval again' }, { path: 'cancel', label: 'Cancel visit' }];
  return [];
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
  const [company, setCompany] = useState('');
  const [kind, setKind] = useState<VisitorCategory>(toApiCategory(category) ?? 'Guest');
  const [delivery, setDelivery] = useState<(typeof deliveryCategories)[number]>('Courier');
  const [service, setService] = useState<(typeof serviceTypes)[number]>('Technician');
  const [flat, setFlat] = useState('');
  const [search, setSearch] = useState('');
  const pending = useRef<AbortController | null>(null);
  const submission = useRef<{ id: string; payload: string } | undefined>(undefined);
  const flatMode = mode === 'new' || mode === 'flats';
  const needsMobile = kind === 'Service Provider' || kind === 'Contractor';
  const filter = toApiCategory(category);
  const valid = Boolean(flat && name.trim() && purpose.trim() && (kind !== 'Cab' || vehicle.trim()) && (!needsMobile || /^\d{10}$/.test(mobile))
    && (kind !== 'Delivery' || company.trim()) && (!mobile || /^\d{10}$/.test(mobile)));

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
    if (flatMode) {
      const query = '?page=' + page + '&limit=50' + (search.trim() ? '&search=' + encodeURIComponent(search.trim()) : '');
      const next = await apiRequest<Page<Flat>>('/guard/flats' + query, { signal });
      if (!signal?.aborted) setFlats(previous => page > 1 && previous ? { ...next, items: [...previous.items, ...next.items] } : next);
    } else {
      const query = '?page=' + page + '&limit=20' + (filter ? '&category=' + encodeURIComponent(filter) : '');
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
      ...(mobile && { mobileNumber: mobile, countryCode: '+91' }),
      ...(vehicle.trim() && { vehicleNumber: vehicle.trim().toUpperCase() }),
      ...(kind === 'Delivery' && { deliveryCategory: delivery, company: company.trim() }),
      ...(needsMobile && { serviceType: service }),
    };
    const payload = JSON.stringify(value);
    // The same key is reused when the guard retries an unchanged form, so a retry never creates a duplicate.
    if (submission.current?.payload !== payload) submission.current = { id: newRequestId(), payload };
    const record = await apiRequest<ApiVisitor>('/guard/visitors', { method: 'POST', body: JSON.stringify({ ...value, clientRequestId: submission.current.id }), signal });
    if (signal.aborted) return;
    submission.current = undefined;
    setSelected(record);
    setNotice('Approval request sent to the residents of ' + record.flat.label + '.');
  }
  const visible = (rows?.items ?? []).filter(item => !filter || item.category === filter);
  const actions = selected ? actionsFor(selected) : [];

  return <>
    {error && <GuardNotice text={error} error />}
    {notice && <GuardNotice text={notice} />}
    {busy && <GuardLoading label="Contacting gate services" />}
    {selected ? <GuardCard><GuardTitle>{selected.name}</GuardTitle>
      <View style={guardStyles.wrap}><GuardBadge label={label(selected.visitStatus)} tone={tone(selected)} />
        <GuardBadge label={'approval ' + label(selected.approvalStatus)} /></View>
      <GuardText>{selected.flat.label} · {selected.category} · {selected.purpose}</GuardText>
      {selected.vehicleNumber && <GuardText>Vehicle · {selected.vehicleNumber}</GuardText>}
      {selected.mobileNumber && <GuardText muted>Mobile · {selected.mobileNumber}</GuardText>}
      <GuardText muted>Registered {new Date(selected.createdAt).toLocaleString()}</GuardText>
      {selected.entryTime && <GuardText muted>Entered {new Date(selected.entryTime).toLocaleString()}</GuardText>}
      {selected.exitTime && <GuardText muted>Exited {new Date(selected.exitTime).toLocaleString()}</GuardText>}
      {selected.approvalStatus === 'PENDING' && <GuardNotice text="Waiting for the resident. Entry is allowed only after the resident approves." />}
      {selected.approvalStatus === 'REJECTED' && <GuardNotice text="The resident rejected this visitor. Do not allow entry." error />}
      <View style={guardStyles.wrap}>
        {actions.map(item => <GuardButton key={item.path} label={item.label} disabled={busy} secondary={item.path.startsWith('cancel')} onPress={() => setConfirm(item)} />)}
        <GuardButton label="Refresh status" secondary disabled={busy} onPress={() => void run(signal => open(selected.id, signal))} />
        <GuardButton label="Back" secondary disabled={busy} onPress={() => { setSelected(undefined); setNotice(''); if (!flatMode) void run(signal => load(signal)); }} />
      </View></GuardCard>
      : flatMode ? <GuardCard><GuardTitle>{mode === 'new' ? 'Register a visitor' : 'Flat directory'}</GuardTitle>
        {mode === 'new' && <>
          <View style={guardStyles.wrap}>{visitorCategories.map(value => <GuardButton key={value} label={value} secondary selected={kind === value} onPress={() => setKind(value)} />)}</View>
          <GuardField label="Visitor name" maxLength={80} value={name} onChangeText={setName} />
          <GuardField label="Purpose of visit" maxLength={120} value={purpose} onChangeText={setPurpose} />
          <GuardField label={needsMobile ? 'Mobile number' : 'Mobile number (optional)'} keyboardType="number-pad" maxLength={10} value={mobile}
            onChangeText={value => setMobile(value.replace(/\D/g, ''))} />
          {(kind === 'Cab' || kind === 'Guest' || kind === 'Other') && <GuardField label={kind === 'Cab' ? 'Vehicle number' : 'Vehicle number (optional)'}
            autoCapitalize="characters" maxLength={16} value={vehicle} onChangeText={setVehicle} />}
          {kind === 'Delivery' && <>
            <GuardField label="Company" maxLength={80} value={company} onChangeText={setCompany} />
            <View style={guardStyles.wrap}>{deliveryCategories.map(value => <GuardButton key={value} label={value} secondary selected={delivery === value} onPress={() => setDelivery(value)} />)}</View></>}
          {needsMobile && <View style={guardStyles.wrap}>{serviceTypes.map(value => <GuardButton key={value} label={value} secondary selected={service === value} onPress={() => setService(value)} />)}</View>}
        </>}
        <GuardField label="Search flat number" value={search} onChangeText={setSearch} onSubmitEditing={() => void run(signal => load(signal))} returnKeyType="search" />
        <GuardButton label="Search flats" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
        <View style={guardStyles.wrap}>{(flats?.items ?? []).map(item =>
          mode === 'new' ? <GuardButton key={item.id} label={item.label} selected={flat === item.id} secondary onPress={() => setFlat(item.id)} />
            : <GuardText key={item.id}>{item.label}{item.occupied === false ? ' · vacant' : ''}</GuardText>)}</View>
        {flats?.pagination.hasNextPage && <GuardButton label="Load more flats" secondary disabled={busy}
          onPress={() => void run(signal => load(signal, flats.pagination.page + 1))} />}
        {!busy && flats && !flats.items.length && <GuardText muted>No flats match this search.</GuardText>}
        {mode === 'new' && <GuardButton label="Send approval request" disabled={busy || !valid} onPress={() => void run(submit)} />}
      </GuardCard>
        : <>
          <View style={guardStyles.wrap}><GuardButton label="Refresh" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
            {mode === 'all' && <GuardButton label="New visitor" onPress={onNew} />}</View>
          {visible.map(item => <GuardCard key={item.id}><GuardTitle>{item.name}</GuardTitle>
            <View style={guardStyles.wrap}><GuardBadge label={label(item.visitStatus)} tone={tone(item)} /></View>
            <GuardText>{item.flat.label} · {item.category}</GuardText>
            <GuardText muted>{new Date(item.entryTime ?? item.createdAt).toLocaleString()}</GuardText>
            <GuardButton label={mode === 'exit' ? 'Check out' : 'View details'} secondary disabled={busy} onPress={() => void run(signal => open(item.id, signal))} /></GuardCard>)}
          {!busy && rows && !visible.length && <GuardEmpty title={mode === 'exit' ? 'No visitors inside' : mode === 'history' ? 'No completed visits' : 'No visits yet'}
            copy={mode === 'all' ? 'Visitors registered at this gate will appear here.' : 'Pull to refresh or try again later.'} />}
          {rows?.pagination.hasNextPage && <GuardButton label="Load more" secondary disabled={busy} onPress={() => void run(signal => load(signal, rows.pagination.page + 1))} />}
        </>}
    {selected && confirm && <GuardConfirm title={confirm.label} copy={selected.name + ' · ' + selected.flat.label} confirm={confirm.label}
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
