import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Grid2X2, List, Plus, Search } from 'lucide-react';
import { Link, Navigate, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { localTime, roleLabel } from '../format';
import { Documents } from './Documents';
import { Fields } from './Forms';
import { AddressFields } from './LocationFields';
import * as fields from './fields';
import { Committee, Records, resources, type Resource } from './Records';
import { confirmingDuplicate, pathFor, refreshSetup } from './support';
import { useSocieties } from '../hooks/useSocieties';
import { useSocietyDetails } from '../hooks/useSocietyDetails';
import { useSocietyStatistics } from '../hooks/useSocietyStatistics';
import Registration from './Registration';
import type { Detail, Draft, Page, SocietyRow, Summary, Values } from './types';
import { Wizard } from './Wizard';
import './setup.css';

const summaryLabels: Array<[keyof Summary, string]> = [['blocks', 'Blocks & Wings'], ['flats', 'Total flats'], ['occupied', 'Occupied'], ['vacant', 'Vacant'], ['residents', 'Active residents'], ['owners', 'Owners'], ['tenants', 'Tenants'], ['administrators', 'Assigned administrators']];
const statuses = ['DRAFT', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED'];
const statusTone = (value: string) => value === 'ACTIVE' ? 'green' : value === 'DRAFT' ? 'amber' : 'rose';
const badge = (status: string) => <span className={'status-badge ' + statusTone(status)}>{roleLabel(status)}</span>;
const secureImage = (value: unknown): value is string => typeof value === 'string' && value.startsWith('https://');

function ErrorPanel({ error, retry }: { error: unknown; retry: () => unknown }) {
  return <section className="panel error-panel"><p role="alert">{errorMessage(error)}</p><Button variant="outline" onClick={retry}>Retry</Button></section>;
}
const basePath = (platform: boolean) => platform ? '/super-admin/societies' : '/setup';
const actions = (society: SocietyRow, platform: boolean) => <div className="setup-actions">
  <Link className="button outline" to={basePath(platform) + '/' + society.id}>View details</Link>
  {platform && society.status !== 'ARCHIVED' && <Link className="button outline" to={basePath(true) + '/' + society.id + '/admins'}>Assign administrator</Link>}
  {society.status !== 'ARCHIVED' && <Link className="button primary" to={basePath(platform) + '/' + society.id + (society.status === 'DRAFT' ? '/draft' : platform ? '/edit' : '?tab=settings')}>
    {society.status === 'DRAFT' ? 'Continue draft' : 'Edit society'}
  </Link>}</div>;

function SummaryCards({ summary }: { summary: Summary }) {
  return <div className="setup-summary">{summaryLabels.map(([key, label]) => <div className="panel" key={key}><span>{label}</span>
    <strong>{summary[key].toLocaleString('en-IN')}</strong></div>)}</div>;
}
function SocietyList({ platformAdmin }: { platformAdmin: boolean }) {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [filter, setFilter] = useState({ q: '', city: '', state: '', sort: 'name' });
  function setPage(next: number) {
    setParams(current => {
      const updated = new URLSearchParams(current);
      if (next === 1) updated.delete('page');
      else updated.set('page', String(next));
      return updated;
    });
  }
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [view, setView] = useState<'grid' | 'table'>(platformAdmin ? 'table' : 'grid');
  const [busy, setBusy] = useState(false);
  const result = useSocieties(platformAdmin, { ...filter, status, page });
  async function changeStatus(society: SocietyRow, status: string) {
    if (busy || !status || !window.confirm(roleLabel(status) + ' ' + society.name + '?')) return;
    setBusy(true);
    try {
      const path = basePath(true) + '/' + society.id;
      await request(status === 'ARCHIVED' ? path : path + '/status',
        status === 'ARCHIVED' ? { method: 'DELETE' } : { method: 'PATCH', data: { status } });
      await refreshSetup();
      toast.success('Society status updated.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  const stats = result.data?.totals;
  const totals = stats && [['Total Societies', stats.all], ['Active Societies', stats.active], ['Inactive Societies', stats.inactive],
    ['Suspended Societies', stats.suspended]] as const;
  return <div className="dashboard-flow">
    <header className="setup-title"><div className="workspace-heading"><h1>Society Management</h1><p>Manage all registered residential societies.</p></div>
      {platformAdmin && <Link to="/super-admin/societies/create" className="button primary"><Plus size={17} />Add Society</Link>}</header>
    {totals && <div className="setup-summary">{totals.map(([label, total]) => <div className="panel" key={label}><span>{label}</span>
      <strong>{total.toLocaleString('en-IN')}</strong></div>)}</div>}
    <form className="panel setup-toolbar" onSubmit={event => { event.preventDefault(); setPage(1); setFilter({ ...filter, q: search.trim(), city: city.trim(), state: state.trim() }); }}>
      <label>Search societies <input type="search" value={search} maxLength={80} placeholder="Name, city or society code" onChange={e => setSearch(e.target.value)} /></label>
      <label>City <input value={city} maxLength={160} onChange={event => setCity(event.target.value)} /></label>
      <label>State <input value={state} maxLength={160} onChange={event => setState(event.target.value)} /></label>
      <Button type="submit" variant="outline"><Search size={16} />Search</Button>
      <label>Status <select value={status} onChange={e => setParams(e.target.value ? { status: e.target.value } : {})}>
        <option value="">All statuses</option>{statuses.map(status => <option key={status} value={status}>{roleLabel(status)}</option>)}
      </select></label>
      <label>Sort by <select value={filter.sort} onChange={e => { setPage(1); setFilter({ ...filter, sort: e.target.value }); }}>
        <option value="name">Name</option><option value="newest">Newest</option></select></label>
      <div className="setup-actions"><Button variant={view === 'grid' ? 'primary' : 'outline'} aria-pressed={view === 'grid'} aria-label="Grid view" onClick={() => setView('grid')}><Grid2X2 size={16} /></Button>
        <Button variant={view === 'table' ? 'primary' : 'outline'} aria-pressed={view === 'table'} aria-label="Table view" onClick={() => setView('table')}><List size={16} /></Button></div>
    </form>
    {result.isPending ? <div role="status" aria-label="Loading societies" className="skeleton skeleton-banner" /> : result.isError ? <ErrorPanel error={result.error} retry={result.refetch} />
      : !result.data.items.length ? <section className="panel setup-section"><h2>No societies found</h2><p className="muted">Try a different search or status.</p></section>
        : view === 'grid' ? <div className="setup-grid">{result.data.items.map(society => <article className="panel setup-card" key={society.id}>
          <div className="setup-cover">{secureImage(society.cover) && <img src={society.cover} alt="" referrerPolicy="no-referrer" />}</div>
          <div className="setup-section"><div className="setup-title"><div className="setup-brand">
            {secureImage(society.logo) ? <img src={society.logo} alt="" referrerPolicy="no-referrer" /> : <Building2 size={23} />}
            <div><h2>{society.name}</h2><p className="muted">{society.code} {society.type && '· ' + roleLabel(society.type)}</p></div></div>{badge(society.status)}</div>
            <p>{society.city ?? society.address ?? 'Location pending'}</p>
            <p className="muted">{society.summary.blocks} wings · {society.summary.flats} flats · {society.summary.residents} residents</p>
            <p className="muted">Administrator · {society.administrator ?? 'Not assigned'}</p>{actions(society, platformAdmin)}</div></article>)}</div>
          : <section className="panel setup-table"><table><thead><tr>{['Logo', 'Code', 'Society', 'Type', 'Area', 'City', 'State', 'Postal Code', 'Blocks', 'Flats', 'Residents', 'Administrators', 'Status', 'Created Date', 'Actions'].map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{result.data.items.map(society => <tr key={society.id}><td className="setup-brand">{secureImage(society.logo) ? <img src={society.logo} alt="" referrerPolicy="no-referrer" /> : <Building2 size={20} />}</td>
              <td>{society.code}</td><td><strong>{society.name}</strong></td>
              <td>{society.type ? roleLabel(society.type) : '—'}</td><td>{society.area ?? '—'}</td><td>{society.city ?? '—'}</td><td>{society.state ?? '—'}</td><td>{society.postalCode ?? '—'}</td><td>{society.summary.blocks}</td>
              <td>{society.summary.flats}</td><td>{society.summary.residents}</td><td>{society.summary.administrators}</td><td>{badge(society.status)}</td>
              <td>{society.createdAt ? new Date(society.createdAt).toLocaleDateString() : '—'}</td>
              <td>{actions(society, platformAdmin)}{platformAdmin && society.status !== 'ARCHIVED' && <select aria-label={'Change status for ' + society.name} disabled={busy} value="" onChange={event => void changeStatus(society, event.target.value)}>
                <option value="">Change status</option>{['ACTIVE', 'INACTIVE', 'SUSPENDED', 'ARCHIVED'].filter(next => next !== society.status && (society.status !== 'DRAFT' || next === 'ARCHIVED')).map(next =>
                  <option key={next} value={next}>{{ ACTIVE: 'Activate', INACTIVE: 'Deactivate', SUSPENDED: 'Suspend', ARCHIVED: 'Archive' }[next]}</option>)}</select>}</td></tr>)}</tbody></table></section>}
    {result.data && result.data.pagination.total > result.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page}</span><Button variant="outline" disabled={page * result.data.pagination.limit >= result.data.pagination.total}
        onClick={() => setPage(page + 1)}>Next</Button></div>}
  </div>;
}

export const setupItems: Array<[string, string]> = [
  ['All Societies', ''], ['Society Profile', 'overview'], ['Blocks & Wings', 'blocks'], ['Floors', 'floors'], ['Flats', 'flats'],
  ['Management Committee', 'committee'], ['Gates', 'gates'], ['Parking Configuration', 'parking'], ['Society Amenities', 'amenities'],
  ['Emergency Contacts', 'emergency'], ['Society Documents', 'documents'], ['Module Configuration', 'modules'],
  ['Security Settings', 'security'], ['Billing Settings', 'billing'], ['General Settings', 'settings'],
];
const tabs = [
  ['Overview', 'overview'], ['Society Information', 'information'], ['Address and Contact', 'contact'], ['Administrators', 'administrators'],
  ['Blocks and Flats', 'blocks'], ['Residents', 'residents'], ['Committee', 'committee'], ['Security', 'security'],
  ['Amenities', 'amenities'], ['Documents', 'documents'], ['Billing', 'billing'], ['Settings', 'settings'], ['Activity and Audit Logs', 'activity'],
] as const;
const settingsFields = { basic: fields.basic, address: fields.address, branding: fields.branding, contact: fields.contact,
  security: fields.security, billing: fields.billing, management: fields.office };
function SettingsForm({ detail, mode, readOnly, platformAdmin }: { detail: Detail; mode: string; readOnly: boolean; platformAdmin: boolean }) {
  const [changes, setChanges] = useState<Draft>(detail.data);
  const [busy, setBusy] = useState(false);
  const selected = mode === 'settings' ? ['basic', 'address', 'branding', 'contact', 'management'] as const : mode === 'modules' ? [] :
    [mode === 'security' ? 'security' : 'billing'] as const;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || readOnly) return;
    setBusy(true);
    try {
      const data = mode === 'modules' ? { modules: changes.modules ?? {} } : Object.fromEntries(selected.map(key => [key, changes[key]]));
      await confirmingDuplicate(platformAdmin, allowDuplicate => request((mode === 'settings' && platformAdmin ? basePath(true) + '/' + detail.id : pathFor(detail.id) + '/settings'), { method: 'PATCH', data: { version: detail.version, data, allowDuplicate } }));
      await refreshSetup();
      toast.success('Settings saved.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <form className="panel setup-section" onSubmit={save}><h2>{mode === 'modules' ? 'Module Configuration' : mode === 'settings' ? 'General Settings' : roleLabel(mode) + ' Settings'}</h2>
    <fieldset disabled={readOnly || busy} className="setup-section">
      {selected.map(key => <div className="setup-section" key={key}><h3>{roleLabel(key)}</h3>
        {key === 'address' ? <AddressFields value={changes.address ?? {}} change={value => setChanges({ ...changes, address: value })} /> :
        <Fields fields={settingsFields[key]} value={Object.fromEntries(Object.entries(changes[key] ?? {}).filter(([, value]) => !Array.isArray(value))) as Values}
          change={value => setChanges({ ...changes, [key]: { ...changes[key], ...value } })} />}</div>)}
      {mode === 'modules' && <div className="setup-fields">{fields.modules.map(([key, label]) => <label key={key} className="setup-toggle">
        <input type="checkbox" checked={changes.modules?.[key] !== false}
          onChange={event => setChanges({ ...changes, modules: { ...changes.modules, [key]: event.target.checked } })} />{label}</label>)}</div>}
    </fieldset>
    {!readOnly && <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button>}
  </form>;
}

function History({ id, timezone }: { id: string; timezone: string }) {
  const [page, setPage] = useState(1);
  const result = useQuery({ queryKey: ['setup', id, 'activity', page], queryFn: ({ signal }) =>
    request<Page<{ _id: string; action: string; createdAt: string }>>(pathFor(id) + '/audit-logs', { signal, params: { page } }) });
  return <section className="panel setup-section"><h2>Activity History</h2>
    {result.isPending ? <p role="status">Loading activity…</p> : result.isError ? <ErrorPanel error={result.error} retry={result.refetch} />
      : result.data.items.length ? <ul className="setup-records">{result.data.items.map(item => <li key={item._id}><span><strong>{item.action.replaceAll('.', ' ')}</strong>
        <small>{localTime(item.createdAt, timezone)}</small></span></li>)}</ul> : <p className="muted">No setup activity recorded.</p>}
    {result.data && <div className="setup-actions"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page}</span><Button variant="outline" disabled={page * result.data.pagination.limit >= result.data.pagination.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
  </section>;
}

function Residents({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  type Member = { _id: string; fullName?: string; residentType: string; flatNumber?: string; accountStatus?: string };
  const result = useQuery({ queryKey: ['setup', id, 'members', page],
    queryFn: ({ signal }) => request<Page<Member>>(pathFor(id) + '/members', { signal, params: { page } }) });
  return <section className="panel setup-section"><h2>Resident occupancy</h2>
    {result.isPending ? <p role="status">Loading residents...</p> : result.isError ? <ErrorPanel error={result.error} retry={result.refetch} />
      : result.data.items.length ? <ul className="setup-records">{result.data.items.map(item =>
        <li key={item._id}><span><strong>{item.fullName ?? 'Profile incomplete'}</strong>
          <small>{[item.flatNumber && 'Flat ' + item.flatNumber, roleLabel(item.residentType), item.accountStatus && roleLabel(item.accountStatus)].filter(Boolean).join(' / ')}</small></span></li>)}</ul>
        : <p className="muted">No approved memberships.</p>}
    {result.data && result.data.pagination.total > result.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span>
      <Button variant="outline" disabled={page * result.data.pagination.limit >= result.data.pagination.total} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
  </section>;
}

function useStoredBranding(id: string, external: Draft['branding']) {
  return useQuery({
    queryKey: ['setup', id, 'branding', external],
    enabled: !external?.logo || !external?.cover,
    queryFn: async ({ signal }) => {
      const path = pathFor(id) + '/documents';
      const files = await request<Array<{ _id: string; kind: string }>>(path, { signal });
      async function get(kind: string, configured: unknown) {
        if (secureImage(configured)) return configured;
        const file = files.find(row => row.kind === kind);
        if (!file) return undefined;
        const data = await request<{ mime: string; content: string }>(path + '/' + file._id, { signal });
        return ['image/png', 'image/jpeg', 'image/webp'].includes(data.mime) ? 'data:' + data.mime + ';base64,' + data.content : undefined;
      }
      const [logo, cover] = await Promise.all([get('LOGO', external?.logo), get('COVER', external?.cover)]);
      return { logo, cover };
    },
  }).data;
}

function DetailFields({ title, fields, values }: { title: string; fields: Array<{ key: string; label: string; options?: readonly string[] }>; values?: Values }) {
  return <section className="panel setup-section"><h2>{title}</h2><dl className="setup-fields">{fields.map(field => {
    const value = values?.[field.key];
    return <div key={field.key}><dt>{field.label}</dt><dd>{value === undefined ? '—' : field.options ? roleLabel(String(value)) : String(value)}</dd></div>;
  })}</dl></section>;
}

function Profile({ detail, platformAdmin, defaultTab }: { detail: Detail; platformAdmin: boolean; defaultTab?: string }) {
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const tab = params.get('tab') ?? defaultTab ?? 'overview';
  const archived = detail.status === 'ARCHIVED';
  const writable = !archived && detail.status !== 'DRAFT';
  const brand = detail.data.branding;
  const uploaded = useStoredBranding(detail.id, brand);
  const statistics = useSocietyStatistics(detail.id, platformAdmin);
  const cover = secureImage(brand?.cover) ? brand.cover : uploaded?.cover;
  const logo = secureImage(brand?.logo) ? brand.logo : uploaded?.logo;
  const setupAddress = detail.data.address;
  const presentResource = Object.hasOwn(resources, tab);
  async function status(next: string) {
    if (busy || !window.confirm(roleLabel(next) + ' this society?')) return;
    setBusy(true);
    try {
      const activating = next === 'ACTIVE';
      await request(pathFor(detail.id) + (activating ? '/activate' : '/status'), { method: activating ? 'POST' : 'PATCH',
        data: activating ? undefined : { status: next } });
      await refreshSetup(); toast.success('Society status updated.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <div className="dashboard-flow">
    <section className="panel setup-profile"><div className="setup-cover">{cover && <img src={cover} alt="" referrerPolicy="no-referrer" />}</div>
      <div className="setup-title"><div className="setup-brand">{logo ? <img src={logo} alt="" referrerPolicy="no-referrer" /> : <Building2 size={26} />}
        <div className="workspace-heading"><h1>{detail.name}</h1><p>{detail.code} · {[setupAddress?.line1, setupAddress?.city, setupAddress?.state].filter(Boolean).join(', ') || 'Address pending'}</p></div></div>
        {badge(detail.status)}</div>
      <div className="setup-actions">
        {platformAdmin && <><Link to={basePath(true)} className="button outline">All Societies</Link>
          <Link to={basePath(true) + '/' + detail.id + '/admins'} className="button outline">Administrators</Link></>}
        {detail.status === 'DRAFT' && <Link to={basePath(platformAdmin) + '/' + detail.id + '/draft'} className="button primary">Continue draft</Link>}
        {platformAdmin && detail.status === 'ACTIVE' && <Button variant="outline" disabled={busy} onClick={() => void status('INACTIVE')}>Deactivate</Button>}
        {platformAdmin && ['INACTIVE', 'SUSPENDED'].includes(detail.status) && <Button disabled={busy} onClick={() => void status('ACTIVE')}>Reactivate</Button>}
        {platformAdmin && detail.status === 'ACTIVE' && <Button variant="outline" disabled={busy} onClick={() => void status('SUSPENDED')}>Suspend</Button>}
        {platformAdmin && !archived && <Button variant="outline" disabled={busy} onClick={() => void status('ARCHIVED')}>Archive</Button>}
      </div>
    </section>
    <SummaryCards summary={statistics.data ?? detail.summary} />
    <nav className="setup-tabs" aria-label="Society profile tabs">{tabs.filter(([, id]) => platformAdmin || id !== 'administrators').map(([label, id]) =>
      <button type="button" key={id} aria-current={tab === id || (id === 'blocks' && ['floors', 'flats'].includes(tab)) ? 'page' : undefined}
        onClick={() => setParams({ tab: id })}>{label}</button>)}</nav>
    {tab === 'overview' && <section className="panel setup-section"><h2>Society overview</h2>
      <p>{detail.data.basic?.description ?? 'No society description provided.'}</p></section>}
    {tab === 'information' && <DetailFields title="Society Information" fields={fields.basic} values={detail.data.basic} />}
    {tab === 'contact' && <><DetailFields title="Address and Location" fields={fields.address} values={detail.data.address} />
      <DetailFields title="Contact Information" fields={fields.contact} values={detail.data.contact} /></>}
    {platformAdmin && tab === 'administrators' && <section className="panel setup-section"><h2>Society Administrators</h2>
      <p>{detail.summary.administrators} approved assignments</p><Link className="button outline" to={basePath(true) + '/' + detail.id + '/admins'}>Manage assignments</Link></section>}
    {platformAdmin && tab === 'residents' && <SummaryCards summary={statistics.data ?? detail.summary} />}
    {!platformAdmin && tab === 'residents' && <Residents id={detail.id} />}
    {presentResource && <><div className="setup-actions">{(['blocks', 'floors', 'flats', 'gates', 'parking', 'amenities', 'emergency'] as const).map(resource =>
      <Button variant={resource === tab ? 'primary' : 'outline'} key={resource} onClick={() => setParams({ tab: resource })}>{resources[resource].title}</Button>)}</div>
      <Records key={tab} id={detail.id} resource={tab as Resource} readOnly={!writable} /></>}
    {tab === 'committee' && <Committee id={detail.id} platformAdmin={platformAdmin} readOnly={!writable} />}
    {tab === 'documents' && <Documents id={detail.id} readOnly={archived} />}
    {tab === 'activity' && <History id={detail.id} timezone={String(setupAddress?.timezone ?? 'UTC')} />}
    {(['security', 'billing', 'settings'].includes(tab) || (platformAdmin && tab === 'modules')) && <>
      <div className="setup-actions">
        {tab === 'security' && <><Button variant="outline" onClick={() => setParams({ tab: 'gates' })}>Gates</Button>
          <Button variant="outline" onClick={() => setParams({ tab: 'emergency' })}>Emergency contacts</Button></>}
        {tab === 'settings' && platformAdmin && <Button variant="outline" onClick={() => setParams({ tab: 'modules' })}>Module configuration</Button>}
      </div>
      <SettingsForm key={tab + detail.version} detail={detail} mode={tab} readOnly={archived} platformAdmin={platformAdmin} /></>}
  </div>;
}

function SavedSociety({ platformAdmin, draft, defaultTab, societyId }: { platformAdmin: boolean; draft?: boolean; defaultTab?: string; societyId?: string }) {
  const params = useParams();
  const id = societyId ?? params.id;
  const detail = useSocietyDetails(id, platformAdmin);
  if (detail.isPending) return <div className="skeleton skeleton-banner" role="status" aria-label="Loading society" />;
  if (detail.isError) return <ErrorPanel error={detail.error} retry={detail.refetch} />;
  if (draft && detail.data.status !== 'DRAFT') return <Navigate to={basePath(platformAdmin) + '/' + id} replace />;
  return draft ? <Wizard key={id} initial={detail.data} platformAdmin={platformAdmin} /> : <Profile detail={detail.data} platformAdmin={platformAdmin} defaultTab={defaultTab} />;
}

export default function SocietySetup({ platformAdmin, societyId, defaultTab }: { platformAdmin: boolean; societyId?: string; defaultTab?: string }) {
  if (!platformAdmin && societyId) return <SavedSociety key={societyId} platformAdmin={false} societyId={societyId} defaultTab={defaultTab} />;
  if (platformAdmin) return <Routes>
    <Route index element={<SocietyList platformAdmin />} />
    <Route path="create" element={<Registration />} />
    <Route path=":id" element={<SavedSociety platformAdmin />} />
    <Route path=":id/edit" element={<SavedSociety platformAdmin defaultTab="settings" />} />
    <Route path=":id/draft" element={<SavedSociety platformAdmin draft />} />
    <Route path="*" element={<Navigate to={basePath(true)} replace />} />
  </Routes>;
  return <Routes>
    <Route path="/setup" element={<SocietyList platformAdmin={platformAdmin} />} />
    <Route path="/setup/new" element={platformAdmin ? <Wizard platformAdmin /> : <Navigate to="/setup" replace />} />
    <Route path="/setup/:id" element={<SavedSociety platformAdmin={platformAdmin} />} />
    <Route path="/setup/:id/draft" element={<SavedSociety platformAdmin={platformAdmin} draft />} />
    <Route path="*" element={<Navigate to="/setup" replace />} />
  </Routes>;
}
