import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { localTime } from '../format';
import type { Society } from '../types';
import { allBlocks, AskText, Check, Drawer, Foot, Input, Listing, Pages, Pick, PrivateImage, Status, Tabs, useList, useWrite, type Pagination } from './management';
import { FlatPicker } from './QuickActions';

/*
 * Vehicles and parking of the active society. parking:read shows everything, parking:approve decides on vehicles and
 * parking:manage changes slots, tags, violations, charging stations and the rules. The API enforces all of them.
 */
type Owner = { name: string; type: string } | null;
type Vehicle = { id: string; registrationNumber: string; vehicleType: string | null; isElectric: boolean; brand: string | null; model: string | null; colour: string | null; familyMember: { fullName: string } | null; parkingPreference: string | null;
  notes: string | null; flat: string | null; owner: Owner; displayStatus: string; decisionReason: string | null; hasPhoto: boolean; parkingSlot: { id: string; name: string; location: string | null } | null; createdAt: string };
type Tag = { id: string; type: 'QR' | 'RFID'; code: string; status: string };
type VehicleDetail = Vehicle & { approvalHistory: { action: string; at: string; by: string | null; reason: string | null }[]; tags: Tag[]; visits: { id: string; status: string; entryAt: string; exitAt: string | null; entryGate: string | null }[] };
type Slot = { id: string; name: string; location: string | null; visitor: boolean; status: string; category: string; capacity: number; evCompatible: boolean; remarks: string | null; blockId: string | null; block: string | null; flatId: string | null;
  flat: string | null; owner: Owner; available: number; vehicles: { vehicleId: string; registrationNumber: string; flat: string | null; owner: Owner; since: string }[] };
type Report = { capacity: number; occupied: number; visitorSlots: number; evSlots: number; byLocation: { location: string; capacity: number; occupied: number }[]; vehicles: Record<string, number>; inside: { residents: number; visitors: number };
  last24Hours: { entries: number; exits: number }; openViolations: number };
type Violation = { id: string; vehicleNumber: string | null; reportedFlat: string | null; location: string; description: string; status: string; resolution: string | null; hasPhoto: boolean; createdAt: string | null; reporterType: string; reportedBy: string | null; assignedTo: string | null };
type Station = { id: string; name: string; location: string | null; connectors: number; powerKw: number | null; ratePerHour: number; ratePerKwh: number; status: string };
type Booking = { id: string; station: string | null; connector: number; vehicle: string | null; flat: string | null; startsAt: string; endsAt: string; status: string; energyKwh: number | null; amount: number | null };
type Policy = { approvalRequired: boolean; registrationFormat: 'IN' | 'ANY'; maxTwoWheelersPerFlat: number | null; maxFourWheelersPerFlat: number | null; guardOverrideAllowed: boolean; showGuardToResident: boolean; evChargingEnabled: boolean };
const ownerText = (owner: Owner) => owner ? owner.name + (owner.type === 'TENANT' ? ' (tenant)' : '') : '—';
type Listed<T> = { items: T[]; pagination: Pagination };

const typeLabels: Record<string, string> = { TWO_WHEELER: 'Two wheeler', FOUR_WHEELER: 'Four wheeler', OTHER: 'Other', ANY: 'Any vehicle' };
const vehicles = '/admin/vehicles', parking = '/admin/parking';
const sections = [['vehicles', 'Vehicles'], ['slots', 'Parking slots'], ['report', 'Report'], ['violations', 'Violations'], ['ev', 'EV charging'], ['policy', 'Rules']] as const;
type Scope = { society: Society; sessionId: string; listKey: readonly unknown[]; manage: boolean; approve: boolean };
const number = (value: string) => value.trim() === '' ? null : Number(value);

export function ParkingManagement({ society, sessionId }: { society: Society; sessionId: string }) {
  const [section, setSection] = useState<typeof sections[number][0]>('vehicles');
  const scope: Scope = { society, sessionId, listKey: ['society', society.id, 'parking'], manage: society.permissions.includes('parking:manage'), approve: society.permissions.includes('parking:approve') };
  return <section className="manage" aria-label="Vehicles and parking">
    <Tabs label="Section" options={sections} value={section} onChange={setSection} />
    {section === 'vehicles' && <Vehicles {...scope} />}
    {section === 'slots' && <Slots {...scope} />}
    {section === 'report' && <ReportView {...scope} />}
    {section === 'violations' && <Violations {...scope} />}
    {section === 'ev' && <Charging {...scope} />}
    {section === 'policy' && <Rules {...scope} />}
  </section>;
}

/* ----------------------------------------------------------------- vehicles */

