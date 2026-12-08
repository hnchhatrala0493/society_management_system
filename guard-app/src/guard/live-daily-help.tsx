import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, Text, View } from 'react-native';
import { apiRequest, newRequestId } from '../services/api';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { minutes, post, State, useAction, useResource, when } from './live-operations';
import type { Page } from './model';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardLoading, GuardNotice, GuardText, GuardTitle, guardStyles } from './ui';

/*
 * Daily help at the gate. The guard finds the person by name, mobile number or QR code, compares the face, and confirms.
 * Nothing is shown as done until the server has recorded it.
 */

type FlatRef = { id: string; label: string };
type Helper = { id: string; name: string; category: string; flats: FlatRef[]; mobileNumber: string | null; hasPhoto: boolean; inside: boolean; checkedInAt: string | null; canEnter: boolean; problem: string | null };
type Detail = Helper & { workingDays: string[]; preferredArrivalTime: string | null; preferredDepartureTime: string | null; recentAttendance: { id: string; inAt: string; outAt: string | null }[] };
type Movement = { attendanceId: string; name: string; inAt: string; outAt: string | null; durationMinutes?: number };

const colours = ['#1D4ED8', '#7C3AED', '#0F766E', '#B45309', '#BE185D', '#4338CA', '#15803D', '#B91C1C'];
const colourOf = (name: string) => colours[[...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % colours.length]!;
const initialsOf = (name: string) => { const words = name.trim().split(/\s+/); return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words.at(-1)![0] : '')).toUpperCase(); };

/** The photo the resident added; until it is there, or when there is none, the initials. */
function Face({ helper, size = 48 }: { helper: Helper; size?: number }) {
  const [photo, setPhoto] = useState<{ id: string; uri: string }>();
  const { id, hasPhoto } = helper;
  useEffect(() => {
    if (!hasPhoto) return;
    const controller = new AbortController();
    apiRequest<{ photo: string }>('/guard/daily-help/' + id + '/photo', { signal: controller.signal }).then(found => { if (!controller.signal.aborted) setPhoto({ id, uri: found.photo }); }, () => {});
    return () => controller.abort();
  }, [id, hasPhoto]);
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (photo?.id === id) return <Image source={{ uri: photo.uri }} style={round} accessibilityLabel={'Photo of ' + helper.name} />;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[round, { backgroundColor: colourOf(helper.name), alignItems: 'center', justifyContent: 'center' }]}>
    <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.38 }}>{initialsOf(helper.name)}</Text></View>;
}

const flatsOf = (helper: Helper) => helper.flats.map(flat => flat.label).join(', ') || 'No active flat';
const Badges = ({ helper }: { helper: Helper }) => <View style={guardStyles.wrap}><GuardBadge label={helper.category} /><GuardBadge label={helper.inside ? 'Inside' : 'Outside'} tone={helper.inside ? 'success' : 'neutral'} />
  {helper.problem ? <GuardBadge label="Not allowed" tone="error" /> : null}</View>;

export function LiveDailyHelp() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [insideOnly, setInsideOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<{ helper: Detail; token?: string }>();
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);
  const action = useAction();
  const list = useResource<Page<Helper>>('/guard/daily-help?limit=20&page=' + page + (insideOnly ? '&inside=true' : '') + (query ? '&search=' + encodeURIComponent(query) : ''), ['dashboard:updated']);
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  useAndroidBack(() => {
    if (!camera) return false;
    setCamera(false);
    return true;
  });
  const open = (id: string) => action.run(async () => { setChosen({ helper: await apiRequest<Detail>('/guard/daily-help/' + id) }); });
  const scan = (token: string) => action.run(async () => { setChosen({ helper: await post<Detail>('/guard/daily-help/scan', { token }), token }); });
  const openCamera = async () => {
    setCameraError('');
    const result = permission?.granted ? permission : await requestPermission();
    if (!result.granted) {
      setCameraError(result.canAskAgain ? 'Camera access is needed to scan. You can also search by name.' : 'Camera access is blocked. Allow it in the phone settings, or search by name.');
      return;
    }
    scanned.current = false;
    setCamera(true);
  };

  if (chosen) return <HelperDetail key={chosen.helper.id} helper={chosen.helper} token={chosen.token} onClose={() => { setChosen(undefined); void list.reload(); }} />;
  return <>
    <GuardCard>
      {camera ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
        <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (scanned.current) return; scanned.current = true; setCamera(false); void scan(data.trim().slice(0, 200)); }}
          onMountError={() => { setCamera(false); setCameraError('The camera could not start. Search by name instead.'); }} /></View>
        <GuardButton label="Close camera" secondary onPress={() => setCamera(false)} /></>
        : <GuardButton label="Scan QR code" icon="scan-outline" disabled={action.busy} onPress={() => void openCamera()} />}
      {cameraError ? <GuardNotice text={cameraError} error /> : null}
      {cameraError && permission && !permission.granted && !permission.canAskAgain ? <GuardButton label="Open phone settings" secondary onPress={() => void Linking.openSettings()} /> : null}
      <GuardField label="Search by name or mobile number" value={search} onChangeText={setSearch} maxLength={60} autoCorrect={false} returnKeyType="search" />
      <View style={guardStyles.wrap}><GuardButton label="All" secondary selected={!insideOnly} onPress={() => { setInsideOnly(false); setPage(1); }} /><GuardButton label="Inside now" secondary selected={insideOnly} onPress={() => { setInsideOnly(true); setPage(1); }} /></View>
    </GuardCard>
    {action.busy ? <GuardLoading label="Checking with the server" /> : null}
    {action.error ? <GuardNotice text={action.error} error /> : null}
    <State busy={list.busy && !list.data} error={list.error} onRetry={list.reload}>
      {list.data && !list.data.items.length ? <GuardEmpty icon="id-card-outline" title={insideOnly ? 'Nobody is inside' : 'No daily help found'} copy={insideOnly ? 'Daily help who have checked in appear here.' : 'Only people approved by the society office are listed.'} /> : null}
      {list.data?.items.map(helper => <GuardCard key={helper.id}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Face helper={helper} /><View style={{ flex: 1 }}><GuardTitle>{helper.name}</GuardTitle><GuardText muted>{flatsOf(helper)}</GuardText></View></View>
        <Badges helper={helper} />
        {helper.inside ? <GuardText muted>Inside since {when(helper.checkedInAt)}</GuardText> : null}
        <GuardButton label={helper.inside ? 'Check out' : 'Verify and check in'} disabled={action.busy} onPress={() => void open(helper.id)} />
      </GuardCard>)}
      {list.data && (page > 1 || list.data.pagination.hasNextPage) ? <View style={guardStyles.wrap}>
        <GuardButton label="Previous" secondary disabled={list.busy || page <= 1} onPress={() => setPage(page - 1)} />
        <GuardButton label="Next" secondary disabled={list.busy || !list.data.pagination.hasNextPage} onPress={() => setPage(page + 1)} /></View> : null}
    </State>
  </>;
}

