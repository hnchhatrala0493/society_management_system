import { useEffect, useRef, useState } from 'react';
import { ApiError, publicRequest, startSession, type Tokens } from '../services/api';
import { deviceInfo } from '../services/credentials';

type Challenge = { challengeId: string; resendAfter: number; maskedMobileNumber: string };

export function useOtpLogin(onSignedIn: () => void) {
  const [challenge, setChallenge] = useState<Challenge>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [availableAt, setAvailableAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  /** The verified number already has a password: the code is used up, so the person should sign in instead. */
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    const tick = () => setRemaining(Math.max(0, Math.ceil((availableAt - Date.now()) / 1000)));
    tick();
    if (!availableAt) return;
    const timer = setInterval(tick, 300);
    return () => clearInterval(timer);
  }, [availableAt]);

  async function run(task: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { await task(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not sign in.'); }
    finally { pending.current = false; setBusy(false); }
  }
  async function issue(path: string, body: object) {
    const data = await publicRequest<Challenge>(path, { method: 'POST', body: JSON.stringify(body) });
    setChallenge(data);
    setCode('');
    setAvailableAt(Date.now() + data.resendAfter * 1000);
    setRemaining(data.resendAfter);
  }
  return {
    challenge, code, setCode, busy, remaining, error, setError, alreadyRegistered,
    send: (countryCode: string, mobileNumber: string) => run(() => { setAlreadyRegistered(false); return issue('/auth/otp/send', { countryCode, mobileNumber }); }),
    resend: () => challenge && remaining === 0 && run(() => issue('/auth/otp/resend', { challengeId: challenge.challengeId })),
    verify: () => challenge && run(async () => {
      let data: (Tokens & { user?: { roles: string[] } }) | { nextAction: 'ACCOUNT_SUSPENDED' };
      try {
        data = await publicRequest('/auth/otp/verify', {
          method: 'POST', body: JSON.stringify({ challengeId: challenge.challengeId, otp: code, device: await deviceInfo() }),
        });
      } catch (cause) {
        // The server consumes a correct code before answering USE_CREDENTIALS, and a wrong or expired code cannot be
        // retried forever: clear the code so a second tap never sends a used-up code ("invalid or expired").
        setCode('');
        if (cause instanceof ApiError && cause.code === 'USE_CREDENTIALS') {
          setChallenge(undefined);
          setAvailableAt(0);
          setAlreadyRegistered(true);
          throw new Error('This mobile number is already registered with a password. Sign in with your password, or use Forgot Password.');
        }
        throw cause;
      }
      if (!('accessToken' in data)) { setError('This account is suspended. Contact your society office.'); return; }
      if (data.user?.roles.includes('SECURITY_GUARD')) {
        await publicRequest('/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + data.accessToken } }).catch(() => {});
        setError('Use the separate MyEgate Guard app to sign in as a security guard.');
        return;
      }
      await startSession(data);
      onSignedIn();
    }),
    reset: () => { setChallenge(undefined); setCode(''); setError(''); setAvailableAt(0); setAlreadyRegistered(false); },
  };
}
