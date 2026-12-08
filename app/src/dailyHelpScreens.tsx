import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Problem, Screen, clock, day } from './components/community';
import { CardLink, Confirm, LoadMore, PhotoField, PrivatePhoto, usePages } from './components/household';
import { QrCode } from './components/QrCode';
import { PickerField } from './resident';
import {
  createHelperQr, getHelper, getHelperQr, helperAttendance, helperPhotoPath, listHelpers, requestSuspension, revokeHelperQr, saveHelper, setHelperActive, shareHelperQr, type Helper, type HelperAttendance, type HelperQr, type HelperVisit,
} from './services/dailyHelp';
import { uploadPhoto } from './services/files';
import { Badge, Button, Field, IconButton, Row, color, s } from './ui';
import { dayLabels, duration, helperInput, helperProblem, helperStatusLabels, helperTypeLabels, identityLabels, monthRange, moveMonth, workingDays, type Day, type HelperForm, type HelperStatus } from './utils/dailyHelp';
import { Chips, Facts, Notice, message, useLoad, when, type Option } from './visitorScreens';

const back = () => router.canGoBack() ? router.back() : router.replace('/resident/daily-help');
const options = (labels: Record<string, string>): readonly Option[] => Object.entries(labels).map(([value, label]) => [label, value] as const);
const photoOf = (helper: Helper) => helper.hasPhoto ? helperPhotoPath(helper.id) : null;
const workOf = (helper: Helper) => helper.otherWorkType ?? (helper.helperType ? helperTypeLabels[helper.helperType] : helper.category);
const thisMonth = () => { const now = new Date(); return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0'); };
const monthName = (month: string) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date(month + '-15T12:00:00'));
const statusText: Partial<Record<HelperStatus, string>> = { PENDING: 'Waiting for the society office to approve them. They cannot enter yet.', REJECTED: 'The society office did not approve them. Edit the details to ask again.',
  SUSPENDED: 'The society office has suspended them. They cannot enter.', INACTIVE: 'Switched off for your flat. They cannot enter for you.' };

/* --------------------------------------------------------------------- list */

type Filter = 'ALL' | 'APPROVED' | 'PENDING' | 'OFF';
const matches = (helper: Helper, filter: Filter) => filter === 'ALL' || (filter === 'OFF' ? !['APPROVED', 'PENDING'].includes(helper.status) : helper.status === filter);

export function DailyHelpScreen() {
  const [filter, setFilter] = useState<Filter>('ALL');
  const { data, error, busy, reload } = useLoad(listHelpers, true);
  const items = data?.items.filter(helper => matches(helper, filter)) ?? [];
  const counts: [Filter, string, number][] = data ? [['ALL', 'Total', data.summary.total], ['APPROVED', 'Approved', data.summary.approved], ['PENDING', 'Pending', data.summary.pending], ['OFF', 'Inactive', data.summary.inactive]] : [];
  return <Screen title="Daily Help" loading="Loading daily help" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Show" style={d.counts}>{counts.map(([value, label, count]) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: filter === value }}
        accessibilityLabel={label + ', ' + count} onPress={() => setFilter(value)} style={[d.count, filter === value && d.chosenCount]}><Text style={d.number}>{count}</Text><Text style={s.small}>{label}</Text></Pressable>)}</View>
      {data.canManage ? <Button label="Add Daily Help" icon="add-circle-outline" onPress={() => router.push('/resident/daily-help/edit')} /> : <Text style={s.small}>An owner or the primary member of your flat manages daily help.</Text>}
      {!data.items.length ? <Notice icon="people-outline" title="No daily help yet" text="Add the people who work at your home so that the gate knows them." />
        : !items.length && <Notice icon="filter-outline" title="Nobody here" text="No daily help has this status." />}
      {items.map(helper => <CardLink key={helper.id} label={[helper.fullName, workOf(helper), helperStatusLabels[helper.status], helper.inside ? 'inside now' : ''].filter(Boolean).join(', ')} onPress={() => router.push(`/resident/daily-help/${helper.id}`)}>
        <View style={s.between}>
          <PrivatePhoto path={photoOf(helper)} icon="person-outline" label={helper.fullName} name={helper.fullName} size={52} />
          <View style={[s.grow, d.copy]}><Text numberOfLines={1} style={s.section}>{helper.fullName}</Text><Text style={s.small}>{[workOf(helper), helper.maskedMobile].filter(Boolean).join(' · ')}</Text>
            {helper.flat && <Text style={s.small}>Flat {helper.flat}</Text>}</View>
          <View style={d.badges}><Badge status={helperStatusLabels[helper.status]} />{helper.inside && <Badge status="Inside" />}</View>
        </View>
        {helper.lastEntryAt && <Text style={s.small}>Last in {when(helper.lastEntryAt)}{helper.lastExitAt ? ' · Last out ' + when(helper.lastExitAt) : ''}</Text>}
      </CardLink>)}
    </>}
  </Screen>;
}

