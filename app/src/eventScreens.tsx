import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Problem, RecordCard, Screen, money } from './components/community';
import { Confirm, LoadMore, PrivatePhoto, usePages } from './components/household';
import { QrCode } from './components/QrCode';
import { cancelRsvp, eventImage, getEvent, listEvents, saveRsvp, type Page, type SocietyEvent } from './services/community';
import { Badge, Button, Field, IconButton, color, s } from './ui';
import { Chips, Facts, Notice, message, useLoad, when, type Option } from './visitorScreens';

const tabs: readonly Option[] = [['Upcoming', 'UPCOMING'], ['Ongoing', 'ONGOING'], ['Past', 'PAST']];
const list = () => router.canGoBack() ? router.back() : router.replace('/resident/events');
const kind = (event: SocietyEvent) => event.eventType.charAt(0) + event.eventType.slice(1).toLowerCase();
const going = (event: SocietyEvent) => event.rsvp?.status === 'CONFIRMED' ? event.rsvp : null;
const badge = (event: SocietyEvent) => event.status === 'CANCELLED' ? 'Cancelled' : going(event) ? 'Going' : event.status === 'COMPLETED' || event.phase === 'PAST' ? 'Completed' : event.phase === 'ONGOING' ? 'Active' : event.canRsvp ? 'RSVP open' : null;

export function EventsScreen() {
  const [phase, setPhase] = useState('UPCOMING');
  const pages = usePages<SocietyEvent, Page<SocietyEvent>>(phase, useCallback((page: number, signal?: AbortSignal) => listEvents(phase, page, signal), [phase]));
  return <Screen title="Events" loading="Loading events" reload={pages.reload} header={<Chips role="tab" options={tabs} value={phase} onChange={setPhase} />} state={{ error: pages.error, ready: Boolean(pages.first), refreshing: pages.refreshing }}>
    {!pages.items.length && <Notice icon="calendar-outline" title={phase === 'UPCOMING' ? 'No upcoming events' : phase === 'ONGOING' ? 'Nothing is on now' : 'No past events'} text="Events of your society appear here." />}
    {pages.items.map(event => { const state = badge(event); return <RecordCard key={event.id} single title={event.title} lines={[when(event.startsAt), [event.venue, kind(event)].filter(Boolean).join(' · '), going(event) && going(event)!.total + ' people of your flat']} end={state && <Badge status={state} />} onPress={() => router.push(`/resident/events/${event.id}`)}>
      {event.hasImage && <PrivatePhoto path={eventImage(event)} icon="calendar-outline" label={'Picture of ' + event.title} wide />}
    </RecordCard>; })}
    <LoadMore pages={pages} />
  </Screen>;
}

const tokenText = { USED: 'Already used', INVALID: 'No longer valid', EXPIRED: 'Expired' } as const;

export function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const { data: event, error, busy, reload } = useLoad(useCallback((signal: AbortSignal) => getEvent(id, signal), [id]), !editing);
  const rsvp = event ? going(event) : null;
  const state = event ? badge(event) : null;
  return <Screen title="Event" back={list} loading="Loading event" reload={() => void reload()} state={{ error, ready: Boolean(event), refreshing: Boolean(event) && busy }}>
    {event && <>
      <View style={s.card}>
        {event.hasImage && <PrivatePhoto path={eventImage(event)} icon="calendar-outline" label={'Picture of ' + event.title} wide />}
        <View style={s.between}><Text accessibilityRole="header" style={[s.heading, s.grow]}>{event.title}</Text>{state && <Badge status={state} />}</View>
        {event.cancelReason && <Text style={s.error}>{event.cancelReason}</Text>}
        {event.description ? <Text style={s.body}>{event.description}</Text> : null}
      </View>
      {rsvp && <View style={[s.card, e.centered]}>
        <Text accessibilityRole="header" style={s.section}>Your flat is going</Text>
        <Text style={s.body}>{rsvp.total} {rsvp.total === 1 ? 'person' : 'people'}: {[[rsvp.adults, 'adult', 'adults'], [rsvp.children, 'child', 'children'], [rsvp.guests, 'guest', 'guests']].filter(([count]) => count).map(([count, one, many]) => count + ' ' + (count === 1 ? one : many)).join(', ')}</Text>
        {rsvp.guestNames.length > 0 && <Text style={s.small}>Guests: {rsvp.guestNames.join(', ')}</Text>}
        {rsvp.amountMinor > 0 && <View style={s.between}><Text style={s.label}>{money(rsvp.amountMinor)}</Text><Badge status={rsvp.paymentStatus === 'PAID' ? 'Paid' : 'Payment due'} /></View>}
        {rsvp.paymentStatus === 'DUE' && <Text style={[s.small, e.text]}>Pay at the society office, which records the payment.</Text>}
        {rsvp.token && rsvp.tokenStatus === 'ACTIVE' && <><QrCode value={rsvp.token} label={'Event token for ' + event.title} /><Text style={s.small}>Event token</Text><Text selectable style={e.code}>{rsvp.token}</Text>
          <Text style={[s.small, e.text]}>Show it at the event entrance. {event.singleEntry ? 'It works once, for everybody in your RSVP.' : 'Your people may arrive separately.'} It is not a gate pass.</Text></>}
        {rsvp.token && rsvp.tokenStatus && rsvp.tokenStatus !== 'ACTIVE' && <Text style={s.label}>Event token: {tokenText[rsvp.tokenStatus]}</Text>}
        {rsvp.checkedIn > 0 && <Text style={s.small}>{rsvp.checkedIn} of {rsvp.total} checked in {when(rsvp.checkedInAt)}</Text>}
      </View>}
      <Facts rows={[['Type', kind(event)], ['Venue', event.venue], ['Starts', when(event.startsAt)], ['Ends', event.endsAt && when(event.endsAt)], ['RSVP opens', event.rsvpOpensAt && when(event.rsvpOpensAt)], ['RSVP until', event.rsvpClosesAt && when(event.rsvpClosesAt)], ['Places left', event.available === null ? null : String(event.available)],
        ['Per flat', event.maxPerFlat === null ? null : 'Up to ' + event.maxPerFlat + ' people'], ['Guests', event.guestsAllowed ? 'Allowed' : 'Residents only'], ['Fee', event.feeMinor ? money(event.feeMinor) + ' per person' : 'Free'], ['Instructions', event.instructions || null]]} />
      {event.rsvp?.status === 'CANCELLED' && event.status === 'PUBLISHED' && <Text style={s.body}>Your RSVP is cancelled.</Text>}
      {editing ? <RsvpForm event={event} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} /> : <>
        {event.canRsvp ? rsvp ? rsvp.checkedIn === 0 && <>
          {rsvp.paymentStatus !== 'PAID' && <Button label="Change RSVP" icon="create-outline" onPress={() => setEditing(true)} />}
          <Button label="Cancel RSVP" variant="danger" onPress={() => setCancelling(true)} /></> : <Button label="RSVP" icon="checkmark-circle-outline" onPress={() => setEditing(true)} />
          : event.rsvpMessage && event.status !== 'CANCELLED' && <Text style={s.body}>{event.rsvpMessage}</Text>}
      </>}
      {cancelling && <Confirm title="Cancel your RSVP?" text="Your event token stops working and the places are released." action="Cancel RSVP" onClose={() => setCancelling(false)} run={async () => { await cancelRsvp(event.id); void reload(); }} />}
    </>}
  </Screen>;
}

