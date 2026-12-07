import { useMutation } from '@tanstack/react-query';
import { Download, Plus, Search } from 'lucide-react';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { csv } from '../csv';
import { localTime, roleLabel } from '../format';
import type { Society } from '../types';
import { AskText, Check, Drawer, imageContent, Input, Listing, Pages, Pick, PrivateImage, rupees, saveBlob, Status, Tabs, toIso, toLocal, toMinor, useList, useWrite, type Pagination } from './management';

/* Society events, RSVPs and attendance. Needs events:manage; the API enforces it. */
type Event = { id: string; title: string; description: string; eventType: string; venue: string | null; startsAt: string; endsAt: string | null; status: string; phase: string; hasImage: boolean; rsvpOpensAt: string | null; rsvpClosesAt: string | null; capacity: number | null; available: number | null;
  maxPerFlat: number | null; guestsAllowed: boolean; tokensEnabled: boolean; singleEntry: boolean; feeMinor: number; instructions: string; cancelReason: string | null; registered: number };
type Detail = Event & { stats: { registeredFlats: number; attendees: number; adults: number; children: number; guests: number; available: number | null; checkedIn: number; pendingCheckIn: number; cancelledRsvps: number } };
type Rsvp = { id: string; flat: string | null; resident: string; adults: number; children: number; guests: number; guestNames: string[]; total: number; notes: string; status: string; amountMinor: number; paymentStatus: string; token: string | null; checkedIn: number; checkedInAt: string | null };
type Listed<T> = { items: T[]; pagination: Pagination };
const base = '/admin/events';
const types = ['LUNCH', 'DINNER', 'FESTIVAL', 'BIRTHDAY', 'GATHERING', 'CULTURAL', 'MEETING', 'SPORTS', 'OTHER'];

