import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { newRequestId } from '../services/api';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { Feedback, post, useAction, when } from './live-operations';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardField, GuardNotice, GuardText, GuardTitle } from './ui';

/* Event tokens. The server decides from the live RSVP; scanning alone records nothing. Visitor passes are scanned under Scan QR. */
type Token = { event: string; venue: string | null; startsAt: string; flat: { label: string } | null; adults: number; children: number; guests: number; total: number; checkedIn: number; remaining: number; singleEntry: boolean; feeDue: boolean;
  firstEntryAt: string | null; valid: boolean; problem: { code: string; message: string } | null; registered: number; eventCheckedIn: number };

export function LiveEvents() {
  const [permission, requestPermission] = useCameraPermissions();
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [code, setCode] = useState('');
  const [found, setFound] = useState<{ code: string; row: Token }>();
  const [persons, setPersons] = useState('');
  const [asking, setAsking] = useState(false);
  const scanned = useRef(false);
  useAndroidBack(() => {
    if (!camera) return false;
    setCamera(false);
    return true;
  });
  // One key per attempt: sending the same entry again after a lost answer records it once.
  const key = useRef('');
  const action = useAction();
  const show = (value: string, row: Token) => { setFound({ code: value, row }); setPersons(String(row.remaining)); key.current = newRequestId(); };
  const verify = (raw: string) => action.run(async () => { const value = raw.trim(); setFound(undefined); show(value, await post<Token>('/guard/events/verify-token', { code: value })); });
  const open = async () => {
    setCameraError('');
    const result = permission?.granted ? permission : await requestPermission();
    if (!result.granted) { setCameraError(result.canAskAgain ? 'Camera access is needed to scan.' : 'Camera access is blocked. Allow it in the phone settings.'); return; }
    scanned.current = false; setFound(undefined); setCamera(true);
  };
  const count = Number(persons), row = found?.row;
  const people = row && [[row.adults, 'adults'], [row.children, 'children'], [row.guests, 'guests']].filter(([value]) => value).map(part => part.join(' ')).join(' · ');
  const admit = () => {
    setAsking(false);
    void action.run(async () => {
      const result = await post<Token>('/guard/events/check-in', { code: found!.code, persons: count, clientRequestId: key.current });
      show(found!.code, result); setCode('');
      return count + (count === 1 ? ' person' : ' people') + ' checked in to ' + result.event + '.';
    });
  };
  return <>
    <GuardCard><GuardTitle>Scan an event token</GuardTitle>
      {camera ? <><View style={{ height: 270, backgroundColor: '#102744', borderRadius: 15, overflow: 'hidden' }}>
        <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (scanned.current) return; scanned.current = true; setCamera(false); void verify(data); }}
          onMountError={() => { setCamera(false); setCameraError('The camera could not start.'); }} /></View>
        <GuardButton label="Close camera" secondary onPress={() => setCamera(false)} /></>
        : <GuardButton label="Scan QR code" icon="camera-outline" disabled={action.busy} onPress={() => void open()} />}
      {cameraError && <GuardNotice text={cameraError} error />}
      {cameraError && permission && !permission.granted && !permission.canAskAgain && <GuardButton label="Open phone settings" secondary onPress={() => void Linking.openSettings()} />}
      <GuardField label="Token number" placeholder="EVT-XXXX-XXXX-XXXX" autoCapitalize="characters" autoCorrect={false} maxLength={40} value={code} onChangeText={setCode} onSubmitEditing={() => { if (code.trim().length >= 4) void verify(code); }} />
      <GuardButton label="Check token" secondary disabled={action.busy || code.trim().length < 4} onPress={() => void verify(code)} /></GuardCard>
    <Feedback action={action} />
    {row && <GuardCard>
      <GuardBadge label={row.valid ? 'valid' : row.problem!.message} tone={row.valid ? 'success' : 'error'} />
      <GuardTitle>{row.event}</GuardTitle>
      <GuardText>{[row.flat?.label ?? 'No flat', when(row.startsAt), row.venue].filter(Boolean).join(' · ')}</GuardText>
      <GuardText>{row.total} registered ({people}) · {row.checkedIn} inside</GuardText>
      <GuardText muted>Whole event: {row.eventCheckedIn} of {row.registered} checked in</GuardText>
      {row.problem && <GuardNotice error text={row.problem.message + '.' + (row.firstEntryAt ? ' First entry ' + when(row.firstEntryAt) + '.' : '')} />}
      {row.valid && row.feeDue && <GuardNotice error text="The event fee is still due. Follow your society’s instructions." />}
      {row.valid && <>
        <GuardField label={'People entering now (up to ' + row.remaining + ')'} keyboardType="number-pad" maxLength={3} value={persons} onChangeText={value => setPersons(value.replace(/\D/g, ''))} />
        {row.singleEntry && <GuardText muted>This token works once. Anybody arriving later cannot use it.</GuardText>}
        <GuardButton label="Check in" disabled={action.busy || !Number.isInteger(count) || count < 1 || count > row.remaining} onPress={() => setAsking(true)} />
      </>}
    </GuardCard>}
    {asking && row && <GuardConfirm title="Confirm entry" confirm="Check in" copy={'Admit ' + count + ' of ' + row.total + ' from ' + (row.flat?.label ?? 'this flat') + ' to ' + row.event + '?'} onCancel={() => setAsking(false)} onConfirm={admit} />}
  </>;
}
