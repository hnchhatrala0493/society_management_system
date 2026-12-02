import { LinearGradient } from 'expo-linear-gradient';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Link, router, useLocalSearchParams, useNavigation } from 'expo-router';
import createQrCode from 'qrcode-generator';
import { useMemo, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, RefreshControl, Share, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn, useReducedMotion } from 'react-native-reanimated';
import { ResidentProfileLinks } from './resident';
import { useOtpLogin } from './hooks/useOtpLogin';
import { apiConfigured, useSession } from './services/api';
import { ResidentProfile } from './components/dashboard/ResidentProfile';
import { VisitArtwork } from './VisitArtwork';
import { gradients } from './theme';
import { Artwork, MyEgateBrand } from './onboarding/Artwork';
import { Details } from './registration';
import { Badge, Button, Field, Frame, Glyph, Header, Icon, Row, color, s } from './ui';
import { companies, dateKey, dateLabel, isActivePass, useVisits } from './visits';

export function Login() {
  const navigation = useNavigation();
  const { setDemoSignedIn } = useVisits();
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('+91');
  const [showCountries, setShowCountries] = useState(false);
  const otp = useOtpLogin(guard => router.dismissTo(guard ? '/guard' : '/home'));
  const { error, setError } = otp;
  function requestOtp() {
    void otp.send(country, phone.trim());
  }
  function openDemo() {
    setDemoSignedIn(true);
    router.dismissTo('/home');
  }

  return <Frame header={<Header title="" back={navigation.canGoBack()} />} contentStyle={v.login}>
    <LinearGradient colors={gradients.soft} style={v.loginHero}>
      <MyEgateBrand compact />
      <Text accessibilityRole="header" style={s.heading}>Welcome Back!</Text>
      <Text style={s.body}>Enter your mobile number to receive a one-time code.</Text>
    </LinearGradient>
    {!otp.challenge && <Field label="Mobile Number" keyboardType="phone-pad" autoComplete="tel-national" placeholder="Enter Mobile Number.." value={phone} onChangeText={(value) => { setPhone(value); setError(''); }} prefix={<Pressable accessibilityRole="button" accessibilityLabel={`Country code ${country}`} accessibilityState={{ expanded: showCountries }} onPress={() => setShowCountries(!showCountries)} style={v.country}><Text style={s.link}>{country}</Text><Icon name="chevron-down" size={15} /></Pressable>} />}
    {!otp.challenge && showCountries && <View style={s.card}>{[['India', '+91'], ['United Kingdom', '+44'], ['United States / Canada', '+1'], ['United Arab Emirates', '+971']].map(([label, code]) => <Row key={code} title={label} subtitle={code} selected={country === code} onPress={() => { setCountry(code); setShowCountries(false); setError(''); }} />)}</View>}
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    {otp.challenge ? <>
      <Text style={s.body}>Code sent to {otp.challenge.maskedMobileNumber}</Text>
      <Field label="One-time code" keyboardType="number-pad" autoComplete="sms-otp" maxLength={6} value={otp.code} onChangeText={otp.setCode} />
      <Button label={otp.busy ? 'Please wait' : 'Verify OTP'} disabled={otp.busy || !/^\d{6}$/.test(otp.code)} onPress={() => void otp.verify()} />
      <Button label={otp.remaining ? 'Resend in ' + otp.remaining + 's' : 'Resend OTP'} variant="outline" disabled={otp.busy || otp.remaining > 0} onPress={() => void otp.resend()} />
      <Button label="Change Mobile Number" variant="outline" disabled={otp.busy} onPress={otp.reset} />
    </> : <Button label={otp.busy ? 'Sending' : 'Send OTP'} disabled={otp.busy || !phone.trim()} onPress={requestOtp} />}
    {!apiConfigured && <Button label="Continue with Demo" variant="outline" onPress={openDemo} />}
  </Frame>;
}