export function EventManagement({ society }: { society: Society }) {
  const listKey = ['society', society.id, 'events-admin'];
  const [status, setStatus] = useState<'' | 'DRAFT' | 'PUBLISHED' | 'COMPLETED' | 'CANCELLED'>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Event | 'new'>();
  const [open, setOpen] = useState<string>();
  const q = useDeferredValue(search.trim());
  const list = useList<Listed<Event>>(listKey, base, { status, search: q, page, limit: 20 });
  if (open) return <EventDashboard society={society} listKey={listKey} id={open} onBack={() => setOpen(undefined)} />;
  return <section className="manage" aria-label="Events">
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search events</span><input type="search" maxLength={60} placeholder="Search events" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Tabs label="Status" value={status} onChange={value => { setStatus(value); setPage(1); }} options={[['', 'All'], ['DRAFT', 'Drafts'], ['PUBLISHED', 'Published'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']]} />
      <Button className="service-add" onClick={() => setEditing('new')}><Plus size={17} />New event</Button>
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? q || status ? 'No events match.' : 'No events yet. Create one to invite your residents.' : undefined}>
      <div className="panel manage-table stack"><table><thead><tr><th>Event</th><th>When</th><th>Venue</th><th>Registered</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><AvatarCell name={row.title} single><button type="button" className="text-button" onClick={() => setOpen(row.id)}>{row.title}</button><small>{roleLabel(row.eventType)}{row.feeMinor > 0 && ' · ' + rupees(row.feeMinor) + ' per person'}</small></AvatarCell></td>
        <td data-label="When">{localTime(row.startsAt, society.timezone)}</td><td data-label="Venue">{row.venue ?? '—'}</td><td data-label="Registered">{row.registered}{row.capacity !== null && ' of ' + row.capacity}</td><td data-label="Status"><Status value={row.status} /></td>
        <td><div className="manage-actions"><Button variant="outline" onClick={() => setOpen(row.id)}>Open</Button>{['DRAFT', 'PUBLISHED'].includes(row.status) && <Button variant="outline" onClick={() => setEditing(row)}>Edit</Button>}</div></td></tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {editing && <EventForm listKey={listKey} event={editing === 'new' ? null : editing} onClose={() => setEditing(undefined)} />}
  </section>;
}

function EventForm({ listKey, event: row, onClose }: { listKey: readonly unknown[]; event: Event | null; onClose: () => void }) {
  const [value, setValue] = useState({ title: row?.title ?? '', description: row?.description ?? '', eventType: row?.eventType ?? 'GATHERING', venue: row?.venue ?? '', startsAt: toLocal(row?.startsAt ?? null), endsAt: toLocal(row?.endsAt ?? null), rsvpOpensAt: toLocal(row?.rsvpOpensAt ?? null), rsvpClosesAt: toLocal(row?.rsvpClosesAt ?? null),
    capacity: row?.capacity?.toString() ?? '', maxPerFlat: String(row?.maxPerFlat ?? 5), guestsAllowed: row?.guestsAllowed ?? false, tokensEnabled: row?.tokensEnabled ?? true, singleEntry: row?.singleEntry ?? true, fee: String((row?.feeMinor ?? 0) / 100), instructions: row?.instructions ?? '' });
  const [image, setImage] = useState<File>();
  const set = (change: Partial<typeof value>) => setValue(current => ({ ...current, ...change }));
  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      const data = { title: value.title.trim(), description: value.description, eventType: value.eventType, venue: value.venue.trim(), startsAt: toIso(value.startsAt), endsAt: toIso(value.endsAt), ...((value.rsvpOpensAt || row) && { rsvpOpensAt: toIso(value.rsvpOpensAt) }), rsvpClosesAt: toIso(value.rsvpClosesAt || value.startsAt),
        capacity: value.capacity ? Number(value.capacity) : null, maxPerFlat: Number(value.maxPerFlat), guestsAllowed: value.guestsAllowed, tokensEnabled: value.tokensEnabled, singleEntry: value.singleEntry, feeMinor: toMinor(value.fee), instructions: value.instructions };
      const content = image && await imageContent(image);
      const saved = row ? await request<Event>(base + '/' + row.id, { method: 'PATCH', data }) : await request<Event>(base, { method: 'POST', data });
      if (content) await request(base + '/' + saved.id + '/image', { method: 'POST', data: { content } });
      if (publish) await request(base + '/' + saved.id + '/publish', { method: 'POST', data: {} });
      return publish;
    },
    onSuccess: async publish => { toast.success(publish ? 'Event published. Residents are notified.' : 'Event saved.'); await Promise.all([queryClient.invalidateQueries({ queryKey: listKey }), queryClient.invalidateQueries({ queryKey: ['image'] })]); onClose(); },
    onError: async error => { toast.error(errorMessage(error)); await queryClient.invalidateQueries({ queryKey: listKey }); },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const publish = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'publish';
    if (value.endsAt <= value.startsAt) toast.error('The event must end after it starts.'); else save.mutate(publish);
  };
  const time = (key: 'startsAt' | 'endsAt' | 'rsvpOpensAt' | 'rsvpClosesAt', label: string, required: boolean, hint?: string) => <Input label={label} hint={hint}>{id => <input id={id} type="datetime-local" required={required} value={value[key]} onChange={event => set({ [key]: event.target.value })} />}</Input>;
  return <Drawer title={row ? 'Edit event' : 'New event'} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={save.isPending}>
    <Input label="Title">{id => <input id={id} required maxLength={120} value={value.title} onChange={event => set({ title: event.target.value })} />}</Input>
    <div className="action-row"><Input label="Type">{id => <select id={id} value={value.eventType} onChange={event => set({ eventType: event.target.value })}>{types.map(type => <option key={type} value={type}>{roleLabel(type)}</option>)}</select>}</Input>
      <Input label="Venue">{id => <input id={id} required maxLength={120} value={value.venue} onChange={event => set({ venue: event.target.value })} />}</Input></div>
    <Input label="Description">{id => <textarea id={id} rows={4} maxLength={3000} value={value.description} onChange={event => set({ description: event.target.value })} />}</Input>
    <div className="action-row">{time('startsAt', 'Starts', true)}{time('endsAt', 'Ends', true)}</div>
    <div className="action-row">{time('rsvpOpensAt', 'RSVP opens (optional)', false)}{time('rsvpClosesAt', 'RSVP closes', false, 'Empty: when the event starts')}</div>
    <div className="action-row"><Input label="Maximum capacity" hint="Empty: no limit">{id => <input id={id} type="number" min={1} max={100000} value={value.capacity} onChange={event => set({ capacity: event.target.value })} />}</Input>
      <Input label="Maximum persons per flat">{id => <input id={id} type="number" required min={1} max={100} value={value.maxPerFlat} onChange={event => set({ maxPerFlat: event.target.value })} />}</Input></div>
    <Input label="Fee per person (INR)" hint="0 for a free event. The society office collects the fee.">{id => <input id={id} type="number" required min={0} step="0.01" value={value.fee} onChange={event => set({ fee: event.target.value })} />}</Input>
    <Check label="Residents may bring guests" checked={value.guestsAllowed} onChange={guestsAllowed => set({ guestsAllowed })} />
    <Check label="Create an entry token (QR code) for each RSVP" checked={value.tokensEnabled} onChange={tokensEnabled => set({ tokensEnabled })} />
    {value.tokensEnabled && <Check label="A token can be used once (off: people of a flat may arrive separately)" checked={value.singleEntry} onChange={singleEntry => set({ singleEntry })} />}
    <Input label="Instructions for residents">{id => <textarea id={id} rows={2} maxLength={1000} value={value.instructions} onChange={event => set({ instructions: event.target.value })} />}</Input>
    <Input label={row?.hasImage ? 'Replace image' : 'Image (optional)'}>{id => <input id={id} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setImage(event.target.files?.[0])} />}</Input>
    <div className="action-foot"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" variant={row?.status === 'PUBLISHED' ? undefined : 'outline'}>{save.isPending ? 'Saving…' : row?.status === 'PUBLISHED' ? 'Save changes' : 'Save draft'}</Button>{row?.status !== 'PUBLISHED' && <Button type="submit" value="publish">Publish</Button>}</div>
  </fieldset></form></Drawer>;
}

