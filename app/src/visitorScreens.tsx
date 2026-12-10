import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { GuestInvitationPhoto } from './components/GuestInvitationPhoto';
import { InitialAvatar } from './components/InitialAvatar';
import { QrCode } from './components/QrCode';
import { Skeleton } from './components/community';
import { apiConfigured } from './services/api';
import { shareQrImage } from './services/qrShare';
import {
  approveVisit, cancelInvitation, cancelPreCheckout, getInvitation, getInvitationQr, getPendingVisits, getVisit, getVisitorSummary, listInvitations, listVisits,
  rejectVisit, requestPreCheckout, visitorTypeLabels, type InvitationQr, type ResidentInvitation, type Visit, type VisitorSummary,
} from './services/visitors';
import { Badge, Button, Field, Frame, Glyph, Header, Icon, Row, color, s } from './ui';

const REFRESH_MS = 30_000;
export const message = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;
export const when = (iso: string | null) => iso ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)) : '—';
const duration = (minutes: number | null) => minutes === null ? '—' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + (minutes % 60) + ' min' : '');
const invitationLabels: Record<ResidentInvitation['status'], string> = { APPROVED: 'Approved', ACTIVE: 'Active', CHECKED_IN: 'Inside', COMPLETED: 'Completed', EXPIRED: 'Expired', CANCELLED: 'Cancelled' };
export const visitLabels: Record<Visit['status'], string> = { PENDING: 'Pending', APPROVED: 'Approved', CHECKED_IN: 'Inside', CHECKED_OUT: 'Completed', REJECTED: 'Rejected', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };
const preCheckoutLabels = { NOT_REQUESTED: '', REQUESTED: 'Gate told', CONFIRMED_BY_GUARD: 'Gate confirmed', CANCELLED: '' };

/** Loads on focus and again every 30 seconds, keeping what is shown when a background refresh fails. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, poll = false) {
  const [state, setState] = useState<{ data?: T; error?: string; busy: boolean }>({ busy: apiConfigured });
  const controller = useRef<AbortController | null>(null);
  const run = useCallback(async (silent = false) => {
    if (!apiConfigured) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    if (!silent) setState(current => ({ ...current, busy: true, error: undefined }));
    try {
      const data = await load(request.signal);
      if (!request.signal.aborted) setState({ data, busy: false });
    } catch (error) {
      if (!request.signal.aborted) setState(current => silent && current.data !== undefined ? current : { busy: false, error: message(error, 'Please try again.') });
    }
  }, [load]);
  useFocusEffect(useCallback(() => {
    void run();
    const timer = poll ? setInterval(() => void run(true), REFRESH_MS) : undefined;
    return () => { clearInterval(timer); controller.current?.abort(); };
  }, [run, poll]));
  return { ...state, reload: run };
}

/* ---------------------------------------------------------------- dashboard */

const tabs = ['Upcoming', 'Inside', 'History'] as const;
type Tab = typeof tabs[number];
export type Option = readonly [label: string, value: string];
const statusOptions: Record<Tab, readonly Option[]> = {
  Upcoming: [['Open', 'UPCOMING'], ['Usable now', 'ACTIVE'], ['Later', 'APPROVED'], ['Used', 'COMPLETED'], ['Cancelled', 'CANCELLED'], ['Expired', 'EXPIRED']],
  Inside: [],
  History: [['All', 'HISTORY'], ['Completed', 'CHECKED_OUT'], ['Rejected', 'REJECTED'], ['Cancelled', 'CANCELLED'], ['Expired', 'EXPIRED']],
};
const typeOptions: readonly Option[] = [['All types', ''], ...Object.entries(visitorTypeLabels).map(([value, label]) => [label, value] as const)];
const dateOptions: readonly Option[] = [['Any date', ''], ['Today', '0'], ['7 days', '7'], ['30 days', '30']];
type Item = { kind: 'invitation'; row: ResidentInvitation } | { kind: 'visit'; row: Visit };

function dateRange(tab: Tab, days: string) {
  if (!days) return {};
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  // Upcoming invitations look forward; visits look back.
  if (tab === 'Upcoming') end.setDate(end.getDate() + Number(days)); else start.setDate(start.getDate() - Number(days));
  return { from: start.toISOString(), to: end.toISOString() };
}

