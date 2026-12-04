import { CameraView, useCameraPermissions } from 'expo-camera';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';
import { apiRequest, newRequestId } from '../services/api';
import type { ApiVisitor, AttendanceState, Page, Profile } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

/*
 * Live gate operations backed by the Guard API. Every action is authorized and
 * validated on the server; these screens only present the server's state.
 */

type FlatRef = { id: string; label: string };
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : '—';
const minutes = (value: number) => value >= 60 ? Math.floor(value / 60) + ' h ' + (value % 60) + ' min' : value + ' min';

/** Loads a resource with loading, error and retry states, and reloads on the given real-time events. */
function useResource<T>(path: string | null, events: readonly RealtimeEvent[] = []) {
  const [data, setData] = useState<T>();
  const [busy, setBusy] = useState(Boolean(path));
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async (quiet = false) => {
    if (!path) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    if (!quiet) { setBusy(true); setError(''); }
    try {
      const value = await apiRequest<T>(path, { signal: controller.signal });
      if (!controller.signal.aborted) { setData(value); setError(''); }
    } catch (cause) {
      if (!controller.signal.aborted && !quiet) setError(cause instanceof Error ? cause.message : 'Could not load this information.');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }, [path]);
  useEffect(() => {
    const kickoff = setTimeout(() => void load(), 0);
    return () => { clearTimeout(kickoff); active.current?.abort(); };
  }, [load]);
  useRealtime(events, () => { void load(true); });
  return { data, setData, busy, error, reload: () => load() };
}

/** Runs a write with a busy flag and a readable error. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const running = useRef(false);
  const run = useCallback(async (task: () => Promise<string | void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(''); setMessage('');
    try { const text = await task(); if (text) setMessage(text); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not complete the request.'); }
    finally { running.current = false; setBusy(false); }
  }, []);
  return { busy, error, message, run };
}

function State({ busy, error, onRetry, children }: { busy: boolean; error: string; onRetry: () => void; children?: ReactNode }) {
  return <>
    {busy && <GuardLoading label="Contacting gate services" />}
    {error && <><GuardNotice text={error} error /><GuardButton label="Retry" secondary onPress={onRetry} /></>}
    {children}
  </>;
}

function Feedback({ action }: { action: ReturnType<typeof useAction> }) {
  return <>{action.error && <GuardNotice text={action.error} error />}{action.message && <GuardNotice text={action.message} />}</>;
}

const post = <T,>(path: string, body?: object) => apiRequest<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

/* ------------------------------------------------------------------ Shift */

type ShiftRow = { shiftId: string; name: string | null; startsAt: string; endsAt: string; gateName: string | null; societyName: string | null; attendance: AttendanceState };

