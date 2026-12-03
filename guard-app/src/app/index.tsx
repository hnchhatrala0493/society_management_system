import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { endSession, restoreSession } from '../services/api';
import { GuardButton, GuardHeader, GuardHero, GuardLoading, GuardNotice, GuardScroll, GuardTheme } from '../guard/ui';

export default function Startup() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'sign-in' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let current = true;
    void restoreSession().then(async account => {
      if (!current) return;
      if (account && !account.user.roles.includes('SECURITY_GUARD')) await endSession();
      if (current) setState(account?.user.roles.includes('SECURITY_GUARD') ? 'ready' : 'sign-in');
    }).catch(() => { if (current) setState('error'); });
    return () => { current = false; };
  }, [attempt]);
  if (state === 'ready') return <Redirect href="/guard" />;
  if (state === 'sign-in') return <Redirect href="/guard-login" />;
  return <GuardTheme theme="system"><GuardHeader title="Guard workspace" /><GuardScroll>
    <GuardHero title="MyEgate Guard" copy="Smart Security. Seamless Access." />
    {state === 'loading' ? <GuardLoading label="Checking your guard session" /> : <>
      <GuardNotice text="The guard session could not be restored. Check your connection and try again." error />
      <GuardButton label="Retry" onPress={() => { setState('loading'); setAttempt(value => value + 1); }} />
    </>}
  </GuardScroll></GuardTheme>;
}
