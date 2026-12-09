import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Failed, Problem, Screen, Skeleton } from './components/community';
import { Confirm, LoadMore, usePages } from './components/household';
import { ApiError, apiConfigured } from './services/api';
import {
  display, getSettings, getSettingsHistory, grouped, isDirty, readDraft, saveCategory, toDraft, type Category, type Draft, type Field as SettingField, type Settings,
} from './services/societySettings';
import { useUnsavedWork } from './services/societies';
import { Button, Field, Frame, Header, Icon, Row, color, s } from './ui';
import { Notice, message, useLoad, when } from './visitorScreens';

/* Settings of the active society. Only its Society Admins get an answer from the server; everybody else sees AdminOnly.
 * Nothing is cached: each screen reads the active society's settings, and a society switch remounts the screens (ResidentOnly). */

const icons: Record<string, string> = {
  business: 'business-outline', receipt: 'receipt-outline', people: 'people-outline', car: 'car-outline', parking: 'trail-sign-outline', fitness: 'fitness-outline',
  calendar: 'calendar-outline', notifications: 'notifications-outline', megaphone: 'megaphone-outline', shield: 'shield-checkmark-outline',
};
const denied = (error: unknown) => error instanceof ApiError && error.status === 403;
const back = () => router.canGoBack() ? router.back() : router.replace('/resident/settings');
const home = () => router.canGoBack() ? router.back() : router.replace('/profile');

const loadSettings = async (signal: AbortSignal): Promise<Settings | 'DENIED'> => {
  try { return await getSettings(signal); } catch (error) { if (denied(error)) return 'DENIED'; throw error; }
};
const AdminOnly = () => <Notice icon="lock-closed-outline" title="Society Admins only" text="Only a Society Admin of your active society can see or change its settings.">
  <Button label="Go to Home" variant="outline" onPress={() => router.replace('/home')} /></Notice>;

export function SettingsList() {
  const { data, error, busy, reload } = useLoad(loadSettings);
  const settings = data === 'DENIED' ? undefined : data;
  return <Screen title="Society Settings" caption={settings?.society.name} back={home} state={{ error, ready: data !== undefined, refreshing: busy && data !== undefined }} loading="Loading society settings" reload={() => void reload()}>
    {data === 'DENIED' ? <AdminOnly /> : settings && <>
      <Text style={s.body}>These settings apply to {settings.society.name} only.</Text>
      {settings.categories.length ? settings.categories.map(category => <Row key={category.key} icon={icons[category.icon] ?? 'settings-outline'} title={category.title} subtitle={category.description}
        onPress={() => router.push({ pathname: '/resident/settings/[category]', params: { category: category.path } })} />) : <Notice icon="settings-outline" title="No settings available" text="Your society has no settings yet." />}
      <Row icon="time-outline" title="Change history" subtitle="Who changed what, and when" onPress={() => router.push('/resident/settings/history')} />
      <Text style={s.body}>Maintenance mode of the Resident App and Guard App is switched in the MyEgate Admin Web.</Text>
    </>}
  </Screen>;
}

export function SettingsCategory() {
  const { category: path } = useLocalSearchParams<{ category: string }>();
  const { data, error, reload } = useLoad(loadSettings);
  const settings = data === 'DENIED' ? undefined : data;
  const category = settings?.categories.find(item => item.path === path);
  if (settings && category) return <CategoryForm key={settings.society.id + category.key} category={category} settings={settings} reload={() => void reload(true)} />;
  return <Frame header={<Header title="Society Settings" onBack={back} />}>
    {!apiConfigured ? <Notice icon="cloud-offline-outline" title="Society Settings unavailable" text="This will appear when MyEgate is connected." />
      : data === 'DENIED' ? <AdminOnly /> : error ? <Failed title="Could not load" text={error} retry={() => void reload()} />
      : settings ? <Notice icon="settings-outline" title="Not found" text="There is no such setting." /> : <Skeleton label="Loading settings" />}
  </Frame>;
}

