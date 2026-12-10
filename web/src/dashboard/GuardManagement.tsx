import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { localTime } from '../format';
import type { Society } from '../types';
import { CredentialAccess } from './CredentialAccess';
import { AskText, Check, Drawer, Foot, Input, Listing, Pick, Status, Tabs, useList, useWrite } from './management';

/*
 * Security guards of the active society: register guards, authorize their gates, and plan shifts. A guard can only
 * sign in to the Guard App with an ACTIVE assignment to an ACTIVE gate, and works the gate only during a shift.
 * security:read shows everything; security:manage changes it. The API enforces both (/admin/security/*).
 */
type Gate = { id: string; name: string; direction: string };
type Assignment = { id: string; authorizedGateIds: string[]; primaryGateId: string | null; assignmentType: string; effectiveUntil: string | null; status: string };
type Shift = { id: string; guardId: string; gateId: string; startsAt: string; endsAt: string; status: string; shiftType: string; name: string | null; cancelReason: string | null;
  attendance: { checkedInAt: string | null; checkedOutAt: string | null; state: string } | null };
type Guard = { id: string; userId: string; fullName: string | null; mobileNumber: string | null; username: string | null; verified: boolean; status: string; employeeCode: string | null; agencyName: string | null;
  assignments: Assignment[]; nextShift: (Shift & { current: boolean }) | null; checkedIn: boolean };

const SHIFT_TYPES = [['MORNING', 'Morning (06:00–14:00)'], ['AFTERNOON', 'Afternoon (14:00–22:00)'], ['NIGHT', 'Night (22:00–06:00)'], ['OVERNIGHT', 'Overnight (20:00–08:00)'], ['CUSTOM', 'Custom hours']] as const;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const today = (timezone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());

export function GuardManagement({ society }: { society: Society }) {
  const manage = society.permissions.includes('security:manage');
  const [tab, setTab] = useState<'guards' | 'shifts'>('guards');
  const key = ['society', society.id, 'security'] as const;
  const gates = useList<{ items: Gate[] }>(key, '/admin/security/gates');
  const guards = useList<{ items: Guard[] }>(key, '/admin/security/guards');
  const gateName = (id: string | null) => gates.data?.items.find(gate => gate.id === id)?.name ?? '—';
  const noGates = gates.data && !gates.data.items.length;
  return <section className="panel setup-section">
    <header className="setup-title"><h2>Security Guards</h2>
      <Tabs label="Security view" value={tab} onChange={setTab} options={[['guards', 'Guards'], ['shifts', 'Shifts']]} /></header>
    {noGates && <p role="note">This society has no active gate yet. Add gates under Society Setup → Gates before assigning guards.</p>}
    {tab === 'guards'
      ? <GuardList society={society} manage={manage} keyPrefix={key} guards={guards} gates={gates.data?.items ?? []} gateName={gateName} />
      : <ShiftList society={society} manage={manage} keyPrefix={key} guards={guards.data?.items ?? []} gates={gates.data?.items ?? []} gateName={gateName} />}
  </section>;
}

type Common = { society: Society; manage: boolean; keyPrefix: readonly unknown[]; gates: Gate[]; gateName: (id: string | null) => string };

