import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Bell, Building2, ChevronDown, ChevronRight, CircleUserRound, Clock3, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings, ShieldCheck, UserCog, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { PageLoadHold } from '../loading/GlobalLoader';
import { Link, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { clearSession, errorMessage, queryClient, request } from '../api';
import { Dashboard, Workspace } from '../dashboard/Dashboard';
import { navigation } from '../dashboard/navigation';
import { PasswordChange } from '../PasswordChange';
import type { Dashboard as DashboardData, Notification } from '../dashboard/types';
import { initials, localTime, roleLabel } from '../format';
import type { Bootstrap, SessionPage, Society } from '../types';
import { Brand } from './Brand';
import { Button } from './ui/button';

const SocietySetup = lazy(() => import('../setup/SocietySetup'));

type Props = {
  administrator: Bootstrap['administrator']; society: Society; societies: Society[];
  canSetup: boolean; manageActive: boolean; platformAdmin: boolean; sessionId: string; switching: boolean; choose: (society: Society) => Promise<void>; signOut: () => void;
};

function Avatar({ administrator }: Pick<Props, 'administrator'>) {
  return <span className="avatar">{administrator.avatar?.startsWith('https://')
    ? <img src={administrator.avatar} alt="" referrerPolicy="no-referrer" /> : initials(administrator.fullName)}</span>;
}

function Notifications({ society, sessionId, unread }: Pick<Props, 'society' | 'sessionId'> & { unread: number }) {
  const [open, setOpen] = useState(false);
  const [marking, setMarking] = useState(false);
  const key = ['society', sessionId, society.id];
  const list = useQuery({ queryKey: [...key, 'notifications'], enabled: open,
    queryFn: ({ signal }) => request<Notification[]>('/admin/notifications', { signal, params: { societyId: society.id }, background: true }) });
  async function mark(id?: string) {
    if (marking) return;
    setMarking(true);
    try {
      await request(id ? '/admin/notifications/' + id + '/read' : '/admin/notifications/read-all',
        { method: id ? 'PATCH' : 'POST', params: { societyId: society.id } });
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setMarking(false); }
  }
  async function remove(id: string) {
    if (marking || !window.confirm('Delete this notification?')) return;
    setMarking(true);
    try {
      await request('/admin/notifications/' + id, { method: 'DELETE', params: { societyId: society.id } });
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setMarking(false); }
  }
  return <details className="top-menu" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="icon-button notification-button" aria-label={unread ? 'Notifications, ' + unread + ' unread' : 'Notifications'}>
      <Bell size={20} />{unread > 0 && <span className="notification-count">{unread > 99 ? '99+' : unread}</span>}
    </summary>
    <div className="dropdown notification-menu">
      <div className="dropdown-heading"><h2>Notifications</h2>{unread > 0 && <button className="text-button" onClick={() => void mark()} disabled={marking}>Mark all read</button>}</div>
      {list.isPending ? <p role="status">Loading notifications…</p> : list.isError
        ? <><p role="alert">{errorMessage(list.error)}</p><button className="text-button" onClick={() => void list.refetch()}>Retry</button></>
        : list.data.length ? <ul>{list.data.map(item => <li key={item.id}>
          <strong>{item.title}</strong><p>{item.message}</p><small>{localTime(item.createdAt, society.timezone)}</small>
          {!item.isRead && <button className="text-button" onClick={() => void mark(item.id)} disabled={marking}>Mark read</button>} <button className="text-button" disabled={marking} onClick={() => void remove(item.id)}>Delete</button>
        </li>)}</ul> : <p>You have no notifications for this society.</p>}
    </div>
  </details>;
}

type SearchResult = { id: string; label: string; category: string; path: string };

function TopNavbar({ administrator, society, societies, switching, choose, sessionId, signOut, unread, toggle, collapsed, manageActive }: Props & {
  unread: number; toggle: () => void; collapsed: boolean;
}) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [keyword, setKeyword] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setKeyword(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const results = useQuery({
    queryKey: ['society', sessionId, society.id, 'search', keyword, society.permissionVersion],
    queryFn: ({ signal }) => request<SearchResult[]>('/admin/search', { signal, params: { q: keyword } }),
    enabled: !switching && showSearch && keyword.length >= 2 && keyword === search.trim(),
  });
  const profile = useRef<HTMLDetailsElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const matches = keyword === search.trim() && !switching ? results.data ?? [] : [];
  const go = (destination: string) => { setSearch(''); setShowSearch(false); void navigate(destination); };
  return <header className="topbar">
    <button className="icon-button desktop-toggle" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggle}>{collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}</button>
    <button className="icon-button mobile-toggle" aria-label="Open sidebar" onClick={toggle}><Menu size={21} /></button>
    <div className="society-select">
      <span className="society-mark">{society.logo?.startsWith('https://') ? <img src={society.logo} alt="" referrerPolicy="no-referrer" /> : <Building2 size={18} />}</span>
      <div className="society-select-copy"><span>Active society</span>{societies.length > 1 ? <select ref={picker} value={society.id} aria-label="Active society"
        disabled={switching} onChange={event => { const next = societies.find(item => item.id === event.target.value); if (next) void choose(next); }}>
        {societies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select> : <strong className="active-society-name">{society.name}</strong>}</div>{societies.length > 1 && <ChevronDown size={15} className="select-arrow" />}
    </div>
    <form className="global-search" role="search" onSubmit={event => { event.preventDefault(); if (showSearch && matches[0]) go(matches[0].path); }}
      onKeyDown={event => { if (event.key === 'Escape') setShowSearch(false); }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShowSearch(false); }}>
      <Search size={18} /><input aria-label="Search society records" maxLength={80} value={search} placeholder="Search workspace…" onFocus={() => setShowSearch(true)}
        onChange={event => { setSearch(event.target.value); setShowSearch(true); }} />
      {showSearch && search.trim().length >= 2 && <div className="dropdown search-results">
        {results.isError ? <p role="alert">{errorMessage(results.error)}</p> :
          switching || results.isFetching || keyword !== search.trim() ? <p role="status">Searching...</p> :
          matches.length ? matches.map(item => <button type="button" key={item.category + item.id} onClick={() => go(item.path)}><span><strong>{item.label}</strong> <small>{item.category}</small></span></button>)
          : <p>No matching records.</p>}
      </div>}
    </form>
    <div className="top-actions">
      <Notifications key={society.id} society={society} sessionId={sessionId} unread={unread} />
      <details ref={profile} className="top-menu">
        <summary className="profile-trigger" aria-label="Account menu">
          <Avatar administrator={administrator} /><span><strong>{administrator.fullName ?? 'My account'}</strong><small>{roleLabel(society.role)}</small></span><ChevronDown size={15} />
        </summary>
        <div className="dropdown profile-menu">
          <Link to="/profile" onClick={() => { if (profile.current) profile.current.open = false; }}><CircleUserRound size={17} />My Profile</Link>
          {manageActive && <Link to="/admin/society/settings" onClick={() => { if (profile.current) profile.current.open = false; }}><Settings size={17} />Settings</Link>}
          {societies.length > 1 && <button onClick={() => { if (profile.current) profile.current.open = false; picker.current?.focus(); }}><Building2 size={17} />Switch Society</button>}
          <Link to="/sessions" onClick={() => { if (profile.current) profile.current.open = false; }}><Clock3 size={17} />Active Sessions</Link>
          <button onClick={signOut}><LogOut size={17} />Log out</button>
        </div>
      </details>
    </div>
  </header>;
}

