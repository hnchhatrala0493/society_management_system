import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Problem, RecordCard, Screen, clock } from './components/community';
import { Confirm } from './components/household';
import {
  alertSecurity, cancelDeletion, closeComplaint, getDeletionRequest, requestDeletion, commentOnComplaint, complaintCategories, complaintPriorityOptions, complaintStatusLabels, deliveryStatusLabels, getComplaint, getParcel,
  getSecurityContacts, listComplaints, listParcels, raiseComplaint, reopenComplaint, type AlertKind, type Complaint, type ComplaintPriority, type ComplaintStatus,
  type DeliveryStatus, type Parcel,
} from './services/residentServices';
import { listInvitations, type ResidentInvitation } from './services/visitors';
import { Badge, Button, Field, Row, s } from './ui';
import { Chips, Facts, Notice, message, useLoad, when, type Option } from './visitorScreens';

/* Deliveries, Helpdesk, Contact Security and Visitor Pass of the active flat. Every list is read from the Resident API; nothing here is sample data. */

/** Pages a cursor list: the first page from useLoad, later pages appended by "Load more". */
function useCursor<T extends { id: string }, P extends { items: T[]; nextCursor: string | null }>(key: string, load: (before: string | undefined, signal?: AbortSignal) => Promise<P>) {
  const first = useLoad(useCallback((signal: AbortSignal) => load(undefined, signal).then(page => ({ key, page })), [key, load]));
  const [more, setMore] = useState<{ key: string; base: unknown; items: T[]; next: string | null }>();
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState('');
  const page = first.data?.key === key ? first.data.page : undefined;
  const extra = more && more.key === key && more.base === page ? more : undefined;
  const seen = new Set(page?.items.map(item => item.id));
  const items = [...(page?.items ?? []), ...(extra?.items.filter(item => !seen.has(item.id)) ?? [])];
  const next = extra ? extra.next : page?.nextCursor ?? null;
  async function loadMore() {
    if (!page || !next || loading) return;
    setLoading(true); setProblem('');
    try { const result = await load(next); setMore({ key, base: page, items: [...(extra?.items ?? []), ...result.items], next: result.nextCursor }); }
    catch (cause) { setProblem(message(cause, 'Could not load more.')); }
    finally { setLoading(false); }
  }
  return { page, items, error: first.error, busy: first.busy, reload: () => void first.reload(), next, loading, problem, loadMore: () => void loadMore() };
}

const More = ({ list }: { list: { next: string | null; loading: boolean; problem: string; loadMore: () => void } }) => <>
  <Problem text={list.problem} />
  {list.next && <Button label={list.loading ? 'Loading…' : 'Load More'} variant="outline" disabled={list.loading} onPress={list.loadMore} />}
</>;

const backTo = (path: '/home' | '/resident/helpdesk' | '/resident/deliveries') => () => router.canGoBack() ? router.back() : router.replace(path);

/* --------------------------------------------------------------- deliveries */

const parcelTabs: readonly Option[] = [['At the gate', 'PENDING'], ['Collected', 'COLLECTED'], ['Returned', 'RETURNED']];
const parcelTitle = (parcel: Parcel) => parcel.carrier ?? parcel.category ?? 'Parcel';

