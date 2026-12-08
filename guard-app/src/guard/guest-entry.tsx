import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import Ionicons from '@expo/vector-icons/Ionicons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Image, Linking, Platform, Text, View } from 'react-native';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { ApiError, apiRequest, newRequestId } from '../services/api';
import { GuestStatus } from './guest-status';
import { Chip, Fact, GuestCard, SelectSheet, Steps, useBlocks, useFlats, type BlockOption, type Option } from './guest-ui';
import { Feedback, post, useAction, useResource } from './live-operations';
import type { ApiVisitor, Category } from './model';
import { GuardButton, GuardField, GuardNotice, GuardText, GuardTitle, guardStyles, useGuardPalette, type IconName } from './ui';

/** Categories the Guard API accepts for gate visitors (backend VISITOR_CATEGORIES). */
const mainTypes = [['Guest', 'person-outline'], ['Delivery', 'cube-outline'], ['Cab', 'car-outline'], ['Service Provider', 'construct-outline'], ['Other', 'ellipsis-horizontal-circle-outline']] as const satisfies readonly (readonly [string, IconName])[];
const moreTypes = ['Family', 'Friend', 'Maintenance', 'Contractor'] as const;
type Kind = (typeof mainTypes)[number][0] | (typeof moreTypes)[number];
const deliveryCategories = ['Food', 'Grocery', 'Courier', 'E-commerce', 'Other'] as const;
const serviceTypes = ['Electrician', 'Plumber', 'Technician', 'Carpenter', 'Maintenance Contractor', 'Other'] as const;
const vehicleTypes = ['Car', 'Bike', 'Scooter', 'Auto', 'Truck', 'Van', 'Other'] as const;
const kindOf = (category: Category | 'All'): Kind => ({ Delivery: 'Delivery', Cab: 'Cab', 'Service provider': 'Service Provider', Contractor: 'Contractor', Other: 'Other' } as Partial<Record<Category | 'All', Kind>>)[category] ?? 'Guest';
const stepLabels = ['Visitor', 'Flat', 'Review'] as const;
type FlatDetail = { id: string; label: string; building: { name: string } | null; residents: { displayName: string; residentType: string }[] };

/** Shrinks the photo so residents can see it (the society keeps at most 512 KB), then uploads it. */
async function uploadPhoto(uri: string) {
  const image = await ImageManipulator.manipulate(uri).resize({ width: 800 }).renderAsync();
  const saved = await image.saveAsync({ compress: 0.6, format: SaveFormat.JPEG });
  const form = new FormData();
  if (Platform.OS === 'web') form.append('file', await (await fetch(saved.uri)).blob(), 'visitor.jpg');
  else form.append('file', { uri: saved.uri, name: 'visitor.jpg', type: 'image/jpeg' } as unknown as Blob);
  return (await apiRequest<{ storageKey: string }>('/guard/uploads/visitor-photo', { method: 'POST', body: form })).storageKey;
}

