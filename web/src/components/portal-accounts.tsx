import { Copy, Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from './ui/button';

/* Shared pieces of the Super Admin and Society Admin account pages (Admin Portal sign-in credentials). */
export type PortalCredential = { username: string; status: 'ACTIVE' | 'DISABLED'; mustChangePassword: boolean; locked: boolean;
  lastLoginAt: string | null; passwordChangedAt: string | null; createdAt: string | null } | null;
export type Issued = { username: string; temporaryPassword?: string };
export const PASSWORD_MIN = 15;

export function CredentialBadge({ credential }: { credential: PortalCredential }) {
  if (!credential) return <span className="lead-status lead-status-warning">Not issued</span>;
  if (credential.status === 'DISABLED') return <span className="lead-status lead-status-danger">Inactive</span>;
  return <span className="account-marks">
    <span className="lead-status lead-status-success">Active</span>
    {credential.mustChangePassword && <span className="lead-status lead-status-info">Awaiting first sign-in</span>}
    {credential.locked && <span className="lead-status lead-status-warning">Locked</span>}
  </span>;
}

/** Suggests `first.last` from a name; the person issuing it can change it. */
export function suggestUsername(fullName: string) {
  const parts = fullName.toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, '').trim().split(/\s+/).filter(Boolean);
  const value = parts.length > 1 ? parts[0] + '.' + parts.at(-1) : parts[0] ?? '';
  return value.length >= 4 ? value.slice(0, 30) : value ? (value + '.admin').slice(0, 30) : '';
}

export type PasswordChoice = { mode: 'generate' | 'manual'; password: string; confirm: string };
export const passwordChoiceProblem = (choice: PasswordChoice) => choice.mode === 'generate' ? '' :
  [...choice.password].length < PASSWORD_MIN ? `Use at least ${PASSWORD_MIN} characters.` : choice.password !== choice.confirm ? 'The passwords do not match.' : '';
export const passwordBody = (choice: PasswordChoice) => choice.mode === 'manual' ? { password: choice.password } : {};

/** Generate a temporary password (recommended) or type one, with confirmation and show/hide. */
export function PasswordChoiceFields({ value, change, label = 'Password' }: { value: PasswordChoice; change: (value: PasswordChoice) => void; label?: string }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const problem = value.mode === 'manual' && (value.password || value.confirm) ? passwordChoiceProblem(value) : '';
  return <fieldset className="password-choice">
    <legend>{label}</legend>
    <label className="choice"><input type="radio" name={id} checked={value.mode === 'generate'} onChange={() => change({ mode: 'generate', password: '', confirm: '' })} />
      Generate a temporary password <small>(recommended; shown once)</small></label>
    <label className="choice"><input type="radio" name={id} checked={value.mode === 'manual'} onChange={() => change({ ...value, mode: 'manual' })} />
      Set a temporary password</label>
    {value.mode === 'manual' && <div className="manage-row">
      <label>Password<input type={visible ? 'text' : 'password'} autoComplete="new-password" value={value.password} maxLength={128}
        onChange={event => change({ ...value, password: event.target.value })} /></label>
      <label>Confirm password<input type={visible ? 'text' : 'password'} autoComplete="new-password" value={value.confirm} maxLength={128}
        onChange={event => change({ ...value, confirm: event.target.value })} /></label>
      <Button type="button" variant="ghost" onClick={() => setVisible(current => !current)} aria-pressed={visible}>
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}{visible ? 'Hide' : 'Show'}</Button>
    </div>}
    {problem ? <p className="field-error">{problem}</p> : value.mode === 'manual' && <small className="muted">At least {PASSWORD_MIN} characters. The person must change it at first sign-in.</small>}
  </fieldset>;
}

/**
 * Shows newly issued sign-in details exactly once. The password exists only in this dialog's memory: it is not stored
 * and cannot be shown again, so the dialog closes only after the administrator confirms they have recorded it.
 */
export function CredentialHandover({ issued, holder, onDone }: { issued: Issued; holder: string; onDone: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [confirmed, setConfirmed] = useState(!issued.temporaryPassword);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const copy = (value: string, what: string) => void navigator.clipboard?.writeText(value).then(() => toast.success(what + ' copied.'), () => toast.error('Copy failed. Select the text instead.'));
  return <dialog ref={dialog} className="lead-drawer action-drawer handover" aria-labelledby={titleId}
    onCancel={event => { if (!confirmed) event.preventDefault(); }} onClose={onDone}>
    <header className="action-head">
      <span className="quick-icon"><KeyRound size={20} /></span>
      <div><h2 id={titleId}>Sign-in details for {holder}</h2><p>Hand these over in person or by a private channel.</p></div>
    </header>
    <dl className="handover-fields">
      <div><dt>Username</dt><dd><code>{issued.username}</code>
        <Button variant="ghost" onClick={() => copy(issued.username, 'Username')} aria-label="Copy username"><Copy size={15} /></Button></dd></div>
      {issued.temporaryPassword ? <div><dt>Temporary password</dt><dd><code>{issued.temporaryPassword}</code>
        <Button variant="ghost" onClick={() => copy(issued.temporaryPassword!, 'Password')} aria-label="Copy temporary password"><Copy size={15} /></Button></dd></div>
        : <div><dt>Password</dt><dd>The password you entered. It is not shown again.</dd></div>}
    </dl>
    <div className="handover-warning" role="note"><ShieldAlert size={18} aria-hidden="true" />
      <p>{issued.temporaryPassword ? 'This password is shown only now. MyEgate stores only a one-way hash and cannot display it again. ' : ''}
        The person must set their own password at first sign-in. Never send it in a group chat or email it together with the username.</p></div>
    {issued.temporaryPassword && <label className="remember-option"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
      I have recorded these details to hand over securely</label>}
    <div className="setup-actions"><Button disabled={!confirmed} onClick={() => dialog.current?.close()}>Done</Button></div>
  </dialog>;
}
