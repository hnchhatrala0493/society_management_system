import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, Search, UserCog, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from './ui/button';
import { CredentialBadge, CredentialHandover, PasswordChoiceFields, passwordBody, passwordChoiceProblem, suggestUsername,
  type Issued, type PasswordChoice, type PortalCredential } from './portal-accounts';

/*
 * Super Admin → Society Management → Society Admin Accounts. Create Society Admins with username/password sign-in,
 * change usernames and profiles, reset passwords, activate or deactivate, assign or move societies and end sessions.
 * Passwords are never displayed except a generated temporary password, once, right after it is issued.
 */
type Row = { userId: string; fullName: string | null; mobileNumber: string; email: string | null;
  societies: { id: string; name: string; status: string; assignment: string }[]; credential: PortalCredential };
type Page = { items: Row[]; pagination: { page: number; limit: number; total: number } };
type SocietyOption = { id: string; name: string; status: string; code: string };
const base = '/super-admin/society-admins';
const listKey = ['setup', 'society-admin-accounts'];
const emptyChoice: PasswordChoice = { mode: 'generate', password: '', confirm: '' };

function useSocietyOptions(query: string) {
  return useQuery({ queryKey: ['setup', 'society-options', query], queryFn: ({ signal }) =>
    request<{ items: SocietyOption[] }>('/super-admin/societies', { signal, params: { limit: 50, ...(query ? { q: query } : {}) } }) }); // the endpoint's maximum; the search narrows larger lists
}

function SocietySelect({ value, change, exclude = [], label = 'Society' }: { value: string; change: (id: string) => void; exclude?: string[]; label?: string }) {
  const [query, setQuery] = useState('');
  const options = useSocietyOptions(query.trim());
  const items = (options.data?.items ?? []).filter(item => item.status !== 'ARCHIVED' && !exclude.includes(item.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  return <div className="manage-row">
    <label>Find society<input type="search" value={query} placeholder="Name or code" onChange={event => setQuery(event.target.value)} /></label>
    <label>{label}<select required value={value} onChange={event => change(event.target.value)}>
      <option value="">{options.isPending ? 'Loading…' : 'Select a society'}</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.name} ({item.code}){item.status !== 'ACTIVE' ? ' · ' + item.status.toLowerCase() : ''}</option>)}
    </select></label>
  </div>;
}

