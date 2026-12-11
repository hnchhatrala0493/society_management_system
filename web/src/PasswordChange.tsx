import { useState } from 'react';
import { Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { toast } from 'sonner';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { changePassword, errorMessage, queryClient } from './api';
import { Brand } from './components/Brand';
import { Button } from './components/ui/button';

const MIN = 15;
const schema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password'),
  newPassword: z.string().min(MIN, `Use at least ${MIN} characters. A short phrase works well.`).max(128, 'Use at most 128 characters'),
  confirmPassword: z.string(),
}).refine(value => value.newPassword === value.confirmPassword, { path: ['confirmPassword'], message: 'The passwords do not match' })
  .refine(value => value.newPassword !== value.currentPassword, { path: ['newPassword'], message: 'Choose a password different from the current one' });
type Values = z.infer<typeof schema>;

function Field({ id, label, autoComplete, visible, error, registration }: { id: keyof Values; label: string; autoComplete: string; visible: boolean; error?: string; registration: UseFormRegisterReturn }) {
  return <>
    <label htmlFor={id}>{label}</label>
    <div className="credential-field"><KeyRound size={17} aria-hidden="true" />
      <input id={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined} {...registration} />
    </div>
    {error && <p id={id + '-error'} className="field-error">{error}</p>}
  </>;
}

/** Password change form. `forced` is the full-screen step after signing in with an issued password. */
export function PasswordChange({ forced = false, username, signOut }: { forced?: boolean; username?: string | null; signOut?: () => void }) {
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' } });
  const { errors, isSubmitting } = form.formState;
  const submit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    setError('');
    try {
      await changePassword(currentPassword, newPassword);
      form.reset();
      toast.success('Password changed. Your other portal sessions were signed out.');
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (cause) { setError(errorMessage(cause)); }
  });
  const body = <form onSubmit={submit} noValidate className="password-form">
    {/* Lets password managers save the new password against the right account. */}
    {username && <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />}
    <Field id="currentPassword" label={forced ? 'Temporary password' : 'Current password'} autoComplete="current-password" visible={visible}
      error={errors.currentPassword?.message} registration={form.register('currentPassword')} />
    <Field id="newPassword" label="New password" autoComplete="new-password" visible={visible} error={errors.newPassword?.message} registration={form.register('newPassword')} />
    <Field id="confirmPassword" label="Confirm new password" autoComplete="new-password" visible={visible} error={errors.confirmPassword?.message} registration={form.register('confirmPassword')} />
    <p className="muted password-hint">At least {MIN} characters. Avoid common phrases, your name, username or mobile number.</p>
    <label className="remember-option"><input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} />
      {visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />} Show passwords</label>
    {error && <p role="alert" className="status-error">{error}</p>}
    <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>{isSubmitting ? 'Saving…' : forced ? 'Set password and continue' : 'Change password'}</Button>
  </form>;
  if (!forced) return <section className="panel setup-section"><h2>Change password</h2>{body}</section>;
  return <main className="gate"><div className="gate-card auth-card">
    <Brand />
    <div className="auth-mark"><ShieldCheck size={23} /></div>
    <h1>Set your password</h1>
    <p className="muted">You signed in with a password issued by your administrator. Choose your own password to continue.</p>
    {body}
    {signOut && <Button variant="ghost" onClick={signOut}>Log out</Button>}
  </div></main>;
}
