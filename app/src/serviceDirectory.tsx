import * as Linking from 'expo-linking';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Skeleton } from './components/community';
import { InitialAvatar } from './components/InitialAvatar';
import { ApiError, apiConfigured } from './services/api';
import { getSocietyServices, type ServicePage, type ServiceProvider } from './services/societyServices';
import { Button, Field, Frame, Glyph, Header, Icon, IconButton, color, s } from './ui';

/** Category icon keys from the server. Categories added later without an entry here use the generic icon. */
const looks: Record<string, [icon: string, tint: string, background: string]> = {
  plumbing: ['water-outline', '#0052E0', '#E8F2FF'], 'ac-installation': ['snow-outline', '#0B6E99', '#E2F5FC'], 'ac-repair': ['thermometer-outline', '#0B6E99', '#E2F5FC'],
  painting: ['color-palette-outline', '#7850BA', '#F1ECFF'], carpenter: ['hammer-outline', '#A34E07', '#FFF2DB'], electrician: ['flash-outline', '#9A6200', '#FFF6D9'],
  cleaning: ['sparkles-outline', '#087754', '#E4F7EE'], 'pest-control': ['bug-outline', '#B42335', '#FFF0F1'], 'appliance-repair': ['build-outline', '#5338E8', '#EEF0FF'],
  'ro-water-purifier': ['beaker-outline', '#0052E0', '#E8F2FF'], 'internet-broadband': ['wifi-outline', '#5338E8', '#EEF0FF'],
};
const look = (icon?: string) => (icon && Object.hasOwn(looks, icon) ? looks[icon] : undefined) ?? ['grid-outline', '#53647D', '#EDF1F8'] as const;

type State = { data?: ServicePage; error?: string; code?: string; loading: boolean; more?: boolean; moreError?: string };

export function ServiceDirectory() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [state, setState] = useState<State>({ loading: apiConfigured });
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    if (!apiConfigured) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setState(current => ({ data: current.data, loading: true }));
    try {
      const data = await getSocietyServices({ page: 1, categoryId, search: query }, request.signal);
      if (!request.signal.aborted) setState({ data, loading: false });
    } catch (error) {
      if (request.signal.aborted) return;
      setState({ loading: false, error: error instanceof Error ? error.message : 'Services are unavailable.', code: error instanceof ApiError ? error.code : undefined });
    }
  }, [categoryId, query]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]));

  async function loadMore() {
    if (!state.data || state.loading || state.more) return;
    const previous = state.data;
    const request = new AbortController();
    controller.current = request;
    setState(current => ({ ...current, more: true, moreError: undefined }));
    try {
      const next = await getSocietyServices({ page: previous.pagination.page + 1, categoryId, search: query }, request.signal);
      if (request.signal.aborted) return;
      const seen = new Set(previous.items.map(item => item.id));
      setState({ loading: false, data: { ...next, items: [...previous.items, ...next.items.filter(item => !seen.has(item.id))] } });
    } catch (error) {
      if (!request.signal.aborted) setState(current => ({ ...current, more: false, moreError: error instanceof Error ? error.message : 'Could not load more.' }));
    }
  }

  async function open(url: string, problem: string) {
    setNotice('');
    try { await Linking.openURL(url); } catch { setNotice(problem); }
  }

  const { data } = state;
  const filtered = Boolean(query || categoryId);
  const groups: { id: string; name: string; icon?: string; items: ServiceProvider[] }[] = [];
  for (const item of data?.items ?? []) {
    const id = item.category?.id ?? '';
    const last = groups.at(-1);
    if (last?.id === id) last.items.push(item);
    else groups.push({ id, name: item.category?.name ?? 'Other Services', icon: item.category?.icon, items: [item] });
  }
  const membership = state.code === 'MEMBERSHIP_REQUIRED' || state.code === 'SELECT_MEMBERSHIP';

  return <Frame header={<Header title="Services" caption={data?.society.name ?? 'Useful contacts'} />}
    refreshControl={apiConfigured ? <RefreshControl refreshing={state.loading && Boolean(data)} onRefresh={() => void load()} tintColor={color.primary} /> : undefined}>
    <Field placeholder="Search provider or service" value={search} onChangeText={setSearch} maxLength={60} autoCorrect={false} returnKeyType="search"
      prefix={<View style={d.searchIcon}><Icon name="search" size={18} tint={color.muted} /></View>}
      action={search ? <IconButton name="close-circle" label="Clear search" onPress={() => { setSearch(''); setQuery(''); }} /> : undefined} />
    {data && data.categories.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={d.chipScroller} contentContainerStyle={d.chips}>
      {[{ id: '', name: 'All', icon: undefined as string | undefined, count: data.categories.reduce((sum, item) => sum + item.count, 0) }, ...data.categories].map(item => {
        const selected = item.id === categoryId;
        return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.name + ', ' + item.count} accessibilityState={{ selected }}
          onPress={() => setCategoryId(item.id)} style={[d.chip, selected && d.chipSelected]}>
          {item.id ? <Icon name={look(item.icon)[0]} size={16} tint={selected ? '#fff' : look(item.icon)[1]} /> : null}
          <Text style={[d.chipText, selected && d.chipTextSelected]}>{item.name}</Text>
        </Pressable>;
      })}
    </ScrollView>}
    {notice ? <Text accessibilityRole="alert" style={s.error}>{notice}</Text> : null}

    {!apiConfigured ? <Message icon="cloud-offline-outline" title="Services unavailable" text="Service contacts will appear when your society is connected." />
      : state.error ? <Message icon={membership ? 'home-outline' : 'cloud-offline-outline'} alert title={membership ? 'Select your home' : 'Could not load services'} text={state.error}>
        {membership ? <Button label="Go to Home" onPress={() => router.replace('/home')} /> : <Button label="Retry" icon="refresh" onPress={() => void load()} />}
      </Message>
      : !data ? <Skeleton label="Loading services" />
      : !data.items.length ? filtered
        ? <Message icon="search-outline" title="No matching services" text="Try another name or category.">
          <Button label="Clear filters" variant="outline" onPress={() => { setSearch(''); setQuery(''); setCategoryId(''); }} /></Message>
        : <Message icon="people-outline" title="No services added yet" text="Your society office has not added any service providers. Plumbers, electricians and other useful contacts will appear here." />
      : <View style={[d.list, state.loading && d.stale]}>
        {groups.map(group => <View key={group.id} style={d.group}>
          <View style={d.groupHead}><Glyph name={look(group.icon)[0]} tint={look(group.icon)[1]} background={look(group.icon)[2]} size={34} />
            <Text accessibilityRole="header" style={s.section}>{group.name}</Text></View>
          {group.items.map(item => <ProviderCard key={item.id} item={item} open={open} />)}
        </View>)}
        {state.moreError ? <Text accessibilityRole="alert" style={s.error}>{state.moreError}</Text> : null}
        {data.pagination.hasMore && <Button label={state.more ? 'Loading…' : 'Show more'} variant="outline" disabled={Boolean(state.more)} onPress={() => void loadMore()} />}
      </View>}
  </Frame>;
}