export function Home() {
  const { profile, visits, startDraft, readAlerts } = useVisits();
  const now = new Date();
  const today = dateKey(now);
  const unread = visits.filter(visit => notificationStatuses.includes(visit.status) && !readAlerts.includes(visit.id)).length;
  const greeting = now.getHours() < 12 ? 'Good Morning' : now.getHours() < 18 ? 'Good Afternoon' : 'Good Evening';
  const next = visits.filter((visit) => isActivePass(visit)).sort((a, b) => a.date.localeCompare(b.date))[0];
  /** @param {Parameters<typeof startDraft>[0]} [previous] */
  const newVisit = (previous) => { startDraft(previous); router.push('/company'); };

  function contactHost() {
    if (next) Alert.alert(next.host, 'Host contact details are unavailable in this demo.');
    else router.push('/my-visits');
  }

  /** @type {[string, string, string, string, () => void][]} */
  const actions = [
    ['New Visit', 'person-add-outline', color.primary, color.tint, () => newVisit()],
    ['Scan Entry', 'scan-outline', '#087643', '#e9f8ee', () => router.push('/invite')],
    ['Visit Again', 'repeat-outline', '#087d74', '#e7f8f5', () => newVisit(next || visits[0])],
    ['Contact Host', 'call-outline', '#7140cf', '#f3edff', contactHost],
  ];

  return <Frame screen="/home">
    <View style={v.homeHero}>
      <View pointerEvents="none" style={v.homeArtwork}><Artwork scene="splash" /></View>
      <View style={s.grow}><Text style={s.body}>{greeting},</Text><Text accessibilityRole="header" style={s.heading}>{profile.name}</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'} onPress={() => router.push('/notifications')}>
        <Glyph name="notifications-outline" />
        {unread > 0 && <Text style={v.unreadBadge}>{unread > 9 ? '9+' : unread}</Text>}
      </Pressable>
    </View>
    <LinearGradient colors={gradients.visit} style={s.card}>
      <View style={s.between}><Text style={v.eyebrow}>NEXT VISIT</Text>{next && <Badge status={next.status} />}</View>
      {next ? <>
        <Text style={s.small}>{next.date === today ? 'Today, ' : ''}{dateLabel(next.date)}</Text>
        <Text style={v.time}>{next.time.split(' ')[0]} <Text style={s.label}>{next.time.split(' ')[1]}</Text></Text>
        <Text style={s.section}>{next.company}</Text>
        <Text style={s.body}>Meeting with {next.host}</Text>
        <Button variant="outline" label="View QR Pass" icon="qr-code-outline" onPress={() => router.push({ pathname: '/pass', params: { id: next.id } })} />
      </> : <Text style={s.body}>No approved visits are scheduled.</Text>}
    </LinearGradient>
    <View style={s.between}><Text style={s.section}>Quick Actions</Text><Link href="/my-visits" style={s.link}>See All Visits</Link></View>
    <View style={v.actions}>{actions.map(([label, icon, tint, background, onPress]) => <Pressable accessibilityRole="button" key={label} onPress={onPress} style={v.quick}><Glyph name={icon} tint={tint} background={background} size={44} /><Text style={v.quickLabel}>{label}</Text></Pressable>)}</View>
    <Text style={s.section}>Visit Summary</Text>
    <View style={v.stats}>{['Pending', 'Approved', 'Completed', 'Rejected'].map((status) => <View key={status} style={[s.card, v.stat]}>
      <Badge status={status} /><Text style={s.heading}>{String(visits.filter((visit) => visit.status === status).length).padStart(2, '0')}</Text>
    </View>)}</View>
  </Frame>;
}

const filters = { All: [], Upcoming: ['Pending', 'Approved'], Completed: ['Completed'], Cancelled: ['Rejected', 'Cancelled'] };

export function MyVisits() {
  const { visits, ready, storageError, startDraft, refreshVisits } = useVisits();
  const [filter, setFilter] = useState('All');
  const [limit, setLimit] = useState(12);
  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    try { await refreshVisits(); } finally { setRefreshing(false); }
  }
  const list = filter === 'All' ? visits : visits.filter((visit) => filters[filter].includes(visit.status) && (filter !== 'Upcoming' || visit.date >= dateKey(new Date())));
  return <Frame header={<Header title="My Visits" back={false} />} screen="/my-visits" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={color.primary} />} >
    <View style={v.actions}>{Object.keys(filters).map((item) => <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: item === filter }} onPress={() => { setFilter(item); setLimit(12); }} style={[v.filter, item === filter && { borderColor: color.primary }]}><Text style={item === filter ? s.link : s.small}>{item}</Text></Pressable>)}</View>
    {storageError && <Text style={s.error}>Local visit storage is temporarily unavailable.</Text>}
    {ready ? list.slice(0, limit).map((visit) => {
      const company = companies.find(([name]) => name === visit.company);
      return <Pressable accessibilityRole="button" style={s.card} key={visit.id} onPress={() => router.push({ pathname: '/pass', params: { id: visit.id } })}>
        <View style={s.between}>
          <Glyph name={company?.[2] || 'business-outline'} tint={company?.[3]} size={41} />
          <View style={s.grow}><Text style={s.label}>{visit.company}</Text><Text style={s.small}>{visit.host}</Text></View>
          <Icon name="chevron-forward" size={17} tint={color.muted} />
        </View>
        <View style={s.between}><Text style={s.small}>{dateLabel(visit.date)}, {visit.time}</Text><Badge status={visit.status} /></View>
      </Pressable>;
    }) : <Text style={s.body}>Loading visits…</Text>}
    {ready && list.length > limit && <Button label="Show More Visits" variant="outline" onPress={() => setLimit(limit + 12)} />}
    {ready && !list.length && <View style={s.card}><VisitArtwork /><Text style={s.body}>No {filter === 'All' ? '' : filter.toLowerCase() + ' '}visits to show.</Text><Button label="Create a Visit" variant="outline" onPress={() => { startDraft(); router.push('/company'); }} /></View>}
  </Frame>;
}

