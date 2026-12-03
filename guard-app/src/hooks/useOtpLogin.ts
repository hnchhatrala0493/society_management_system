import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { publicRequest, startSession, type Tokens } from '../services/api';

type Challenge = { challengeId: string; resendAfter: number; maskedMobileNumber: string };
const installationKey = 'myegate-guard-installation';
let webId: string | undefined;
async function installationId() {
  if (Platform.OS === 'web') return webId ??= randomUUID();
  const existing = await SecureStore.getItemAsync(installationKey);
  if (existing) return existing;
  const id = randomUUID();
  await SecureStore.setItemAsync(installationKey, id);
  return id;
}

export function useOtpLogin(onSignedIn: (guard: boolean) => void, mode?: 'guard') {
  const [challenge, setChallenge] = useState<Challenge>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [availableAt, setAvailableAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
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
    challenge, code, setCode, busy, remaining, error, setError,
    send: (countryCode: string, mobileNumber: string) => run(() => issue('/auth/otp/send', { countryCode, mobileNumber })),
    resend: () => challenge && remaining === 0 && run(() => issue('/auth/otp/resend', { challengeId: challenge.challengeId })),
    verify: () => challenge && run(async () => {
      const data = await publicRequest<(Tokens & { user?: { roles: string[] } }) | { nextAction: 'ACCOUNT_SUSPENDED' }>('/auth/otp/verify', {
        method: 'POST', body: JSON.stringify({ challengeId: challenge.challengeId, otp: code,
          device: { deviceId: await installationId(), platform: Platform.OS, appVersion: Constants.expoConfig?.version ?? '1.0.0' } }),
      });
      if (!('accessToken' in data)) { setError('This account is suspended. Contact your society office.'); return; }
      const guard = data.user?.roles.includes('SECURITY_GUARD') === true;
      if (mode === 'guard' && !guard) {
        await publicRequest('/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + data.accessToken } }).catch(() => {});
        setError('An eligible guard assignment is required.');
        return;
      }
      await startSession(data);
      onSignedIn(guard);
    }),
    reset: () => { setChallenge(undefined); setCode(''); setError(''); setAvailableAt(0); },
  };
}
