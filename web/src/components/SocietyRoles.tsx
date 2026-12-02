import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { History, Plus, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { roleLabel } from '../format';
import type { Listing, SocietyRow } from '../setup/types';
import { SocietyPermissionMatrix, type PermissionCell } from './SocietyPermissionMatrix';
import { Button } from './ui/button';
import './society-roles.css';

type Role = { id: string; base: string; name: string; description: string; isCustom: boolean; active: boolean; permissions: string[]; users: number };
type RoleList = { version: number; roles: Role[] };
type Catalog = { items: (PermissionCell & { moduleId: string })[]; ceilings: Record<string, string[]>; delegatableBases: string[]; customTemplates: { name: string; base: string }[] };
type Matrix = Catalog & { role: Omit<Role, 'users'>; version: number; defaults: string[] };
type Users = { items: { userId: string; fullName?: string; stale?: boolean }[]; page: number; total: number; limit: number };
type HistoryPage = { items: { _id: string; version: number; reason: string; actorId: string; requestId: string; changedAt: string;
  details: { action: string; roleId?: string; changes?: { code: string; previousValue: boolean; newValue: boolean; scope: string }[] } }[];
  total: number; page: number; limit: number };
const endpoint = (id: string) => '/societies/' + id;
const rolePath = (id: string) => '/roles/' + id;
const same = (a: string[], b: string[]) => a.length === b.length && a.every(code => b.includes(code));

function AuditHistory({ societyId }: { societyId: string }) {
  const [page, setPage] = useState(1);
  const history = useQuery({ queryKey: ['society-role-policy', societyId, 'audit', page],
    queryFn: ({ signal }) => request<HistoryPage>(endpoint(societyId) + '/permission-audit-logs', { signal, params: { page } }) });
  return <section className="panel roles-card" id="permission-history">
    <h2><History size={18} /> Permission history</h2>
    {history.isPending ? <p role="status">Loading history…</p> : history.isError ? <p role="alert">{errorMessage(history.error)}</p> :
      !history.data.items.length ? <p>No role changes have been saved for this society.</p> : <>
        {history.data.items.map(item => <details key={item._id} className="role-history-item">
          <summary>Version {item.version} · {roleLabel(item.details.action.replaceAll('.', '_'))} · {new Date(item.changedAt).toLocaleString()}</summary>
          <p>{item.reason}</p><small>Actor {item.actorId} · Request {item.requestId}</small>
          {item.details.roleId && <p>Role {item.details.roleId}</p>}
          {item.details.changes?.map(change => <div key={change.code}><code>{change.code}</code> {change.previousValue ? 'Allowed' : 'Denied'} → {change.newValue ? 'Allowed' : 'Denied'} ({change.scope})</div>)}
        </details>)}
        <div className="setup-actions"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page}</span><Button variant="outline" disabled={page * history.data.limit >= history.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>
      </>}
  </section>;
}

type Mutation = { path: string; method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; data: object };
function AssignedUsers({ societyId, role, busy, disabled, act }: {
  societyId: string; role: Role; busy: boolean; disabled: boolean; act: (change: Mutation) => void;
}) {
  const [page, setPage] = useState(1);
  const [eligiblePage, setEligiblePage] = useState(1);
  const [user, setUser] = useState('');
  const assigned = useQuery({ queryKey: ['society-role-policy', societyId, 'assigned', role.id, page],
    queryFn: ({ signal }) => request<Users>(endpoint(societyId) + rolePath(role.id) + '/users', { signal, params: { page } }) });
  const eligible = useQuery({ queryKey: ['society-role-policy', societyId, 'assigned', role.base, eligiblePage], enabled: role.isCustom && role.active,
    queryFn: ({ signal }) => request<Users>(endpoint(societyId) + rolePath(role.base) + '/users', { signal, params: { page: eligiblePage } }) });
  return <details className="panel roles-card">
    <summary>Assigned users ({role.users})</summary>
    {assigned.isPending ? <p role="status">Loading users…</p> : assigned.isError ? <p role="alert">{errorMessage(assigned.error)}</p> :
      assigned.data.items.length ? <ul className="setup-records">{assigned.data.items.map(item => <li key={item.userId}>
        <span>{item.fullName || item.userId}{item.stale && <small>Base grant no longer active</small>}</span>
        {role.isCustom && <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => {
          if (window.confirm('Remove this custom assignment and restore the user’s base role?')) {
            act({ path: '/users/' + item.userId + rolePath(role.id), method: 'DELETE', data: {} });
          }
        }}>Remove assignment</Button>}
      </li>)}</ul> : <p>No approved users are assigned to this role.</p>}
    {assigned.data && assigned.data.total > assigned.data.limit && <div className="setup-actions">
      <Button type="button" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous users</Button>
      <Button type="button" variant="outline" disabled={page * assigned.data.limit >= assigned.data.total} onClick={() => setPage(page + 1)}>Next users</Button></div>}
    {role.isCustom && role.active && <div className="roles-assign">
      <p>Assign a user who already has an approved {roleLabel(role.base)} grant in this society.</p>
      {eligible.isError && <p role="alert">{errorMessage(eligible.error)}</p>}
      {eligible.data && !eligible.data.items.length && <p>No eligible users on this page.</p>}
      <div className="setup-actions"><label>Eligible user<select value={user} onChange={event => setUser(event.target.value)}>
        <option value="">Select an eligible user</option>{eligible.data?.items.map(item => <option key={item.userId} value={item.userId}>{item.fullName || item.userId}</option>)}</select></label>
        <Button type="button" disabled={busy || disabled || !user || !eligible.data?.items.some(item => item.userId === user)} onClick={() => {
          if (window.confirm('Assign this role to the selected user?')) {
            act({ path: '/users/' + user + '/roles', method: 'POST', data: { roleId: role.id } });
          }
        }}>Assign role</Button></div>
      {eligible.data && eligible.data.total > eligible.data.limit && <div className="setup-actions">
        <Button type="button" variant="outline" disabled={eligiblePage === 1} onClick={() => { setUser(''); setEligiblePage(eligiblePage - 1); }}>Previous eligible</Button>
        <Button type="button" variant="outline" disabled={eligiblePage * eligible.data.limit >= eligible.data.total} onClick={() => { setUser(''); setEligiblePage(eligiblePage + 1); }}>Next eligible</Button></div>}
    </div>}
  </details>;
}

