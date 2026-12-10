import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { color, gradients, radius, shadow, spacing, type } from './theme';
export { color };

export function Icon({ name, size = 22, tint = color.primary }) {
  return <Ionicons name={name} size={size} color={tint} />;
}

export function Glyph({ name, tint = color.primary, background = color.tint, size = 46 }) {
  return <View style={[s.glyph, { width: size, height: size, borderRadius: size * 0.28, backgroundColor: background }]}><Icon name={name} size={size * 0.48} tint={tint} /></View>;
}

export function Button({ label, onPress, variant = 'primary', icon = /** @type {string | undefined} */ (undefined), disabled = false }) {
  const tint = variant === 'primary' ? color.paper : variant === 'danger' ? '#B42335' : color.primary;
  const content = <>{icon && <Icon name={icon} size={18} tint={tint} />}<Text style={[s.buttonText, { color: tint }]}>{label}</Text></>;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [s.button, (pressed || disabled) && { opacity: 0.55 }, variant !== 'primary' && s[variant]]}>
    {variant === 'primary' ? <LinearGradient colors={gradients.primary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.buttonFill}>{content}</LinearGradient> : <View style={s.buttonFill}>{content}</View>}
  </Pressable>;
}

/** @param {import('react-native').TextInputProps & { label?: string, prefix?: import('react').ReactNode, action?: import('react').ReactNode }} props */
export function Field({ label, prefix, action, ...props }) {
  return <View style={s.field}>
    {label && <Text style={s.label}>{label}</Text>}
    <View style={s.inputBox}>
      {prefix}
      <TextInput placeholderTextColor={color.muted} {...props} accessibilityLabel={label || props.placeholder} style={[s.input, props.multiline && s.multiline, props.style]} />
      {action}
    </View>
  </View>;
}

export function IconButton({ name, label, onPress }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.iconButton}><Icon name={name} size={21} /></Pressable>;
}

/** @param {{ title: string, caption?: string, back?: boolean, onBack?: () => void, action?: import('react').ReactNode }} props */
export function Header({ title, caption, back = true, onBack, action }) {
  return <View style={s.header}>
    <View style={s.headerSide}>{back && <IconButton name="arrow-back" label="Go back" onPress={onBack || (() => router.canGoBack() ? router.back() : router.replace('/home'))} />}</View>
    <View style={s.headerCenter}><Text accessibilityRole="header" style={s.headerTitle}>{title}</Text>{caption && <Text style={s.small}>{caption}</Text>}</View>
    <View style={s.headerSide}>{action}</View>
  </View>;
}

/** @param {{ children: import('react').ReactNode, header?: import('react').ReactNode, footer?: import('react').ReactNode, screen?: string, refreshControl?: import('react').ReactElement, contentStyle?: import('react-native').StyleProp<import('react-native').ViewStyle> }} props */
export function Frame({ children, header, footer, screen, contentStyle, refreshControl }) {
  return <SafeAreaView style={s.safe}>
    <StatusBar style="dark" />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.frame}>
      {header}
      <ScrollView refreshControl={refreshControl} keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, contentStyle]}>{children}</ScrollView>
      {footer && <View style={s.footer}>{footer}</View>}
      {screen && <TabBar current={screen} />}
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const tabs = [
  ['Home', 'home', 'home-outline', '/home'], ['Visitors', 'people', 'people-outline', '/visitors'],
  ['Invite Guest', 'add', 'add', '/invite'], ['Notices', 'megaphone', 'megaphone-outline', '/notices'],
  ['Profile', 'person', 'person-outline', '/profile'],
];

function TabBar({ current }) {
  const reducedMotion = useReducedMotion();
  return <View style={s.tabs}>{tabs.map(([label, filled, outline, path], index) => {
    const selected = current === path;
    return <Pressable key={path} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }} style={s.tab} onPress={() => {
      if (index === 2) router.push(path);
      else if (!selected) router.replace(path);
    }}>
      {index === 2
        ? <LinearGradient colors={gradients.primary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.add}><Icon name="add" size={28} tint="#fff" /></LinearGradient>
        : <>{selected && <Animated.View entering={reducedMotion ? undefined : FadeIn.duration(180)} style={s.tabIndicator} />}<Icon name={selected ? filled : outline} size={20} tint={selected ? color.primary : color.muted} /><Text numberOfLines={1} style={[s.tabLabel, selected && { color: color.primary, fontWeight: '700' }]}>{label}</Text></>}
    </Pressable>;
  })}</View>;
}

