import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { apiConfigured } from './services/api';
import { getMySocieties, hasUnsavedWork, switchSociety, type MySociety } from './services/societies';
import { gradients } from './theme';
import { Badge, Button, Frame, Glyph, Header, Icon, color, s } from './ui';

const roles = { OWNER: 'Owner', TENANT: 'Tenant', FAMILY_MEMBER: 'Family Member' };
const reasons: Record<NonNullable<MySociety['unavailableReason']>, [badge: string, text: string]> = {
  PENDING: ['Pending', 'Waiting for your society office to approve your request.'],
  NEEDS_INFORMATION: ['Needs information', 'Your society office asked for more information.'],
  SUSPENDED: ['Suspended', 'Contact your society office about this membership.'],
  SOCIETY_INACTIVE: ['Inactive', 'This society is not active on MyEgate.'],
};
const place = (item: MySociety) => [item.city, item.state].filter(Boolean).join(', ');
const home = (item: MySociety) => [item.blockName, item.flatNumber && 'Flat ' + item.flatNumber].filter(Boolean).join(' · ');

type State = { items?: MySociety[]; error?: string; loading: boolean };

export function SwitchSocietyScreen() {
  const [state, setState] = useState<State>({ loading: apiConfigured });
  const [busyId, setBusyId] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [problem, setProblem] = useState<{ id: string; text: string }>();
  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);

  const load = useCallback(async () => {
    if (!apiConfigured) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setState(current => ({ items: current.items, loading: true }));
    try {
      const { items } = await getMySocieties(request.signal);
      if (!request.signal.aborted) setState({ items, loading: false });
    } catch (error) {
      if (!request.signal.aborted) setState({ loading: false, error: error instanceof Error ? error.message : 'Could not load your societies.' });
    }
  }, []);
  useFocusEffect(useCallback(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]));

  async function change(item: MySociety, confirmed = false) {
    if (running.current) return;
    setProblem(undefined);
    if (!confirmed && hasUnsavedWork()) { setConfirmId(item.membershipId); return; }
    running.current = true;
    setConfirmId('');
    setBusyId(item.membershipId);
    try {
      await switchSociety(item);
      router.dismissTo('/home');
    } catch (error) {
      setProblem({ id: item.membershipId, text: (error instanceof Error ? error.message : 'Please try again.') });
      setBusyId('');
      void load();
    } finally { running.current = false; }
  }

  const items = state.items ?? [];
  const current = items.find(item => item.isActiveMembership);
  const available = items.filter(item => item.canSwitch && item !== current);
  const blocked = items.filter(item => !item.canSwitch);
  return <Frame header={<Header title="Switch Society" />}
    refreshControl={apiConfigured ? <RefreshControl refreshing={state.loading && Boolean(state.items)} onRefresh={() => void load()} tintColor={color.primary} /> : undefined}>
    {!apiConfigured ? <Message icon="cloud-offline-outline" title="Societies unavailable" text="Your societies will appear when MyEgate is connected." />
      : state.error ? <Message icon="cloud-offline-outline" title="Could not load your societies" text={state.error} alert>
        <Button label="Retry" icon="refresh" onPress={() => void load()} /></Message>
      : !state.items ? <View accessibilityRole="progressbar" accessibilityLabel="Loading your societies" style={w.loading}>
        <ActivityIndicator size="large" color={color.primary} /><Text style={s.body}>Loading your societies…</Text></View>
      : !items.length ? <Message icon="business-outline" title="No society yet" text="Join your society to see it here.">
        <Button label="Join a society" onPress={() => router.push('/connect-society')} /></Message>
      : <>
        {current && <>
          <Text accessibilityRole="header" style={s.section}>Current society</Text>
          <LinearGradient colors={gradients.visit} style={[s.card, w.current]} accessible accessibilityLabel={'Current society, ' + [current.societyName, place(current), home(current), roles[current.residentType]].filter(Boolean).join(', ')}>
            <Details item={current} end={<Icon name="checkmark-circle" size={26} />} />
          </LinearGradient>
        </>}
        {available.length > 0 ? <>
          <Text accessibilityRole="header" style={s.section}>{current ? 'Other societies' : 'Choose your society'}</Text>
          {available.map(item => <View key={item.membershipId} style={s.card}>
            <Details item={item} />
            {problem?.id === item.membershipId && <Text accessibilityRole="alert" style={s.error}>
              {(current ? 'You are still in ' + current.societyName + '. ' : 'Your society was not changed. ') + problem.text}</Text>}
            {confirmId === item.membershipId ? <View style={w.confirm}>
              <Text accessibilityRole="alert" style={s.body}>You have unsaved changes. Switching will discard them.</Text>
              <Button label="Switch anyway" onPress={() => void change(item, true)} />
              <Button label="Keep editing" variant="ghost" onPress={() => { setConfirmId(''); router.back(); }} />
            </View> : <SwitchButton item={item} busy={busyId === item.membershipId} disabled={Boolean(busyId)} onPress={() => void change(item)} />}
          </View>)}
        </> : current && <Text style={s.body}>This is your only approved society. Others appear here after their society office approves you.</Text>}
        {blocked.length > 0 && <>
          <Text accessibilityRole="header" style={s.section}>Not available yet</Text>
          {blocked.map(item => {
            const [badge, text] = reasons[item.unavailableReason ?? 'PENDING'];
            return <View key={item.membershipId} style={[s.card, w.blocked]}>
              <Details item={item} /><Badge status={badge} /><Text style={s.small}>{text}</Text>
            </View>;
          })}
        </>}
      </>}
  </Frame>;
}

