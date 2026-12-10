import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { flats, samples, transition, visitStatus, type Category, type Dashboard, type Status, type Visit } from './model';
import { languageOptions, translator, useGuardPreferences } from './preferences';
import { Details, Entry, Scanner, VisitorCard, VisitorList, type Draft } from './operations';
import { GuardBadge, GuardButton, GuardCard, GuardConfirm, GuardEmpty, GuardField, GuardHeader, GuardHero, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle, guardStyles, useGuardPalette, type IconName } from './ui';
import { getTimeBasedGreeting } from '../utils/getTimeBasedGreeting';
import { GuestCheckout } from './guest-checkout';
import { GuestEntry } from './guest-entry';
import { GuestActivity, GuestButtons, GuestSummary } from './guest-home';
import { GuestStatus } from './guest-status';
import { LiveGateVisits } from './live-visits';
import { LiveDailyHelp } from './live-daily-help';
import { LiveExpected, LiveScanner } from './live-scanner';
import { clearOpenedAlert, useOpenedAlert } from '../push';
import { LiveAttendance, LiveHandover, LiveIncidents, LiveNotifications, LiveParcels, LiveProfile, LiveShift } from './live-operations';
import { LiveEvents } from './live-events';
import { LiveVehicles } from './live-vehicles';
import { LiveReports } from './live-reports';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { LiveOverstay, OverstayCard } from './live-overstay';
import { VisitorTimeline } from './visitor-timeline';
import { GuardMaintenanceCard, MAINTENANCE_SCREENS, type GuardMaintenance } from './maintenance';

const tabs = [
  ['Home', 'home-outline'], ['Visitors', 'people-outline'], ['Scan QR', 'qr-code-outline'], ['History', 'time-outline'], ['More', 'grid-outline'],
] as const satisfies readonly [string, IconName][];
type Screen = (typeof tabs)[number][0] | 'New visitor' | 'Visitor details' | 'Visitor exit' | 'Expected visitors' | 'My Shift' |
  'Attendance' | 'Shift Handover' | 'Incident Report' | 'Gate Reports' | 'Flat Directory' | 'Notifications' | 'My Profile' | 'Settings' | 'Help & Support' | 'About' | 'AI Guard Assistant' | 'Parcels' | 'Event Entry' | 'Overstay Visitors' | 'Visitor Timeline';
type MenuItem = [Screen, Category | 'All'];
const quick: { title: string; screen: Screen; icon: IconName; tint: string; category?: Category }[] = [
  { title: 'New Guest Entry', screen: 'New visitor', icon: 'person-add-outline', tint: '#DCEFFF', category: 'Guest' },
  { title: 'Scan QR Pass', screen: 'Scan QR', icon: 'scan-outline', tint: '#D9F7ED' },
  { title: 'Delivery Entry', screen: 'New visitor', icon: 'cube-outline', tint: '#FFF0D5', category: 'Delivery' },
  { title: 'Cab Entry', screen: 'New visitor', icon: 'car-outline', tint: '#EAE5FC', category: 'Cab' },
  { title: 'Domestic Staff', screen: 'New visitor', icon: 'id-card-outline', tint: '#FBE3EA', category: 'Domestic staff' },
  { title: 'Service Provider', screen: 'New visitor', icon: 'construct-outline', tint: '#DCEFFF', category: 'Service provider' },
  { title: 'Vehicle Entry', screen: 'New visitor', icon: 'car-sport-outline', tint: '#D9F7ED', category: 'Vehicle' },
  { title: 'Guest Check-out', screen: 'Visitor exit', icon: 'exit-outline', tint: '#FFF0D5' },
];
const operational: Screen[] = ['Visitors', 'Expected visitors', 'Scan QR', 'History', 'New visitor', 'Visitor details', 'Visitor exit', 'Attendance', 'Shift Handover', 'Incident Report', 'Gate Reports', 'Flat Directory', 'Notifications', 'Event Entry', 'Overstay Visitors', 'Visitor Timeline'];
const format = (date: number | string, timezone?: string | null) => {
  const value = new Date(date);
  try { return value.toLocaleString(undefined, { timeZone: timezone || undefined }); }
  catch { return value.toLocaleString(); }
};