export default function SocietyAdminAccounts() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);
  const [handover, setHandover] = useState<{ issued: Issued; holder: string } | null>(null);
  const params = { page, limit: 20, ...(search.trim() ? { q: search.trim() } : {}), ...(status ? { status } : {}) };
  const list = useQuery({ queryKey: [...listKey, params], queryFn: ({ signal }) => request<Page>(base, { signal, params }) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: listKey });
  const issued = (value: Issued, holder: string) => { if (value.temporaryPassword || value.username) setHandover({ issued: value, holder }); };

  return <section className="panel setup-section accounts-page">
    <div className="setup-title"><div><h1>Society Admin Accounts</h1>
      <p className="muted">Society Admins sign in with a username and password issued here. There is no self-service reset.</p></div>
      <Button onClick={() => setCreating(true)}><Plus size={16} />Create Society Admin</Button></div>
    <form className="manage-row accounts-filters" role="search" onSubmit={event => { event.preventDefault(); setPage(1); }}>
      <label>Search<span className="search-field"><Search size={15} aria-hidden="true" />
        <input type="search" value={search} placeholder="Name, mobile or username" onChange={event => { setSearch(event.target.value); setPage(1); }} /></span></label>
      <label>Sign-in status<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All</option><option value="ACTIVE">Active</option><option value="DISABLED">Inactive</option><option value="NOT_ISSUED">Not issued</option>
      </select></label>
    </form>
    {list.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading accounts" /> :
      list.isError ? <p role="alert">{errorMessage(list.error)}</p> : <>
      <div className="manage-table stack"><table>
        <thead><tr><th>Administrator</th><th>Username</th><th>Society</th><th>Sign-in</th><th>Last sign-in</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{list.data.items.map(row => <tr key={row.userId}>
          <td data-label="Administrator"><strong>{row.fullName ?? 'Unnamed'}</strong><small>{row.mobileNumber}{row.email ? ' · ' + row.email : ''}</small></td>
          <td data-label="Username">{row.credential?.username ?? '—'}</td>
          <td data-label="Society">{row.societies.map(society => <small key={society.id}>{society.name}{society.status !== 'ACTIVE' ? ' (' + society.status.toLowerCase() + ')' : ''}
            {society.assignment === 'PENDING' ? ' · pending' : ''}</small>)}</td>
          <td data-label="Sign-in"><CredentialBadge credential={row.credential} /></td>
          <td data-label="Last sign-in">{row.credential?.lastLoginAt ? new Date(row.credential.lastLoginAt).toLocaleString() : '—'}</td>
          <td><div className="manage-actions"><Button variant="outline" onClick={() => setManaging(row.userId)}><UserCog size={15} />Manage</Button></div></td>
        </tr>)}</tbody>
      </table></div>
      {!list.data.items.length && <p className="empty-line">No Society Admin accounts match.</p>}
      <div className="setup-actions"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <span>Page {page} · {list.data.pagination.total} accounts</span>
        <Button variant="outline" disabled={page * list.data.pagination.limit >= list.data.pagination.total} onClick={() => setPage(page + 1)}>Next</Button></div>
    </>}
    {creating && <CreateAdmin onClose={() => setCreating(false)} onIssued={(value, holder) => { setCreating(false); void refresh(); issued(value, holder); }} />}
    {managing && <ManageAdmin userId={managing} onClose={() => setManaging(null)} onIssued={issued} />}
    {handover && <CredentialHandover issued={handover.issued} holder={handover.holder} onDone={() => setHandover(null)} />}
  </section>;
}

function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="lead-drawer action-drawer" aria-labelledby={titleId} onClose={onClose}>
    <header className="action-head"><span className="quick-icon"><UserCog size={20} /></span>
      <div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button></header>
    {children}
  </dialog>;
}

function CreateAdmin({ onClose, onIssued }: { onClose: () => void; onIssued: (value: Issued, holder: string) => void }) {
  const [form, setForm] = useState({ societyId: '', fullName: '', mobileNumber: '+91', email: '', username: '', status: 'ACTIVE' });
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [choice, setChoice] = useState<PasswordChoice>(emptyChoice);
  const [error, setError] = useState('');
  const create = useMutation({
    mutationFn: () => request<Issued & { userId: string }>(base, { method: 'POST', data: { societyId: form.societyId, fullName: form.fullName.trim(),
      mobileNumber: form.mobileNumber.replace(/[\s()-]/g, ''), username: form.username.trim(), status: form.status,
      ...(form.email.trim() ? { email: form.email.trim() } : {}), ...passwordBody(choice) } }),
    onSuccess: result => { toast.success('Society Admin created.'); onIssued(result, form.fullName.trim()); },
    onError: cause => setError(errorMessage(cause)),
  });
  const set = (key: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [key]: value,
    ...(key === 'fullName' && !usernameTouched ? { username: suggestUsername(value) } : {}) }));
  function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const problem = !form.societyId ? 'Select a society.' : passwordChoiceProblem(choice);
    if (problem) { setError(problem); return; }
    create.mutate();
  }
  return <Drawer title="Create Society Admin" subtitle="The account can sign in once the society is active." onClose={onClose}>
    <form className="manage-form" onSubmit={submit}>
      <fieldset disabled={create.isPending} className="manage-form">
        <SocietySelect value={form.societyId} change={set('societyId')} />
        <div className="manage-row">
          <label>Full name<input required maxLength={100} value={form.fullName} onChange={event => set('fullName')(event.target.value)} /></label>
          <label>Mobile number<input required type="tel" placeholder="+919876543210" value={form.mobileNumber} onChange={event => set('mobileNumber')(event.target.value)} /></label>
        </div>
        <div className="manage-row">
          <label>Email (optional)<input type="email" maxLength={254} value={form.email} onChange={event => set('email')(event.target.value)} /></label>
          <label>Username<input required minLength={4} maxLength={30} autoComplete="off" spellCheck={false} value={form.username}
            onChange={event => { setUsernameTouched(true); set('username')(event.target.value); }} />
            <small className="muted">4–30 letters, numbers, dots or underscores; starts with a letter.</small></label>
        </div>
        <PasswordChoiceFields value={choice} change={setChoice} />
        <label>Account status<select value={form.status} onChange={event => set('status')(event.target.value)}>
          <option value="ACTIVE">Active: can sign in</option><option value="DISABLED">Inactive: cannot sign in yet</option></select></label>
        {error && <p role="alert" className="status-error">{error}</p>}
        <div className="setup-actions"><Button type="submit">{create.isPending ? 'Creating…' : 'Create account'}</Button></div>
      </fieldset>
    </form>
  </Drawer>;
}