function GuardList({ society, manage, keyPrefix, guards, gates, gateName }: Common & { guards: ReturnType<typeof useList<{ items: Guard[] }>> }) {
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState<Guard | null>(null);
  const [access, setAccess] = useState<string | null>(null);
  const write = useWrite(keyPrefix);
  const rows = guards.data?.items ?? [];
  return <>
    {manage && <div className="setup-actions"><Button disabled={!gates.length} onClick={() => setAdding(true)}><Plus size={16} /> Add guard</Button></div>}
    <Listing result={guards} empty={guards.data && !rows.length ? 'No guards yet.' : undefined}>
      <div className="setup-table"><table>
        <thead><tr><th scope="col">Guard</th><th scope="col">Mobile</th><th scope="col">Gates</th><th scope="col">Next shift</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
        <tbody>{rows.map(guard => {
          const assignment = guard.assignments[0];
          return <tr key={guard.id}>
            <td><AvatarCell name={guard.fullName ?? ''}>{guard.fullName || '—'}</AvatarCell>{guard.employeeCode && <small> · {guard.employeeCode}</small>}</td>
            <td>{guard.mobileNumber ?? '—'}{guard.username && <><br /><small>Username: {guard.username}</small></>}{!guard.verified && <small> (not signed in yet)</small>}</td>
            <td>{assignment ? assignment.authorizedGateIds.map(gateName).join(', ') : <em>No gate assigned</em>}</td>
            <td>{guard.nextShift ? (guard.nextShift.current ? 'On shift now · ' : '') + localTime(guard.nextShift.startsAt, society.timezone) + ' · ' + gateName(guard.nextShift.gateId) : '—'}</td>
            <td><Status value={guard.status} />{guard.checkedIn && <small> On duty</small>}</td>
            <td className="setup-actions">
              {manage && guard.status === 'ACTIVE' && !assignment && <Button variant="outline" onClick={() => setAssigning(guard)}>Assign gates</Button>}
              {manage && <Button variant="outline" disabled={write.isPending} onClick={() => write.mutate({ path: '/admin/security/guards/' + guard.id, method: 'PATCH',
                data: { status: guard.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }, message: guard.status === 'ACTIVE' ? 'Guard deactivated. Future shifts were cancelled.' : 'Guard activated.' })}>
                {guard.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</Button>}
              <Button variant="outline" onClick={() => setAccess(guard.userId)}>Login access</Button>
            </td>
          </tr>;
        })}</tbody>
      </table></div>
    </Listing>
    {adding && <AddGuard keyPrefix={keyPrefix} gates={gates} onClose={() => setAdding(false)} />}
    {assigning && <AssignGates keyPrefix={keyPrefix} guard={assigning} gates={gates} onClose={() => setAssigning(null)} />}
    {access && <CredentialAccess key={access} society={society} userId={access} onClose={() => setAccess(null)} />}
  </>;
}

function GatePicker({ gates, chosen, primary, onChange }: { gates: Gate[]; chosen: string[]; primary: string; onChange: (chosen: string[], primary: string) => void }) {
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter(item => item !== id);
    onChange(next, next.includes(primary) ? primary : next[0] ?? '');
  };
  return <>
    <fieldset className="action-field"><legend>Authorized gates</legend>
      {gates.map(gate => <Check key={gate.id} label={gate.name + ' (' + gate.direction.toLowerCase() + ')'} checked={chosen.includes(gate.id)} onChange={on => toggle(gate.id, on)} />)}
    </fieldset>
    {chosen.length > 1 && <Input label="Primary gate">{id => <select id={id} value={primary} onChange={event => onChange(chosen, event.target.value)}>
      {chosen.map(gateId => <option key={gateId} value={gateId}>{gates.find(gate => gate.id === gateId)?.name}</option>)}</select>}</Input>}
  </>;
}

function AddGuard({ keyPrefix, gates, onClose }: { keyPrefix: readonly unknown[]; gates: Gate[]; onClose: () => void }) {
  const [form, setForm] = useState({ fullName: '', mobileNumber: '', username: '', employeeCode: '', agencyName: '' });
  const [chosen, setChosen] = useState<string[]>(gates.length === 1 ? [gates[0]!.id] : []);
  const [primary, setPrimary] = useState(gates.length === 1 ? gates[0]!.id : '');
  const write = useWrite(keyPrefix, onClose);
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [field]: event.target.value });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const optional = Object.fromEntries(Object.entries({ username: form.username, employeeCode: form.employeeCode, agencyName: form.agencyName }).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    write.mutate({ path: '/admin/security/guards', message: 'Guard added. Plan a shift so they can work the gate.', data: {
      fullName: form.fullName.trim(), countryCode: '+91', mobileNumber: form.mobileNumber.replace(/\D/g, ''), ...optional,
      ...(chosen.length && { authorizedGateIds: chosen, primaryGateId: primary || chosen[0] }) } });
  };
  return <Drawer title="Add guard" subtitle="The guard signs in to the Guard App with this mobile number." onClose={onClose}>
    <form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
      <Input label="Full name">{id => <input id={id} required maxLength={100} value={form.fullName} onChange={set('fullName')} />}</Input>
      <Input label="Mobile number" hint="10-digit Indian mobile number">{id => <input id={id} required inputMode="numeric" pattern="[0-9 ]{10,12}" maxLength={12} value={form.mobileNumber} onChange={set('mobileNumber')} />}</Input>
      <Input label="Username (optional)" hint="4–30 letters, numbers, dots or underscores. The guard sets their own password.">{id =>
        <input id={id} maxLength={30} autoComplete="off" value={form.username} onChange={set('username')} />}</Input>
      <Input label="Employee code (optional)">{id => <input id={id} maxLength={40} value={form.employeeCode} onChange={set('employeeCode')} />}</Input>
      <Input label="Security agency (optional)">{id => <input id={id} maxLength={80} value={form.agencyName} onChange={set('agencyName')} />}</Input>
      <GatePicker gates={gates} chosen={chosen} primary={primary} onChange={(next, first) => { setChosen(next); setPrimary(first); }} />
      {!chosen.length && <small>Without a gate the guard cannot sign in. You can assign gates later.</small>}
      <Foot busy={write.isPending} label="Add guard" onClose={onClose} />
    </fieldset></form>
  </Drawer>;
}