const vehicleStates = [['', 'All'], ['PENDING', 'Waiting'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['BLOCKED', 'Blocked']] as const;
const parkingFilter = (value: string): Record<string, string> => value.startsWith('at:') ? { location: value.slice(3) } : { parking: value };
function Vehicles(scope: Scope) {
  const { listKey, approve } = scope;
  const [status, setStatus] = useState<typeof vehicleStates[number][0]>('');
  const [place, setPlace] = useState('');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const [asking, setAsking] = useState<{ vehicle: Vehicle; step: 'reject' | 'block' }>();
  const q = useDeferredValue(search.trim());
  const list = useList<Listed<Vehicle> & { pendingCount: number; locations: string[] }>(listKey, vehicles, { approvalStatus: status, vehicleType: type, ...parkingFilter(place), search: q, page, limit: 20 });
  const write = useWrite(listKey, () => setAsking(undefined));
  const decide = (vehicle: Vehicle, step: string, message: string, data?: object) => write.mutate({ path: vehicles + '/' + vehicle.id + '/' + step, data, message: vehicle.registrationNumber + ' ' + message });
  return <>
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Vehicle number, flat or owner</span><input type="search" maxLength={60} placeholder="Vehicle, flat or owner" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Tabs label="Approval" value={status} onChange={value => { setStatus(value); setPage(1); }} options={vehicleStates.map(([value, label]) => [value, value === 'PENDING' && list.data ? label + ' · ' + list.data.pendingCount : label] as const)} />
      <Pick label="Type" value={type} onChange={value => { setType(value); setPage(1); }} options={[['', 'All types'], ['TWO_WHEELER', 'Two wheeler'], ['FOUR_WHEELER', 'Four wheeler'], ['OTHER', 'Other']]} />
      <Pick label="Parking" value={place} onChange={value => { setPlace(value); setPage(1); }} options={[['', 'All parking'], ['ASSIGNED', 'With a slot'], ['UNASSIGNED', 'Without a slot'], ...(list.data?.locations ?? []).map(name => ['at:' + name, name] as const)]} />
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? q || type || place ? 'No vehicles match.' : status === 'PENDING' ? 'No vehicles are waiting for approval.' : status ? 'No vehicles match.' : 'No resident of this society has registered a vehicle yet.' : undefined}>
      <div className="panel manage-table"><table><thead><tr><th>Vehicle</th><th>Type</th><th>Flat</th><th>Owner</th><th>Parking slot</th><th>Basement / level</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><AvatarCell name={row.brand ?? 'Vehicle'} seed={row.registrationNumber} single><button type="button" className="text-button" onClick={() => setOpen(row.id)}>{row.registrationNumber}</button><small>{[row.brand, row.model, row.colour, row.isElectric && 'Electric'].filter(Boolean).join(' · ')}</small></AvatarCell></td>
        <td>{row.vehicleType ? typeLabels[row.vehicleType] : '—'}</td><td>{row.flat ?? '—'}</td><td>{ownerText(row.owner)}</td><td>{row.parkingSlot?.name ?? 'Not assigned'}{row.parkingPreference && !row.parkingSlot && <small>Prefers {row.parkingPreference}</small>}</td><td>{row.parkingSlot?.location ?? '—'}</td>
        <td><Status value={row.displayStatus} />{row.decisionReason && <small>{row.decisionReason}</small>}</td>
        <td><div className="manage-actions">
          {approve && row.displayStatus === 'PENDING' && <><Button disabled={write.isPending} onClick={() => decide(row, 'approve', 'approved.')}>Approve</Button><Button variant="outline" disabled={write.isPending} onClick={() => setAsking({ vehicle: row, step: 'reject' })}>Reject</Button></>}
          {approve && row.displayStatus !== 'BLOCKED' && <Button variant="ghost" disabled={write.isPending} onClick={() => setAsking({ vehicle: row, step: 'block' })}>Block</Button>}
          {approve && row.displayStatus === 'BLOCKED' && <Button variant="outline" disabled={write.isPending} onClick={() => decide(row, 'unblock', 'unblocked.')}>Unblock</Button>}
        </div></td></tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {open && <VehicleDetails {...scope} id={open} onClose={() => setOpen(undefined)} />}
    {asking && <AskText title={(asking.step === 'reject' ? 'Reject ' : 'Block ') + asking.vehicle.registrationNumber} label={asking.step === 'reject' ? 'Reason, shown to the resident' : 'Reason. The gate will turn this vehicle away.'} action={asking.step === 'reject' ? 'Reject vehicle' : 'Block vehicle'}
      busy={write.isPending} onClose={() => setAsking(undefined)} onSubmit={text => decide(asking.vehicle, asking.step, asking.step === 'reject' ? 'rejected.' : 'blocked.', { reason: text })} />}
  </>;
}

