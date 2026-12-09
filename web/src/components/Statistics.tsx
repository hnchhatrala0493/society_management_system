import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, CircleCheck, CircleDashed, CircleOff, DoorOpen, Footprints, Home, RefreshCw, Search, ShieldCheck, UserCheck, UserMinus, UserPlus, UsersRound, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage, request } from '../api';
import { localTime } from '../format';
import type { Society } from '../types';
import { Drawer, Status } from '../dashboard/management';
import { Button } from './ui/button';
import './statistics.css';

/* Counts from GET /admin/dashboard/statistics and /super-admin/statistics*. Their exact meaning is in web/backend/src/statistics.ts. */
type Flats = { total: number; occupied: number; vacant: number };
type Residents = { approvedMemberships: number; members: number; activeMembers: number; inactiveMembers: number; pendingMemberships: number; owners: number; tenants: number; familyMembers: number };
type Guards = { guards: number; activeGuards: number; inactiveGuards: number };
type Visitors = { insideNow: number; today: number; day: string };
export type SocietyStatistics = { flats: Flats | null; residents: Residents | null; guards: Guards | null; visitors: Visitors | null; generatedAt: string };
type PlatformStatistics = {
  societies: { total: number; active: number; inactive: number; suspended: number; pending: number; archived: number };
  users: { total: number; active: number; inactive: number; pending: number };
  roles: { owners: number; tenants: number; familyMembers: number; guards: number; societyAdmins: number; committeeMembers: number };
  memberships: { current: number; inactive: number; pending: number };
  generatedAt: string;
};
type SocietyRow = { id: string; name: string; city: string | null; state: string | null; status: string; registeredAt: string | null } & Omit<Residents, 'approvedMemberships' | 'owners' | 'tenants' | 'familyMembers'> & Guards;
type SocietyList = { items: SocietyRow[]; pagination: { page: number; limit: number; total: number; hasMore: boolean }; cities: string[] };
type SocietyDetail = SocietyStatistics & { society: { id: string; name: string; city: string | null; state: string | null; status: string; registeredAt: string | null; timezone: string };
  administration: { societyAdmins: number; committeeMembers: number } };

