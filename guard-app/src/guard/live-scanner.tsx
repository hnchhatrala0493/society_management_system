import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { ApiError, apiRequest } from '../services/api';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { minutes, post, State, useAction, useResource, when } from './live-operations';
import type { ApiVisitor, Page } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

/*
 * Invited visitors: the QR scanner and the expected list. A scan is validated by the server, the guard reads the
 * verified details, and only a separate confirmation records the entry or exit.
 */

type FlatRef = { id: string; label: string; blockName?: string | null };
type Validated = {
  invitationId: string; guestName: string; guestCount: number; category: string; purpose: string | null; vehicleNumber: string | null; company: string | null;
  instructions: string | null; maskedMobile: string | null; invitedBy: string; flat: FlatRef | null; society: { id: string; name: string }; gate: { id: string; name: string };
  expectedArrivalAt: string | null; expectedDepartureAt: string | null; validFrom: string; expiresAt: string; confirmBefore: string; hasPhoto: boolean;
};
type Expected = { invitationId: string; guestName: string; guestCount: number; category: string; purpose: string | null; vehicleNumber: string | null; company: string | null;
  maskedMobile: string | null; invitedBy: string; flat: FlatRef | null; expectedArrivalAt: string; expiresAt: string };

const refusalReasons = ['ID does not match', 'Resident not reachable', 'Guest declined'];
const entryCode = /^[A-Fa-f0-9]{5}[-\s]?[A-Fa-f0-9]{5}$/;
const validate = <T,>(value: string, intent: 'CHECK_IN' | 'CHECK_OUT') =>
  post<T>('/guard/visitors/qr/validate', { ...(entryCode.test(value) ? { entryCode: value } : { qrToken: value }), intent });

