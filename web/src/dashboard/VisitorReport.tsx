import { AvatarCell } from '../components/InitialAvatar';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { csv } from '../csv';
import { localDate, localTime, roleLabel } from '../format';
import type { Page } from '../setup/types';
import type { Society } from '../types';
import '../setup/setup.css';

/* Visitor Register: filters, totals per gate, walk-in audit and CSV export for the active society. The API enforces visitors:read. */
type Visit = {
  id: string; name: string; maskedMobile: string | null; category: string; purpose: string | null; company: string | null; vehicleNumber: string | null; visitorCount: number;
  flat: string | null; status: string; entryType: 'INVITED' | 'WALK_IN'; entryGate: string | null; exitGate: string | null; registeredBy: string | null; checkedInBy: string | null;
  checkedOutBy: string | null; createdAt: string; checkedInAt: string | null; checkedOutAt: string | null; durationMinutes: number | null;
};
type Report = Page<Visit> & { summary: { total: number; inside: number; completed: number; pending: number; walkIns: number };
  gates: { id: string; name: string; entries: number; exits: number }[]; categories: string[] };
const path = '/admin/visitors/report';
const statuses = ['INSIDE', 'COMPLETED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'];
const stay = (minutes: number | null) => minutes === null ? '' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';
const cells = (row: Visit, timezone: string) => [row.name, row.maskedMobile ?? '', row.entryType === 'WALK_IN' ? 'Walk-in' : 'Invited', row.category, row.purpose ?? '', row.flat ?? '',
  roleLabel(row.status), row.checkedInAt ? localTime(row.checkedInAt, timezone) : '', row.entryGate ?? '', row.checkedOutAt ? localTime(row.checkedOutAt, timezone) : '', row.exitGate ?? '',
  stay(row.durationMinutes), row.registeredBy ?? '', row.checkedInBy ?? '', row.checkedOutBy ?? ''];
const columns = ['Name', 'Mobile', 'Entry', 'Type', 'Purpose', 'Flat', 'Status', 'In', 'In gate', 'Out', 'Out gate', 'Duration', 'Registered by', 'Checked in by', 'Checked out by'];

export function VisitorReport({ society }: { society: Society }) {
  const today = localDate(society.timezone);
  const none = { from: '', to: '', status: '', category: '', gateId: '', entryType: '' };
  const [filters, setFilters] = useState({ ...none, from: today, to: today });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDeferredValue(search.trim());
  const change = (value: Partial<typeof none>) => { setFilters(current => ({ ...current, ...value })); setPage(1); };
  const params = { ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), ...(q.length > 1 && { search: q }) };
  const report = useQuery({
    queryKey: ['society', society.id, 'visitor-report', params, page, society.permissionVersion], placeholderData: keepPreviousData,
    queryFn: ({ signal }) => request<Report>(path, { signal, params: { ...params, page } }),
  });
  const download = useMutation({
    mutationFn: () => request<{ items: Visit[]; truncated: boolean }>(path + '/export', { params }),
    onSuccess: result => {
      const lines = [columns, ...result.items.map(row => cells(row, society.timezone))].map(row => row.map(csv).join(','));
      const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'visitors-' + (filters.from || 'all') + '.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (result.truncated) toast.warning('Only the latest 5,000 visits were exported. Choose a shorter period for the rest.');
    },
    onError: error => toast.error(errorMessage(error)),
  });
  const data = report.data;
  const views: [string, typeof none][] = [['Today', { ...none, from: today, to: today }], ['Inside now', { ...none, status: 'INSIDE' }], ['Walk-ins', { ...none, entryType: 'WALK_IN' }], ['All visits', none]];
  return <section className="panel setup-section" aria-label="Visitor register">
    <header className="setup-title"><h2>Visitor Register</h2>
      <Button variant="outline" disabled={!data?.items.length || download.isPending} onClick={() => download.mutate()}>{download.isPending ? 'Exporting…' : 'Export CSV'}</Button></header>
    <div className="setup-actions" role="group" aria-label="Quick views">{views.map(([label, value]) => <Button key={label} aria-pressed={JSON.stringify(value) === JSON.stringify(filters)}
      variant={JSON.stringify(value) === JSON.stringify(filters) ? 'primary' : 'outline'} onClick={() => change(value)}>{label}</Button>)}</div>
    <div className="setup-toolbar">
      <label>Search <input type="search" value={search} maxLength={60} placeholder="Name, mobile or vehicle" onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <label>From <input type="date" value={filters.from} max={filters.to || undefined} onChange={event => change({ from: event.target.value })} /></label>
      <label>To <input type="date" value={filters.to} min={filters.from || undefined} onChange={event => change({ to: event.target.value })} /></label>
      <label>Status <select value={filters.status} onChange={event => change({ status: event.target.value })}><option value="">All</option>
        {statuses.map(value => <option key={value} value={value}>{roleLabel(value)}</option>)}</select></label>
      <label>Type <select value={filters.category} onChange={event => change({ category: event.target.value })}><option value="">All</option>
        {data?.categories.map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Gate <select value={filters.gateId} onChange={event => change({ gateId: event.target.value })}><option value="">All</option>
        {data?.gates.map(gate => <option key={gate.id} value={gate.id}>{gate.name}</option>)}</select></label>
      <label>Entry <select value={filters.entryType} onChange={event => change({ entryType: event.target.value })}><option value="">All</option>
        <option value="INVITED">Invited</option><option value="WALK_IN">Walk-in</option></select></label>
    </div>
    {report.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading visits" /> :
      report.isError ? <div><p role="alert">{errorMessage(report.error)}</p><Button variant="outline" onClick={() => void report.refetch()}>Retry</Button></div> : data && <>
        <div className="setup-summary">{([['Visits', data.summary.total], ['Inside', data.summary.inside], ['Completed', data.summary.completed], ['Waiting', data.summary.pending],
          ['Walk-ins', data.summary.walkIns]] as const).map(([label, value]) => <div className="panel" key={label}><span>{label}</span><strong>{value.toLocaleString('en-IN')}</strong></div>)}</div>
        {data.gates.length > 0 && <div className="setup-table"><table><caption className="sr-only">Visits per gate</caption><thead><tr><th scope="col">Gate</th><th scope="col">Entries</th><th scope="col">Exits</th></tr></thead>
          <tbody>{data.gates.map(gate => <tr key={gate.id}><td>{gate.name}</td><td>{gate.entries}</td><td>{gate.exits}</td></tr>)}</tbody></table></div>}
        {data.items.length ? <div className="setup-table"><table><caption className="sr-only">Visits</caption>
          <thead><tr>{columns.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{data.items.map(row => <tr key={row.id}>{cells(row, society.timezone).map((cell, index) => <td key={index}>{index ? cell || '—' : <AvatarCell name={cell}>{cell || '—'}</AvatarCell>}</td>)}</tr>)}</tbody>
        </table></div> : <p>No visits match these filters.</p>}
        {data.pagination.total > data.pagination.limit && <div className="setup-actions">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span>
          <Button variant="outline" disabled={page * data.pagination.limit >= data.pagination.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </>}
  </section>;
}
