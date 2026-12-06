import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Image, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Artwork } from './onboarding/Artwork';
import { gradients } from './theme';
import { Button, Field, Frame, Glyph, Header, Icon, Row, color, s } from './ui';
import { dateKey, useVisits } from './visits';
import { apiConfigured, useSession } from './services/api';
import * as ImagePicker from 'expo-image-picker';
import { createInvitation, issuePass, uploadGuestPhoto } from './services/visitors';
import { QrCode } from './components/QrCode';
import { useResidentDashboard } from './hooks/useResidentDashboard';
import { DashboardHeader } from './components/dashboard/DashboardHeader';

const modules = {
  visitors: { name: 'Visitors', icon: 'people-outline', tint: '#0052E0', bg: '#E8F2FF', tabs: ['All', 'Pending', 'Expected', 'Checked In', 'Checked Out'], unavailable: 'Visitor records and gate approvals require an authorized society connection.' },
  deliveries: { name: 'Deliveries', icon: 'cube-outline', tint: '#A34E07', bg: '#FFF2DB', tabs: ['All', 'Pending', 'Collected'], unavailable: 'Parcel records and collection actions require an authorized society connection.', scene: 'delivery' },
  notices: { name: 'Notices', icon: 'megaphone-outline', tint: '#5338E8', bg: '#EEF0FF', tabs: ['All', 'Society', 'Maintenance'], unavailable: 'The notice board will show announcements from your connected society.', scene: 'community' },
  maintenance: { name: 'Maintenance', icon: 'construct-outline', tint: '#087754', bg: '#E4F7EE', tabs: ['New Request', 'My Requests'], unavailable: 'Service requests require a connected society and flat.' },
  'daily-help': { name: 'Daily Help', icon: 'person-outline', tint: '#7850BA', bg: '#F1ECFF', unavailable: 'Staff records and access schedules require an authorized society connection.' },
  family: { name: 'Family Members', icon: 'people-circle-outline', tint: '#0052E0', bg: '#E8F2FF', unavailable: 'Household members are managed through your authorized flat membership.' },
  vehicles: { name: 'My Vehicles', icon: 'car-outline', tint: '#A34E07', bg: '#FFF2DB', unavailable: 'Vehicle registration and parking allocation require an authorized flat membership.' },
  amenities: { name: 'Amenities', icon: 'fitness-outline', tint: '#087754', bg: '#E4F7EE', unavailable: 'Facility availability and bookings require a connected society.' },
  helpdesk: { name: 'Helpdesk', icon: 'headset-outline', tint: '#5338E8', bg: '#EEF0FF', unavailable: 'Society support and complaint tracking require a connected society.' },
  security: { name: 'Contact Security', icon: 'shield-checkmark-outline', tint: '#0052E0', bg: '#E8F2FF', unavailable: 'Verified security and emergency contacts will appear when a society is connected.' },
  notifications: { name: 'Notifications', icon: 'notifications-outline', tint: '#0052E0', bg: '#E8F2FF', tabs: ['All', 'Visitors', 'Deliveries', 'Notices', 'Maintenance', 'General'], unavailable: 'Updates will appear when your society is connected.' },
  pass: { name: 'Visitor Pass', icon: 'qr-code-outline', tint: '#0052E0', bg: '#E8F2FF', unavailable: 'An authorized society service must issue a valid visitor pass before it can be displayed or shared.' },
};

const actions = ['visitors', 'deliveries', 'notices', 'maintenance', 'invite', 'daily-help', 'family', 'vehicles', 'amenities', 'helpdesk', 'security'];
const maintenanceCategories = [['Plumbing', 'water-outline'], ['Electrical', 'flash-outline'], ['Elevator', 'swap-vertical-outline'], ['Housekeeping', 'sparkles-outline'], ['Security', 'shield-outline'], ['Other', 'ellipsis-horizontal-outline']];
const guestTypes = ['Guest', 'Family', 'Friend', 'Delivery', 'Cab Driver', 'Daily Help', 'Service Provider', 'Other'];

export function ResidentOnly({ children }) {
  const { demoSignedIn } = useVisits();
  const session = useSession();
  return session || (!apiConfigured && demoSignedIn) ? children : <Redirect href="/login" />;
}

function QuickActionCard({ label, icon, tint, bg, onPress }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [r.tile, pressed && r.pressed]}>
    <Glyph name={icon} tint={tint} background={bg} />
    <Text style={r.tileTitle}>{label}</Text>
    <Icon name="chevron-forward" size={15} tint={color.muted} />
  </Pressable>;
}