export function LiveShift({ onChanged }: { onChanged?: () => void }) {
  const today = useResource<{ shifts: ShiftRow[] }>('/guard/shifts/today', ['shift:updated']);
  const action = useAction();
  const [confirm, setConfirm] = useState<{ path: string; label: string }>();
  const current = today.data?.shifts.find(row => row.attendance.state === 'ON_DUTY' || row.attendance.state === 'ON_BREAK') ?? today.data?.shifts[0];
  const state = current?.attendance.state ?? 'NOT_STARTED';
  const transition = (path: string, label: string) => action.run(async () => {
    await post('/guard/shifts/' + path, path === 'start' && current ? { shiftId: current.shiftId } : {});
    await today.reload();
    onChanged?.();
    return label;
  });
  return <State busy={today.busy} error={today.error} onRetry={today.reload}>
    <Feedback action={action} />
    {today.data && !today.data.shifts.length && <GuardEmpty icon="time-outline" title="No shift today" copy="Your society office has not scheduled a shift for you today." />}
    {today.data?.shifts.map(row => <GuardCard key={row.shiftId}>
      <GuardTitle>{row.name ?? 'Shift'} · {row.gateName ?? 'Gate'}</GuardTitle>
      <GuardText>{row.societyName}</GuardText>
      <GuardText muted>{when(row.startsAt)} – {when(row.endsAt)}</GuardText>
      <GuardBadge label={row.attendance.state.replaceAll('_', ' ').toLowerCase()} tone={row.attendance.state === 'ON_DUTY' ? 'success' : row.attendance.state === 'ON_BREAK' ? 'warning' : 'neutral'} />
      {row.attendance.startedAt && <GuardText muted>Started {when(row.attendance.startedAt)} · worked {minutes(row.attendance.workedMinutes)} · breaks {minutes(row.attendance.breakMinutes)}</GuardText>}
    </GuardCard>)}
    {current && <View style={guardStyles.wrap}>
      {state === 'NOT_STARTED' && <GuardButton label="Start shift" disabled={action.busy} onPress={() => setConfirm({ path: 'start', label: 'Shift started' })} />}
      {state === 'ON_DUTY' && <><GuardButton label="Start break" secondary disabled={action.busy} onPress={() => void transition('break/start', 'Break started')} />
        <GuardButton label="End shift" disabled={action.busy} onPress={() => setConfirm({ path: 'end', label: 'Shift ended' })} /></>}
      {state === 'ON_BREAK' && <GuardButton label="End break" disabled={action.busy} onPress={() => void transition('break/end', 'Back on duty')} />}
    </View>}
    {confirm && <GuardConfirm title={confirm.path === 'start' ? 'Start shift' : 'End shift'} copy={confirm.path === 'end' ? 'Submit your shift handover before ending the shift.' : 'Your attendance will be recorded now.'}
      confirm={confirm.path === 'start' ? 'Start shift' : 'End shift'} onCancel={() => setConfirm(undefined)}
      onConfirm={() => { const value = confirm; setConfirm(undefined); void transition(value.path, value.label); }} />}
  </State>;
}

/* ------------------------------------------------------------- Attendance */

type AttendanceRow = AttendanceState & { shiftId: string; scheduledStart: string | null; scheduledEnd: string | null; lateMinutes: number };
type Summary = { scheduledShifts: number; attendedShifts: number; missedShifts: number; completedShifts: number; totalWorkedMinutes: number; lateStarts: number };

export function LiveAttendance() {
  const [page, setPage] = useState(1);
  const list = useResource<Page<AttendanceRow>>('/guard/attendance?page=' + page + '&limit=20', ['shift:updated']);
  const summary = useResource<Summary>('/guard/attendance/summary');
  return <>
    {summary.data && <GuardCard><GuardTitle>This month</GuardTitle>
      <GuardText>{summary.data.attendedShifts} of {summary.data.scheduledShifts} shifts attended · {summary.data.missedShifts} missed</GuardText>
      <GuardText muted>{minutes(summary.data.totalWorkedMinutes)} worked · {summary.data.lateStarts} late starts</GuardText></GuardCard>}
    <State busy={list.busy} error={list.error} onRetry={list.reload}>
      {list.data && !list.data.items.length && <GuardEmpty title="No attendance yet" copy="Start a shift to record attendance." />}
      {list.data?.items.map(row => <GuardCard key={row.attendanceId ?? row.shiftId}>
        <GuardText>{when(row.startedAt)} – {row.endedAt ? when(row.endedAt) : 'in progress'}</GuardText>
        <GuardText muted>Worked {minutes(row.workedMinutes)} · breaks {minutes(row.breakMinutes)}{row.lateMinutes > 0 ? ' · ' + row.lateMinutes + ' min late' : ''}</GuardText>
      </GuardCard>)}
      <View style={guardStyles.wrap}>
        {page > 1 && <GuardButton label="Newer" secondary onPress={() => setPage(page - 1)} />}
        {list.data?.pagination.hasNextPage && <GuardButton label="Older" secondary onPress={() => setPage(page + 1)} />}
      </View>
    </State>
  </>;
}