function VehicleDetails({ society, listKey, manage, id, onClose }: Scope & { id: string; onClose: () => void }) {
  const result = useList<VehicleDetail>(listKey, vehicles + '/' + id);
  const [rfid, setRfid] = useState('');
  const [slotId, setSlotId] = useState('');
  const write = useWrite(listKey, () => { setRfid(''); setSlotId(''); });
  const free = useList<Listed<Slot>>(listKey, parking + '/slots', { availability: 'AVAILABLE', limit: 100 }, manage && result.data?.displayStatus === 'APPROVED');
  const row = result.data;
  const time = (iso: string) => localTime(iso, society.timezone);
  return <Drawer title={row?.registrationNumber ?? 'Vehicle'} subtitle={row?.flat ?? society.name} onClose={onClose}><div className="manage-body">
    {result.isError ? <p role="alert">{errorMessage(result.error)}</p> : !row ? <p role="status">Loading…</p> : <>
      {row.hasPhoto && <PrivateImage path={vehicles + '/' + id + '/photo'} alt={'Photo of ' + row.registrationNumber} />}
      <Status value={row.displayStatus} />
      <dl className="manage-facts"><dt>Flat</dt><dd>{row.flat ?? '—'}</dd><dt>Owner</dt><dd>{ownerText(row.owner)}</dd><dt>Registered</dt><dd>{time(row.createdAt)}</dd><dt>Type</dt><dd>{row.vehicleType ? typeLabels[row.vehicleType] : '—'}{row.isElectric && ', electric'}</dd><dt>Make</dt><dd>{[row.brand, row.model, row.colour].filter(Boolean).join(' · ') || '—'}</dd>
        {row.familyMember && <><dt>Used by</dt><dd>{row.familyMember.fullName}</dd></>}<dt>Preference</dt><dd>{row.parkingPreference ?? '—'}</dd><dt>Notes</dt><dd>{row.notes ?? '—'}</dd>
        <dt>Parking slot</dt><dd>{row.parkingSlot?.name ?? 'Not assigned'}</dd><dt>Basement / level</dt><dd>{row.parkingSlot?.location ?? '—'}</dd></dl>
      {manage && row.parkingSlot && <Button variant="outline" disabled={write.isPending} onClick={() => { if (window.confirm('Release the slot of ' + row.registrationNumber + '?')) write.mutate({ path: parking + '/slots/' + row.parkingSlot!.id + '/release', data: { vehicleId: row.id }, message: 'Slot released.' }); }}>Release slot</Button>}
      {manage && row.displayStatus === 'APPROVED' && <>
        <form className="manage-actions" onSubmit={event => { event.preventDefault(); if (slotId) write.mutate({ path: parking + '/slots/' + slotId + '/assign', data: { vehicleId: row.id }, message: 'Slot assigned.' }); }}>
          <Pick label="Free slot" value={slotId} onChange={setSlotId} options={[['', free.isPending ? 'Loading slots…' : free.data?.items.length ? 'Choose a free slot' : 'No free slots'], ...(free.data?.items.map(slot => [slot.id, [slot.name, slot.location].filter(Boolean).join(', ')] as const) ?? [])]} />
          <Button type="submit" disabled={!slotId || write.isPending}>{row.parkingSlot ? 'Move to slot' : 'Assign slot'}</Button></form>
        <h3>Tags</h3>
        <form className="manage-actions" onSubmit={event => { event.preventDefault(); if (rfid.trim()) write.mutate({ path: vehicles + '/' + id + '/tags', data: { type: 'RFID', code: rfid.trim() }, message: 'RFID tag issued.' }); }}>
          <input aria-label="RFID tag number" placeholder="RFID tag number" maxLength={40} value={rfid} onChange={event => setRfid(event.target.value)} /><Button type="submit" variant="outline" disabled={rfid.trim().length < 4 || write.isPending}>Issue RFID</Button>
          <Button variant="outline" disabled={write.isPending} onClick={() => { if (window.confirm('Issue a new QR code? An earlier one stops working.')) write.mutate({ path: vehicles + '/' + id + '/tags', data: { type: 'QR' }, message: 'QR code issued. The resident sees it in the app.' }); }}>Issue QR</Button></form></>}
      <ul className="manage-list">{row.tags.map(tag => <li key={tag.id}><span>{tag.type}{tag.type === 'RFID' && ' ' + tag.code}</span><Status value={tag.status} />
        {manage && ['ACTIVE', 'INACTIVE', 'LOST'].includes(tag.status) && <span className="manage-actions">{(['ACTIVE', 'INACTIVE', 'LOST'] as const).filter(value => value !== tag.status).map(value => <Button key={value} variant="ghost" disabled={write.isPending}
          onClick={() => write.mutate({ path: '/admin/vehicle-tags/' + tag.id, method: 'PATCH', data: { status: value }, message: 'Tag updated.' })}>{{ ACTIVE: 'Activate', INACTIVE: 'Deactivate', LOST: 'Lost' }[value]}</Button>)}</span>}</li>)}</ul>
      <h3>Approval history</h3>
      <ul className="manage-list">{row.approvalHistory.map((item, index) => <li key={index}><span>{item.action}{item.by && ' · ' + item.by}{item.reason && ' · ' + item.reason}</span><small>{time(item.at)}</small></li>)}</ul>
      <h3>Recent gate entries</h3>
      {row.visits.length ? <ul className="manage-list">{row.visits.map(visit => <li key={visit.id}><span>{time(visit.entryAt)}{visit.exitAt && ' – ' + time(visit.exitAt)}</span><small>{visit.entryGate}</small></li>)}</ul> : <p className="muted">None</p>}
    </>}
  </div></Drawer>;
}

/* -------------------------------------------------------------------- slots */