function QrCode({ value }) {
  const matrix = useMemo(() => {
    const qr = createQrCode(0, 'M');
    qr.addData(value);
    qr.make();
    return Array.from({ length: qr.getModuleCount() }, (_, row) => Array.from({ length: qr.getModuleCount() }, (_, col) => qr.isDark(row, col)));
  }, [value]);
  const pixel = Math.floor(194 / matrix.length);
  return <View accessibilityLabel="Visit pass QR code" accessible style={{ padding: pixel * 4, backgroundColor: '#fff' }}>{matrix.map((row, y) => <View key={y} style={{ flexDirection: 'row' }}>{row.map((dark, x) => <View key={x} style={{ width: pixel, height: pixel, backgroundColor: dark ? '#111' : '#fff' }} />)}</View>)}</View>;
}

export function VisitDetails() {
  const { id } = useLocalSearchParams();
  const { visits, ready } = useVisits();
  const visit = visits.find((item) => item.id === id);
  if (!visit) return <Frame header={<Header title="Visit Details" />}><Text style={s.body}>{ready ? 'This visit could not be found.' : 'Loading visit…'}</Text></Frame>;
  const approved = isActivePass(visit);
  const expired = visit.status === 'Approved' && !approved;
  const passValue = 'visitpro:' + visit.id;

  const message = `MyEgate pass ${visit.id}\n${visit.company} · ${dateLabel(visit.date)} at ${visit.time}\n${passValue}`;
  async function share() {
    try {
      if (Platform.OS === 'web') {
        if (globalThis.navigator?.share) await globalThis.navigator.share({ text: message });
        else if (globalThis.navigator?.clipboard) { await globalThis.navigator.clipboard.writeText(message); Alert.alert('Pass copied'); }
        else Alert.alert('Pass code', passValue);
      } else await Share.share({ message });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'AbortError') Alert.alert('Could not share the pass', passValue);
    }
  }

  return <Frame header={<Header title={approved ? 'QR Pass' : 'Visit Details'} />} footer={approved && <Button label="Share Pass Code" icon="share-social-outline" onPress={share} />}>
    <View style={s.card}>
      <View style={v.center}><Badge status={expired ? 'Expired' : visit.status} /><Text style={s.heading}>{visit.name}</Text><Text style={s.body}>Visiting {visit.host}</Text>{approved && <QrCode value={passValue} />}{expired && <Text style={s.body}>This visit pass has expired.</Text>}</View>
      <Details rows={[
        ['Company', visit.company], ['Date & Time', dateLabel(visit.date) + ', ' + visit.time],
        ...(approved ? [['Gate', 'Main Gate'], ['Pass ID', visit.id]] : [['Purpose', visit.purpose], ['People', visit.people], ['Request ID', visit.id]]),
      ]} />
    </View>
  </Frame>;
}

export function Submitted() {
  const { startDraft } = useVisits();
  const reducedMotion = useReducedMotion();
  return <Frame contentStyle={v.success} footer={<><Button label="Go to My Visits" onPress={() => router.dismissTo('/my-visits')} /><Button label="Create Another Visit" variant="outline" onPress={() => { startDraft(); router.replace('/company'); }} /></>}>
    <Animated.View entering={reducedMotion ? undefined : ZoomIn.duration(340)} ><VisitArtwork success /></Animated.View>
    <Text accessibilityRole="header" style={[s.heading, { textAlign: 'center' }]}>Visit Request Submitted!</Text>
    <Text style={[s.body, { textAlign: 'center' }]}>Your visit request was saved on this device. You can find it in My Visits with a Pending status.</Text>
  </Frame>;
}

