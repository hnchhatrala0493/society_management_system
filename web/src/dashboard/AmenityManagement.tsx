import { useMutation } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { shortDate } from '../format';
import type { Society } from '../types';
import { AskText, Check, Drawer, imageContent, Input, Listing, Pages, Pick, PrivateImage, rupees, Status, Tabs, toMinor, useList, useWrite, type Pagination } from './management';

/* Amenities and their bookings. amenities:read shows them; amenities:manage configures amenities and decides bookings. */
type Amenity = { id: string; name: string; status: string; description: string; location: string; openDays: number[]; opensAt: string | null; closesAt: string | null; slotMinutes: number | null; maxPersons: number | null; bookingsPerSlot: number; maxActivePerFlat: number; feeMinor: number; depositMinor: number;
  advanceDays: number; cancelHours: number; cancellationPolicy: string; rules: string; approvalRequired: boolean; blockedDates: string[]; hasImage: boolean; bookable: boolean };
type Booking = { id: string; amenity: string; location: string; date: string; startTime: string; endTime: string; status: string; resident: string; flat: string | null; persons: number | null; purpose: string | null; notes: string; feeMinor: number; depositMinor: number; adminRemarks: string | null; rejectionReason: string | null; cancelReason: string | null };
type Scope = { listKey: readonly unknown[]; manage: boolean };
const amenities = '/admin/amenity-settings', bookings = '/admin/amenity-bookings';
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const states = [['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['CANCELLED', 'Cancelled'], ['COMPLETED', 'Completed'], ['', 'All']] as const;

export function AmenityManagement({ society }: { society: Society }) {
  const [section, setSection] = useState<'bookings' | 'amenities'>('bookings');
  const scope = { listKey: ['society', society.id, 'amenities-admin'], manage: society.permissions.includes('amenities:manage') };
  return <section className="manage" aria-label="Amenities">
    <Tabs label="Section" options={[['bookings', 'Bookings'], ['amenities', 'Amenities']]} value={section} onChange={setSection} />
    {section === 'bookings' ? <Bookings {...scope} /> : <AmenityList {...scope} />}
  </section>;
}

/* ----------------------------------------------------------------- bookings */

const charges = (row: { feeMinor: number; depositMinor: number }) => <span>{row.feeMinor ? rupees(row.feeMinor) : 'Free'}{row.depositMinor > 0 && <small>deposit {rupees(row.depositMinor)}</small>}</span>;
function Bookings({ listKey, manage }: Scope) {
  const [status, setStatus] = useState<typeof states[number][0]>('PENDING');
  const [amenityId, setAmenity] = useState('');
  const [date, setDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const q = useDeferredValue(search.trim());
  const options = useList<{ items: Amenity[] }>(listKey, amenities);
  const list = useList<{ items: Booking[]; pagination: Pagination }>(listKey, bookings, { status, amenityId, date, search: q, page, limit: 20 });
  const write = useWrite(listKey);
  return <>
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Flat or resident</span><input type="search" maxLength={60} placeholder="Flat or resident" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Tabs label="Status" value={status} onChange={value => { setStatus(value); setPage(1); }} options={states} />
      <Pick label="Amenity" value={amenityId} onChange={value => { setAmenity(value); setPage(1); }} options={[['', 'All amenities'], ...(options.data?.items.map(item => [item.id, item.name] as const) ?? [])]} />
      <label className="service-select"><span className="sr-only">Date</span><input type="date" value={date} onChange={event => { setDate(event.target.value); setPage(1); }} /></label>
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? status === 'PENDING' && !q && !amenityId && !date ? 'No bookings are waiting for approval.' : 'No bookings match.' : undefined}>
      <div className="panel manage-table stack"><table><thead><tr><th>Resident</th><th>Amenity</th><th>Date and slot</th><th>Persons</th><th>Charges</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><AvatarCell name={row.resident}><button type="button" className="text-button" onClick={() => setOpen(row.id)}>{row.resident}</button><small>{row.flat ?? '—'}</small></AvatarCell></td>
        <td data-label="Amenity"><span>{row.amenity}<small>{row.purpose}</small></span></td><td data-label="When"><span>{shortDate(row.date)}<small>{row.startTime} – {row.endTime}</small></span></td><td data-label="Persons">{row.persons ?? '—'}</td>
        <td data-label="Charges">{charges(row)}</td><td data-label="Status"><Status value={row.status} /></td>
        <td><div className="manage-actions">{manage && row.status === 'PENDING' && <Button disabled={write.isPending} onClick={() => write.mutate({ path: bookings + '/' + row.id + '/approve', message: 'Booking approved. The resident is notified.' })}>Approve</Button>}<Button variant="outline" onClick={() => setOpen(row.id)}>Details</Button></div></td></tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {open && <BookingDetails listKey={listKey} manage={manage} id={open} onClose={() => setOpen(undefined)} />}
  </>;
}

const steps = { reject: ['Reject booking', 'Reason, shown to the resident'], cancel: ['Cancel booking', 'Reason, shown to the resident'], remarks: ['Save remarks', 'Remarks, shown to the resident'], approve: ['Approve booking', 'Remarks, shown to the resident'] } as const;
function BookingDetails({ listKey, manage, id, onClose }: Scope & { id: string; onClose: () => void }) {
  const result = useList<Booking>(listKey, bookings + '/' + id);
  const [step, setStep] = useState<keyof typeof steps>();
  const write = useWrite(listKey, () => setStep(undefined));
  const row = result.data;
  if (step) return <AskText title={steps[step][0]} label={steps[step][1]} action={steps[step][0]} busy={write.isPending} onClose={() => setStep(undefined)}
    onSubmit={text => write.mutate({ path: bookings + '/' + id + '/' + step, data: step === 'approve' || step === 'remarks' ? { remarks: text } : { reason: text }, message: step === 'remarks' ? 'Remarks saved.' : 'Booking updated. The resident is notified.' })} />;
  return <Drawer title={row?.amenity ?? 'Booking'} subtitle={row ? row.resident + ' · ' + (row.flat ?? '') : undefined} onClose={onClose}><div className="manage-body">
    {result.isError ? <p role="alert">{errorMessage(result.error)}</p> : !row ? <p role="status">Loading…</p> : <>
      <div><Status value={row.status} /></div>
      <dl className="manage-facts"><dt>Resident</dt><dd>{row.resident}</dd><dt>Flat</dt><dd>{row.flat ?? '—'}</dd><dt>Date</dt><dd>{shortDate(row.date)}</dd><dt>Slot</dt><dd>{row.startTime} – {row.endTime}</dd><dt>Persons</dt><dd>{row.persons ?? '—'}</dd><dt>Purpose</dt><dd>{row.purpose ?? '—'}</dd><dt>Notes</dt><dd>{row.notes || '—'}</dd>
        <dt>Fee</dt><dd>{rupees(row.feeMinor)}</dd><dt>Deposit</dt><dd>{rupees(row.depositMinor)}</dd>{row.adminRemarks && <><dt>Remarks</dt><dd>{row.adminRemarks}</dd></>}{row.rejectionReason && <><dt>Rejected</dt><dd>{row.rejectionReason}</dd></>}{row.cancelReason && <><dt>Cancelled</dt><dd>{row.cancelReason}</dd></>}</dl>
      {manage && <div className="manage-actions">
        {row.status === 'PENDING' && <><Button disabled={write.isPending} onClick={() => write.mutate({ path: bookings + '/' + id + '/approve', message: 'Booking approved. The resident is notified.' })}>Approve</Button><Button variant="outline" onClick={() => setStep('approve')}>Approve with remarks</Button><Button variant="outline" onClick={() => setStep('reject')}>Reject</Button></>}
        {['PENDING', 'APPROVED'].includes(row.status) && <Button variant="ghost" onClick={() => setStep('cancel')}>Cancel booking</Button>}<Button variant="ghost" onClick={() => setStep('remarks')}>Add remarks</Button></div>}
    </>}
  </div></Drawer>;
}

/* ---------------------------------------------------------------- amenities */

function AmenityList({ listKey, manage }: Scope) {
  const [editing, setEditing] = useState<Amenity | 'new'>();
  const list = useList<{ items: Amenity[] }>(listKey, amenities);
  const write = useWrite(listKey);
  return <>
    {manage && <div className="panel service-toolbar"><Button className="service-add" onClick={() => setEditing('new')}><Plus size={17} />New amenity</Button></div>}
    <Listing result={list} empty={list.data && !list.data.items.length ? 'No amenities yet.' : undefined}>
      <div className="panel manage-table stack"><table><thead><tr><th>Amenity</th><th>Hours</th><th>Slot</th><th>Charges</th><th>Approval</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><AvatarCell name={row.name} single>{row.name}<small>{row.location}</small></AvatarCell></td><td data-label="Hours">{row.bookable || row.opensAt ? <span>{row.opensAt} – {row.closesAt}<small>{row.openDays.length === 7 ? 'Every day' : row.openDays.map(day => days[day]).join(', ')}</small></span> : 'Not set: residents cannot book'}</td>
        <td data-label="Slot">{row.slotMinutes ? row.slotMinutes + ' min' : '—'}</td><td data-label="Charges">{charges(row)}</td><td data-label="Approval">{row.approvalRequired ? 'Required' : 'Automatic'}</td><td data-label="Status"><Status value={row.status} /></td>
        <td>{manage && <div className="manage-actions"><Button variant="outline" onClick={() => setEditing(row)}>Edit</Button><Button variant="ghost" disabled={write.isPending} onClick={() => write.mutate({ path: amenities + '/' + row.id, method: 'PATCH', data: { status: row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }, message: 'Amenity updated.' })}>{row.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</Button></div>}</td></tr>)}</tbody></table></div>
    </Listing>
    {editing && <AmenityForm listKey={listKey} amenity={editing === 'new' ? null : editing} onClose={() => setEditing(undefined)} />}
  </>;
}

function AmenityForm({ listKey, amenity: row, onClose }: { listKey: readonly unknown[]; amenity: Amenity | null; onClose: () => void }) {
  const [value, setValue] = useState({ name: row?.name ?? '', description: row?.description ?? '', location: row?.location ?? '', openDays: row?.openDays ?? [0, 1, 2, 3, 4, 5, 6], opensAt: row?.opensAt ?? '08:00', closesAt: row?.closesAt ?? '20:00', slotMinutes: String(row?.slotMinutes ?? 60), maxPersons: String(row?.maxPersons ?? 10),
    bookingsPerSlot: String(row?.bookingsPerSlot ?? 1), maxActivePerFlat: String(row?.maxActivePerFlat ?? 3), fee: String((row?.feeMinor ?? 0) / 100), deposit: String((row?.depositMinor ?? 0) / 100), advanceDays: String(row?.advanceDays ?? 30), cancelHours: String(row?.cancelHours ?? 24), cancellationPolicy: row?.cancellationPolicy ?? '', rules: row?.rules ?? '', approvalRequired: row?.approvalRequired ?? true, blockedDates: row?.blockedDates ?? [] });
  const [image, setImage] = useState<File>();
  const set = (change: Partial<typeof value>) => setValue(current => ({ ...current, ...change }));
  const save = useMutation({
    mutationFn: async () => {
      const { fee, deposit, ...rest } = value;
      const data = { ...rest, name: value.name.trim(), slotMinutes: Number(value.slotMinutes), maxPersons: Number(value.maxPersons), bookingsPerSlot: Number(value.bookingsPerSlot), maxActivePerFlat: Number(value.maxActivePerFlat), advanceDays: Number(value.advanceDays), cancelHours: Number(value.cancelHours), feeMinor: toMinor(fee), depositMinor: toMinor(deposit) };
      const content = image && await imageContent(image);
      const saved = row ? await request<Amenity>(amenities + '/' + row.id, { method: 'PATCH', data }) : await request<Amenity>(amenities, { method: 'POST', data });
      if (content) await request(amenities + '/' + saved.id + '/image', { method: 'POST', data: { content } });
    },
    onSuccess: async () => { toast.success('Amenity saved.'); await Promise.all([queryClient.invalidateQueries({ queryKey: listKey }), queryClient.invalidateQueries({ queryKey: ['image'] })]); onClose(); },
    onError: async error => { toast.error(errorMessage(error)); await queryClient.invalidateQueries({ queryKey: listKey }); },
  });
  const submit = (event: FormEvent) => { event.preventDefault(); if (!value.openDays.length) toast.error('Select at least one day.'); else if (value.closesAt <= value.opensAt) toast.error('The closing time must be after the opening time.'); else save.mutate(); };
  const number = (key: 'slotMinutes' | 'maxPersons' | 'bookingsPerSlot' | 'maxActivePerFlat' | 'advanceDays' | 'cancelHours' | 'fee' | 'deposit', label: string, min: number, max: number, step: number | string = 1, hint?: string) =>
    <Input label={label} hint={hint}>{id => <input id={id} type="number" required min={min} max={max} step={step} value={value[key]} onChange={event => set({ [key]: event.target.value })} />}</Input>;
  const area = (key: 'description' | 'rules' | 'cancellationPolicy', label: string, max: number) => <Input label={label}>{id => <textarea id={id} rows={2} maxLength={max} value={value[key]} onChange={event => set({ [key]: event.target.value })} />}</Input>;
  return <Drawer title={row ? 'Edit ' + row.name : 'New amenity'} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={save.isPending}>
    {row?.hasImage && <PrivateImage path={amenities + '/' + row.id + '/image'} alt={row.name} />}
    <div className="action-row"><Input label="Name">{id => <input id={id} required maxLength={80} value={value.name} onChange={event => set({ name: event.target.value })} />}</Input><Input label="Location">{id => <input id={id} maxLength={120} value={value.location} onChange={event => set({ location: event.target.value })} />}</Input></div>
    {area('description', 'Description', 2000)}
    <div role="group" aria-label="Open days" className="manage-days">{days.map((day, index) => <Check key={day} label={day} checked={value.openDays.includes(index)} onChange={on => set({ openDays: on ? [...value.openDays, index].sort() : value.openDays.filter(item => item !== index) })} />)}</div>
    <div className="action-row">{(['opensAt', 'closesAt'] as const).map(key => <Input key={key} label={key === 'opensAt' ? 'Opens' : 'Closes'}>{id => <input id={id} type="time" required step={900} value={value[key]} onChange={event => set({ [key]: event.target.value })} />}</Input>)}</div>
    <div className="action-row">{number('slotMinutes', 'Slot length (minutes)', 15, 1440, 15)}{number('bookingsPerSlot', 'Bookings per slot', 1, 50, 1, '1: only one flat at a time')}</div>
    <div className="action-row">{number('maxPersons', 'Maximum persons per booking', 1, 5000)}{number('maxActivePerFlat', 'Open bookings per flat', 1, 50)}</div>
    <div className="action-row">{number('fee', 'Booking fee (INR)', 0, 100000, '0.01')}{number('deposit', 'Security deposit (INR)', 0, 100000, '0.01')}</div>
    <div className="action-row">{number('advanceDays', 'Book up to (days ahead)', 0, 365)}{number('cancelHours', 'Cancel until (hours before)', 0, 720)}</div>
    {area('cancellationPolicy', 'Cancellation policy', 1000)}{area('rules', 'Rules and terms, accepted when booking', 3000)}
    <Input label="Closed on these dates">{id => <input id={id} type="date" onChange={event => { const date = event.target.value; if (date && !value.blockedDates.includes(date)) set({ blockedDates: [...value.blockedDates, date].sort() }); event.target.value = ''; }} />}</Input>
    {value.blockedDates.length > 0 && <div className="manage-actions">{value.blockedDates.map(date => <Button key={date} variant="outline" aria-label={'Remove ' + date} onClick={() => set({ blockedDates: value.blockedDates.filter(item => item !== date) })}>{date} ×</Button>)}</div>}
    <Check label="The society office approves each booking" checked={value.approvalRequired} onChange={approvalRequired => set({ approvalRequired })} />
    <Input label={row?.hasImage ? 'Replace image' : 'Image (optional)'}>{id => <input id={id} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setImage(event.target.files?.[0])} />}</Input>
    <div className="action-foot"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save amenity'}</Button></div>
  </fieldset></form></Drawer>;
}