export function VisitorDashboard() {
  const [tab, setTab] = useState<Tab>('Upcoming');
  const [status, setStatus] = useState(statusOptions.Upcoming[0]![1]);
  const [type, setType] = useState('');
  const [days, setDays] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [more, setMore] = useState<{ key: string; items: Item[]; cursor: string | null }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState('');
  const overview = useLoad(useCallback(async (signal: AbortSignal) => {
    const [summary, pending] = await Promise.all([getVisitorSummary(signal), getPendingVisits(signal)]);
    return { summary, pending: pending.items };
  }, []), true);

  const fetchPage = useCallback(async (cursor: string | null, signal?: AbortSignal): Promise<{ items: Item[]; nextCursor: string | null }> => {
    const query = { status: tab === 'Inside' ? 'INSIDE' : status, visitorType: type, cursor: cursor ?? '', ...dateRange(tab, days) };
    if (tab === 'Upcoming') {
      const page = await listInvitations(query, signal);
      return { nextCursor: page.nextCursor, items: page.items.map(row => ({ kind: 'invitation', row })) };
    }
    const page = await listVisits(query, signal);
    return { nextCursor: page.nextCursor, items: page.items.map(row => ({ kind: 'visit', row })) };
  }, [tab, status, type, days]);
  const key = [tab, status, type, days].join();
  // A result is shown only for the filters it was loaded with.
  const list = useLoad(useCallback(async (signal: AbortSignal) => ({ key, ...await fetchPage(null, signal) }), [fetchPage, key]), true);
  const first = list.data?.key === key ? list.data : undefined;
  const extra = more?.key === key && first ? more : undefined;
  const seen = new Set(first?.items.map(item => item.row.id));
  const items = [...(first?.items ?? []), ...(extra?.items.filter(item => !seen.has(item.row.id)) ?? [])];
  const cursor = extra ? extra.cursor : first?.nextCursor ?? null;

  function open(next: Tab) { setTab(next); setStatus(statusOptions[next][0]?.[1] ?? ''); }
  const refresh = () => { setMore(undefined); void overview.reload(); void list.reload(); };
  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setProblem('');
    try {
      const page = await fetchPage(cursor);
      setMore({ key, cursor: page.nextCursor, items: [...(extra?.items ?? []), ...page.items] });
    } catch (error) { setProblem(message(error, 'Could not load more.')); }
    finally { setLoadingMore(false); }
  }
  const filtered = Boolean(type || days || (statusOptions[tab][0] && status !== statusOptions[tab][0][1]));
  const summary = overview.data?.summary;

  return <Frame screen="/visitors" header={<Header title="Visitors" caption={summary ? 'Flat ' + summary.flat : undefined} back={false} />}
    refreshControl={apiConfigured ? <RefreshControl refreshing={Boolean(first) && list.busy} onRefresh={refresh} tintColor={color.primary} /> : undefined}>
    {!apiConfigured ? <Notice icon="cloud-offline-outline" title="Visitors unavailable" text="Your visitors will appear when MyEgate is connected." /> : <>
      <Button label="Invite Visitor" icon="person-add-outline" onPress={() => router.push('/invite')} />
      {overview.error ? <Text accessibilityRole="alert" style={s.error}>{overview.error}</Text> : <Counts summary={summary} onOpen={open} />}
      {overview.data?.pending.map(visit => <PendingVisit key={visit.id} visit={visit} onDone={refresh} />)}
      <Chips role="tab" options={tabs.map(label => [label, label] as const)} value={tab} onChange={value => open(value as Tab)} />
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFilters }} onPress={() => setShowFilters(!showFilters)} style={v.filterToggle}>
        <Icon name="options-outline" size={18} /><Text style={s.link}>{showFilters ? 'Hide filters' : filtered ? 'Filters (on)' : 'Filters'}</Text></Pressable>
      {showFilters && <View style={s.card}>
        {statusOptions[tab].length > 0 && <Chips label="Status" options={statusOptions[tab]} value={status} onChange={setStatus} />}
        <Chips label="Date" options={dateOptions} value={days} onChange={setDays} />
        <Chips label="Visitor type" options={typeOptions} value={type} onChange={setType} />
      </View>}
      {list.error ? <Notice icon="cloud-offline-outline" title="Could not load visitors" text={list.error} alert><Button label="Retry" icon="refresh" onPress={refresh} /></Notice>
        : !first ? <Skeleton label="Loading visitors" />
        : !items.length ? <Notice icon={tab === 'Inside' ? 'home-outline' : 'people-outline'}
          title={filtered ? 'No matching visitors' : tab === 'Upcoming' ? 'No upcoming visitors' : tab === 'Inside' ? 'Nobody is inside' : 'No visits yet'}
          text={filtered ? 'Try other filters.' : tab === 'Upcoming' ? 'Invite a guest and share the QR code with them.' : tab === 'Inside' ? 'Visitors appear here after the guard checks them in.' : 'Finished visits to your flat appear here.'}>
          {filtered && <Button label="Clear filters" variant="outline" onPress={() => { setType(''); setDays(''); setStatus(statusOptions[tab][0]?.[1] ?? ''); }} />}</Notice>
        : <>
          {items.map(item => item.kind === 'invitation' ? <InvitationRow key={item.row.id} row={item.row} /> : <VisitRow key={item.row.id} row={item.row} />)}
          {problem ? <Text accessibilityRole="alert" style={s.error}>{problem}</Text> : null}
          {cursor && <Button label={loadingMore ? 'Loading…' : 'Show more'} variant="outline" disabled={loadingMore} onPress={() => void loadMore()} />}
        </>}
    </>}
  </Frame>;
}