function HelperDetail({ helper, token, onClose }: { helper: Detail; token?: string; onClose: () => void }) {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<Movement>();
  const action = useAction();
  // The same id is sent again after a lost connection, so that a retry never records a second movement.
  const requestId = useRef('');
  const leaving = helper.inside;
  useAndroidBack(() => {
    if (!action.busy) onClose();
    return true;
  });
  const confirm = () => action.run(async () => {
    requestId.current ||= newRequestId();
    setDone(await post<Movement>('/guard/daily-help/' + helper.id + (leaving ? '/check-out' : '/check-in'), { clientRequestId: requestId.current, ...(token && { qrToken: token }) }));
  });
  if (done) return <GuardCard>
    <GuardBadge label={done.outAt ? 'Checked out' : 'Checked in'} tone="success" /><GuardTitle>{done.name}</GuardTitle>
    <GuardNotice text={done.outAt ? 'Left at ' + when(done.outAt) + (done.durationMinutes === undefined ? '' : ' · stayed ' + minutes(done.durationMinutes)) : 'Entered at ' + when(done.inAt)} />
    <GuardButton label="Done" onPress={onClose} />
  </GuardCard>;
  const hours = [helper.preferredArrivalTime, helper.preferredDepartureTime].filter(Boolean).join(' to ');
  return <>
    <GuardCard>
      <View style={{ alignItems: 'center', gap: 10 }}><Face helper={helper} size={132} /><GuardTitle>{helper.name}</GuardTitle></View>
      <Badges helper={helper} />
      <GuardText>Flat · {flatsOf(helper)}</GuardText>
      {helper.mobileNumber ? <GuardText>Mobile · {helper.mobileNumber}</GuardText> : null}
      {helper.workingDays.length ? <GuardText muted>Usual days · {helper.workingDays.join(', ')}</GuardText> : null}
      {hours ? <GuardText muted>Usual time · {hours}</GuardText> : null}
      {leaving ? <GuardText muted>Inside since {when(helper.checkedInAt)}</GuardText> : null}
      {helper.problem ? <GuardNotice text={helper.problem + (leaving ? '. They may still leave.' : '. Do not let them in.')} error /> : <GuardText muted>Compare the face before you confirm.</GuardText>}
      {action.error ? <GuardNotice text={action.error} error /> : null}
      <View style={guardStyles.wrap}>
        {leaving || helper.canEnter ? <GuardButton label={action.busy ? 'Saving…' : leaving ? 'Check out' : 'Check in'} disabled={action.busy} onPress={() => setAsking(true)} /> : null}
        <GuardButton label="Back" secondary disabled={action.busy} onPress={onClose} />
      </View>
    </GuardCard>
    <GuardCard><GuardTitle>Recent visits</GuardTitle>
      {helper.recentAttendance.length ? helper.recentAttendance.map(visit => <GuardText key={visit.id} muted>{when(visit.inAt)} → {visit.outAt ? when(visit.outAt) : 'inside'}</GuardText>) : <GuardText muted>No visits yet.</GuardText>}</GuardCard>
    {asking ? <GuardConfirm title={leaving ? 'Confirm check-out' : 'Confirm check-in'} copy={helper.name + ' · ' + helper.category + ' · ' + flatsOf(helper)} confirm={leaving ? 'Confirm check-out' : 'Confirm check-in'}
      onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); void confirm(); }} /> : null}
  </>;
}
