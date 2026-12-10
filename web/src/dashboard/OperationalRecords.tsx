import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { csv } from '../csv';
import { localTime, roleLabel } from '../format';
import type { Page } from '../setup/types';
import type { Society } from '../types';
import { CredentialAccess } from './CredentialAccess';
import { RecordActionDrawer, recordAction } from './ServiceDesk';
import '../setup/setup.css';

type Resident = { _id: string; userId?: string; fullName?: string; flatNumber?: string; residentType: string; accountStatus?: string };
const residentColumns = ['Name', 'Flat', 'Resident Type', 'Account Status'];
const residentValues = (row: Resident) => [row.fullName ?? '', row.flatNumber ?? '', roleLabel(row.residentType), row.accountStatus ?? ''];

const records = {
  deliveries: { path: '/admin/deliveries', title: 'Delivery Register', columns: ['Carrier', 'Status', 'Received'],
    values: (row: { carrier?: string; status: string; createdAt?: string }, timezone: string) =>
      [row.carrier ?? '', roleLabel(row.status), row.createdAt ? localTime(row.createdAt, timezone) : ''] },
  maintenance: { path: '/admin/maintenance/requests', title: 'Maintenance Register', columns: ['Request', 'Category', 'Priority', 'Status', 'Created'],
    values: (row: { title?: string; category?: string; priority?: string; status: string; createdAt?: string }, timezone: string) =>
      [row.title ?? '', roleLabel(row.category ?? ''), roleLabel(row.priority ?? ''), roleLabel(row.status), row.createdAt ? localTime(row.createdAt, timezone) : ''] },
  guards: { path: '/admin/guards', title: 'Security Guard Assignments', columns: ['Guard', 'Username', 'Status'],
    values: (row: { fullName?: string; username?: string | null; status: string }) => [row.fullName ?? '', row.username ?? '', roleLabel(row.status)] },
};
type RecordType = 'residents' | keyof typeof records;

export function OperationalRecords({ society, type }: { society: Society; type: RecordType }) {
  const [page, setPage] = useState(1);
  const [residentType, setResidentType] = useState('');
  const [access, setAccess] = useState<string | null>(null);
  const [acting, setActing] = useState<{ id: string; status: string; title: string } | null>(null);
  const residentParams = { page, residentType: residentType || undefined };
  const residents = type === 'residents';
  const config = type === 'residents' ? undefined : records[type];
  // Login access (status, one-time codes, trusted phones) for residents and guards of this society.
  const loginAccess = (residents && society.permissions.includes('residents:read')) || (type === 'guards' && society.permissions.includes('security:read'));
  // Office actions: repair status (maintenance:manage) and parcel handover (deliveries:manage).
  const actions = (type === 'maintenance' && society.permissions.includes('maintenance:manage')) || (type === 'deliveries' && society.permissions.includes('deliveries:manage'));
  const entries = useQuery({
    queryKey: ['society', society.id, type, page, residentType, society.permissionVersion],
    queryFn: async ({ signal }) => {
      if (!config) {
        const result = await request<Page<Resident>>('/admin/residents', { signal, params: residentParams });
        return { ...result, items: result.items.map(row => ({ id: row._id, userId: row.userId, status: '', cells: residentValues(row) })) };
      }
      const result = await request<Page<{ _id: string; userId?: string; status: string; createdAt?: string }>>(config.path, { signal, params: { page } });
      return { ...result, items: result.items.map(row => ({ id: row._id, userId: row.userId, status: row.status, cells: config.values(row, society.timezone) })) };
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
    <header className="setup-title"><h2>{residents ? 'Resident Directory' : config?.title}</h2>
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
      entries.isError ? <div><p role="alert">{errorMessage(entries.error)}</p><Button variant="outline" onClick={() => void entries.refetch()}>Retry</Button></div> :
      entries.data.items.length ? <div className="setup-table"><table>
        <thead><tr>{(residents ? residentColumns : config?.columns ?? []).map(label => <th scope="col" key={label}>{label}</th>)}
          {loginAccess && <th scope="col">Login access</th>}{actions && <th scope="col">Action</th>}</tr></thead>
        <tbody>{entries.data.items.map(row => <tr key={row.id}>{row.cells.map((cell, index) => <td key={index}>{index ? cell || '—' : <AvatarCell name={cell} single={!residents && type !== 'guards'}>{cell || '—'}</AvatarCell>}</td>)}
          {loginAccess && <td>{row.userId ? <Button variant="outline" onClick={() => setAccess(row.userId ?? null)}>Manage</Button> : '—'}</td>}
          {actions && <td>{recordAction(type, row.status, society) ? <Button variant="outline" onClick={() => setActing({ id: row.id, status: row.status, title: row.cells[0] || 'Record' })}>{type === 'deliveries' ? 'Hand over' : 'Update'}</Button> : '—'}</td>}</tr>)}</tbody>
      </table></div> : <p>No records found.</p>}
    {entries.data && entries.data.pagination.total > entries.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1 || exportPage.isPending} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page}</span><Button variant="outline" disabled={page * entries.data.pagination.limit >= entries.data.pagination.total || exportPage.isPending}
        onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    {access && <CredentialAccess key={access} society={society} userId={access} onClose={() => setAccess(null)} />}
    {acting && (type === 'maintenance' || type === 'deliveries') && <RecordActionDrawer key={acting.id} type={type} row={acting} society={society} onClose={() => setActing(null)} />}
  </section>;
}
