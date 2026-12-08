import { useMutation, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell, InitialAvatar } from '../components/InitialAvatar';
import { localDate, localTime, roleLabel, shortDate } from '../format';
import type { Society } from '../types';
import { decisionsFor, helperTypes, reportCells, reportColumns, reportCsv, stay, workOf, type Decision, type Helper, type HelperDetail, type Visit } from './daily-help';
import { allBlocks, AskText, Check, Drawer, Listing, Pages, Pick, PrivateImage, saveBlob, Status, Tabs, useList, useWrite, type Pagination } from './management';

/*
 * Daily help of the active society. dailyHelp:read shows everything, dailyHelp:approve decides on registrations and
 * dailyHelp:manage suspends and reactivates. The API enforces all of them.
 */
type Listed<T> = { items: T[]; pagination: Pagination };
type Summary = { total: number; pending: number; approved: number; rejected: number; suspended: number; todayEntries: number; inside: number };
type Report = Listed<Visit> & { days: { date: string; visits: number; helpers: number; minutes: number }[]; summary: { entries: number; helpers: number; inside: number; totalMinutes: number } };
type Attendance = Listed<Visit> & { summary: { visits: number; daysPresent: number; totalMinutes: number } };
type Scope = { society: Society; listKey: readonly unknown[] };
const base = '/admin/daily-help';
const sections = [['helpers', 'Helpers'], ['attendance', 'Attendance']] as const;

export function DailyHelpManagement({ society }: { society: Society }) {
  const [section, setSection] = useState<typeof sections[number][0]>('helpers');
  const scope: Scope = { society, listKey: ['society', society.id, 'daily-help'] };
  return <section className="manage" aria-label="Daily help">
    <Tabs label="Section" options={sections} value={section} onChange={setSection} />
    {section === 'helpers' ? <Helpers {...scope} /> : <AttendanceReport {...scope} />}
  </section>;
}

/** Wing and flat filters. The flats shown are those of the chosen wing. */
function PlaceFilter({ society, blockId, flatId, onChange }: { society: Society; blockId: string; flatId: string; onChange: (value: { blockId: string; flatId: string }) => void }) {
  const blocks = useQuery({ queryKey: ['society', society.id, 'blocks', 'all'], queryFn: ({ signal }) => allBlocks(signal) });
  const code = blocks.data?.find(block => block._id === blockId)?.blockCode;
  const flats = useQuery({ queryKey: ['society', society.id, 'lookup-flats', code], enabled: Boolean(code), queryFn: ({ signal }) => request<{ id: string; label: string }[]>('/admin/lookups/flats', { signal, params: { q: code + '-' } }) });
  return <>
    <Pick label="Wing" value={blockId} onChange={value => onChange({ blockId: value, flatId: '' })} options={[['', 'All wings'], ...(blocks.data ?? []).map(block => [block._id, block.blockName] as const)]} />
    {blockId && <Pick label="Flat" value={flatId} onChange={value => onChange({ blockId, flatId: value })} options={[['', 'All flats'], ...(flats.data ?? []).map(flat => [flat.id, flat.label] as const)]} />}
  </>;
}
const SearchBox = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) =>
  <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">{label}</span><input type="search" maxLength={60} placeholder={label} value={value} onChange={event => onChange(event.target.value)} /></label>;
const Dates = ({ from, to, onChange }: { from: string; to: string; onChange: (value: { from?: string; to?: string }) => void }) => <>
  <label className="manage-date">From <input type="date" value={from} max={to || undefined} onChange={event => onChange({ from: event.target.value })} /></label>
  <label className="manage-date">To <input type="date" value={to} min={from || undefined} onChange={event => onChange({ to: event.target.value })} /></label>
</>;
const Totals = ({ rows }: { rows: readonly (readonly [string, string | number])[] }) =>
  <div className="manage-totals">{rows.map(([label, value]) => <div className="panel" key={label}><span>{label}</span><strong>{typeof value === 'number' ? value.toLocaleString('en-IN') : value}</strong></div>)}</div>;