function Stepper({ label, value, min = 0, max, onChange }: { label: string; value: number; min?: number; max: number; onChange: (value: number) => void }) {
  return <View style={s.between}><Text style={[s.label, s.grow]}>{label}</Text><IconButton name="remove-circle-outline" label={'Fewer ' + label.toLowerCase()} onPress={() => onChange(Math.max(min, value - 1))} />
    <Text accessibilityLabel={label + ': ' + value} style={e.number}>{value}</Text><IconButton name="add-circle-outline" label={'More ' + label.toLowerCase()} onPress={() => onChange(Math.max(min, Math.min(max, value + 1)))} /></View>;
}

function RsvpForm({ event, onClose, onSaved }: { event: SocietyEvent; onClose: () => void; onSaved: () => void }) {
  const present = going(event);
  const [form, setForm] = useState({ adults: present?.adults ?? 1, children: present?.children ?? 0, guests: present?.guests ?? 0, guestNames: present?.guestNames.join(', ') ?? '', notes: present?.notes ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = form.adults + form.children + form.guests;
  // The server decides again; these limits only stop choices that it would refuse.
  const limit = Math.min(event.maxPerFlat ?? 100, event.available === null ? 100 : event.available + (present?.total ?? 0));
  const room = limit - total;
  async function save() {
    if (busy) return;
    if (!total) { setError('Choose at least one person.'); return; }
    setBusy(true);
    setError('');
    try {
      await saveRsvp(event.id, { adults: form.adults, children: form.children, guests: form.guests, guestNames: form.guests ? form.guestNames.split(',').map(name => name.trim()).filter(Boolean).slice(0, form.guests) : [], notes: form.notes.trim() }, Boolean(present));
      onSaved();
    } catch (cause) { setError(message(cause, 'Could not save your RSVP.')); setBusy(false); }
  }
  const step = (key: 'adults' | 'children' | 'guests', label: string) => <Stepper label={label} value={form[key]} max={form[key] + Math.max(0, room)} onChange={value => setForm(current => ({ ...current, [key]: value }))} />;
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.section}>{present ? 'Change RSVP' : 'Who is coming?'}</Text>
    {step('adults', 'Adults')}{step('children', 'Children')}{event.guestsAllowed && step('guests', 'Guests')}
    {form.guests > 0 && <Field label="Guest names, separated by commas (optional)" value={form.guestNames} onChangeText={guestNames => setForm(current => ({ ...current, guestNames }))} maxLength={500} />}
    <Field label="Notes (optional)" value={form.notes} onChangeText={notes => setForm(current => ({ ...current, notes }))} multiline maxLength={300} />
    <View style={e.summary}><Text style={s.section}>Total: {total} {total === 1 ? 'person' : 'people'}</Text><Text style={s.label}>{event.feeMinor ? money(event.feeMinor * total) : 'Free'}</Text></View>
    {room <= 0 && <Text style={s.small}>{limit <= 0 ? 'No places are left.' : 'This is the most your flat can register.'}</Text>}
    <Problem text={error} />
    <Button label={busy ? 'Saving…' : present ? 'Save RSVP' : 'Confirm RSVP'} disabled={busy || !total || total > limit} onPress={() => void save()} />
    <Button label="Not Now" variant="ghost" disabled={busy} onPress={onClose} />
  </View>;
}

const e = StyleSheet.create({
  centered: { alignItems: 'center' },
  text: { textAlign: 'center' },
  code: { fontSize: 18, fontWeight: '800', letterSpacing: 1, color: color.ink },
  number: { minWidth: 28, fontSize: 18, fontWeight: '800', textAlign: 'center', color: color.ink },
  summary: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 12, borderRadius: 12, backgroundColor: color.tint },
});