/* --------------------------------------------------------------- Handover */

type Handover = { id: string; notes: string; keysHandedOver: boolean; equipmentNotes: string | null; createdAt: string;
  snapshot: { pendingApprovals: number; visitorsInside: number; pendingParcels: number; vehiclesInside: number } };

export function LiveHandover() {
  const list = useResource<Page<Handover>>('/guard/shifts/handover?limit=10');
  const action = useAction();
  const [notes, setNotes] = useState('');
  const [equipment, setEquipment] = useState('');
  const [keys, setKeys] = useState(false);
  return <>
    <GuardCard><GuardTitle>Shift handover</GuardTitle>
      <GuardText muted>Pending approvals, visitors inside, parcels and vehicles are recorded automatically.</GuardText>
      <GuardField label="Handover notes" multiline maxLength={2000} value={notes} onChangeText={setNotes} />
      <GuardField label="Equipment notes (optional)" maxLength={500} value={equipment} onChangeText={setEquipment} />
      <View style={guardStyles.wrap}><GuardButton label={keys ? 'Keys handed over ✓' : 'Keys handed over?'} secondary selected={keys} onPress={() => setKeys(!keys)} /></View>
      <Feedback action={action} />
      <GuardButton label="Submit handover" disabled={action.busy || !notes.trim()} onPress={() => void action.run(async () => {
        await post('/guard/shifts/handover', { notes: notes.trim(), keysHandedOver: keys, ...(equipment.trim() && { equipmentNotes: equipment.trim() }) });
        setNotes(''); setEquipment(''); setKeys(false);
        await list.reload();
        return 'Handover submitted.';
      })} /></GuardCard>
    <State busy={list.busy} error={list.error} onRetry={list.reload}>
      {list.data?.items.map(row => <GuardCard key={row.id}>
        <GuardText muted>{when(row.createdAt)}{row.keysHandedOver ? ' · keys handed over' : ''}</GuardText>
        <GuardText>{row.notes}</GuardText>
        <GuardText muted>{row.snapshot.pendingApprovals} pending · {row.snapshot.visitorsInside} inside · {row.snapshot.pendingParcels} parcels · {row.snapshot.vehiclesInside} vehicles</GuardText>
      </GuardCard>)}
    </State>
  </>;
}

/* -------------------------------------------------------------- Incidents */

type Incident = { id: string; title: string; category: string; description: string; priority: 'LOW' | 'MEDIUM' | 'HIGH'; location: string | null;
  reportedAt: string; resolutionStatus: 'OPEN' | 'RESOLVED'; reportedBy: { isMe: boolean } };
const incidentCategories = ['Safety', 'Access', 'Property', 'Medical', 'Fire', 'Theft', 'Dispute', 'Other'] as const;