export function DeliveriesScreen() {
  const [status, setStatus] = useState<DeliveryStatus>('PENDING');
  const list = useCursor<Parcel, Awaited<ReturnType<typeof listParcels>>>(status, useCallback((before: string | undefined, signal?: AbortSignal) => listParcels(status, before, signal), [status]));
  return <Screen title="Deliveries" back={backTo('/home')} loading="Loading deliveries" reload={list.reload} state={{ error: list.error, ready: Boolean(list.page), refreshing: Boolean(list.page) && list.busy }}
    header={<Chips role="tab" options={parcelTabs} value={status} onChange={value => setStatus(value as DeliveryStatus)} />}>
    {list.page && <>
      {status === 'PENDING' && list.page.counts.pending > 0 && <Text style={s.body}>{list.page.counts.pending === 1 ? '1 parcel is' : list.page.counts.pending + ' parcels are'} waiting at the gate. Collect it from security.</Text>}
      {!list.items.length && <Notice icon="cube-outline" title={status === 'PENDING' ? 'Nothing waiting' : 'No parcels here'}
        text={status === 'PENDING' ? 'When the gate receives a parcel for your flat it appears here and you get a notification.' : 'Parcels move here once they are ' + deliveryStatusLabels[status].toLowerCase() + '.'} />}
      {list.items.map(parcel => <RecordCard key={parcel.id} name={parcelTitle(parcel)} title={parcelTitle(parcel)} onPress={() => router.push(`/resident/deliveries/${parcel.id}`)}
        lines={[[parcel.packageCount > 1 && parcel.packageCount + ' packages', parcel.gate].filter(Boolean).join(' · '), 'Received ' + when(parcel.receivedAt),
          parcel.collectedAt && deliveryStatusLabels[parcel.status] + ' ' + when(parcel.collectedAt)]}
        end={<Badge status={deliveryStatusLabels[parcel.status]} />} />)}
      <More list={list} />
    </>}
  </Screen>;
}

export function ParcelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, busy, reload } = useLoad(useCallback((signal: AbortSignal) => getParcel(id, signal), [id]));
  return <Screen title="Parcel" back={backTo('/resident/deliveries')} loading="Loading parcel" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && <>
      <View style={[s.card, x.centre]}><Text accessibilityRole="header" style={s.section}>{parcelTitle(data)}</Text><Badge status={deliveryStatusLabels[data.status]} />
        {data.status === 'PENDING' && <Text style={[s.body, x.text]}>Waiting at {data.gate ?? 'the gate'}. Collect it from security.</Text>}</View>
      <Facts rows={[['Carrier', data.carrier], ['Type', data.category], ['Packages', String(data.packageCount)], ['Tracking', data.trackingRef], ['Details', data.description],
        ['Gate', data.gate], ['Received', when(data.receivedAt)], [data.status === 'RETURNED' ? 'Returned' : 'Collected', data.collectedAt ? when(data.collectedAt) : null], ['Collected by', data.collectedBy]]} />
    </>}
  </Screen>;
}

/* ----------------------------------------------------------------- helpdesk */

const complaintTabs: readonly Option[] = [['Active', 'ACTIVE'], ['Closed', 'CLOSED'], ['All', '']];

export function HelpdeskScreen() {
  const [status, setStatus] = useState('ACTIVE');
  const list = useCursor<Complaint, Awaited<ReturnType<typeof listComplaints>>>(status || 'ALL', useCallback((before: string | undefined, signal?: AbortSignal) => listComplaints((status || undefined) as ComplaintStatus | 'ACTIVE' | undefined, before, signal), [status]));
  return <Screen title="Helpdesk" back={backTo('/home')} loading="Loading complaints" reload={list.reload} state={{ error: list.error, ready: Boolean(list.page), refreshing: Boolean(list.page) && list.busy }}
    header={<>
      <Button label="Raise a Complaint" icon="add-circle-outline" onPress={() => router.push('/resident/helpdesk/new')} />
      <Row icon="construct-outline" title="Repair Requests" subtitle="Plumbing, electrical and other repairs in your flat" onPress={() => router.push('/resident/maintenance-requests')} />
      <Chips role="tab" options={complaintTabs} value={status} onChange={setStatus} />
    </>}>
    {list.page && <>
      {!list.items.length && <Notice icon="headset-outline" title="No complaints" text={status === 'ACTIVE' ? 'Complaints you raise with the society office appear here until they are closed.' : 'Nothing to show.'} />}
      {list.items.map(item => <RecordCard key={item.id} name={item.category} title={item.title} onPress={() => router.push(`/resident/helpdesk/${item.id}`)}
        lines={[item.reference + ' · ' + item.category, 'Raised ' + when(item.createdAt), item.status === 'RESOLVED' && item.canReopen ? 'Resolved — confirm or reopen' : null]}
        end={<Badge status={item.priority === 'URGENT' && item.status !== 'CLOSED' ? 'Urgent' : complaintStatusLabels[item.status]} />} />)}
      <More list={list} />
    </>}
  </Screen>;
}

