import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Image, Linking, Platform, View } from 'react-native';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { apiRequest, newRequestId } from '../services/api';
import { Feedback, post, State, useAction, useResource, when } from './live-operations';
import type { ApiVisitor, Page } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

/*
 * Vehicles at the gate. The server decides who may enter: an approved resident vehicle, the vehicle of an approved
 * visitor, or (only where the society allows it) an override with a reason. A blocked vehicle never enters.
 */

type FlatRef = { id: string; label: string };
type VehicleVisit = { id: string; vehicleNumber: string; vehicleType: string; flat: FlatRef | null; driverName: string | null; authorization: string; status: string; entryMethod: string; entryTime: string; exitTime: string | null };
type Registered = { id: string; registrationNumber: string; flat: FlatRef | null; approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED'; canEnter: boolean; vehicleType: string | null; brand: string | null; model: string | null;
  colour: string | null; parkingSlot: string | null; insideVisitId: string | null };
type Tagged = Registered & { tagType: 'QR' | 'RFID'; tagStatus: string; valid: boolean; problem: string | null };
type Found = { registered: Registered[]; inside: VehicleVisit[] };
const vehicleTypes = ['Car', 'Bike', 'Scooter', 'Auto', 'Truck', 'Van', 'Other'] as const;
type GateType = typeof vehicleTypes[number];
const gateType = (type: string | null): GateType => type === 'TWO_WHEELER' ? 'Bike' : type === 'FOUR_WHEELER' ? 'Car' : 'Other';
const views = ['Search', 'Scan', 'Visitor vehicle', 'Inside', 'Vehicle log', 'Violation'] as const;
const authorizations: Record<string, string> = { RESIDENT_VEHICLE: 'Resident', APPROVED_VISITOR: 'Visitor', OVERRIDE: 'Override' };

export function LiveVehicles() {
  const [view, setView] = useState<typeof views[number]>('Search');
  return <>
    <View style={guardStyles.wrap}>{views.map(name => <GuardButton key={name} label={name} secondary selected={view === name} onPress={() => setView(name)} />)}</View>
    {view === 'Search' && <Search />}
    {view === 'Scan' && <Scan />}
    {view === 'Visitor vehicle' && <VisitorVehicle />}
    {view === 'Inside' && <Visits key="inside" path="inside" />}
    {view === 'Vehicle log' && <Visits key="history" path="history" />}
    {view === 'Violation' && <ViolationReport />}
  </>;
}

/* ------------------------------------------------------- resident vehicles */

const tones = { APPROVED: 'success', PENDING: 'warning', REJECTED: 'error', BLOCKED: 'error' } as const;
function VehicleFacts({ row }: { row: Registered }) {
  return <>
    <View style={guardStyles.wrap}><GuardBadge label={row.approvalStatus.toLowerCase()} tone={tones[row.approvalStatus]} />{row.insideVisitId && <GuardBadge label="inside" tone="success" />}</View>
    <GuardTitle>{row.registrationNumber}</GuardTitle>
    <GuardText>{[row.flat?.label ?? 'No flat', [row.brand, row.model].filter(Boolean).join(' '), row.colour].filter(Boolean).join(' · ')}</GuardText>
    <GuardText muted>{row.parkingSlot ? 'Parking ' + row.parkingSlot : 'No parking slot'}</GuardText>
    {row.approvalStatus === 'BLOCKED' && <GuardNotice error text="Blocked by the society. Do not admit this vehicle." />}
    {row.approvalStatus === 'PENDING' && <GuardNotice error text="Not approved yet. Ask the resident to contact the society office." />}
    {row.approvalStatus === 'REJECTED' && <GuardNotice error text="The society office rejected this vehicle." />}
  </>;
}