export function LiveIncidents() {
  const list = useResource<Page<Incident>>('/guard/incidents?limit=20');
  const action = useAction();
  const [category, setCategory] = useState<(typeof incidentCategories)[number]>('Safety');
  const [priority, setPriority] = useState<Incident['priority']>('MEDIUM');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const key = useRef<{ id: string; payload: string }>(undefined);
  return <>
    <GuardCard><GuardTitle>Report an incident</GuardTitle>
      <GuardText muted>For emergencies, follow your society&apos;s emergency instructions first.</GuardText>
      <View style={guardStyles.wrap}>{incidentCategories.map(value => <GuardButton key={value} label={value} secondary selected={category === value} onPress={() => setCategory(value)} />)}</View>
      <View style={guardStyles.wrap}>{(['LOW', 'MEDIUM', 'HIGH'] as const).map(value => <GuardButton key={value} label={value.toLowerCase()} secondary selected={priority === value} onPress={() => setPriority(value)} />)}</View>
      <GuardField label="Location" maxLength={120} value={location} onChangeText={setLocation} />
      <GuardField label="What happened" multiline maxLength={4000} value={description} onChangeText={setDescription} />
      <Feedback action={action} />
      <GuardButton label="Submit report" disabled={action.busy || !location.trim() || !description.trim()} onPress={() => void action.run(async () => {
        const body = { category, priority, location: location.trim(), description: description.trim() };
        const payload = JSON.stringify(body);
        if (key.current?.payload !== payload) key.current = { id: newRequestId(), payload };
        await post('/guard/incidents', { ...body, clientRequestId: key.current.id });
        key.current = undefined; setLocation(''); setDescription('');
        await list.reload();
        return 'Incident reported. The society office has been notified.';
      })} /></GuardCard>
    <State busy={list.busy} error={list.error} onRetry={list.reload}>
      {list.data?.items.map(row => <GuardCard key={row.id}><GuardTitle>{row.title}</GuardTitle>
        <View style={guardStyles.wrap}><GuardBadge label={row.priority.toLowerCase()} tone={row.priority === 'HIGH' ? 'error' : row.priority === 'MEDIUM' ? 'warning' : 'neutral'} />
          <GuardBadge label={row.resolutionStatus.toLowerCase()} tone={row.resolutionStatus === 'RESOLVED' ? 'success' : 'neutral'} /></View>
        <GuardText>{row.description}</GuardText><GuardText muted>{when(row.reportedAt)}{row.reportedBy.isMe ? ' · reported by you' : ''}</GuardText></GuardCard>)}
    </State>
  </>;
}

/* ---------------------------------------------------------- Notifications */

type Notification = { id: string; title: string; message: string; isRead: boolean; createdAt: string };

export function LiveNotifications() {
  const list = useResource<Page<Notification>>('/guard/notifications?limit=30', ['notification:new']);
  const action = useAction();
  const mark = (path: string) => action.run(async () => { await apiRequest(path, { method: 'PATCH' }); await list.reload(); });
  return <State busy={list.busy} error={list.error} onRetry={list.reload}>
    <Feedback action={action} />
    {Boolean(list.data?.items.some(row => !row.isRead)) && <GuardButton label="Mark all as read" secondary disabled={action.busy} onPress={() => void mark('/guard/notifications/read-all')} />}
    {list.data && !list.data.items.length && <GuardEmpty icon="notifications-outline" title="No notifications" copy="Resident decisions and shift reminders will appear here." />}
    {list.data?.items.map(row => <GuardCard key={row.id}><GuardTitle>{row.title}</GuardTitle><GuardText>{row.message}</GuardText>
      <GuardText muted>{when(row.createdAt)}</GuardText>
      {!row.isRead && <GuardButton label="Mark as read" secondary disabled={action.busy} onPress={() => void mark('/guard/notifications/' + row.id + '/read')} />}</GuardCard>)}
  </State>;
}

/* --------------------------------------------------------------- QR passes */

type Pass = { passId: string; guestName: string; guestCount: number; purpose: string | null; vehicleNumber: string | null; flat: FlatRef | null;
  invitedBy: string; validFrom: string; expiresAt: string; usesRemaining: number };