function PhotoField({ photo, camera, onCamera, onChange }: { photo: string; camera: boolean; onCamera: (open: boolean) => void; onChange: (uri: string) => void }) {
  const [permission, ask] = useCameraPermissions();
  const lens = useRef<CameraView>(null);
  const [front, setFront] = useState(false);
  const action = useAction();
  const open = () => action.run(async () => {
    const result = permission?.granted ? permission : await ask();
    if (!result.granted) throw new Error('Camera access is off. You can continue without a photo.');
    onCamera(true);
  });
  return <View style={{ gap: 9 }}>
    <GuardText>Photo (optional)</GuardText>
    {camera ? <><View style={{ height: 320, borderRadius: 18, overflow: 'hidden', backgroundColor: '#102744' }}>
      <CameraView ref={lens} facing={front ? 'front' : 'back'} style={{ flex: 1 }} onMountError={() => onCamera(false)} /></View>
      <GuardButton label="Take photo" icon="camera" disabled={action.busy} onPress={() => void action.run(async () => {
        const picture = await lens.current?.takePictureAsync({ quality: 0.5 });
        if (!picture) throw new Error('The photo could not be taken.');
        onChange(picture.uri); onCamera(false);
      })} />
      <View style={guardStyles.wrap}><GuardButton label="Turn camera" icon="camera-reverse-outline" secondary onPress={() => setFront(!front)} /><GuardButton label="Close camera" secondary onPress={() => onCamera(false)} /></View></>
      : <View style={guardStyles.row}>
        {photo !== '' && <Image source={{ uri: photo }} style={{ width: 76, height: 76, borderRadius: 38 }} accessibilityLabel="Visitor photo" />}
        <View style={guardStyles.wrap}><GuardButton label={photo ? 'Retake' : 'Take visitor photo'} icon="camera-outline" secondary disabled={action.busy} onPress={() => void open()} />
          {photo !== '' && <GuardButton label="Remove" secondary onPress={() => onChange('')} />}</View></View>}
    {action.error !== '' && <GuardNotice text={action.error} error />}
    {action.error !== '' && permission && !permission.granted && !permission.canAskAgain && <GuardButton label="Open phone settings" secondary onPress={() => void Linking.openSettings()} />}
  </View>;
}

