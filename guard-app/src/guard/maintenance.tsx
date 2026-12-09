import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';
import { GuardBadge, GuardButton, GuardCard, GuardText, GuardTitle, guardStyles, useGuardPalette, type IconName } from './ui';

/** Guard App maintenance mode of the guard's society (GET /guard/duty-status → maintenance), set by the Society Admin. */
export type GuardMaintenance = { enabled: boolean; title: string; message: string; expectedEndAt: string | null;
  /** Server time of the check (duty-status serverTime), to tell whether the expected completion has passed. */
  checkedAt?: string };

/**
 * What still works during maintenance. The server allows the same operations (guard-app/backend/src/services/maintenance.service.ts)
 * and refuses everything else with 503 SOCIETY_MAINTENANCE, whatever the app shows.
 */
export const MAINTENANCE_SCREENS = ['Home', 'More', 'Visitor exit', 'Visitor details', 'Overstay Visitors', 'Incident Report', 'My Shift', 'Attendance',
  'Shift Handover', 'Notifications', 'My Profile', 'Settings', 'Help & Support', 'About'] as const;
export const MAINTENANCE_ACTIONS: [label: string, screen: 'Visitor exit' | 'Overstay Visitors' | 'Incident Report' | 'Shift Handover', icon: IconName][] = [
  ['Guest Check-out', 'Visitor exit', 'exit-outline'], ['Overstay visitors', 'Overstay Visitors', 'hourglass-outline'],
  ['Report incident', 'Incident Report', 'alert-circle-outline'], ['Shift handover', 'Shift Handover', 'swap-horizontal-outline'],
];

const when = (iso: string, timezone?: string | null) => {
  try { return new Date(iso).toLocaleString([], { timeZone: timezone || undefined, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  catch { return new Date(iso).toLocaleString(); }
};

/** The admin's notice with the operations that remain open. `onOpen` is left out where those screens are not reachable (off duty). */
export function GuardMaintenanceCard({ maintenance, timezone, onOpen, onRefresh, busy }: {
  maintenance: GuardMaintenance; timezone?: string | null; busy?: boolean; onRefresh?: () => void;
  onOpen?: (screen: (typeof MAINTENANCE_ACTIONS)[number][1]) => void;
}) {
  const c = useGuardPalette();
  const end = maintenance.expectedEndAt;
  return <GuardCard>
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: '#FFF2CD', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="construct-outline" size={28} color="#744500" /></View>
      <View style={{ flex: 1, gap: 4 }}><GuardBadge label="Maintenance mode" tone="warning" /><GuardTitle>{maintenance.title}</GuardTitle></View>
    </View>
    {!!maintenance.message && <GuardText>{maintenance.message}</GuardText>}
    <GuardText muted>{end ? (maintenance.checkedAt && Date.parse(end) < Date.parse(maintenance.checkedAt) ? 'Expected completion was ' : 'Expected completion: ') + when(end, timezone) : 'Your society office will end maintenance when the work is complete.'}</GuardText>
    <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: 10, gap: 8 }}>
      <GuardText>Still available: visitor, vehicle and staff check-out, incident reports, emergency contacts and shift handover. New entries, approvals and QR passes are paused.</GuardText>
      {onOpen && <View style={guardStyles.wrap}>{MAINTENANCE_ACTIONS.map(([label, screen, icon]) => <GuardButton key={label} label={label} icon={icon} secondary onPress={() => onOpen(screen)} />)}</View>}
      {onRefresh && <GuardButton label={busy ? 'Checking…' : 'Check again'} icon="refresh-outline" disabled={busy} onPress={onRefresh} />}
    </View>
  </GuardCard>;
}
