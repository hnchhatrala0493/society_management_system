import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { onSocietyMaintenance, useSession } from './services/api';
import { checkMaintenance, resetMaintenance, useMaintenance } from './services/maintenance';
import { useSocietyVersion } from './services/societies';
import { color, gradients, radius, shadow, spacing, type } from './theme';
import { Button } from './ui';

/** Screens that work during maintenance: signing in, and moving to or joining another society. */
const OPEN_PATHS = ['/', '/welcome', '/login', '/register', '/activate', '/forgot-password', '/setup-credentials', '/complete-profile',
  '/switch-society', '/add-society', '/connect-society', '/join-society', '/join-status', '/submitted'];
const open = (pathname: string) => OPEN_PATHS.includes(pathname) || pathname.startsWith('/society-request/');
/** While maintenance is on, ask again now and then, so the app reopens by itself when the Society Admin switches it off. */
const RECHECK_MS = 60_000;

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * Checks the Resident App maintenance mode of the active society on start, on every return to the foreground, after a
 * society switch and whenever the server refuses a request for it, and covers the app with the maintenance screen while
 * it is on. The session is kept: nobody is signed out.
 */
export function MaintenanceGate({ enabled }: { enabled: boolean }) {
  const session = useSession();
  const societyVersion = useSocietyVersion();
  const pathname = usePathname();
  const { status } = useMaintenance();
  const sessionId = session?.sessionId;
  const active = enabled && Boolean(sessionId);

  // A new session or another society: drop what was known and ask again.
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = active ? sessionId + ':' + societyVersion : undefined;
    if (seen.current === key) return;
    seen.current = key;
    resetMaintenance();
    if (active) void checkMaintenance();
  }, [active, sessionId, societyVersion]);
  useEffect(() => {
    if (!active) return;
    const resumed = AppState.addEventListener('change', state => { if (state === 'active') void checkMaintenance(); });
    const refused = onSocietyMaintenance(() => void checkMaintenance());
    return () => { resumed.remove(); refused(); };
  }, [active]);
  const on = active && status?.enabled === true;
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') void checkMaintenance(); }, RECHECK_MS);
    return () => clearInterval(timer);
  }, [on]);

  if (!on || open(pathname)) return null;
  return <View style={StyleSheet.absoluteFill}><MaintenanceScreen /></View>;
}

export function MaintenanceScreen() {
  const { status, checking, error } = useMaintenance();
  const insets = useSafeAreaInsets();
  if (!status) return null;
  const end = status.expectedEndAt ? when(status.expectedEndAt) : null;
  // Against the server's time of the check, not this device's clock.
  const overdue = Boolean(status.expectedEndAt && Date.parse(status.expectedEndAt) < Date.parse(status.checkedAt));
  const phone = status.contact?.phone, email = status.contact?.email;
  return <LinearGradient colors={gradients.soft} style={[st.root, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.lg }]}>
    <ScrollView contentContainerStyle={st.content} accessibilityViewIsModal>
      <View style={st.badge}><Ionicons name="construct-outline" size={46} color={color.paper} /></View>
      {status.societyName && <Text style={st.society}>{status.societyName}</Text>}
      <Text accessibilityRole="header" style={st.title}>{status.title || 'App Under Maintenance'}</Text>
      {!!status.message && <Text style={st.message}>{status.message}</Text>}
      <View style={st.card}>
        <View style={st.line}><Ionicons name="time-outline" size={20} color={color.primary} />
          <Text style={st.lineText}>{end ? (overdue ? 'Expected to be back by ' + end + '. It is taking a little longer.' : 'Expected to be back by ' + end) : 'Your society office will reopen the app when maintenance is complete.'}</Text></View>
        <View style={st.line}><Ionicons name="shield-checkmark-outline" size={20} color={color.success} />
          <Text style={st.lineText}>You are still signed in. Nothing you saved is affected.</Text></View>
      </View>
      {error && <Text style={st.error} accessibilityLiveRegion="polite">Could not check again: {error}</Text>}
      <View style={st.actions}>
        <Button label={checking ? 'Checking…' : 'Check again'} icon="refresh-outline" disabled={checking} onPress={() => void checkMaintenance()} />
        {phone && <Button label="Call society office" icon="call-outline" variant="outline" onPress={() => void Linking.openURL('tel:' + phone)} />}
        {email && <Button label="Email society office" icon="mail-outline" variant="outline" onPress={() => void Linking.openURL('mailto:' + email)} />}
        <Button label="Switch society" icon="swap-horizontal-outline" variant="outline" onPress={() => router.push('/switch-society')} />
      </View>
    </ScrollView>
  </LinearGradient>;
}

const st = StyleSheet.create({
  root: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'stretch', paddingHorizontal: spacing.screen, gap: spacing.md },
  badge: { alignSelf: 'center', width: 96, height: 96, borderRadius: 48, backgroundColor: color.primary, alignItems: 'center', justifyContent: 'center', boxShadow: shadow.floating, marginBottom: spacing.sm },
  society: { textAlign: 'center', color: color.primary, fontSize: type.small, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  title: { textAlign: 'center', color: color.ink, fontSize: type.screen, fontWeight: '800' },
  message: { textAlign: 'center', color: color.muted, fontSize: type.body, lineHeight: 22 },
  card: { backgroundColor: color.paper, borderRadius: radius.card, padding: spacing.lg, gap: spacing.md, boxShadow: shadow.card, marginTop: spacing.sm },
  line: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  lineText: { flex: 1, color: color.ink, fontSize: type.body, lineHeight: 21 },
  error: { textAlign: 'center', color: '#B42335', fontSize: type.small },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
});