/* ------------------------------------------------------------------ details */

type Question = { title: string; text: string; action: string; danger?: boolean; run: () => Promise<unknown> };

export function HelperScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [question, setQuestion] = useState<Question>();
  const [asking, setAsking] = useState(false);
  const { data, error, busy, reload } = useLoad(useCallback(async (signal: AbortSignal) => {
    const [helper, attendance] = await Promise.all([getHelper(id, signal), helperAttendance(id, { limit: 5 }, signal)]);
    const qr = helper.canManage && helper.editable && helper.status === 'APPROVED' ? await getHelperQr(id, signal) : undefined;
    return { helper, attendance, qr };
  }, [id]));
  const done = (run: () => Promise<unknown>) => async () => { await run(); void reload(true); };
  const helper = data?.helper, manages = Boolean(helper?.canManage && helper.editable);
  const times = helper && [helper.preferredArrivalTime && 'from ' + clock(helper.preferredArrivalTime), helper.preferredDepartureTime && 'to ' + clock(helper.preferredDepartureTime)].filter(Boolean).join(' ');
  return <Screen title="Daily Help" back={back} loading="Loading details" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && helper && <>
      <View style={[s.card, d.profile]}>
        <PrivatePhoto path={photoOf(helper)} icon="person-outline" label={'Photo of ' + helper.fullName} name={helper.fullName} size={96} />
        <Text accessibilityRole="header" style={[s.section, d.center]}>{helper.fullName}</Text>
        <Text style={s.body}>{workOf(helper)}</Text>
        <View style={d.row}><Badge status={helperStatusLabels[helper.status]} />{helper.inside && <Badge status="Inside" />}</View>
        {statusText[helper.status] && <Text style={[s.body, d.center]}>{statusText[helper.status]}</Text>}
        {helper.rejectionReason && ['REJECTED', 'SUSPENDED'].includes(helper.status) && <Text style={s.error}>Reason: {helper.rejectionReason}</Text>}
      </View>
      <Facts rows={[['Mobile', helper.mobileNumber ?? helper.maskedMobile], ['Flat', helper.flat], ['Working days', workingDays(helper.workingDays) || null], ['Usual time', times || null], ['Last entry', helper.lastEntryAt ? when(helper.lastEntryAt) : 'Not yet'],
        ['Last exit', helper.lastExitAt ? when(helper.lastExitAt) : null], ['Identity', helper.identityType && helper.identityLast4 ? identityLabels[helper.identityType] + ' ending ' + helper.identityLast4 : null],
        ['Verified by office', helper.verificationStatus === 'VERIFIED' ? 'Yes' : null], ['Emergency contact', helper.emergencyContact ? helper.emergencyContact.name + ', ' + helper.emergencyContact.mobileNumber : null], ['Address', helper.address]]} />
      {data.qr && <EntryQr helper={helper} qr={data.qr} ask={setQuestion} done={done} />}
      <Text accessibilityRole="header" style={s.section}>This month</Text>
      <Totals attendance={data.attendance} />
      {data.attendance.items.map(visit => <VisitCard key={visit.id} visit={visit} />)}
      <Row icon="calendar-outline" title="Attendance History" subtitle="Entries and exits, month by month" onPress={() => router.push(`/resident/daily-help/attendance?id=${helper.id}`)} />
      {manages && <>
        <Button label="Edit Details" icon="create-outline" onPress={() => router.push(`/resident/daily-help/edit?id=${helper.id}`)} />
        {helper.isActive ? <Button label="Deactivate" icon="pause-circle-outline" variant="outline" onPress={() => setQuestion({ title: 'Deactivate ' + helper.fullName + '?', action: 'Deactivate',
          text: 'The gate will not admit them for your flat, and their QR code stops working. Their history is kept and you can reactivate them later.', run: done(() => setHelperActive(helper.id, false)) })} />
          : helper.status === 'INACTIVE' && <Button label="Reactivate" icon="play-circle-outline" variant="outline" onPress={() => setQuestion({ title: 'Reactivate ' + helper.fullName + '?', action: 'Reactivate', danger: false,
            text: 'They may enter again if the society office has approved them.', run: done(() => setHelperActive(helper.id, true)) })} />}
        {helper.suspensionRequestedAt ? <Text style={s.small}>You asked the society office to suspend this person on {when(helper.suspensionRequestedAt)}.</Text>
          : asking ? <SuspensionRequest helper={helper} onDone={() => { setAsking(false); void reload(true); }} onClose={() => setAsking(false)} />
            : <Button label="Ask Office to Suspend" icon="alert-circle-outline" variant="danger" onPress={() => setAsking(true)} />}
      </>}
      {question && <Confirm {...question} onClose={() => setQuestion(undefined)} />}
    </>}
  </Screen>;
}