export function NewComplaintScreen() {
  const [category, setCategory] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<ComplaintPriority>('MEDIUM');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cleanTitle = title.trim().replace(/\s+/g, ' ');
  async function submit() {
    if (busy) return;
    if (!category) { setError('Choose what the complaint is about.'); return; }
    if (cleanTitle.length < 3 || description.trim().length < 3) { setError('Give a short title and describe the problem.'); return; }
    setBusy(true); setError('');
    try {
      const complaint = await raiseComplaint({ category, title: cleanTitle, description: description.trim(), priority });
      router.replace(`/resident/helpdesk/${complaint.id}`);
    } catch (cause) { setError(message(cause, 'The complaint could not be sent. Please try again.')); setBusy(false); }
  }
  return <Screen title="Raise a Complaint" back={backTo('/resident/helpdesk')} loading="" reload={() => undefined} state={{ ready: true, refreshing: false }}>
    <View style={s.card}>
      <Chips label="About" options={complaintCategories.map(label => [label, label] as const)} value={category} onChange={setCategory} />
      <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} placeholder="e.g. Loud music after 11 pm" />
      <Field label="What happened?" value={description} onChangeText={setDescription} maxLength={2000} multiline />
      <Chips label="Priority" options={complaintPriorityOptions} value={priority} onChange={value => setPriority(value as ComplaintPriority)} />
      <Text style={s.small}>The society office sees your flat and name. For an emergency, call security instead.</Text>
      <Problem text={error} />
      <Button label={busy ? 'Sending…' : 'Send to Society Office'} disabled={busy} onPress={() => void submit()} />
    </View>
  </Screen>;
}

export function ComplaintScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, busy, reload } = useLoad(useCallback((signal: AbortSignal) => getComplaint(id, signal), [id]));
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [closing, setClosing] = useState(false);
  async function send(action: (complaintId: string, text: string) => Promise<Complaint>) {
    if (!data || sending) return;
    if (note.trim().length < 1) { setProblem(action === reopenComplaint ? 'Say why it is not fixed.' : 'Write a comment.'); return; }
    setSending(true); setProblem('');
    try { await action(data.id, note.trim()); setNote(''); await reload(true); } catch (cause) { setProblem(message(cause, 'Could not send.')); }
    finally { setSending(false); }
  }
  return <Screen title="Complaint" back={backTo('/resident/helpdesk')} loading="Loading complaint" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && <>
      <View style={s.card}>
        <View style={s.between}><Text style={s.small}>{data.reference} · {data.category}</Text><Badge status={complaintStatusLabels[data.status]} /></View>
        <Text accessibilityRole="header" style={s.section}>{data.title}</Text>
        <Text style={s.body}>{data.description}</Text>
      </View>
      <Facts rows={[['Priority', complaintPriorityOptions.find(([, value]) => value === data.priority)?.[0] ?? data.priority], ['Flat', data.flat], ['Raised', when(data.createdAt)],
        ['Assigned to', data.assignedTo], ['Resolved', data.resolvedAt ? when(data.resolvedAt) : null], ['Closed', data.closedAt ? when(data.closedAt) : null]]} />
      <Text accessibilityRole="header" style={s.section}>Timeline</Text>
      {(data.updates ?? []).map(update => <View key={update.id} style={[s.card, x.update]}>
        <Text style={s.label}>{update.by}{update.status ? ' · ' + complaintStatusLabels[update.status] : ''}</Text>
        {update.note ? <Text style={s.body}>{update.note}</Text> : null}
        <Text style={s.small}>{when(update.at)}</Text>
      </View>)}
      {data.status === 'RESOLVED' && <View style={s.card}>
        <Text style={s.body}>The office marked this resolved. {data.canReopen ? 'Close it if the problem is fixed, or reopen it within 7 days of resolution.' : 'It can no longer be reopened; raise a new complaint if needed.'}</Text>
        {data.canClose && <Button label="Yes, it is fixed — Close" icon="checkmark-circle-outline" onPress={() => setClosing(true)} />}
      </View>}
      {(data.canComment || data.canReopen) && <View style={s.card}>
        <Field label={data.canReopen ? 'Comment, or why it is not fixed' : 'Comment for the society office'} value={note} onChangeText={setNote} maxLength={1000} multiline />
        <Problem text={problem} />
        {data.canComment && <Button label={sending ? 'Sending…' : 'Add Comment'} variant="outline" disabled={sending} onPress={() => void send(commentOnComplaint)} />}
        {data.canReopen && <Button label="Reopen Complaint" icon="refresh" variant="danger" disabled={sending} onPress={() => void send(reopenComplaint)} />}
      </View>}
      {closing && <Confirm title="Close this complaint?" text="Close it only if the problem is fixed. A closed complaint cannot be reopened." action="Close Complaint" danger={false}
        run={async () => { await closeComplaint(data.id); await reload(true); }} onClose={() => setClosing(false)} />}
    </>}
  </Screen>;
}