function Unavailable({ title, description, icon, scene = undefined }) {
  return <View style={[s.card, r.empty]}>
    {scene ? <View style={r.emptyArt}><Artwork scene={scene} /></View> : <Glyph name={icon} size={56} />}
    <Text accessibilityRole="header" style={s.section}>{title}</Text>
    <Text style={[s.body, r.center]}>{description}</Text>
  </View>;
}

function Segments({ labels, active, onChange, wrap = false, horizontal = false }) {
  const tabs = labels.map(label => <Pressable key={label} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: active === label }} onPress={() => onChange(label)} style={[r.segment, horizontal && r.singleRowTab, active === label && r.activeSegment]}>
    <Text style={active === label ? s.link : s.small}>{label}</Text>
  </Pressable>);

  if (horizontal) {
    return <ScrollView horizontal style={r.segmentScroller} contentContainerStyle={r.segments} showsHorizontalScrollIndicator={false}>
      {tabs}
    </ScrollView>;
  }
  return <View style={[r.segments, wrap && r.wrap]}>{tabs}</View>;
}


export function ResidentHome() {
  const reducedMotion = useReducedMotion();
  const dashboard = useResidentDashboard();
  const data = dashboard.data?.nextAction === 'DASHBOARD' ? dashboard.data : undefined;
  const action = dashboard.data?.nextAction;
  const memberships = dashboard.data?.memberships ?? [];
  // Without a usable membership, /connect-society routes to joining a society, the request status or profile completion.
  if (action === 'COMPLETE_PROFILE' || action === 'PENDING_APPROVAL' || action === 'SELECT_SOCIETY') return <Redirect href="/connect-society" />;

  return <Frame screen="/home" refreshControl={apiConfigured ? <RefreshControl refreshing={dashboard.busy} onRefresh={dashboard.refresh} tintColor={color.primary} /> : undefined}>
    <DashboardHeader data={data} loading={dashboard.busy} onNotifications={() => router.push('/notifications')} onProfile={() => router.push('/profile')} />
    {dashboard.error && <View style={s.card}>
      <Text accessibilityRole="alert" style={s.error}>{dashboard.error}</Text>
      <Button label="Retry" onPress={dashboard.refresh} />
    </View>}
    {(action === 'SELECT_MEMBERSHIP' || memberships.length > 1) && <View style={s.card}>
      <Text accessibilityRole="header" style={s.section}>Select your membership</Text>
      {memberships.map(item => <Row key={item.id} title={item.society.name} subtitle={'Flat ' + item.flat.formattedNumber}
        selected={item.id === data?.membershipId} onPress={() => { if (item.id !== data?.membershipId) void dashboard.selectMembership(item.id); }} />)}
    </View>}
    <Animated.View entering={reducedMotion ? undefined : FadeIn.duration(270)}>
      <LinearGradient colors={gradients.visit} style={[s.card, r.banner]}>
        <View style={r.bannerArt}><Artwork scene="splash" /></View>
        <View style={r.bannerCopy}><Text style={s.link}>MY SOCIETY</Text><Text style={s.section}>{data?.society.name ?? "Your society and flat"}</Text><Text style={s.small}>{data ? data.block.name : "Membership information will appear when your society is connected."}</Text></View>
      </LinearGradient>
    </Animated.View>
    <Text accessibilityRole="header" style={s.section}>Community shortcuts</Text>
    <View style={r.grid}>
      {actions.map(key => {
        const item = key === 'invite' ? { name: 'Invite Guest', icon: 'person-add-outline', tint: color.primary, bg: color.tint } : modules[key];
        const path = ['visitors', 'notices', 'invite'].includes(key) ? '/' + key : '/resident/' + key;
        return <QuickActionCard key={key} label={item.name} icon={item.icon} tint={item.tint} bg={item.bg} onPress={() => router.push(path)} />;
      })}
    </View>
    <Text accessibilityRole="header" style={s.section}>Recent activity</Text>
    <Unavailable title="Activity unavailable" icon="time-outline" description="Visitor entries, deliveries, and notices will appear here when your society is connected." />
  </Frame>;
}