function Counts({ summary, onOpen }: { summary?: VisitorSummary; onOpen: (tab: Tab) => void }) {
  const cells: [string, number | undefined, Tab][] = [['Today', summary?.todaysVisitors, 'History'], ['Expected today', summary?.expectedToday, 'Upcoming'], ['Inside', summary?.inside, 'Inside'],
    ['Left today', summary?.completedToday, 'History'], ['Upcoming', summary?.upcomingInvitations, 'Upcoming'], ['Cancelled (30 d)', summary?.cancelledLast30Days, 'Upcoming']];
  return <View style={v.counts}>{cells.map(([label, value, tab]) => <Pressable key={label} accessibilityRole="button" accessibilityLabel={label + ': ' + (value ?? 'loading')} onPress={() => onOpen(tab)} style={v.count}>
    <Text style={v.number}>{value ?? '–'}</Text><Text numberOfLines={1} style={s.small}>{label}</Text></Pressable>)}</View>;
}

/** A walk-in waiting at the gate for this flat's decision. */
function PendingVisit({ visit, onDone }: { visit: Visit; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function decide(action: typeof approveVisit) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(visit.id); onDone(); } catch (cause) { setError(message(cause, 'Could not save your answer.')); setBusy(false); }
  }
  return <View style={[s.card, v.pending]}>
    <View style={s.between}><Text style={[s.section, s.grow]}>{visit.name} is at the gate</Text><Badge status="Pending" /></View>
    <Text style={s.body}>{[visit.category, visit.purpose, visit.vehicleNumber].filter(Boolean).join(' · ')}</Text>
    <Pressable accessibilityRole="button" onPress={() => router.push(`/visitor-request/${visit.id}`)} style={v.filterToggle}><Icon name="id-card-outline" size={18} /><Text style={s.link}>View photo and details</Text></Pressable>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <View style={v.pair}><View style={s.grow}><Button label="Reject" variant="danger" disabled={busy} onPress={() => void decide(id => rejectVisit(id))} /></View>
      <View style={s.grow}><Button label="Approve" icon="checkmark" disabled={busy} onPress={() => void decide(approveVisit)} /></View></View>
  </View>;
}

const InvitationRow = ({ row }: { row: ResidentInvitation }) => <Row avatar={<InitialAvatar name={row.visitorName} size={40} />} title={row.visitorName + (row.visitorCount > 1 ? ' +' + (row.visitorCount - 1) : '')}
  subtitle={visitorTypeLabels[row.visitorType] + ' · ' + when(row.expectedArrivalAt)} end={<Badge status={invitationLabels[row.status]} />} onPress={() => router.push(`/visitor-invitation/${row.id}`)} />;
const VisitRow = ({ row }: { row: Visit }) => <Row avatar={<InitialAvatar name={row.name} size={40} />} title={row.name + (row.visitorCount > 1 ? ' +' + (row.visitorCount - 1) : '')}
  subtitle={[visitorTypeLabels[row.visitorType], row.checkedInAt ? 'In ' + when(row.checkedInAt) : when(row.createdAt), row.durationMinutes !== null && duration(row.durationMinutes),
    row.status === 'CHECKED_IN' && preCheckoutLabels[row.preCheckout.status]].filter(Boolean).join(' · ')} end={<Badge status={visitLabels[row.status]} />} onPress={() => router.push(`/visitor-visit/${row.id}`)} />;

/* --------------------------------------------------------------- invitation */

