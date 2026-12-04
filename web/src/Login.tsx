import { useEffect, useState } from 'react';
import { Building2, ChevronDown, LockKeyhole, ShieldCheck, Smartphone } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Brand } from './components/Brand';
import scene from '../society.webp';
import { devLogin, devLoginEnabled, errorMessage, httpStatus, otpResend, otpSend, otpVerify } from './api';
import { Button } from './components/ui/button';
import type { Challenge } from './types';

const phoneSchema = z.object({ countryCode: z.enum(['+91', '+1', '+44', '+971']),
  mobileNumber: z.string().trim().regex(/^[0-9 ()-]{7,24}$/, 'Enter a valid mobile number') });
const codeSchema = z.object({ otp: z.string().regex(/^\d{6}$/, 'Enter all six digits') });
const timeLabel = (seconds: number) => String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');

export function Login({ reason }: { reason: 'expired' | 'unauthorized' | 'unavailable' | null }) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [devMobile, setDevMobile] = useState('');
  const capability = useQuery({ queryKey: ['dev-login-status'], queryFn: ({ signal }) => devLoginEnabled(signal),
    enabled: import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) });
  const developerMode = capability.data === true;
  const verifying = Boolean(challenge || devMobile);
  const [deadline, setDeadline] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [resending, setResending] = useState(false);
  const phone = useForm<z.infer<typeof phoneSchema>>({ resolver: zodResolver(phoneSchema), defaultValues: { countryCode: '+91', mobileNumber: '' } });
  const code = useForm<z.infer<typeof codeSchema>>({ resolver: zodResolver(codeSchema), defaultValues: { otp: '' } });
  const otpField = code.register('otp');
  useEffect(() => {
    if (!challenge) return;
    const tick = () => {
      const now = Date.now();
      setRemaining(Math.max(0, Math.ceil((deadline - now) / 1000)));
      setExpired(now >= expiresAt);
    };
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [challenge, deadline, expiresAt]);
  const setIssued = (value: Challenge) => {
    setChallenge(value);
    setDenied(false);
    setDeadline(Date.now() + value.resendAfter * 1000);
    setExpiresAt(Date.now() + value.expiresIn * 1000);
    setExpired(false);
    setRemaining(value.resendAfter);
    code.reset();
  };
  const send = phone.handleSubmit(async input => {
    setError('');
    if (developerMode) {
      setDenied(false);
      setDevMobile(input.countryCode + input.mobileNumber.replace(/\D/g, ''));
      code.reset();
      return;
    }
    try { setIssued(await otpSend(input.countryCode, input.mobileNumber)); }
    catch (cause) { setError(errorMessage(cause)); }
  });
  const verify = code.handleSubmit(async input => {
    if (!challenge && !devMobile) return;
    if (challenge && !devMobile && Date.now() >= expiresAt) {
      setExpired(true);
      return;
    }
    setError('');
    try {
      if (devMobile) await devLogin(devMobile, input.otp);
      else if (challenge) await otpVerify(challenge.challengeId, input.otp);
      toast.success('Signed in.');
    }
    catch (cause) {
      if (httpStatus(cause) === 403) setDenied(true);
      setError(errorMessage(cause));
    }
  });
  async function resend() {
    if (!challenge || remaining || resending) return;
    setError('');
    setResending(true);
    try {
      const { countryCode, mobileNumber } = phone.getValues();
      const issued = Date.now() >= expiresAt
        ? await otpSend(countryCode, mobileNumber)
        : await otpResend(challenge.challengeId);
      setIssued(issued);
    }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setResending(false); }
  }

  return <main className="auth-layout">
    <section className="auth-form">
      <div className="auth-wordmark"><Brand /></div>
      <div className="auth-card">
        <div className="auth-mark">{verifying ? <LockKeyhole size={23} /> : <ShieldCheck size={23} />}</div>
        <h1>{denied || reason === 'unauthorized' ? 'Administrator access required' : verifying ? 'Verify your mobile number' : 'Admin Portal'}</h1>
        {developerMode && <small className="muted">Developer Mode</small>}
        <p className="muted">{devMobile && !denied ? 'Enter the configured development code.' :
          challenge ? 'Enter the code sent to ' + challenge.maskedMobileNumber : 'Sign in with the mobile number linked to your society assignment.'}</p>
        {reason === 'expired' && <p role="status" className="status-info">Your session expired. Sign in to continue.</p>}
        {reason === 'unavailable' && <p role="status" className="status-info">The portal could not restore your session. Try signing in.</p>}
        {reason === 'unauthorized' && <p role="alert" className="status-error">Contact your society office for administrator access.</p>}
        {error && <p role="alert" className="status-error">{error}</p>}
        {!verifying || denied ? <form onSubmit={send} onChange={() => { if (denied) { setDenied(false); setChallenge(null); setDevMobile(''); setError(''); } }}>
          <label htmlFor="mobile">Mobile number</label>
          <div className="phone-field">
            <div className="country-select"><select aria-label="Calling code" {...phone.register('countryCode')}><option>+91</option><option>+1</option><option>+44</option><option>+971</option></select><ChevronDown size={15} /></div>
            <Smartphone size={16} />
            <input id="mobile" type="tel" autoComplete="tel-national" placeholder="Enter a Mobile no." aria-invalid={!!phone.formState.errors.mobileNumber} {...phone.register('mobileNumber')} />
          </div>
          {phone.formState.errors.mobileNumber && <p className="field-error">{phone.formState.errors.mobileNumber.message}</p>}
          <Button type="submit" className="w-full" disabled={phone.formState.isSubmitting || capability.isFetching}>{phone.formState.isSubmitting ? 'Sending code…' : developerMode ? 'Continue' : 'Send OTP'}</Button>
        </form> : <form onSubmit={verify}>
          <label htmlFor="otp">One-time code</label>
          <input className="otp-field" id="otp" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" maxLength={12} {...otpField}
            onChange={event => { event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6); void otpField.onChange(event); }} />
          {challenge && expired && <p role="status" className="status-info">This code expired. Request a new code to continue.</p>}
          {code.formState.errors.otp && <p className="field-error">{code.formState.errors.otp.message}</p>}
          <Button type="submit" className="w-full" disabled={code.formState.isSubmitting || resending || Boolean(challenge && expired)}>{code.formState.isSubmitting ? 'Verifying…' : 'Verify OTP'}</Button>
          <div className="auth-actions">{challenge && <Button variant="ghost" disabled={!!remaining || resending || code.formState.isSubmitting} onClick={() => void resend()}>{remaining ? 'Resend in ' + timeLabel(remaining) : resending ? 'Sending…' : 'Resend OTP'}</Button>}
            <Button variant="ghost" disabled={resending || code.formState.isSubmitting} onClick={() => { setChallenge(null); setDevMobile(''); setError(''); }}>Change number</Button></div>
        </form>}
        <div className="auth-footer"><LockKeyhole size={14} /> Approved society administrators and staff only</div>
      </div>
    </section>
    <aside className="auth-art" style={{ backgroundImage: 'linear-gradient(180deg, #08153808 28%, #081538e8 100%), url(' + scene + ')' }}>
      <div><Building2 size={25} /><h2>Smart Living.<br />Secure Community.</h2></div>
    </aside>
  </main>;
}