function ManageAdmin({ userId, onClose, onIssued }: { userId: string; onClose: () => void; onIssued: (value: Issued, holder: string) => void }) {
  const key = [...listKey, 'detail', userId];
  const detail = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Row>(base + '/' + userId, { signal }) });
  const [profile, setProfile] = useState({ fullName: '', email: '', username: '' });
  const [choice, setChoice] = useState<PasswordChoice>(emptyChoice);
  const [societyId, setSocietyId] = useState('');
  const [replace, setReplace] = useState('');
  const data = detail.data;
  useEffect(() => { if (data) setProfile({ fullName: data.fullName ?? '', email: data.email ?? '', username: data.credential?.username ?? '' }); }, [data]);
  const holder = data?.fullName ?? 'this administrator';
  const action = useMutation({
    mutationFn: ({ method, path, body }: { method: 'POST' | 'PATCH'; path: string; body?: object; success: string }) =>
      request<unknown>(base + '/' + userId + path, { method, data: body ?? {} }),
    onSuccess: async (result, { success, path }) => {
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: listKey });
      if (path === '/reset-password' || path === '/credentials') { setChoice(emptyChoice); onIssued({ username: profile.username || data?.credential?.username || '', temporaryPassword: (result as Issued).temporaryPassword }, holder); }
    },
    onError: cause => toast.error(errorMessage(cause)),
  });
  const run = (confirm: string | null, method: 'POST' | 'PATCH', path: string, success: string, body?: object) => {
    if (confirm && !window.confirm(confirm)) return;
    action.mutate({ method, path, body, success });
  };
  const credential = data?.credential;
  const profileChanges = data ? {
    ...(profile.fullName.trim() && profile.fullName.trim() !== (data.fullName ?? '') ? { fullName: profile.fullName.trim() } : {}),
    ...(profile.email.trim() !== (data.email ?? '') ? { email: profile.email.trim() || null } : {}),
    ...(credential && profile.username.trim() && profile.username.trim() !== credential.username ? { username: profile.username.trim() } : {}),
  } : {};
  return <Drawer title={data?.fullName ?? 'Society Admin'} subtitle={data?.mobileNumber} onClose={onClose}>
    {detail.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading account" /> :
      detail.isError ? <p role="alert">{errorMessage(detail.error)}</p> : data && <fieldset className="action-fields" disabled={action.isPending}>
      <dl className="lead-fields">
        <div><dt>Sign-in</dt><dd><CredentialBadge credential={credential ?? null} /></dd></div>
        <div><dt>Username</dt><dd>{credential?.username ?? '—'}</dd></div>
        <div><dt>Last sign-in</dt><dd>{credential?.lastLoginAt ? new Date(credential.lastLoginAt).toLocaleString() : '—'}</dd></div>
        <div><dt>Password changed</dt><dd>{credential?.passwordChangedAt ? new Date(credential.passwordChangedAt).toLocaleString() : '—'}</dd></div>
        <div><dt>Assigned societies</dt><dd>{data.societies.map(item => item.name + (item.assignment === 'PENDING' ? ' (pending)' : '')).join(', ') || '—'}</dd></div>
      </dl>

      <div className="action-field"><h3>Profile and username</h3>
        <div className="manage-row">
          <label>Full name<input maxLength={100} value={profile.fullName} onChange={event => setProfile({ ...profile, fullName: event.target.value })} /></label>
          <label>Email<input type="email" maxLength={254} value={profile.email} onChange={event => setProfile({ ...profile, email: event.target.value })} /></label>
          {credential && <label>Username<input maxLength={30} autoComplete="off" spellCheck={false} value={profile.username} onChange={event => setProfile({ ...profile, username: event.target.value })} /></label>}
        </div>
        <div className="setup-actions"><Button variant="outline" disabled={!Object.keys(profileChanges).length}
          onClick={() => run(null, 'PATCH', '', 'Account updated.', profileChanges)}>Save changes</Button></div>
      </div>

      {credential ? <div className="action-field"><h3>Reset password</h3>
        <PasswordChoiceFields value={choice} change={setChoice} label="New temporary password" />
        <div className="setup-actions"><Button variant="outline" disabled={Boolean(passwordChoiceProblem(choice))} onClick={() =>
          run('Reset the password of ' + holder + '? Their portal sessions end and they must choose a new password at next sign-in.',
            'POST', '/reset-password', 'Password reset. Portal sessions ended.', passwordBody(choice))}>Reset password</Button></div>
      </div> : <div className="action-field"><h3>Issue sign-in details</h3>
        <p className="action-note">This administrator was assigned before username sign-in existed and cannot sign in yet.</p>
        <label>Username<input maxLength={30} autoComplete="off" spellCheck={false} value={profile.username || suggestUsername(data.fullName ?? '')}
          onChange={event => setProfile({ ...profile, username: event.target.value })} /></label>
        <PasswordChoiceFields value={choice} change={setChoice} />
        <div className="setup-actions"><Button disabled={Boolean(passwordChoiceProblem(choice))} onClick={() => {
          const username = (profile.username || suggestUsername(data.fullName ?? '')).trim();
          setProfile({ ...profile, username });
          run(null, 'POST', '/credentials', 'Sign-in details issued.', { username, ...passwordBody(choice) });
        }}>Issue sign-in details</Button></div>
      </div>}

      <div className="action-field"><h3>Society assignment</h3>
        <SocietySelect value={societyId} change={setSocietyId} exclude={data.societies.map(item => item.id)} label="Assign society" />
        {data.societies.length > 0 && <label>Replace<select value={replace} onChange={event => setReplace(event.target.value)}>
          <option value="">Keep current societies (add this one)</option>
          {data.societies.map(item => <option key={item.id} value={item.id}>Move from {item.name}</option>)}</select></label>}
        <div className="setup-actions"><Button variant="outline" disabled={!societyId} onClick={() => run(
          replace ? 'Move ' + holder + ' to the selected society? Their access to the previous society and their portal sessions end.' : 'Assign the selected society to ' + holder + '?',
          'POST', '/societies', 'Society assignment updated.', { societyId, ...(replace ? { replaceSocietyId: replace } : {}) })}>Save assignment</Button></div>
      </div>

      {credential && <div className="action-field"><h3>Access</h3>
        <div className="setup-actions">
          <Button variant="outline" onClick={() => credential.status === 'ACTIVE'
            ? run('Deactivate ' + holder + '? They are signed out of the portal and cannot sign in until reactivated.', 'PATCH', '/status', 'Account deactivated.', { status: 'DISABLED' })
            : run('Reactivate ' + holder + '?', 'PATCH', '/status', 'Account reactivated.', { status: 'ACTIVE' })}>
            {credential.status === 'ACTIVE' ? 'Deactivate account' : 'Reactivate account'}</Button>
          <Button variant="outline" onClick={() => run('Sign ' + holder + ' out of every portal session?', 'POST', '/revoke-sessions', 'Portal sessions ended.')}>End all sessions</Button>
        </div></div>}
      <p className="action-note">Passwords are never visible here. Every change is recorded in the audit log.</p>
    </fieldset>}
  </Drawer>;
}
