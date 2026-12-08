import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { createContext, useContext, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { myEgateEmblem } from '../branding';
import type { Theme } from './preferences';

export type IconName = ComponentProps<typeof Ionicons>['name'];
const light = { canvas: '#F4F7FB', surface: '#FFFFFF', text: '#102744', muted: '#526783', line: '#DBE5F1', brand: '#0B315E', teal: '#007A7D', tint: '#E4F4F5' };
const dark = { canvas: '#0B192A', surface: '#142840', text: '#F1F7FF', muted: '#B3C8DF', line: '#2A4663', brand: '#BCE2FF', teal: '#77E4E1', tint: '#173E4A' };
const Palette = createContext(light);
export const useGuardPalette = () => useContext(Palette);
export const guardStyles = StyleSheet.create({
  root: { flex: 1 }, centered: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  content: { padding: 18, paddingBottom: 24, gap: 16 },
  card: { borderWidth: 1, borderRadius: 19, padding: 15, gap: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hero: { borderRadius: 23, padding: 19, gap: 9 }, heroTitle: { color: '#fff', fontSize: 26, fontWeight: '800' },
  heroBody: { color: '#BFDDEE', fontSize: 14, fontWeight: '600' },
  heading: { fontSize: 20, fontWeight: '800' }, body: { fontSize: 15, lineHeight: 21 },
  button: { minHeight: 48, borderRadius: 13, padding: 10, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderWidth: 1 },
  buttonText: { fontSize: 14, fontWeight: '800', textAlign: 'center', flexShrink: 1 },
  field: { minHeight: 48, borderWidth: 1, borderRadius: 11, padding: 11, fontSize: 16 },
  overlay: { flex: 1, backgroundColor: '#071A36B0', justifyContent: 'center', padding: 20 },
});
export function GuardTheme({ theme, children }: { theme: Theme; children: ReactNode }) {
  const system = useColorScheme();
  const palette = theme === 'dark' || (theme === 'system' && system === 'dark') ? dark : light;
  return <Palette.Provider value={palette}><SafeAreaView style={[guardStyles.root, { backgroundColor: palette.canvas }]}>{children}</SafeAreaView></Palette.Provider>;
}
export function GuardHeader({ title, action, back }: { title: string; action?: ReactNode; back?: () => void }) {
  const c = useGuardPalette();
  return <View style={[guardStyles.centered, guardStyles.row, { padding: 14, paddingHorizontal: 18, borderBottomWidth: 1, borderColor: c.line }]}>
    {back ? <GuardButton label="Back" icon="chevron-back" iconOnly onPress={back} secondary /> : <Image source={myEgateEmblem} style={{ width: 40, height: 40 }} />}
    <View style={{ flex: 1 }}><Text style={{ color: c.teal, fontSize: 12, fontWeight: '800' }}>MyEgate Guard</Text>
      <Text accessibilityRole="header" style={[guardStyles.heading, { color: c.text }]}>{title}</Text></View>{action}
  </View>;
}
export function GuardScroll({ children, refresh }: { children: ReactNode; refresh?: ReactElement }) {
  return <ScrollView style={guardStyles.root} keyboardShouldPersistTaps="handled" refreshControl={refresh}
    contentContainerStyle={[guardStyles.centered, guardStyles.content]}>{children}</ScrollView>;
}
export function GuardCard({ children }: { children: ReactNode }) {
  const c = useGuardPalette();
  return <View style={[guardStyles.card, { backgroundColor: c.surface, borderColor: c.line }]}>{children}</View>;
}
export function GuardHero({ title, copy, children }: { title: string; copy: string; children?: ReactNode }) {
  return <LinearGradient colors={['#0B315E', '#12516B']} style={guardStyles.hero}><Text style={guardStyles.heroTitle}>{title}</Text>
    <Text style={guardStyles.heroBody}>{copy}</Text>{children}</LinearGradient>;
}
export function GuardTitle({ children }: { children: ReactNode }) {
  const c = useGuardPalette();
  return <Text accessibilityRole="header" style={[guardStyles.heading, { color: c.text }]}>{children}</Text>;
}
export function GuardText({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  const c = useGuardPalette();
  return <Text style={[guardStyles.body, { color: muted ? c.muted : c.text }]}>{children}</Text>;
}
export function GuardNotice({ text, error = false }: { text: string; error?: boolean }) {
  return <Text accessibilityRole={error ? 'alert' : 'text'} accessibilityLiveRegion={error ? 'assertive' : 'polite'}
    style={[guardStyles.body, { borderRadius: 12, padding: 12, fontWeight: '700', color: error ? '#9D2028' : '#225271', backgroundColor: error ? '#FCE8E9' : '#E4F4FA' }]}>{text}</Text>;
}
export function GuardBadge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'success' | 'warning' | 'error' }) {
  const [backgroundColor, color] = { neutral: ['#DFEEF8', '#1B4E6F'], success: ['#DDF6E7', '#12613B'], warning: ['#FFF2CD', '#744500'], error: ['#FCE8E9', '#9D2028'] }[tone]!;
  return <Text style={{ alignSelf: 'flex-start', backgroundColor, color, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 5, fontSize: 12, fontWeight: '800' }}>{label}</Text>;
}
export function GuardButton({ label, onPress, icon, iconOnly, secondary = false, disabled = false, selected }: {
  label: string; onPress: () => void; icon?: IconName; iconOnly?: boolean; secondary?: boolean; disabled?: boolean; selected?: boolean;
}) {
  const c = useGuardPalette();
  const quiet = secondary && !selected;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, ...(selected !== undefined && { selected }) }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [guardStyles.button, { opacity: disabled ? .55 : pressed ? .78 : 1, backgroundColor: quiet ? c.tint : '#0B315E', borderColor: quiet ? c.line : '#32628B' }]}>
    {icon && <Ionicons name={icon} color={quiet ? c.teal : '#B1F8EF'} size={19} />}
    {!iconOnly && <Text style={[guardStyles.buttonText, { color: quiet ? c.brand : '#fff' }]}>{label}</Text>}
  </Pressable>;
}
export function GuardField({ label, ...input }: TextInputProps & { label: string }) {
  const c = useGuardPalette();
  return <View style={{ gap: 6 }}><Text style={{ color: c.text, fontWeight: '800' }}>{label}</Text>
    <TextInput {...input} accessibilityLabel={label} placeholderTextColor={c.muted}
      style={[guardStyles.field, { color: c.text, backgroundColor: c.surface, borderColor: c.line }, input.multiline && { minHeight: 95, textAlignVertical: 'top' }]} />
  </View>;
}
export function GuardLoading({ label }: { label: string }) {
  return <GuardCard><ActivityIndicator color="#007A7D" accessibilityLabel={label} /><GuardText muted>{label}</GuardText></GuardCard>;
}
export function GuardEmpty({ title, copy, icon = 'file-tray-outline' }: { title: string; copy: string; icon?: IconName }) {
  const c = useGuardPalette();
  return <GuardCard><Ionicons name={icon} size={30} color={c.teal} /><GuardTitle>{title}</GuardTitle><GuardText muted>{copy}</GuardText></GuardCard>;
}
export function GuardConfirm({ title, copy, confirm, cancel = 'Cancel', onCancel, onConfirm }: {
  title: string; copy: string; confirm: string; cancel?: string; onCancel: () => void; onConfirm: () => void;
}) {
  return <Modal transparent visible onRequestClose={onCancel}><View style={guardStyles.overlay} accessibilityViewIsModal>
    <View style={guardStyles.centered}><GuardCard><GuardTitle>{title}</GuardTitle><GuardText>{copy}</GuardText>
      <View style={guardStyles.wrap}><GuardButton label={cancel} secondary onPress={onCancel} /><GuardButton label={confirm} onPress={onConfirm} /></View>
    </GuardCard></View>
  </View></Modal>;
}
