import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { ApiError, publicRequest, startSession, type Tokens } from '../services/api';

type Challenge = { challengeId: string; expiresIn: number; resendAfter: number; maskedMobileNumber: string };
export type NextAction = 'DASHBOARD' | 'SELECT_ASSIGNMENT' | 'NO_ACTIVE_SHIFT';
export type SignedInGuard = {
  id: string; userId: string; fullName: string | null; employeeCode: string | null; role: 'SECURITY_GUARD'; roles: string[]; status: string;
  society: { id: string; name: string } | null; gate: { id: string; name: string } | null;
};
type LoginResult = Tokens & { guard: SignedInGuard; nextAction: NextAction };

/** 10-digit Indian mobile number (the server adds +91). */
export const validMobile = (digits: string) => /^[6-9]\d{9}$/.test(digits);
export function mobileError(digits: string) {
  if (!digits) return 'Enter your mobile number.';
  if (digits.length < 10) return 'Mobile number must be 10 digits.';
  if (!validMobile(digits)) return 'Enter a valid 10-digit mobile number.';
  return '';
}

/** Server error codes to guard-friendly messages. Anything else keeps the server's (already safe) message. */
const MESSAGES: Record<string, string> = {
  VALIDATION_ERROR: 'Enter a valid 10-digit mobile number.',
  INVALID_OTP: 'Incorrect code. Check the SMS and try again.',
  OTP_EXPIRED: 'This code has expired. Tap Resend OTP for a new one.',
  OTP_ATTEMPTS_EXCEEDED: 'Too many incorrect attempts. Request a new code.',
  OTP_COOLDOWN: 'Please wait before requesting another code.',
  RATE_LIMITED: 'Too many attempts. Please try again later.',
  GUARD_NOT_AUTHORIZED: 'This mobile number is not authorised to sign in to MyEgate Guard. Contact your society admin.',
  GUARD_ASSIGNMENT_REQUIRED: 'No gate is set up for your society yet. Contact your society admin.',
  GUARD_SHIFT_REQUIRED: 'You are currently off duty. Gate operations will be available during your authorized shift.',
  OTP_DELIVERY_NOT_CONFIGURED: 'This number is not a configured test account on this development server.',
  GUARD_INACTIVE: 'Your guard account is inactive. Contact your society admin.',
  ACCOUNT_SUSPENDED: 'This account is suspended. Contact your society office.',
  SOCIETY_UNAVAILABLE: 'Your society is not active on MyEgate. Contact your society office.',
  DEVICE_REVOKED: 'This device was removed from your account. Contact your society admin.',
  OTP_DELIVERY_UNAVAILABLE: 'SMS service is unavailable right now. Try again in a few minutes.',
  SMS_PROVIDER_TIMEOUT: 'The SMS service took too long. Try again.',
  SMS_PROVIDER_AUTH_FAILED: 'SMS service is not available right now. Contact your society office.',
  SMS_BALANCE_LOW: 'SMS service is not available right now. Contact your society office.',
  SMS_CONFIGURATION_ERROR: 'SMS service is not available right now. Contact your society office.',
  SERVICE_UNAVAILABLE: 'MyEgate is temporarily unavailable. Try again shortly.',
  MAINTENANCE_MODE: 'MyEgate Guard is under maintenance. Please try again shortly.',
};
export function loginErrorMessage(cause: unknown) {
  if (cause instanceof ApiError) {
    return (cause.code && MESSAGES[cause.code]) || cause.message;
  }
  return cause instanceof Error ? cause.message : 'Could not sign in. Try again.';
}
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

export function useOtpLogin(onSignedIn: (guard: boolean, next: NextAction) => void, _mode?: 'guard') {
  const [challenge, setChallenge] = useState<Challenge>();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [mobileNumber, setMobileNumber] = useState('');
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
    catch (cause) { setError(loginErrorMessage(cause)); }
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
    mobileNumber,
    send: (digits: string) => validMobile(digits)
      ? run(async () => { await issue('/guard/auth/send-otp', { mobileNumber: digits }); setMobileNumber(digits); })
      : setError(mobileError(digits)),
    resend: () => challenge && remaining === 0 && run(() => issue('/guard/auth/resend-otp', { challengeId: challenge.challengeId })),
    verify: () => challenge && code.length === 6 && run(async () => {
      // The Guard API only issues guard-channel sessions; non-guards are refused server-side.
      const data = await publicRequest<LoginResult>('/guard/auth/verify-otp', {
        method: 'POST', body: JSON.stringify({ challengeId: challenge.challengeId, otp: code, mobileNumber,
          device: { deviceId: await installationId(), platform: Platform.OS, appVersion: Constants.expoConfig?.version ?? '1.0.0' } }),
      });
      const guard = data.guard?.role === 'SECURITY_GUARD' || data.guard?.roles?.includes('SECURITY_GUARD') === true;
      if (!guard) {
        await publicRequest('/guard/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + data.accessToken } }).catch(() => {});
        setError('An eligible guard assignment is required.');
        return;
      }
      await startSession(data);
      onSignedIn(guard, data.nextAction);
    }),
    reset: () => { setChallenge(undefined); setCode(''); setError(''); setAvailableAt(0); setMobileNumber(''); },
  };
}
