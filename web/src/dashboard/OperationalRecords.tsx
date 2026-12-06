import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { localTime, roleLabel } from '../format';
import type { Page } from '../setup/types';
import type { Society } from '../types';
import { CredentialAccess } from './CredentialAccess';
import type { Approval } from './types';
import '../setup/setup.css';

type Resident = { _id: string; userId?: string; fullName?: string; flatNumber?: string; residentType: string; accountStatus?: string };
type Visitor = { _id: string; fullName?: string; purpose?: string; status: string; expectedAt?: string };
const residentColumns = ['Name', 'Flat', 'Resident Type', 'Account Status'];
const residentValues = (row: Resident) => [row.fullName ?? '', row.flatNumber ?? '', roleLabel(row.residentType), row.accountStatus ?? ''];
const csv = (value: string) => '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';

export function ResidentApprovals({ rows, society }: { rows: Approval[]; society: Society }) {
  const mutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'APPROVED' | 'REJECTED' }) =>
      request('/admin/residents/' + id + '/approval', { method: 'PATCH', data: { status } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['society'] }); toast.success('Resident application updated.'); },
    onError: error => toast.error(errorMessage(error)),
  });
  return <section className="panel setup-section">
    <h2>Pending Resident Approvals</h2>
    {rows.length ? <ul className="setup-records">{rows.map(row => <li key={row.id}>
      <span><strong>{row.fullName ?? 'Profile incomplete'}</strong><small>{[row.flatNumber, roleLabel(row.residentType)].filter(Boolean).join(' / ')}</small></span>
      {society.role === 'SOCIETY_ADMIN' && <div className="setup-actions">{(['APPROVED', 'REJECTED'] as const).filter(status =>
        society.permissions.includes(status === 'APPROVED' ? 'residents:approve' : 'residents:reject')).map(status =>
        <Button key={status} variant={status === 'APPROVED' ? 'primary' : 'outline'} disabled={mutation.isPending} onClick={() => {
          if (window.confirm(status === 'APPROVED' ? 'Approve this resident application?' : 'Reject this resident application?')) mutation.mutate({ id: row.id, status });
        }}>{status === 'APPROVED' ? 'Approve' : 'Reject'}</Button>)}</div>}
    </li>)}</ul> : <p>No residents are waiting for approval.</p>}
  </section>;
}

const records = {
  deliveries: { path: '/admin/deliveries', title: 'Delivery Register', columns: ['Carrier', 'Status', 'Received'],
    values: (row: { carrier?: string; status: string; createdAt?: string }, timezone: string) =>
      [row.carrier ?? '', roleLabel(row.status), row.createdAt ? localTime(row.createdAt, timezone) : ''] },
  maintenance: { path: '/admin/maintenance/requests', title: 'Maintenance Register', columns: ['Request', 'Category', 'Priority', 'Status', 'Created'],
    values: (row: { title?: string; category?: string; priority?: string; status: string; createdAt?: string }, timezone: string) =>
      [row.title ?? '', roleLabel(row.category ?? ''), roleLabel(row.priority ?? ''), roleLabel(row.status), row.createdAt ? localTime(row.createdAt, timezone) : ''] },
  guards: { path: '/admin/guards', title: 'Security Guard Assignments', columns: ['Guard', 'Status'],
    values: (row: { fullName?: string; status: string }) => [row.fullName ?? '', roleLabel(row.status)] },
};
type RecordType = 'residents' | 'visitors' | keyof typeof records;

export function OperationalRecords({ society, type }: { society: Society; type: RecordType }) {
  const [page, setPage] = useState(1);
  const [residentType, setResidentType] = useState('');
  const [access, setAccess] = useState<string | null>(null);
  const residentParams = { page, residentType: residentType || undefined };
  const residents = type === 'residents';
  const config = type === 'residents' || type === 'visitors' ? undefined : records[type];
  // Login access (status, one-time codes, trusted phones) for residents and guards of this society.
  const loginAccess = (residents && society.permissions.includes('residents:read')) || (type === 'guards' && society.permissions.includes('security:read'));
  const entries = useQuery({
    queryKey: ['society', society.id, type, page, residentType, society.permissionVersion],
    queryFn: async ({ signal }) => {
      if (residents) {
        const result = await request<Page<Resident>>('/admin/residents', { signal, params: residentParams });
        return { ...result, items: result.items.map(row => ({ id: row._id, userId: row.userId, cells: residentValues(row) })) };
      }
      if (config) {
        const result = await request<Page<{ _id: string; userId?: string; status: string; createdAt?: string }>>(config.path, { signal, params: { page } });
        return { ...result, items: result.items.map(row => ({ id: row._id, userId: row.userId, cells: config.values(row, society.timezone) })) };
      }
      const result = await request<Page<Visitor>>('/admin/visitors', { signal, params: { page } });
      return { ...result, items: result.items.map(row => ({ id: row._id, userId: undefined as string | undefined,
        cells: [row.fullName ?? '', row.purpose ?? '', roleLabel(row.status), row.expectedAt ? localTime(row.expectedAt, society.timezone) : ''] })) };
    },
  });
  const exportPage = useMutation({
    mutationFn: (params: typeof residentParams) => request<Page<Resident>>('/admin/residents/export', { params }),
    onSuccess: (result, params) => {
      const lines = [residentColumns, ...result.items.map(residentValues)].map(row => row.map(csv).join(','));
      const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'residents-page-' + params.page + '.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    onError: error => toast.error(errorMessage(error)),
  });
  return <section className="panel setup-section">
    <header className="setup-title"><h2>{residents ? 'Resident Directory' : config?.title ?? 'Visitor Register'}</h2>
      {residents && <div className="setup-actions">
        <label>Resident type <select value={residentType} disabled={exportPage.isPending} onChange={event => {
          setResidentType(event.target.value);
          setPage(1);
        }}>
          <option value="">All residents</option><option value="OWNER">Owners</option>
          <option value="TENANT">Tenants</option><option value="FAMILY_MEMBER">Family members</option>
        </select></label>
        {society.permissions.includes('residents:export') && <Button variant="outline" disabled={!entries.data?.items.length || exportPage.isPending}
          onClick={() => exportPage.mutate(residentParams)}>Export this page</Button>}
      </div>}</header>
    {entries.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading records" /> :
      entries.isError ? <p role="alert">{errorMessage(entries.error)}</p> :
      entries.data.items.length ? <div className="setup-table"><table>
        <thead><tr>{(residents ? residentColumns : config?.columns ?? ['Name', 'Purpose', 'Status', 'Expected']).map(label => <th scope="col" key={label}>{label}</th>)}
          {loginAccess && <th scope="col">Login access</th>}</tr></thead>
        <tbody>{entries.data.items.map(row => <tr key={row.id}>{row.cells.map((cell, index) => <td key={index}>{cell || '—'}</td>)}
          {loginAccess && <td>{row.userId ? <Button variant="outline" onClick={() => setAccess(row.userId ?? null)}>Manage</Button> : '—'}</td>}</tr>)}</tbody>
      </table></div> : <p>No records found.</p>}
    {entries.data && entries.data.pagination.total > entries.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1 || exportPage.isPending} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page}</span><Button variant="outline" disabled={page * entries.data.pagination.limit >= entries.data.pagination.total || exportPage.isPending}
        onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    {access && <CredentialAccess key={access} society={society} userId={access} onClose={() => setAccess(null)} />}
  </section>;
}