export function LiveScanner({ enabled }: { enabled: boolean }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [camera, setCamera] = useState(false);
  const [torch, setTorch] = useState(false);
  const [token, setToken] = useState('');
  const [pass, setPass] = useState<Pass>();
  const [admitted, setAdmitted] = useState<ApiVisitor>();
  const action = useAction();
  const scanned = useRef(false);
  const requestId = useRef('');
  const verify = (value: string) => action.run(async () => {
    setPass(undefined); setAdmitted(undefined);
    setPass(await post<Pass>('/guard/passes/verify', { token: value.trim() }));
    requestId.current = newRequestId();
  });
  if (!enabled) return <GuardEmpty icon="qr-code-outline" title="QR passes are not enabled" copy="Your society has not enabled resident QR visitor passes." />;
  return <GuardCard><GuardTitle>Scan a visitor pass</GuardTitle>
    {camera ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
      <CameraView style={{ flex: 1 }} enableTorch={torch} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => { if (scanned.current) return; scanned.current = true; setCamera(false); setToken(data); void verify(data); }}
        onMountError={() => setCamera(false)} /></View>
      <View style={guardStyles.wrap}><GuardButton label={torch ? 'Flashlight off' : 'Flashlight on'} secondary onPress={() => setTorch(!torch)} />
        <GuardButton label="Close camera" secondary onPress={() => setCamera(false)} /></View></>
      : <GuardButton label="Open camera" icon="camera-outline" secondary onPress={() => void (async () => {
        if (!(permission?.granted || (await requestPermission()).granted)) return;
        scanned.current = false; setCamera(true);
      })()} />}
    <GuardField label="Or enter the pass code" autoCapitalize="none" autoCorrect={false} maxLength={512} value={token} onChangeText={value => { setToken(value); setPass(undefined); }} />
    <GuardButton label="Verify pass" disabled={action.busy || token.trim().length < 16} onPress={() => void verify(token)} />
    {action.busy && <GuardLoading label="Verifying with the server" />}
    {action.error && <GuardNotice text={action.error} error />}
    {pass && !admitted && <GuardCard><GuardBadge label="Valid pass" tone="success" /><GuardTitle>{pass.guestName}{pass.guestCount > 1 ? ' +' + (pass.guestCount - 1) : ''}</GuardTitle>
      <GuardText>{pass.flat?.label ?? 'Flat'} · invited by {pass.invitedBy}</GuardText>
      {pass.purpose && <GuardText>{pass.purpose}</GuardText>}{pass.vehicleNumber && <GuardText>Vehicle · {pass.vehicleNumber}</GuardText>}
      <GuardText muted>Valid until {when(pass.expiresAt)}</GuardText>
      <GuardButton label="Check in guest" disabled={action.busy} onPress={() => void action.run(async () => {
        setAdmitted(await post<ApiVisitor>('/guard/passes/check-in', { token: token.trim(), clientRequestId: requestId.current }));
        setPass(undefined); setToken('');
      })} /></GuardCard>}
    {admitted && <GuardNotice text={admitted.name + ' checked in for ' + admitted.flat.label + '.'} />}
  </GuardCard>;
}

/* ------------------------------------------------------------------- Staff */

type Staff = { id: string; name: string; category: string; status: string; flats: FlatRef[]; inside: boolean; checkedInAt: string | null };

export function LiveStaff() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const list = useResource<Page<Staff>>('/guard/staff?limit=50' + (query ? '&search=' + encodeURIComponent(query) : ''), ['dashboard:updated']);
  const action = useAction();
  const move = (row: Staff) => action.run(async () => {
    await post('/guard/staff/' + row.id + (row.inside ? '/check-out' : '/check-in'), {});
    await list.reload();
    return row.name + (row.inside ? ' checked out.' : ' checked in.');
  });
  return <>
    <GuardField label="Search staff" value={search} onChangeText={setSearch} onSubmitEditing={() => setQuery(search.trim())} returnKeyType="search" />
    <Feedback action={action} />
    <State busy={list.busy} error={list.error} onRetry={list.reload}>
      {list.data && !list.data.items.length && <GuardEmpty icon="id-card-outline" title="No staff found" copy="Only staff registered by residents or the society office are listed." />}
      {list.data?.items.map(row => <GuardCard key={row.id}><GuardTitle>{row.name}</GuardTitle>
        <View style={guardStyles.wrap}><GuardBadge label={row.category} /><GuardBadge label={row.inside ? 'inside' : 'outside'} tone={row.inside ? 'success' : 'neutral'} /></View>
        <GuardText muted>{row.flats.map(flat => flat.label).join(', ') || 'No active flat'}{row.inside ? ' · since ' + when(row.checkedInAt) : ''}</GuardText>
        <GuardButton label={row.inside ? 'Check out' : 'Check in'} disabled={action.busy || row.status !== 'ACTIVE'} onPress={() => void move(row)} /></GuardCard>)}
    </State>
  </>;
}

