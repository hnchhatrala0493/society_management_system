import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { localTime } from '../format';
import type { Society } from '../types';
import { Drawer, Foot, Input, Listing, Pages, Pick, Status, Tabs, useList, useWrite } from './management';

/*
 * Helpdesk complaints raised from the Resident App, and the office actions on repair requests and parcels.
 * Reads need maintenance:read / deliveries:read; every change needs maintenance:manage / deliveries:manage (checked by the Admin API).
 */

type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
type Complaint = { id: string; reference: string; category: string; title: string; description: string; priority: string; status: ComplaintStatus; flat: string | null;
  assignedTo: string | null; createdAt: string; updatedAt: string; raisedBy?: string | null;
  updates?: { id: string; at: string; side: 'RESIDENT' | 'OFFICE'; status: ComplaintStatus | null; note: string | null; by: string }[] };
type ComplaintPage = { items: Complaint[]; counts: Record<ComplaintStatus, number>; pagination: { page: number; limit: number; total: number }; categories: string[] };

const filters = [['ACTIVE', 'Active'], ['OPEN', 'Open'], ['IN_PROGRESS', 'In progress'], ['RESOLVED', 'Resolved'], ['CLOSED', 'Closed'], ['', 'All']] as const;
type Filter = typeof filters[number][0];
/** Same moves as the Admin API (web/backend/src/service-desk-admin.ts). */
const officeMoves: Record<ComplaintStatus, readonly ComplaintStatus[]> = { OPEN: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'], IN_PROGRESS: ['RESOLVED', 'CLOSED', 'OPEN'], RESOLVED: ['IN_PROGRESS', 'CLOSED'], CLOSED: [] };
const priorities = [['', 'Keep priority'], ['LOW', 'Low'], ['MEDIUM', 'Normal'], ['HIGH', 'High'], ['URGENT', 'Urgent']] as const;
const label = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');

export function ComplaintDesk({ society }: { society: Society }) {
  const [status, setStatus] = useState<Filter>('ACTIVE');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const key = ['society', society.id, 'complaints'] as const;
  const list = useList<ComplaintPage>([...key, society.permissionVersion], '/admin/complaints', { status, category, page });
  const counts = list.data?.counts;
  return <section className="panel setup-section" aria-label="Helpdesk complaints">
    <header className="setup-title"><h2>Helpdesk Complaints</h2>
      <div className="setup-actions"><Pick label="Category" value={category} onChange={value => { setCategory(value); setPage(1); }}
        options={[['', 'All categories'], ...(list.data?.categories ?? []).map(item => [item, item] as const)]} /></div></header>
    <Tabs label="Status" options={filters.map(([value, text]) => [value, text + (counts && value && value !== 'ACTIVE' ? ' (' + counts[value] + ')' : counts && value === 'ACTIVE' ? ' (' + (counts.OPEN + counts.IN_PROGRESS) + ')' : '')] as const)}
      value={status} onChange={value => { setStatus(value); setPage(1); }} />
    <Listing result={list} empty={list.data && !list.data.items.length ? 'No complaints here.' : undefined}>
      {list.data && <div className="setup-table"><table><caption className="sr-only">Complaints</caption>
        <thead><tr>{['Reference', 'Complaint', 'Flat', 'Priority', 'Status', 'Raised', ''].map(text => <th scope="col" key={text}>{text}</th>)}</tr></thead>
        <tbody>{list.data.items.map(row => <tr key={row.id}>
          <td>{row.reference}</td><td><button type="button" className="text-button" onClick={() => setOpen(row.id)}>{row.title}</button><small> {row.category}</small></td>
          <td>{row.flat ?? '—'}</td><td><Status value={row.priority} /></td><td><Status value={row.status} /></td><td>{localTime(row.createdAt, society.timezone)}</td>
          <td><Button variant="ghost" aria-label={'Open ' + row.reference} onClick={() => setOpen(row.id)}>Open</Button></td>
        </tr>)}</tbody></table></div>}
      <Pages pagination={list.data && { ...list.data.pagination, hasMore: list.data.pagination.page * list.data.pagination.limit < list.data.pagination.total }} onPage={setPage} />
    </Listing>
    {open && <ComplaintDrawer key={open} id={open} society={society} listKey={key} onClose={() => setOpen(null)} />}
  </section>;
}

function ComplaintDrawer({ id, society, listKey, onClose }: { id: string; society: Society; listKey: readonly unknown[]; onClose: () => void }) {
  const detail = useQuery({ queryKey: [...listKey, 'detail', id], queryFn: ({ signal }) => request<Complaint>('/admin/complaints/' + id, { signal }) });
  const manage = society.permissions.includes('maintenance:manage');
  const [next, setNext] = useState('');
  const [note, setNote] = useState('');
  const [priority, setPriority] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const write = useWrite(listKey, () => { setNote(''); setNext(''); setPriority(''); });
  const row = detail.data;
  const change = (event: FormEvent) => {
    event.preventDefault();
    if (!row) return;
    if (next) write.mutate({ path: '/admin/complaints/' + id + '/status', message: 'Complaint ' + label(next).toLowerCase(),
      data: { status: next, ...(note.trim() && { note: note.trim() }), ...(priority && { priority }), ...(assignedTo.trim() && { assignedTo: assignedTo.trim() }) } });
    else if (note.trim()) write.mutate({ path: '/admin/complaints/' + id + '/comments', message: 'Comment added', data: { note: note.trim() } });
  };
  return <Drawer title={row ? row.reference + ' · ' + row.title : 'Complaint'} subtitle={row ? [row.category, row.flat, row.raisedBy].filter(Boolean).join(' · ') : society.name} onClose={onClose}>
    <div className="manage-body">
      {detail.isPending ? <p role="status">Loading…</p> : detail.isError ? <p role="alert">{errorMessage(detail.error)}</p> : row && <>
        <div className="manage-marks"><Status value={row.status} /><Status value={row.priority} /></div>
        <p>{row.description}</p>
        <dl className="manage-facts"><dt>Raised</dt><dd>{localTime(row.createdAt, society.timezone)}</dd><dt>Assigned to</dt><dd>{row.assignedTo ?? '—'}</dd></dl>
        <h3>Timeline</h3>
        <ul className="manage-list">{(row.updates ?? []).map(item => <li key={item.id}><span>{item.by}{item.status && ' · ' + label(item.status)}{item.note && ': ' + item.note}</span>
          <small>{localTime(item.at, society.timezone)}</small></li>)}</ul>
        {manage && row.status !== 'CLOSED' && <form onSubmit={change}><fieldset className="action-fields" disabled={write.isPending}>
          <Input label="Move to">{inputId => <select id={inputId} value={next} onChange={event => setNext(event.target.value)}>
            <option value="">No change (comment only)</option>{officeMoves[row.status].map(value => <option key={value} value={value}>{label(value)}</option>)}</select>}</Input>
          {next && <Input label="Priority">{inputId => <select id={inputId} value={priority} onChange={event => setPriority(event.target.value)}>{priorities.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>}</Input>}
          {next && <Input label="Assigned to" hint="A person or team, for example Plumber Ramesh">{inputId => <input id={inputId} maxLength={80} value={assignedTo} onChange={event => setAssignedTo(event.target.value)} />}</Input>}
          <Input label={next === 'CLOSED' ? 'Why is it closed? (the resident sees this)' : 'Note for the resident'}>{inputId =>
            <textarea id={inputId} rows={3} maxLength={1000} required={!next || next === 'CLOSED'} value={note} onChange={event => setNote(event.target.value)} />}</Input>
          <Foot busy={write.isPending} label={next ? 'Update Status' : 'Add Comment'} onClose={onClose} />
        </fieldset></form>}
      </>}
    </div>
  </Drawer>;
}

/* ------------------------------------------------------ repairs and parcels */

const repairMoves: Record<string, readonly string[]> = {
  OPEN: ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], REOPENED: ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'], ASSIGNED: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['RESOLVED', 'CLOSED'], RESOLVED: ['CLOSED', 'REOPENED'], CLOSED: ['REOPENED'],
};

/** Whether a register row has an office action, and the drawer that performs it. */
export const recordAction = (type: string, status: string, society: Society) =>
  type === 'maintenance' ? society.permissions.includes('maintenance:manage') && Boolean(repairMoves[status]?.length)
    : type === 'deliveries' && society.permissions.includes('deliveries:manage') && status === 'PENDING';

export function RecordActionDrawer({ type, row, society, onClose }: { type: 'maintenance' | 'deliveries'; row: { id: string; status: string; title: string }; society: Society; onClose: () => void }) {
  const [next, setNext] = useState(type === 'deliveries' ? 'COLLECTED' : repairMoves[row.status]?.[0] ?? '');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const write = useWrite(['society', society.id, type], onClose);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (type === 'deliveries') write.mutate({ path: '/admin/deliveries/' + row.id + '/handover', message: next === 'COLLECTED' ? 'Marked collected' : 'Marked returned',
      data: { status: next, ...(next === 'COLLECTED' && { collectedByName: name.trim() }) } });
    else write.mutate({ path: '/admin/maintenance/requests/' + row.id + '/status', message: 'Request ' + label(next).toLowerCase(),
      data: { status: next, ...(note.trim() && { note: note.trim() }), ...(name.trim() && { assignedTo: name.trim() }) } });
  };
  return <Drawer title={type === 'deliveries' ? 'Hand over parcel' : 'Update repair request'} subtitle={row.title} onClose={onClose}>
    <form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
      <Input label={type === 'deliveries' ? 'Outcome' : 'Move to'}>{id => <select id={id} value={next} onChange={event => setNext(event.target.value)}>
        {(type === 'deliveries' ? ['COLLECTED', 'RETURNED'] : repairMoves[row.status] ?? []).map(value => <option key={value} value={value}>{label(value)}</option>)}</select>}</Input>
      {type === 'deliveries' ? next === 'COLLECTED' && <Input label="Collected by">{id => <input id={id} required maxLength={80} value={name} onChange={event => setName(event.target.value)} />}</Input>
        : <>
          {['ASSIGNED', 'IN_PROGRESS'].includes(next) && <Input label="Assigned to">{id => <input id={id} maxLength={80} value={name} onChange={event => setName(event.target.value)} />}</Input>}
          <Input label="Note for the resident">{id => <textarea id={id} rows={3} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />}</Input>
        </>}
      <Foot busy={write.isPending} label="Save" onClose={onClose} />
    </fieldset></form>
  </Drawer>;
}