function Slots(scope: Scope) {
  const { listKey, manage } = scope;
  const [availability, setAvailability] = useState<'' | 'AVAILABLE' | 'OCCUPIED'>('');
  const [location, setLocation] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Slot | 'new'>();
  const [assigning, setAssigning] = useState<Slot>();
  const q = useDeferredValue(search.trim());
  const list = useList<Listed<Slot> & { locations: string[] }>(listKey, parking + '/slots', { availability, category, location, search: q, page, limit: 20 });
  const totals = useList<Report>(listKey, parking + '/report').data;
  const write = useWrite(listKey);
  return <>
    {totals && <div className="manage-totals">{([['Total', totals.capacity], ['Available', Math.max(0, totals.capacity - totals.occupied)], ['Occupied', totals.occupied], ['Visitor slots', totals.visitorSlots]] as const).map(([label, value]) => <div className="panel" key={label}><span className="muted">{label}</span><strong>{value}</strong></div>)}</div>}
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Slot, flat, owner or vehicle</span><input type="search" maxLength={60} placeholder="Slot, flat, owner or vehicle" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Tabs label="Availability" value={availability} onChange={value => { setAvailability(value); setPage(1); }} options={[['', 'All'], ['AVAILABLE', 'Available'], ['OCCUPIED', 'Occupied']]} />
      <Pick label="For" value={category} onChange={value => { setCategory(value); setPage(1); }} options={[['', 'All vehicles'], ['TWO_WHEELER', 'Two wheeler'], ['FOUR_WHEELER', 'Four wheeler'], ['ANY', 'Any vehicle']]} />
      <Pick label="Basement or level" value={location} onChange={value => { setLocation(value); setPage(1); }} options={[['', 'All levels'], ...(list.data?.locations ?? []).map(name => [name, name] as const)]} />
      {manage && <Button className="service-add" onClick={() => setEditing('new')}><Plus size={17} />Add slot</Button>}
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? availability || category || location || q ? 'No parking slots match.' : 'No parking slots yet.' + (manage ? ' Use Add slot to create the first one.' : '') : undefined}>
      <div className="panel manage-table"><table><thead><tr><th>Slot</th><th>Basement / level</th><th>For</th><th>Reserved for</th><th>Availability</th><th>Allocated to</th><th>Actions</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><strong>{row.name}</strong></td><td>{row.location || '—'}</td>
        <td>{row.visitor ? 'Visitors' : typeLabels[row.category]}{row.evCompatible && <small>EV compatible</small>}</td><td>{[row.block, row.flat].filter(Boolean).join(' · ') || 'Anyone'}{row.flat && <small>{ownerText(row.owner)}</small>}</td>
        <td>{row.status !== 'ACTIVE' ? <Status value="INACTIVE" /> : row.visitor ? 'Visitors only' : <><Status value={row.available ? 'AVAILABLE' : 'OCCUPIED'} />{row.capacity > 1 && <small>{row.available} of {row.capacity} free</small>}</>}</td>
        <td>{!row.vehicles.length && '—'}{row.vehicles.map(item => <div key={item.vehicleId}>Flat {item.flat ?? '—'} · {ownerText(item.owner)}<small>{item.registrationNumber} {manage && <button type="button" className="text-button" disabled={write.isPending} onClick={() => {
          if (window.confirm('Release ' + row.name + ' from ' + item.registrationNumber + '?')) write.mutate({ path: parking + '/slots/' + row.id + '/release', data: { vehicleId: item.vehicleId }, message: 'Slot released.' });
        }}>Release</button>}</small></div>)}</td>
        <td><div className="manage-actions">{manage && <><Button variant="outline" onClick={() => setEditing(row)}>Edit</Button>{!row.visitor && row.status === 'ACTIVE' && row.vehicles.length < row.capacity && <Button onClick={() => setAssigning(row)}>Assign</Button>}</>}</div></td>
      </tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {editing && <SlotForm {...scope} slot={editing === 'new' ? null : editing} onClose={() => setEditing(undefined)} />}
    {assigning && <AssignForm {...scope} slot={assigning} onClose={() => setAssigning(undefined)} />}
  </>;
}