/* ---------------------------------------------------------------- Vehicles */

type VehicleVisit = { id: string; vehicleNumber: string; vehicleType: string; flat: FlatRef | null; authorization: string; entryTime: string };
const vehicleTypes = ['Car', 'Bike', 'Scooter', 'Auto', 'Truck', 'Van', 'Other'] as const;

export function LiveVehicles() {
  const inside = useResource<Page<VehicleVisit>>('/guard/vehicles/inside?limit=50', ['dashboard:updated']);
  const action = useAction();
  const [number, setNumber] = useState('');
  const [type, setType] = useState<(typeof vehicleTypes)[number]>('Car');
  const [visitorId, setVisitorId] = useState('');
  const key = useRef('');
  return <>
    <GuardCard><GuardTitle>Vehicle entry</GuardTitle>
      <GuardText muted>Registered resident vehicles are admitted directly. Other vehicles need a resident-approved visitor.</GuardText>
      <GuardField label="Vehicle number" autoCapitalize="characters" maxLength={16} value={number} onChangeText={value => { setNumber(value); key.current = ''; }} />
      <View style={guardStyles.wrap}>{vehicleTypes.map(value => <GuardButton key={value} label={value} secondary selected={type === value} onPress={() => setType(value)} />)}</View>
      <GuardField label="Approved visitor ID (if not a resident vehicle)" autoCapitalize="none" maxLength={24} value={visitorId} onChangeText={setVisitorId} />
      <Feedback action={action} />
      <GuardButton label="Check in vehicle" disabled={action.busy || number.trim().length < 4} onPress={() => void action.run(async () => {
        key.current ||= newRequestId();
        await post('/guard/vehicles/check-in', { clientRequestId: key.current, vehicleNumber: number.trim().toUpperCase(), vehicleType: type, ...(visitorId.trim() && { visitorId: visitorId.trim() }) });
        key.current = ''; setNumber(''); setVisitorId('');
        await inside.reload();
        return 'Vehicle checked in.';
      })} /></GuardCard>
    <GuardTitle>Inside now</GuardTitle>
    <State busy={inside.busy} error={inside.error} onRetry={inside.reload}>
      {inside.data && !inside.data.items.length && <GuardText muted>No vehicles inside.</GuardText>}
      {inside.data?.items.map(row => <GuardCard key={row.id}><GuardTitle>{row.vehicleNumber}</GuardTitle>
        <GuardText>{row.vehicleType} · {row.flat?.label ?? 'Visitor'} · {row.authorization === 'RESIDENT_VEHICLE' ? 'resident' : 'approved visitor'}</GuardText>
        <GuardText muted>Entered {when(row.entryTime)}</GuardText>
        <GuardButton label="Check out" secondary disabled={action.busy} onPress={() => void action.run(async () => {
          await post('/guard/vehicles/' + row.id + '/check-out'); await inside.reload(); return row.vehicleNumber + ' checked out.';
        })} /></GuardCard>)}
    </State>
  </>;
}

/* ----------------------------------------------------------------- Parcels */

type Parcel = { id: string; flat: FlatRef; carrier: string | null; packageCount: number; status: string; receivedAt: string };

