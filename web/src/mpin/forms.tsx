import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Button } from '../components/ui/button';
import { PinInput } from './PinInput';
import './mpin.css';

type Phone = { countryCode: string; mobileNumber: string };
type Pair = { pin: string; confirmation: string };
export type TrustedBrowser = { id: string; name: string; expiresAt: string; lastUsedAt: string | null };
const isPin = (value: string) => /^\d{6}$/.test(value);

function useAction() {
  const active = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);
  async function run(action: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setLoading(true);
    setCompleted(false);
    setError('');
    try { await action(); setCompleted(true); }
    catch { setError('The request could not be completed. Try again.'); }
    finally { active.current = false; setLoading(false); }
  }
  return { loading, error, completed, run };
}

export function MpinAuthenticationTab({ mode, onChange }: {
  mode: 'otp' | 'mpin'; onChange: (mode: 'otp' | 'mpin') => void;
}) {
  return <div className="mpin-switch" role="group" aria-label="Sign-in method">
    <Button variant={mode === 'otp' ? 'primary' : 'ghost'} aria-pressed={mode === 'otp'} onClick={() => onChange('otp')}>OTP login</Button>
    <Button variant={mode === 'mpin' ? 'primary' : 'ghost'} aria-pressed={mode === 'mpin'} onClick={() => onChange('mpin')}>MPIN login</Button>
  </div>;
}

function PhoneFields({ blocked }: { blocked: boolean }) {
  const id = useId();
  return <fieldset disabled={blocked} className="mpin-phone">
    <label htmlFor={id}>Mobile number</label>
    <div className="phone-field">
      <select name="countryCode" aria-label="Calling code" autoComplete="tel-country-code">
        {['+91', '+1', '+44', '+971'].map(code => <option key={code}>{code}</option>)}
      </select>
      <input id={id} name="mobileNumber" type="tel" autoComplete="tel-national" required pattern="[0-9 ]{7,24}" />
    </div>
  </fieldset>;
}
function readPhone(form: HTMLFormElement): Phone {
  const fields = new FormData(form);
  return { countryCode: String(fields.get('countryCode')), mobileNumber: String(fields.get('mobileNumber')).trim() };
}
function Result({ error, completed }: { error: string; completed?: boolean }) {
  return <>{error && <p role="alert" className="status-error">{error}</p>}{completed && <p role="status" className="status-info">Request completed.</p>}</>;
}

export function MpinLoginForm({ onLogin, onForgot }: { onLogin: (data: Phone & { pin: string }) => Promise<void>; onForgot: () => void }) {
  const action = useAction();
  const [pin, setPin] = useState('');
  const [validation, setValidation] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isPin(pin)) { setValidation('Enter exactly six digits'); return; }
    const phone = readPhone(event.currentTarget);
    void action.run(async () => { await onLogin({ ...phone, pin }); setPin(''); });
  }
  return <form className="mpin-form" onSubmit={submit}>
    <PhoneFields blocked={action.loading} />
    <PinInput label="MPIN" value={pin} onChange={value => { setPin(value); setValidation(''); }} loading={action.loading} error={validation} />
    <Result error={action.error} completed={action.completed} />
    <Button className="w-full" type="submit" disabled={action.loading}>{action.loading ? 'Signing in...' : 'Secure login'}</Button>
    <Button variant="ghost" onClick={onForgot} disabled={action.loading}>Forgot MPIN?</Button>
  </form>;
}

