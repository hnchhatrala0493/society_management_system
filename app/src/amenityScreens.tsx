import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Problem, RecordCard, Screen, Skeleton, clock, day, money } from './components/community';
import { Confirm, LoadMore, PrivatePhoto, usePages } from './components/household';
import { InitialAvatar } from './components/InitialAvatar';
import { PickerField } from './resident';
import { amenityImage, bookAmenity, bookingLabels, cancelBooking, getAmenity, getBooking, listAmenities, listBookings, listSlots, type Amenity, type Booking, type Page } from './services/community';
import { Badge, Button, Field, Icon, Row, color, s } from './ui';
import { Chips, Facts, Notice, message, useLoad, when, type Option } from './visitorScreens';

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hours = (row: Amenity) => row.opensAt && row.closesAt ? (row.openDays.length === 7 ? 'Every day' : row.openDays.map(index => days[index]).join(', ')) + ' · ' + clock(row.opensAt) + ' – ' + clock(row.closesAt) : null;
const charges = (row: { feeMinor: number; depositMinor: number }) => (row.feeMinor ? money(row.feeMinor) : 'Free') + (row.depositMinor ? ' + ' + money(row.depositMinor) + ' deposit' : '');
const list = () => router.canGoBack() ? router.back() : router.replace('/resident/amenities');
const tabs: readonly Option[] = [['All', ''], ['Pending', 'PENDING'], ['Approved', 'APPROVED'], ['Rejected', 'REJECTED'], ['Cancelled', 'CANCELLED'], ['Completed', 'COMPLETED']];

export function AmenitiesScreen() {
  const { data, error, busy, reload } = useLoad(listAmenities);
  return <Screen title="Amenities" loading="Loading amenities" reload={() => void reload()} state={{ error, ready: Boolean(data), refreshing: Boolean(data) && busy }} header={<Row icon="list-outline" title="My Bookings" subtitle="Requests, approvals and history" onPress={() => router.push('/resident/amenities/bookings')} />}>
    {data && !data.items.length && <Notice icon="fitness-outline" title="No amenities yet" text="Your society has not added any amenities." />}
    {data?.items.map(row => <View key={row.id} style={s.card}>
      {row.hasImage && <PrivatePhoto path={amenityImage(row)} icon="fitness-outline" label={'Picture of ' + row.name} wide />}
      <View style={a.row}><InitialAvatar name={row.name} single /><View style={[s.grow, a.copy]}><Text accessibilityRole="header" style={s.section}>{row.name}</Text>{row.location ? <Text style={s.small}>{row.location}</Text> : null}<Text style={s.small}>{charges(row)}</Text></View><Badge status={row.bookable ? 'Available' : 'Closed'} /></View>
      {row.description ? <Text numberOfLines={3} style={s.body}>{row.description}</Text> : null}
      {hours(row) && <Text style={s.small}>{hours(row)}</Text>}
      {row.rules ? <Text numberOfLines={2} style={s.small}>Rules: {row.rules}</Text> : null}
      {row.bookable ? <Button label={'Book ' + row.name} icon="calendar-outline" onPress={() => router.push(`/resident/amenities/${row.id}`)} /> : <Text style={s.small}>Booking is not open for this amenity.</Text>}
    </View>)}
  </Screen>;
}

export function AmenityBookingForm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: row, error, busy, reload } = useLoad(useCallback((signal: AbortSignal) => getAmenity(id, signal), [id]));
  return <Screen title={row?.name ?? 'Amenity'} back={list} loading="Loading amenity" reload={() => void reload()} state={{ error, ready: Boolean(row), refreshing: Boolean(row) && busy }}>
    {row && <>
      {row.hasImage && <PrivatePhoto path={amenityImage(row)} icon="fitness-outline" label={'Picture of ' + row.name} wide />}
      {row.description ? <Text style={s.body}>{row.description}</Text> : null}
      <Facts rows={[['Location', row.location || null], ['Open', hours(row)], ['Booking fee', row.feeMinor ? money(row.feeMinor) : 'Free'], ['Security deposit', row.depositMinor ? money(row.depositMinor) : null], ['Persons', row.maxPersons ? 'Up to ' + row.maxPersons : null], ['Book ahead', 'Up to ' + row.advanceDays + ' days'], ['Approval', row.approvalRequired ? 'By the society office' : 'Automatic'],
        ['Cancel', 'Until ' + row.cancelHours + ' hours before']]} />
      {row.bookable ? <BookingForm key={row.id} amenity={row} /> : <Notice icon="lock-closed-outline" title="Booking is not open" text="Ask your society office." />}
    </>}
  </Screen>;
}