export function LiveParcels() {
  const pending = useResource<Page<Parcel>>('/guard/parcels/pending?limit=50', ['delivery:updated', 'parcel:collected']);
  const flats = useResource<Page<FlatRef>>('/guard/flats?limit=100');
  const action = useAction();
  const [flat, setFlat] = useState('');
  const [carrier, setCarrier] = useState('');
  const [count, setCount] = useState('1');
  const [collect, setCollect] = useState<Parcel>();
  const [collector, setCollector] = useState('');
  const key = useRef('');
  return <>
    <GuardCard><GuardTitle>Record a parcel</GuardTitle>
      <GuardField label="Courier or company" maxLength={80} value={carrier} onChangeText={value => { setCarrier(value); key.current = ''; }} />
      <GuardField label="Number of packages" keyboardType="number-pad" maxLength={2} value={count} onChangeText={value => setCount(value.replace(/\D/g, ''))} />
      <View style={guardStyles.wrap}>{(flats.data?.items ?? []).map(item => <GuardButton key={item.id} label={item.label} secondary selected={flat === item.id} onPress={() => { setFlat(item.id); key.current = ''; }} />)}</View>
      <Feedback action={action} />
      <GuardButton label="Record and notify residents" disabled={action.busy || !flat || !carrier.trim() || !Number(count)} onPress={() => void action.run(async () => {
        key.current ||= newRequestId();
        await post('/guard/parcels', { clientRequestId: key.current, flatId: flat, carrier: carrier.trim(), packageCount: Number(count) });
        key.current = ''; setCarrier(''); setCount('1'); setFlat('');
        await pending.reload();
        return 'Parcel recorded. Residents were notified.';
      })} /></GuardCard>
    <GuardTitle>Awaiting collection</GuardTitle>
    <State busy={pending.busy} error={pending.error} onRetry={pending.reload}>
      {pending.data && !pending.data.items.length && <GuardText muted>No parcels awaiting collection.</GuardText>}
      {pending.data?.items.map(row => <GuardCard key={row.id}><GuardTitle>{row.flat.label}</GuardTitle>
        <GuardText>{row.packageCount} package(s) · {row.carrier ?? 'Unknown carrier'}</GuardText><GuardText muted>Received {when(row.receivedAt)}</GuardText>
        <GuardButton label="Confirm collection" secondary disabled={action.busy} onPress={() => { setCollect(row); setCollector(''); }} /></GuardCard>)}
    </State>
    {collect && <GuardCard><GuardTitle>Collected by</GuardTitle>
      <GuardField label="Name of the person collecting" maxLength={80} value={collector} onChangeText={setCollector} />
      <View style={guardStyles.wrap}>
        <GuardButton label="Confirm" disabled={action.busy || !collector.trim()} onPress={() => void action.run(async () => {
          await post('/guard/parcels/' + collect.id + '/collect', { collectedByName: collector.trim() });
          setCollect(undefined); await pending.reload(); return 'Collection confirmed.';
        })} />
        <GuardButton label="Cancel" secondary onPress={() => setCollect(undefined)} /></View></GuardCard>}
  </>;
}

/* ----------------------------------------------------------------- Profile */

export function LiveProfile() {
  const profile = useResource<Profile & { assignedSociety: { name: string } | null; assignedGate: { name: string } | null }>('/guard/profile');
  const p = profile.data;
  return <State busy={profile.busy} error={profile.error} onRetry={profile.reload}>
    {p && <GuardCard><GuardTitle>{p.fullName ?? 'Guard'}</GuardTitle>
      {p.mobileNumber && <GuardText>{p.mobileNumber}</GuardText>}
      {p.employeeCode && <GuardText>Employee code · {p.employeeCode}</GuardText>}
      {p.securityAgency && <GuardText>Agency · {p.securityAgency}</GuardText>}
      {p.assignedSociety && <GuardText>{p.assignedSociety.name}{p.assignedGate ? ' · ' + p.assignedGate.name : ''}</GuardText>}
      {p.supervisor && <GuardText muted>Supervisor · {p.supervisor.name}</GuardText>}
      <GuardBadge label={p.accountStatus.toLowerCase()} tone={p.accountStatus === 'ACTIVE' ? 'success' : 'error'} /></GuardCard>}
  </State>;
}