function EntryQr({ helper, qr, ask, done }: { helper: Helper; qr: HelperQr; ask: (question: Question) => void; done: (run: () => Promise<unknown>) => () => Promise<void> }) {
  const [error, setError] = useState('');
  const token = qr.token;
  const create = done(() => createHelperQr(helper.id));
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Entry QR code</Text>
    {token ? <>
      <View style={d.profile}><QrCode value={token} label={'Entry QR code of ' + helper.fullName} /><Text style={s.small}>Works until {when(qr.expiresAt)}. Give it only to {helper.fullName}.</Text></View>
      <Button label="Share QR Code" icon="share-outline" onPress={() => { setError(''); shareHelperQr(token).catch(cause => setError(message(cause, 'Could not share the code.'))); }} />
      <Button label="Make a New Code" icon="refresh" variant="outline" onPress={() => ask({ title: 'Make a new QR code?', text: 'The present code stops working at once.', action: 'Make New Code', run: create })} />
      <Button label="Cancel This Code" variant="ghost" onPress={() => ask({ title: 'Cancel the QR code?', text: 'It stops working at once. The guard can still look them up by name.', action: 'Cancel Code', run: done(() => revokeHelperQr(helper.id)) })} />
    </> : <>
      <Text style={s.body}>The guard scans the code to find this person quickly. It works for 30 days.</Text>
      <Button label="Make a QR Code" icon="qr-code-outline" variant="outline" onPress={() => ask({ title: 'Make a QR code?', text: 'Share it with ' + helper.fullName + ' only.', action: 'Make QR Code', danger: false, run: create })} />
    </>}
    <Problem text={error} />
  </View>;
}

