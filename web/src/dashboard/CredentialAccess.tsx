import { useMutation, useQuery } from '@tanstack/react-query';
import { KeyRound, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { localTime } from '../format';
import type { Society } from '../types';

/*
 * Login access for one resident or guard of the active society. Admins never see a password, MPIN or code digest:
 * they see status flags, and can issue a one-time activation / reset code that is shown here exactly once.
 */
type Status = {
  userId: string; fullName: string | null; mobileNumber: string; accountStatus: 'active' | 'suspended'; username: string | null;
  passwordConfigured: boolean; enabledLoginMethods: string[]; setupRequired: boolean; locked: boolean; lastLoginAt: string | null;
  roles: ('RESIDENT' | 'GUARD')[]; trustedDevices: { resident: number; guard: number }; openCodes: number;
};
type IssuedCode = { code: string; purpose: 'ACTIVATION' | 'RESET'; app: 'RESIDENT' | 'GUARD' | 'ANY'; expiresAt: string };

const methodLabels: Record<string, string> = { MOBILE_PASSWORD: 'Mobile + password', USERNAME_PASSWORD: 'Username + password', MPIN: 'MPIN' };
const appLabels = { ANY: 'Either app', RESIDENT: 'Resident App', GUARD: 'Guard App' } as const;

export function CredentialAccess({ society, userId, onClose }: { society: Society; userId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [app, setApp] = useState<keyof typeof appLabels>('ANY');
  const [username, setUsername] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);

  const key = ['society', society.id, 'credentials', userId];
  const status = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Status>('/admin/users/' + userId + '/credentials', { signal }) });
  const data = status.data;
  useEffect(() => { if (data) setUsername(data.username ?? ''); }, [data]);
  const canManage = Boolean(data && ((data.roles.includes('RESIDENT') && society.permissions.includes('residents:approve'))
    || (data.roles.includes('GUARD') && society.permissions.includes('security:manage'))));

  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object; success: string }) =>
      request<unknown>('/admin/users/' + userId + path, { method: 'POST', data: body ?? {} }),
    onSuccess: async (result, { path, success }) => {
      if (path === '/credential-codes') setIssued(result as IssuedCode);
      await queryClient.invalidateQueries({ queryKey: key });
      toast.success(success);
    },
    onError: error => toast.error(errorMessage(error)),
  });
  const run = (message: string, path: string, success: string, body?: object) => { if (window.confirm(message)) action.mutate({ path, body, success }); };
  const purpose = data?.passwordConfigured ? 'RESET' : 'ACTIVATION';
  const apps = (['ANY', 'RESIDENT', 'GUARD'] as const).filter(value => value === 'ANY' || data?.roles.includes(value));

  return <dialog ref={dialog} className="lead-drawer action-drawer" aria-labelledby={titleId} onClose={onClose}>
    <header className="action-head">
      <span className="quick-icon"><KeyRound size={20} /></span>
      <div><h2 id={titleId}>Login access</h2><p>{society.name}</p></div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button>
    </header>
    {status.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading login access" /> :
      status.isError ? <p role="alert">{errorMessage(status.error)}</p> : data && <>
      <dl className="lead-fields">
        <div><dt>Name</dt><dd>{data.fullName ?? '—'}</dd></div>
        <div><dt>Mobile</dt><dd>{data.mobileNumber}</dd></div>
        <div><dt>Account</dt><dd><Badge tone={data.accountStatus === 'active' ? 'success' : 'warning'}>{data.accountStatus === 'active' ? 'Active' : 'Suspended'}</Badge></dd></div>
        <div><dt>Password login</dt><dd><Badge tone={data.passwordConfigured ? 'success' : 'warning'}>{data.passwordConfigured ? 'Set up' : 'Activation pending'}</Badge>
          {data.locked && <> <Badge tone="warning">Temporarily locked</Badge></>}</dd></div>
        <div><dt>Username</dt><dd>{data.username ?? '—'}</dd></div>
        <div><dt>Sign-in methods</dt><dd>{data.enabledLoginMethods.map(value => methodLabels[value] ?? value).join(', ') || 'SMS code only'}</dd></div>
        <div><dt>Trusted phones (MPIN)</dt><dd>{[data.roles.includes('RESIDENT') && 'Resident App: ' + data.trustedDevices.resident,
          data.roles.includes('GUARD') && 'Guard App: ' + data.trustedDevices.guard].filter(Boolean).join(' · ')}</dd></div>
        <div><dt>Last sign-in</dt><dd>{data.lastLoginAt ? localTime(data.lastLoginAt, society.timezone) : '—'}</dd></div>
      </dl>

      {issued && <section className="credential-code" aria-live="polite">
        <strong>{issued.purpose === 'ACTIVATION' ? 'Activation code' : 'Reset code'} · {appLabels[issued.app]}</strong>
        <code>{issued.code}</code>
        <small>Shown only now. Give it to the person directly; it is single-use and expires {localTime(issued.expiresAt, society.timezone)}.
          They enter it under “Activate account” or “Forgot password” and choose their own password.</small>
        <div className="setup-actions">
          <Button variant="outline" onClick={() => void navigator.clipboard?.writeText(issued.code).then(() => toast.success('Code copied.'), () => toast.error('Copy failed.'))}>Copy code</Button>
          <Button variant="ghost" onClick={() => setIssued(null)}>Hide code</Button>
        </div>
      </section>}

      {canManage ? <fieldset className="action-fields" disabled={action.isPending}>
        <div className="action-field">
          <label htmlFor={titleId + '-app'}>{purpose === 'ACTIVATION' ? 'Issue an activation code' : 'Issue a password reset code'}</label>
          <div className="setup-actions">
            <select id={titleId + '-app'} value={app} onChange={event => setApp(event.target.value as keyof typeof appLabels)}>
              {apps.map(value => <option key={value} value={value}>{appLabels[value]}</option>)}
            </select>
            <Button disabled={data.accountStatus !== 'active'} onClick={() => run(
              (purpose === 'ACTIVATION' ? 'Issue an activation code' : 'Issue a password reset code') + ' for ' + (data.fullName ?? 'this person') + '? Any earlier open code stops working.',
              '/credential-codes', 'Code issued. It is shown once below.', { purpose, app })}>Issue code</Button>
          </div>
          <small>{data.openCodes ? data.openCodes + ' unused code(s) still open. ' : ''}Valid once, for a limited time. Use when SMS is unavailable.</small>
        </div>
        <div className="action-field">
          <label htmlFor={titleId + '-username'}>Username</label>
          <div className="setup-actions">
            <input id={titleId + '-username'} value={username} maxLength={30} autoComplete="off" onChange={event => setUsername(event.target.value)} />
            <Button variant="outline" disabled={!username.trim() || username.trim() === data.username} onClick={() => action.mutate({
              path: '/username', body: { username: username.trim() }, success: 'Username updated.' })}>Save username</Button>
          </div>
        </div>
        <div className="action-field">
          <label>Trusted phones</label>
          <div className="setup-actions">
            <Button variant="outline" disabled={!data.trustedDevices.resident && !data.trustedDevices.guard} onClick={() => run(
              'Sign out every trusted phone and turn off MPIN on them? The person can sign in again with their password.',
              '/trusted-devices/revoke', 'Trusted phones removed.')}>Remove trusted phones</Button>
            <Button variant="outline" onClick={() => data.accountStatus === 'active'
              ? run('Suspend this account? All of their sessions end immediately.', '/account-status', 'Account suspended.', { status: 'suspended' })
              : run('Reactivate this account?', '/account-status', 'Account reactivated.', { status: 'active' })}>
              {data.accountStatus === 'active' ? 'Suspend account' : 'Reactivate account'}</Button>
          </div>
        </div>
        <p className="action-note">Passwords and MPINs are never visible to administrators. All actions here are recorded in the audit log.</p>
      </fieldset> : <p className="action-note">You can view login status. Changing it needs resident approval or security management rights.</p>}
    </>}
  </dialog>;
}

function Badge({ tone, children }: { tone: 'success' | 'warning'; children: string }) {
  return <span className={'lead-status lead-status-' + tone}>{children}</span>;
}