function SlotForm({ society, sessionId, listKey, slot, onClose }: Scope & { slot: Slot | null; onClose: () => void }) {
  const [values, setValues] = useState({ name: slot?.name ?? '', location: slot?.location ?? '', category: slot?.category ?? 'ANY', capacity: String(slot?.capacity ?? 1), blockId: slot?.blockId ?? '', remarks: slot?.remarks ?? '' });
  const [flatId, setFlatId] = useState(slot?.flatId ?? '');
  const [flags, setFlags] = useState({ visitor: slot?.visitor ?? false, evCompatible: slot?.evCompatible ?? false, active: slot?.status !== 'INACTIVE' });
  const blocks = useQuery({ queryKey: [...listKey, 'blocks'], queryFn: ({ signal }) => allBlocks(signal) });
  const write = useWrite(listKey, onClose);
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) => setValues(current => ({ ...current, [name]: event.target.value }));
  function submit(event: FormEvent) {
    event.preventDefault();
    const data = { ...values, name: values.name.trim(), capacity: Number(values.capacity), blockId: values.blockId || null, flatId: flatId || null, visitor: flags.visitor, evCompatible: flags.evCompatible, status: flags.active ? 'ACTIVE' : 'INACTIVE' };
    write.mutate({ path: parking + '/slots' + (slot ? '/' + slot.id : ''), method: slot ? 'PATCH' : 'POST', data, message: 'Parking slot saved.' });
  }
  return <Drawer title={slot ? 'Edit ' + slot.name : 'Add parking slot'} subtitle={society.name} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
    <Input label="Name or number">{id => <input id={id} required maxLength={60} placeholder="B1-024" value={values.name} onChange={set('name')} />}</Input>
    <Input label="Basement / level (optional)">{id => <input id={id} maxLength={100} placeholder="Basement 1" value={values.location} onChange={set('location')} />}</Input>
    <div className="action-row"><Input label="For">{id => <select id={id} value={values.category} onChange={set('category')}><option value="ANY">Any vehicle</option><option value="TWO_WHEELER">Two wheeler</option><option value="FOUR_WHEELER">Four wheeler</option></select>}</Input>
      <Input label="Capacity">{id => <input id={id} type="number" required min={1} max={50} value={values.capacity} onChange={set('capacity')} />}</Input></div>
    <Input label="Reserved for block (optional)">{id => <select id={id} value={values.blockId} onChange={set('blockId')}><option value="">Any block</option>{blocks.data?.map(block => <option key={block._id} value={block._id}>{block.blockName}</option>)}</select>}</Input>
    <div className="action-field"><span>Reserved for flat (optional){slot?.flat && flatId === slot.flatId && ': ' + slot.flat}</span><FlatPicker society={society} sessionId={sessionId} value={flatId} onChange={setFlatId} />{flatId && <button type="button" className="text-button" onClick={() => setFlatId('')}>Any flat</button>}</div>
    <Input label="Remarks (optional)">{id => <input id={id} maxLength={300} value={values.remarks} onChange={set('remarks')} />}</Input>
    <Check label="Visitor parking" checked={flags.visitor} onChange={visitor => setFlags({ ...flags, visitor })} /><Check label="EV compatible" checked={flags.evCompatible} onChange={evCompatible => setFlags({ ...flags, evCompatible })} /><Check label="In use" checked={flags.active} onChange={active => setFlags({ ...flags, active })} />
    <Foot busy={write.isPending} label="Save slot" onClose={onClose} />
  </fieldset></form></Drawer>;
}