function BookingForm({ amenity }: { amenity: Amenity }) {
  const [form, setForm] = useState({ date: '', startTime: '', persons: '1', purpose: '', notes: '' });
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => { setForm(current => ({ ...current, [key]: value, ...(key === 'date' && { startTime: '' }) })); setError(''); };
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(form.date);
  async function book() {
    const persons = Number(form.persons);
    const problem = !dated ? 'Choose a date.' : !form.startTime ? 'Choose a time slot.' : !Number.isInteger(persons) || persons < 1 ? 'Enter the number of persons.' : amenity.maxPersons && persons > amenity.maxPersons ? 'Up to ' + amenity.maxPersons + ' persons can come.'
      : form.purpose.trim().length < 2 ? 'Enter the purpose.' : !accepted ? 'Accept the rules to continue.' : '';
    setError(problem);
    if (problem || busy) return;
    setBusy(true);
    try {
      const booking = await bookAmenity(amenity.id, { date: form.date, startTime: form.startTime, persons, purpose: form.purpose.trim(), ...(form.notes.trim() && { notes: form.notes.trim() }), acceptTerms: true });
      router.replace(`/resident/amenities/booking/${booking.id}`);
    } catch (cause) { setError(message(cause, 'Could not book.')); setBusy(false); }
  }
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>Book</Text>
    <PickerField mode="date" label="Date" placeholder="Choose a date" value={form.date} onChange={set('date')} />
    {dated && <Slots amenityId={amenity.id} date={form.date} value={form.startTime} onChange={set('startTime')} />}
    <Field label="Persons" value={form.persons} onChangeText={value => set('persons')(value.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={4} />
    <Field label="Purpose" value={form.purpose} onChangeText={set('purpose')} maxLength={120} placeholder="Birthday party" />
    <Field label="Notes (optional)" value={form.notes} onChangeText={set('notes')} multiline maxLength={500} />
    <View style={a.summary}><View style={s.between}><Text style={s.body}>Booking fee</Text><Text style={s.label}>{amenity.feeMinor ? money(amenity.feeMinor) : 'Free'}</Text></View>
      {amenity.depositMinor > 0 && <View style={s.between}><Text style={s.body}>Security deposit</Text><Text style={s.label}>{money(amenity.depositMinor)}</Text></View>}
      <View style={s.between}><Text style={s.section}>Total</Text><Text style={s.section}>{money(amenity.feeMinor + amenity.depositMinor)}</Text></View>
      {amenity.feeMinor + amenity.depositMinor > 0 && <Text style={s.small}>Pay at the society office.</Text>}</View>
    {amenity.rules ? <><Text style={s.label}>Rules</Text><Text style={s.body}>{amenity.rules}</Text></> : null}
    {amenity.cancellationPolicy ? <><Text style={s.label}>Cancellation policy</Text><Text style={s.body}>{amenity.cancellationPolicy}</Text></> : null}
    <Pressable accessibilityRole="checkbox" accessibilityLabel="I accept the rules and the cancellation policy" accessibilityState={{ checked: accepted }} onPress={() => { setAccepted(!accepted); setError(''); }} style={a.check}><Icon name={accepted ? 'checkbox' : 'square-outline'} /><Text style={[s.label, s.grow]}>I accept the rules and the cancellation policy</Text></Pressable>
    <Problem text={error} />
    <Button label={busy ? 'Booking…' : amenity.approvalRequired ? 'Request Booking' : 'Confirm Booking'} disabled={busy} onPress={() => void book()} />
  </View>;
}

/** Slots of one day. Asked again every 30 seconds, because other flats may take them. */
function Slots({ amenityId, date, value, onChange }: { amenityId: string; date: string; value: string; onChange: (value: string) => void }) {
  const { data, error, reload } = useLoad(useCallback((signal: AbortSignal) => listSlots(amenityId, date, signal), [amenityId, date]), true);
  if (error) return <><Problem text={error} /><Button label="Retry" variant="outline" onPress={() => void reload()} /></>;
  if (data?.date !== date) return <Skeleton label="Loading time slots" rows={1} />;
  return <View style={s.field}><Text style={s.label}>Time slot</Text>
    {data.message || !data.slots.length ? <Text style={s.body}>{data.message ?? 'No slots on this day.'}</Text> : <View accessibilityRole="radiogroup" accessibilityLabel="Time slot" style={a.slots}>{data.slots.map(slot => { const chosen = value === slot.startTime && slot.available; return <Pressable key={slot.startTime} accessibilityRole="radio"
      accessibilityLabel={clock(slot.startTime) + ' to ' + clock(slot.endTime) + (slot.available ? '' : ', not available')} accessibilityState={{ checked: chosen, disabled: !slot.available }} disabled={!slot.available} onPress={() => onChange(slot.startTime)} style={[a.slot, chosen && a.chosen, !slot.available && a.taken]}>
      <Text style={[s.label, chosen && { color: color.paper }]}>{clock(slot.startTime)} – {clock(slot.endTime)}</Text><Text style={[s.small, chosen && { color: color.paper }]}>{slot.available ? slot.left > 1 ? slot.left + ' left' : 'Available' : 'Not available'}</Text></Pressable>; })}</View>}
  </View>;
}

export function AmenityBookings() {
  const [status, setStatus] = useState('');
  const pages = usePages<Booking, Page<Booking>>(status, useCallback((page: number, signal?: AbortSignal) => listBookings(status, page, signal), [status]));
  return <Screen title="My Bookings" back={list} loading="Loading bookings" reload={pages.reload} header={<Chips label="Status" options={tabs} value={status} onChange={setStatus} />} state={{ error: pages.error, ready: Boolean(pages.first), refreshing: pages.refreshing }}>
    {!pages.items.length && <Notice icon="calendar-outline" title="No bookings" text={status ? 'No bookings with this status.' : 'Book an amenity and it appears here.'} />}
    {pages.items.map(row => <RecordCard key={row.id} single title={row.amenity} lines={[day(row.date), clock(row.startTime) + ' – ' + clock(row.endTime), row.rejectionReason && 'Reason: ' + row.rejectionReason]} end={<Badge status={bookingLabels[row.status]} />} onPress={() => router.push(`/resident/amenities/booking/${row.id}`)} />)}
    <LoadMore pages={pages} />
  </Screen>;
}

export function AmenityBookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [cancelling, setCancelling] = useState(false);
  const { data: row, error, busy, reload } = useLoad(useCallback((signal: AbortSignal) => getBooking(id, signal), [id]));
  return <Screen title="Booking" back={() => router.canGoBack() ? router.back() : router.replace('/resident/amenities/bookings')} loading="Loading booking" reload={() => void reload()} state={{ error, ready: Boolean(row), refreshing: Boolean(row) && busy }}>
    {row && <>
      <View style={s.card}><View style={a.row}><InitialAvatar name={row.amenity} single /><Text accessibilityRole="header" style={[s.section, s.grow]}>{row.amenity}</Text><Badge status={bookingLabels[row.status]} /></View>
        {row.status === 'PENDING' && <Text style={s.body}>Waiting for the society office. The slot is held for you.</Text>}
        {row.rejectionReason && <Text style={s.error}>Reason: {row.rejectionReason}</Text>}{row.cancelReason && <Text style={s.body}>Cancelled: {row.cancelReason}</Text>}{row.adminRemarks && <Text style={s.body}>Office remarks: {row.adminRemarks}</Text>}</View>
      <Facts rows={[['Date', day(row.date)], ['Slot', clock(row.startTime) + ' – ' + clock(row.endTime)], ['Location', row.location || null], ['Persons', row.persons === null ? null : String(row.persons)], ['Purpose', row.purpose], ['Notes', row.notes || null], ['Booked by', row.resident], ['Flat', row.flat], ['Charges', charges(row)],
        ['Cancel until', row.canCancel && row.cancelUntil ? when(row.cancelUntil) : null]]} />
      {row.cancellationPolicy ? <Text style={s.small}>{row.cancellationPolicy}</Text> : null}
      {row.canCancel ? <Button label="Cancel Booking" variant="danger" onPress={() => setCancelling(true)} /> : ['PENDING', 'APPROVED'].includes(row.status) && <Text style={s.small}>The time to cancel has passed. Contact your society office.</Text>}
      {cancelling && <Confirm title="Cancel this booking?" text="The slot becomes free for other flats." action="Cancel Booking" onClose={() => setCancelling(false)} run={async () => { await cancelBooking(row.id); void reload(); }} />}
    </>}
  </Screen>;
}

const a = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { gap: 2, minWidth: 0 },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { flexGrow: 1, flexBasis: '46%', minHeight: 54, padding: 8, gap: 2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: color.line, borderRadius: 12, backgroundColor: color.paper },
  chosen: { backgroundColor: color.primary, borderColor: color.primary },
  taken: { opacity: 0.45, backgroundColor: color.bg },
  summary: { padding: 12, gap: 6, borderRadius: 12, backgroundColor: color.tint },
  check: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
});
