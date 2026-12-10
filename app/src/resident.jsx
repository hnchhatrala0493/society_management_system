import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Fragment, useState } from 'react';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Image, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Artwork } from './onboarding/Artwork';
import { gradients } from './theme';
import { Button, Field, Frame, Glyph, Header, Icon, Row, color, s } from './ui';
import { dateKey, useVisits } from './visits';
import { apiConfigured, demoAvailable, useSession } from './services/api';
import { useSocietyVersion } from './services/societies';
import * as ImagePicker from 'expo-image-picker';
import { createInvitation, inviteVisitor, uploadGuestPhoto, visitorTypeLabels } from './services/visitors';
import { useResidentDashboard } from './hooks/useResidentDashboard';
import { DashboardHeader } from './components/dashboard/DashboardHeader';
import { listRepairs, raiseRepair, repairCategories, repairPriorities, repairStatusLabels } from './services/maintenanceRequests';
import { Loading, Notice, message, useLoad, when } from './visitorScreens';

const modules = {
  visitors: { name: 'Visitors', icon: 'people-outline', tint: '#0052E0', bg: '#E8F2FF' },
  deliveries: { name: 'Deliveries', icon: 'cube-outline', tint: '#A34E07', bg: '#FFF2DB' },
  notices: { name: 'Notice Board', icon: 'megaphone-outline', tint: '#5338E8', bg: '#EEF0FF', },
  maintenance: { name: 'Maintenance', icon: 'receipt-outline', tint: '#087754', bg: '#E4F7EE' },
  'maintenance-requests': { name: 'Repair Requests', icon: 'construct-outline', tint: '#087754', bg: '#E4F7EE', tabs: ['New Request', 'My Requests'] },
  'daily-help': { name: 'Daily Help', icon: 'person-outline', tint: '#7850BA', bg: '#F1ECFF' },
  family: { name: 'Family Members', icon: 'people-circle-outline', tint: '#0052E0', bg: '#E8F2FF' },
  vehicles: { name: 'My Vehicles', icon: 'car-outline', tint: '#A34E07', bg: '#FFF2DB' },
  amenities: { name: 'Amenities', icon: 'fitness-outline', tint: '#087754', bg: '#E4F7EE' },
  events: { name: 'Events', icon: 'calendar-outline', tint: '#A34E07', bg: '#FFF2DB' },
  helpdesk: { name: 'Helpdesk', icon: 'headset-outline', tint: '#5338E8', bg: '#EEF0FF' },
  security: { name: 'Contact Security', icon: 'shield-checkmark-outline', tint: '#0052E0', bg: '#E8F2FF' },
  notifications: { name: 'Notifications', icon: 'notifications-outline', tint: '#0052E0', bg: '#E8F2FF' },
  pass: { name: 'Visitor Pass', icon: 'qr-code-outline', tint: '#0052E0', bg: '#E8F2FF' },
};

const activityIcons = { VISITOR: 'people-outline', DELIVERY: 'cube-outline', NOTICE: 'megaphone-outline' };
const activityLabels = { VISITOR: 'Visitor', DELIVERY: 'Delivery', NOTICE: 'Notice' };
const activityStatus = status => status ? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ') : null;
const activityPath = item => item.type === 'VISITOR' ? '/visitor-visit/' + item.id : item.type === 'DELIVERY' ? '/resident/deliveries/' + item.id : '/notice/' + item.id;

const actions = ['visitors', 'deliveries', 'notices', 'maintenance', 'invite', 'services', 'daily-help', 'family', 'vehicles', 'amenities', 'events', 'helpdesk', 'security'];
const guestTypes = ['Guest', 'Family', 'Friend', 'Delivery', 'Cab Driver', 'Daily Help', 'Service Provider', 'Other'];

export function ResidentOnly({ children }) {
  const { demoSignedIn } = useVisits();
  const session = useSession();
  // Switching society remounts every resident screen, so none keeps data of the previous one.
  const version = useSocietyVersion();
  return session || (demoAvailable && demoSignedIn) ? <Fragment key={version}>{children}</Fragment> : <Redirect href="/login" />;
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

function Segments({ labels, active, onChange, wrap = false }) {
  const tabs = labels.map(label => <Pressable key={label} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: active === label }} onPress={() => onChange(label)} style={[r.segment, active === label && r.activeSegment]}>
    <Text style={active === label ? s.link : s.small}>{label}</Text>
  </Pressable>);
  return <View style={[r.segments, wrap && r.wrap]}>{tabs}</View>;
}