function AssignForm({ listKey, slot, onClose }: Scope & { slot: Slot; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [remarks, setRemarks] = useState('');
  const q = useDeferredValue(search.trim());
  const list = useList<Listed<Vehicle>>(listKey, vehicles, { approvalStatus: 'APPROVED', status: 'ACTIVE', search: q, limit: 50 });
  const write = useWrite(listKey, onClose);
  const submit = (event: FormEvent) => { event.preventDefault(); if (vehicleId) write.mutate({ path: parking + '/slots/' + slot.id + '/assign', data: { vehicleId, ...(remarks.trim() && { remarks: remarks.trim() }) }, message: slot.name + ' assigned.' }); };
  return <Drawer title={'Assign ' + slot.name} subtitle={slot.location ?? undefined} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
    <Input label="Find vehicle">{id => <input id={id} type="search" maxLength={20} placeholder="Vehicle number" value={search} onChange={event => { setSearch(event.target.value); setVehicleId(''); }} />}</Input>
    <Input label="Vehicle" hint="A vehicle that already has a slot moves to this one.">{id => <select id={id} required value={vehicleId} onChange={event => setVehicleId(event.target.value)}><option value="">{list.isPending ? 'Loading…' : list.data?.items.length ? 'Select an approved vehicle' : 'No approved vehicles match'}</option>
      {list.data?.items.map(row => <option key={row.id} value={row.id}>{row.registrationNumber} · {row.flat}{row.parkingSlot ? ' (now ' + row.parkingSlot.name + ')' : ''}</option>)}</select>}</Input>
    <Input label="Remarks (optional)">{id => <input id={id} maxLength={300} value={remarks} onChange={event => setRemarks(event.target.value)} />}</Input>
    <Foot busy={write.isPending} label="Assign slot" onClose={onClose} />
  </fieldset></form></Drawer>;
}

/* ------------------------------------------------------------------- report */

function ReportView({ listKey }: Scope) {
  const result = useList<Report>(listKey, parking + '/report');
  const data = result.data;
  const cards = data ? [['Slots taken', data.occupied + ' of ' + data.capacity], ['Visitor slots', data.visitorSlots], ['EV slots', data.evSlots], ['Vehicles', data.vehicles.total], ['Waiting for approval', data.vehicles.pending], ['Blocked', data.vehicles.blocked],
    ['Two wheelers', data.vehicles.twoWheelers], ['Four wheelers', data.vehicles.fourWheelers], ['Electric', data.vehicles.electric], ['Resident vehicles inside', data.inside.residents], ['Visitor vehicles inside', data.inside.visitors],
    ['Entries, last 24 hours', data.last24Hours.entries], ['Exits, last 24 hours', data.last24Hours.exits], ['Open violations', data.openViolations]] as const : [];
  return <Listing result={result}><div className="manage">
    <div className="service-grid">{cards.map(([label, value]) => <section className="panel occupancy" key={label}><span className="muted">{label}</span><div className="occupancy-total"><strong>{value}</strong></div></section>)}</div>
    {data && data.byLocation.length > 0 && <div className="panel manage-table"><table><thead><tr><th>Location</th><th>Taken</th><th>Free</th><th>Capacity</th></tr></thead><tbody>{data.byLocation.map(row => <tr key={row.location}><td>{row.location}</td><td>{row.occupied}</td><td>{row.capacity - row.occupied}</td><td>{row.capacity}</td></tr>)}</tbody></table></div>}
  </div></Listing>;
}

/* --------------------------------------------------------------- violations */

function Violations({ society, listKey, manage }: Scope) {
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [photo, setPhoto] = useState<Violation>();
  const [closing, setClosing] = useState<{ row: Violation; step: 'resolve' | 'reject' }>();
  const list = useList<Listed<Violation>>(listKey, parking + '/violations', { status, page, limit: 20 });
  const people = useList<{ items: { id: string; name: string }[] }>(listKey, parking + '/assignees', {}, manage);
  const write = useWrite(listKey, () => setClosing(undefined));
  return <>
    <div className="panel service-toolbar"><Tabs label="Status" value={status} onChange={value => { setStatus(value); setPage(1); }} options={[['OPEN', 'Open'], ['ASSIGNED', 'Assigned'], ['RESOLVED', 'Resolved'], ['REJECTED', 'Rejected'], ['', 'All']]} />
      {manage && <Button className="service-add" onClick={() => setAdding(true)}><Plus size={17} />Report violation</Button>}</div>
    <Listing result={list} empty={list.data && !list.data.items.length ? 'No parking violations here.' : undefined}>
      <div className="panel manage-table"><table><thead><tr><th>Violation</th><th>Reported</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><strong>{row.vehicleNumber ?? (row.reportedFlat ? 'Flat ' + row.reportedFlat : 'Vehicle not known')}</strong>{row.vehicleNumber && row.reportedFlat && <small>Flat {row.reportedFlat}</small>}<small>{row.location}</small><p className="manage-text">{row.description}</p>{row.hasPhoto && <button type="button" className="text-button" onClick={() => setPhoto(row)}>View photo</button>}{row.resolution && <small>Outcome: {row.resolution}</small>}</td>
        <td>{row.reportedBy ?? '—'}<small>{row.reporterType.toLowerCase()}{row.createdAt && ' · ' + localTime(row.createdAt, society.timezone)}</small></td>
        <td><Status value={row.status} />{row.assignedTo && <small>{row.assignedTo}</small>}</td>
        <td>{manage && ['OPEN', 'ASSIGNED'].includes(row.status) && <div className="manage-actions">
          <Pick label={'Assign ' + (row.vehicleNumber ?? 'report')} value="" options={[['', 'Assign to…'], ...(people.data?.items.map(item => [item.id, item.name] as const) ?? [])]} onChange={assigneeId => { if (assigneeId) write.mutate({ path: parking + '/violations/' + row.id + '/assign', data: { assigneeId }, message: 'Violation assigned.' }); }} />
          <Button disabled={write.isPending} onClick={() => setClosing({ row, step: 'resolve' })}>Resolve</Button><Button variant="outline" disabled={write.isPending} onClick={() => setClosing({ row, step: 'reject' })}>Reject</Button></div>}</td>
      </tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {adding && <ViolationForm listKey={listKey} onClose={() => setAdding(false)} />}
    {photo && <Drawer title={photo.vehicleNumber ?? 'Photo evidence'} subtitle={photo.location} onClose={() => setPhoto(undefined)}><div className="manage-body"><PrivateImage path={parking + '/violations/' + photo.id + '/photo'} alt="Photo evidence" /></div></Drawer>}
    {closing && <AskText title={closing.step === 'resolve' ? 'Resolve violation' : 'Reject violation'} label="Outcome, shown to the people involved" action={closing.step === 'resolve' ? 'Resolve' : 'Reject'} max={500} busy={write.isPending} onClose={() => setClosing(undefined)}
      onSubmit={resolution => write.mutate({ path: parking + '/violations/' + closing.row.id + '/' + closing.step, data: { resolution }, message: 'Violation closed.' })} />}
  </>;
}

function ViolationForm({ listKey, onClose }: { listKey: readonly unknown[]; onClose: () => void }) {
  const [values, setValues] = useState({ vehicleNumber: '', location: '', description: '' });
  const write = useWrite(listKey, onClose);
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) => setValues(current => ({ ...current, [name]: event.target.value }));
  const submit = (event: FormEvent) => { event.preventDefault(); const { vehicleNumber, ...rest } = values; write.mutate({ path: parking + '/violations', data: { ...rest, ...(vehicleNumber.trim() && { vehicleNumber: vehicleNumber.trim() }) }, message: 'Violation reported.' }); };
  return <Drawer title="Report violation" onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
    <Input label="Vehicle number (optional)">{id => <input id={id} minLength={4} maxLength={20} value={values.vehicleNumber} onChange={set('vehicleNumber')} />}</Input>
    <Input label="Where">{id => <input id={id} required maxLength={120} value={values.location} onChange={set('location')} />}</Input>
    <Input label="What happened">{id => <textarea id={id} required minLength={3} maxLength={1000} rows={4} value={values.description} onChange={set('description')} />}</Input>
    <Foot busy={write.isPending} label="Report" onClose={onClose} />
  </fieldset></form></Drawer>;
}

/* -------------------------------------------------------------- EV charging */