const statuses = {
  Approved: ['#08723e', '#e7f8ef'], 'Current Society': ['#225fc7', '#edf4ff'], Pending: ['#9e5200', '#fff3e3'],
  Active: ['#08723e', '#e7f8ef'], Inside: ['#5338E8', '#EEF0FF'], Expired: ['#475569', '#E9EDF4'],
  Completed: ['#225fc7', '#edf4ff'], Rejected: ['#b63243', '#fff0f1'], Cancelled: ['#475569', '#E9EDF4'], Inactive: ['#475569', '#E9EDF4'], Suspended: ['#b63243', '#fff0f1'],
  Blocked: ['#b63243', '#fff0f1'], Lost: ['#b63243', '#fff0f1'], Urgent: ['#b63243', '#fff0f1'], Important: ['#9e5200', '#fff3e3'], Resolved: ['#08723e', '#e7f8ef'], Closed: ['#475569', '#E9EDF4'],
  Replaced: ['#475569', '#E9EDF4'], Outside: ['#225fc7', '#edf4ff'], Charging: ['#5338E8', '#EEF0FF'], Booked: ['#225fc7', '#edf4ff'],
  Paid: ['#08723e', '#e7f8ef'], Received: ['#08723e', '#e7f8ef'], Reversed: ['#475569', '#E9EDF4'], Overdue: ['#b63243', '#fff0f1'], 'Part paid': ['#9e5200', '#fff3e3'], 'Payment due': ['#9e5200', '#fff3e3'],
  Going: ['#08723e', '#e7f8ef'], 'RSVP open': ['#225fc7', '#edf4ff'], Available: ['#08723e', '#e7f8ef'], New: ['#225fc7', '#edf4ff'],
  'At the gate': ['#9e5200', '#fff3e3'], Collected: ['#08723e', '#e7f8ef'], Returned: ['#475569', '#E9EDF4'], Open: ['#9e5200', '#fff3e3'], 'In progress': ['#5338E8', '#EEF0FF'],
};

export function Badge({ status }) {
  const [tint, backgroundColor] = statuses[status] || statuses.Pending;
  return <Text style={[s.badge, { color: tint, backgroundColor }]}>{status}</Text>;
}

/** @param {{ icon?: string, avatar?: import('react').ReactNode, tint?: string, title: string, subtitle?: string, selected?: boolean, onPress: () => void, end?: import('react').ReactNode }} props */
export function Row({ icon, avatar, tint, title, subtitle, selected, onPress, end }) {
  return <Pressable accessibilityRole="button" accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress} style={[s.row, selected && s.selected]}>
    {avatar || (icon && <Glyph name={icon} tint={tint} size={40} />)}
    <View style={s.grow}><Text style={s.label}>{title}</Text>{subtitle ? <Text style={s.small}>{subtitle}</Text> : null}</View>
    {end || <Icon name={selected ? 'checkmark-circle' : 'chevron-forward'} size={18} tint={selected ? color.primary : '#7a809a'} />}
  </Pressable>;
}

export const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bg },
  frame: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', backgroundColor: color.bg },
  content: { paddingHorizontal: spacing.screen, paddingTop: 16, paddingBottom: 24, gap: 16 },
  footer: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, gap: 6, backgroundColor: color.bg },
  header: { minHeight: 66, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  headerSide: { width: 46 },
  headerCenter: { flex: 1, alignItems: 'center', gap: 4 },
  headerTitle: { fontSize: type.screen, fontWeight: '800', color: color.ink, textAlign: 'center' },
  heading: { fontSize: type.heading, fontWeight: '800', letterSpacing: -0.8, color: color.ink },
  section: { fontSize: type.section, fontWeight: '700', color: color.ink },
  label: { fontSize: 14, fontWeight: '700', color: color.ink },
  body: { fontSize: type.body, lineHeight: 22, color: color.muted },
  small: { fontSize: type.small, lineHeight: 18, color: color.muted },
  link: { color: color.primary, fontWeight: '700', fontSize: 14 },
  error: { color: '#a52a41', fontSize: 13, lineHeight: 19 },
  button: { borderRadius: radius.button, overflow: 'hidden' },
  buttonFill: { minHeight: 54, flexDirection: 'row', gap: 8, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontWeight: '700', fontSize: 16, textAlign: 'center' },
  outline: { borderWidth: 1, borderColor: color.line, backgroundColor: '#fff' },
  danger: { borderWidth: 1, borderColor: '#F5AAB4', backgroundColor: '#FFF6F7' },
  ghost: { backgroundColor: 'transparent' },
  field: { gap: 7 },
  inputBox: { minHeight: 49, borderWidth: 1, borderColor: color.line, borderRadius: radius.input, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, paddingHorizontal: 13, minHeight: 48, fontSize: 15, color: color.ink },
  multiline: { minHeight: 88, textAlignVertical: 'top', paddingTop: 12 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  glyph: { alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: radius.card, boxShadow: shadow.card, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line, padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10, minHeight: 62, backgroundColor: '#fff', borderWidth: 1, borderColor: color.line, borderRadius: 16 },
  selected: { backgroundColor: color.tint, borderColor: '#8FBAFF' },
  grow: { flex: 1 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  badge: { alignSelf: 'flex-start', overflow: 'hidden', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, fontSize: 11, fontWeight: '800' },
  tabs: { marginHorizontal: 12, marginTop: 5, marginBottom: 7, paddingVertical: 6, flexDirection: 'row', borderWidth: 1, borderRadius: 24, borderColor: color.line, backgroundColor: color.paper, boxShadow: shadow.floating },
  tabIndicator: { position: 'absolute', top: 0, width: 18, height: 3, backgroundColor: color.primary, borderRadius: 2 },
  tab: { flex: 1, minHeight: 49, alignItems: 'center', justifyContent: 'center', gap: 4 },
  tabLabel: { color: color.muted, fontSize: 10 },
  add: { backgroundColor: color.primary, width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