function Navigation({ selected, onSelect, t }: { selected: Screen; onSelect: (value: Screen) => void; t: (value: string) => string }) {
  const c = useGuardPalette();
  return <View style={[guardStyles.centered, { flexDirection: 'row', borderTopWidth: 1, borderColor: c.line, backgroundColor: c.surface }]}>
    {tabs.map(([name, icon]) => <Pressable key={name} accessibilityLabel={t(name)} accessibilityRole="tab" accessibilityState={{ selected: selected === name }}
      onPress={() => onSelect(name)} style={{ flex: 1, minHeight: 56, paddingVertical: 3, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
      <View style={{ borderRadius: 11, backgroundColor: name === 'Scan QR' ? '#0B315E' : name === selected ? c.tint : c.surface, paddingVertical: 4, paddingHorizontal: 8 }}>
        <Ionicons name={icon} size={21} color={name === 'Scan QR' ? 'white' : c.teal} /></View>
      <Text style={{ color: selected === name ? c.teal : c.text, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{t(name)}</Text>
    </Pressable>)}
  </View>;
}

function QuickActions({ onSelect }: { onSelect: (item: MenuItem) => void }) {
  const c = useGuardPalette();
  return <View style={[guardStyles.wrap, { justifyContent: 'space-between' }]}>{quick.map(item => <Pressable key={item.title} accessibilityRole="button" accessibilityLabel={item.title}
    onPress={() => onSelect([item.screen, item.category ?? 'All'])} style={({ pressed }) => [guardStyles.card,
      { width: '48%', minHeight: 94, justifyContent: 'space-between', backgroundColor: c.surface, borderColor: c.line, opacity: pressed ? .75 : 1 }]}>
    <View style={{ width: 35, height: 35, borderRadius: 10, backgroundColor: item.tint, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={item.icon} size={21} color="#0B315E" /></View>
    <Text style={{ color: c.text, fontSize: 15, fontWeight: '800' }}>{item.title}</Text>
  </Pressable>)}</View>;
}

type Note = { stamp: number; text: string };
function Notes({ handover, pending, inside, saved, onSave }: {
  handover: boolean; pending: number; inside: number; saved: Note[]; onSave: (value: Note) => void;
}) {
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const [kind, setKind] = useState('Safety');
  const [priority, setPriority] = useState('Routine');
  const [error, setError] = useState(false);
  return <><GuardCard>
    {handover ? <GuardText>{pending} pending · {inside} inside</GuardText> : <>
      <GuardText muted>For emergencies follow the instructions authorized by your society.</GuardText>
      <View style={guardStyles.wrap}>{['Safety', 'Access', 'Property'].map(value => <GuardButton key={value} label={value} secondary selected={value === kind} onPress={() => setKind(value)} />)}</View>
      <GuardField label="Location" value={location} maxLength={100} onChangeText={setLocation} />
      <View style={guardStyles.wrap}>{['Routine', 'High', 'Urgent'].map(value => <GuardButton key={value} label={value} secondary selected={value === priority} onPress={() => setPriority(value)} />)}</View></>}
    <GuardField label={handover ? 'Handover note' : 'Incident description'} value={note} maxLength={500} onChangeText={setNote} multiline />
    {!!error && <GuardNotice text="Complete the required details." error />}
    <GuardButton label={handover ? 'Confirm sample handover' : 'Save sample report'} onPress={() => {
      if (!note.trim() || (!handover && !location.trim())) { setError(true); return; }
      onSave({ stamp: Date.now(), text: handover ? note.trim() : kind + ' · ' + priority + ' · ' + location.trim() + ' · ' + note.trim() });
      setError(false); setNote(''); setLocation('');
    }} /></GuardCard>
    {saved.map(row => <GuardCard key={row.stamp}><GuardBadge label="Saved in this preview session" /><GuardText>{row.text}</GuardText><GuardText muted>{format(row.stamp)}</GuardText></GuardCard>)}</>;
}

export function GuardWorkspace({ dashboard, preview = false, error, busy, canSelect, onSelect, onRefresh, onChanged, onLogout, dutyNote, maintenance }: {
  dashboard?: Dashboard; preview?: boolean; error?: string; busy?: boolean; canSelect?: boolean; onSelect?: () => void; onRefresh?: () => void; onChanged?: () => void; onLogout: () => void;
  /** Server-provided on-duty summary (gate, shift end, countdown). */
  dutyNote?: string;
  /** Set while the society keeps the Guard App in maintenance: only the screens of MAINTENANCE_SCREENS open. */
  maintenance?: GuardMaintenance;
}) {
  const { preferences, save } = useGuardPreferences();
  const t = translator(preferences.language);
  const [[screen, category], setPage] = useState<MenuItem>(['Home', 'All']);
  const [visits, setVisits] = useState<Visit[]>(() => preview ? samples(Date.now()) : []);
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState('');
  const [entry, setEntry] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [duty, setDuty] = useState<'Off duty' | 'On duty' | 'On break'>('Off duty');
  const [shiftStart, setShiftStart] = useState<number>();
  const [history, setHistory] = useState<{ start: number; end: number }[]>([]);
  const [read, setRead] = useState<string[]>([]);
  const [notes, setNotes] = useState<{ handovers: Note[]; incidents: Note[] }>({ handovers: [], incidents: [] });
  const [directory, setDirectory] = useState('');
  /** Where Back from a visitor's details returns to (the dashboard, or the overstay list it was opened from). */
  const [origin, setOrigin] = useState<Screen>('Home');
  const sequence = useRef(0);
  const assignment = dashboard?.assignment;
  const pending = visits.filter(row => visitStatus(row, now) === 'Pending');
  const inside = visits.filter(row => row.status === 'Inside');
  const open = (next: Screen, kind: Category | 'All' = 'All') => setPage([next, kind]);
  function back() {
    if (screen === 'Visitor Timeline') open('Visitor details');
    else if (screen === 'Visitor details') { open(origin); setOrigin('Home'); }
    else open('Home');
  }
  useAndroidBack(() => {
    if (screen === 'Home') return false;
    back();
    return true;
  });
  function details(id: string, from: Screen = 'Home') { setSelected(id); setOrigin(from); open('Visitor details'); }
  // A tapped push notification opens its visitor, or the notification list.
  const alert = useOpenedAlert();
  useEffect(() => {
    if (!alert || preview) return;
    const show = setTimeout(() => {
      if (alert.visitorId) { setSelected(alert.visitorId); setOrigin('Home'); }
      setPage([alert.visitorId ? 'Visitor details' : 'Notifications', 'All']);
      clearOpenedAlert();
    }, 0);
    return () => clearTimeout(show);
  }, [alert, preview]);
  const current = visits.find(item => item.id === selected);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 10000); return () => clearInterval(timer); }, []);
  function add(value: Draft, pass = false) {
    if (!preview) return;
    const created = Date.now(), id = 'sample-' + ++sequence.current;
    setVisits(items => pass && items.some(item => item.pass) ? items :
      [{ ...value, id, created, status: pass ? 'Inside' : 'Pending', ...(pass && { entered: created, pass }) }, ...items]);
    setNow(created); details(id);
  }
  function change(status: Status) {
    if (!preview) return;
    const stamp = Date.now();
    setVisits(items => items.map(item => item.id === selected ? transition(item, status, stamp) : item));
    setNow(stamp);
  }
  function shift() {
    if (!preview) return;
    const stamp = Date.now();
    if (duty === 'Off duty') { setShiftStart(stamp); setDuty('On duty'); return; }
    if (shiftStart !== undefined) setHistory(items => [{ start: shiftStart, end: stamp }, ...items]);
    setShiftStart(undefined); setDuty('Off duty');
  }
  const logout = preview ? 'Exit preview' : t('Log out');
  const tz = assignment?.timezone;
  const blocked = !preview && operational.includes(screen);
  const stats = dashboard?.statistics;
  const modules = assignment?.enabledModules ?? [];
  const notice = maintenance ? <GuardMaintenanceCard maintenance={maintenance} timezone={tz} busy={busy} onRefresh={onRefresh} onOpen={next => open(next)} /> : null;
  // Signed-in guards always work against the Guard API; sample data exists only in the development preview.
  const liveScreen = (() => {
    if (preview || !dashboard) return undefined;
    if (maintenance && !(MAINTENANCE_SCREENS as readonly string[]).includes(screen)) return notice;
    const key = assignment?.id + screen + category;
    if (category === 'Domestic staff' && ['New visitor', 'Visitors'].includes(screen)) {
      return modules.includes('dailyHelp') ? <LiveDailyHelp key={key} /> : <GuardEmpty title="Daily help is not enabled" copy="Your society has not enabled domestic staff management." />;
    }
    if (category === 'Vehicle' && ['New visitor', 'Visitors'].includes(screen)) return <LiveVehicles key={key} />;
    if (['New visitor', 'Visitor exit', 'Visitor details'].includes(screen)) {
      if (!modules.includes('visitors')) return <GuardEmpty title="Visitor management is not enabled" copy="Your society has not enabled the visitor module." />;
      const another = () => { setEntry(count => count + 1); open('New visitor', screen === 'New visitor' ? category : 'All'); };
      if (screen === 'New visitor') return <GuestEntry key={key + entry} category={category} society={assignment?.societyName ?? ''} onDone={() => open('Home')} onNew={another} onChanged={onChanged} />;
      if (screen === 'Visitor exit') return <GuestCheckout key={key} onChanged={onChanged} />;
      return <GuestStatus key={key + selected} id={selected} gateId={assignment?.gateId} onClose={back} onNew={another} onChanged={onChanged}
        onTimeline={() => open('Visitor Timeline')} />;
    }
    if (screen === 'Visitor Timeline' || screen === 'Overstay Visitors') {
      if (!modules.includes('visitors')) return <GuardEmpty title="Visitor management is not enabled" copy="Your society has not enabled the visitor module." />;
      if (screen === 'Visitor Timeline') return <VisitorTimeline key={key + selected} id={selected} onBack={back} />;
      return <LiveOverstay key={key} onOpen={id => details(id, 'Overstay Visitors')} />;
    }
    const visitMode = ({ Visitors: 'all', History: 'history', 'Flat Directory': 'flats' } as const)[screen as 'Visitors' | 'History' | 'Flat Directory'];
    if (visitMode) {
      if (visitMode !== 'flats' && !modules.includes('visitors')) return <GuardEmpty title="Visitor management is not enabled" copy="Your society has not enabled the visitor module." />;
      return <LiveGateVisits key={key} mode={visitMode} category={category} onNew={() => open('New visitor', category)} />;
    }
    switch (screen) {
      case 'Scan QR': return <LiveScanner key={key} enabled={Boolean(assignment?.settings.qrVisitorPassEnabled) && modules.includes('visitors')} />;
      case 'Expected visitors': return modules.includes('visitors') && assignment?.settings.qrVisitorPassEnabled ? <LiveExpected key={key} onScan={() => open('Scan QR')} />
        : <GuardEmpty title="Visitor invitations are not enabled" copy="Your society has not enabled resident QR visitor passes." />;
      case 'My Shift': return <LiveShift key={key} onChanged={onChanged} />;
      case 'Attendance': return <LiveAttendance key={key} />;
      case 'Shift Handover': return <LiveHandover key={key} />;
      case 'Incident Report': return <LiveIncidents key={key} />;
      case 'Gate Reports': return <LiveReports key={key} />;
      case 'Notifications': return <LiveNotifications key={key} />;
      case 'My Profile': return <LiveProfile key={key} />;
      case 'Event Entry': return <LiveEvents key={key} />;
      case 'Parcels': return modules.includes('deliveries') ? <LiveParcels key={key} /> : <GuardEmpty title="Parcels are not enabled" copy="Your society has not enabled parcel management." />;
      default: return undefined;
    }
  })();
  const alertLabel = t('Notifications') + (preview && visits.some(item => !read.includes(item.id)) ? ' •' : '');
  return <GuardTheme theme={preferences.theme}>
    <GuardHeader title={t(screen === 'Home' ? 'Gate dashboard' : !preview && screen === 'New visitor' && !['Domestic staff', 'Vehicle'].includes(category) ? 'New Guest Entry' : !preview && screen === 'Visitor exit' ? 'Guest Check-out' : screen === 'Visitors' && category === 'Vehicle' ? 'Vehicles' : screen)} back={tabs.some(([label]) => screen === label) ? undefined : back}
      action={<GuardButton label={alertLabel} icon="notifications-outline" iconOnly secondary onPress={() => open('Notifications')} />} />
    <GuardScroll key={screen + category} refresh={onRefresh ? <RefreshControl refreshing={Boolean(busy)} onRefresh={onRefresh} /> : undefined}>
      {preview && <GuardNotice text="Development preview · Sample records only. Never use this workspace to authorize real entry." />}
      {!!error && <GuardNotice text={error} error />}
      {liveScreen ? liveScreen
        : blocked ? <GuardEmpty icon="lock-closed-outline" title="This workflow is not connected" copy="This action requires an enabled module and dedicated server authorization." /> : <>
        {screen === 'Home' && <>
          <GuardHero title={getTimeBasedGreeting(tz).text + ', ' + (dashboard?.profile.fullName || (preview ? 'Preview Guard' : 'Guard'))}
            copy={assignment ? assignment.societyName + ' · ' + assignment.gateName : 'Sample Society · Main Gate'}>
            <GuardBadge label={preview ? duty : t('On Duty')} tone={preview && duty === 'Off duty' ? 'neutral' : 'success'} />
          </GuardHero>
          {dutyNote && <GuardNotice text={dutyNote} />}
          {maintenance && notice}
          <GuardCard><GuardTitle>{t('My Shift')}</GuardTitle><GuardText muted>{format(now, tz)}</GuardText>
            {assignment && <GuardText>{format(assignment.startsAt, tz)} – {format(assignment.endsAt, tz)}</GuardText>}
            <View style={guardStyles.wrap}><GuardButton label={t('My Shift')} icon="time-outline" secondary onPress={() => open('My Shift')} />
              {preview && <GuardButton label={duty === 'Off duty' ? 'Start shift' : 'End shift'} onPress={shift} />}
              {canSelect && onSelect && <GuardButton label={t('Select assignment')} secondary onPress={onSelect} />}</View></GuardCard>
          <GuardTitle>{t('Today’s summary')}</GuardTitle>
          {preview ? <View style={[guardStyles.wrap, { justifyContent: 'space-between' }]}>{[
            [t('Visitors'), visits.length], [t('Pending approvals'), pending.length], [t('Inside'), inside.length],
            [t('Completed'), visits.filter(row => row.status === 'Completed').length], ['Deliveries', visits.filter(row => row.category === 'Delivery').length],
            ['Staff attendance', visits.filter(row => row.category === 'Domestic staff' && row.entered).length],
          ].map(([label, count]) => <View key={label} style={{ width: '31.6%' }}><GuardCard><Text style={{ color: '#526783', backgroundColor: '#E4F4F5', padding: 4, borderRadius: 5, fontSize: 12, fontWeight: '700' }}>{label}</Text><GuardTitle>{count}</GuardTitle></GuardCard></View>)}</View>
            : stats ? <><GuestSummary stats={stats} onOpen={open} /><GuestButtons onOpen={open} /><View style={[guardStyles.wrap, { justifyContent: 'space-between' }]}>{([
              ['Expected', stats.expectedVisitors, 'Expected visitors'], ['Parcels', stats.pendingParcelCollections, 'Parcels'], ['Staff inside', stats.staffAttendance.present, 'Visitors'], ['Vehicles inside', stats.vehiclesInside, 'Visitors'],
            ] as const).map(([label, count, target]) => <Pressable key={label} accessibilityRole="button" accessibilityLabel={label + ' ' + count} style={{ width: '48%' }}
              onPress={() => open(target, label === 'Staff inside' ? 'Domestic staff' : label === 'Vehicles inside' ? 'Vehicle' : 'All')}><GuardCard>
              <Text style={{ color: '#526783', backgroundColor: '#E4F4F5', padding: 4, borderRadius: 5, fontSize: 12, fontWeight: '700' }}>{label}</Text><GuardTitle>{count}</GuardTitle></GuardCard></Pressable>)}</View></>
              : <GuardEmpty title="Statistics unavailable" copy="Pull down to refresh." />}
          {!preview && dashboard && modules.includes('visitors') && <OverstayCard version={dashboard} onOpen={() => open('Overstay Visitors')} />}
          {!maintenance && <><GuardTitle>{t('Quick actions')}</GuardTitle><QuickActions onSelect={setPage} /></>}
          {!preview && dashboard && <>
            <GuardCard><GuardTitle>{t('My Shift')}</GuardTitle>
              <GuardBadge label={(stats?.currentShift.state ?? 'NOT_STARTED').replaceAll('_', ' ').toLowerCase()} tone={stats?.currentShift.state === 'ON_DUTY' ? 'success' : 'neutral'} />
              {stats?.currentShift.state === 'NOT_STARTED' && <GuardButton label="Start shift" onPress={() => open('My Shift')} />}</GuardCard>
            <GuestActivity pending={dashboard.pendingApprovals} activity={dashboard.recentActivity} format={date => format(date, tz)} onVisit={details} />
            <GuardTitle>Parcels and staff</GuardTitle>
            {dashboard.recentActivity.some(item => item.type !== 'VISITOR') ? dashboard.recentActivity.filter(item => item.type !== 'VISITOR').slice(0, 5).map(item => <GuardCard key={item.type + item.id}>
              <GuardText>{item.title} · {item.status.replaceAll('_', ' ').toLowerCase()}</GuardText><GuardText muted>{item.subtitle} · {format(item.at, tz)}</GuardText></GuardCard>)
              : <GuardText muted>No activity yet today.</GuardText>}
          </>}
          {preview && <><GuardTitle>{t('Pending approvals')}</GuardTitle>{pending.length ? pending.slice(0, 2).map(item =>
            <VisitorCard key={item.id} item={item} now={now} t={t} onOpen={() => details(item.id)} />) : <GuardText muted>No pending approvals.</GuardText>}
            <GuardTitle>Recent activity</GuardTitle>{visits.slice(0, 3).map(item => <GuardCard key={item.id}><GuardText>{item.name} · {t(visitStatus(item, now))}</GuardText><GuardText muted>{format(item.exited ?? item.entered ?? item.created, tz)}</GuardText></GuardCard>)}</>}
        </>}
        {(screen === 'Visitors' || screen === 'History' || screen === 'Visitor exit') && <VisitorList visits={visits} now={now} category={category} t={t}
          mode={screen === 'Visitors' ? 'visitors' : screen === 'History' ? 'history' : 'exit'} onOpen={details} onNew={() => open('New visitor', category)} />}
        {screen === 'New visitor' && <Entry initial={category === 'All' ? 'Guest' : category} onSave={add} />}
        {screen === 'Visitor details' && current && <Details item={current} now={now} change={change} />}
        {screen === 'Scan QR' && <Scanner used={visits.some(item => item.pass)} onUse={() => add({ name: 'Sample pass guest', category: 'Guest', flat: flats[0]!, purpose: 'Sample QR pass' }, true)} />}
        {screen === 'More' && <>
          <GuardCard><GuardTitle>Gate operations</GuardTitle><View style={guardStyles.wrap}>{([
            ['Deliveries', 'Delivery'], ['Domestic Staff', 'Domestic staff'], ['Cabs', 'Cab'], ['Vehicles', 'Vehicle'], ['Service Providers', 'Service provider'],
          ] as const).map(([title, kind]) => <GuardButton label={title} key={title} secondary onPress={() => open('Visitors', kind)} />)}
          <GuardButton label="Parcel Management" secondary onPress={() => open(preview ? 'Visitors' : 'Parcels', 'Delivery')} />
          <GuardButton label="Event Entry" secondary onPress={() => open('Event Entry')} />
          <GuardButton label="Flat Directory" secondary onPress={() => open('Flat Directory')} /></View></GuardCard>
          <GuardCard><GuardTitle>Duty management</GuardTitle><View style={guardStyles.wrap}>{(['My Shift', 'Attendance', 'Shift Handover', 'Incident Report', 'Gate Reports'] as const).map(item =>
            <GuardButton key={item} label={t(item)} secondary onPress={() => open(item)} />)}</View></GuardCard>
          <GuardCard><GuardTitle>Account</GuardTitle><View style={guardStyles.wrap}>{(['My Profile', 'Settings', 'Help & Support', 'About', 'AI Guard Assistant'] as const).map(item =>
            <GuardButton key={item} label={t(item)} secondary onPress={() => open(item)} />)}<GuardButton label={logout} icon="log-out-outline" onPress={() => setConfirmed(true)} /></View></GuardCard>
        </>}
        {screen === 'My Shift' && <GuardCard><GuardTitle>{t('Assigned shift')}</GuardTitle>
          {assignment && <><GuardText>{assignment.societyName} · {assignment.gateName}</GuardText>
            <GuardText muted>{format(assignment.startsAt, tz)} – {format(assignment.endsAt, tz)}</GuardText></>}
          {preview ? <><GuardBadge label={duty} /><GuardButton label={duty === 'Off duty' ? 'Start shift' : 'End shift'} onPress={shift} />
            {shiftStart && <GuardText muted>Started {format(shiftStart)} · {Math.max(0, Math.floor((now - shiftStart) / 60000))} min</GuardText>}
            {duty !== 'Off duty' && <GuardButton label={duty === 'On break' ? 'End break' : 'Start break'} secondary onPress={() => setDuty(duty === 'On break' ? 'On duty' : 'On break')} />}</>
            : <GuardText muted>Attendance actions and supervisor details are not available from the current API.</GuardText>}</GuardCard>}
        {screen === 'Attendance' && <>
          {!history.length && <GuardEmpty title="No completed shifts" copy="End a sample shift to record it here." />}
          {history.map(row => <GuardCard key={row.start}><GuardText>{format(row.start)} – {format(row.end)}</GuardText></GuardCard>)}
          <GuardButton label="Sample staff attendance" secondary onPress={() => open('Visitors', 'Domestic staff')} /></>}
        {screen === 'Shift Handover' && <Notes handover pending={pending.length} inside={inside.length} saved={notes.handovers}
          onSave={value => setNotes(previous => ({ ...previous, handovers: [value, ...previous.handovers] }))} />}
        {screen === 'Incident Report' && <Notes handover={false} pending={pending.length} inside={inside.length} saved={notes.incidents}
          onSave={value => setNotes(previous => ({ ...previous, incidents: [value, ...previous.incidents] }))} />}
        {screen === 'Flat Directory' && <GuardCard><GuardField label="Search sample flats" value={directory} onChangeText={setDirectory} />
          {flats.filter(flat => flat.toLowerCase().includes(directory.trim().toLowerCase())).map(flat => <GuardText key={flat}>{flat} · Sample flat</GuardText>)}</GuardCard>}
        {screen === 'Notifications' && <><GuardButton label="Mark all as read" secondary disabled={visits.every(item => read.includes(item.id))}
          onPress={() => setRead(visits.map(item => item.id))} />
          {visits.map(item => <GuardCard key={item.id}><GuardTitle>{item.name} · {t(visitStatus(item, now))}</GuardTitle><GuardText muted>{format(item.created, tz)}</GuardText>
            {!read.includes(item.id) && <GuardButton label="Mark as read" secondary onPress={() => setRead(previous => [...previous, item.id])} />}
            <GuardButton label="View details" onPress={() => details(item.id)} /></GuardCard>)}</>}
        {screen === 'My Profile' && <GuardCard><GuardTitle>{dashboard?.profile.fullName ?? (preview ? 'Preview Guard' : 'Guard profile')}</GuardTitle>
          {dashboard && <GuardText>Guard ID · {dashboard.profile.guardId}</GuardText>}{assignment && <GuardText>{assignment.societyName} · {assignment.gateName}</GuardText>}
          <GuardText muted>App version {Constants.expoConfig?.version ?? '1.0.0'}</GuardText></GuardCard>}
        {screen === 'Settings' && <GuardCard><GuardTitle>{t('Language')}</GuardTitle><View style={guardStyles.wrap}>
          {languageOptions.map(([language, name]) => <GuardButton key={language} label={name} secondary selected={language === preferences.language} onPress={() => save({ language })} />)}</View>
          <GuardTitle>{t('Theme')}</GuardTitle><View style={guardStyles.wrap}>{(['light', 'dark', 'system'] as const).map(theme =>
            <GuardButton key={theme} label={theme} secondary selected={theme === preferences.theme} onPress={() => save({ theme })} />)}</View>
          {!preview && <><GuardTitle>Login & Security</GuardTitle>
            <GuardButton label="Password, MPIN and devices" icon="shield-checkmark-outline" secondary onPress={() => router.push('/guard-security')} /></>}</GuardCard>}
        {screen === 'Help & Support' && <GuardEmpty title="Help & Support" copy="Contact your society office for assignment or device issues. Follow society-approved instructions in an emergency." />}
        {screen === 'About' && <GuardEmpty title="MyEgate Guard" copy={'Smart Security. Seamless Access. · Version ' + (Constants.expoConfig?.version ?? '1.0.0')} icon="shield-checkmark-outline" />}
        {screen === 'AI Guard Assistant' && <GuardEmpty title="AI Guard Assistant · Coming Soon" copy="Planned assistance includes translation and drafting notes. Access decisions remain with authorized people." icon="sparkles-outline" />}
      </>}
    </GuardScroll>
    <Navigation selected={screen} onSelect={open} t={t} />
    {confirmed && <GuardConfirm title={logout} copy={preview ? 'Sample records from this session will be cleared.' : 'End the current guard session on this device.'}
      confirm={logout} onCancel={() => setConfirmed(false)} onConfirm={() => { setConfirmed(false); onLogout(); }} />}
  </GuardTheme>;
}