/** Names the society for screen readers, since several cards carry the same button. */
function SwitchButton({ item, busy, disabled, onPress }: { item: MySociety; busy: boolean; disabled: boolean; onPress: () => void }) {
  return <Button label={busy ? 'Switching…' : 'Switch to ' + item.societyName + (item.isActiveSociety && item.flatNumber ? ', Flat ' + item.flatNumber : '')}
    icon={busy ? undefined : 'swap-horizontal'} variant="outline" disabled={disabled} onPress={onPress} />;
}

function Details({ item, end }: { item: MySociety; end?: ReactNode }) {
  const [broken, setBroken] = useState(false);
  return <View style={w.row}>
    {item.societyLogo?.startsWith('https://') && !broken
      ? <Image source={{ uri: item.societyLogo }} onError={() => setBroken(true)} style={w.logo} accessibilityIgnoresInvertColors />
      : <Glyph name="business-outline" size={52} />}
    <View style={w.copy}>
      <Text style={w.name}>{item.societyName}</Text>
      {place(item) ? <Text style={s.small}>{place(item)}</Text> : null}
      <Text style={w.home}>{[home(item), roles[item.residentType]].filter(Boolean).join(' · ')}</Text>
    </View>
    {end}
  </View>;
}

function Message({ icon, title, text, alert, children }: { icon: string; title: string; text: string; alert?: boolean; children?: ReactNode }) {
  return <View style={[s.card, w.message]}><Glyph name={icon} size={60} /><Text accessibilityRole="header" style={s.section}>{title}</Text>
    <Text accessibilityRole={alert ? 'alert' : undefined} style={[s.body, w.center]}>{text}</Text>{children ? <View style={w.stretch}>{children}</View> : null}</View>;
}

const w = StyleSheet.create({
  loading: { alignItems: 'center', gap: 12, paddingVertical: 60 },
  current: { borderWidth: 2, borderColor: color.primary },
  blocked: { backgroundColor: color.bg },
  row: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  logo: { width: 52, height: 52, borderRadius: 15, backgroundColor: color.tint },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 17, fontWeight: '800', color: color.ink },
  home: { fontSize: 14, fontWeight: '600', color: color.primary },
  confirm: { gap: 8 },
  message: { alignItems: 'center', paddingVertical: 34 },
  center: { textAlign: 'center' },
  stretch: { alignSelf: 'stretch' },
});