function CategoryForm({ category, settings, reload }: { category: Category; settings: Settings; reload: () => void }) {
  // The version being edited. A newer one read in the background replaces it only while nothing is being edited.
  const [read, setRead] = useState(category);
  const [seen, setSeen] = useState(category);
  const [draft, setDraft] = useState(() => toDraft(category));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ text: string; stale?: boolean }>();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ask, setAsk] = useState<'leave' | string>();
  const [lost, setLost] = useState(false);
  const dirty = isDirty(read, draft);
  useUnsavedWork(dirty);
  if (category !== seen && !dirty && !saving) { setSeen(category); setRead(category); setDraft(toDraft(category)); }

  useEffect(() => {
    if (!dirty && !saving) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { if (!saving) setAsk('leave'); return true; });
    return () => listener.remove();
  }, [dirty, saving]);

  const reset = () => { setDraft(toDraft(read)); setErrors({}); setProblem(undefined); };
  function change(key: string, value: Draft[string]) {
    setSaved(false);
    setDraft(current => ({ ...current, [key]: value }));
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([other]) => other !== key)));
  }
  async function send() {
    setSaving(true);
    setProblem(undefined);
    try {
      const next = await saveCategory(read, readDraft(read, draft).values);
      setRead(next);
      setDraft(toDraft(next));
      setSaved(true);
      reload();
    } catch (error) {
      if (denied(error)) { setLost(true); return; }
      setProblem({ text: error instanceof ApiError && error.message === 'Invalid request' ? 'Some values were not accepted. Check them and try again.' : message(error, 'Could not save. Please try again.'),
        stale: error instanceof ApiError && error.code === 'SETTINGS_CHANGED' });
    } finally { setSaving(false); }
  }
  function save() {
    if (saving || !dirty) return;
    setSaved(false);
    const result = readDraft(read, draft);
    setErrors(result.errors);
    if (Object.keys(result.errors).length) { setProblem({ text: 'Correct the marked fields to save.' }); return; }
    setProblem(undefined);
    if (result.warnings.length) setAsk(result.warnings.map(item => item.label + ': ' + item.text).join('\n\n')); else void send();
  }
  if (lost) return <Frame header={<Header title="Society Settings" onBack={back} />}><AdminOnly /></Frame>;
  return <Frame header={<Header title={read.title} caption={settings.society.name} onBack={() => { if (saving) return; if (dirty) setAsk('leave'); else back(); }} />} footer={<>
    <Problem text={problem?.text ?? ''} />
    {problem?.stale && <Button label="Load the Latest" variant="ghost" icon="refresh" onPress={() => { reset(); reload(); }} />}
    {saved && !dirty && <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={c.saved}><Icon name="checkmark-circle" size={20} tint={color.success} /><Text style={s.label}>Settings saved</Text></View>}
    <View style={c.pair}><View style={s.grow}><Button label="Cancel" variant="outline" disabled={!dirty || saving} onPress={reset} /></View>
      <View style={s.grow}><Button label={saving ? 'Saving…' : 'Save'} disabled={!dirty || saving} onPress={save} /></View></View>
  </>}>
    <Stack.Screen options={{ gestureEnabled: !dirty && !saving }} />
    <Text style={s.body}>{read.description}</Text>
    {grouped(read.fields).map((group, index) => <View key={group.title ?? index} style={s.card} pointerEvents={saving ? 'none' : 'auto'}>
      {group.title && <Text accessibilityRole="header" style={s.section}>{group.title}</Text>}
      {group.fields.map(field => <Input key={field.key} field={field} value={draft[field.key]} error={errors[field.key]} currency={settings.currency} onChange={value => change(field.key, value)} />)}
    </View>)}
    {read.updatedAt && <Text style={s.small}>Last changed {when(read.updatedAt)}{read.updatedBy ? ' by ' + read.updatedBy : ''}</Text>}
    {ask === 'leave' ? <Confirm title="Discard changes?" text="Your unsaved changes will be lost." action="Discard Changes" run={async () => { reset(); back(); }} onClose={() => setAsk(undefined)} />
      : ask ? <Confirm title="Save these changes?" text={ask} action="Save Changes" danger={false} run={async () => { void send(); }} onClose={() => setAsk(undefined)} /> : null}
  </Frame>;
}