export function InvitationScreen() {
  const { id, notice } = useLocalSearchParams<{ id: string; notice?: string }>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const { data, error, reload, busy: loading } = useLoad(useCallback(async (signal: AbortSignal) => {
    const invitation = await getInvitation(id, signal);
    // QR passes may be switched off by the society; the invitation is still worth showing.
    const qr = invitation.hasQr && invitation.status !== 'CHECKED_IN' ? await getInvitationQr(id, signal).catch((cause: unknown) => message(cause, 'The QR code is unavailable.')) : null;
    return { invitation, qr };
  }, [id]), true);
  async function cancel() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try { await cancelInvitation(id); setConfirming(false); } catch (cause) { setProblem(message(cause, 'Could not cancel the invitation.')); }
    finally { setBusy(false); void reload(true); }
  }
  const invitation = data?.invitation, qr = data?.qr;
  return <Frame header={<Header title="Invitation" onBack={() => router.canGoBack() ? router.back() : router.replace('/visitors')} />}
    refreshControl={<RefreshControl refreshing={loading && Boolean(data)} onRefresh={() => void reload()} tintColor={color.primary} />}>
    {error ? <Notice icon="alert-circle-outline" title="Could not open the invitation" text={error} alert><Button label="Retry" icon="refresh" onPress={() => void reload()} /></Notice>
      : !invitation ? <Loading label="Loading invitation" /> : <>
        {notice ? <Text accessibilityRole="alert" style={s.error}>{notice}</Text> : null}
        <View style={[s.card, v.centered]}>
          <Text accessibilityRole="header" style={s.section}>{invitation.visitorName}</Text>
          <Badge status={invitationLabels[invitation.status]} />
          {typeof qr === 'string' ? <Text accessibilityRole="alert" style={s.error}>{qr}</Text> : qr?.qrData ? <>
            <QrCode value={qr.qrData} label={'Gate QR code for ' + invitation.visitorName} />
            <Text style={s.small}>Entry code</Text><Text selectable style={v.code}>{qr.entryCode}</Text>
            <Text style={[s.body, v.text]}>{invitation.status === 'APPROVED' ? 'Works from ' + when(invitation.validFrom) : 'Works until ' + when(qr.expiresAt)}.{' '}
              {invitation.entryPolicy === 'SINGLE_ENTRY' ? 'Single entry.' : 'Can be used more than once.'}</Text>
            <ShareButton invitation={invitation} qr={qr} />
          </> : null}
        </View>
        <Facts rows={[['Visitor type', visitorTypeLabels[invitation.visitorType]], ['Mobile', invitation.mobileNumber], ['Purpose', invitation.purpose], ['Expected arrival', when(invitation.expectedArrivalAt)],
          ['Expected departure', invitation.expectedDepartureAt && when(invitation.expectedDepartureAt)], ['Visitors', String(invitation.visitorCount)], ['Vehicle', invitation.vehicleNumber],
          ['Company', invitation.company], ['Instructions', invitation.additionalInstructions], ['Invited by', invitation.invitedBy], ['Flat', invitation.flat]]} />
        <GuestInvitationPhoto key={invitation.id} invitationId={invitation.id} hasPhoto={invitation.photoUrl !== null} name={invitation.visitorName} onRemoved={() => void reload(true)} />
        {invitation.visits.length > 0 && <><Text accessibilityRole="header" style={s.section}>Visits</Text>{invitation.visits.map(visit => <VisitRow key={visit.id} row={visit} />)}</>}
        {problem ? <Text accessibilityRole="alert" style={s.error}>{problem}</Text> : null}
        {invitation.canCancel && (confirming ? <View style={s.card}>
          <Text accessibilityRole="alert" style={s.body}>Cancel this invitation? Its QR code stops working immediately.</Text>
          <Button label={busy ? 'Cancelling…' : 'Yes, cancel invitation'} variant="danger" disabled={busy} onPress={() => void cancel()} />
          <Button label="Keep invitation" variant="ghost" disabled={busy} onPress={() => setConfirming(false)} />
        </View> : <Button label="Cancel Invitation" variant="danger" onPress={() => setConfirming(true)} />)}
      </>}
  </Frame>;
}