export function ResidentModule({ module }) {
  const config = modules[module];
  const [tab, setTab] = useState(config.tabs?.[0]);
  const [category, setCategory] = useState('');
  const [showRequest, setShowRequest] = useState(false);
  const primary = ['visitors', 'notices'].includes(module);
  return <Frame screen={primary ? '/' + module : undefined} header={<Header title={config.name} back={!primary} />}>
    {config.tabs && <Segments labels={config.tabs} active={tab} onChange={setTab} wrap={module !== 'visitors'} horizontal={module === 'visitors'} />}
    {module === 'maintenance' && tab === 'New Request' && <>
      <Text style={s.section}>How can we help?</Text>
      <View style={r.grid}>{maintenanceCategories.map(([label, icon]) => <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: label === category }} onPress={() => { setCategory(label); setShowRequest(false); }} style={[r.tile, category === label && s.selected]}>
        <Glyph name={icon} tint={modules.maintenance.tint} background={modules.maintenance.bg} /><Text style={r.tileTitle}>{label}</Text>
      </Pressable>)}</View>
      {showRequest ? <MaintenanceForm key={category} category={category} /> : <Button label="Raise Request" disabled={!category} onPress={() => setShowRequest(true)} />}
    </>}
    <Unavailable title={config.name + ' unavailable'} description={config.unavailable} icon={config.icon} scene={config.scene} />
  </Frame>;
}

function MaintenanceForm({ category }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('Normal');
  return <View style={s.card}>
    <Text style={s.section}>{category} request</Text>
    <Field label="Request title" value={title} onChangeText={setTitle} maxLength={100} />
    <Field label="Description" value={description} onChangeText={setDescription} multiline maxLength={1000} />
    <Text style={s.label}>Priority</Text>
    <Segments labels={['Low', 'Normal', 'Urgent']} active={priority} onChange={setPriority} />
    <Button label="Submit Request" disabled onPress={() => {}} />
  </View>;
}

export function DynamicResidentModule() {
  const { module } = useLocalSearchParams();
  if (typeof module !== 'string' || !Object.hasOwn(modules, module)) return <Redirect href="/home" />;
  return <ResidentModule key={module} module={module} />;
}