function Input({ field, value, error, currency, onChange }: { field: SettingField; value: Draft[string] | undefined; error?: string; currency: string; onChange: (value: Draft[string]) => void }) {
  const help = field.locked ? 'Switched off by MyEgate for your society.' : field.help;
  const notes = <>{help ? <Text style={s.small}>{help}</Text> : null}<Problem text={error ?? ''} /></>;
  if (field.type === 'boolean') return <View style={c.switch}><View style={s.grow}><Text style={s.label}>{field.label}</Text>{notes}</View>
    <Switch accessibilityLabel={field.label} disabled={field.locked} value={value === true} onValueChange={onChange} trackColor={{ true: color.primary, false: '#8493AB' }} thumbColor="#FFFFFF" /></View>;
  if (field.type === 'select' || field.type === 'choices') {
    const many = field.type === 'choices';
    const chosen = Array.isArray(value) ? value : [String(value ?? '')];
    const press = (code: string) => onChange(!many ? code : chosen.includes(code) ? chosen.filter(item => item !== code) : [...chosen, code]);
    return <View style={s.field}><Text style={s.label}>{field.label}</Text>{notes}
      <View accessibilityRole={many ? undefined : 'radiogroup'} accessibilityLabel={field.label} style={c.options}>{field.options?.map(([code, label]) => { const checked = chosen.includes(code); return <Pressable key={code} disabled={field.locked}
        accessibilityRole={many ? 'checkbox' : 'radio'} accessibilityLabel={label} accessibilityState={{ checked }} onPress={() => press(code)} style={[c.option, checked && s.selected]}>
        <Icon name={many ? checked ? 'checkbox' : 'square-outline' : checked ? 'radio-button-on' : 'radio-button-off'} size={19} tint={checked ? color.primary : color.muted} /><Text style={s.label}>{label}</Text></Pressable>; })}</View></View>;
  }
  const area = field.type === 'multiline' || field.type === 'list';
  return <View style={s.field}><Field label={field.label + (field.type === 'money' ? ' (' + currency + ')' : '')} value={String(value ?? '')} onChangeText={onChange} editable={!field.locked} multiline={area}
    placeholder={field.type === 'date' ? 'YYYY-MM-DD' : field.type === 'integer' && field.optional ? 'Not set' : undefined}
    keyboardType={field.type === 'integer' ? 'number-pad' : field.type === 'money' ? 'decimal-pad' : field.type === 'phone' ? 'phone-pad' : field.type === 'email' ? 'email-address' : field.type === 'url' ? 'url' : 'default'}
    autoCapitalize={field.type === 'email' || field.type === 'url' ? 'none' : 'sentences'} />{notes}</View>;
}

type HistoryPage = Awaited<ReturnType<typeof getSettingsHistory>> & { currency: string; denied?: boolean };
export function SettingsHistory() {
  const load = useCallback(async (page: number, signal?: AbortSignal): Promise<HistoryPage> => {
    try {
      const [history, settings] = await Promise.all([getSettingsHistory(page, signal), getSettings(signal)]);
      return { ...history, currency: settings.currency };
    } catch (error) {
      if (denied(error)) return { items: [], pagination: { page: 1, limit: 20, total: 0, hasMore: false }, currency: 'INR', denied: true };
      throw error;
    }
  }, []);
  const pages = usePages<HistoryPage['items'][number], HistoryPage>('history', load);
  return <Screen title="Change History" back={back} state={{ error: pages.error, ready: Boolean(pages.first), refreshing: pages.refreshing }} loading="Loading change history" reload={pages.reload}>
    {pages.first?.denied ? <AdminOnly /> : <>
      {!pages.items.length && <Notice icon="time-outline" title="No changes yet" text="Saved changes will be listed here." />}
      {pages.items.map(item => <View key={item.id} style={s.card}>
        <View><Text style={s.section}>{item.title}</Text><Text style={s.small}>{item.updatedBy ?? 'Unknown'} · {item.source === 'ADMIN_WEB' ? 'Admin Web' : 'Resident App'} · {when(item.at)}</Text></View>
        {item.changes.map(change => <View key={change.field}><Text style={s.label}>{change.label}</Text>
          <Text style={s.body}>{display(change, change.from, pages.first?.currency ?? 'INR')} → {display(change, change.to, pages.first?.currency ?? 'INR')}</Text></View>)}
      </View>)}
      <LoadMore pages={pages} />
    </>}
  </Screen>;
}

const c = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 10 },
  saved: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 4 },
  switch: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 },
  options: { gap: 8 },
  option: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 13, borderRadius: 12, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper },
});