export function ResidentHome() {
  const reducedMotion = useReducedMotion();
  const dashboard = useResidentDashboard();
  const data = dashboard.data?.nextAction === 'DASHBOARD' ? dashboard.data : undefined;
  const action = dashboard.data?.nextAction;
  // Without a usable membership, /connect-society routes to joining a society, the request status or profile completion.
  if (action === 'COMPLETE_PROFILE' || action === 'PENDING_APPROVAL' || action === 'SELECT_SOCIETY') return <Redirect href="/connect-society" />;

  return <Frame screen="/home" refreshControl={apiConfigured ? <RefreshControl refreshing={dashboard.busy} onRefresh={dashboard.refresh} tintColor={color.primary} /> : undefined}>
    <DashboardHeader data={data} loading={dashboard.busy} onNotifications={() => router.push('/notifications')} onProfile={() => router.push('/profile')}
      onSociety={() => router.push('/switch-society')} />
    {dashboard.error && <View style={s.card}>
      <Text accessibilityRole="alert" style={s.error}>{dashboard.error}</Text>
      <Button label="Retry" onPress={dashboard.refresh} />
    </View>}
    {action === 'SELECT_MEMBERSHIP' && <View style={s.card}>
      <Text accessibilityRole="header" style={s.section}>Choose your society</Text>
      <Text style={s.body}>Select the society and flat you want to use.</Text>
      <Button label="Choose society" icon="business-outline" onPress={() => router.push('/switch-society')} />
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
        const item = key === 'invite' ? { name: 'Invite Guest', icon: 'person-add-outline', tint: color.primary, bg: color.tint } 
          : key === 'services' ? { name: 'Services', icon: 'call-outline', tint: '#087754', bg: '#E4F7EE' } : modules[key];
        const path = ['visitors', 'notices', 'invite', 'services'].includes(key) ? '/' + key : '/resident/' + key;
        return <QuickActionCard key={key} label={item.name} icon={item.icon} tint={item.tint} bg={item.bg} onPress={() => router.push(path)} />;
      })}
    </View>
    <Text accessibilityRole="header" style={s.section}>Recent activity</Text>
    {data?.recentActivity?.length ? data.recentActivity.map(item => <Row key={item.type + item.id} icon={activityIcons[item.type] ?? 'time-outline'} title={item.title}
      subtitle={[activityLabels[item.type], item.type === 'NOTICE' ? null : activityStatus(item.status), when(item.at)].filter(Boolean).join(' · ')} onPress={() => router.push(activityPath(item))} />)
      : <Unavailable title={data ? 'No recent activity' : 'Activity unavailable'} icon="time-outline" description={data ? 'Visitors, deliveries and notices for your flat will appear here.' : 'Visitor entries, deliveries, and notices will appear here when your society is connected.'} />}
  </Frame>;
}

export function ResidentModule({ module }) {
  const config = modules[module];
  const [tab, setTab] = useState(config.tabs?.[0]);
  const [category, setCategory] = useState('');
  const [showRequest, setShowRequest] = useState(false);
  return <Frame header={<Header title={config.name} />}>
    {config.tabs && <Segments labels={config.tabs} active={tab} onChange={setTab} wrap />}
    {module === 'maintenance-requests' && tab === 'New Request' && <>
      <Text style={s.section}>How can we help?</Text>
      <View style={r.grid}>{repairCategories.map(([label, icon]) => <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: label === category }} onPress={() => { setCategory(label); setShowRequest(false); }} style={[r.tile, category === label && s.selected]}>
        <Glyph name={icon} tint={modules.maintenance.tint} background={modules.maintenance.bg} /><Text style={r.tileTitle}>{label}</Text>
      </Pressable>)}</View>
      {showRequest ? <MaintenanceForm key={category} category={category} onDone={() => { setShowRequest(false); setCategory(''); setTab('My Requests'); }} />
        : <Button label="Raise Request" disabled={!category} onPress={() => setShowRequest(true)} />}
    </>}
    {module === 'maintenance-requests' && tab === 'My Requests' && <RepairList />}
  </Frame>;
}

