import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { categories, flats, statuses, visitStatus, type Category, type Visit, type Status } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

export type Draft = Pick<Visit, 'name' | 'category' | 'flat' | 'purpose' | 'vehicle'>;
const format = (stamp: number) => new Date(stamp).toLocaleString();
const tone = (status: Status) => status === 'Pending' ? 'warning' : status === 'Approved' || status === 'Inside' ? 'success' : status === 'Rejected' || status === 'Expired' ? 'error' : 'neutral';

export function VisitorCard({ item, now, onOpen, t }: { item: Visit; now: number; onOpen: () => void; t: (key: string) => string }) {
  const status = visitStatus(item, now);
  return <GuardCard><View style={[guardStyles.row, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
    <GuardTitle>{item.name}</GuardTitle><GuardBadge label={t(status)} tone={tone(status)} /></View>
    <GuardText muted>{item.category} · {item.flat} · {format(item.entered ?? item.created)}</GuardText>
    <GuardButton label="View details" icon="open-outline" secondary onPress={onOpen} /></GuardCard>;
}

export function VisitorList({ visits, now, mode, category, onOpen, onNew, t }: {
  visits: Visit[]; now: number; mode: 'visitors' | 'history' | 'exit'; category: Category | 'All';
  onOpen: (id: string) => void; onNew: () => void; t: (key: string) => string;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState(category);
  const [state, setState] = useState<Status | 'All'>('All');
  const [filter, setFilter] = useState(false);
  const [day, setDay] = useState('');
  const [count, setCount] = useState(6);
  const badDay = Boolean(day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))));
  const rows = badDay ? [] : visits.filter(item => {
    const status = visitStatus(item, now);
    return (mode !== 'exit' || status === 'Inside') && (mode !== 'history' || ['Completed', 'Rejected', 'Expired', 'Cancelled'].includes(status)) &&
      (state === 'All' || state === status) && (kind === 'All' || kind === item.category) &&
      (!day || new Date(item.created).toISOString().startsWith(day)) &&
      (item.name + ' ' + item.flat + ' ' + (item.vehicle ?? '')).toLowerCase().includes(query.trim().toLowerCase());
  });
  return <>
    <GuardField label={t('Search visitors')} value={query} onChangeText={value => { setQuery(value); setCount(6); }} />
    {mode !== 'exit' && <View style={guardStyles.wrap}>{(['All', ...statuses] as const).map(value =>
      <GuardButton key={value} label={t(value)} secondary selected={state === value} onPress={() => { setState(value); setCount(6); }} />)}</View>}
    <View style={guardStyles.wrap}><GuardButton label="Filters" icon="options-outline" secondary onPress={() => setFilter(!filter)} />
      {mode === 'visitors' && <GuardButton label={t('New visitor')} icon="add-outline" onPress={onNew} />}</View>
    {filter && <GuardCard><GuardField label="Date in UTC (YYYY-MM-DD)" value={day} maxLength={10} onChangeText={setDay} />
      {badDay && <GuardNotice text="Enter a valid date." error />}
      <View style={guardStyles.wrap}>{(['All', ...categories] as const).map(value =>
        <GuardButton key={value} label={value} secondary selected={kind === value} onPress={() => { setKind(value); setCount(6); }} />)}</View></GuardCard>}
    {!rows.length && <GuardEmpty title="No matching visitors" copy="Change your filters or add a sample visit." />}
    {rows.slice(0, count).map(item => <VisitorCard key={item.id} item={item} now={now} t={t} onOpen={() => onOpen(item.id)} />)}
    {rows.length > count && <GuardButton label="Load more" secondary onPress={() => setCount(count + 6)} />}
  </>;
}

export function Entry({ initial, onSave }: { initial: Category; onSave: (value: Draft) => void }) {
  const [step, setStep] = useState(0);
  const [category, setCategory] = useState(initial);
  const [name, setName] = useState('');
  const [flat, setFlat] = useState('');
  const [search, setSearch] = useState('');
  const [purpose, setPurpose] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [error, setError] = useState('');
  const submitted = useRef(false);
  const needsVehicle = category === 'Vehicle' || category === 'Cab';
  function next() {
    if (!step) {
      if (!name.trim() || !flat) { setError('Enter a visitor name and choose a flat.'); return; }
      setError(''); setStep(1); return;
    }
    if (!purpose.trim() || (needsVehicle && !/^[A-Z0-9 -]{4,16}$/i.test(vehicle.trim()))) {
      setError('Enter a purpose and a valid vehicle number when required.'); return;
    }
    if (submitted.current) return;
    submitted.current = true;
    onSave({ name: name.trim(), flat, category, purpose: purpose.trim(), ...(needsVehicle && { vehicle: vehicle.trim().toUpperCase() }) });
  }
  return <GuardCard><GuardBadge label={step ? '2 / 2 · Visit details' : '1 / 2 · Visitor and flat'} />
    {!step ? <><GuardTitle>Visitor category</GuardTitle><View style={guardStyles.wrap}>{categories.map(value =>
      <GuardButton key={value} label={value} secondary selected={category === value} onPress={() => setCategory(value)} />)}</View>
      <GuardField label="Visitor name" value={name} onChangeText={setName} maxLength={80} />
      <GuardField label="Search for a flat" value={search} onChangeText={setSearch} />
      <View style={guardStyles.wrap}>{flats.filter(value => value.toLowerCase().includes(search.trim().toLowerCase())).map(value =>
        <GuardButton key={value} label={value} secondary selected={flat === value} onPress={() => setFlat(value)} />)}</View></> :
      <><GuardText muted>{name} · {flat}</GuardText><GuardField label="Purpose of visit" value={purpose} onChangeText={setPurpose} maxLength={120} />
        {needsVehicle && <GuardField label="Vehicle number" value={vehicle} onChangeText={setVehicle} maxLength={16} autoCapitalize="characters" />}
        <GuardButton label="Back" secondary onPress={() => { setError(''); setStep(0); }} /></>}
    {error && <GuardNotice text={error} error />}
    <GuardButton label={step ? 'Simulate approval request' : 'Next'} onPress={next} />
  </GuardCard>;
}