const notificationStatuses = ['Approved', 'Pending', 'Rejected', 'Cancelled'];
const notificationIcons = { Approved: 'checkmark-circle-outline', Pending: 'time-outline', Rejected: 'close-circle-outline', Cancelled: 'ban-outline' };
const notificationTints = { Approved: '#087B48', Pending: '#A45308', Rejected: '#B42335', Cancelled: color.muted };

function LoadingCards({ label }) {
  const reducedMotion = useReducedMotion();
  return <View accessibilityLabel={label} accessibilityRole="progressbar" style={{ gap: 12 }}>
    {[0, 1, 2].map(index => <Animated.View key={index} entering={reducedMotion ? undefined : FadeIn.duration(240).delay(index * 45)} style={[s.card, v.skeleton]}><View style={v.skeletonLine} /><View style={[v.skeletonLine, { width: '44%' }]} /></Animated.View>)}
  </View>;
}

export function Notifications() {
  const { visits, ready, storageError, readAlerts, markAlertRead } = useVisits();
  const [filter, setFilter] = useState('All');
  const items = filter === 'System' ? [] : visits.filter(visit => notificationStatuses.includes(visit.status));
  return <Frame screen="/notifications" header={<Header title="Notifications" back={false} />}>
    <View style={v.actions}>{['All', 'Visit', 'System'].map(item => <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: item === filter }} onPress={() => setFilter(item)} style={[v.filter, item === filter && { borderColor: color.primary }]}><Text style={item === filter ? s.link : s.small}>{item}</Text></Pressable>)}</View>
    {storageError && <Text accessibilityRole="alert" style={s.error}>Notifications could not be loaded from local storage.</Text>}
    {!ready && <LoadingCards label="Loading notifications" />}
    {ready && !items.length && <View style={s.card}><Glyph name="notifications-off-outline" size={56} /><Text style={s.section}>No notifications</Text><Text style={s.body}>{filter === 'System' ? 'There are no system announcements.' : 'Visit updates will appear here.'}</Text></View>}
    {ready && items.map(visit => <Row key={visit.id} title={`Visit ${visit.status.toLowerCase()}`} subtitle={visit.company + ' ? Visit on ' + dateLabel(visit.date)} icon={notificationIcons[visit.status]} tint={notificationTints[visit.status]} end={readAlerts.includes(visit.id) ? undefined : <View style={v.unreadDot} accessible accessibilityLabel="Unread" />} onPress={() => { markAlertRead(visit.id); router.push({ pathname: '/pass', params: { id: visit.id } }); }} />)}
  </Frame>;
}

export function Profile() {
  return useSession() ? <ResidentProfile><ResidentProfileLinks /></ResidentProfile> : <DemoProfile />;
}

function DemoProfile() {
  const { profile, setProfile, setDemoSignedIn } = useVisits();
  const [edited, setEdited] = useState(profile);
  const [saved, setSaved] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  return <Frame screen="/profile" header={<Header title="Profile" back={false} />}>
    <LinearGradient colors={gradients.soft} style={v.loginHero}><Glyph name="person-outline" size={72} /><Text style={s.heading}>{profile.name || 'My profile'}</Text><Text style={s.small}>Society and flat membership unavailable</Text>{profile.email ? <Text style={s.body}>{profile.email}</Text> : null}</LinearGradient>
    {(/** @type {const} */ ([['name', 'Full Name', 'default'], ['email', 'Email Address', 'email-address'], ['phone', 'Mobile Number', 'phone-pad']])).map(([key, label, keyboardType]) => <Field key={key} label={label} keyboardType={keyboardType} value={edited[key]} onChangeText={(value) => { setEdited((current) => ({ ...current, [key]: value })); setSaved(false); }} />)}
    {saved && <Text accessibilityRole="alert" style={s.body}>Profile updated for this session.</Text>}
    <Button label="Save Profile" disabled={!edited.name.trim()} onPress={() => { setProfile({ ...edited, name: edited.name.trim() }); setSaved(true); }} />
    <ResidentProfileLinks />
    <Button label="Log Out" variant="danger" icon="log-out-outline" onPress={() => setConfirmLogout(true)} />
    <Modal transparent animationType="none" visible={confirmLogout} onRequestClose={() => setConfirmLogout(false)}>
      <View style={v.modalOverlay}>
        <View accessibilityViewIsModal style={[s.card, v.dialog]}>
          <Text accessibilityRole="header" style={s.section}>Log out of MyEgate?</Text>
          <Text style={s.body}>You can sign back in from the login screen.</Text>
          <Button label="Stay Signed In" variant="outline" onPress={() => setConfirmLogout(false)} />
          <Button label="Confirm Logout" variant="danger" onPress={() => { setConfirmLogout(false); setDemoSignedIn(false); router.dismissTo('/login'); }} />
        </View>
      </View>
    </Modal>
  </Frame>;
}

