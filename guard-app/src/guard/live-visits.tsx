import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { apiRequest } from '../services/api';
import { categories, type Category } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

type Visit = { id: string; flatId: string; name: string; purpose: string; category: Category; status: string; createdAt: string };
type Flat = { id: string; label: string };
type Page<T> = { items: T[]; nextCursor: string | null };
const empty = <T,>(): Page<T> => ({ items: [], nextCursor: null });
const actions = {
  PENDING: ['cancel', 'Cancel request'],
  APPROVED: ['check-in', 'Confirm check-in'],
  CHECKED_IN: ['check-out', 'Confirm checkout'],
} as const;
const query = (before?: string | null) => before ? '?before=' + encodeURIComponent(before) : '';
const label = (status: string) => status.toLowerCase().replaceAll('_', ' ');

export function LiveGateVisits({ mode, category, onNew }: { mode: 'new' | 'all' | 'history' | 'exit' | 'flats'; category: Category | 'All'; onNew: () => void }) {
  const [rows, setRows] = useState(empty<Visit>);
  const [flats, setFlats] = useState(empty<Flat>);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Visit>();
  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [kind, setKind] = useState<Category>(category === 'All' ? 'Guest' : category);
  const [flat, setFlat] = useState('');
  const [search, setSearch] = useState('');
  const pending = useRef<AbortController | null>(null);
  const submission = useRef<{ id: string; payload: string } | undefined>(undefined);
  const flatMode = mode === 'new' || mode === 'flats';
  const needsVehicle = kind === 'Cab' || kind === 'Vehicle';
  const action = selected && actions[selected.status as keyof typeof actions];

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    try { await task(controller.signal); }
    catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not complete the request.'); }
    finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  async function load(signal: AbortSignal, before?: string | null) {
    if (flatMode) {
      const page = await apiRequest<Page<Flat>>('/guard/flats' + query(before), { signal });
      if (!signal.aborted) setFlats(previous => ({ ...page, items: before ? [...previous.items, ...page.items] : page.items }));
    } else {
      const page = await apiRequest<Page<Visit>>('/guard/visitors' + query(before), { signal });
      if (!signal.aborted) setRows(previous => ({ ...page, items: before ? [...previous.items, ...page.items] : page.items }));
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => void run(signal => load(signal)), 0);
    return () => { clearTimeout(timer); pending.current?.abort(); pending.current = null; };
    // The caller remounts this screen when the mode, category or assignment changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function open(id: string, signal: AbortSignal) {
    const record = await apiRequest<Visit>('/guard/visitors/' + encodeURIComponent(id), { signal });
    if (!signal.aborted) setSelected(record);
  }
  async function submit(signal: AbortSignal) {
    const value = { flatId: flat, name: name.trim(), purpose: purpose.trim(), category: kind,
      ...(needsVehicle && { vehicleNumber: vehicle.trim() }) };
    const payload = JSON.stringify(value);
    if (submission.current?.payload !== payload) submission.current = { id: randomUUID(), payload };
    const record = await apiRequest<Visit>('/guard/visitors', {
      method: 'POST', body: JSON.stringify({ ...value, submissionId: submission.current.id }), signal,
    });
    if (!signal.aborted) setSelected(record);
  }
  return <>
    {error && <GuardNotice text={error} error />}
    {busy && <GuardLoading label="Contacting gate services" />}
    {selected ? <GuardCard><GuardTitle>{selected.name}</GuardTitle>
      <GuardBadge label={label(selected.status)} /><GuardText>{selected.category} · {selected.purpose}</GuardText>
      <GuardText muted>{new Date(selected.createdAt).toLocaleString()}</GuardText>
      <View style={guardStyles.wrap}>
        <GuardButton label="Refresh status" secondary disabled={busy} onPress={() => void run(signal => open(selected.id, signal))} />
        <GuardButton label="Back" secondary disabled={busy} onPress={() => { setSelected(undefined); if (!flatMode) void run(signal => load(signal)); }} />
        {action && <GuardButton label={action[1]} disabled={busy} onPress={() => setConfirm(true)} />}
      </View></GuardCard>
      : flatMode ? <GuardCard><GuardTitle>{mode === 'new' ? 'Register a visitor' : 'Authorized flats'}</GuardTitle>
        {mode === 'new' && <>
          <GuardField label="Visitor name" maxLength={80} value={name} onChangeText={setName} />
          <GuardField label="Purpose of visit" maxLength={120} value={purpose} onChangeText={setPurpose} />
          <View style={guardStyles.wrap}>{categories.map(value => <GuardButton key={value} label={value} secondary selected={kind === value} onPress={() => setKind(value)} />)}</View>
          {needsVehicle && <GuardField label="Vehicle number" maxLength={16} value={vehicle} onChangeText={setVehicle} />}
        </>}
        <GuardField label="Find a flat on this page" value={search} onChangeText={setSearch} />
        <View style={guardStyles.wrap}>{flats.items.filter(item => item.label.toLowerCase().includes(search.trim().toLowerCase())).map(item =>
          mode === 'new' ? <GuardButton key={item.id} label={item.label} selected={flat === item.id} secondary onPress={() => setFlat(item.id)} />
            : <GuardText key={item.id}>{item.label}</GuardText>)}</View>
        {flats.nextCursor && <GuardButton label="Load more flats" secondary disabled={busy} onPress={() => void run(signal => load(signal, flats.nextCursor))} />}
        {!busy && !flats.items.length && <GuardText muted>No flats loaded.</GuardText>}
        <GuardButton label="Refresh flats" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
        {mode === 'new' && <GuardButton label="Send approval request" disabled={busy || !flat || !name.trim() || !purpose.trim() || (needsVehicle && !vehicle.trim())}
          onPress={() => void run(submit)} />}
      </GuardCard>
        : <>
          <View style={guardStyles.wrap}><GuardButton label="Refresh visits" secondary disabled={busy} onPress={() => void run(signal => load(signal))} />
            {mode === 'all' && <GuardButton label="New visitor" onPress={onNew} />}</View>
          {rows.items.filter(item => (category === 'All' || category === item.category) && (mode === 'all' ||
            (mode === 'exit' ? item.status === 'CHECKED_IN' : ['CHECKED_OUT', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(item.status))))
            .map(item => <GuardCard key={item.id}><GuardTitle>{item.name}</GuardTitle><GuardBadge label={label(item.status)} />
              <GuardText muted>{item.category} · {new Date(item.createdAt).toLocaleString()}</GuardText>
              <GuardButton label="View details" secondary disabled={busy} onPress={() => void run(signal => open(item.id, signal))} /></GuardCard>)}
          {!busy && !rows.items.length && <GuardEmpty title="No visits loaded" copy="Visit requests for this gate will appear here." />}
          {rows.nextCursor && <GuardButton label="Load more visits" secondary disabled={busy} onPress={() => void run(signal => load(signal, rows.nextCursor))} />}
        </>}
    {selected && action && confirm && <GuardConfirm title={action[1]} copy={selected.name} confirm={action[1]}
      onCancel={() => setConfirm(false)} onConfirm={() => {
        setConfirm(false);
        void run(async signal => {
          const record = await apiRequest<Visit>('/guard/visitors/' + encodeURIComponent(selected.id) + '/' + action[0], { method: 'POST', signal });
          if (!signal.aborted) setSelected(record);
        });
      }} />}
  </>;
}