function useGate(reload: () => Promise<unknown> | void) {
  const action = useAction();
  const [asking, setAsking] = useState<{ row: Registered; tagCode?: string }>();
  // One key per attempt: sending the same entry again after a lost answer records it once.
  const key = useRef('');
  const enter = (row: Registered, tagCode?: string) => { key.current = newRequestId(); setAsking({ row, tagCode }); };
  const leave = (visitId: string, number: string) => action.run(async () => { await post('/guard/vehicles/exit', { vehicleVisitId: visitId }); await reload(); return number + ' checked out.'; });
  const dialog = asking && <GuardConfirm title="Confirm entry" confirm="Confirm entry" copy={'Does the number plate read ' + asking.row.registrationNumber + (asking.row.flat ? ' (' + asking.row.flat.label + ')?' : '?')} onCancel={() => setAsking(undefined)}
    onConfirm={() => {
      const { row, tagCode } = asking;
      setAsking(undefined);
      void action.run(async () => {
        await post('/guard/vehicles/entry', { clientRequestId: key.current, vehicleNumber: row.registrationNumber, vehicleType: gateType(row.vehicleType), ...(tagCode && { tagCode }) });
        await reload();
        return row.registrationNumber + ' checked in.';
      });
    }} />;
  return { action, enter, leave, dialog };
}

function GateButton({ row, gate, tagCode }: { row: Registered; gate: ReturnType<typeof useGate>; tagCode?: string }) {
  if (row.insideVisitId) return <GuardButton label="Check out" secondary disabled={gate.action.busy} onPress={() => void gate.leave(row.insideVisitId!, row.registrationNumber)} />;
  return row.canEnter ? <GuardButton label="Check in" disabled={gate.action.busy} onPress={() => gate.enter(row, tagCode)} /> : null;
}

function Search() {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const compact = text.replace(/[^A-Za-z0-9]/g, '');
  const found = useResource<Found>(query ? '/guard/vehicles/search?limit=20&q=' + encodeURIComponent(query) : null, ['dashboard:updated']);
  const gate = useGate(() => found.reload());
  const others = found.data?.inside.filter(visit => !found.data!.registered.some(row => row.insideVisitId === visit.id)) ?? [];
  return <>
    <GuardCard><GuardTitle>Find a vehicle</GuardTitle>
      <GuardField label="Vehicle number, or part of it" autoCapitalize="characters" autoCorrect={false} maxLength={16} value={text} onChangeText={setText} returnKeyType="search" onSubmitEditing={() => { if (compact.length >= 2) setQuery(compact); }} />
      <GuardButton label="Search" icon="search-outline" disabled={compact.length < 2} onPress={() => { if (query === compact) void found.reload(); else setQuery(compact); }} /></GuardCard>
    <Feedback action={gate.action} />
    {query !== '' && <State busy={found.busy} error={found.error} onRetry={found.reload}>
      {found.data && !found.busy && !found.data.registered.length && !others.length && <GuardEmpty icon="car-outline" title="Not registered" copy="No resident vehicle matches. For a visitor, use Visitor vehicle." />}
      {found.data?.registered.map(row => <GuardCard key={row.id}><VehicleFacts row={row} /><GateButton row={row} gate={gate} /></GuardCard>)}
      {others.map(row => <VisitCard key={row.id} row={row} busy={gate.action.busy} onLeave={() => void gate.leave(row.id, row.vehicleNumber)} />)}
    </State>}
    {gate.dialog}
  </>;
}