export function ConfirmMpinFields({ pair, onChange, loading, errors }: {
  pair: Pair; onChange: (value: Pair) => void; loading: boolean; errors: Partial<Pair>;
}) {
  return <>
    <PinInput label="New MPIN" value={pair.pin} onChange={pin => onChange({ ...pair, pin })} loading={loading} error={errors.pin} />
    <PinInput label="Confirm MPIN" value={pair.confirmation}
      onChange={confirmation => onChange({ ...pair, confirmation })} loading={loading} error={errors.confirmation} />
  </>;
}
function EditMpinForm({ actionLabel, onSubmit, onSkip, change }: {
  actionLabel: string; onSubmit: (data: Pair & { currentPin: string }) => Promise<void>; onSkip?: () => void; change?: boolean;
}) {
  const action = useAction();
  const [pair, setPair] = useState<Pair>({ pin: '', confirmation: '' });
  const [currentPin, setCurrentPin] = useState('');
  const [errors, setErrors] = useState<Partial<Pair> & { currentPin?: string }>({});
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = {
      currentPin: change && !isPin(currentPin) ? 'Enter the current six digits' : undefined,
      pin: !isPin(pair.pin) ? 'Enter exactly six digits' : undefined,
      confirmation: !isPin(pair.confirmation) ? 'Enter exactly six digits' :
        pair.pin !== pair.confirmation ? 'MPINs do not match' : undefined,
    };
    setErrors(validation);
    if (Object.values(validation).some(Boolean)) return;
    void action.run(async () => {
      await onSubmit({ ...pair, currentPin });
      setPair({ pin: '', confirmation: '' });
      setCurrentPin('');
    });
  }
  return <form className="mpin-form" onSubmit={submit}>
    {change && <PinInput label="Current MPIN" value={currentPin} onChange={value => { setCurrentPin(value); setErrors({}); }}
      loading={action.loading} error={errors.currentPin} />}
    <ConfirmMpinFields pair={pair} onChange={value => { setPair(value); setErrors({}); }} loading={action.loading} errors={errors} />
    <Result error={action.error} completed={action.completed} />
    <Button className="w-full" type="submit" disabled={action.loading}>{action.loading ? 'Submitting...' : actionLabel}</Button>
    {onSkip && <Button variant="ghost" onClick={onSkip} disabled={action.loading}>Skip for now</Button>}
  </form>;
}
export function SetMpinForm({ onSet, onSkip }: { onSet: (data: Pair) => Promise<void>; onSkip: () => void }) {
  return <EditMpinForm actionLabel="Enable MPIN" onSubmit={({ pin, confirmation }) => onSet({ pin, confirmation })} onSkip={onSkip} />;
}
export function ResetMpinForm({ onReset }: { onReset: (data: Pair) => Promise<void> }) {
  return <EditMpinForm actionLabel="Reset MPIN" onSubmit={({ pin, confirmation }) => onReset({ pin, confirmation })} />;
}
export function ChangeMpinForm({ onChange }: { onChange: (data: Pair & { currentPin: string }) => Promise<void> }) {
  return <EditMpinForm actionLabel="Change MPIN" onSubmit={onChange} change />;
}
export function ForgotMpinForm({ onSend, onVerify }: {
  onSend: (phone: Phone) => Promise<{ challengeId: string }>; onVerify: (data: { challengeId: string; otp: string }) => Promise<void>;
}) {
  const id = useId();
  const action = useAction();
  const [challengeId, setChallengeId] = useState('');
  const [otp, setOtp] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challengeId) {
      const phone = readPhone(event.currentTarget);
      void action.run(async () => { setChallengeId((await onSend(phone)).challengeId); });
    } else if (isPin(otp)) {
      void action.run(async () => { await onVerify({ challengeId, otp }); setOtp(''); });
    }
  }
  return <form className="mpin-form" onSubmit={submit}>
    {challengeId ? <div><label htmlFor={id}>Recovery code</label><input id={id} className="otp-field" required
      inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={action.loading}
      value={otp} onChange={event => setOtp(event.currentTarget.value.replace(/\D/g, ''))} /></div> : <PhoneFields blocked={action.loading} />}
    <Result error={action.error} />
    <Button className="w-full" type="submit" disabled={action.loading}>{action.loading ? 'Submitting...' : challengeId ? 'Verify recovery code' : 'Send recovery code'}</Button>
  </form>;
}

export function MpinSecuritySettings({ enabled, lastChangedAt, lastUsedAt, children }: {
  enabled: boolean; lastChangedAt: string | null; lastUsedAt: string | null; children: ReactNode;
}) {
  return <section className="mpin-security"><h2>MPIN security</h2><dl>
    <dt>Status</dt><dd>{enabled ? 'Enabled' : 'Disabled'}</dd>
    <dt>Last changed</dt><dd>{lastChangedAt ?? 'Never'}</dd><dt>Last used</dt><dd>{lastUsedAt ?? 'Never'}</dd>
  </dl><div className="mpin-actions">{children}</div></section>;
}

export function TrustedDevices({ devices, onRevoke }: { devices: readonly TrustedBrowser[]; onRevoke: (id: string) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [selected, setSelected] = useState<TrustedBrowser>();
  const action = useAction();
  return <section className="mpin-security"><h2>Trusted browsers</h2>
    {devices.length ? <ul>{devices.map(device => <li key={device.id}>
      <div><strong>{device.name}</strong><p className="muted">Expires {device.expiresAt} · Last used {device.lastUsedAt ?? 'Never'}</p></div>
      <Button variant="ghost" aria-label={'Revoke ' + device.name} disabled={action.loading}
        onClick={() => { setSelected(device); dialog.current?.showModal(); }}>Revoke</Button>
    </li>)}</ul> : <p className="muted">No trusted browsers.</p>}
    <dialog ref={dialog} className="mpin-dialog" aria-labelledby={heading}
      onCancel={event => { if (action.loading) event.preventDefault(); }}>
      <h2 id={heading}>Revoke trusted browser?</h2><p>{selected?.name} will need OTP verification again.</p>
      <Result error={action.error} />
      <div className="mpin-actions">
        <Button variant="ghost" disabled={action.loading} onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button disabled={action.loading || !selected} onClick={() => {
          if (selected) void action.run(async () => { await onRevoke(selected.id); dialog.current?.close(); });
        }}>{action.loading ? 'Revoking...' : 'Revoke browser'}</Button>
      </div>
    </dialog>
  </section>;
}
