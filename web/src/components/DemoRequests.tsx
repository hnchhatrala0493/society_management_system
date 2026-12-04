import { useEffect, useRef, useState, type FormEvent } from 'react';
import axios from 'axios';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarCheck, CircleCheck, Clock3, Download, Users } from 'lucide-react';
import { toast } from 'sonner';
import { download, errorMessage, queryClient, request } from '../api';
import { Button } from './ui/button';
import { blobErrorMessage, deliveryLabel, emptyFilters, filterParams, filtersValid, leadStatuses as statuses, statusLabel, statusTone,
  type LeadFilters, type LeadStatus as Status } from './demo-leads';

type Delivery = { status?: string; at?: string } | null;
type Lead = {
  _id: string; referenceNumber: string; fullName: string; email: string; phone: string; designation?: string; organizationName: string;
  organizationType: string; city: string; state: string; totalFlats?: number; existingSoftware?: string; interestedModules: string[];
  preferredDate?: string; preferredTime?: string; requirements?: string; status: Status; assignedTo?: string; followUpDate?: string;
  source?: Record<string, string>; createdAt: string; notes?: { _id: string; text: string; authorId: string; createdAt: string }[];
  emailDelivery?: { team?: Delivery; requester?: Delivery; scheduled?: Delivery };
};
type List = { items: Lead[]; page: number; limit: number; total: number; totalPages?: number };
type Stats = { total: number; statuses: Record<Status, number>; conversionRate: number; pending: number; scheduled: number;
  upcomingDemos: number; completed: number; trial: number; converted: number; last30Days: number };
