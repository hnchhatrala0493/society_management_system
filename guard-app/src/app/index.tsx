import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { endSession, restoreSession } from '../services/api';
import { View } from 'react-native';
import { GuardButton } from '../guard/ui';
import { GuardStartupLoader } from '../guard/startup-loader';

export default function Startup() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'sign-in' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let current = true;
    void restoreSession().then(async account => {
      if (!current) return;
      const guard = account?.roles.includes('SECURITY_GUARD') === true;
      if (account && !guard) await endSession();
      if (current) setState(guard ? 'ready' : 'sign-in');
    }).catch(() => { if (current) setState('error'); });
    return () => { current = false; };
  }, [attempt]);
  if (state === 'ready') return <Redirect href="/guard" />;
  if (state === 'sign-in') return <Redirect href="/guard-login" />;
  if (state === 'loading') return <GuardStartupLoader />;
  return <GuardStartupLoader title="Unable to restore your session" tagline="Check your connection and try again."
    action={<View style={{ width: 260, maxWidth: '84%' }}><GuardButton label="Retry" onPress={() => { setState('loading'); setAttempt(value => value + 1); }} /></View>} />;
}