function Scan() {
  const [permission, requestPermission] = useCameraPermissions();
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [code, setCode] = useState('');
  const [tag, setTag] = useState<{ code: string; row: Tagged }>();
  useAndroidBack(() => {
    if (!camera) return false;
    setCamera(false);
    return true;
  });
  const scanned = useRef(false);
  const check = useAction();
  const gate = useGate(() => { setTag(undefined); setCode(''); });
  const verify = (raw: string) => check.run(async () => { const value = raw.trim(); setTag(undefined); setTag({ code: value, row: await post<Tagged>('/guard/vehicles/verify-tag', { code: value }) }); });
  const open = async () => {
    setCameraError('');
    const result = permission?.granted ? permission : await requestPermission();
    if (!result.granted) { setCameraError(result.canAskAgain ? 'Camera access is needed to scan.' : 'Camera access is blocked. Allow it in the phone settings.'); return; }
    scanned.current = false; setTag(undefined); setCamera(true);
  };
  return <>
    <GuardCard><GuardTitle>Scan a vehicle tag</GuardTitle>
      {camera ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
        <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (scanned.current) return; scanned.current = true; setCamera(false); void verify(data); }}
          onMountError={() => { setCamera(false); setCameraError('The camera could not start.'); }} /></View>
        <GuardButton label="Close camera" secondary onPress={() => setCamera(false)} /></>
        : <GuardButton label="Scan QR code" icon="camera-outline" disabled={check.busy} onPress={() => void open()} />}
      {cameraError && <GuardNotice text={cameraError} error />}
      {cameraError && permission && !permission.granted && !permission.canAskAgain && <GuardButton label="Open phone settings" secondary onPress={() => void Linking.openSettings()} />}
      {/* A USB or Bluetooth RFID reader types the number into this field and presses Enter. */}
      <GuardField label="RFID or tag number" autoCapitalize="none" autoCorrect={false} maxLength={80} value={code} onChangeText={setCode} onSubmitEditing={() => { if (code.trim().length >= 4) void verify(code); }} />
      <GuardButton label="Check tag" secondary disabled={check.busy || code.trim().length < 4} onPress={() => void verify(code)} /></GuardCard>
    <Feedback action={check} /><Feedback action={gate.action} />
    {tag && <GuardCard><GuardBadge label={tag.row.tagType + ' · ' + tag.row.tagStatus.toLowerCase()} tone={tag.row.tagStatus === 'ACTIVE' ? 'success' : 'error'} /><VehicleFacts row={tag.row} />
      {tag.row.problem && <GuardNotice text={tag.row.problem + '.'} error />}
      <GateButton row={tag.row} gate={gate} tagCode={tag.code} /></GuardCard>}
    {gate.dialog}
  </>;
}

/* -------------------------------------------------------- visitor vehicles */

function VisitorVehicle() {
  const approved = useResource<Page<ApiVisitor>>('/guard/visitors?status=APPROVED&limit=50', ['visitor:approval-updated', 'visitor:checked-in']);
  const inside = useResource<Page<ApiVisitor>>('/guard/visitors?status=CHECKED_IN&limit=50', ['visitor:checked-in', 'visitor:checked-out']);
  const action = useAction();
  const [number, setNumber] = useState('');
  const [type, setType] = useState<GateType>('Car');
  const [driver, setDriver] = useState('');
  const [visitor, setVisitor] = useState('');
  const [override, setOverride] = useState(false);
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const key = useRef('');
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); key.current = ''; };
  const people = [...(inside.data?.items ?? []), ...(approved.data?.items ?? [])];
  const save = () => action.run(async () => {
    key.current ||= newRequestId();
    await post('/guard/vehicles/entry', { clientRequestId: key.current, vehicleNumber: number.trim().toUpperCase(), vehicleType: type, ...(driver.trim() && { driverName: driver.trim() }),
      ...(override ? { overrideReason: reason.trim() } : { visitorId: visitor }) });
    key.current = ''; setNumber(''); setDriver(''); setVisitor(''); setReason(''); setOverride(false);
    return 'Vehicle checked in.';
  });
  const ready = number.replace(/[^A-Za-z0-9]/g, '').length >= 4 && (override ? reason.trim().length >= 5 : visitor !== '');
  return <>
    <GuardCard><GuardTitle>Visitor vehicle</GuardTitle>
      <GuardText muted>Choose the visitor the resident approved. Register a new visitor first under New visitor.</GuardText>
      <GuardField label="Vehicle number" autoCapitalize="characters" autoCorrect={false} maxLength={16} value={number} onChangeText={change(setNumber)} />
      <View style={guardStyles.wrap}>{vehicleTypes.map(value => <GuardButton key={value} label={value} secondary selected={type === value} onPress={() => change(setType)(value)} />)}</View>
      <GuardField label="Driver name (optional)" maxLength={80} value={driver} onChangeText={change(setDriver)} />
      {!override && <State busy={approved.busy || inside.busy} error={approved.error || inside.error} onRetry={() => { void approved.reload(); void inside.reload(); }}>
        {approved.data && inside.data && !people.length && <GuardText muted>No approved visitors right now.</GuardText>}
        <View style={guardStyles.wrap}>{people.map(item => <GuardButton key={item.id} label={item.name + ' · ' + item.flat.label} secondary selected={visitor === item.id} onPress={() => change(setVisitor)(item.id)} />)}</View></State>}
      {override && <GuardField label="Reason for the override" placeholder="Ambulance for A-101" maxLength={300} value={reason} onChangeText={change(setReason)} />}
      <GuardButton label={override ? 'Use an approved visitor instead' : 'Admit without approval'} secondary onPress={() => change(setOverride)(!override)} />
      <Feedback action={action} />
      <GuardButton label={override ? 'Admit and tell the society office' : 'Check in vehicle'} disabled={action.busy || !ready} onPress={() => override ? setAsking(true) : void save()} /></GuardCard>
    {asking && <GuardConfirm title="Admit without approval?" copy={number.trim().toUpperCase() + ' is recorded with your name and reason, and the society office is told at once.'} confirm="Admit vehicle" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); void save(); }} />}
  </>;
}