/* ------------------------------------------------------------------ helpers */

const states = [['', 'All'], ['PENDING', 'Waiting'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['SUSPENDED', 'Suspended']] as const;
const none = { approvalStatus: '' as typeof states[number][0], helperType: '', active: '', blockId: '', flatId: '', from: '', to: '', search: '' };
const labels: Record<Decision, string> = { approve: 'Approve', reject: 'Reject', suspend: 'Suspend', reactivate: 'Reactivate' };
const past: Record<Decision, string> = { approve: 'approved.', reject: 'rejected.', suspend: 'suspended.', reactivate: 'reactivated.' };

function Helpers(scope: Scope) {
  const { society, listKey } = scope;
  const [filters, setFilters] = useState(none);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const change = (value: Partial<typeof none>) => { setFilters(current => ({ ...current, ...value })); setPage(1); };
  const search = useDeferredValue(filters.search.trim());
  const list = useList<Listed<Helper> & { summary: Summary }>(listKey, base, { ...filters, search, page, limit: 20 });
  const decide = useDecision(listKey);
  const filtered = Object.values(filters).some(Boolean), sum = list.data?.summary;
  return <>
    {sum && <Totals rows={[['Total', sum.total], ['Waiting', sum.pending], ['Approved', sum.approved], ['Rejected', sum.rejected], ['Suspended', sum.suspended], ["Today's entries", sum.todayEntries], ['Inside now', sum.inside]]} />}
    <div className="panel service-toolbar">
      <SearchBox label="Name, mobile, flat or resident" value={filters.search} onChange={value => change({ search: value })} />
      <Tabs label="Approval" value={filters.approvalStatus} onChange={value => change({ approvalStatus: value })} options={states.map(([value, label]) => [value, value === 'PENDING' && sum ? label + ' · ' + sum.pending : label] as const)} />
      <Pick label="Work" value={filters.helperType} onChange={value => change({ helperType: value })} options={[['', 'All work'], ...helperTypes]} />
      <Pick label="Active" value={filters.active} onChange={value => change({ active: value })} options={[['', 'Active and inactive'], ['true', 'Active'], ['false', 'Inactive']]} />
      <PlaceFilter society={society} blockId={filters.blockId} flatId={filters.flatId} onChange={change} />
      <span>Registered</span><Dates from={filters.from} to={filters.to} onChange={change} />
      {filtered && <Button variant="ghost" onClick={() => change(none)}>Clear filters</Button>}
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? filtered ? 'No daily help matches.' : 'No resident of this society has registered daily help yet.' : undefined}>
      <div className="panel manage-table stack"><table><caption className="sr-only">Daily help</caption><thead><tr>{['Helper', 'Work', 'Flat', 'Resident', 'Approval', 'Active', 'Last entry', 'Actions'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{list.data?.items.map(row => <tr key={row.id}>
          <td><Person row={row}><button type="button" className="text-button" onClick={() => setOpen(row.id)}>{row.fullName}</button><small>{row.maskedMobile}</small></Person></td>
          <td data-label="Work">{workOf(row)}</td><td data-label="Flat">{row.flat ?? '—'}</td><td data-label="Resident">{row.resident ?? '—'}</td>
          <td data-label="Approval"><div><Status value={row.approvalStatus} />{row.rejectionReason && <small>{row.rejectionReason}</small>}{row.suspensionRequestedAt && <small>Resident asked to suspend</small>}</div></td>
          <td data-label="Active">{row.isActive ? 'Yes' : 'No'}</td>
          <td data-label="Last entry"><div>{row.lastEntryAt ? localTime(row.lastEntryAt, society.timezone) : '—'}{row.inside && <small><Status value="INSIDE" /></small>}</div></td>
          <td><div className="manage-actions"><Button variant="ghost" aria-label={'View ' + row.fullName} onClick={() => setOpen(row.id)}>View</Button><Decisions row={row} society={society} decide={decide} /></div></td>
        </tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {open && <Details key={open} {...scope} id={open} decide={decide} onOpen={setOpen} onClose={() => setOpen(undefined)} />}
    {decide.dialog}
  </>;
}

/** The helper's photo, or their initials. */
function Person({ row, children }: { row: Helper; children: ReactNode }) {
  const path = base + '/' + row.id + '/photo';
  const image = useQuery({ queryKey: ['image', path], enabled: row.hasPhoto, staleTime: 300_000, queryFn: ({ signal }) => request<{ mime: string; content: string }>(path, { signal }) });
  if (!row.hasPhoto || !image.data?.mime.startsWith('image/')) return <AvatarCell name={row.fullName}>{children}</AvatarCell>;
  return <div className="avatar-cell"><img className="manage-face" alt="" src={'data:' + image.data.mime + ';base64,' + image.data.content} /><div>{children}</div></div>;
}

/** Sends a decision. Rejecting and suspending ask why; the others ask for confirmation. */
function useDecision(listKey: readonly unknown[]) {
  const [asking, setAsking] = useState<{ row: Helper; step: Decision }>();
  const [verified, setVerified] = useState(false);
  const close = () => { setAsking(undefined); setVerified(false); };
  const write = useWrite(listKey, close);
  const send = ({ row, step }: { row: Helper; step: Decision }, data: object) => write.mutate({ path: base + '/' + row.id + '/' + step, method: 'PATCH', data, message: row.fullName + ' ' + past[step] });
  const needsReason = asking?.step === 'reject' || asking?.step === 'suspend';
  const dialog = asking && (needsReason
    ? <AskText title={labels[asking.step] + ' ' + asking.row.fullName} label={asking.step === 'reject' ? 'Reason, shown to the resident' : 'Reason, shown to the resident. The gate will turn this person away for every flat.'} action={labels[asking.step]} busy={write.isPending} onClose={close}
      onSubmit={reason => send(asking, { reason })} />
    : <Drawer title={labels[asking.step] + ' ' + asking.row.fullName + '?'} subtitle={[workOf(asking.row), asking.row.flat].filter(Boolean).join(' · ')} onClose={close}><div className="manage-body">
      <p>{asking.step === 'approve' ? 'The gate will admit this person for flat ' + (asking.row.flat ?? '') + '.' : 'The suspension ends and the gate may admit this person again.'}</p>
      {asking.step === 'approve' && <Check label="I have checked the identity document" checked={verified} onChange={setVerified} />}
      <div className="action-foot"><Button variant="outline" onClick={close}>Cancel</Button><Button disabled={write.isPending} onClick={() => send(asking, asking.step === 'approve' ? { identityVerified: verified } : {})}>{write.isPending ? 'Saving…' : labels[asking.step]}</Button></div>
    </div></Drawer>);
  return { ask: (row: Helper, step: Decision) => setAsking({ row, step }), busy: write.isPending, dialog };
}
type Deciding = ReturnType<typeof useDecision>;
const Decisions = ({ row, society, decide }: { row: Helper; society: Society; decide: Deciding }) => <>{decisionsFor(row, society.permissions).map(step =>
  <Button key={step} variant={step === 'approve' ? 'primary' : 'outline'} disabled={decide.busy} aria-label={labels[step] + ' ' + row.fullName} onClick={() => decide.ask(row, step)}>{labels[step]}</Button>)}</>;

function Details({ society, listKey, id, decide, onOpen, onClose }: Scope & { id: string; decide: Deciding; onOpen: (id: string) => void; onClose: () => void }) {
  const [month, setMonth] = useState(localDate(society.timezone).slice(0, 7));
  const [page, setPage] = useState(1);
  const result = useList<HelperDetail>(listKey, base + '/' + id);
  const [year = 0, index = 1] = month.split('-').map(Number);
  const attendance = useList<Attendance>(listKey, base + '/' + id + '/attendance', { from: month + '-01', to: new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10), page, limit: 20 });
  const row = result.data, time = (iso: string | null) => iso ? localTime(iso, society.timezone) : '—';
  const hours = row && [row.preferredArrivalTime, row.preferredDepartureTime].filter(Boolean).join(' to ');
  return <Drawer title={row?.fullName ?? 'Daily help'} subtitle={row ? [workOf(row), row.flat].filter(Boolean).join(' · ') : society.name} onClose={onClose}><div className="manage-body">
    {result.isError ? <p role="alert">{errorMessage(result.error)}</p> : !row ? <p role="status">Loading…</p> : <>
      {row.hasPhoto ? <PrivateImage path={base + '/' + id + '/photo'} alt={'Photo of ' + row.fullName} /> : <InitialAvatar name={row.fullName} size={72} />}
      <div className="manage-marks"><Status value={row.status} />{row.inside && <Status value="INSIDE" />}</div>
      {row.rejectionReason && <p>Reason: {row.rejectionReason}</p>}
      {row.suspendedElsewhere && <p role="alert">This person is suspended at another flat, so the gate does not admit them.</p>}
      {row.suspensionRequest && <p role="alert">On {time(row.suspensionRequest.at)} the resident asked to suspend this person: {row.suspensionRequest.reason}</p>}
      <div className="manage-actions"><Decisions row={row} society={society} decide={decide} /></div>
      <dl className="manage-facts"><dt>Mobile</dt><dd>{row.mobileNumber ?? '—'}</dd><dt>Resident</dt><dd>{row.resident ?? '—'}</dd><dt>Identity</dt><dd>{row.identityType ? roleLabel(row.identityType) + ' ending ' + row.identityLast4 : '—'}{row.verificationStatus === 'VERIFIED' && ' (checked)'}</dd>
        <dt>Address</dt><dd>{row.address ?? '—'}</dd><dt>Emergency</dt><dd>{row.emergencyContact ? row.emergencyContact.name + ', ' + row.emergencyContact.mobileNumber : '—'}</dd><dt>Working days</dt><dd>{[row.workingDays.join(', '), hours].filter(Boolean).join(' · ') || '—'}</dd>
        <dt>Last entry</dt><dd>{time(row.lastEntryAt)}</dd><dt>Last exit</dt><dd>{time(row.lastExitAt)}</dd><dt>Registered</dt><dd>{time(row.createdAt)}</dd></dl>
      {row.otherFlats.length > 0 && <><h3>Same mobile number at other flats</h3><ul className="manage-list">{row.otherFlats.map(item => <li key={item.id}><button type="button" className="text-button" onClick={() => onOpen(item.id)}>{item.flat ?? 'Flat'}</button><Status value={item.status} /></li>)}</ul></>}
      <h3>Attendance</h3>
      <label className="manage-date">Month <input type="month" value={month} max={localDate(society.timezone).slice(0, 7)} onChange={event => { if (/^\d{4}-\d{2}$/.test(event.target.value)) { setMonth(event.target.value); setPage(1); } }} /></label>
      {attendance.isError ? <p role="alert">{errorMessage(attendance.error)}</p> : !attendance.data ? <p role="status">Loading…</p> : <>
        <p>{attendance.data.summary.daysPresent} days present · {attendance.data.summary.visits} visits · {stay(attendance.data.summary.totalMinutes)}</p>
        <ul className="manage-list">{attendance.data.items.map(visit => <li key={visit.id}><span>{time(visit.inAt)} → {visit.outAt ? time(visit.outAt) : 'inside'}<small> {[visit.entryGate, visit.entryMethod === 'QR' && 'QR'].filter(Boolean).join(' · ')}</small></span><span>{stay(visit.durationMinutes)}</span></li>)}</ul>
        <Pages pagination={attendance.data.pagination} onPage={setPage} />
      </>}
      {row.history.length > 0 && <><h3>Decisions</h3><ul className="manage-list">{row.history.map((item, key) => <li key={key}><span>{roleLabel(item.action)}{item.reason && ': ' + item.reason}</span><small>{[item.by, time(item.at)].filter(Boolean).join(' · ')}</small></li>)}</ul></>}
    </>}
  </div></Drawer>;
}

/* --------------------------------------------------------------- attendance */

function AttendanceReport({ society, listKey }: Scope) {
  const today = localDate(society.timezone), monthStart = today.slice(0, 8) + '01';
  const [filters, setFilters] = useState({ from: today, to: today, helperType: '', blockId: '', flatId: '', inside: '', search: '' });
  const [page, setPage] = useState(1);
  const change = (value: Partial<typeof filters>) => { setFilters(current => ({ ...current, ...value })); setPage(1); };
  const search = useDeferredValue(filters.search.trim());
  const params = { ...filters, search: search.length > 1 ? search : '' };
  const report = useList<Report>(listKey, base + '/reports', { ...params, page, limit: 20 });
  const download = useMutation({
    mutationFn: () => request<{ items: Visit[]; truncated: boolean }>(base + '/reports/export', { params: Object.fromEntries(Object.entries(params).filter(([, value]) => value)) }),
    onSuccess: result => {
      saveBlob(reportCsv(result.items, society.timezone), 'text/csv;charset=utf-8', 'daily-help-' + (filters.from || today) + '.csv');
      if (result.truncated) toast.warning('Only the latest 5,000 visits were exported. Choose a shorter period for the rest.');
    },
    onError: error => toast.error(errorMessage(error)),
  });
  const data = report.data, view = filters.inside ? 'inside' : filters.to === today && filters.from === today ? 'today' : filters.to === today && filters.from === monthStart ? 'month' : 'other';
  const views = { today: { from: today, to: today, inside: '' }, month: { from: monthStart, to: today, inside: '' }, inside: { inside: 'true' }, other: {} };
  return <>
    <div className="panel service-toolbar">
      <SearchBox label="Name, mobile, flat or resident" value={filters.search} onChange={value => change({ search: value })} />
      <Tabs label="Period" value={view} onChange={value => change(views[value])} options={[['today', 'Today'], ['month', 'This month'], ['inside', 'Inside now'], ...(view === 'other' ? [['other', 'Chosen dates'] as const] : [])]} />
      {!filters.inside && <Dates from={filters.from} to={filters.to} onChange={change} />}
      <Pick label="Work" value={filters.helperType} onChange={value => change({ helperType: value })} options={[['', 'All work'], ...helperTypes]} />
      <PlaceFilter society={society} blockId={filters.blockId} flatId={filters.flatId} onChange={change} />
      <Button variant="outline" disabled={!data?.items.length || download.isPending} onClick={() => download.mutate()}>{download.isPending ? 'Exporting…' : 'Export CSV'}</Button>
    </div>
    {data && <Totals rows={[['Entries', data.summary.entries], ['People', data.summary.helpers], ['Still inside', data.summary.inside], ['Time inside', stay(data.summary.totalMinutes)]]} />}
    <Listing result={report} empty={data && !data.items.length ? filters.inside ? 'Nobody is inside.' : 'No visits in this period.' : undefined}>
      {data && data.days.length > 1 && <div className="panel manage-table"><table><caption className="sr-only">Visits per day</caption><thead><tr>{['Day', 'Visits', 'People', 'Time inside'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.days.map(item => <tr key={item.date}><td>{shortDate(item.date)}</td><td>{item.visits}</td><td>{item.helpers}</td><td>{stay(item.minutes)}</td></tr>)}</tbody></table></div>}
      <div className="panel manage-table"><table><caption className="sr-only">Visits</caption><thead><tr>{reportColumns.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data?.items.map(row => <tr key={row.id}>{reportCells(row, society.timezone).map((cell, key) => <td key={key}>{key ? cell || '—' : <AvatarCell name={cell}>{cell}</AvatarCell>}</td>)}</tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={data?.pagination} onPage={setPage} />
  </>;
}
