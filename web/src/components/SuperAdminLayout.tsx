import { useState, type FormEvent } from 'react';
import { Activity, Building2, CalendarCheck, CarFront, LayoutDashboard, MapPin, Menu, Settings, ShieldCheck, Users, X } from 'lucide-react';
import { NavLink, Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { roleLabel } from '../format';
import { useSocietyAdmins } from '../hooks/useSocietyAdmins';
import type { Bootstrap } from '../types';
import SocietySetup from '../setup/SocietySetup';
import type { Listing, Page } from '../setup/types';
import { Brand } from './Brand';
import { Button } from './ui/button';
import DemoRequests from './DemoRequests';
import PlatformSettings from './PlatformSettings';
import SocietyRoles from './SocietyRoles';
import LocationMaster from './LocationMaster';
import { PlatformVehicles } from '../dashboard/ParkingManagement';
import { PlatformOverview, SocietyStatisticsTable } from './Statistics';
import SocietyAdminAccounts from './SocietyAdminAccounts';
import { PasswordChange } from '../PasswordChange';
import { InlineLoader } from './BrandLoader';

type PlatformDashboard = Listing & { administrators: number; months: { month: string; total: number; cumulative: number }[]; statuses: { _id: string; total: number }[] };

function Dashboard() {
  const result = useQuery({ queryKey: ['setup', 'platform-dashboard'], queryFn: ({ signal }) => request<PlatformDashboard>('/super-admin/dashboard', { signal }) });
  if (result.isPending) return <InlineLoader label="Loading platform dashboard…" />;
  if (result.isError) return <div className="panel"><p role="alert">{errorMessage(result.error)}</p>
    <Button variant="outline" onClick={() => void result.refetch()}>Retry</Button></div>;
  const { totals, administrators, months, statuses, items } = result.data;
  const metrics = [
    ['Society administrators', administrators], ['Residents, summed per society', totals.residents], ['Flats', totals.flats],
    ['New societies this month', months.at(-1)?.total ?? 0],
  ] as const;
  return <div className="dashboard-flow">
    <header className="setup-title"><div className="workspace-heading"><h1>Platform Dashboard</h1></div>
      <Link to="/super-admin/societies/create" className="button primary">Add Society</Link></header>
    <PlatformOverview />
    <div className="setup-summary">{metrics.map(([label, count]) => <section className="panel" key={label}><span>{label}</span><strong>{count.toLocaleString()}</strong></section>)}</div>
    <SocietyStatisticsTable />
    <section className="panel setup-section"><h2>Monthly society registrations</h2><div className="platform-chart">
      {months.map(row => <div key={row.month}><span>{row.month}</span><meter min={0} max={Math.max(1, ...months.map(item => item.total))} value={row.total} aria-label={row.month} /><strong>{row.total}</strong></div>)}
    </div></section>
    <section className="panel setup-section"><h2>Society growth</h2><div className="platform-chart">
      {months.map(row => <div key={row.month}><span>{row.month}</span><meter min={0} max={Math.max(1, totals.all)} value={row.cumulative} aria-label={row.month} /><strong>{row.cumulative}</strong></div>)}
    </div></section>
    <section className="panel setup-section"><h2>Society status distribution</h2><div className="platform-chart">
      {statuses.map(row => <div key={row._id}><span>{roleLabel(row._id)}</span><meter min={0} max={Math.max(1, totals.all)} value={row.total} aria-label={roleLabel(row._id)} /><strong>{row.total}</strong></div>)}
    </div></section>
    <section className="panel setup-section"><h2>Recent society registrations</h2>
      {items.length ? <ul className="setup-records">{items.map(row => <li key={row.id}><Link to={'/super-admin/societies/' + row.id}>{row.name}</Link><small>{roleLabel(row.status)}</small></li>)}</ul> : <p>No societies registered.</p>}
    </section>
  </div>;
}

type Audit = { _id: string; actorId: string; societyId?: string; action: string; createdAt: string };
function Pagination({ page, total, limit, change }: { page: number; total: number; limit: number; change: (page: number) => void }) {
  return <div className="setup-actions"><Button variant="outline" disabled={page <= 1} onClick={() => change(page - 1)}>Previous</Button>
    <span>Page {page}</span><Button variant="outline" disabled={page * limit >= total} onClick={() => change(page + 1)}>Next</Button></div>;
}

function Administrators() {
  const { id } = useParams();
  const [page, setPage] = useState(1);
  const [mobileNumber, setMobile] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const endpoint = id ? '/super-admin/societies/' + id + '/admins' : '/super-admin/admins';
  const result = useSocietyAdmins(id, page);
  async function update(event?: FormEvent, userId?: string) {
    event?.preventDefault();
    if (!id || busy || !window.confirm(userId ? 'Revoke this administrator assignment?' : 'Assign this user as society administrator?')) return;
    setBusy(true);
    setMessage('');
    try {
      if (userId) await request(endpoint + '/' + userId, { method: 'DELETE' });
      else {
        const assigned = await request<{ invitation?: string }>(endpoint, { method: 'POST', data: { mobileNumber: mobileNumber.trim() } });
        if (assigned.invitation === 'FAILED' || assigned.invitation === 'NOT_CONFIGURED') toast.warning('Invitation delivery is unavailable.');
        setMobile('');
      }
      await queryClient.invalidateQueries({ queryKey: ['setup'] });
      setMessage(userId ? 'Administrator access revoked.' : 'Assignment saved. Issue their username and password under Society Admin Accounts before they can sign in.');
    } catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <section className="panel setup-section">
    <div className="setup-title"><h1>Society Administrators</h1>{id && <Link className="button outline" to={'/super-admin/societies/' + id}>Society details</Link>}</div>
    {id && <form className="setup-actions" onSubmit={event => void update(event)}><label>International mobile number <input type="tel" placeholder="+919876543210" value={mobileNumber} onChange={event => setMobile(event.target.value)} required /></label>
      <Button disabled={busy} type="submit">Assign Administrator</Button></form>}
    {message && <p role="status">{message}</p>}
    <p className="muted">Sign-in details (username and password) are issued and reset under <Link to="/super-admin/society-admins">Society Admin Accounts</Link>.</p>
    {result.isPending ? <p role="status">Loading assignments...</p> : result.isError ? <p role="alert">{errorMessage(result.error)}</p> : <>
      <ul className="setup-records">{result.data.items.map(row => <li key={row._id}>
        <span><strong>{row.userId?.fullName ?? row.userId?.mobileNumber ?? 'Unavailable account'}</strong><small>{row.societyId?.name} / {roleLabel(row.status)}</small></span>
        {id && row.userId && row.status !== 'REVOKED' && <Button variant="outline" disabled={busy} onClick={() => void update(undefined, row.userId?._id)}>Revoke</Button>}
        {!id && row.societyId && <Link to={'/super-admin/societies/' + row.societyId._id + '/admins'}>Manage assignment</Link>}
      </li>)}</ul>
      {!result.data.items.length && <p>No administrator assignments.</p>}
      <Pagination change={setPage} {...result.data.pagination} />
    </>}
  </section>;
}

function PlatformUsers() {
  const [page, setPage] = useState(1);
  type PlatformUser = { _id: string; fullName?: string; mobileNumber: string; status: string; platformRoles?: string[] };
  const result = useQuery({ queryKey: ['setup', 'platform-users', page],
    queryFn: ({ signal }) => request<Page<PlatformUser>>('/super-admin/users', { signal, params: { page } }) });
  return <section className="panel setup-section"><h1>Platform Users</h1>
    {result.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading users" /> :
      result.isError ? <p role="alert">{errorMessage(result.error)}</p> : <>
      {result.data.items.length ? <ul className="setup-records">{result.data.items.map(user => <li key={user._id}>
        <span><strong>{user.fullName ?? user.mobileNumber}</strong><small>{user.fullName && user.mobileNumber + ' / '}{roleLabel(user.status)}</small></span>
        {user.platformRoles?.map(role => <small key={role}>{roleLabel(role)}</small>)}
      </li>)}</ul> : <p>No users found.</p>}
      <Pagination change={setPage} {...result.data.pagination} />
    </>}
  </section>;
}

function AuditLogs() {
  const [page, setPage] = useState(1);
  const result = useQuery({ queryKey: ['setup', 'platform-audit', page], queryFn: ({ signal }) => request<Page<Audit>>('/super-admin/audit-logs', { signal, params: { page } }) });
  return <section className="panel setup-section"><h1>Platform Audit Logs</h1>
    {result.isPending ? <p role="status">Loading activity...</p> : result.isError ? <p role="alert">{errorMessage(result.error)}</p> : <>
      <ul className="setup-records">{result.data.items.map(row => <li key={row._id}><span><strong>{row.action.replaceAll('.', ' ')}</strong><small>{new Date(row.createdAt).toLocaleString()} / Actor {row.actorId}</small></span>
        {row.societyId && <Link to={'/super-admin/societies/' + row.societyId}>Society details</Link>}</li>)}</ul>
      <Pagination change={setPage} {...result.data.pagination} />
    </>}
  </section>;
}

const societyLinks = [['All Societies', '/super-admin/societies'], ['Add Society', '/super-admin/societies/create'],
  ...['ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED'].map(status => [roleLabel(status) + ' Societies', '/super-admin/societies?status=' + status]),
  ['Society Admin Accounts', '/super-admin/society-admins']] as const;
/** The Society Management entry that matches the current URL; the status filters differ only by query string, so NavLink cannot tell them apart. */
function activeSocietyLink(pathname: string, search: string) {
  if (pathname === '/super-admin/societies/create') return '/super-admin/societies/create';
  if (pathname === '/super-admin/society-admins') return '/super-admin/society-admins';
  if (pathname !== '/super-admin/societies') return undefined;
  const status = new URLSearchParams(search).get('status');
  return status ? societyLinks.find(([, to]) => to.endsWith('?status=' + status))?.[1] : '/super-admin/societies';
}

const navigation = [['dashboard', 'Dashboard', LayoutDashboard], ['societies', 'Society Management', Building2], ['demo-requests', 'Demo Requests', CalendarCheck], ['administrators', 'Society Administrators', Users], ['users', 'Platform Users', Users],
  ['roles', 'Roles and Permissions', ShieldCheck], ['audit-logs', 'Audit Logs', Activity], ['platform-settings', 'Platform Settings', Settings], ['locations', 'Location Master', MapPin], ['vehicles', 'Vehicle Search', CarFront]] as const;
export default function SuperAdminLayout({ administrator, links, signOut }: { administrator: Bootstrap['administrator']; links?: Bootstrap['navigation']; signOut: () => void }) {
  const [drawer, setDrawer] = useState(false);
  const { pathname, search } = useLocation();
  const visible = (path: string) => links?.some(item => item.path === '/super-admin/' + path) ?? true;
  const inSocieties = pathname === '/super-admin/societies' || pathname.startsWith('/super-admin/societies/') || pathname === '/super-admin/society-admins';
  const societyChild = inSocieties ? activeSocietyLink(pathname, search) : undefined;
  const societiesState = !inSocieties ? '' : societyChild ? ' has-active-child' : ' is-active';
  return <div className={'admin-shell' + (drawer ? ' drawer-open' : '')}>
    {drawer && <button className="drawer-backdrop" aria-label="Close sidebar" onClick={() => setDrawer(false)} />}
    <aside className="sidebar"><div className="sidebar-brand"><Link to="/super-admin/dashboard"><Brand /></Link><button className="icon-button mobile-toggle" aria-label="Close sidebar" onClick={() => setDrawer(false)}><X size={20} /></button></div>
      <nav className="nav-group" aria-label="Platform navigation">{navigation.filter(([path]) => visible(path)).map(([path, label, Icon]) => path === 'societies' ?
        <details key={path} className={'setup-nav' + societiesState} open><summary title={label}><Icon size={20} /><span>{label}</span></summary>
          {societyLinks.map(([text, to]) => <Link key={to} to={to} title={text} aria-current={societyChild === to ? 'page' : undefined} onClick={() => setDrawer(false)}><span>{text}</span></Link>)}
        </details> : <NavLink key={path} to={'/super-admin/' + path} title={label} onClick={() => setDrawer(false)}><Icon size={20} /><span>{label}</span></NavLink>)}
        {visible('reports') && <NavLink to="/super-admin/reports" title="Reports and Analytics" onClick={() => setDrawer(false)}><Activity size={20} /><span>Reports and Analytics</span></NavLink>}
        {visible('profile') && <NavLink to="/super-admin/profile" title="My Profile" onClick={() => setDrawer(false)}><Users size={20} /><span>My Profile</span></NavLink>}</nav></aside>
    <div className="admin-main" inert={drawer || undefined}><main className="workspace"><div className="panel setup-title platform-header"><span><button className="icon-button mobile-toggle" aria-label="Open sidebar" onClick={() => setDrawer(true)}><Menu size={20} /></button> Super Administrator</span><Button variant="outline" onClick={signOut}>Log out</Button></div>
      <Routes>
        <Route path="/super-admin/dashboard" element={<Dashboard />} />
        <Route path="/super-admin/demo-requests" element={<DemoRequests administratorId={administrator.id} />} />
        <Route path="/super-admin/reports" element={<Dashboard />} />
        <Route path="/super-admin/profile" element={<section className="panel setup-section"><h1>My Profile</h1>
          <p>{administrator.fullName ?? administrator.mobileNumber}</p><p>{administrator.mobileNumber}</p>
          {administrator.username && <p>Username: {administrator.username}</p>}<p>Super Administrator</p>
          <PasswordChange username={administrator.username} /></section>} />
        <Route path="/super-admin/administrators" element={<Administrators />} />
        <Route path="/super-admin/society-admins" element={<SocietyAdminAccounts />} />
        <Route path="/super-admin/users" element={<PlatformUsers />} />
        <Route path="/super-admin/roles" element={<SocietyRoles />} />
        <Route path="/super-admin/platform-settings" element={<PlatformSettings />} />
        <Route path="/super-admin/locations" element={<LocationMaster />} />
        <Route path="/super-admin/vehicles" element={<PlatformVehicles />} />
        <Route path="/super-admin/settings" element={<Navigate to="/super-admin/platform-settings" replace />} />
        <Route path="/super-admin/audit-logs" element={<AuditLogs />} />
        <Route path="/super-admin/societies/:id/admins" element={<Administrators />} />
        <Route path="/super-admin/societies/*" element={<SocietySetup platformAdmin />} />
        <Route path="/setup/*" element={<Navigate to="/super-admin/societies" replace />} />
        <Route path="*" element={<Navigate to="/super-admin/dashboard" replace />} />
      </Routes></main></div>
  </div>;
}