/** Raises a repair request for the active flat (POST /resident/maintenance-requests). */
function MaintenanceForm({ category, onDone }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('Normal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true); setError('');
    try {
      await raiseRepair({ title: title.trim().replace(/\s+/g, ' '), category, priority: Object.fromEntries(repairPriorities)[priority],
        ...(description.trim() && { description: description.trim() }) });
      onDone();
    } catch (failure) { setError(message(failure, 'The request could not be sent. Please try again.')); }
    finally { setBusy(false); }
  };
  return <View style={s.card}>
    <Text style={s.section}>{category} request</Text>
    <Field label="Request title" value={title} onChangeText={setTitle} maxLength={120} />
    <Field label="Description" value={description} onChangeText={setDescription} multiline maxLength={1000} />
    <Text style={s.label}>Priority</Text>
    <Segments labels={repairPriorities.map(([label]) => label)} active={priority} onChange={setPriority} />
    {error ? <Text accessibilityRole="alert" style={s.body}>{error}</Text> : null}
    <Button label={busy ? 'Sending…' : 'Submit Request'} disabled={busy || !title.trim() || !apiConfigured} onPress={() => void submit()} />
  </View>;
}

/** Repair requests of the active flat, newest first. */
function RepairList() {
  const { data, error, busy, reload } = useLoad(listRepairs);
  if (!apiConfigured) return <Notice icon="construct-outline" title="Repair requests unavailable" text="Connect to your society to raise and track repair requests." />;
  if (busy && !data) return <Loading label="Loading requests" />;
  if (error && !data) return <Notice icon="cloud-offline-outline" title="Could not load requests" text={error} alert><Button label="Retry" onPress={() => void reload()} /></Notice>;
  if (!data?.items.length) return <Notice icon="construct-outline" title="No repair requests" text="Requests you or your household raise appear here with their status." />;
  return <>{data.items.map(item => <View key={item.id} style={s.card}>
    <Text style={s.section}>{item.title}</Text>
    <Text style={s.body}>{[item.category, repairStatusLabels[item.status] ?? item.status, when(item.createdAt)].filter(Boolean).join(' · ')}</Text>
    {item.description ? <Text style={s.small}>{item.description}</Text> : null}
  </View>)}</>;
}

export function DynamicResidentModule() {
  const { module } = useLocalSearchParams();
  if (typeof module !== 'string' || !Object.hasOwn(modules, module)) return <Redirect href="/home" />;
  // These have screens of their own; family, vehicles, maintenance, events and amenities are real routes.
  if (module === 'notices') return <Redirect href="/notices" />;
  if (module === 'notifications') return <Redirect href="/notifications" />;
  return <ResidentModule key={module} module={module} />;
}