function Editor({ society, list, catalog, selected, select, createOpen, setCreateOpen, onDirty, onBusy, sourceSocieties }: {
  society: SocietyRow; list: RoleList; catalog: Matrix; selected: Role; select: (id: string) => void;
  createOpen: boolean; setCreateOpen: (value: boolean) => void; onDirty: (value: boolean) => void;
  onBusy: (value: boolean) => void; sourceSocieties: SocietyRow[];
}) {
  const [draft, setDraft] = useState(selected.permissions);
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState('');
  const [history, setHistory] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [base, setBase] = useState(catalog.delegatableBases[0] ?? '');
  const [roleName, setRoleName] = useState(selected.name);
  const [description, setDescription] = useState(selected.description);
  const [roleActive, setRoleActive] = useState(selected.active);
  const [templateSociety, setTemplateSociety] = useState<SocietyRow>();
  const [templateRole, setTemplateRole] = useState('');
  const templates = useQuery({ queryKey: ['society-role-policy', templateSociety?.id, 'roles'], enabled: !!templateSociety,
    queryFn: ({ signal }) => request<RoleList>(endpoint(templateSociety!.id) + '/roles', { signal }) });
  const dirty = !same(draft, selected.permissions) || roleName !== selected.name || description !== selected.description || roleActive !== selected.active;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const readOnly = society.status === 'ARCHIVED';
  const ceiling = catalog.ceilings[selected.base] ?? [];
  const added = draft.filter(code => !selected.permissions.includes(code));
  const removed = selected.permissions.filter(code => !draft.includes(code));
  const mutation = useMutation({
    mutationFn: ({ path, method, data }: Mutation) => request<{ role?: Role }>(endpoint(society.id) + path, {
      method, data: { version: list.version, reason: reason.trim(), ...data },
    }),
    onSuccess: async result => {
      setFailure('');
      onDirty(false);
      if (result?.role) select(result.role.id);
      setCreateOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['society-role-policy', society.id] });
      toast.success('Society role configuration saved.');
    },
    onError: error => setFailure(errorMessage(error)),
  });
  const busy = mutation.isPending;
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  function act(change: Mutation) {
    if (readOnly || busy) return;
    if (reason.trim().length < 5) { setFailure('Enter a change reason of at least five characters.'); return; }
    setFailure('');
    mutation.mutate(change);
  }
  function switchRole(id: string) {
    if (id === selected.id || (dirty && !window.confirm('Switch roles and discard unsaved changes?'))) return;
    onDirty(false);
    select(id);
  }
  function preview(values: string[]) {
    const next = values.filter(code => ceiling.includes(code));
    if (!next.includes('dashboard:read')) next.push('dashboard:read');
    if (next.some(code => code.startsWith('residents:') && code !== 'residents:read') && !next.includes('residents:read')) next.push('residents:read');
    const supported = new Set(catalog.items.map(item => item.code));
    setDraft([...new Set([...next.filter(code => supported.has(code)), ...selected.permissions.filter(code => !supported.has(code))])]);
  }
  function savePermissions() {
    const labels = (codes: string[]) => codes.map(code => catalog.items.find(item => item.code === code)?.description ?? code).join('\n');
    if (!added.length && !removed.length) return;
    if (!window.confirm('Apply changes to ' + selected.name + ' in ' + society.name + '?\n\nAdded:\n' + (labels(added) || 'None') +
      '\n\nRemoved:\n' + (labels(removed) || 'None'))) return;
    act({ path: rolePath(selected.id) + '/permissions', method: 'PUT', data: {
      changes: [...added.map(code => ({ code, isAllowed: true })), ...removed.map(code => ({ code, isAllowed: false }))],
      scope: 'SOCIETY',
    } });
  }
  const metadataDirty = roleName !== selected.name || description !== selected.description || roleActive !== selected.active;
  return <div className="dashboard-flow">
    <section className="panel roles-card">
      <div className="roles-editor-head"><div><h2>{society.name}</h2><p>{society.code} · {society.city || 'City unavailable'} · {roleLabel(society.status)}</p></div>
        <span className={'status-badge ' + (dirty ? 'amber' : 'green')}>{dirty ? 'Unsaved changes' : 'Version ' + list.version}</span></div>
      <div className="setup-actions roles-inputs"><label>Role<select value={selected.id} disabled={busy} onChange={event => switchRole(event.target.value)}>
        {list.roles.map(role => <option key={role.id} value={role.id}>{role.name}{role.active ? '' : ' (inactive)'}</option>)}</select></label>
        <Button type="button" variant="outline" disabled={busy || readOnly} onClick={() => setCreateOpen(!createOpen)}><Plus size={16} />Create Role</Button>
        <Button type="button" variant="outline" onClick={() => setHistory(!history)}><History size={16} />Permission History</Button>
        <Button type="button" disabled={busy || readOnly || same(draft, selected.permissions)} onClick={savePermissions}>{busy ? 'Saving…' : 'Save Changes'}</Button>
      </div>
      <div className="roles-stats">{[['Total roles', list.roles.length], ['Active roles', list.roles.filter(role => role.active).length],
        ['Available permissions', catalog.items.length], ['Custom roles', list.roles.filter(role => role.isCustom).length], ['Assigned users', selected.users]].map(([label, value]) =>
          <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <label className="roles-reason">Change reason<input value={reason} onChange={event => setReason(event.target.value)} maxLength={500}
        placeholder="Required to save permissions, roles, or assignments" /></label>
      {failure && <p className="status-error" role="alert">{failure}</p>}
    </section>
    {createOpen && <form className="panel roles-card" onSubmit={event => { event.preventDefault(); act({ path: '/roles', method: 'POST', data: { name: newName, description: newDescription, base } }); }}>
      <h2>Create a custom role</h2><p>Custom roles can be assigned to users with an approved grant of the same base role.</p>
      <div className="roles-inputs roles-form-grid">
        <label>Suggested template<select defaultValue="" onChange={event => {
          const template = catalog.customTemplates.find(item => item.name === event.target.value);
          if (template) { setNewName(template.name); setBase(template.base); }
        }}><option value="">None</option>{catalog.customTemplates.map(item => <option key={item.name}>{item.name}</option>)}</select></label>
        <label>Role name<input value={newName} onChange={event => setNewName(event.target.value)} required minLength={2} maxLength={80} /></label>
        <label>Base role<select value={base} onChange={event => setBase(event.target.value)}>{catalog.delegatableBases.map(item => <option value={item} key={item}>{roleLabel(item)}</option>)}</select></label>
        <label>Role description<input value={newDescription} onChange={event => setNewDescription(event.target.value)} maxLength={500} /></label>
      </div><div className="setup-actions"><Button type="submit" disabled={busy || dirty || readOnly}>Create custom role</Button>
        <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button></div>
    </form>}
    <section className="panel roles-card">
      <div className="roles-editor-head"><div><h2><ShieldCheck size={18} /> {selected.name}</h2><p>{selected.description || roleLabel(selected.base)}</p></div>
        <span className="status-badge blue">{selected.isCustom ? 'Custom' : 'Protected system role'}</span></div>
      <div className="setup-actions roles-inputs">
        <label>Preview permissions from role<select value="" disabled={readOnly || busy} onChange={event => {
          const source = list.roles.find(item => item.id === event.target.value);
          if (source) preview(source.permissions);
        }}><option value="">Select a role</option>{list.roles.filter(item => item.id !== selected.id).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <Button type="button" variant="outline" disabled={readOnly || busy} onClick={() => preview(catalog.defaults)}>Preview default permissions</Button>
        <Button type="button" variant="ghost" disabled={busy || same(draft, selected.permissions)} onClick={() => setDraft(selected.permissions)}>Discard permission changes</Button>
      </div>
      <p>{draft.length} selected · {added.length} added · {removed.length} removed. Supported scope is the active society.</p>
      <details>
        <summary>Preview a template from another society</summary>
        <div className="setup-actions roles-inputs"><label>Template society<select value={templateSociety?.id ?? ''} onChange={event => {
          setTemplateRole('');
          setTemplateSociety(sourceSocieties.find(item => item.id === event.target.value));
        }}><option value="">Choose a source from the society search above</option>
          {templateSociety && !sourceSocieties.some(item => item.id === templateSociety.id) && <option value={templateSociety.id}>{templateSociety.name}</option>}
          {sourceSocieties.filter(item => item.id !== society.id).map(item => <option value={item.id} key={item.id}>{item.name} · {item.code}</option>)}</select></label>
          <label>Source role<select value={templateRole} disabled={!templates.data || templates.isPending} onChange={event => setTemplateRole(event.target.value)}>
            <option value="">Choose a role</option>{templates.data?.roles.filter(role => role.active).map(role => <option value={role.id} key={role.id}>{role.name}</option>)}
          </select></label>
          <Button type="button" variant="outline" disabled={!templateRole || readOnly || busy} onClick={() => {
            const source = templates.data?.roles.find(role => role.id === templateRole && role.active);
            if (source) preview(source.permissions);
          }}>Preview template</Button>
        </div>
        {templates.isError && <p role="alert">{errorMessage(templates.error)}</p>}
      </details>
      <SocietyPermissionMatrix catalog={catalog.items} ceiling={ceiling} original={selected.permissions} draft={draft} setDraft={setDraft} disabled={busy || readOnly} />
    </section>
    {(selected.isCustom || selected.base !== 'SOCIETY_ADMIN') && <details className="panel roles-card">
      <summary>Role actions</summary>
      {selected.isCustom && <div className="roles-inputs roles-form-grid">
        <label>Edit role name<input value={roleName} maxLength={80} onChange={event => setRoleName(event.target.value)} /></label>
        <label>Edit description<input value={description} maxLength={500} onChange={event => setDescription(event.target.value)} /></label>
        <label>Role status<select value={roleActive ? 'active' : 'inactive'} onChange={event => setRoleActive(event.target.value === 'active')}>
          <option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <Button type="button" disabled={busy || readOnly || !metadataDirty || !same(draft, selected.permissions)} onClick={() => act({
          path: rolePath(selected.id), method: 'PATCH', data: { name: roleName, description, active: roleActive },
        })}>Save role details</Button>
      </div>}
      <div className="setup-actions">
        <Button type="button" variant="outline" disabled={busy || dirty || readOnly} onClick={() => {
          const name = window.prompt('Name for the duplicated role');
          if (name) act({ path: rolePath(selected.id) + '/duplicate', method: 'POST', data: { name } });
        }}>Duplicate role</Button>
        {selected.isCustom && <Button type="button" variant="outline" disabled={busy || dirty || readOnly || selected.users > 0}
          onClick={() => { if (window.confirm('Delete this unused custom role?')) act({ path: rolePath(selected.id), method: 'DELETE', data: {} }); }}>Delete unused role</Button>}
      </div>
    </details>}
    <AssignedUsers societyId={society.id} role={selected} busy={busy} disabled={dirty || readOnly} act={act} />
    {history && <AuditHistory societyId={society.id} />}
  </div>;
}

export default function SocietyRoles() {
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [society, setSociety] = useState<SocietyRow>();
  const [selected, select] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const list = useQuery({ queryKey: ['role-societies', q, status, page],
    queryFn: ({ signal }) => request<Listing>('/societies', { signal, params: { page, q, status: status || undefined, sort: 'name' } }) });
  const modules = useQuery({ queryKey: ['society-role-policy', society?.id, 'modules'], enabled: !!society,
    queryFn: ({ signal }) => request<{ items: { _id: string }[] }>(endpoint(society!.id) + '/modules', { signal }) });
  const roleList = useQuery({ queryKey: ['society-role-policy', society?.id, 'roles'], enabled: !!society,
    queryFn: ({ signal }) => request<RoleList>(endpoint(society!.id) + '/roles', { signal }), refetchOnWindowFocus: false });
  const role = roleList.data?.roles.find(item => item.id === selected) ?? roleList.data?.roles[0];
  const matrix = useQuery({ queryKey: ['society-role-policy', society?.id, 'matrix', role?.id, roleList.data?.version],
    enabled: !!society && !!role, refetchOnWindowFocus: false,
    queryFn: ({ signal }) => request<Matrix>(endpoint(society!.id) + rolePath(role!.id) + '/permission-matrix', { signal }) });
  const moduleIds = new Set(modules.data?.items.map(item => item._id));
  const catalog = matrix.data && modules.data ? { ...matrix.data, items: matrix.data.items.filter(item => moduleIds.has(item.moduleId)) } : undefined;
  const currentRole = catalog && role ? { ...catalog.role, users: role.users } : undefined;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function searchSocieties(event: FormEvent) { event.preventDefault(); setPage(1); setQuery(search.trim()); }
  function changeSociety(id: string) {
    if (busy || id === society?.id || (dirty && !window.confirm('Switch societies and discard unsaved changes?'))) return;
    setDirty(false);
    select('');
    setCreateOpen(false);
    setSociety(list.data?.items.find(item => item.id === id));
  }
  const options = list.data?.items ?? [];
  const failure = list.error ?? modules.error ?? roleList.error ?? matrix.error;
  return <div className="dashboard-flow society-roles">
    <header className="workspace-heading"><h1>Roles &amp; Permissions</h1><p>Manage society-specific roles and access permissions.</p></header>
    <form onSubmit={searchSocieties} className="panel roles-card">
      <div className="setup-actions roles-inputs">
        <label>Search societies<input type="search" value={search} maxLength={80} onChange={event => setSearch(event.target.value)} placeholder="Name, code, or city" /></label>
        <Button type="submit" variant="outline">Search</Button>
        <label>Society status<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
          <option value="">Current societies</option>{['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DRAFT', 'ARCHIVED'].map(item =>
            <option value={item} key={item}>{roleLabel(item)}</option>)}</select></label>
        <label>Select society<select aria-label="Select society" value={society?.id ?? ''} onChange={event => changeSociety(event.target.value)} disabled={list.isPending || busy}>
          <option value="">Choose a society</option>{society && !options.some(item => item.id === society.id) && <option value={society.id}>{society.name} · {society.code} · {society.city ?? '—'} · {roleLabel(society.status)}</option>}
          {options.map(item => <option value={item.id} key={item.id}>{item.name} · {item.code} · {item.city ?? '—'} · {roleLabel(item.status)}</option>)}</select></label>
      </div>
      {list.data && list.data.pagination.total > list.data.pagination.limit && <div className="setup-actions">
        <Button type="button" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous societies</Button>
        <span>Page {page}</span><Button type="button" variant="outline" disabled={page * list.data.pagination.limit >= list.data.pagination.total}
          onClick={() => setPage(page + 1)}>Next societies</Button></div>}
      {list.data && !options.length && <p role="status">No societies match this search.</p>}
    </form>
    {failure && <p className="status-error" role="alert">{errorMessage(failure)}</p>}
    {!society ? <div className="panel"><p>Choose a society to view and edit its role policies.</p></div> :
      !failure && (roleList.isPending || modules.isPending || (!!role && matrix.isPending)) ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading society role policies" /> :
      roleList.data && catalog && currentRole ? <Editor key={society.id + ':' + currentRole.id + ':' + catalog.version}
        society={society} list={{ ...roleList.data, version: catalog.version }} catalog={catalog} selected={currentRole} select={select} createOpen={createOpen}
        setCreateOpen={setCreateOpen} onDirty={setDirty} onBusy={setBusy} sourceSocieties={options} /> : null}
  </div>;
}