export function Invite() {
  const { visits } = useVisits();
  const [permission, requestPermission] = useCameraPermissions();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const locked = useRef(false);

  function openCode(value) {
    const id = value.trim().replace(/^visitpro:/i, '');
    const visit = visits.find((item) => item.id === id && isActivePass(item));
    if (visit) router.replace({ pathname: '/pass', params: { id } });
    else setError('No approved demo visit matches this code.');
  }

  async function scan() {
    setError('');
    try {
      const result = permission?.granted ? permission : await requestPermission();
      if (result.granted) { locked.current = false; setScanning(true); }
      else setError('Camera access is unavailable. Enter the pass code below.');
    } catch {
      setError('The camera could not be opened. Enter the pass code below.');
    }
  }

  return <Frame header={<Header title="Scan Entry" />}>
    {scanning ? <>
      <CameraView style={v.camera} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => {
        if (locked.current) return;
        locked.current = true;
        setScanning(false);
        setCode(data);
        openCode(data);
      }} onMountError={() => { setScanning(false); setError('The camera could not be opened. Enter the pass code below.'); }} />
      <Button label="Stop Scanning" variant="outline" onPress={() => setScanning(false)} />
    </> : <Button label="Open Camera" icon="scan-outline" onPress={scan} />}
    <Field label="Pass Code" placeholder="VISIT-DEMO-001" value={code} onChangeText={(value) => { setCode(value); setError(''); }} autoCapitalize="none" />
    <Button label="Find Visit" variant="outline" disabled={!code.trim()} onPress={() => openCode(code)} />
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </Frame>;
}

const v = StyleSheet.create({
  country: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 },
  login: { gap: 17, paddingHorizontal: 20 },
  loginHero: { padding: 22, borderRadius: 20, alignItems: 'center', gap: 12 },
  homeHero: { minHeight: 98, borderRadius: 20, padding: 15, alignItems: 'center', flexDirection: 'row', gap: 8, backgroundColor: '#E9F2FF', overflow: 'hidden' },
  homeArtwork: { position: 'absolute', right: 45, bottom: -5, width: 148, height: 90, opacity: 0.22 },
  unreadBadge: { position: 'absolute', top: -4, right: -4, backgroundColor: '#B42335', color: '#fff', borderRadius: 12, minWidth: 18, paddingHorizontal: 4, fontSize: 10, lineHeight: 18, textAlign: 'center', overflow: 'hidden' },
  unreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: color.primary },
  stats: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  stat: { width: '48.5%' },
  skeleton: { gap: 10, minHeight: 76 },
  skeletonLine: { width: '68%', height: 12, borderRadius: 6, backgroundColor: '#E6EDF9' },
  modalOverlay: { flex: 1, backgroundColor: '#08153880', padding: 20, justifyContent: 'center', alignItems: 'center' },
  dialog: { width: '100%', maxWidth: 390 },

  center: { alignItems: 'center', gap: 10, marginBottom: 10 },
  eyebrow: { color: color.primary, letterSpacing: 0.65, fontWeight: '800', fontSize: 12 },
  time: { fontSize: 34, fontWeight: '800', letterSpacing: -0.5, color: color.ink },
  actions: { flexDirection: 'row', gap: 8 },
  quick: { flex: 1, alignItems: 'center', gap: 8, paddingVertical: 8, justifyContent: 'flex-start', backgroundColor: '#FFFFFF', borderRadius: 14 },
  quickLabel: { textAlign: 'center', color: color.ink, fontSize: 11, fontWeight: '600' },
  filter: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderBottomWidth: 2, borderColor: 'transparent' },
  success: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 43 },
  camera: { height: 300, borderRadius: 15, overflow: 'hidden' },
});