export function LiveScanner({ enabled }: { enabled: boolean }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torch, setTorch] = useState(false);
  const [code, setCode] = useState('');
  const [pass, setPass] = useState<Validated>();
  const [photo, setPhoto] = useState('');
  const [leaving, setLeaving] = useState<ApiVisitor>();
  const [done, setDone] = useState<{ visitor: ApiVisitor; text: string }>();
  const [count, setCount] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');
  const [refused, setRefused] = useState<{ name: string; flat: string; text: string }>();
  const action = useAction();
  const scanned = useRef(false);

  const reset = () => { setPass(undefined); setLeaving(undefined); setDone(undefined); setRefused(undefined); setCode(''); setPhoto(''); setNote(''); setAsking(false);
    setRefusing(false); setReason(''); };
  useAndroidBack(() => {
    if (action.busy) return true;
    if (camera) setCamera(false);
    else if (refusing) setRefusing(false);
    else if (pass || leaving || done || refused) reset();
    else return false;
    return true;
  });
  const scan = (raw: string) => action.run(async () => {
    const value = raw.trim();
    reset();
    try {
      const result = await validate<Validated>(value, 'CHECK_IN');
      setPass(result); setCount(String(result.guestCount)); setVehicle(result.vehicleNumber ?? '');
      if (result.hasPhoto) {
        // The entry can be decided without the photo, so a failed download is not an error.
        void apiRequest<{ dataUri: string }>('/guard/visitors/invitations/' + result.invitationId + '/photo').then(image => setPhoto(image.dataUri), () => {});
      }
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.code !== 'ALREADY_CHECKED_IN') throw cause;
      // The guest is inside: the same code is now their way out.
      setLeaving((await validate<{ visitor: ApiVisitor }>(value, 'CHECK_OUT')).visitor);
    }
  });
  const openCamera = async () => {
    setCameraError('');
    const result = permission?.granted ? permission : await requestPermission();
    if (!result.granted) {
      setCameraError(result.canAskAgain ? 'Camera access is needed to scan. You can also type the entry code.' : 'Camera access is blocked. Allow it in the phone settings, or type the entry code.');
      return;
    }
    reset(); scanned.current = false; setCamera(true);
  };
  const confirmEntry = () => action.run(async () => {
    if (!pass) return;
    const guests = Number(count);
    if (!Number.isInteger(guests) || guests < 1 || guests > 50) throw new Error('Enter the number of visitors (1 to 50).');
    const visitor = await post<ApiVisitor>('/guard/visitors/check-in', { invitationId: pass.invitationId, gateId: pass.gate.id, visitorCount: guests,
      ...(vehicle.trim() && { vehicleNumber: vehicle.trim().toUpperCase() }), ...(note.trim() && { verificationNote: note.trim() }) });
    reset();
    setDone({ visitor, text: 'Checked in at ' + when(visitor.entryTime) });
  });
  /** Turns the guest away. The invitation stays open; the household is told the reason. */
  const refuseEntry = () => action.run(async () => {
    if (!pass) return;
    const text = reason.trim();
    if (text.length < 3) throw new Error('Give a short reason (at least 3 characters).');
    await post('/guard/visitors/qr/reject', { invitationId: pass.invitationId, gateId: pass.gate.id, reason: text });
    const flat = pass.flat?.label ?? 'Flat';
    reset();
    setRefused({ name: pass.guestName, flat, text: 'Entry refused. The household has been told: ' + text });
  });
  const confirmExit = () => action.run(async () => {
    if (!leaving) return;
    const visitor = await post<ApiVisitor>('/guard/visitors/' + encodeURIComponent(leaving.id) + '/check-out', note.trim() ? { verificationNote: note.trim() } : {});
    reset();
    setDone({ visitor, text: 'Checked out at ' + when(visitor.exitTime) + (visitor.durationMinutes === null ? '' : ' · stayed ' + minutes(visitor.durationMinutes)) });
  });

  if (!enabled) return <GuardEmpty icon="qr-code-outline" title="QR passes are not enabled" copy="Your society has not enabled resident QR visitor passes." />;
  return <>
    {!pass && !leaving && !done && !refused && <GuardCard><GuardTitle>Scan a visitor pass</GuardTitle>
      <GuardText muted>Scan when the visitor arrives, and again when they leave.</GuardText>
      {camera ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
        <CameraView style={{ flex: 1 }} enableTorch={torch} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => { if (scanned.current) return; scanned.current = true; setCamera(false); void scan(data); }}
          onMountError={() => { setCamera(false); setCameraError('The camera could not start. Type the entry code instead.'); }} /></View>
        <View style={guardStyles.wrap}><GuardButton label={torch ? 'Flashlight off' : 'Flashlight on'} secondary onPress={() => setTorch(!torch)} />
          <GuardButton label="Close camera" secondary onPress={() => setCamera(false)} /></View></>
        : <GuardButton label="Open camera" icon="camera-outline" disabled={action.busy} onPress={() => void openCamera()} />}
      {cameraError && <GuardNotice text={cameraError} error />}
      {cameraError && permission && !permission.granted && !permission.canAskAgain && <GuardButton label="Open phone settings" secondary onPress={() => void Linking.openSettings()} />}
      <GuardField label="Or type the entry code" placeholder="XXXXX-XXXXX" autoCapitalize="characters" autoCorrect={false} maxLength={512} value={code} onChangeText={setCode} />
      <GuardButton label="Check code" secondary disabled={action.busy || !(entryCode.test(code.trim()) || code.trim().length >= 16)} onPress={() => void scan(code)} />
    </GuardCard>}
    {action.busy && <GuardLoading label="Checking with the server" />}
    {action.error && <GuardNotice text={action.error} error />}

    {pass && <GuardCard>
      <View style={guardStyles.wrap}><GuardBadge label="Valid pass" tone="success" /><GuardBadge label={pass.category} /></View>
      {photo ? <Image source={{ uri: photo }} style={{ width: 120, height: 120, borderRadius: 60 }} accessibilityLabel={'Photo of ' + pass.guestName} /> : null}
      <GuardTitle>{pass.guestName}</GuardTitle>
      {pass.maskedMobile && <GuardText>Mobile · {pass.maskedMobile}</GuardText>}
      <GuardText>{pass.society.name} · {pass.flat ? (pass.flat.blockName ? pass.flat.blockName + ' · ' : '') + pass.flat.label : 'Flat'}</GuardText>
      <GuardText>Invited by {pass.invitedBy}</GuardText>
      {pass.purpose && <GuardText>Purpose · {pass.purpose}</GuardText>}
      {pass.company && <GuardText>Company · {pass.company}</GuardText>}
      <GuardText muted>Expected {when(pass.expectedArrivalAt)}{pass.expectedDepartureAt ? ' to ' + when(pass.expectedDepartureAt) : ''}</GuardText>
      <GuardText muted>Valid until {when(pass.expiresAt)}</GuardText>
      {pass.instructions && <GuardNotice text={'From the resident: ' + pass.instructions} />}
      <GuardField label="Number of visitors" keyboardType="number-pad" maxLength={2} value={count} onChangeText={value => setCount(value.replace(/\D/g, ''))} />
      <GuardField label="Vehicle number (optional)" autoCapitalize="characters" maxLength={16} value={vehicle} onChangeText={setVehicle} />
      <GuardField label="Note (optional)" maxLength={200} value={note} onChangeText={setNote} />
      {refusing ? <>
        <GuardTitle>Reject entry</GuardTitle>
        <View style={guardStyles.wrap}>{refusalReasons.map(text => <GuardButton key={text} label={text} secondary disabled={action.busy} onPress={() => setReason(text)} />)}</View>
        <GuardField label="Reason (sent to the household)" maxLength={200} value={reason} onChangeText={setReason} />
        <View style={guardStyles.wrap}><GuardButton label="Confirm rejection" disabled={action.busy || reason.trim().length < 3} onPress={() => void refuseEntry()} />
          <GuardButton label="Back" secondary disabled={action.busy} onPress={() => setRefusing(false)} /></View>
      </> : <View style={guardStyles.wrap}><GuardButton label="Approve entry" icon="checkmark-circle-outline" disabled={action.busy} onPress={() => setAsking(true)} />
        <GuardButton label="Reject entry" icon="close-circle-outline" secondary disabled={action.busy} onPress={() => setRefusing(true)} />
        <GuardButton label="Cancel" secondary disabled={action.busy} onPress={reset} /></View>}
    </GuardCard>}

    {leaving && <GuardCard>
      <View style={guardStyles.wrap}><GuardBadge label="Already inside" tone="warning" /><GuardBadge label={leaving.category} /></View>
      <GuardTitle>{leaving.name}</GuardTitle>
      <GuardText>{leaving.flat.label} · {leaving.purpose}</GuardText>
      <GuardText muted>Entered {when(leaving.entryTime)}{leaving.durationMinutes === null ? '' : ' · inside for ' + minutes(leaving.durationMinutes)}</GuardText>
      {leaving.preCheckout.status !== 'NOT_REQUESTED' && leaving.preCheckout.status !== 'CANCELLED' && <GuardNotice text="The resident said this visitor is leaving." />}
      <GuardField label="Note (optional)" maxLength={200} value={note} onChangeText={setNote} />
      <View style={guardStyles.wrap}><GuardButton label="Check out" disabled={action.busy} onPress={() => setAsking(true)} />
        <GuardButton label="Cancel" secondary disabled={action.busy} onPress={reset} /></View>
    </GuardCard>}

    {done && <GuardCard><GuardBadge label={done.visitor.visitStatus === 'CHECKED_IN' ? 'Inside' : 'Completed'} tone="success" /><GuardTitle>{done.visitor.name}</GuardTitle>
      <GuardText>{done.visitor.flat.label}</GuardText><GuardNotice text={done.text} />
      <GuardButton label="Scan next visitor" icon="scan-outline" onPress={reset} /></GuardCard>}

    {refused && <GuardCard><GuardBadge label="Entry refused" tone="warning" /><GuardTitle>{refused.name}</GuardTitle>
      <GuardText>{refused.flat}</GuardText><GuardNotice text={refused.text} />
      <GuardButton label="Scan next visitor" icon="scan-outline" onPress={reset} /></GuardCard>}

    {asking && pass && <GuardConfirm title="Confirm check-in" copy={pass.guestName + ' · ' + (pass.flat?.label ?? 'Flat') + ' · ' + pass.gate.name} confirm="Confirm check-in"
      onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); void confirmEntry(); }} />}
    {asking && leaving && <GuardConfirm title="Confirm check-out" copy={leaving.name + ' · ' + leaving.flat.label} confirm="Confirm check-out"
      onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); void confirmExit(); }} />}
  </>;
}

