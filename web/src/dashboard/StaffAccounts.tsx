import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, UserCog, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { CredentialBadge, CredentialHandover, PasswordChoiceFields, passwordBody, passwordChoiceProblem, suggestUsername,
  type Issued, type PasswordChoice, type PortalCredential } from '../components/portal-accounts';
import { roleLabel } from '../format';
import type { Society } from '../types';

/*
 * Society Admin → Staff Accounts: portal sign-in for the society's own staff (Manager, Committee Member, Accountant,
 * Security Supervisor, Maintenance Manager). Society Admin accounts, the admin's own account and people who also work
 * for another society are shown read-only: the Super Admin manages those. The server enforces the same rules.
 */
type Row = { userId: string; fullName: string | null; mobileNumber: string; role: string; assignment: string; manageable: boolean;
  reason: string | null; credential: PortalCredential };
const base = '/admin/portal-accounts';
const staffRoles = ['SOCIETY_MANAGER', 'COMMITTEE_MEMBER', 'ACCOUNTANT', 'SECURITY_SUPERVISOR', 'MAINTENANCE_MANAGER'];
const emptyChoice: PasswordChoice = { mode: 'generate', password: '', confirm: '' };

export default function StaffAccounts({ society }: { society: Society }) {
  const key = ['society', society.id, 'portal-accounts'];
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => request<{ items: Row[] }>(base, { signal }) });
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<Row | null>(null);
  const [handover, setHandover] = useState<{ issued: Issued; holder: string } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  return <div className="dashboard-flow">
    <header className="workspace-heading accounts-heading"><div><h1>Staff Accounts</h1>
      <p>Portal sign-in for {society.name} staff. Staff cannot reset their own password: you issue and reset it here.</p></div>
      <Button onClick={() => setCreating(true)}><Plus size={16} />Add staff account</Button></header>
    <section className="panel">
      {list.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading staff accounts" /> :
        list.isError ? <p role="alert">{errorMessage(list.error)}</p> : <div className="manage-table stack"><table>
          <thead><tr><th>Name</th><th>Role</th><th>Username</th><th>Sign-in</th><th>Last sign-in</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{list.data.items.map(row => <tr key={row.userId}>
            <td data-label="Name"><strong>{row.fullName ?? 'Unnamed'}</strong><small>{row.mobileNumber}</small></td>
            <td data-label="Role">{roleLabel(row.role)}{row.assignment === 'PENDING' && <small>Pending</small>}</td>
            <td data-label="Username">{row.credential?.username ?? '—'}</td>
            <td data-label="Sign-in"><CredentialBadge credential={row.credential} /></td>
            <td data-label="Last sign-in">{row.credential?.lastLoginAt ? new Date(row.credential.lastLoginAt).toLocaleString() : '—'}</td>
            <td>{row.manageable ? <div className="manage-actions"><Button variant="outline" onClick={() => setManaging(row)}><UserCog size={15} />Manage</Button></div>
              : <small className="muted">{row.reason}</small>}</td>
          </tr>)}</tbody>
        </table>{!list.data.items.length && <p className="empty-line">No staff accounts yet.</p>}</div>}
    </section>
    {creating && <CreateStaff onClose={() => setCreating(false)} onDone={(issued, holder) => { setCreating(false); void refresh(); if (issued) setHandover({ issued, holder }); }} />}
    {managing && <ManageStaff row={managing} society={society} onClose={() => { setManaging(null); void refresh(); }}
      onIssued={(issued, holder) => setHandover({ issued, holder })} />}
    {handover && <CredentialHandover issued={handover.issued} holder={handover.holder} onDone={() => setHandover(null)} />}
  </div>;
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

