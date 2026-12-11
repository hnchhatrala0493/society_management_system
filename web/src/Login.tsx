import { useState } from 'react';
import { Building2, Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Brand } from './components/Brand';
import scene from '../society.webp';
import { errorCode, errorMessage, passwordLogin, restoreSession } from './api';
import { Button } from './components/ui/button';

/*
 * Admin Portal sign-in: username and password issued by an administrator. There is deliberately no OTP, no
 * "forgot password" and no registration: a Super Admin (for Society Admins) or the Society Admin (for staff) issues
 * and resets sign-in details. Only the username can be remembered on this device, never the password.
 */
const REMEMBER_KEY = 'myegate-admin-username';
const schema = z.object({
  username: z.string().trim().min(1, 'Enter your username').max(64, 'Usernames have at most 30 characters'),
  password: z.string().min(1, 'Enter your password').max(128, 'Passwords have at most 128 characters'),
  remember: z.boolean(),
});
type Values = z.infer<typeof schema>;

function rememberedUsername() {
  try { return window.localStorage.getItem(REMEMBER_KEY) ?? ''; } catch { return ''; }
}
function storeUsername(value: string | null) {
  try {
    if (value) window.localStorage.setItem(REMEMBER_KEY, value);
    else window.localStorage.removeItem(REMEMBER_KEY);
  } catch { /* storage unavailable (private mode): remembering is optional */ }
}

/** Messages per server error code; anything else uses the server's own message. */
function signInProblem(error: unknown) {
  switch (errorCode(error)) {
    case 'INVALID_CREDENTIALS': return 'The username or password is incorrect.';
    case 'ACCOUNT_INACTIVE': case 'ACCOUNT_SUSPENDED': return 'This account is inactive. Contact your administrator to restore access.';
    case 'ACCOUNT_LOCKED': case 'RATE_LIMITED': return 'Too many sign-in attempts. Wait a few minutes, then try again.';
    case 'ADMIN_ACCESS_REQUIRED': return 'This account has no administrator access. Contact your administrator.';
    default: return errorMessage(error);
  }
}

export function Login({ reason }: { reason: 'expired' | 'unauthorized' | 'unavailable' | null }) {
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const initial = rememberedUsername();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { username: initial, password: '', remember: Boolean(initial) } });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ username, password, remember }) => {
    setError('');
    try {
      await passwordLogin(username.trim(), password);
      storeUsername(remember ? username.trim() : null);
      toast.success('Signed in.');
    } catch (cause) {
      setError(signInProblem(cause));
      form.setValue('password', '');
      form.setFocus('password');
    }
  });

  return <main className="auth-layout">
    <section className="auth-form">
      <div className="auth-wordmark"><Brand /></div>
      <div className="auth-card">
        <div className="auth-mark"><ShieldCheck size={23} /></div>
        <div className="auth-heading">
          <h1>Admin Portal</h1>
          <p className="muted">Sign in with the username and password issued to you.</p>
        </div>
        {reason === 'expired' && <p role="status" className="status-info">Your session expired. Sign in to continue.</p>}
        {reason === 'unavailable' && <div role="status" className="status-info">The portal could not be reached to restore your session.
          {' '}<button type="button" className="link-button" onClick={() => void restoreSession()}>Try again</button></div>}
        {reason === 'unauthorized' && <p role="alert" className="status-error">Your access has changed. Contact your administrator if you still need it.</p>}
        {error && <p role="alert" className="status-error">{error}</p>}
        <form onSubmit={submit} noValidate>
          <label htmlFor="username">Username</label>
          <div className="credential-field">
            <UserRound size={17} aria-hidden="true" />
            <input id="username" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="Your username"
              aria-invalid={!!errors.username} aria-describedby={errors.username ? 'username-error' : undefined} {...form.register('username')} />
          </div>
          {errors.username && <p id="username-error" className="field-error">{errors.username.message}</p>}

          <label htmlFor="password">Password</label>
          <div className="credential-field">
            <KeyRound size={17} aria-hidden="true" />
            <input id="password" type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Your password"
              aria-invalid={!!errors.password} aria-describedby={errors.password ? 'password-error' : undefined} {...form.register('password')} />
            <button type="button" className="reveal-button" onClick={() => setVisible(value => !value)}
              aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>
              {visible ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          {errors.password && <p id="password-error" className="field-error">{errors.password.message}</p>}

          <label className="remember-option"><input type="checkbox" {...form.register('remember')} /> Remember my username on this device</label>
          <Button type="submit" className="w-full" loading={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}</Button>
        </form>
        <p className="auth-help muted">Sign-in details are issued by your Super Admin or Society Admin. Contact them if you cannot sign in.</p>
        <div className="auth-footer"><LockKeyhole size={14} /> Approved society administrators and staff only</div>
      </div>
    </section>
    <aside className="auth-art" style={{ backgroundImage: 'linear-gradient(180deg, #08153808 28%, #081538e8 100%), url(' + scene + ')' }}>
      <div><Building2 size={25} /><h2>Smart Living.<br />Secure Community.</h2></div>
    </aside>
  </main>;
}