/** Shares the short entry code, never the visitor's details. The guard can type it when the QR cannot be scanned. */
function ShareButton({ invitation, qr }: { invitation: ResidentInvitation; qr: InvitationQr }) {
  const [note, setNote] = useState('');
  async function share() {
    const text = `You are invited to Flat ${invitation.flat}.\nMyEgate entry code: ${qr.entryCode}\nValid ${when(invitation.validFrom)} – ${when(qr.expiresAt)}. Show this code at the gate.`;
    try {
      if (Platform.OS !== 'web') await Share.share({ message: text });
      else if (globalThis.navigator?.share) await globalThis.navigator.share({ text });
      else { await globalThis.navigator?.clipboard?.writeText(text); setNote('Copied.'); }
    } catch { /* the person closed the share sheet */ }
  }
  async function sharePicture() {
    if (!qr.qrData) return;
    setNote('');
    try { await shareQrImage(qr.qrData, 'myegate-guest-pass.gif', 'Guest QR pass'); }
    catch (cause) { setNote(message(cause, 'Could not share the QR code.')); }
  }
  return <View style={v.stretch}>
    {qr.qrData ? <Button label="Share QR Code" icon="qr-code-outline" onPress={() => void sharePicture()} /> : null}
    <Button label="Share Entry Code" icon="share-social-outline" variant={qr.qrData ? 'outline' : undefined} onPress={() => void share()} />
    <Text style={[s.small, v.text]}>{note || 'The QR picture holds only a random code: no names or numbers. The guard can also type the entry code.'}</Text></View>;
}

/* -------------------------------------------------------------------- visit */

export function VisitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: visit, error, reload, busy: loading } = useLoad(useCallback((signal: AbortSignal) => getVisit(id, signal), [id]), true);
  return <Frame header={<Header title="Visit" onBack={() => router.canGoBack() ? router.back() : router.replace('/visitors')} />}
    refreshControl={<RefreshControl refreshing={loading && Boolean(visit)} onRefresh={() => void reload()} tintColor={color.primary} />}>
    {error ? <Notice icon="alert-circle-outline" title="Could not open the visit" text={error} alert><Button label="Retry" icon="refresh" onPress={() => void reload()} /></Notice>
      : !visit ? <Loading label="Loading visit" /> : <>
        <View style={[s.card, v.centered]}><InitialAvatar name={visit.name} size={56} /><Text accessibilityRole="header" style={s.section}>{visit.name}</Text><Badge status={visitLabels[visit.status]} /></View>
        {visit.status === 'PENDING' && <PendingVisit visit={visit} onDone={() => void reload(true)} />}
        {visit.status === 'CHECKED_IN' && <PreCheckout visit={visit} onChanged={() => void reload(true)} />}
        <Facts rows={[['Visitor type', visitorTypeLabels[visit.visitorType]], ['Entry', visit.entryType === 'WALK_IN' ? 'Walk-in, added by the guard' : 'Your invitation'], ['Mobile', visit.mobileNumber], ['Purpose', visit.purpose],
          ['Visitors', String(visit.visitorCount)], ['Vehicle', visit.vehicleNumber], ['Company', visit.company],
          ['Checked in', visit.checkedInAt && [when(visit.checkedInAt), visit.checkInGate].filter(Boolean).join(' · ')],
          ['Checked out', visit.checkedOutAt && [when(visit.checkedOutAt), visit.checkOutGate].filter(Boolean).join(' · ')],
          ['Time inside', visit.durationMinutes === null ? null : duration(visit.durationMinutes)]]} />
        {visit.invitationId && <Button label="View Invitation" variant="outline" onPress={() => router.push(`/visitor-invitation/${visit.invitationId}`)} />}
      </>}
  </Frame>;
}

const leaveOptions: readonly Option[] = [['Now', '0'], ['15 min', '15'], ['30 min', '30'], ['1 hour', '60'], ['2 hours', '120']];