function AssignGates({ keyPrefix, guard, gates, onClose }: { keyPrefix: readonly unknown[]; guard: Guard; gates: Gate[]; onClose: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [primary, setPrimary] = useState('');
  const write = useWrite(keyPrefix, onClose);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (chosen.length) write.mutate({ path: '/admin/security/guards/' + guard.id + '/assignments', message: 'Gates assigned.',
      data: { authorizedGateIds: chosen, primaryGateId: primary || chosen[0], assignmentType: 'PERMANENT' } });
  };
  return <Drawer title="Assign gates" subtitle={guard.fullName ?? undefined} onClose={onClose}>
    <form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
      <GatePicker gates={gates} chosen={chosen} primary={primary} onChange={(next, first) => { setChosen(next); setPrimary(first); }} />
      <Foot busy={write.isPending || !chosen.length} label="Assign" onClose={onClose} />
    </fieldset></form>
  </Drawer>;
}

function ShiftList({ society, manage, keyPrefix, guards, gates, gateName }: Common & { guards: Guard[] }) {
  const [from, setFrom] = useState(today(society.timezone));
  const [adding, setAdding] = useState<'one' | 'weekly' | null>(null);
  const [cancelling, setCancelling] = useState<Shift | null>(null);
  const shifts = useList<{ items: Shift[] }>(keyPrefix, '/admin/security/shifts', { from });
  const write = useWrite(keyPrefix, () => setCancelling(null));
  const guardName = (id: string) => guards.find(guard => guard.id === id)?.fullName ?? '—';
  const rows = shifts.data?.items ?? [];
  const ready = guards.some(guard => guard.status === 'ACTIVE' && guard.assignments.length);
  return <>
    <div className="setup-actions">
      <label>From <input type="date" value={from} onChange={event => event.target.value && setFrom(event.target.value)} /></label>
      {manage && <><Button disabled={!ready} onClick={() => setAdding('one')}><Plus size={16} /> Add shift</Button>
        <Button variant="outline" disabled={!ready} onClick={() => setAdding('weekly')}>Weekly schedule</Button></>}
    </div>
    {manage && !ready && <p role="note">Add an active guard with an assigned gate before planning shifts.</p>}
    <Listing result={shifts} empty={shifts.data && !rows.length ? 'No shifts in the next 7 days from this date.' : undefined}>
      <div className="setup-table"><table>
        <thead><tr><th scope="col">Guard</th><th scope="col">Gate</th><th scope="col">Starts</th><th scope="col">Ends</th><th scope="col">Status</th><th scope="col">Attendance</th>{manage && <th scope="col">Actions</th>}</tr></thead>
        <tbody>{rows.map(shift => <tr key={shift.id}>
          <td>{guardName(shift.guardId)}</td><td>{gateName(shift.gateId)}</td>
          <td>{localTime(shift.startsAt, society.timezone)}</td><td>{localTime(shift.endsAt, society.timezone)}</td>
          <td><Status value={shift.status} />{shift.cancelReason && <small> {shift.cancelReason}</small>}</td>
          <td>{shift.attendance ? (shift.attendance.checkedInAt ? 'In ' + localTime(shift.attendance.checkedInAt, society.timezone) : '') +
            (shift.attendance.checkedOutAt ? ' · Out ' + localTime(shift.attendance.checkedOutAt, society.timezone) : '') : '—'}</td>
          {manage && <td>{shift.status === 'SCHEDULED' && new Date(shift.endsAt) > new Date() && <Button variant="outline" onClick={() => setCancelling(shift)}>Cancel</Button>}</td>}
        </tr>)}</tbody>
      </table></div>
    </Listing>
    {adding && <AddShift society={society} keyPrefix={keyPrefix} weekly={adding === 'weekly'} guards={guards} gates={gates} onClose={() => setAdding(null)} />}
    {cancelling && <AskText title="Cancel shift" label="Reason" action="Cancel shift" busy={write.isPending} max={200} onClose={() => setCancelling(null)}
      onSubmit={reason => write.mutate({ path: '/admin/security/shifts/' + cancelling.id + '/cancel', data: { reason }, message: 'Shift cancelled.' })} />}
  </>;
}