function CreateStaff({ onClose, onDone }: { onClose: () => void; onDone: (issued: Issued | null, holder: string) => void }) {
  const [form, setForm] = useState({ fullName: '', mobileNumber: '+91', role: 'SOCIETY_MANAGER', username: '' });
  const [touched, setTouched] = useState(false);
  const [choice, setChoice] = useState<PasswordChoice>(emptyChoice);
  const [error, setError] = useState('');
  const create = useMutation({
    mutationFn: () => request<Issued & { credentialIssued: boolean }>(base, { method: 'POST', data: { fullName: form.fullName.trim(),
      mobileNumber: form.mobileNumber.replace(/[\s()-]/g, ''), role: form.role, username: form.username.trim(), ...passwordBody(choice) } }),
    onSuccess: result => {
      toast.success(result.credentialIssued ? 'Staff account created.' : 'Role added. This person already had portal sign-in and keeps it.');
      onDone(result.credentialIssued ? result : null, form.fullName.trim());
    },
    onError: cause => setError(errorMessage(cause)),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const problem = passwordChoiceProblem(choice);
    if (problem) { setError(problem); return; }
    create.mutate();
  }
  const set = (field: keyof typeof form) => (value: string) => setForm(current => ({ ...current, [field]: value,
    ...(field === 'fullName' && !touched ? { username: suggestUsername(value) } : {}) }));
  return <Drawer title="Add staff account" subtitle="The person signs in with the username and password you issue." onClose={onClose}>
    <form className="manage-form" onSubmit={submit}><fieldset disabled={create.isPending} className="manage-form">
      <div className="manage-row">
        <label>Full name<input required maxLength={100} value={form.fullName} onChange={event => set('fullName')(event.target.value)} /></label>
        <label>Mobile number<input required type="tel" placeholder="+919876543210" value={form.mobileNumber} onChange={event => set('mobileNumber')(event.target.value)} /></label>
      </div>
      <div className="manage-row">
        <label>Role<select value={form.role} onChange={event => set('role')(event.target.value)}>
          {staffRoles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}</select></label>
        <label>Username<input required minLength={4} maxLength={30} autoComplete="off" spellCheck={false} value={form.username}
          onChange={event => { setTouched(true); set('username')(event.target.value); }} />
          <small className="muted">4–30 letters, numbers, dots or underscores; starts with a letter.</small></label>
      </div>
      <PasswordChoiceFields value={choice} change={setChoice} />
      {error && <p role="alert" className="status-error">{error}</p>}
      <div className="setup-actions"><Button type="submit">{create.isPending ? 'Saving…' : 'Create account'}</Button></div>
    </fieldset></form>
  </Drawer>;
}

function ManageStaff({ row, society, onClose, onIssued }: { row: Row; society: Society; onClose: () => void; onIssued: (issued: Issued, holder: string) => void }) {
  const [username, setUsername] = useState(row.credential?.username ?? suggestUsername(row.fullName ?? ''));
  const [choice, setChoice] = useState<PasswordChoice>(emptyChoice);
  const [credential, setCredential] = useState(row.credential);
  const holder = row.fullName ?? 'this person';
  const action = useMutation({
    mutationFn: ({ method, path, body }: { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: object; success: string }) =>
      request<unknown>(base + '/' + row.userId + path, { method, data: body ?? {} }),
    onSuccess: async (result, { path, success, body }) => {
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: ['society', society.id, 'portal-accounts'] });
      if (path === '/reset-password' || path === '/credentials') {
        setChoice(emptyChoice);
        onIssued({ username: credential?.username ?? username.trim(), temporaryPassword: (result as Issued).temporaryPassword }, holder);
        if (path === '/credentials') setCredential({ username: username.trim(), status: 'ACTIVE', mustChangePassword: true, locked: false, lastLoginAt: null, passwordChangedAt: null, createdAt: null });
      }
      if (path === '/status' && credential) setCredential({ ...credential, status: (body as { status: 'ACTIVE' | 'DISABLED' }).status });
      if (path === '/username' && credential) setCredential({ ...credential, username: username.trim() });
      if (path === '') onClose();
    },
    onError: cause => toast.error(errorMessage(cause)),
  });
  const run = (confirm: string | null, method: 'POST' | 'PATCH' | 'DELETE', path: string, success: string, body?: object) => {
    if (confirm && !window.confirm(confirm)) return;
    action.mutate({ method, path, body, success });
  };
  return <Drawer title={holder} subtitle={roleLabel(row.role) + ' · ' + society.name} onClose={onClose}>
    <fieldset className="action-fields" disabled={action.isPending}>
      <dl className="lead-fields">
        <div><dt>Sign-in</dt><dd><CredentialBadge credential={credential} /></dd></div>
        <div><dt>Mobile</dt><dd>{row.mobileNumber}</dd></div>
        <div><dt>Last sign-in</dt><dd>{credential?.lastLoginAt ? new Date(credential.lastLoginAt).toLocaleString() : '—'}</dd></div>
      </dl>
      {credential ? <>
        <div className="action-field"><h3>Username</h3><div className="setup-actions">
          <input aria-label="Username" maxLength={30} autoComplete="off" spellCheck={false} value={username} onChange={event => setUsername(event.target.value)} />
          <Button variant="outline" disabled={!username.trim() || username.trim() === credential.username}
            onClick={() => run(null, 'PATCH', '/username', 'Username changed.', { username: username.trim() })}>Save username</Button></div></div>
        <div className="action-field"><h3>Reset password</h3>
          <PasswordChoiceFields value={choice} change={setChoice} label="New temporary password" />
          <div className="setup-actions"><Button variant="outline" disabled={Boolean(passwordChoiceProblem(choice))} onClick={() =>
            run('Reset the password of ' + holder + '? Their portal sessions end and they choose a new password at next sign-in.',
              'POST', '/reset-password', 'Password reset. Portal sessions ended.', passwordBody(choice))}>Reset password</Button></div></div>
        <div className="action-field"><h3>Access</h3><div className="setup-actions">
          <Button variant="outline" onClick={() => credential.status === 'ACTIVE'
            ? run('Deactivate ' + holder + '? They are signed out and cannot sign in until reactivated.', 'PATCH', '/status', 'Account deactivated.', { status: 'DISABLED' })
            : run('Reactivate ' + holder + '?', 'PATCH', '/status', 'Account reactivated.', { status: 'ACTIVE' })}>
            {credential.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}</Button>
          <Button variant="outline" onClick={() => run('Sign ' + holder + ' out of every portal session?', 'POST', '/revoke-sessions', 'Portal sessions ended.')}>End all sessions</Button>
        </div></div>
      </> : <div className="action-field"><h3>Issue sign-in details</h3>
        <label>Username<input maxLength={30} autoComplete="off" spellCheck={false} value={username} onChange={event => setUsername(event.target.value)} /></label>
        <PasswordChoiceFields value={choice} change={setChoice} />
        <div className="setup-actions"><Button disabled={!username.trim() || Boolean(passwordChoiceProblem(choice))}
          onClick={() => run(null, 'POST', '/credentials', 'Sign-in details issued.', { username: username.trim(), ...passwordBody(choice) })}>Issue sign-in details</Button></div>
      </div>}
      <div className="action-field"><h3>Remove from {society.name}</h3>
        <Button variant="outline" onClick={() => run('Remove the ' + roleLabel(row.role) + ' role from ' + holder + '? They lose access to this society and are signed out of the portal.',
          'DELETE', '', 'Staff role removed.')}>Remove staff role</Button></div>
      <p className="action-note">Passwords are never visible here. Every change is recorded in the audit log.</p>
    </fieldset>
  </Drawer>;
}