/* ----------------------------------------------------------------- records */

function VisitCard({ row, busy, onLeave }: { row: VehicleVisit; busy: boolean; onLeave: () => void }) {
  return <GuardCard><View style={guardStyles.wrap}><GuardBadge label={authorizations[row.authorization] ?? row.authorization} tone={row.authorization === 'OVERRIDE' ? 'warning' : 'neutral'} /><GuardBadge label={row.status === 'INSIDE' ? 'inside' : 'left'} tone={row.status === 'INSIDE' ? 'success' : 'neutral'} /></View>
    <GuardTitle>{row.vehicleNumber}</GuardTitle>
    <GuardText>{[row.vehicleType, row.flat?.label, row.driverName, row.entryMethod !== 'MANUAL' && row.entryMethod].filter(Boolean).join(' · ')}</GuardText>
    <GuardText muted>Entered {when(row.entryTime)}{row.exitTime ? ' · left ' + when(row.exitTime) : ''}</GuardText>
    {row.status === 'INSIDE' && <GuardButton label="Check out" secondary disabled={busy} onPress={onLeave} />}</GuardCard>;
}

const kinds = [['All', ''], ['Resident', 'RESIDENT'], ['Visitor', 'VISITOR']] as const;
function Visits({ path }: { path: 'inside' | 'history' }) {
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const list = useResource<Page<VehicleVisit>>('/guard/vehicles/' + path + '?limit=20&page=' + page + (kind && '&kind=' + kind), ['dashboard:updated']);
  const gate = useGate(() => list.reload());
  return <>
    <View style={guardStyles.wrap}>{kinds.map(([label, value]) => <GuardButton key={label} label={label} secondary selected={kind === value} onPress={() => { setKind(value); setPage(1); }} />)}</View>
    <Feedback action={gate.action} />
    <State busy={list.busy && !list.data} error={list.error} onRetry={list.reload}>
      {list.data && !list.data.items.length && <GuardEmpty icon="car-outline" title={path === 'inside' ? 'No vehicles inside' : 'No vehicle records'} copy="Vehicles checked in at the gate appear here." />}
      {list.data?.items.map(row => <VisitCard key={row.id} row={row} busy={gate.action.busy} onLeave={() => void gate.leave(row.id, row.vehicleNumber)} />)}
      {list.data && (page > 1 || list.data.pagination.hasNextPage) && <View style={guardStyles.wrap}><GuardButton label="Previous" secondary disabled={list.busy || page <= 1} onPress={() => setPage(page - 1)} />
        <GuardButton label="Next" secondary disabled={list.busy || !list.data.pagination.hasNextPage} onPress={() => setPage(page + 1)} /></View>}
    </State>
  </>;
}