/** Today's invited visitors who have not arrived. Entry always goes through the scanner. */
export function LiveExpected({ onScan }: { onScan: () => void }) {
  const [page, setPage] = useState(1);
  const list = useResource<Page<Expected>>('/guard/visitors/expected?limit=20&page=' + page, ['visitor:checked-in', 'dashboard:updated']);
  return <State busy={list.busy && !list.data} error={list.error} onRetry={list.reload}>
    <View style={guardStyles.wrap}><GuardButton label="Scan QR" icon="scan-outline" onPress={onScan} /><GuardButton label="Refresh" secondary disabled={list.busy} onPress={() => void list.reload()} /></View>
    {list.data && !list.data.items.length && <GuardEmpty icon="calendar-outline" title="No one is expected" copy="Visitors invited by residents for today will appear here." />}
    {list.data?.items.map(item => <GuardCard key={item.invitationId}>
      <GuardTitle>{item.guestName}{item.guestCount > 1 ? ' +' + (item.guestCount - 1) : ''}</GuardTitle>
      <View style={guardStyles.wrap}><GuardBadge label={item.category} /></View>
      <GuardText>{item.flat?.label ?? 'Flat'} · invited by {item.invitedBy}</GuardText>
      {item.purpose && <GuardText>{item.purpose}</GuardText>}
      {item.vehicleNumber && <GuardText>Vehicle · {item.vehicleNumber}</GuardText>}
      {item.maskedMobile && <GuardText muted>Mobile · {item.maskedMobile}</GuardText>}
      <GuardText muted>Expected {when(item.expectedArrivalAt)} · valid until {when(item.expiresAt)}</GuardText>
    </GuardCard>)}
    {list.data && (page > 1 || list.data.pagination.hasNextPage) && <View style={guardStyles.wrap}>
      <GuardButton label="Previous" secondary disabled={list.busy || page <= 1} onPress={() => setPage(page - 1)} />
      <GuardButton label="Next" secondary disabled={list.busy || !list.data.pagination.hasNextPage} onPress={() => setPage(page + 1)} /></View>}
  </State>;
}