function SuspensionRequest({ helper, onDone, onClose }: { helper: Helper; onDone: () => void; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send() {
    if (busy) return;
    if (reason.trim().length < 3) { setError('Say why.'); return; }
    setBusy(true);
    setError('');
    try { await requestSuspension(helper.id, reason.trim()); onDone(); } catch (cause) { setError(message(cause, 'Could not send the request.')); setBusy(false); }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Ask the office to suspend {helper.fullName}</Text>
    <Text style={s.body}>Suspension stops them from entering the whole society. The office decides. To stop them for your flat only, deactivate them.</Text>
    <Field label="Reason" value={reason} onChangeText={setReason} maxLength={300} multiline />
    <Problem text={error} />
    <Button label={busy ? 'Sending…' : 'Send Request'} variant="danger" disabled={busy} onPress={() => void send()} />
    <Button label="Cancel" variant="outline" disabled={busy} onPress={onClose} />
  </View>;
}

/* --------------------------------------------------------------- attendance */

const Totals = ({ attendance }: { attendance: HelperAttendance }) => <View style={d.counts}>
  {([['Days present', String(attendance.summary.daysPresent)], ['Visits', String(attendance.summary.visits)], ['Time inside', duration(attendance.summary.totalMinutes)]] as const)
    .map(([label, value]) => <View key={label} accessible accessibilityLabel={label + ': ' + value} style={d.count}><Text numberOfLines={1} adjustsFontSizeToFit style={d.number}>{value}</Text><Text style={s.small}>{label}</Text></View>)}
</View>;
const VisitCard = ({ visit }: { visit: HelperVisit }) => <View style={s.card}>
  <View style={s.between}><Text style={s.label}>{duration(visit.durationMinutes)}</Text><Badge status={visit.status === 'INSIDE' ? 'Inside' : 'Completed'} /></View>
  <Text style={s.small}>In: {when(visit.inAt)}{visit.entryGate ? ' · ' + visit.entryGate : ''}{visit.entryMethod === 'QR' ? ' · QR' : ''}</Text>
  {visit.outAt && <Text style={s.small}>Out: {when(visit.outAt)}{visit.exitGate ? ' · ' + visit.exitGate : ''}</Text>}
</View>;

export function HelperAttendanceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [month, setMonth] = useState(thisMonth);
  const pages = usePages<HelperVisit, HelperAttendance>(id + month, useCallback((page: number, signal?: AbortSignal) => helperAttendance(id, { ...monthRange(month), page, limit: 20 }, signal), [id, month]));
  return <Screen title="Attendance" back={back} loading="Loading attendance" reload={pages.reload} state={{ error: pages.error, ready: Boolean(pages.first), refreshing: pages.refreshing }}
    header={<View style={s.between}><IconButton name="chevron-back" label="Previous month" onPress={() => setMonth(moveMonth(month, -1))} /><Text accessibilityLiveRegion="polite" style={s.section}>{monthName(month)}</Text>
      {month < thisMonth() ? <IconButton name="chevron-forward" label="Next month" onPress={() => setMonth(moveMonth(month, 1))} /> : <View style={s.headerSide} />}</View>}>
    {pages.first && <>
      <Totals attendance={pages.first} />
      {!pages.items.length ? <Notice icon="calendar-outline" title="No visits" text="The gate recorded no visits in this month." /> : <>
        <View style={s.card}><Text accessibilityRole="header" style={s.section}>Day by day</Text>{pages.first.days.map(item => <View key={item.date} style={s.between}><Text style={s.label}>{day(item.date)}</Text>
          <Text style={s.small}>{item.visits === 1 ? '1 visit' : item.visits + ' visits'} · {duration(item.minutes)}</Text></View>)}</View>
        <Text accessibilityRole="header" style={s.section}>Entries and exits</Text>
        {pages.items.map(visit => <VisitCard key={visit.id} visit={visit} />)}
      </>}
      <LoadMore pages={pages} />
    </>}
  </Screen>;
}

/* --------------------------------------------------------------------- form */

export function HelperEditor() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error, busy, reload } = useLoad(useCallback(async (signal: AbortSignal) => ({ helper: id ? await getHelper(id, signal) : undefined }), [id]));
  return <Screen title={id ? 'Edit Daily Help' : 'Add Daily Help'} back={back} loading="Loading" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }}>
    {data && <HelperFields key={data.helper?.id ?? 'new'} helper={data.helper} />}
  </Screen>;
}