/* --------------------------------------------------------- contact security */

export function ContactSecurityScreen() {
  const { data, error, busy, reload } = useLoad(getSecurityContacts);
  const [kind, setKind] = useState<AlertKind | ''>('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState('');
  const call = (phone: string) => { void Linking.openURL('tel:' + phone.replace(/[^\d+]/g, '')).catch(() => setProblem('This device cannot make calls. Dial ' + phone + '.')); };
  async function alert() {
    if (!kind || sending) return;
    setSending(true); setProblem(''); setSent('');
    try {
      const result = await alertSecurity(kind, note.trim() || undefined);
      setSent(result.guardsAlerted === 1 ? 'The guard on duty has been alerted.' : result.guardsAlerted + ' guards on duty have been alerted.');
      setKind(''); setNote('');
    } catch (cause) { setProblem(message(cause, 'The alert could not be sent. Call security instead.')); }
    finally { setSending(false); }
  }
  return <Screen title="Contact Security" back={backTo('/home')} loading="Loading contacts" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && <>
      {data.contacts.length ? data.contacts.map(contact => <Row key={contact.key} icon={contact.key === 'emergencyMobile' ? 'alert-circle-outline' : 'call-outline'} title={contact.label}
        subtitle={contact.phone} onPress={() => call(contact.phone)} />)
        : <Notice icon="call-outline" title="No numbers published" text="The society office has not added security or office numbers yet." />}
      {data.officeEmail && <Row icon="mail-outline" title="Society office email" subtitle={data.officeEmail} onPress={() => void Linking.openURL('mailto:' + data.officeEmail)} />}
      {data.officeHours && <Text style={s.small}>Office hours {clock(data.officeHours.opens)} to {clock(data.officeHours.closes)}</Text>}
      {data.gates.length > 0 && <Facts rows={data.gates.map(gate => [gate.name, gate.guardsOnDuty ? gate.guardsOnDuty + ' on duty' : 'No guard on duty'] as [string, string])} />}
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.section}>Alert the guards</Text>
        {data.guardsOnDuty ? <>
          <Text style={s.body}>Sends a notification to {data.guardsOnDuty === 1 ? 'the guard' : 'the ' + data.guardsOnDuty + ' guards'} on duty with your flat. Use it for real problems only; alerts are recorded.</Text>
          <Chips options={data.alertKinds.map(item => [item.label, item.code] as const)} value={kind} onChange={value => setKind(value as AlertKind)} />
          <Field label="Details (optional)" value={note} onChangeText={setNote} maxLength={1000} multiline />
          <Button label={sending ? 'Sending…' : 'Send Alert'} icon="megaphone-outline" variant="danger" disabled={!kind || sending} onPress={() => void alert()} />
        </> : <Text style={s.body}>No guard is signed in on duty right now. Call the numbers above.</Text>}
        {sent ? <Text accessibilityRole="alert" style={s.label}>{sent}</Text> : null}
        <Problem text={problem} />
      </View>
    </>}
  </Screen>;
}

/* ------------------------------------------------------------ visitor pass */

const passTitle = (row: ResidentInvitation) => row.visitorName + (row.visitorCount > 1 ? ' +' + (row.visitorCount - 1) : '');