const number = (value: number) => value.toLocaleString('en-IN');
const date = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export function StatTile({ label, value, foot, icon: Icon, tone = 'blue' }: { label: string; value: number; foot?: string; icon: LucideIcon; tone?: string }) {
  return <div className={'stat-card stat-tile ' + tone}>
    <div className="stat-top"><span className="stat-icon"><Icon size={20} strokeWidth={1.8} /></span></div>
    <span className="stat-label">{label}</span><strong className="stat-number">{number(value)}</strong>{foot && <small>{foot}</small>}
  </div>;
}
function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <section className="stat-group"><header><h3>{title}</h3>{note && <p>{note}</p>}</header><div className="stat-tiles">{children}</div></section>;
}
function Heading({ title, note, at, busy, onRefresh, children }: { title: string; note: string; at?: string; busy: boolean; onRefresh: () => void; children?: ReactNode }) {
  return <div className="panel-heading statistics-heading"><div><h2>{title}</h2><p>{note}{at && ' · Updated ' + new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</p></div>
    <div className="statistics-actions">{children}<Button variant="outline" onClick={onRefresh} disabled={busy} aria-label={'Refresh ' + title.toLowerCase()}><RefreshCw size={16} className={busy ? 'spin' : undefined} />Refresh</Button></div></div>;
}
const Loading = ({ label, tiles = 8 }: { label: string; tiles?: number }) => <div className="stat-tiles" role="status" aria-label={label}>{Array.from({ length: tiles }, (_, index) => <div key={index} className="skeleton statistics-skeleton" />)}</div>;
const Failed = ({ error, retry }: { error: unknown; retry: () => void }) => <div className="statistics-empty" role="alert"><CircleOff size={26} /><strong>Could not load the statistics</strong><p>{errorMessage(error)}</p><Button variant="outline" onClick={retry}>Try again</Button></div>;

/** The groups shared by the Society Admin dashboard and the Super Admin's society detail. */
function SocietyGroups({ data }: { data: SocietyStatistics }) {
  const { flats, residents, guards, visitors } = data;
  if (!flats && !residents && !guards && !visitors) return <div className="statistics-empty"><CircleDashed size={26} /><strong>No statistics for your role</strong><p>Your role does not include residents, security or visitors.</p></div>;
  return <>
    {flats && <Group title="Flats" note="Active flats. A flat is occupied while it has a current, approved resident.">
      <StatTile label="Registered flats" value={flats.total} icon={Building2} />
      <StatTile label="Occupied" value={flats.occupied} icon={Home} tone="green" foot={flats.total ? Math.round(100 * flats.occupied / flats.total) + '% of flats' : undefined} />
      <StatTile label="Vacant" value={flats.vacant} icon={DoorOpen} tone="amber" />
    </Group>}
    {residents && <Group title="Residents" note="People are counted once, even with several flats. Pending requests are counted separately.">
      <StatTile label="Approved memberships" value={residents.approvedMemberships} icon={UsersRound} foot="Current flat memberships" />
      <StatTile label="Active residents" value={residents.activeMembers} icon={UserCheck} tone="green" foot="Current membership, active account" />
      <StatTile label="Inactive residents" value={residents.inactiveMembers} icon={UserMinus} tone="rose" foot="Suspended, moved out or suspended account" />
      <StatTile label="Pending requests" value={residents.pendingMemberships} icon={UserPlus} tone="amber" foot="Waiting for the society office" />
    </Group>}
    {guards && <Group title="Guards" note="Employment records of the society, not shifts: a guard off shift is still active.">
      <StatTile label="Total guards" value={guards.guards} icon={ShieldCheck} tone="cyan" />
      <StatTile label="Active guards" value={guards.activeGuards} icon={CircleCheck} tone="green" />
      <StatTile label="Inactive guards" value={guards.inactiveGuards} icon={CircleOff} tone="rose" />
    </Group>}
    {visitors && <Group title="Visitors" note="Today is counted in the society's time zone.">
      <StatTile label="Inside now" value={visitors.insideNow} icon={Footprints} tone="violet" foot="Checked in, not yet out" />
      <StatTile label="Today's visitors" value={visitors.today} icon={UsersRound} tone="violet" foot="Visitor records created today" />
    </Group>}
  </>;
}

/** Society Admin dashboard: the active society only; the server decides which society that is. */
export function SocietyStatisticsPanel({ society, sessionId }: { society: Society; sessionId: string }) {
  const query = useQuery({ queryKey: ['society', sessionId, society.id, 'statistics'], queryFn: ({ signal }) => request<SocietyStatistics>('/admin/dashboard/statistics', { signal }) });
  return <section className="panel statistics-panel" aria-labelledby="society-statistics">
    <Heading title="Society statistics" note={society.name + ' only'} at={query.data?.generatedAt} busy={query.isFetching} onRefresh={() => void query.refetch()} />
    {query.isPending ? <Loading label="Loading society statistics" /> : query.isError ? <Failed error={query.error} retry={() => void query.refetch()} /> : <SocietyGroups data={query.data} />}
  </section>;
}

/* ------------------------------------------------------------------ Super Admin */

export function PlatformOverview() {
  const query = useQuery({ queryKey: ['setup', 'platform-statistics'], queryFn: ({ signal }) => request<PlatformStatistics>('/super-admin/statistics', { signal }) });
  const data = query.data;
  return <section className="panel statistics-panel">
    <Heading title="Platform statistics" note="Counted from live records" at={data?.generatedAt} busy={query.isFetching} onRefresh={() => void query.refetch()} />
    {query.isPending ? <Loading label="Loading platform statistics" tiles={12} /> : query.isError ? <Failed error={query.error} retry={() => void query.refetch()} /> : data && <>
      <Group title="Societies" note="Registered = every society that is not archived. Pending = registration not finished (draft).">
        <StatTile label="Registered societies" value={data.societies.total} icon={Building2} />
        <StatTile label="Active" value={data.societies.active} icon={CircleCheck} tone="green" />
        <StatTile label="Inactive" value={data.societies.inactive} icon={CircleOff} tone="rose" />
        <StatTile label="Suspended" value={data.societies.suspended} icon={CircleOff} tone="amber" />
        <StatTile label="Pending setup" value={data.societies.pending} icon={CircleDashed} tone="cyan" />
        <StatTile label="Archived" value={data.societies.archived} icon={CircleOff} tone="violet" foot="Not counted as registered" />
      </Group>
      <Group title="User accounts" note="One account per mobile number, counted once however many societies or roles it has.">
        <StatTile label="Unique users" value={data.users.total} icon={UsersRound} />
        <StatTile label="Active accounts" value={data.users.active} icon={UserCheck} tone="green" />
        <StatTile label="Inactive accounts" value={data.users.inactive} icon={UserMinus} tone="rose" foot="Suspended accounts" />
        <StatTile label="Pending users" value={data.users.pending} icon={UserPlus} tone="amber" foot="Only an open join request" />
      </Group>
      <Group title="People by role" note="Distinct people in societies that are not archived. A person with two roles appears under both.">
        <StatTile label="Flat owners" value={data.roles.owners} icon={Home} />
        <StatTile label="Tenants" value={data.roles.tenants} icon={Home} tone="cyan" />
        <StatTile label="Family members" value={data.roles.familyMembers} icon={UsersRound} tone="violet" />
        <StatTile label="Guards" value={data.roles.guards} icon={ShieldCheck} tone="green" foot="Active guard records" />
        <StatTile label="Society Admins" value={data.roles.societyAdmins} icon={ShieldCheck} tone="amber" />
        <StatTile label="Committee members" value={data.roles.committeeMembers} icon={UsersRound} tone="rose" />
      </Group>
      <Group title="Society memberships" note="Flat memberships, not people: one person may hold several.">
        <StatTile label="Current memberships" value={data.memberships.current} icon={UserCheck} tone="green" />
        <StatTile label="Inactive memberships" value={data.memberships.inactive} icon={UserMinus} tone="rose" foot="Suspended, inactive or moved out" />
        <StatTile label="Pending requests" value={data.memberships.pending} icon={UserPlus} tone="amber" />
      </Group>
    </>}
  </section>;
}

const statuses = [['ALL', 'All except archived'], ['ACTIVE', 'Active'], ['INACTIVE', 'Inactive'], ['SUSPENDED', 'Suspended'], ['DRAFT', 'Pending setup'], ['ARCHIVED', 'Archived']] as const;
export function SocietyStatisticsTable() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [city, setCity] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  // Asks the server once typing pauses.
  const [term, setTerm] = useState('');
  useEffect(() => { const timer = window.setTimeout(() => setTerm(search.trim()), 300); return () => window.clearTimeout(timer); }, [search]);
  const params = { page, limit: 10, sort, status, ...(term && { search: term }), ...(city && { city }) };
  const query = useQuery({ queryKey: ['setup', 'society-statistics', params], placeholderData: keepPreviousData,
    queryFn: ({ signal }) => request<SocietyList>('/super-admin/statistics/societies', { signal, params }) });
  const filter = (apply: () => void) => { apply(); setPage(1); };
  const list = query.data;
  return <section className="panel statistics-panel">
    <Heading title="Society statistics" note="Members and guards of each society" busy={query.isFetching} onRefresh={() => void query.refetch()} />
    <div className="statistics-filters" role="search">
      <label className="statistics-search"><Search size={16} /><input type="search" placeholder="Search by society name" aria-label="Search by society name" maxLength={80} value={search} onChange={event => filter(() => setSearch(event.target.value))} /></label>
      <select aria-label="Society status" value={status} onChange={event => filter(() => setStatus(event.target.value))}>{statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select aria-label="City" value={city} onChange={event => filter(() => setCity(event.target.value))}><option value="">All cities</option>{list?.cities.map(name => <option key={name} value={name}>{name}</option>)}</select>
      <select aria-label="Sort by registration date" value={sort} onChange={event => filter(() => setSort(event.target.value as 'newest' | 'oldest'))}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select>
    </div>
    {query.isPending ? <div role="status" aria-label="Loading societies" className="statistics-table-loading">{Array.from({ length: 5 }, (_, index) => <div key={index} className="skeleton" />)}</div>
      : query.isError ? <Failed error={query.error} retry={() => void query.refetch()} />
      : !list?.items.length ? <div className="statistics-empty"><Building2 size={26} /><strong>{term || city || status !== 'ALL' ? 'No societies match these filters' : 'No societies registered yet'}</strong>
        {(term || city || status !== 'ALL') && <Button variant="outline" onClick={() => { setSearch(''); setCity(''); setStatus('ALL'); setPage(1); }}>Clear filters</Button>}</div>
      : <div className="statistics-table-wrap"><table className="statistics-table">
        <thead><tr><th scope="col">Society</th><th scope="col">City</th><th scope="col">Status</th><th scope="col">Members</th><th scope="col">Active</th><th scope="col">Inactive</th>
          <th scope="col">Pending</th><th scope="col">Guards</th><th scope="col">Active guards</th><th scope="col">Inactive guards</th><th scope="col">Registered</th></tr></thead>
        <tbody aria-busy={query.isFetching}>{list.items.map(row => <tr key={row.id}>
          <th scope="row"><button type="button" className="text-button" onClick={() => setOpen(row.id)} aria-haspopup="dialog">{row.name}</button></th>
          <td>{row.city ?? '—'}</td><td><Status value={row.status} /></td><td>{number(row.members)}</td><td className="good">{number(row.activeMembers)}</td><td className="bad">{number(row.inactiveMembers)}</td>
          <td>{number(row.pendingMemberships)}</td><td>{number(row.guards)}</td><td className="good">{number(row.activeGuards)}</td><td className="bad">{number(row.inactiveGuards)}</td><td>{date(row.registeredAt)}</td>
        </tr>)}</tbody></table></div>}
    {list && list.pagination.total > 0 && <div className="statistics-pages"><span>{(list.pagination.page - 1) * list.pagination.limit + 1}–{Math.min(list.pagination.total, list.pagination.page * list.pagination.limit)} of {number(list.pagination.total)}</span>
      <div><Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(page - 1)}>Previous</Button><Button variant="outline" disabled={!list.pagination.hasMore || query.isFetching} onClick={() => setPage(page + 1)}>Next</Button></div></div>}
    {open && <SocietyDetailDrawer id={open} onClose={() => setOpen(undefined)} />}
  </section>;
}

function SocietyDetailDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useQuery({ queryKey: ['setup', 'society-statistics', id], queryFn: ({ signal }) => request<SocietyDetail>('/super-admin/statistics/societies/' + id, { signal }) });
  const data = query.data;
  return <Drawer title={data?.society.name ?? 'Society statistics'} subtitle={data ? [data.society.city, data.society.state].filter(Boolean).join(', ') + ' · Registered ' + date(data.society.registeredAt) : undefined} onClose={onClose}>
    <div className="manage-body statistics-detail">
      {query.isPending ? <Loading label="Loading society statistics" /> : query.isError ? <Failed error={query.error} retry={() => void query.refetch()} /> : data && <>
        <div className="statistics-detail-head"><Status value={data.society.status} /><span>Updated {localTime(data.generatedAt, data.society.timezone)}</span>
          <Link className="text-button" to={'/super-admin/societies/' + data.society.id}>Open society</Link></div>
        <SocietyGroups data={data} />
        <Group title="Administration"><StatTile label="Society Admins" value={data.administration.societyAdmins} icon={ShieldCheck} tone="amber" />
          <StatTile label="Committee members" value={data.administration.committeeMembers} icon={UsersRound} tone="rose" /></Group>
      </>}
    </div>
  </Drawer>;
}