function ProviderCard({ item, open }: { item: ServiceProvider; open: (url: string, problem: string) => Promise<void> }) {
  const call = (number: string) => void open('tel:' + number, 'This device cannot make calls. Dial ' + number + '.');
  return <View style={s.card}>
    <View style={d.head}><InitialAvatar name={item.providerName} /><View style={s.grow}><Text style={d.name}>{item.providerName}</Text><Text style={s.body}>{item.serviceName}</Text></View></View>
    {item.description ? <Text style={d.description}>{item.description}</Text> : null}
    {item.availableTiming ? <Fact icon="time-outline" text={item.availableTiming} /> : null}
    {item.address ? <Fact icon="location-outline" text={item.address} /> : null}
    <Fact icon="call-outline" text={item.primaryContact} />
    {item.alternateContact ? <Pressable accessibilityRole="button" accessibilityLabel={'Call alternate number of ' + item.providerName + ', ' + item.alternateContact}
      onPress={() => call(item.alternateContact!)} style={({ pressed }) => [d.alternate, pressed && d.pressed]}>
      <Icon name="call-outline" size={16} /><Text style={[s.grow, d.factText]}>{item.alternateContact}</Text><Text style={s.link}>Call alternate</Text>
    </Pressable> : null}
    <View style={d.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={'Call ' + item.providerName} onPress={() => call(item.primaryContact)} style={({ pressed }) => [d.action, d.call, pressed && d.pressed]}>
        <Icon name="call" size={18} tint="#fff" /><Text style={d.callText}>Call</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={'Message ' + item.providerName} style={({ pressed }) => [d.action, pressed && d.pressed]}
        onPress={() => void open('sms:' + item.primaryContact, 'This device cannot send messages.')}>
        <Icon name="chatbubble-ellipses-outline" size={18} /><Text style={s.link}>Message</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={'WhatsApp ' + item.providerName} style={({ pressed }) => [d.action, d.square, pressed && d.pressed]}
        onPress={() => void open('https://wa.me/' + item.primaryContact.replace(/\D/g, ''), 'WhatsApp could not be opened.')}>
        <Icon name="logo-whatsapp" size={20} tint="#08723E" /></Pressable>
    </View>
  </View>;
}

function Fact({ icon, text }: { icon: string; text: string }) {
  return <View style={d.fact}><Icon name={icon} size={16} tint={color.muted} /><Text selectable style={[s.grow, d.factText]}>{text}</Text></View>;
}

function Message({ icon, title, text, alert, children }: { icon: string; title: string; text: string; alert?: boolean; children?: React.ReactNode }) {
  return <View style={[s.card, d.message]}><Glyph name={icon} size={60} /><Text accessibilityRole="header" style={s.section}>{title}</Text>
    <Text accessibilityRole={alert ? 'alert' : undefined} style={[s.body, d.center]}>{text}</Text>{children ? <View style={d.stretch}>{children}</View> : null}</View>;
}

const d = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  searchIcon: { paddingLeft: 13 },
  chipScroller: { flexGrow: 0, marginHorizontal: -20 },
  chips: { gap: 8, paddingHorizontal: 20 },
  chip: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 15, borderRadius: 22, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper },
  chipSelected: { backgroundColor: color.primary, borderColor: color.primary },
  chipText: { fontSize: 13, fontWeight: '700', color: color.ink },
  chipTextSelected: { color: '#fff' },
  loading: { alignItems: 'center', gap: 12, paddingVertical: 60 },
  list: { gap: 22 },
  stale: { opacity: 0.6 },
  group: { gap: 10 },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 17, fontWeight: '800', color: color.ink },
  description: { fontSize: 14, lineHeight: 20, color: color.ink },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  factText: { fontSize: 14, color: color.ink },
  alternate: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 9 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  action: { flex: 1, minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 23, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper },
  call: { backgroundColor: color.primary, borderColor: color.primary },
  callText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  square: { flex: 0, flexBasis: 46, width: 46 },
  pressed: { opacity: 0.65 },
  message: { alignItems: 'center', paddingVertical: 34 },
  center: { textAlign: 'center' },
  stretch: { alignSelf: 'stretch' },
});
