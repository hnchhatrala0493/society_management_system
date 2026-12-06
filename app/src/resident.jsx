import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Artwork } from './onboarding/Artwork';
import { gradients } from './theme';
import { Button, Field, Frame, Glyph, Header, Icon, Row, color, s } from './ui';
import { dateKey, useVisits } from './visits';
import { apiConfigured, useSession } from './services/api';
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
  if (action === 'COMPLETE_PROFILE') return <Redirect href="/profile" />;
  if (action === 'PENDING_APPROVAL' || action === 'SELECT_SOCIETY') return <Redirect href="/connect-society" />;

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
  const [touched, setTouched] = useState({});
  const visitDate = /^\d{4}-\d{2}-\d{2}$/.test(values.date) ? new Date(values.date + 'T12:00:00') : null;
  const validDate = visitDate && Number.isFinite(visitDate.getTime()) && dateKey(visitDate) === values.date && values.date >= dateKey(new Date());
  const errors = { name: values.name.trim() ? '' : 'Enter the visitor?s name.', phone: /^\+?[\d ()-]+$/.test(values.phone.trim()) && values.phone.replace(/\D/g, '').length >= 7 && values.phone.replace(/\D/g, '').length <= 15 ? '' : 'Enter a valid mobile number.', date: validDate ? '' : 'Enter today or a future date in YYYY-MM-DD format.', time: /^([01]\d|2[0-3]):[0-5]\d$/.test(values.time) ? '' : 'Enter a time from 00:00 to 23:59.' };
  function touch(key) { setTouched(current => ({ ...current, [key]: true })); }
  function feedback(key) { return touched[key] && errors[key] ? <Text accessibilityRole="alert" style={s.error}>{errors[key]}</Text> : null; }
  function update(key, value) { setValues(current => ({ ...current, [key]: value })); }

  return <Frame header={<Header title="Add Visitor" />} footer={<Button label="Create Visitor Pass" icon="qr-code-outline" disabled onPress={() => {}} />}>
    <Segments labels={['One-time', 'Frequent']} active={mode} onChange={setMode} />
    <View style={s.card}>
      <View style={s.between}><Glyph name="business-outline" /><View style={s.grow}><Text style={s.label}>Society and flat</Text><Text style={s.small}>An authorized flat is required to issue a visitor pass.</Text></View></View>
    </View>
    <Field label="Visitor Name" value={values.name} onChangeText={value => update('name', value)} autoCapitalize="words" maxLength={100} onBlur={() => touch('name')} />
    {feedback('name')}
    <Field label="Mobile Number" value={values.phone} onChangeText={value => update('phone', value)} keyboardType="phone-pad" maxLength={24} onBlur={() => touch('phone')} />
    {feedback('phone')}
    <Text style={s.label}>Visitor Type</Text>
    <Segments labels={guestTypes} active={type} onChange={setType} wrap />
    <Field label="Visit Date" placeholder="YYYY-MM-DD" value={values.date} onChangeText={value => update('date', value)} maxLength={10} onBlur={() => touch('date')} action={<View style={r.fieldIcon}><Icon name="calendar-outline" size={18} /></View>} />
    {feedback('date')}
    <Field label="Visit Time" placeholder="HH:MM (24-hour)" value={values.time} onChangeText={value => update('time', value)} maxLength={5} onBlur={() => touch('time')} action={<View style={r.fieldIcon}><Icon name="time-outline" size={18} /></View>} />
    {feedback('time')}
    <Field label="Vehicle Number (optional)" value={values.vehicle} onChangeText={value => update('vehicle', value)} autoCapitalize="characters" maxLength={20} />
    <Field label="Add Note (optional)" value={values.note} onChangeText={value => update('note', value)} multiline maxLength={500} />
  </Frame>;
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
});