/** New Guest Entry: visitor, flat, review, then the approval status. Nobody enters before the resident approves. */
export function GuestEntry({ category, society, onDone, onNew, onChanged }: { category: Category | 'All'; society: string; onDone: () => void; onNew: () => void; onChanged?: () => void }) {
  const c = useGuardPalette();
  const [step, setStep] = useState(0);
  const [camera, setCamera] = useState(false);
  const [tried, setTried] = useState(false);
  const [more, setMore] = useState(false);
  const [kind, setKind] = useState<Kind>(() => kindOf(category));
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [purpose, setPurpose] = useState('');
  const [count, setCount] = useState('1');
  const [vehicleType, setVehicleType] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [company, setCompany] = useState('');
  const [delivery, setDelivery] = useState<string>('Courier');
  const [service, setService] = useState<string>('Technician');
  const [photo, setPhoto] = useState('');
  const [block, setBlock] = useState<BlockOption>();
  const [flat, setFlat] = useState<Option>();
  const [sent, setSent] = useState<ApiVisitor>();
  const uploaded = useRef<{ uri: string; key: string }>(undefined);
  const submission = useRef<{ id: string; payload: string }>(undefined);
  const action = useAction();
  const blocks = useBlocks();
  const flats = useFlats(block);
  const detail = useResource<FlatDetail>(flat ? '/guard/flats/' + flat.id : null);
  const home = flat && detail.data?.id === flat.id ? detail.data : undefined;
  const needsService = kind === 'Service Provider' || kind === 'Contractor';
  const asksCompany = kind === 'Delivery' || kind === 'Cab' || kind === 'Maintenance' || needsService;
  const people = Number(count);
  const problems = {
    name: name.trim() ? '' : 'Enter the visitor’s name.',
    mobile: /^[6-9]\d{9}$/.test(mobile) ? '' : 'Enter a 10-digit mobile number.',
    purpose: purpose.trim() ? '' : 'Enter the purpose of the visit.',
    count: people >= 1 && people <= 50 ? '' : 'Enter 1 to 50 visitors.',
    vehicle: vehicle.trim() ? (/^[A-Z0-9 -]{4,16}$/i.test(vehicle.trim()) ? '' : 'Check the vehicle number.') : kind === 'Cab' ? 'Enter the cab’s number.' : '',
    company: kind === 'Delivery' && !company.trim() ? 'Enter the delivery company.' : '',
  };
  const problem = (key: keyof typeof problems) => tried && problems[key] ? <Text accessibilityRole="alert" style={{ color: '#B91C1C', fontWeight: '700' }}>{problems[key]}</Text> : null;
  const visitorReady = Object.values(problems).every(text => !text);
  // The status screen that replaces the form after sending handles Back itself.
  useAndroidBack(() => {
    if (sent) return false;
    if (action.busy) return true;
    if (camera) setCamera(false);
    else if (step) setStep(step - 1);
    else return false;
    return true;
  });

  const send = () => action.run(async () => {
    if (photo && uploaded.current?.uri !== photo) {
      const key = await uploadPhoto(photo).catch(cause => { throw new Error('The photo could not be sent. Try again, or go back and remove it. ' + (cause instanceof ApiError ? cause.message : '')); });
      uploaded.current = { uri: photo, key };
    }
    const value = {
      flatId: flat!.id, name: name.trim(), purpose: purpose.trim(), category: kind, mobileNumber: mobile, countryCode: '+91', visitorCount: people,
      ...(vehicle.trim() && { vehicleNumber: vehicle.trim().toUpperCase(), ...(vehicleType && { vehicleType }) }), ...(photo && { photoKey: uploaded.current!.key }),
      ...(asksCompany && company.trim() && { company: company.trim() }), ...(kind === 'Delivery' && { deliveryCategory: delivery }), ...(needsService && { serviceType: service }),
    };
    const payload = JSON.stringify(value);
    // The same key is reused when the guard retries an unchanged form, so a retry never creates a duplicate.
    if (submission.current?.payload !== payload) submission.current = { id: newRequestId(), payload };
    const { visitor } = await post<{ visitor: ApiVisitor }>('/guard/visitors/manual-check-in', { ...value, clientRequestId: submission.current.id });
    setSent(visitor);
    onChanged?.();
  });

  if (sent) return <GuestStatus id={sent.id} initial={sent} onClose={onDone} onNew={onNew} onChanged={onChanged} />;
  return <>
    <Steps labels={stepLabels} current={step} />
    {step === 0 && <>
      <GuestCard>
        <GuardTitle>Visitor information</GuardTitle>
        <GuardText muted>Visitor type</GuardText>
        <View style={guardStyles.wrap}>{mainTypes.map(([type, icon]) => <Chip key={type} label={type} icon={icon} selected={kind === type} onPress={() => setKind(type)} />)}
          {more || (moreTypes as readonly string[]).includes(kind) ? moreTypes.map(type => <Chip key={type} label={type} selected={kind === type} onPress={() => setKind(type)} />)
            : <Chip label="More types" icon="add" selected={false} onPress={() => setMore(true)} />}</View>
        <GuardField label="Visitor full name" maxLength={80} autoCapitalize="words" value={name} onChangeText={setName} />{problem('name')}
        <GuardField label="Mobile number" keyboardType="number-pad" maxLength={10} value={mobile} onChangeText={value => setMobile(value.replace(/\D/g, ''))} />{problem('mobile')}
        <GuardField label="Purpose of visit" maxLength={120} value={purpose} onChangeText={setPurpose} />{problem('purpose')}
        {asksCompany && <><GuardField label={kind === 'Delivery' ? 'Company' : 'Company (optional)'} maxLength={80} value={company} onChangeText={setCompany} />{problem('company')}</>}
        {kind === 'Delivery' && <View style={guardStyles.wrap}>{deliveryCategories.map(value => <Chip key={value} label={value} selected={delivery === value} onPress={() => setDelivery(value)} />)}</View>}
        {needsService && <View style={guardStyles.wrap}>{serviceTypes.map(value => <Chip key={value} label={value} selected={service === value} onPress={() => setService(value)} />)}</View>}
        <GuardField label="Number of visitors" keyboardType="number-pad" maxLength={2} value={count} onChangeText={value => setCount(value.replace(/\D/g, ''))} />{problem('count')}
      </GuestCard>
      <GuestCard>
        <GuardTitle>Vehicle and photo</GuardTitle>
        <GuardField label={kind === 'Cab' ? 'Vehicle number' : 'Vehicle number (optional)'} autoCapitalize="characters" autoCorrect={false} maxLength={16} value={vehicle} onChangeText={setVehicle} />{problem('vehicle')}
        {vehicle.trim() !== '' && <><GuardText muted>Vehicle type (optional)</GuardText>
          <View style={guardStyles.wrap}>{vehicleTypes.map(value => <Chip key={value} label={value} selected={vehicleType === value} onPress={() => setVehicleType(vehicleType === value ? '' : value)} />)}</View></>}
        <PhotoField photo={photo} camera={camera} onCamera={setCamera} onChange={setPhoto} />
      </GuestCard>
      {tried && !visitorReady && <GuardNotice text="Check the highlighted details." error />}
      <GuardButton label="Next: choose the flat" icon="arrow-forward" onPress={() => { setTried(true); if (visitorReady) { setCamera(false); setStep(1); } }} />
    </>}
    {step === 1 && <>
      <GuestCard>
        <GuardTitle>Which flat?</GuardTitle>
        <SelectSheet label="Wing / Block" placeholder="Choose a wing or block" icon="business-outline" options={blocks.items} error={blocks.error} onRetry={blocks.retry} empty="The society office has not added any block yet."
          value={block} onChange={option => { if (option.id !== block?.id) setFlat(undefined); setBlock(option as BlockOption); }} />
        <SelectSheet label="Flat number" placeholder={block ? 'Choose a flat' : 'Choose the wing or block first'} icon="home-outline" options={flats.items} error={flats.error} onRetry={flats.retry} empty="This block has no flats yet."
          disabled={!block} value={flat} onChange={setFlat} />
      </GuestCard>
      {flat && <GuestCard accent="#007A7D">
        <GuardText muted>Confirm the resident with your visitor</GuardText>
        {detail.error ? <><GuardNotice text={detail.error} error /><GuardButton label="Retry" secondary onPress={() => void detail.reload()} /></> : !home ? <GuardText>Loading the residents…</GuardText> : <>
          <View style={guardStyles.row}><Ionicons name="home" size={28} color={c.teal} /><View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{home.label}</Text><GuardText muted>{home.building?.name ?? ''} · {society}</GuardText></View></View>
          {home.residents.map((resident, index) => <Fact key={index} icon="person-outline" label={resident.residentType === 'OWNER' ? 'Owner' : resident.residentType === 'TENANT' ? 'Tenant' : 'Family member'} value={resident.displayName} />)}
        </>}
      </GuestCard>}
      <GuardButton label="Next: review" icon="arrow-forward" disabled={!home} onPress={() => setStep(2)} />
      <GuardButton label="Back" secondary onPress={() => setStep(0)} />
    </>}
    {step === 2 && home && <>
      <GuestCard>
        <GuardTitle>Review the request</GuardTitle>
        <View style={guardStyles.row}>{photo !== '' && <Image source={{ uri: photo }} style={{ width: 72, height: 72, borderRadius: 36 }} accessibilityLabel="Visitor photo" />}
          <View style={{ flex: 1 }}><Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{name.trim()}</Text><GuardText muted>{kind}{people > 1 ? ' · ' + people + ' people' : ''}{asksCompany && company.trim() ? ' · ' + company.trim() : ''}</GuardText></View></View>
        <Fact icon="call-outline" label="Mobile number" value={'+91 ' + mobile} />
        <Fact icon="chatbubble-ellipses-outline" label="Purpose" value={purpose.trim()} />
        <Fact icon="business-outline" label="Society" value={society} />
        <Fact icon="layers-outline" label="Wing / Block" value={block?.label} />
        <Fact icon="home-outline" label="Flat" value={home.label} />
        <Fact icon="person-outline" label="Resident" value={home.residents.map(resident => resident.displayName).join(', ')} />
        <Fact icon="car-outline" label="Vehicle" value={vehicle.trim() ? [vehicleType, vehicle.trim().toUpperCase()].filter(Boolean).join(' · ') : 'None'} />
      </GuestCard>
      <Feedback action={action} />
      <GuardButton label={action.busy ? 'Sending…' : 'Send Approval Request'} icon="paper-plane-outline" disabled={action.busy} onPress={() => void send()} />
      <GuardButton label="Back" secondary disabled={action.busy} onPress={() => setStep(1)} />
    </>}
  </>;
}