function HelperFields({ helper }: { helper?: Helper }) {
  const onFile = helper?.identityType ?? null;
  const [form, setForm] = useState<HelperForm>({ fullName: helper?.fullName ?? '', mobile: helper?.mobileNumber ?? '', helperType: helper?.helperType ?? '', otherWork: helper?.otherWorkType ?? '', address: helper?.address ?? '', identityType: onFile ?? '',
    identityNumber: '', contactName: helper?.emergencyContact?.name ?? '', contactMobile: helper?.emergencyContact?.mobileNumber ?? '', days: (helper?.workingDays ?? []) as Day[], arrival: helper?.preferredArrivalTime ?? '', departure: helper?.preferredDepartureTime ?? '' });
  const [photo, setPhoto] = useState<string | null>(null);
  // Once saved, a retry after a failed photo upload updates the same person instead of adding another.
  const [savedId, setSavedId] = useState(helper?.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: Exclude<keyof HelperForm, 'days'>) => (value: string) => setForm(current => ({ ...current, [key]: value }));
  const toggle = (value: Day) => setForm(current => ({ ...current, days: current.days.includes(value) ? current.days.filter(item => item !== value) : [...current.days, value] }));
  async function save() {
    if (busy) return;
    const problem = helperProblem(form, onFile);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await saveHelper(helperInput(form, onFile), savedId);
      setSavedId(result.id);
      if (photo) await uploadPhoto(helperPhotoPath(result.id), photo).catch(cause => { throw new Error('The details are saved, but the photo was not: ' + message(cause, 'upload failed') + ' Try again or undo the photo.'); });
      back();
    } catch (cause) { setError(message(cause, 'Could not save.')); setBusy(false); }
  }
  return <>
    <Text style={s.body}>{helper?.status === 'APPROVED' ? 'Changing the name, mobile number, work, identity or photo needs the society office to approve again.' : 'The society office approves new daily help before the gate admits them.'}</Text>
    <PhotoField label="Photo (recommended)" uri={photo} path={helper ? photoOf(helper) : null} onChange={setPhoto} />
    <Field label="Full name" value={form.fullName} onChangeText={set('fullName')} maxLength={80} />
    <Field label="Mobile number" value={form.mobile} onChangeText={set('mobile')} maxLength={16} keyboardType="phone-pad" />
    <Chips label="Kind of help" options={options(helperTypeLabels)} value={form.helperType} onChange={set('helperType')} />
    {form.helperType === 'OTHER' && <Field label="What work do they do?" value={form.otherWork} onChangeText={set('otherWork')} maxLength={60} />}
    <View style={s.field}><Text style={s.label}>Working days (optional)</Text><View accessibilityLabel="Working days" style={d.days}>{(Object.keys(dayLabels) as Day[]).map(value => {
      const on = form.days.includes(value);
      return <Pressable key={value} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={dayLabels[value]} onPress={() => toggle(value)} style={[d.day, on && d.dayOn]}><Text style={[d.dayText, on && d.dayTextOn]}>{dayLabels[value]}</Text></Pressable>;
    })}</View></View>
    <PickerField mode="time" label="Usual arrival (optional)" placeholder="Choose a time" value={form.arrival} onChange={set('arrival')} />
    <PickerField mode="time" label="Usual departure (optional)" placeholder="Choose a time" value={form.departure} onChange={set('departure')} />
    <Chips label="Identity document (optional)" options={[['None', ''], ...options(identityLabels)]} value={form.identityType} onChange={set('identityType')} />
    {form.identityType ? <View style={s.field}>
      <Field label="Document number" value={form.identityNumber} onChangeText={set('identityNumber')} maxLength={30} autoCapitalize="characters" autoCorrect={false}
        placeholder={form.identityType === onFile && helper?.identityLast4 ? 'On file, ending ' + helper.identityLast4 : undefined} />
      <Text style={s.small}>MyEgate keeps only the last 4 characters.</Text>
    </View> : null}
    <Field label="Address (optional)" value={form.address} onChangeText={set('address')} maxLength={300} multiline />
    <Field label="Emergency contact name (optional)" value={form.contactName} onChangeText={set('contactName')} maxLength={80} />
    <Field label="Emergency contact number (optional)" value={form.contactMobile} onChangeText={set('contactMobile')} maxLength={16} keyboardType="phone-pad" />
    <Problem text={error} />
    <Button label={busy ? 'Saving…' : helper ? 'Save Changes' : 'Send for Approval'} disabled={busy} onPress={() => void save()} />
  </>;
}

const d = StyleSheet.create({
  counts: { flexDirection: 'row', gap: 8 },
  count: { flex: 1, minHeight: 68, alignItems: 'center', justifyContent: 'center', gap: 2, padding: 8, borderRadius: 16, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper },
  chosenCount: { borderColor: color.primary, backgroundColor: color.tint },
  number: { fontSize: 20, fontWeight: '800', color: color.ink },
  copy: { gap: 2, minWidth: 0 },
  badges: { gap: 4, alignItems: 'flex-end' },
  profile: { alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', gap: 6 },
  center: { textAlign: 'center' },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  day: { minWidth: 48, minHeight: 44, paddingHorizontal: 10, borderRadius: 22, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: color.primary, borderColor: color.primary },
  dayText: { fontSize: 13, fontWeight: '700', color: color.muted },
  dayTextOn: { color: '#fff' },
});