/* --------------------------------------------------------------- violation */

async function uploadEvidence(uri: string) {
  const form = new FormData();
  form.append('purpose', 'incident-attachment');
  if (Platform.OS === 'web') form.append('file', await (await fetch(uri)).blob(), 'violation.jpg');
  else form.append('file', { uri, name: 'violation.jpg', type: 'image/jpeg' } as unknown as Blob);
  return (await apiRequest<{ id: string }>('/guard/uploads', { method: 'POST', body: form })).id;
}

function ViolationReport() {
  const [permission, requestPermission] = useCameraPermissions();
  const [camera, setCamera] = useState(false);
  const [number, setNumber] = useState('');
  const [location, setLocation] = useState('');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState('');
  useAndroidBack(() => {
    if (!camera) return false;
    setCamera(false);
    return true;
  });
  const lens = useRef<CameraView>(null);
  const key = useRef('');
  const action = useAction();
  const change = (set: (value: string) => void) => (value: string) => { set(value); key.current = ''; };
  const open = () => action.run(async () => {
    const result = permission?.granted ? permission : await requestPermission();
    if (!result.granted) throw new Error('Camera access is needed for a photo. You can report without one.');
    setCamera(true);
  });
  const shoot = () => action.run(async () => {
    const picture = await lens.current?.takePictureAsync({ quality: 0.3 });
    if (!picture) throw new Error('The photo could not be taken.');
    change(setPhoto)(picture.uri); setCamera(false);
  });
  const send = () => action.run(async () => {
    key.current ||= newRequestId();
    const uploadId = photo ? await uploadEvidence(photo) : undefined;
    await post('/guard/vehicles/violations', { clientRequestId: key.current, location: location.trim(), description: text.trim(), ...(number.trim() && { vehicleNumber: number.trim().toUpperCase() }), ...(uploadId && { uploadId }) });
    key.current = ''; setNumber(''); setLocation(''); setText(''); setPhoto('');
    return 'Reported to the society office.';
  });
  return <GuardCard><GuardTitle>Report a parking violation</GuardTitle>
    <GuardField label="Vehicle number (if known)" autoCapitalize="characters" autoCorrect={false} maxLength={16} value={number} onChangeText={change(setNumber)} />
    <GuardField label="Where" placeholder="Fire lane, Tower B" maxLength={120} value={location} onChangeText={change(setLocation)} />
    <GuardField label="What happened" multiline maxLength={1000} value={text} onChangeText={change(setText)} />
    {camera ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
      <CameraView ref={lens} style={{ flex: 1 }} onMountError={() => setCamera(false)} /></View>
      <View style={guardStyles.wrap}><GuardButton label="Take photo" icon="camera-outline" disabled={action.busy} onPress={() => void shoot()} /><GuardButton label="Close camera" secondary onPress={() => setCamera(false)} /></View></>
      : <View style={guardStyles.wrap}><GuardButton label={photo ? 'Retake photo' : 'Add photo'} icon="camera-outline" secondary disabled={action.busy} onPress={() => void open()} />
        {photo !== '' && <GuardButton label="Remove photo" secondary onPress={() => change(setPhoto)('')} />}</View>}
    {photo !== '' && <Image source={{ uri: photo }} accessibilityLabel="Photo evidence" style={{ width: '100%', height: 200, borderRadius: 12 }} />}
    <Feedback action={action} />
    <GuardButton label="Send report" disabled={action.busy || !location.trim() || !text.trim()} onPress={() => void send()} />
  </GuardCard>;
}
