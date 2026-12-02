import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { roleLabel } from '../format';
import { Button } from './ui/button';

const statuses = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'TRIAL_STARTED', 'CONVERTED', 'NOT_INTERESTED', 'CLOSED'] as const;
type Status = typeof statuses[number];
type Lead = {
  _id: string; referenceNumber: string; fullName: string; email: string; phone: string; designation?: string; organizationName: string;
  organizationType: string; city: string; state: string; totalFlats?: number; existingSoftware?: string; interestedModules: string[];
  preferredDate?: string; preferredTime?: string; requirements?: string; status: Status; assignedTo?: string; followUpDate?: string;
  source?: Record<string, string>; createdAt: string; notes?: { _id: string; text: string; authorId: string; createdAt: string }[];
};
type List = { items: Lead[]; page: number; limit: number; total: number };
type Stats = { total: number; statuses: Record<Status, number>; conversionRate: number };
type Option = { _id: string; fullName?: string; mobileNumber: string; status: string; platformRoles?: string[] };
const configured = (import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:5001/api/v1').replace(/\/+$/, '');
const baseURL = new URL(configured, window.location.origin).origin;
const leadPath = '/api/demo-requests';
const csvCell = (value: string) => '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
function exportPage(leads: Lead[]) {
  const rows = [['Reference', 'Name', 'Organization', 'City', 'Status', 'Email', 'Contact number'],
    ...leads.map(lead => [lead.referenceNumber, lead.fullName, lead.organizationName, lead.city, roleLabel(lead.status), lead.email, lead.phone])];
  const url = URL.createObjectURL(new Blob([rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'myegate-demo-requests.csv';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function localDateTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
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
      toast.success('Demo request updated.');
    },
    onError: failure => toast.error(errorMessage(failure)),
  });
  useEffect(() => { dialog.current?.showModal(); }, []);
  const fields = [['Contact', lead.fullName], ['Email', lead.email], ['Phone', lead.phone], ['Designation', lead.designation],
    ['Organization', lead.organizationName], ['Organization type', lead.organizationType], ['Location', [lead.city, lead.state].join(', ')],
    ['Flats', lead.totalFlats], ['Existing software', lead.existingSoftware], ['Interested modules', lead.interestedModules.join(', ')],
    ['Preferred demo', [lead.preferredDate, lead.preferredTime && lead.preferredTime + ' IST'].filter(Boolean).join(' ')],
    ['Requirements', lead.requirements], ['Campaign', Object.values(lead.source ?? {}).join(' / ')]];
  return <dialog className="lead-drawer" ref={dialog} onClose={close} aria-labelledby="lead-title">
    <div className="setup-title"><div><h2 id="lead-title">{lead.organizationName}</h2><p>{lead.referenceNumber}</p></div>
      <Button variant="outline" onClick={() => dialog.current?.close()}>Close</Button></div>
    <dl className="lead-fields">{fields.filter(([, value]) => value != null && value !== '').map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <form className="setup-actions" onSubmit={event => {
      event.preventDefault();
      changes.mutate({ path: '/status', method: 'PATCH', data: { status, followUpDate: followUp ? new Date(followUp).toISOString() : null } });
    }}><label>Status <select value={status} onChange={event => setStatus(event.target.value as Status)}>
      {statuses.map(item => <option key={item} value={item}>{roleLabel(item)}</option>)}</select></label>
      <label>Follow-up or demo time <input type="datetime-local" value={followUp} onChange={event => setFollowUp(event.target.value)} /></label>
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
    <section><h3>Follow-up notes</h3>{lead.notes?.length ? <ul className="setup-records">{lead.notes.map(item => <li key={item._id}>
      <span>{item.text}<small>{new Date(item.createdAt).toLocaleString()}</small></span></li>)}</ul> : <p>No notes yet.</p>}
      <form className="lead-note" onSubmit={event => {
        event.preventDefault();
        if (note.trim()) changes.mutate({ path: '/notes', method: 'POST', data: { text: note.trim() } });
      }}><label>New note<textarea rows={4} value={note} onChange={event => setNote(event.target.value)} maxLength={2000} required /></label>
        <Button type="submit" disabled={changes.isPending || !note.trim()}>Add note</Button></form></section>
  </dialog>;
}
export default function DemoRequests({ administratorId }: { administratorId: string }) {
  const [draft, setDraft] = useState('');
  const [q, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'table' | 'board'>('table');
  const [selected, select] = useState('');
  const list = useQuery({ queryKey: ['demo-requests', 'list', q, status, page],
    queryFn: ({ signal }) => request<List>(leadPath, { baseURL, signal, params: { q: q || undefined, status: status || undefined, page } }) });
  const stats = useQuery({ queryKey: ['demo-requests', 'stats'],
    queryFn: ({ signal }) => request<Stats>(leadPath + '/stats', { baseURL, signal }) });
  const detail = useQuery({ queryKey: ['demo-requests', 'detail', selected], enabled: Boolean(selected),
    queryFn: ({ signal }) => request<Lead>(leadPath + '/' + selected, { baseURL, signal }) });
  function search(event: FormEvent) { event.preventDefault(); setQuery(draft.trim()); setPage(1); }
  return <div className="dashboard-flow lead-workspace">
    <header className="workspace-heading"><h1>Demo Requests</h1><p>Manage early-access inquiries and demo follow-up.</p></header>
    {stats.isError && <p role="alert">{errorMessage(stats.error)}</p>}
    {stats.data && <div className="setup-summary">
      <div className="panel"><span>Total leads</span><strong>{stats.data.total}</strong></div>
      {statuses.slice(0, 6).map(item => <div className="panel" key={item}><span>{roleLabel(item)}</span><strong>{stats.data?.statuses[item]}</strong></div>)}
      <div className="panel"><span>Conversion rate</span><strong>{stats.data.conversionRate.toFixed(1)}%</strong></div>
    </div>}
    <form onSubmit={search} className="panel setup-toolbar">
      <label>Search requests<input type="search" value={draft} maxLength={100} onChange={event => setDraft(event.target.value)} /></label>
      <label>Status<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All statuses</option>{statuses.map(item => <option key={item} value={item}>{roleLabel(item)}</option>)}</select></label>
      <Button type="submit" variant="outline">Search</Button>
      <div className="setup-actions"><Button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')} variant={view === 'table' ? 'primary' : 'outline'}>Table</Button>
        <Button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')} variant={view === 'board' ? 'primary' : 'outline'}>Kanban</Button>
        <Button type="button" variant="outline" disabled={!list.data?.items.length} onClick={() => exportPage(list.data?.items ?? [])}>Export this page</Button></div>
    </form>
    {list.isPending ? <div role="status" aria-label="Loading demo requests" className="skeleton skeleton-banner" /> :
      list.isError ? <p role="alert">{errorMessage(list.error)}</p> :
      !list.data.items.length ? <section className="panel"><p>No demo requests match your search.</p></section> :
      view === 'board' ? <div className="lead-board">{statuses.filter(item => !status || item === status).map(item =>
        <section className="panel" key={item}><h2>{roleLabel(item)}</h2>
          {list.data.items.filter(lead => lead.status === item).map(lead => <button type="button" key={lead._id} onClick={() => select(lead._id)}>
            <strong>{lead.organizationName}</strong><small>{lead.fullName}</small></button>)}</section>)}</div> :
        <div className="panel setup-table"><table><thead><tr>{['Reference', 'Organization', 'Contact', 'Location', 'Status', 'Received', 'Action'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{list.data.items.map(lead => <tr key={lead._id}><td>{lead.referenceNumber}</td><td>{lead.organizationName}</td><td>{lead.fullName}</td><td>{lead.city}</td>
            <td>{roleLabel(lead.status)}</td><td>{new Date(lead.createdAt).toLocaleDateString()}</td><td><Button variant="outline" onClick={() => select(lead._id)}>View details</Button></td></tr>)}</tbody></table></div>}
    {list.data && <div className="setup-actions"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page} · {list.data.total} requests</span><Button variant="outline" disabled={page * list.data.limit >= list.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
    {selected && (detail.isError ? <div role="alert">{errorMessage(detail.error)} <Button variant="ghost" onClick={() => select('')}>Dismiss</Button></div> :
      detail.data ? <LeadDetails key={selected} lead={detail.data} selected={selected} administratorId={administratorId} close={() => select('')} /> : <p role="status">Loading request…</p>)}
  </div>;
}
