import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { roleLabel } from '../format';
import { Fields } from './Forms';
import { positions, type Field } from './fields';
import { pathFor, refreshSetup } from './support';
import type { Page, Values } from './types';

const name: Field = { key: 'name', label: 'Name', required: true };
export const resources = {
  blocks: { title: 'Blocks & Wings', fields: [{ key: 'blockCode', label: 'Block code', required: true }, { key: 'blockName', label: 'Block name', required: true }, { key: 'totalFloors', label: 'Total floors (optional)', type: 'number' }] },
  floors: { title: 'Floors', fields: [{ key: 'floorNumber', label: 'Floor number', type: 'number', required: true }, { key: 'label', label: 'Floor label' }] },
  flats: { title: 'Flats', fields: [{ key: 'flatNumber', label: 'Flat number', required: true }, { key: 'flatType', label: 'Flat type' }, { key: 'status', label: 'Flat status', options: ['ACTIVE', 'INACTIVE'] }] },
  gates: { title: 'Gates', fields: [name, { key: 'direction', label: 'Direction', options: ['ENTRY', 'EXIT', 'BOTH'], required: true }] },
  parking: { title: 'Parking Configuration', fields: [name, { key: 'visitor', label: 'Visitor parking', type: 'boolean' }] },
  amenities: { title: 'Society Amenities', fields: [name] },
  emergency: { title: 'Emergency Contacts', fields: [name, { key: 'phone', label: 'Phone (+country code)', required: true }] },
} satisfies Record<string, { title: string; fields: Field[] }>;
export type Resource = keyof typeof resources;
type Row = { _id: string; [key: string]: unknown };
const recordTitle = (item: Row) => String(item.name ?? item.flatNumber ?? item.blockName ?? item.label ?? item.floorNumber ?? item._id);