function EventDashboard({ society, listKey, id, onBack }: { society: Society; listKey: readonly unknown[]; id: string; onBack: () => void }) {
  const result = useList<Detail>(listKey, base + '/' + id);
  const [status, setStatus] = useState('CONFIRMED');
  const [entry, setEntry] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<{ title: string; label: string; action: string; max?: number; send: (text: string) => void }>();
  const q = useDeferredValue(search.trim());
  const filter = { status: entry ? '' : status, entry, search: q };
  const rsvps = useList<Listed<Rsvp>>(listKey, base + '/' + id + '/rsvps', { ...filter, page, limit: 20 });
  const write = useWrite(listKey, () => setAsking(undefined));
  const row = result.data;
  const exporting = useMutation({
    mutationFn: async () => {
      const rows: Rsvp[] = [];
      for (let at = 1; ; at++) {
        const part = await request<Listed<Rsvp>>(base + '/' + id + '/rsvps', { params: { ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value)), page: at, limit: 100 } });
        rows.push(...part.items);
        if (!part.pagination.hasMore) return rows;
      }
    },
    onSuccess: rows => saveBlob('﻿' + [['Flat', 'Resident', 'Adults', 'Children', 'Guests', 'Total', 'Guest names', 'Status', 'Checked in', 'Amount', 'Payment', 'Notes'], ...rows.map(item => [item.flat ?? '', item.resident, item.adults, item.children, item.guests, item.total, item.guestNames.join('; '), item.status, item.checkedIn, item.amountMinor / 100, item.paymentStatus, item.notes])]
      .map(line => line.map(cell => csv(String(cell))).join(',')).join('\r\n'), 'text/csv;charset=utf-8', 'event-rsvps.csv'),
    onError: error => toast.error(errorMessage(error)),
  });
  if (!row) return <section className="manage"><div><Button variant="outline" onClick={onBack}>Back to events</Button></div><Listing result={result}>{null}</Listing></section>;
  const { stats } = row;
  const cancel = () => setAsking({ title: 'Cancel ' + row.title, label: 'Reason, sent to everybody registered. Unused tokens stop working.', action: 'Cancel event', send: reason => write.mutate({ path: base + '/' + id + '/cancel', data: { reason }, message: 'Event cancelled.' }) });
  return <section className="manage" aria-label={row.title}>
    <div className="manage-actions"><Button variant="outline" onClick={onBack}>Back to events</Button>
      {['DRAFT', 'PUBLISHED'].includes(row.status) && <Button variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
      {row.status === 'DRAFT' && <Button disabled={write.isPending} onClick={() => { if (window.confirm('Publish “' + row.title + '”? Residents are notified.')) write.mutate({ path: base + '/' + id + '/publish', message: 'Event published.' }); }}>Publish</Button>}
      {row.status === 'PUBLISHED' && row.phase !== 'UPCOMING' && <Button variant="outline" disabled={write.isPending} onClick={() => { if (window.confirm('Mark this event as completed? Its tokens stop working.')) write.mutate({ path: base + '/' + id + '/complete', message: 'Event completed.' }); }}>Complete</Button>}
      {['DRAFT', 'PUBLISHED'].includes(row.status) && <Button variant="ghost" onClick={cancel}>Cancel event</Button>}
    </div>
    <div className="panel manage-body"><div className="manage-marks"><h2>{row.title}</h2><Status value={row.status} /></div>
      <p className="muted">{localTime(row.startsAt, society.timezone)}{row.endsAt && ' – ' + localTime(row.endsAt, society.timezone)}{row.venue && ' · ' + row.venue}</p>
      {row.cancelReason && <p role="alert">{row.cancelReason}</p>}
      {row.hasImage && <PrivateImage path={base + '/' + id + '/image'} alt={row.title} />}
      {row.description && <p className="manage-text">{row.description}</p>}</div>
    <div className="manage-totals">{([['Registered flats', stats.registeredFlats], ['Attendees', stats.attendees], ['Adults', stats.adults], ['Children', stats.children], ['Guests', stats.guests], ['Places left', stats.available ?? 'No limit'], ['Checked in', stats.checkedIn], ['Not yet checked in', stats.pendingCheckIn], ['Cancelled RSVPs', stats.cancelledRsvps]] as const).map(([label, value]) => <div key={label} className="panel total"><span>{label}</span><strong>{value}</strong></div>)}</div>
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Flat or resident</span><input type="search" maxLength={60} placeholder="Flat or resident" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Pick label="RSVP status" value={status} onChange={value => { setStatus(value); setEntry(''); setPage(1); }} options={[['', 'All RSVPs'], ['CONFIRMED', 'Confirmed'], ['CANCELLED', 'Cancelled']]} />
      <Pick label="Attendance" value={entry} onChange={value => { setEntry(value); setPage(1); }} options={[['', 'Any attendance'], ['CHECKED_IN', 'Checked in'], ['PENDING', 'Not checked in']]} />
      <Button variant="outline" disabled={exporting.isPending || !rsvps.data?.items.length} onClick={() => exporting.mutate()}><Download size={16} />Export CSV</Button>
    </div>
    <Listing result={rsvps} empty={rsvps.data && !rsvps.data.items.length ? 'No RSVPs match.' : undefined}>
      <div className="panel manage-table stack"><table><thead><tr><th>Flat</th><th>People</th><th>Fee</th><th>Attendance</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rsvps.data?.items.map(item => <tr key={item.id}>
        <td><AvatarCell name={item.resident}>{item.flat ?? '—'}<small>{item.resident}</small></AvatarCell></td>
        <td data-label="People"><span>{item.total} <small>{item.adults} adults, {item.children} children, {item.guests} guests{item.guestNames.length > 0 && ': ' + item.guestNames.join(', ')}{item.notes && ' · ' + item.notes}</small></span></td>
        <td data-label="Fee">{item.amountMinor ? <span>{rupees(item.amountMinor)} <Status value={item.paymentStatus} /></span> : '—'}</td><td data-label="Attendance">{item.checkedIn} of {item.total}</td><td data-label="Status"><Status value={item.status} /></td>
        <td><div className="manage-actions">
          {item.status === 'CONFIRMED' && row.status === 'PUBLISHED' && item.checkedIn === 0 && <Button variant="outline" disabled={write.isPending} onClick={() => { if (window.confirm('Mark all ' + item.total + ' people of ' + (item.flat ?? 'this flat') + ' as present?')) write.mutate({ path: base + '/' + id + '/rsvps/' + item.id + '/check-in', message: 'Attendance marked.' }); }}>Check in</Button>}
          {item.status === 'CONFIRMED' && item.paymentStatus === 'DUE' && <Button variant="outline" onClick={() => setAsking({ title: 'Fee of ' + rupees(item.amountMinor) + ' received', label: 'Receipt or transaction number', action: 'Record payment', max: 80, send: reference => write.mutate({ path: base + '/' + id + '/rsvps/' + item.id + '/payment', data: { reference }, message: 'Payment recorded.' }) })}>Fee received</Button>}
        </div></td></tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={rsvps.data?.pagination} onPage={setPage} />
    {editing && <EventForm listKey={listKey} event={row} onClose={() => setEditing(false)} />}
    {asking && <AskText title={asking.title} label={asking.label} action={asking.action} max={asking.max} busy={write.isPending} onClose={() => setAsking(undefined)} onSubmit={asking.send} />}
  </section>;
}
