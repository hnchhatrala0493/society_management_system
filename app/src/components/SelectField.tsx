import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Problem, useLoad } from '../onboarding/join';
import { Field, Icon, IconButton, Row, color, s } from '../ui';
import { matching, type Option } from '../utils/addSociety';

export type OptionPage = { items: Option[]; total: number };
const none: OptionPage = { items: [], total: 0 };

/**
 * A searchable dropdown whose options come from the server. `parent` identifies what they depend on: null while that is not
 * chosen yet, which disables the field. A list longer than one page is searched on the server.
 */
export function SelectField({ label, placeholder, waiting, empty, icon, parent, value, load, onChange, disabled = false }: {
  label: string; placeholder: string; waiting: string; empty: string; icon: string; parent: string | null; value?: Option;
  load: (search: string, signal: AbortSignal) => Promise<OptionPage>; onChange: (option: Option) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  useEffect(() => { const timer = setTimeout(() => setTyped(search.trim()), 350); return () => clearTimeout(timer); }, [search]);
  const insets = useSafeAreaInsets();
  const all = useLoad(signal => parent === null ? Promise.resolve(none) : load('', signal), [parent]);
  const remote = parent !== null && all.data && all.data.total > all.data.items.length && typed.length >= 2 ? typed : '';
  const found = useLoad(signal => remote ? load(remote, signal) : Promise.resolve(none), [parent, remote]);
  const list = remote ? found : all;
  const items = remote ? found.data?.items ?? [] : matching(all.data?.items ?? [], search);
  const loading = parent !== null && all.busy;
  const nothing = parent !== null && !all.busy && !all.error && !all.data?.items.length;
  const unavailable = disabled || parent === null || loading || Boolean(all.error) || nothing;
  const close = () => { setOpen(false); setSearch(''); };
  const text = value?.label ?? (parent === null ? waiting : loading ? 'Loading…' : placeholder);

  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label + ': ' + text} accessibilityState={{ disabled: unavailable, busy: loading, expanded: open }} disabled={unavailable}
      onPress={() => setOpen(true)} style={[s.inputBox, f.box, unavailable && f.off]}>
      <Icon name={icon} size={18} tint={value ? color.primary : color.muted} />
      <Text numberOfLines={1} style={[f.text, !value && { color: color.muted }]}>{text}</Text>
      {loading ? <ActivityIndicator size="small" color={color.primary} /> : <Icon name="chevron-down" size={18} tint={color.muted} />}
    </Pressable>
    {parent !== null && <Problem text={all.error} onRetry={all.reload} />}
    {nothing && <Text accessibilityRole="alert" style={s.small}>{empty}</Text>}
    <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={f.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close the list" onPress={close} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={[f.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={s.between}><Text accessibilityRole="header" style={[s.section, s.grow]}>{label}</Text><IconButton name="close" label="Close" onPress={close} /></View>
          <Field placeholder={'Search ' + label.toLowerCase()} value={search} onChangeText={setSearch} autoCorrect={false} maxLength={60} prefix={<View style={f.prefix}><Icon name="search" size={18} tint={color.muted} /></View>} />
          <FlatList data={list.busy || list.error ? [] : items} keyExtractor={item => item.id} keyboardShouldPersistTaps="handled" style={f.list} contentContainerStyle={f.items}
            renderItem={({ item }) => <Row icon={icon} title={item.label} subtitle={item.detail} selected={item.id === value?.id} onPress={() => { onChange(item); close(); }} />}
            ListEmptyComponent={list.busy ? <ActivityIndicator color={color.primary} style={f.wait} accessibilityLabel="Loading" />
              : list.error ? <Problem text={list.error} onRetry={list.reload} /> : <Text style={[s.body, f.wait]}>Nothing matches your search.</Text>} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </View>;
}

const f = StyleSheet.create({
  box: { paddingHorizontal: 13, gap: 10 },
  off: { backgroundColor: color.bg },
  text: { flex: 1, fontSize: 15, color: color.ink },
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(8, 21, 56, 0.45)' },
  sheet: { width: '100%', maxWidth: 520, height: '78%', alignSelf: 'center', backgroundColor: color.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 12, gap: 12 },
  prefix: { paddingLeft: 12 },
  list: { flex: 1 },
  items: { gap: 10, paddingBottom: 12 },
  wait: { textAlign: 'center', paddingVertical: 28 },
});