function Charging(scope: Scope) {
  const { society, listKey, manage } = scope;
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Station | 'new'>();
  const policy = useList<Policy>(listKey, parking + '/policy');
  const stations = useList<{ items: Station[] }>(listKey, parking + '/ev/stations');
  const bookings = useList<Listed<Booking>>(listKey, parking + '/ev/bookings', { page, limit: 20 });
  const report = useList<{ bookings: number; completed: number; hours: number; energyKwh: number; amount: number }>(listKey, parking + '/ev/report');
  const write = useWrite(listKey);
  function usage(row: Booking) {
    const entered = window.prompt('Meter reading for ' + row.vehicle + ' in kWh', row.energyKwh === null ? '' : String(row.energyKwh));
    const energyKwh = entered === null ? NaN : Number(entered);
    if (entered?.trim() && energyKwh >= 0) write.mutate({ path: parking + '/ev/bookings/' + row.id + '/usage', data: { energyKwh }, message: 'Usage saved.' });
  }
  return <>
    {policy.data && !policy.data.evChargingEnabled && <div className="panel"><p>EV charging is switched off. Residents see it after you switch it on under Rules.</p></div>}
    <div className="panel service-toolbar"><h2>Charging stations</h2>{report.data && <small className="muted">{report.data.completed} completed of {report.data.bookings} bookings · {report.data.hours} hours · {report.data.energyKwh} kWh · ₹{report.data.amount}</small>}
      {manage && <Button className="service-add" onClick={() => setEditing('new')}><Plus size={17} />Add station</Button>}</div>
    <Listing result={stations} empty={stations.data && !stations.data.items.length ? 'No charging stations yet.' : undefined}>
      <div className="panel manage-table"><table><thead><tr><th>Station</th><th>Connectors</th><th>Rate</th><th>Status</th><th>Actions</th></tr></thead><tbody>{stations.data?.items.map(row => <tr key={row.id}><td><strong>{row.name}</strong><small>{[row.location, row.powerKw && row.powerKw + ' kW'].filter(Boolean).join(' · ')}</small></td>
        <td>{row.connectors}</td><td>₹{row.ratePerHour}/hour · ₹{row.ratePerKwh}/kWh</td><td><Status value={row.status} /></td><td>{manage && <Button variant="outline" onClick={() => setEditing(row)}>Edit</Button>}</td></tr>)}</tbody></table></div>
    </Listing>
    <h2>Bookings</h2>
    <Listing result={bookings} empty={bookings.data && !bookings.data.items.length ? 'No bookings yet.' : undefined}>
      <div className="panel manage-table"><table><thead><tr><th>Vehicle</th><th>Station</th><th>Time</th><th>Status</th><th>Usage</th></tr></thead><tbody>{bookings.data?.items.map(row => <tr key={row.id}><td><strong>{row.vehicle}</strong><small>{row.flat}</small></td><td>{row.station} · {row.connector}</td>
        <td>{localTime(row.startsAt, society.timezone)}<small>to {localTime(row.endsAt, society.timezone)}</small></td><td><Status value={row.status} /></td><td>{row.energyKwh !== null && row.energyKwh + ' kWh '}{row.amount !== null && '₹' + row.amount}{manage && row.status === 'COMPLETED' && <Button variant="ghost" onClick={() => usage(row)}>Enter usage</Button>}</td></tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={bookings.data?.pagination} onPage={setPage} />
    {editing && <StationForm {...scope} station={editing === 'new' ? null : editing} onClose={() => setEditing(undefined)} />}
  </>;
}

function StationForm({ listKey, station, onClose }: Scope & { station: Station | null; onClose: () => void }) {
  const [values, setValues] = useState({ name: station?.name ?? '', location: station?.location ?? '', connectors: String(station?.connectors ?? 1), powerKw: String(station?.powerKw ?? ''), ratePerHour: String(station?.ratePerHour ?? 0), ratePerKwh: String(station?.ratePerKwh ?? 0) });
  const [active, setActive] = useState(station?.status !== 'INACTIVE');
  const write = useWrite(listKey, onClose);
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) => setValues(current => ({ ...current, [name]: event.target.value }));
  function submit(event: FormEvent) {
    event.preventDefault();
    const powerKw = number(values.powerKw);
    write.mutate({ path: parking + '/ev/stations' + (station ? '/' + station.id : ''), method: station ? 'PATCH' : 'POST', message: 'Charging station saved.', data: { name: values.name.trim(), location: values.location.trim(), connectors: Number(values.connectors), ...(powerKw !== null && { powerKw }),
      ratePerHour: Number(values.ratePerHour), ratePerKwh: Number(values.ratePerKwh), status: active ? 'ACTIVE' : 'INACTIVE' } });
  }
  const amount = (name: 'ratePerHour' | 'ratePerKwh' | 'powerKw', label: string, max: number, required = true) => <Input label={label}>{id => <input id={id} type="number" required={required} min={0} max={max} step="0.01" value={values[name]} onChange={set(name)} />}</Input>;
  return <Drawer title={station ? 'Edit ' + station.name : 'Add charging station'} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
    <Input label="Name">{id => <input id={id} required maxLength={60} value={values.name} onChange={set('name')} />}</Input><Input label="Location (optional)">{id => <input id={id} maxLength={100} value={values.location} onChange={set('location')} />}</Input>
    <div className="action-row"><Input label="Connectors">{id => <input id={id} type="number" required min={1} max={20} value={values.connectors} onChange={set('connectors')} />}</Input>{amount('powerKw', 'Power in kW (optional)', 500, false)}</div>
    <div className="action-row">{amount('ratePerHour', 'Rate per hour (₹)', 10000)}{amount('ratePerKwh', 'Rate per kWh (₹)', 1000)}</div>
    <Check label="In use" checked={active} onChange={setActive} />
    <Foot busy={write.isPending} label="Save station" onClose={onClose} />
  </fieldset></form></Drawer>;
}

/* -------------------------------------------------------------------- rules */

function Rules(scope: Scope) {
  const result = useList<Policy>(scope.listKey, parking + '/policy');
  return <Listing result={result}>{result.data && <RulesForm key={JSON.stringify(result.data)} {...scope} policy={result.data} />}</Listing>;
}

function RulesForm({ listKey, manage, policy }: Scope & { policy: Policy }) {
  const [values, setValues] = useState({ ...policy, two: String(policy.maxTwoWheelersPerFlat ?? ''), four: String(policy.maxFourWheelersPerFlat ?? '') });
  const write = useWrite(listKey);
  function submit(event: FormEvent) {
    event.preventDefault();
    const { two, four, ...rest } = values;
    write.mutate({ path: parking + '/policy', method: 'PATCH', data: { ...rest, maxTwoWheelersPerFlat: number(two), maxFourWheelersPerFlat: number(four) }, message: 'Rules saved.' });
  }
  const check = (name: 'approvalRequired' | 'guardOverrideAllowed' | 'showGuardToResident' | 'evChargingEnabled', label: string) => <Check label={label} checked={values[name]} onChange={value => setValues({ ...values, [name]: value })} />;
  return <form className="panel" onSubmit={submit}><fieldset className="action-fields" disabled={!manage || write.isPending}>
    {check('approvalRequired', 'New vehicles need approval by the society office')}
    {check('guardOverrideAllowed', 'Guards may admit an unapproved vehicle with a reason (never a blocked one)')}
    {check('showGuardToResident', 'Residents see which guard recorded an entry')}
    {check('evChargingEnabled', 'Residents may book EV charging')}
    <Input label="Registration numbers">{id => <select id={id} value={values.registrationFormat} onChange={event => setValues({ ...values, registrationFormat: event.target.value as Policy['registrationFormat'] })}><option value="IN">Indian format only</option><option value="ANY">Any format</option></select>}</Input>
    <div className="action-row"><Input label="Two-wheeler slots per flat" hint="Empty: no limit">{id => <input id={id} type="number" min={0} max={20} value={values.two} onChange={event => setValues({ ...values, two: event.target.value })} />}</Input>
      <Input label="Four-wheeler slots per flat" hint="Empty: no limit">{id => <input id={id} type="number" min={0} max={20} value={values.four} onChange={event => setValues({ ...values, four: event.target.value })} />}</Input></div>
    {manage && <div className="action-foot"><Button type="submit">{write.isPending ? 'Saving…' : 'Save rules'}</Button></div>}
  </fieldset></form>;
}

/* ------------------------------------------------------- platform operators */

/** Super Admin: finds a vehicle in every society. Shows no resident names or contacts; each lookup is audited. */
export function PlatformVehicles() {
  const [text, setText] = useState('');
  const [query, setQuery] = useState({ search: '', page: 1 });
  const result = useQuery({ queryKey: ['platform-vehicles', query], enabled: query.search !== '', queryFn: ({ signal }) => request<Listed<{ id: string; registrationNumber: string; society: string | null; flat: string | null; vehicleType: string | null; displayStatus: string }>>('/super-admin/vehicles', { signal, params: { ...query, limit: 20 } }) });
  return <div className="dashboard-flow"><header className="workspace-heading"><h1>Vehicle Search</h1><p>Every society. Lookups are recorded in the audit log.</p></header>
    <section className="manage"><form className="panel service-toolbar" onSubmit={event => { event.preventDefault(); if (text.trim().length >= 3) setQuery({ search: text.trim(), page: 1 }); }}>
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Vehicle number</span><input type="search" minLength={3} maxLength={20} placeholder="Vehicle number, at least 3 characters" value={text} onChange={event => setText(event.target.value)} /></label><Button type="submit">Search</Button></form>
      {query.search !== '' && <Listing result={result} empty={result.data && !result.data.items.length ? 'No vehicles match.' : undefined}><div className="panel manage-table"><table><thead><tr><th>Vehicle</th><th>Society</th><th>Flat</th><th>Status</th></tr></thead>
        <tbody>{result.data?.items.map(row => <tr key={row.id}><td><strong>{row.registrationNumber}</strong><small>{row.vehicleType && typeLabels[row.vehicleType]}</small></td><td>{row.society ?? '—'}</td><td>{row.flat ?? '—'}</td><td><Status value={row.displayStatus} /></td></tr>)}</tbody></table></div></Listing>}
      <Pages pagination={result.data?.pagination} onPage={page => setQuery({ ...query, page })} /></section></div>;
}