export function GuestInvitation() {
  const [mode, setMode] = useState('One-time');
  const [type, setType] = useState('Guest');
  const [values, setValues] = useState({ name: '', phone: '', date: '', time: '', vehicle: '', note: '' });
  const [touched, setTouched] = useState(/** @type {Record<string, boolean>} */ ({}));
  const visitDate = /^\d{4}-\d{2}-\d{2}$/.test(values.date) ? new Date(values.date + 'T12:00:00') : null;
  const validDate = visitDate && Number.isFinite(visitDate.getTime()) && dateKey(visitDate) === values.date && values.date >= dateKey(new Date());
  const errors = { name: values.name.trim() ? '' : 'Enter the visitor?s name.', phone: /^\+?[\d ()-]+$/.test(values.phone.trim()) && values.phone.replace(/\D/g, '').length >= 7 && values.phone.replace(/\D/g, '').length <= 15 ? '' : 'Enter a valid mobile number.', date: validDate ? '' : Platform.OS === 'web' ? 'Enter today or a future date in YYYY-MM-DD format.' : 'Select today or a future date.', time: /^([01]\d|2[0-3]):[0-5]\d$/.test(values.time) ? '' : Platform.OS === 'web' ? 'Enter a time from 00:00 to 23:59.' : 'Select a visit time.' };
  function touch(key) { setTouched(current => ({ ...current, [key]: true })); }
  function feedback(key) { return touched[key] && errors[key] ? <Text accessibilityRole="alert" style={s.error}>{errors[key]}</Text> : null; }
  function update(key, value) { setValues(current => ({ ...current, [key]: value })); setError(''); }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState(/** @type {string | null} */ (null));
  const [issued, setIssued] = useState(/** @type {{ invitation: import('./services/visitors').Invitation, pass: import('./services/visitors').Pass, from: Date, photo: string | null, photoProblem: string } | null} */ (null));
  const vehicleProblem = values.vehicle.trim() && !/^[A-Z0-9 -]{4,16}$/i.test(values.vehicle.trim()) ? 'Use 4–16 letters, digits, spaces or dashes.' : '';
  const ready = !errors.name && !errors.phone && !errors.date && !errors.time && !vehicleProblem;

  async function createPass() {
    setTouched({ name: true, phone: true, date: true, time: true, vehicle: true });
    if (!ready || busy) return;
    const start = new Date(values.date + 'T' + values.time + ':00');
    // The API rejects a start more than 5 minutes in the past; a start within the last few minutes begins now.
    if (start.getTime() < Date.now() - 5 * 60_000) { setError('That time has already passed. Pick a later time.'); return; }
    const from = start.getTime() < Date.now() ? new Date() : start;
    const frequent = mode === 'Frequent';
    const until = new Date(from.getTime() + (frequent ? 30 * 24 * 3600_000 - 60_000 : 12 * 3600_000));
    const note = values.note.trim();
    setBusy(true);
    setError('');
    try {
      const invitation = await createInvitation({
        guestName: values.name.trim(), guestMobile: values.phone.trim(), category: categoryFor[type] ?? 'Other',
        purpose: (note || (['Family', 'Friend'].includes(type) ? type : '')).slice(0, 120) || undefined,
        vehicleNumber: values.vehicle.trim() ? values.vehicle.trim().toUpperCase() : undefined,
        visitorType: frequent ? 'FREQUENT' : 'ONE_TIME', validFrom: from.toISOString(), validUntil: until.toISOString(),
        ...(frequent ? { maxUses: 30 } : {}),
      });
      // A photo upload problem should not lose the pass: the pass is issued either way and the problem is reported.
      let photoProblem = '';
      if (photo) await uploadGuestPhoto(invitation.id, photo).catch(cause => { photoProblem = cause instanceof Error ? cause.message : 'upload failed'; });
      const pass = await issuePass(invitation.id);
      setIssued({ invitation, pass, from, photo: photo && !photoProblem ? photo : null, photoProblem });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the pass. Try again.');
    } finally { setBusy(false); }
  }

  if (issued) return <IssuedPass issued={issued} onAnother={() => { setIssued(null); setPhoto(null); setValues({ name: '', phone: '', date: '', time: '', vehicle: '', note: '' }); setTouched({}); }} />;

  return <Frame header={<Header title="Add Visitor" />} footer={<Button label={busy ? 'Creating pass…' : 'Create Visitor Pass'} icon="qr-code-outline" disabled={busy || !apiConfigured} onPress={() => void createPass()} />}>
    <Segments labels={['One-time', 'Frequent']} active={mode} onChange={setMode} />
    <View style={s.card}>
      <View style={s.between}><Glyph name="business-outline" /><View style={s.grow}><Text style={s.label}>Society and flat</Text><Text style={s.small}>An authorized flat is required to issue a visitor pass.</Text></View></View>
    </View>
    <Field label="Visitor Name" value={values.name} onChangeText={value => update('name', value)} autoCapitalize="words" maxLength={100} onBlur={() => touch('name')} />
    {feedback('name')}
    <Field label="Mobile Number" value={values.phone} onChangeText={value => update('phone', value)} keyboardType="phone-pad" maxLength={24} onBlur={() => touch('phone')} />
    {feedback('phone')}
    <GuestPhotoField uri={photo} onChange={setPhoto} />
    <Text style={s.label}>Visitor Type</Text>
    <Segments labels={guestTypes} active={type} onChange={setType} wrap />
    <PickerField mode="date" label="Visit Date" placeholder="Select a date" value={values.date} onChange={value => { update('date', value); touch('date'); }} onBlur={() => touch('date')} />
    {feedback('date')}
    <PickerField mode="time" label="Visit Time" placeholder="Select a time" value={values.time} onChange={value => { update('time', value); touch('time'); }} onBlur={() => touch('time')} />
    {feedback('time')}
    <Field label="Vehicle Number (optional)" value={values.vehicle} onChangeText={value => update('vehicle', value)} autoCapitalize="characters" maxLength={20} />
    {touched.vehicle && vehicleProblem ? <Text accessibilityRole="alert" style={s.error}>{vehicleProblem}</Text> : null}
    <Field label="Add Note (optional)" value={values.note} onChangeText={value => update('note', value)} multiline maxLength={120} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </Frame>;
}

/**
 * Optional guest face photo, taken with the camera now so the gate can recognise the guest. Shared only with this society's
 * guards for this pass; deleted with the invitation and a week after it ends. Web builds can pick a file instead.
 */
