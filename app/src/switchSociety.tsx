import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { CardLink, Confirm } from './components/household';
import { apiConfigured } from './services/api';
import { onboarding } from './services/onboarding';
import { getMySocieties, hasUnsavedWork, switchSociety, type MySociety } from './services/societies';
import { gradients } from './theme';
import { Badge, Button, Frame, Glyph, Header, Row, color, s } from './ui';

const roles = { OWNER: 'Owner', TENANT: 'Tenant', FAMILY_MEMBER: 'Family Member' };
const reasons: Record<NonNullable<MySociety['unavailableReason']>, [badge: string, text: string]> = {
  PENDING: ['Pending', 'Waiting for your society office to approve your request.'],
  NEEDS_INFORMATION: ['Needs information', 'Your society office asked for more information.'],
  SUSPENDED: ['Suspended', 'Contact your society office about this membership.'],
  SOCIETY_INACTIVE: ['Inactive', 'This society is not active on MyEgate.'],
};
const place = (item: MySociety) => [item.city, item.state].filter(Boolean).join(', ');
const home = (item: MySociety) => [item.blockName, item.flatNumber && 'Flat ' + item.flatNumber].filter(Boolean).join(' · ');

type Declined = Awaited<ReturnType<typeof onboarding.myRequests>>['items'];
type State = { items?: MySociety[]; declined?: Declined; error?: string; loading: boolean };

export function SwitchSocietyScreen() {
  const [state, setState] = useState<State>({ loading: apiConfigured });
  const [target, setTarget] = useState<MySociety>();
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!apiConfigured) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setState(current => ({ items: current.items, declined: current.declined, loading: true }));
    try {
      // Declined requests are extra: the societies are shown without them when they cannot be loaded.
      const [{ items }, requests] = await Promise.all([getMySocieties(request.signal), onboarding.myRequests(request.signal).catch(() => ({ items: [] }))]);
      if (!request.signal.aborted) setState({ items, declined: requests.items.filter(row => row.status === 'REJECTED'), loading: false });
    } catch (error) {
      if (!request.signal.aborted) setState({ loading: false, error: error instanceof Error ? error.message : 'Could not load your societies.' });
    }
  }, []);
  useFocusEffect(useCallback(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]));

  async function change(item: MySociety) {
    try { await switchSociety(item); } catch (error) { void load(); throw error; }
    router.dismissTo('/home');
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
            <Details item={current} />
            <View style={w.badges}><Badge status="Current Society" /><Badge status="Approved" /></View>
          </LinearGradient>
        </>}
        {available.length > 0 ? <>
          <Text accessibilityRole="header" style={s.section}>{current ? 'Other societies' : 'Choose your society'}</Text>
          {available.map(item => <View key={item.membershipId} style={s.card}>
            <Details item={item} />
            <View style={w.badges}><Badge status="Approved" /></View>
            <SwitchButton item={item} onPress={() => setTarget(item)} />
          </View>)}
        </> : current && <Text style={s.body}>This is your only approved society. Others appear here after their society office approves you.</Text>}
        {blocked.length > 0 && <>
          <Text accessibilityRole="header" style={s.section}>Not available yet</Text>
          {blocked.map(item => {
            const [badge, text] = reasons[item.unavailableReason ?? 'PENDING'];
            const content = <><Details item={item} /><Badge status={badge} /><Text style={s.small}>{text}</Text></>;
            // Only a request has a status to follow.
            return item.membershipStatus === 'PENDING' || item.membershipStatus === 'NEEDS_INFORMATION'
              ? <CardLink key={item.membershipId} label={[item.societyName, home(item), badge, 'View request'].filter(Boolean).join(', ')} onPress={() => router.push(`/society-request/${item.membershipId}`)}>
                {content}<Text style={s.link}>{item.membershipStatus === 'PENDING' ? 'View request' : 'Reply to the society office'}</Text></CardLink>
              : <View key={item.membershipId} style={[s.card, w.blocked]}>{content}</View>;
          })}
        </>}
        {Boolean(state.declined?.length) && <>
          <Text accessibilityRole="header" style={s.section}>Not approved</Text>
          {state.declined!.map(row => <Row key={row.id} icon="close-circle-outline" tint="#b63243" title={[row.society.name, row.flat?.formattedNumber].filter(Boolean).join(' · ')}
            subtitle={row.decisionReason ?? 'Your request was not approved'} onPress={() => router.push(`/society-request/${row.id}`)} />)}
        </>}
        {items.some(item => item.canSwitch) && <Row icon="add-circle-outline" title="Add Society" subtitle="Ask to join another society with your registered mobile number" onPress={() => router.push('/add-society')} />}
      </>}
    {target && <Confirm title={'Switch to ' + target.societyName + '?'} action="Switch Society" danger={false} run={() => change(target)} onClose={() => setTarget(undefined)}
      text={'MyEgate will show ' + [target.societyName, home(target)].filter(Boolean).join(', ') + ' instead' + (current ? ' of ' + current.societyName : '') + '.' + (hasUnsavedWork() ? ' You have unsaved changes; switching will discard them.' : '')} />}
  </Frame>;
}

/** Names the society for screen readers, since several cards carry the same button. */
function SwitchButton({ item, onPress }: { item: MySociety; onPress: () => void }) {
  return <Button label={'Switch to ' + item.societyName + (item.isActiveSociety && item.flatNumber ? ', Flat ' + item.flatNumber : '')}
    icon="swap-horizontal" variant="outline" onPress={onPress} />;
}

function Details({ item }: { item: MySociety }) {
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
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  message: { alignItems: 'center', paddingVertical: 34 },
  center: { textAlign: 'center' },
  stretch: { alignSelf: 'stretch' },
});