/** Active invitations of the flat that carry a QR pass; each opens the invitation screen with its QR code. */
export function VisitorPassScreen() {
  const load = useCallback(async (signal: AbortSignal) => {
    // UPCOMING: invitations that can still be used (approved or active, not expired).
    const page = await listInvitations({ status: 'UPCOMING' }, signal);
    return page.items.filter(row => row.hasQr).sort((a, b) => a.expectedArrivalAt.localeCompare(b.expectedArrivalAt));
  }, []);
  const { data, error, busy, reload } = useLoad(load);
  return <Screen title="Visitor Pass" back={backTo('/home')} loading="Loading passes" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}
    header={<Button label="Invite a Guest" icon="person-add-outline" onPress={() => router.push('/invite')} />}>
    {data && <>
      {!data.length && <Notice icon="qr-code-outline" title="No valid passes" text="Invite a guest to create a QR pass. Passes that are used, expired or cancelled are under Visitors." />}
      {data.map(row => <RecordCard key={row.id} name={row.visitorName} title={passTitle(row)} onPress={() => router.push(`/visitor-invitation/${row.id}`)}
        lines={['Arrives ' + when(row.expectedArrivalAt), 'Valid until ' + when(row.expiresAt), row.entryPolicy === 'REUSABLE' ? 'Reusable pass' : 'Single entry']}
        end={<Badge status="Active" />} />)}
    </>}
  </Screen>;
}

/* --------------------------------------------------------- account deletion */

const deletionLabels = { PENDING: 'Requested', CANCELLED: 'Withdrawn', COMPLETED: 'Completed', REJECTED: 'Not processed' } as const;

/** Asks the society office to delete the account. Records the request only; the office processes it. */
export function DeleteAccountScreen() {
  const { data, error, busy, reload } = useLoad(getDeletionRequest);
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const request = data?.request;
  async function send() {
    if (sending || typed.trim().toUpperCase() !== 'DELETE') return;
    setSending(true); setProblem('');
    try { await requestDeletion(reason.trim() || undefined); setTyped(''); setReason(''); await reload(true); }
    catch (cause) { setProblem(message(cause, 'The request could not be sent.')); }
    finally { setSending(false); }
  }
  return <Screen title="Delete Account" back={backTo('/home')} loading="Loading" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && <>
      {request?.status === 'PENDING' ? <View style={s.card}>
        <View style={s.between}><Text accessibilityRole="header" style={s.section}>Deletion requested</Text><Badge status="Pending" /></View>
        <Text style={s.body}>You asked on {when(request.requestedAt)}. Your society office will contact you and process it. Until then you can keep using MyEgate.</Text>
        <Button label="Withdraw Request" variant="outline" onPress={() => setWithdrawing(true)} />
      </View> : <View style={s.card}>
        <Text accessibilityRole="header" style={s.section}>Ask to delete your account</Text>
        <Text style={s.body}>Your society office receives the request and processes it. Records the society must keep, such as gate entries and payments, may be retained as the law requires.</Text>
        {request && <Text style={s.small}>Last request: {deletionLabels[request.status]} ({when(request.cancelledAt ?? request.requestedAt)})</Text>}
        <Field label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={500} multiline />
        <Field label="Type DELETE to confirm" value={typed} onChangeText={setTyped} autoCapitalize="characters" maxLength={10} />
        <Problem text={problem} />
        <Button label={sending ? 'Sending…' : 'Request Deletion'} icon="trash-outline" variant="danger" disabled={sending || typed.trim().toUpperCase() !== 'DELETE'} onPress={() => void send()} />
      </View>}
      {withdrawing && <Confirm title="Withdraw the request?" text="Your account stays as it is." action="Withdraw" danger={false}
        run={async () => { await cancelDeletion(); await reload(true); }} onClose={() => setWithdrawing(false)} />}
    </>}
  </Screen>;
}

const x = StyleSheet.create({
  centre: { alignItems: 'center', gap: 8 },
  text: { textAlign: 'center' },
  update: { gap: 4 },
});