export function Details({ item, now, change }: { item: Visit; now: number; change: (status: Status) => void }) {
  const status = visitStatus(item, now);
  const [confirm, setConfirm] = useState(false);
  return <GuardCard><GuardTitle>{item.name}</GuardTitle><GuardBadge label={status} tone={tone(status)} />
    <GuardText>{item.category} · {item.flat}</GuardText><GuardText muted>{item.purpose}{item.vehicle ? ' · ' + item.vehicle : ''}</GuardText>
    <GuardText muted>Requested {format(item.created)}</GuardText>
    {item.entered && <GuardText muted>Checked in {format(item.entered)} · {Math.max(0, Math.floor(((item.exited ?? now) - item.entered) / 60000))} min</GuardText>}
    {item.exited && <GuardText muted>Checked out {format(item.exited)}</GuardText>}
    {status === 'Pending' && <><GuardText muted>Waiting for sample approval · {Math.max(0, Math.floor((now - item.created) / 60000))} min</GuardText>
      <GuardButton label="Simulate resident approval" onPress={() => change('Approved')} />
      <GuardButton label="Simulate resident rejection" onPress={() => change('Rejected')} secondary />
      <GuardButton label="Cancel request" onPress={() => change('Cancelled')} secondary /></>}
    {status === 'Approved' && <GuardButton label="Confirm sample check-in" onPress={() => change('Inside')} />}
    {status === 'Inside' && <GuardButton label="Check out" onPress={() => setConfirm(true)} />}
    {confirm && <GuardConfirm title="Confirm check-out" copy={item.name + ' · ' + item.flat} confirm="Check out"
      onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); change('Completed'); }} />}
  </GuardCard>;
}

export function Scanner({ used, onUse }: { used: boolean; onUse: () => void }) {
  const [permission, request] = useCameraPermissions();
  const [active, setActive] = useState(false);
  const [torch, setTorch] = useState(false);
  const [code, setCode] = useState('');
  const [valid, setValid] = useState(false);
  const [error, setError] = useState('');
  const scanned = useRef(false);
  function check(value: string) {
    setActive(false);
    const known = value.trim() === 'MYEGATE-DEMO-PASS';
    setValid(known && !used);
    setError(!known ? 'Invalid sample pass.' : used ? 'This sample pass has already been used.' : '');
  }
  async function open() {
    if (!(permission?.granted || (await request()).granted)) { setError('Camera permission is unavailable. Enter the sample code manually.'); return; }
    scanned.current = false; setActive(true);
  }
  return <GuardCard><GuardTitle>Scan a sample pass</GuardTitle>
    <GuardNotice text="Preview only. Real passes require server verification. Sample code: MYEGATE-DEMO-PASS." />
    {active ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
      <CameraView style={{ flex: 1 }} enableTorch={torch} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => { if (!scanned.current) { scanned.current = true; check(data); } }}
        onMountError={() => { setActive(false); setError('Camera unavailable. Use manual entry.'); }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 32, right: 32, bottom: 32, left: 32, borderWidth: 2, borderColor: '#86F9EC', borderRadius: 12 }} /></View>
      <View style={guardStyles.wrap}><GuardButton label={torch ? 'Flashlight off' : 'Flashlight on'} secondary onPress={() => setTorch(!torch)} />
        <GuardButton label="Close camera" secondary onPress={() => setActive(false)} /></View></> :
      <GuardButton label="Open camera" icon="camera-outline" secondary onPress={() => void open().catch(() => setError('Camera unavailable. Use manual entry.'))} />}
    <GuardField label="Sample passcode" value={code} onChangeText={value => { setCode(value); setValid(false); }} maxLength={100} />
    <GuardButton label="Validate sample pass" onPress={() => check(code)} disabled={!code.trim()} />
    {error && <GuardNotice text={error} error />}
    {valid && !used && <><GuardBadge label="Valid sample pass" tone="success" /><GuardText>Sample guest · A · 101</GuardText>
      <GuardButton label="Confirm sample check-in" onPress={() => { setValid(false); onUse(); }} /></>}
  </GuardCard>;
}