function AddShift({ society, keyPrefix, weekly, guards, gates, onClose }: { society: Society; keyPrefix: readonly unknown[]; weekly: boolean; guards: Guard[]; gates: Gate[]; onClose: () => void }) {
  const eligible = guards.filter(guard => guard.status === 'ACTIVE' && guard.assignments.length);
  const [guardId, setGuardId] = useState(eligible[0]?.id ?? '');
  const allowed = (eligible.find(guard => guard.id === guardId)?.assignments ?? []).flatMap(row => row.authorizedGateIds);
  const choices = gates.filter(gate => allowed.includes(gate.id));
  const [gateId, setGateId] = useState('');
  const [shiftType, setShiftType] = useState<string>('MORNING');
  const [date, setDate] = useState(today(society.timezone));
  const [times, setTimes] = useState({ startTime: '09:00', endTime: '17:00' });
  const [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5, 6]);
  const [weeks, setWeeks] = useState(1);
  const write = useWrite(keyPrefix, onClose);
  const gate = choices.some(item => item.id === gateId) ? gateId : choices[0]?.id ?? '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const common = { guardId, gateId: gate, shiftType, ...(shiftType === 'CUSTOM' && times) };
    write.mutate(weekly
      ? { path: '/admin/security/shifts/weekly', message: 'Weekly schedule created.', data: { ...common, weekdays, fromDate: date, weeks } }
      : { path: '/admin/security/shifts', message: 'Shift added.', data: { ...common, date } });
  };
  return <Drawer title={weekly ? 'Weekly schedule' : 'Add shift'} subtitle={'Times are in the society time zone (' + society.timezone + ').'} onClose={onClose}>
    <form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
      <Input label="Guard">{id => <select id={id} value={guardId} onChange={event => setGuardId(event.target.value)}>
        {eligible.map(guard => <option key={guard.id} value={guard.id}>{guard.fullName ?? guard.mobileNumber}</option>)}</select>}</Input>
      <Input label="Gate">{id => <select id={id} value={gate} onChange={event => setGateId(event.target.value)}>
        {choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}</Input>
      <div className="action-field"><Pick label="Shift" value={shiftType} onChange={setShiftType} options={SHIFT_TYPES} /></div>
      {shiftType === 'CUSTOM' && <>
        <Input label="Start time">{id => <input id={id} type="time" required value={times.startTime} onChange={event => setTimes({ ...times, startTime: event.target.value })} />}</Input>
        <Input label="End time" hint="An end time before the start ends the next day.">{id => <input id={id} type="time" required value={times.endTime} onChange={event => setTimes({ ...times, endTime: event.target.value })} />}</Input>
      </>}
      <Input label={weekly ? 'Starting from' : 'Date'}>{id => <input id={id} type="date" required min={today(society.timezone)} value={date} onChange={event => setDate(event.target.value)} />}</Input>
      {weekly && <>
        <fieldset className="action-field"><legend>Working days (the others are weekly off)</legend>
          {WEEKDAYS.map((label, day) => <Check key={label} label={label} checked={weekdays.includes(day)}
            onChange={on => setWeekdays(on ? [...weekdays, day].sort() : weekdays.filter(item => item !== day))} />)}</fieldset>
        <Input label="Weeks">{id => <input id={id} type="number" min={1} max={8} required value={weeks} onChange={event => setWeeks(Number(event.target.value))} />}</Input>
      </>}
      <Foot busy={write.isPending || !guardId || !gate || (weekly && !weekdays.length)} label={weekly ? 'Create schedule' : 'Add shift'} onClose={onClose} />
    </fieldset></form>
  </Drawer>;
}