export function Records({ id, resource, readOnly }: { id: string; resource: Resource; readOnly: boolean }) {
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Values>({});
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const path = pathFor(id) + '/records/';
  const itemQuery = useQuery({ queryKey: ['setup', id, resource, page], queryFn: ({ signal }) => request<Page<Row>>(path + resource, { params: { page }, signal }) });
  const blocks = useQuery({ queryKey: ['setup', id, 'blocks', 'choices'], queryFn: ({ signal }) => request<Page<Row>>(path + 'blocks', { params: { limit: 100 }, signal }),
    enabled: resource === 'floors' || resource === 'flats' });
  const floors = useQuery({ queryKey: ['setup', id, 'floors', 'choices'], queryFn: ({ signal }) => request<Page<Row>>(path + 'floors', { params: { limit: 100 }, signal }),
    enabled: resource === 'flats' });
  const fixedFields = { blocks: ['blockCode', 'totalFloors'], floors: ['floorNumber'], flats: ['flatNumber'] };
  const locked = fixedFields[resource as keyof typeof fixedFields] ?? [];
  const fields = editing ? resources[resource].fields.filter(field => !locked.includes(field.key)) : resources[resource].fields;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await request(path + resource + (editing ? '/' + editing : ''), { method: editing ? 'PATCH' : 'POST', data: form });
      setForm({});
      setEditing(undefined);
      toast.success(editing ? 'Record updated.' : 'Record added.');
      await refreshSetup();
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  async function deactivate(item: Row) {
    if (busy || !window.confirm('Deactivate ' + recordTitle(item) + '?')) return;
    setBusy(true);
    try {
      await request(path + resource + '/' + item._id, { method: 'DELETE' });
      await refreshSetup();
      toast.success('Record deactivated.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  async function reactivate(item: Row) {
    if (busy) return;
    setBusy(true);
    try {
      await request(path + resource + '/' + item._id, { method: 'PATCH', data: { status: 'ACTIVE' } });
      await refreshSetup();
      toast.success('Record activated.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  const selectedFloors = floors.data?.items.filter(floor => String(floor.blockId) === form.blockId && floor.status !== 'INACTIVE') ?? [];
  return <section className="panel setup-section"><h2>{resources[resource].title}</h2>
    {!readOnly && <form onSubmit={save} className="setup-section">
      {!editing && (resource === 'floors' || resource === 'flats') && <div className="setup-fields">
        <label>Block <select required value={String(form.blockId ?? '')} onChange={e => setForm({ ...form, blockId: e.target.value, floorNumber: undefined })}>
          <option value="">{blocks.isError ? 'Block options unavailable' : 'Select block'}</option>{blocks.data?.items.filter(block => block.status !== 'INACTIVE').map(block =>
            <option key={block._id} value={block._id}>{recordTitle(block)}</option>)}</select></label>
        {resource === 'flats' && <label>Floor <select required value={String(form.floorNumber ?? '')} onChange={e => setForm({ ...form, floorNumber: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">{floors.isError ? 'Floor options unavailable' : 'Select floor'}</option>{selectedFloors.map(floor =>
            <option key={floor._id} value={String(floor.floorNumber)}>{recordTitle(floor)}</option>)}</select></label>}
      </div>}
      <Fields fields={fields} value={form} change={setForm} />
      <div className="setup-actions"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add record'}</Button>
        {editing && <Button variant="ghost" onClick={() => { setEditing(undefined); setForm({}); }}>Cancel edit</Button>}</div>
    </form>}
    {itemQuery.isPending ? <p role="status">Loading records…</p> : itemQuery.isError ? <p role="alert">{errorMessage(itemQuery.error)}</p>
      : itemQuery.data.items.length ? <ul className="setup-records">{itemQuery.data.items.map(item => <li key={item._id}>
        <span><strong>{recordTitle(item)}</strong><small>{resources[resource].fields.filter(field => item[field.key] !== undefined && field.key !== 'status' && !(field.key === 'totalFloors' && item[field.key] === 0))
          .map(field => field.label.replace(' (optional)', '') + ' · ' + String(item[field.key]))
          .concat(resource === 'flats' ? [String(item.blockName ?? ''), 'Owners · ' + String(item.owners ?? 0), 'Tenants · ' + String(item.tenants ?? 0)] : []).filter(Boolean).join(' / ')}</small></span>
        {item.status === 'INACTIVE' && <small>Inactive</small>}
        {!readOnly && item.status === 'INACTIVE' && (resource === 'blocks' || resource === 'flats') &&
          <Button variant="outline" disabled={busy} onClick={() => void reactivate(item)}>Activate</Button>}
        {!readOnly && item.status !== 'INACTIVE' && <><Button variant="outline" onClick={() => {
          setEditing(item._id);
          setForm(Object.fromEntries(resources[resource].fields.filter(field => !locked.includes(field.key)).map(field => [field.key, item[field.key]])) as Values);
        }}>Edit</Button><Button variant="ghost" disabled={busy} onClick={() => void deactivate(item)}>Deactivate</Button></>}</li>)}</ul> : <p className="muted">No records yet.</p>}
    {itemQuery.data && itemQuery.data.pagination.total > itemQuery.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span>
      <Button variant="outline" disabled={page * itemQuery.data.pagination.limit >= itemQuery.data.pagination.total} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
  </section>;
}

export function Committee({ id, platformAdmin, readOnly }: { id: string; platformAdmin: boolean; readOnly: boolean }) {
  const [input, setInput] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const path = pathFor(id) + '/committee';
  const list = useQuery({ queryKey: ['setup', id, 'committee'], queryFn: ({ signal }) => request<Array<{ _id: string; phone: string; position: string; acceptedAt?: string }>>(path, { signal }) });
  async function change(method: 'POST' | 'DELETE', recordId?: string) {
    if (busy) return;
    if (method === 'DELETE' && !window.confirm('Withdraw this pending invitation?')) return;
    setBusy(true);
    try {
      await request(path + (recordId ? '/' + recordId : ''), { method, data: method === 'POST' ? input : undefined });
      if (method === 'POST') setInput({});
      await refreshSetup();
      toast.success(method === 'POST' ? 'Invitation saved.' : 'Invitation withdrawn.');
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <section className="panel setup-section"><h2>Management Committee</h2>
    {!readOnly && <form className="setup-section" onSubmit={e => { e.preventDefault(); void change('POST'); }}>
      <Fields fields={[{ key: 'phone', label: 'Mobile (+country code)', required: true }, { key: 'position', label: 'Position', required: true,
        options: positions.filter(x => platformAdmin || x !== 'ADMINISTRATOR') }]} value={input} change={setInput} />
      <Button type="submit" disabled={busy}>Invite member</Button>
      <p className="muted">The member can accept by verifying this mobile number at sign-in.</p>
    </form>}
    {list.isPending ? <p role="status">Loading committee…</p> : list.isError ? <p role="alert">{errorMessage(list.error)}</p>
      : list.data.length ? <ul className="setup-records">{list.data.map(row => <li key={row._id}><span><strong>{roleLabel(row.position)}</strong>
        <small>{row.phone} · {row.acceptedAt ? 'Accepted' : 'Pending verification'}</small></span>
        {!readOnly && !row.acceptedAt && <Button variant="outline" disabled={busy} onClick={() => void change('DELETE', row._id)}>Withdraw</Button>}</li>)}</ul>
        : <p className="muted">No committee assignments yet.</p>}
  </section>;
}
