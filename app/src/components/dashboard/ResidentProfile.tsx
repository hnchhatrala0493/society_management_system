import { router } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { apiRequest, endSession } from '../../services/api';
import { useUnsavedWork } from '../../services/societies';
import { Button, Field, Frame, Header, s } from '../../ui';

type Profile = { fullName: string | null; mobileNumber: string; email: string | null; profileCompleted: boolean };
export function ResidentProfile({ children }: { children?: ReactNode }) {
  const [profile, setProfile] = useState<Profile>();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Profile>('/profile', { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      setProfile(data);
      setName(data.fullName ?? '');
      setEmail(data.email ?? '');
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [attempt]);

  useUnsavedWork(Boolean(profile) && (name !== (profile?.fullName ?? '') || email !== (profile?.email ?? '')));

  async function save() {
    setBusy(true);
    setError('');
    try {
      await apiRequest('/profile', { method: 'PATCH', body: JSON.stringify({ fullName: name.trim(), email: email.trim() || null }) });
      router.replace('/home');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save your profile.'); }
    finally { setBusy(false); }
  }
  return <Frame screen="/profile" header={<Header title={profile?.profileCompleted === false ? 'Complete Profile' : 'Profile'} back={false} />}>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    {profile ? <>
      <Text style={s.body}>{profile.mobileNumber}</Text>
      <Field label="Full Name" maxLength={100} value={name} onChangeText={setName} />
      <Field label="Email Address" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
      <Button label={busy ? 'Saving…' : 'Save Profile'} disabled={busy || !name.trim()} onPress={() => void save()} />
    </> : error ? <Button label="Retry" onPress={() => { setError(''); setAttempt(value => value + 1); }} /> : <Text style={s.body}>Loading profile…</Text>}
    {children}
    <Button label="Log Out" variant="danger" onPress={() => {
      void endSession().catch(() => {}).finally(() => router.dismissTo('/login'));
    }} />
  </Frame>;
}