const oneTimeTypes = Object.values(visitorTypeLabels);
const emptyInvitation = { name: '', code: '+91', phone: '', purpose: '', date: '', time: '', leaveDate: '', leaveTime: '', vehicle: '', count: '1', company: '', instructions: '' };
const isDate = value => { const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T12:00:00') : null; return Boolean(date && Number.isFinite(date.getTime()) && dateKey(date) === value); };
const isTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Invites a visitor. One-time visits use /resident/visitors/invitations; a frequent pass (30 days) keeps the reusable pass endpoint. */
export function GuestInvitation() {
  const [mode, setMode] = useState('One-time');
  const [type, setType] = useState('Guest');
  const [values, setValues] = useState(emptyInvitation);
  const [touched, setTouched] = useState(/** @type {Record<string, boolean>} */ ({}));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState(/** @type {string | null} */ (null));
  const frequent = mode === 'Frequent';
  const digits = values.phone.replace(/\D/g, '');
  const arrival = isDate(values.date) && isTime(values.time) ? new Date(values.date + 'T' + values.time + ':00') : null;
  const departure = !frequent && arrival && isTime(values.leaveTime) ? new Date((isDate(values.leaveDate) ? values.leaveDate : values.date) + 'T' + values.leaveTime + ':00') : null;
  const count = Number(values.count);
  const errors = {
    name: values.name.trim() ? '' : 'Enter the visitor’s name.',
    phone: /^\+[1-9]\d{0,2}$/.test(values.code.trim()) && digits.length >= 6 && digits.length <= 14 ? '' : 'Enter a valid country code and mobile number.',
    purpose: frequent || values.purpose.trim() ? '' : 'Enter the purpose of the visit.',
    date: isDate(values.date) && values.date >= dateKey(new Date()) ? '' : Platform.OS === 'web' ? 'Enter today or a future date in YYYY-MM-DD format.' : 'Select today or a future date.',
    time: isTime(values.time) ? '' : Platform.OS === 'web' ? 'Enter a time from 00:00 to 23:59.' : 'Select an arrival time.',
    leave: frequent || (!values.leaveTime && !values.leaveDate) ? '' : !departure ? 'Choose a departure time, or clear both departure fields.' : arrival && departure <= arrival ? 'The departure must be after the arrival.' : '',
    vehicle: !values.vehicle.trim() || /^[A-Z0-9 -]{4,16}$/i.test(values.vehicle.trim()) ? '' : 'Use 4–16 letters, digits, spaces or dashes.',
    count: Number.isInteger(count) && count >= 1 && count <= 20 ? '' : 'Enter 1 to 20 visitors.',
  };
  function touch(...keys) { setTouched(current => ({ ...current, ...Object.fromEntries(keys.map(key => [key, true])) })); }
  function feedback(key) { return touched[key] && errors[key] ? <Text accessibilityRole="alert" style={s.error}>{errors[key]}</Text> : null; }
  function update(key, value) { setValues(current => ({ ...current, [key]: value })); setError(''); }
  function choose(next) { setMode(next); setType('Guest'); setTouched({}); }

  async function createPass() {
    touch(...Object.keys(errors));
    if (busy) return;
    if (Object.values(errors).some(Boolean) || !arrival) { setError('Check the highlighted fields.'); return; }
    // The API rejects an arrival more than 5 minutes in the past; one within the last few minutes begins now.
    if (arrival.getTime() < Date.now() - 5 * 60_000) { setError('That time has already passed. Pick a later time.'); return; }
    const from = arrival.getTime() < Date.now() ? new Date() : arrival;
    const visitorName = values.name.trim(), mobileNumber = values.code.trim() + digits;
    const vehicleNumber = values.vehicle.trim() ? values.vehicle.trim().toUpperCase() : undefined;
    const optional = value => value.trim() || undefined;
    setBusy(true);
    setError('');
    try {
      const invitation = frequent
        ? await createInvitation({ guestName: visitorName, guestMobile: mobileNumber, category: categoryFor[type] ?? 'Other', purpose: optional(values.purpose), vehicleNumber,
          visitorType: 'FREQUENT', validFrom: from.toISOString(), validUntil: new Date(from.getTime() + 30 * 24 * 3600_000 - 60_000).toISOString(), maxUses: 30 })
        : await inviteVisitor({ visitorName, mobileNumber, visitorType: /** @type {import('./services/visitors').VisitorType} */ (Object.keys(visitorTypeLabels)[oneTimeTypes.indexOf(/** @type {any} */ (type))] ?? 'OTHER'),
          purpose: values.purpose.trim(), expectedArrivalAt: from.toISOString(), expectedDepartureAt: departure?.toISOString(), visitorCount: count, vehicleNumber,
          company: optional(values.company), additionalInstructions: optional(values.instructions) });
      // A photo upload problem should not lose the invitation: it is kept either way and the problem is reported.
      let notice = '';
      if (photo) await uploadGuestPhoto(invitation.id, photo).catch(cause => { notice = 'The visitor was invited, but the photo could not be added: ' + (cause instanceof Error ? cause.message : 'upload failed'); });
      router.replace({ pathname: '/visitor-invitation/[id]', params: { id: invitation.id, ...(notice && { notice }) } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not invite the visitor. Try again.');
      setBusy(false);
    }
  }

  return <Frame header={<Header title="Invite Visitor" />} footer={<>{error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Button label={busy ? 'Inviting…' : 'Invite Visitor'} icon="qr-code-outline" disabled={busy || !apiConfigured} onPress={() => void createPass()} /></>}>
    <Segments labels={['One-time', 'Frequent']} active={mode} onChange={choose} />
    <Text style={s.small}>{frequent ? 'A reusable QR code for someone who comes often. Lasts 30 days.' : 'A single-entry QR code for your active flat.'}</Text>
    <Field label="Visitor Name" value={values.name} onChangeText={value => update('name', value)} autoCapitalize="words" maxLength={80} onBlur={() => touch('name')} />
    {feedback('name')}
    <View style={r.phoneRow}>
      <View style={r.phoneCode}><Field label="Code" value={values.code} onChangeText={value => update('code', value)} keyboardType="phone-pad" maxLength={4} onBlur={() => touch('phone')} /></View>
      <View style={s.grow}><Field label="Mobile Number" value={values.phone} onChangeText={value => update('phone', value)} keyboardType="phone-pad" maxLength={20} onBlur={() => touch('phone')} /></View>
    </View>
    {feedback('phone')}
    <Text style={s.label}>Visitor Type</Text>
    <Segments labels={frequent ? guestTypes : oneTimeTypes} active={type} onChange={setType} wrap />
    <Field label={frequent ? 'Purpose (optional)' : 'Purpose'} value={values.purpose} onChangeText={value => update('purpose', value)} maxLength={120} onBlur={() => touch('purpose')} />
    {feedback('purpose')}
    <PickerField mode="date" label="Expected Date" placeholder="Select a date" value={values.date} onChange={value => { update('date', value); touch('date'); }} onBlur={() => touch('date')} />
    {feedback('date')}
    <PickerField mode="time" label="Expected Arrival Time" placeholder="Select a time" value={values.time} onChange={value => { update('time', value); touch('time'); }} onBlur={() => touch('time')} />
    {feedback('time')}
    {!frequent && <>
      <PickerField mode="time" label="Departure Time (optional)" placeholder="Select a time" value={values.leaveTime} onChange={value => { update('leaveTime', value); touch('leave'); }} onBlur={() => touch('leave')} />
      <PickerField mode="date" label="Departure Date (if not the same day)" placeholder="Same day" value={values.leaveDate} onChange={value => { update('leaveDate', value); touch('leave'); }} onBlur={() => touch('leave')} />
      {feedback('leave')}
      {values.leaveTime || values.leaveDate ? <Button label="Clear Departure" variant="ghost" onPress={() => { update('leaveTime', ''); update('leaveDate', ''); }} /> : null}
      <Field label="Number of Visitors" value={values.count} onChangeText={value => update('count', value.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={2} onBlur={() => touch('count')} />
      {feedback('count')}
    </>}
    <Field label="Vehicle Number (optional)" value={values.vehicle} onChangeText={value => update('vehicle', value)} autoCapitalize="characters" maxLength={16} onBlur={() => touch('vehicle')} />
    {feedback('vehicle')}
    {!frequent && <>
      <Field label="Company (optional)" value={values.company} onChangeText={value => update('company', value)} maxLength={80} />
      <Field label="Instructions for the Gate (optional)" value={values.instructions} onChangeText={value => update('instructions', value.replace(/[\r\n]+/g, ' '))} multiline maxLength={300} />
    </>}
    <GuestPhotoField uri={photo} onChange={setPhoto} />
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

const categoryFor = { Guest: 'Guest', Family: 'Family', Friend: 'Friend', Delivery: 'Delivery', 'Cab Driver': 'Cab', 'Daily Help': 'Domestic staff',
  'Service Provider': 'Service provider', Other: 'Other' };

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
export function PickerField({ mode, label, placeholder, value, onChange, onBlur = () => {}, past = false }) {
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
        minimumDate={mode === 'date' && !past ? new Date() : undefined} maximumDate={past ? new Date() : undefined} is24Hour={false} onChange={picked} />
      {Platform.OS === 'ios' && <Button label="Done" variant="outline" onPress={() => {
        if (!value) onChange(mode === 'date' ? toDateValue(pickerDate(mode, value)) : toTimeValue(pickerDate(mode, value)));
        close();
      }} />}
    </View>}
  </View>;
}

export function ResidentProfileLinks() {
  const { data } = useResidentDashboard();
  const session = useSession();
  // Only decides what is shown: the server checks the role for every settings request.
  const canManageSociety = data?.nextAction === 'DASHBOARD' && data.canManageSociety === true;
  return <>
    <Row title="Switch Society" icon="swap-horizontal-outline" onPress={() => router.push('/switch-society')} />
    {canManageSociety && <Row title="Society Settings" subtitle={data.society.name} icon="settings-outline" onPress={() => router.push('/resident/settings')} />}
    <Row title="Login & Security" icon="shield-checkmark-outline" onPress={() => router.push('/security')} />
    <Row title="Family Members" icon="people-outline" onPress={() => router.push('/resident/family')} />
    <Row title="My Vehicles" icon="car-outline" onPress={() => router.push('/resident/vehicles')} />
    <Row title="Help & Support" icon="headset-outline" onPress={() => router.push('/resident/helpdesk')} />
    {session && <Row title="Delete Account" subtitle="Ask for your account to be deleted" icon="trash-outline" onPress={() => router.push('/resident/delete-account')} />}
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
  phoneRow: { flexDirection: 'row', gap: 10 },
  phoneCode: { width: 84 },
  pickerText: { textAlignVertical: 'center', paddingVertical: 14 },
  pickerSheet: { marginTop: 8, padding: 8, borderRadius: 16, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line },
});