function Profile({ administrator, society }: Pick<Props, 'administrator' | 'society'>) {
  return <div className="dashboard-flow"><header className="workspace-heading"><h1>My Profile</h1><p>Your administrator account</p></header>
    <section className="panel profile-panel"><Avatar administrator={administrator} />
      <dl><dt>Full name</dt><dd>{administrator.fullName ?? 'Profile incomplete'}</dd>
        <dt>Mobile number</dt><dd>{administrator.mobileNumber}</dd><dt>Society role</dt><dd>{roleLabel(society.role)}</dd>
        <dt>Active society</dt><dd>{society.name}</dd>
        {administrator.username && <><dt>Username</dt><dd>{administrator.username}</dd></>}</dl>
    </section>
    <PasswordChange username={administrator.username} /></div>;
}

function Sessions({ sessionId, society }: Pick<Props, 'sessionId' | 'society'>) {
  const [pending, setPending] = useState(false);
  const sessions = useInfiniteQuery({ queryKey: ['sessions', sessionId], initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => request<SessionPage>('/auth/sessions', { signal, params: { before: pageParam ?? undefined } }),
    getNextPageParam: page => page.nextCursor ?? undefined });
  async function revoke(id?: string) {
    if (!window.confirm(id ? 'Revoke this session?' : 'Log out on all devices?')) return;
    setPending(true);
    try {
      if (id) await request('/auth/sessions/' + id, { method: 'DELETE' });
      else await request('/auth/logout-all', { method: 'POST' });
      if (!id || id === sessionId) clearSession();
      else await sessions.refetch();
      toast.success(id ? 'Session revoked.' : 'All sessions revoked.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setPending(false); }
  }
  return <div className="dashboard-flow"><header className="workspace-heading"><h1>Active Sessions</h1><p>Review access to your MyEgate account.</p></header>
    <section className="panel activity-panel"><div className="panel-heading"><h2>Signed-in devices</h2>
      <Button variant="outline" disabled={pending || !sessions.data} onClick={() => void revoke()}>Log out all devices</Button></div>
      {sessions.isPending ? <p role="status">Loading sessions…</p> : sessions.isError
        ? <><p role="alert">{errorMessage(sessions.error)}</p><Button variant="ghost" onClick={() => void sessions.refetch()}>Retry</Button></>
        : <ul className="activity-list">{sessions.data.pages.flatMap(page => page.items).map(item => <li key={item.id}>
          <span className="activity-icon"><ShieldCheck size={18} /></span>
          <div><strong>{roleLabel(item.device.platform)}{item.current ? ' · Current' : ''}</strong>
            <small>Started {localTime(item.createdAt, society.timezone)}</small></div>
          <Button variant="ghost" disabled={pending} onClick={() => void revoke(item.id)}>Revoke</Button>
        </li>)}</ul>}
      {sessions.hasNextPage && <Button variant="outline" disabled={sessions.isFetchingNextPage} onClick={() => void sessions.fetchNextPage()}>Load more</Button>}
    </section></div>;
}

function LoadingSkeleton() {
  return <div className="dashboard-flow" role="status" aria-label="Loading dashboard">
    <div className="skeleton skeleton-banner" />
    <div className="stat-grid">{Array.from({ length: 6 }, (_, index) => <div className="skeleton skeleton-stat" key={index} />)}</div>
    <div className="skeleton skeleton-chart" />
  </div>;
}

const SocietySettings = lazy(() => import('../setup/SocietySettings'));
const SocietySettingsPage = lazy(() => import('../society-settings/SocietySettingsPage'));
const StaffAccounts = lazy(() => import('../dashboard/StaffAccounts'));

export default function SocietyAdminLayout(props: Props) {
  const { society, administrator, sessionId, switching } = props;
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const modules = navigation(society);
  const links = modules.filter(item => society.permissions.includes(item.permission));
  const directSetup = ['/admin/society', '/admin/society/settings', '/admin/flats'].includes(location.pathname);
  const setupPath = directSetup || /^\/setup(?:\/|$)/.test(location.pathname);
  const pagePath = ({ '/admin/dashboard': '/overview', '/admin/residents': '/residents', '/admin/visitors': '/visitors' } as Record<string, string>)[location.pathname] ?? location.pathname;
  const current = modules.find(item => item.path === pagePath);
  // The server checks the role again for every request.
  const settingsPage = location.pathname === '/admin/society-settings' && society.role === 'SOCIETY_ADMIN';
  const staffPage = location.pathname === '/admin/staff-accounts' && society.role === 'SOCIETY_ADMIN';
  const data = useQuery({ queryKey: ['society', sessionId, society.id, 'dashboard', society.permissionVersion], enabled: !switching && !setupPath && !settingsPage && !staffPage,
    queryFn: async ({ signal }) => {
      const overview = await request<DashboardData & { society: { id: string } }>('/admin/dashboard/overview', { signal });
      if (overview.society.id !== society.id) {
        void queryClient.invalidateQueries({ queryKey: ['bootstrap', sessionId] });
        throw new Error('Active society changed');
      }
      return overview;
    } });
  const dashboard = data.data;
  const notificationCount = dashboard?.unreadNotifications ?? 0;
  useEffect(() => {
    if (!drawer) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [drawer]);
  if (location.pathname === '/') return <Navigate to="/admin/dashboard" replace />;
  const profile = location.pathname === '/profile';
  const sessions = location.pathname === '/sessions';
  const overview = pagePath === '/overview';
  const allowed = current && society.permissions.includes(current.permission);
  if (current && !overview && !allowed && (society.permissionVersion ?? 0) > 0) return <Navigate to="/admin/dashboard" replace />;
  function toggle() {
    if (window.matchMedia('(max-width: 850px)').matches) setDrawer(value => !value);
    else setCollapsed(value => !value);
  }
  return <div className={'admin-shell' + (collapsed ? ' collapsed' : '') + (drawer ? ' drawer-open' : '')}>
    {drawer && <button type="button" className="drawer-backdrop" aria-label="Close sidebar" onClick={() => setDrawer(false)} />}
    <aside className="sidebar" aria-label="Sidebar">
      <div className="sidebar-brand"><Link to="/overview" onClick={() => setDrawer(false)}><Brand /></Link>
        <button className="icon-button mobile-toggle" aria-label="Close sidebar" onClick={() => setDrawer(false)}><X size={20} /></button></div>
      <nav aria-label="Primary navigation">{[...new Set(links.map(item => item.group))].map(group => <div className="nav-group" key={group}>
        <span className="nav-heading">{group}</span>
        {links.filter(link => link.group === group).map(link => <NavLink key={link.path} to={({'/overview': '/admin/dashboard', '/residents': '/admin/residents', '/visitors': '/admin/visitors'} as Record<string, string>)[link.path] ?? link.path}
          title={link.label} onClick={() => setDrawer(false)}><link.icon size={19} strokeWidth={1.75} /><span>{link.label}</span></NavLink>)}
      </div>)}
      {society.role === 'SOCIETY_ADMIN' && <div className="nav-group"><NavLink to="/admin/society-settings" title="Society Settings" onClick={() => setDrawer(false)}><Settings size={19} strokeWidth={1.75} /><span>Society Settings</span></NavLink>
        <NavLink to="/admin/staff-accounts" title="Staff Accounts" onClick={() => setDrawer(false)}><UserCog size={19} strokeWidth={1.75} /><span>Staff Accounts</span></NavLink></div>}
      {props.canSetup && <details className="nav-group setup-nav" open={setupPath || undefined}>
        <summary title="Society Setup"><Building2 size={19} /><span>Society Setup</span><ChevronDown size={14} /></summary>

        {props.manageActive && [
          ['Society Profile', 'overview'], ['Blocks & Wings', 'blocks'], ['Floors', 'floors'], ['Flats', 'flats'],
          ['Management Committee', 'committee'], ['Gates', 'gates'], ['Parking Configuration', 'parking'],
          ['Society Amenities', 'amenities'], ['Emergency Contacts', 'emergency'], ['Society Documents', 'documents'],
          ['Security Settings', 'security'], ['Billing Settings', 'billing'], ['General Settings', 'settings'],
        ].map(([label, tab]) => <Link to={({ overview: '/admin/society', settings: '/admin/society/settings', flats: '/admin/flats' } as Record<string, string>)[tab ?? ''] ?? '/setup/' + society.id + '?tab=' + tab} key={tab} onClick={() => setDrawer(false)}>{label}</Link>)}
      </details>}
      </nav>
      <div className="sidebar-footer"><ShieldCheck size={19} /><span>Smart Living.<br />Secure Community.</span></div>
    </aside>
    <div className="admin-main" inert={drawer || undefined}>
      <TopNavbar {...props} unread={notificationCount} toggle={toggle} collapsed={collapsed} />
      <main className="workspace">
        <nav className="breadcrumb" aria-label="Breadcrumb"><Link to="/overview">Dashboard</Link><ChevronRight size={13} />
          <span aria-current="page">{staffPage ? 'Staff Accounts' : settingsPage ? 'Society Settings' : setupPath ? 'Society Setup' : sessions ? 'Active Sessions' : current?.label ?? 'Workspace'}</span></nav>
        {switching ? <LoadingSkeleton /> : staffPage ? <Suspense fallback={<PageLoadHold><LoadingSkeleton /></PageLoadHold>}><StaffAccounts society={society} /></Suspense> : settingsPage ? <Suspense fallback={<PageLoadHold><LoadingSkeleton /></PageLoadHold>}><SocietySettingsPage key={society.id} society={society} sessionId={sessionId} /></Suspense> : setupPath && props.canSetup ? <Suspense fallback={<PageLoadHold><LoadingSkeleton /></PageLoadHold>}>{location.pathname === '/admin/society/settings' && props.manageActive ? <SocietySettings societyId={society.id} /> : directSetup && props.manageActive ? <SocietySetup platformAdmin={false} societyId={society.id} defaultTab={location.pathname === '/admin/flats' ? 'flats' : 'overview'} /> : <SocietySetup platformAdmin={false} />}</Suspense> : sessions ? <Sessions sessionId={sessionId} society={society} /> : profile ? <Profile administrator={administrator} society={society} />
          : !allowed ? <section className="panel error-panel"><h1>Workspace unavailable</h1><p>This page is outside your society permissions.</p><Link className="button outline" to="/overview">Return to overview</Link></section>
          : !dashboard && data.isPending ? <LoadingSkeleton />
          : !dashboard || data.isError ? <section className="panel error-panel"><h1>Dashboard unavailable</h1><p role="alert">{errorMessage(data.error)}</p>
            <Button onClick={() => void data.refetch()}>Retry</Button></section>
          : overview ? <Dashboard data={dashboard} administrator={administrator} society={society} sessionId={sessionId} />
            : <Workspace data={dashboard} society={society} sessionId={sessionId} path={pagePath} />}
      </main>
    </div>
  </div>;
}