function GuestPhotoField({ uri, onChange }) {
  const [error, setError] = useState('');
  async function capture() {
    setError('');
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) { setError("Allow camera access in Settings to take the guest's photo."); return; }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], cameraType: ImagePicker.CameraType.front, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      if (!result.canceled && result.assets[0]) onChange(result.assets[0].uri);
    } catch {
      // Simulators and web have no camera: fall back to choosing a photo.
      try {
        const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
        if (!result.canceled && result.assets[0]) onChange(result.assets[0].uri);
      } catch { setError('The camera is not available on this device.'); }
    }
  }
  return <View style={s.field}>
    <Text style={s.label}>Guest Photo (optional)</Text>
    <View style={[s.card, r.photoCard]}>
      {uri ? <Image source={{ uri }} style={r.photo} accessibilityLabel="Guest photo" /> : <View style={[r.photo, r.photoEmpty]}><Icon name="person-outline" size={34} tint={color.muted} /></View>}
      <View style={[s.grow, { gap: 8 }]}>
        <Text style={s.small}>{uri ? 'The guard will see this photo when checking the pass.' : "Take the guest's face photo so the gate can recognise them."}</Text>
        <Button label={uri ? 'Retake Photo' : 'Capture Photo'} icon="camera-outline" variant="outline" onPress={() => void capture()} />
        {uri && <Button label="Remove Photo" variant="ghost" onPress={() => onChange(null)} />}
      </View>
    </View>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </View>;
}

const categoryFor = { Guest: 'Guest', Family: 'Guest', Friend: 'Guest', Delivery: 'Delivery', 'Cab Driver': 'Cab', 'Daily Help': 'Domestic staff',
  'Service Provider': 'Service provider', Other: 'Other' };

function IssuedPass({ issued, onAnother }) {
  const { invitation, pass, from } = issued;
  const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const code = pass.qrData ?? pass.token ?? '';
  const message = `MyEgate visitor pass for ${invitation.guestName}${invitation.flat ? ' · Flat ' + invitation.flat : ''}\nValid ${when.format(from)} – ${when.format(new Date(pass.expiresAt))}\nShow this code at the gate: ${code}`;
  async function share() {
    try {
      if (Platform.OS === 'web') { if (globalThis.navigator?.share) await globalThis.navigator.share({ text: message }); else await globalThis.navigator?.clipboard?.writeText(message); }
      else await Share.share({ message });
    } catch { /* the person closed the share sheet */ }
  }
  return <Frame header={<Header title="Visitor Pass" />} footer={<><Button label="Share Pass" icon="share-social-outline" onPress={() => void share()} />
    <Button label="Add Another Visitor" variant="outline" onPress={onAnother} /></>}>
    <View style={[s.card, { alignItems: 'center', gap: 10 }]}>
      <Text style={s.section}>{invitation.guestName}</Text>
      <Text style={s.small}>{[invitation.flat ? 'Flat ' + invitation.flat : null, invitation.category, invitation.visitorType === 'FREQUENT' ? 'Frequent visitor' : 'One-time visit'].filter(Boolean).join(' · ')}</Text>
      {issued.photo ? <Image source={{ uri: issued.photo }} style={r.passPhoto} accessibilityLabel={'Photo of ' + invitation.guestName} /> : null}
      {issued.photoProblem ? <Text accessibilityRole="alert" style={s.error}>The pass was created, but the photo could not be added: {issued.photoProblem}</Text> : null}
      {code ? <QrCode value={code} label={'Gate pass QR code for ' + invitation.guestName} /> : <Text style={s.error}>The pass code is unavailable. Open the pass again later.</Text>}
      <Text style={s.body}>Valid {when.format(from)} – {when.format(new Date(pass.expiresAt))}</Text>
      <Text style={s.small}>{pass.maxUses > 1 ? `Can be used ${pass.maxUses} times.` : 'Single entry.'} The guard scans this code at the gate.</Text>
    </View>
  </Frame>;
}