type Option = { _id: string; fullName?: string; mobileNumber: string; status: string; platformRoles?: string[] };
const configured = (import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:5001/api/v1').replace(/\/+$/, '');
const baseURL = new URL(configured, window.location.origin).origin;
const leadPath = '/api/demo-requests';

function localDateTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function StatusBadge({ status }: { status: string }) {
  return <span className={'lead-status lead-status-' + statusTone(status)}>{statusLabel(status)}</span>;
}

function LeadDetails({ lead, selected, administratorId, close }: { lead: Lead; selected: string; administratorId: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState(lead.status);
  const [followUp, setFollowUp] = useState(localDateTime(lead.followUpDate));
  const [assignedTo, setAssignedTo] = useState(lead.assignedTo ?? '');
  const [note, setNote] = useState('');
  const people = useQuery({ queryKey: ['demo-requests', 'assignees'],
    queryFn: ({ signal }) => request<{ items: Option[] }>('/super-admin/users', { signal, params: { limit: 100 } }) });
  const options = people.data?.items.filter(user => user.status === 'active' && user.platformRoles?.includes('SUPER_ADMIN')) ?? [];
  const changes = useMutation({
    mutationFn: ({ path, method, data }: { path: string; method: 'POST' | 'PATCH'; data: object }) =>
      request(leadPath + '/' + selected + path, { baseURL, method, data }),
    onSuccess: async (_, variables) => {
      if (variables.path === '/notes') setNote('');
      await queryClient.invalidateQueries({ queryKey: ['demo-requests'] });
      toast.success(variables.path === '/status' && status === 'DEMO_SCHEDULED' && followUp ? 'Demo scheduled. The requester will be notified by email if enabled.' : 'Demo request updated.');
    },
    onError: failure => toast.error(errorMessage(failure)),
  });
  useEffect(() => { dialog.current?.showModal(); }, []);
  const fields = [['Contact', lead.fullName], ['Email', lead.email], ['Phone', lead.phone], ['Designation', lead.designation],
    ['Society', lead.organizationName], ['Organization type', lead.organizationType], ['Location', [lead.city, lead.state].join(', ')],
    ['Flats', lead.totalFlats], ['Existing software', lead.existingSoftware], ['Interested modules', lead.interestedModules.join(', ')],
    ['Preferred demo', [lead.preferredDate, lead.preferredTime && lead.preferredTime + ' IST'].filter(Boolean).join(' ')],
    ['Requirements', lead.requirements], ['Campaign', Object.values(lead.source ?? {}).join(' / ')],
    ['Received', new Date(lead.createdAt).toLocaleString()],
    ['Emails', `Team ${deliveryLabel(lead.emailDelivery?.team)} · Requester ${deliveryLabel(lead.emailDelivery?.requester)}` +
      (lead.emailDelivery?.scheduled ? ` · Schedule ${deliveryLabel(lead.emailDelivery.scheduled)}` : '')]];
  return <dialog className="lead-drawer" ref={dialog} onClose={close} aria-labelledby="lead-title">
    <div className="setup-title"><div><h2 id="lead-title">{lead.organizationName}</h2><p>{lead.referenceNumber} · <StatusBadge status={lead.status} /></p></div>
      <Button variant="outline" onClick={() => dialog.current?.close()}>Close</Button></div>
    <dl className="lead-fields">{fields.filter(([, value]) => value != null && value !== '').map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <form className="setup-actions" onSubmit={event => {
      event.preventDefault();
      changes.mutate({ path: '/status', method: 'PATCH', data: { status, followUpDate: followUp ? new Date(followUp).toISOString() : null } });
    }}><label>Status <select value={status} onChange={event => setStatus(event.target.value as Status)}>
      {statuses.map(item => <option key={item} value={item}>{statusLabel(item)}</option>)}</select></label>
      <label>{status === 'DEMO_SCHEDULED' ? 'Demo date and time' : 'Follow-up date'} <input type="datetime-local" value={followUp} onChange={event => setFollowUp(event.target.value)} /></label>
      <Button type="submit" disabled={changes.isPending}>Save status</Button></form>
    <form className="setup-actions" onSubmit={event => {
      event.preventDefault();
      changes.mutate({ path: '/assign', method: 'PATCH', data: { assignedTo: assignedTo || null } });
    }}><label>Assigned to <select value={assignedTo} onChange={event => setAssignedTo(event.target.value)}>
      <option value="">Unassigned</option>
      {!options.some(user => user._id === administratorId) && <option value={administratorId}>Me</option>}
      {assignedTo && assignedTo !== administratorId && !options.some(user => user._id === assignedTo) && <option value={assignedTo}>Current assignee</option>}
      {options.map(user => <option value={user._id} key={user._id}>{user.fullName ?? user.mobileNumber}</option>)}</select></label>
      <Button type="submit" disabled={changes.isPending}>Save assignee</Button></form>
    <section><h3>Follow-up notes</h3>{lead.notes?.length ? <ul className="setup-records">{[...lead.notes].reverse().map(item => <li key={item._id}>
      <span>{item.text}<small>{new Date(item.createdAt).toLocaleString()}{item.authorId === administratorId ? ' · you' : ''}</small></span></li>)}</ul> : <p>No notes yet.</p>}
      <form className="lead-note" onSubmit={event => {
        event.preventDefault();
        if (note.trim()) changes.mutate({ path: '/notes', method: 'POST', data: { text: note.trim() } });
      }}><label>New note<textarea rows={4} value={note} onChange={event => setNote(event.target.value)} maxLength={2000} required /></label>
        <Button type="submit" disabled={changes.isPending || !note.trim()}>Add note</Button></form></section>
  </dialog>;
}

function SummaryCards({ stats }: { stats: Stats }) {
  const cards = [
    ['Total leads', stats.total, `${stats.last30Days} in the last 30 days`, Users],
    ['Pending requests', stats.pending, 'New or contacted, awaiting a demo', Clock3],
    ['Scheduled demos', stats.scheduled, `${stats.upcomingDemos} upcoming`, CalendarCheck],
    ['Converted customers', stats.converted, `${stats.conversionRate.toFixed(1)}% conversion rate`, CircleCheck],
  ] as const;
  return <div className="lead-summary">{cards.map(([label, value, hint, Icon]) => <div className="panel lead-card" key={label}>
    <span className="lead-card-icon"><Icon size={20} aria-hidden /></span><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>)}</div>;
}

export default function DemoRequests({ administratorId }: { administratorId: string }) {
  const [draft, setDraft] = useState<LeadFilters>(emptyFilters);
  const [filters, setFilters] = useState<LeadFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'table' | 'board'>('table');
  const [selected, select] = useState('');
  const [exporting, setExporting] = useState(false);
  const params = filterParams(filters);
  const list = useQuery({ queryKey: ['demo-requests', 'list', params, page],
    queryFn: ({ signal }) => request<List>(leadPath, { baseURL, signal, params: { ...params, page } }) });
  const stats = useQuery({ queryKey: ['demo-requests', 'stats'],
    queryFn: ({ signal }) => request<Stats>(leadPath + '/stats', { baseURL, signal }) });
  const detail = useQuery({ queryKey: ['demo-requests', 'detail', selected], enabled: Boolean(selected),
    queryFn: ({ signal }) => request<Lead>(leadPath + '/' + selected, { baseURL, signal }) });
  const change = (key: keyof LeadFilters, value: string) => setDraft(previous => ({ ...previous, [key]: value }));
  function apply(event?: FormEvent) {
    event?.preventDefault();
    if (!filtersValid(draft)) { toast.error('The end date must be on or after the start date.'); return; }
    setFilters(draft); setPage(1);
  }
  async function exportCsv() {
    setExporting(true);
    try {
      const { blob, filename } = await download(leadPath + '/export.csv', { baseURL, params });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename ?? 'myegate-demo-requests.csv';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      toast.error((axios.isAxiosError(failure) && await blobErrorMessage(failure.response?.data)) || errorMessage(failure));
    } finally { setExporting(false); }
  }
  const totalPages = list.data ? list.data.totalPages ?? Math.max(1, Math.ceil(list.data.total / list.data.limit)) : 1;
  return <div className="dashboard-flow lead-workspace">
    <header className="workspace-heading"><h1>Demo Requests</h1><p>Manage early-access inquiries, demo scheduling and follow-up.</p></header>
    {stats.isError && <p role="alert">{errorMessage(stats.error)}</p>}
    {stats.isPending ? <div role="status" aria-label="Loading lead summary" className="skeleton skeleton-banner" /> : stats.data && <>
      <SummaryCards stats={stats.data} />
      <div className="lead-pipeline" aria-label="Leads by status">{statuses.map(item =>
        <button type="button" key={item} aria-pressed={filters.status === item} onClick={() => {
          const next = { ...filters, status: filters.status === item ? '' : item };
          setDraft(next); setFilters(next); setPage(1);
        }}><StatusBadge status={item} /><strong>{stats.data?.statuses[item] ?? 0}</strong></button>)}</div>
    </>}
    <form onSubmit={apply} className="panel setup-toolbar lead-filters">
      <label>Search<input type="search" value={draft.q} maxLength={100} placeholder="Name, society, email, reference" onChange={event => change('q', event.target.value)} /></label>
      <label>Status<select value={draft.status} onChange={event => change('status', event.target.value)}>
        <option value="">All statuses</option>{statuses.map(item => <option key={item} value={item}>{statusLabel(item)}</option>)}</select></label>
      <label>City<input value={draft.city} maxLength={100} onChange={event => change('city', event.target.value)} /></label>
      <label>Received from<input type="date" value={draft.from} max={draft.to || undefined} onChange={event => change('from', event.target.value)} /></label>
      <label>Received to<input type="date" value={draft.to} min={draft.from || undefined} onChange={event => change('to', event.target.value)} /></label>
      <label>Assigned<select value={draft.assigned} onChange={event => change('assigned', event.target.value)}>
        <option value="">Anyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option></select></label>
      <div className="setup-actions">
        <Button type="submit">Apply filters</Button>
        <Button type="button" variant="ghost" onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); setPage(1); }}>Reset</Button>
      </div>
      <div className="setup-actions">
        <Button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')} variant={view === 'table' ? 'primary' : 'outline'}>Table</Button>
        <Button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')} variant={view === 'board' ? 'primary' : 'outline'}>Kanban</Button>
        <Button type="button" variant="outline" disabled={exporting || !list.data?.total} onClick={() => void exportCsv()}>
          <Download size={16} aria-hidden /> {exporting ? 'Exporting…' : 'Export CSV'}</Button></div>
    </form>
    {list.isPending ? <div role="status" aria-label="Loading demo requests" className="skeleton skeleton-banner" /> :
      list.isError ? <div role="alert" className="panel"><p>{errorMessage(list.error)}</p><Button variant="outline" onClick={() => void list.refetch()}>Retry</Button></div> :
      !list.data.items.length ? <section className="panel"><p>No demo requests match these filters.</p></section> :
      view === 'board' ? <div className="lead-board">{statuses.filter(item => !filters.status || item === filters.status).map(item =>
        <section className="panel" key={item}><h2>{statusLabel(item)}</h2>
          {list.data.items.filter(lead => lead.status === item).map(lead => <button type="button" key={lead._id} onClick={() => select(lead._id)}>
            <strong>{lead.organizationName}</strong><small>{lead.fullName} · {lead.city}</small></button>)}</section>)}</div> :
        <div className="panel setup-table"><table><thead><tr>{['Reference', 'Society', 'Contact', 'City', 'Flats', 'Status', 'Follow-up', 'Received', 'Action'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{list.data.items.map(lead => <tr key={lead._id}><td>{lead.referenceNumber}</td><td>{lead.organizationName}</td><td>{lead.fullName}</td><td>{lead.city}</td>
            <td>{lead.totalFlats ?? '—'}</td><td><StatusBadge status={lead.status} /></td>
            <td>{lead.followUpDate ? new Date(lead.followUpDate).toLocaleString() : '—'}</td>
            <td>{new Date(lead.createdAt).toLocaleDateString()}</td><td><Button variant="outline" onClick={() => select(lead._id)}>View details</Button></td></tr>)}</tbody></table></div>}
    {list.data && <div className="setup-actions"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page} of {totalPages} · {list.data.total} requests</span><Button variant="outline" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</Button></div>}
    {selected && (detail.isError ? <div role="alert">{errorMessage(detail.error)} <Button variant="ghost" onClick={() => select('')}>Dismiss</Button></div> :
      detail.data ? <LeadDetails key={selected} lead={detail.data} selected={selected} administratorId={administratorId} close={() => select('')} /> : <p role="status">Loading request…</p>)}
  </div>;
}