/** Tells the gate when the visitor will leave. Only a guard can record the actual exit. */
function PreCheckout({ visit, onChanged }: { visit: Visit; onChanged: () => void }) {
  const [minutes, setMinutes] = useState('15');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); } catch (cause) { setError(message(cause, 'Could not update the gate.')); }
    finally { setBusy(false); onChanged(); }
  }
  const { preCheckout } = visit;
  const told = preCheckout.status === 'REQUESTED' || preCheckout.status === 'CONFIRMED_BY_GUARD';
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Pre Check-out</Text>
    {told ? <>
      <View style={s.between}><Icon name={preCheckout.status === 'REQUESTED' ? 'time-outline' : 'checkmark-circle'} /><Text style={[s.body, s.grow]}>{preCheckout.status === 'REQUESTED'
        ? 'The gate knows that ' + visit.name + ' is leaving at ' + when(preCheckout.expectedDepartureAt) + '.' : 'The gate confirmed that ' + visit.name + ' is leaving at ' + when(preCheckout.expectedDepartureAt) + '.'}</Text></View>
      {preCheckout.note ? <Text style={s.small}>Note: {preCheckout.note}</Text> : null}
    </> : <>
      <Text style={s.body}>Tell the gate when {visit.name} will leave.</Text>
      <Chips label="Leaving" options={leaveOptions} value={minutes} onChange={setMinutes} />
      <Field label="Note for the gate (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder="Carrying a suitcase" />
      <Button label={busy ? 'Sending…' : 'Tell the Gate'} icon="exit-outline" disabled={busy} onPress={() => void run(() =>
        requestPreCheckout(visit.id, { expectedDepartureAt: new Date(Date.now() + Number(minutes) * 60_000).toISOString(), ...(note.trim() && { note: note.trim() }) }))} />
    </>}
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    {visit.canCancelPreCheckout && <Button label={busy ? 'Cancelling…' : 'Cancel Pre Check-out'} variant="outline" disabled={busy} onPress={() => void run(() => cancelPreCheckout(visit.id))} />}
    <Text style={s.small}>The visitor stays “Inside” until the guard records the exit.</Text>
  </View>;
}

/* ------------------------------------------------------------------- shared */

export function Chips({ label, options, value, onChange, role = 'radio' }: { label?: string; options: readonly Option[]; value: string; onChange: (value: string) => void; role?: 'radio' | 'tab' }) {
  const chips = options.map(([text, option]) => <Pressable key={option} accessibilityRole={role} accessibilityLabel={text}
    accessibilityState={role === 'tab' ? { selected: option === value } : { checked: option === value }} onPress={() => onChange(option)}
    style={[v.chip, role === 'tab' && s.grow, option === value && v.chosen]}><Text style={[v.chipText, option === value && v.chosenText]}>{text}</Text></Pressable>);
  return <View style={s.field}>{label && <Text style={s.label}>{label}</Text>}
    {role === 'tab' ? <View style={v.chips}>{chips}</View> : <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="radiogroup" accessibilityLabel={label} contentContainerStyle={v.chips}>{chips}</ScrollView>}</View>;
}

export const Facts = ({ rows }: { rows: [string, string | null][] }) => <View style={s.card}>{rows.map(([label, value]) => value ? <View key={label} style={v.fact} accessible accessibilityLabel={label + ': ' + value}>
  <Text style={[s.small, v.factLabel]}>{label}</Text><Text style={[s.label, v.factValue]}>{value}</Text></View> : null)}</View>;

export function Loading({ label }: { label: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 6000); return () => clearTimeout(timer); }, []);
  return <View accessibilityRole="progressbar" accessibilityLabel={label} style={v.loading}><ActivityIndicator size="large" color={color.primary} /><Text style={s.body}>{slow ? 'Still loading…' : label + '…'}</Text></View>;
}

export function Notice({ icon, title, text, alert, children }: { icon: string; title: string; text: string; alert?: boolean; children?: ReactNode }) {
  return <View style={[s.card, v.centered]}><Glyph name={icon} size={56} /><Text accessibilityRole="header" style={s.section}>{title}</Text>
    <Text accessibilityRole={alert ? 'alert' : undefined} style={[s.body, v.text]}>{text}</Text>{children ? <View style={v.stretch}>{children}</View> : null}</View>;
}

const v = StyleSheet.create({
  counts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  count: { width: '32%', minHeight: 68, padding: 10, borderRadius: 16, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper, justifyContent: 'center' },
  number: { fontSize: 22, fontWeight: '800', color: color.ink },
  pending: { borderColor: color.warning, borderWidth: 2 },
  pair: { flexDirection: 'row', gap: 10 },
  chips: { flexDirection: 'row', gap: 7 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center' },
  chosen: { backgroundColor: color.primary, borderColor: color.primary },
  chipText: { fontSize: 13, fontWeight: '700', color: color.muted },
  chosenText: { color: color.paper },
  filterToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' },
  centered: { alignItems: 'center' },
  text: { textAlign: 'center' },
  stretch: { alignSelf: 'stretch', gap: 8 },
  code: { fontSize: 22, fontWeight: '800', letterSpacing: 2, color: color.ink },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 14 },
  factLabel: { flexShrink: 0 },
  factValue: { flex: 1, textAlign: 'right' },
  loading: { alignItems: 'center', gap: 12, paddingVertical: 50 },
});