const pad = (value) => String(value).padStart(2, '0');
const toDateValue = (date) => date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
const toTimeValue = (date) => pad(date.getHours()) + ':' + pad(date.getMinutes());
function pickerDate(mode, value) {
  const now = new Date();
  if (mode === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value + 'T12:00:00');
  if (mode === 'time' && /^\d{2}:\d{2}$/.test(value)) { const [h, m] = value.split(':').map(Number); now.setHours(h, m, 0, 0); }
  return now;
}
function pickerLabel(mode, value) {
  if (!value) return '';
  const date = pickerDate(mode, value);
  return mode === 'date'
    ? new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(date)
    : new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

/**
 * Date or time field. Phones open the native picker (Android dialog, iOS inline spinner with Done); the web build keeps a
 * typed field (YYYY-MM-DD / HH:MM) because the native picker is not available there. Values stay in those string formats.
 */
function PickerField({ mode, label, placeholder, value, onChange, onBlur }) {
  const [open, setOpen] = useState(false);
  const icon = mode === 'date' ? 'calendar-outline' : 'time-outline';
  if (Platform.OS === 'web') {
    return <Field label={label} placeholder={mode === 'date' ? 'YYYY-MM-DD' : 'HH:MM (24-hour)'} value={value} onChangeText={onChange}
      maxLength={mode === 'date' ? 10 : 5} onBlur={onBlur} action={<View style={r.fieldIcon}><Icon name={icon} size={18} /></View>} />;
  }
  const close = () => { setOpen(false); onBlur(); };
  const picked = (event, date) => {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'dismissed') { onBlur(); return; }
    if (date) onChange(mode === 'date' ? toDateValue(date) : toTimeValue(date));
  };
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label + ': ' + (pickerLabel(mode, value) || placeholder)} onPress={() => setOpen(true)} style={[s.inputBox, r.pickerBox]}>
      <Text style={[s.input, r.pickerText, !value && { color: color.muted }]}>{pickerLabel(mode, value) || placeholder}</Text>
      <View style={r.fieldIcon}><Icon name={icon} size={18} /></View>
    </Pressable>
    {open && <View style={Platform.OS === 'ios' ? r.pickerSheet : undefined}>
      <DateTimePicker value={pickerDate(mode, value)} mode={mode} display={Platform.OS === 'ios' ? 'spinner' : 'default'}
        minimumDate={mode === 'date' ? new Date() : undefined} is24Hour={false} onChange={picked} />
      {Platform.OS === 'ios' && <Button label="Done" variant="outline" onPress={() => {
        if (!value) onChange(mode === 'date' ? toDateValue(pickerDate(mode, value)) : toTimeValue(pickerDate(mode, value)));
        close();
      }} />}
    </View>}
  </View>;
}

export function ResidentProfileLinks() {
  return <>
    <Row title="Login & Security" icon="shield-checkmark-outline" onPress={() => router.push('/security')} />
    <Row title="Family Members" icon="people-outline" onPress={() => router.push('/resident/family')} />
    <Row title="My Vehicles" icon="car-outline" onPress={() => router.push('/resident/vehicles')} />
    <Row title="Help & Support" icon="headset-outline" onPress={() => router.push('/resident/helpdesk')} />
    <View style={s.card}><Text style={s.section}>About MyEgate</Text><Text style={s.body}>Smart Living. Secure Community.</Text></View>
  </>;
}

const r = StyleSheet.create({
  banner: { minHeight: 155, overflow: 'hidden', justifyContent: 'center' },
  bannerArt: { position: 'absolute', right: -8, bottom: -5, width: '52%', height: 122, opacity: 0.62 },
  bannerCopy: { width: '59%', gap: 7 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  tile: { width: '48.5%', minHeight: 96, padding: 11, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line, borderRadius: 18, alignItems: 'flex-start', justifyContent: 'space-between', gap: 5 },
  tileTitle: { fontSize: 15, fontWeight: '700', color: color.ink },
  pressed: { opacity: 0.67 },
  segments: { flexDirection: 'row', gap: 6, backgroundColor: color.tint, padding: 5, borderRadius: 16 },
  segmentScroller: { borderRadius: 16, backgroundColor: color.tint },
  singleRowTab: { flexShrink: 0 },
  wrap: { flexWrap: 'wrap' },
  segment: { flexGrow: 1, paddingHorizontal: 9, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  activeSegment: { backgroundColor: color.paper },
  empty: { alignItems: 'center', paddingVertical: 22 },
  emptyArt: { width: '100%', height: 153 },
  center: { textAlign: 'center' },
  fieldIcon: { paddingRight: 13 },
  pickerBox: { alignItems: 'center' },
  photoCard: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  photo: { width: 92, height: 92, borderRadius: 46 },
  photoEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: color.tint },
  passPhoto: { width: 104, height: 104, borderRadius: 52, borderWidth: 3, borderColor: color.tint },
  pickerText: { textAlignVertical: 'center', paddingVertical: 14 },
  pickerSheet: { marginTop: 8, padding: 8, borderRadius: 16, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line },
});
