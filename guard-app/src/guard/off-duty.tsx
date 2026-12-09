import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { apiRequest } from '../services/api';
import { GuardMaintenanceCard, type GuardMaintenance } from './maintenance';
import { languageOptions, translator, useGuardPreferences } from './preferences';
import { GuardBadge, GuardButton, GuardCard, GuardHeader, GuardHero, GuardLoading, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle, guardStyles, type IconName } from './ui';

export type ShiftInfo = { shiftId: string; societyName: string; gateName: string; startsAt: string; endsAt: string; shiftName: string | null; timezone: string };
/** GET /guard/duty-status. Server-authoritative: the app never decides on/off duty from the device clock. */
export type DutyStatus = {
  onDuty: boolean; serverTime: string; society: { id: string; name: string } | null; gate: { id: string; name: string } | null;
  currentShift: ShiftInfo | null; nextShift: ShiftInfo | null; secondsUntilChange: number | null; message: string | null;
  /** Guard App maintenance mode of that society; null without a society. */
  maintenance?: GuardMaintenance | null;
};
type Profile = { fullName: string | null; mobileNumber: string | null; employeeCode: string | null; securityAgency: string | null };
type Attendance = { id?: string; attendanceId?: string; shiftId: string; inAt?: string; outAt?: string | null; scheduledStart: string | null; scheduledEnd: string | null; lateMinutes: number };
type Notification = { id: string; title: string; message: string; isRead: boolean; createdAt: string };
type Page<T> = { items: T[] };

/** The gate operations that need an authorized shift (the server refuses them with GUARD_SHIFT_REQUIRED). */
export const GATE_OPERATIONS: [string, IconName][] = [
  ['Register visitor', 'person-add-outline'], ['Visitor check-in / check-out', 'log-in-outline'], ['Resident approvals', 'checkmark-done-outline'],
  ['QR pass check-in', 'qr-code-outline'], ['Deliveries and parcels', 'cube-outline'], ['Vehicle entry / exit', 'car-outline'],
  ['Domestic staff attendance', 'people-outline'], ['Service providers', 'construct-outline'],
];

const time = (iso: string, timezone?: string) => new Date(iso).toLocaleString([], { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export function countdown(seconds: number) {
  if (seconds <= 0) return 'now';
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m` : `${Math.ceil(seconds)}s`;
}
/** Seconds left from the server's figure, counted down locally between refreshes (display only). */
export function useCountdown(seconds: number | null, receivedAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  return seconds === null ? null : Math.max(0, seconds - (now - receivedAt) / 1000);
}

export function OffDutyDashboard({ duty, receivedAt, busy, error, onRefresh, onLogout }: {
  duty: DutyStatus; receivedAt: number; busy?: boolean; error?: string; onRefresh: () => void; onLogout: () => void;
}) {
  const { preferences, save } = useGuardPreferences();
  const t = translator(preferences.language);
  const [profile, setProfile] = useState<Profile>();
  const [attendance, setAttendance] = useState<Attendance[]>();
  const [notifications, setNotifications] = useState<Notification[]>();
  const [loadError, setLoadError] = useState('');
  const left = useCountdown(duty.secondsUntilChange, receivedAt);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      apiRequest<Profile>('/guard/profile', { signal }),
      apiRequest<Page<Attendance>>('/guard/attendance?limit=5', { signal }),
      apiRequest<Page<Notification>>('/guard/notifications?limit=5', { signal }),
    ]).then(([p, a, n]) => { setProfile(p); setAttendance(a.items); setNotifications(n.items); })
      .catch(cause => { if (!signal.aborted) setLoadError(cause instanceof Error ? cause.message : 'Could not load your details.'); });
    return () => controller.abort();
  }, [receivedAt]);

  const next = duty.nextShift;
  return <GuardTheme theme={preferences.theme}>
    <GuardHeader title={t('Guard workspace')} action={<GuardButton label={t('Refresh')} icon="refresh-outline" iconOnly secondary onPress={onRefresh} disabled={busy} />} />
    <GuardScroll>
      <GuardHero title={(profile?.fullName || 'Guard')} copy={[duty.society?.name, duty.gate?.name].filter(Boolean).join(' · ') || 'No gate scheduled yet'}>
        <GuardBadge label={t('Off Duty')} tone="warning" />
      </GuardHero>
      {duty.maintenance?.enabled && <GuardMaintenanceCard maintenance={{ ...duty.maintenance, checkedAt: duty.serverTime }} timezone={next?.timezone} busy={busy} onRefresh={onRefresh} />}
      <GuardNotice text={duty.message ?? 'You are currently off duty. Gate operations will be available during your authorized shift.'} />
      {error && <GuardNotice text={error} error />}
      {loadError && <GuardNotice text={loadError} error />}

      <GuardCard><GuardTitle>{t('Upcoming shift')}</GuardTitle>{next ? <>
        <GuardText>{next.gateName} · {next.societyName}{next.shiftName ? ' · ' + next.shiftName : ''}</GuardText>
        <GuardText muted>{time(next.startsAt, next.timezone)} – {time(next.endsAt, next.timezone)}</GuardText>
        {left !== null && <GuardBadge label={`${t('Starts in')} ${countdown(left)}`} tone="neutral" />}
      </> : <GuardText muted>No upcoming shift is scheduled. Your society office schedules shifts.</GuardText>}</GuardCard>

      <GuardCard><GuardTitle>{t('Gate operations')}</GuardTitle>
        <GuardText muted>Available during your authorized shift. The server checks this for every action.</GuardText>
        <View style={guardStyles.wrap}>{GATE_OPERATIONS.map(([label, icon]) => <GuardButton key={label} label={t(label)} icon={icon} secondary disabled onPress={() => undefined} />)}</View>
      </GuardCard>

      <GuardCard><GuardTitle>{t('Attendance history')}</GuardTitle>
        {!attendance ? <GuardLoading label="Loading attendance" /> : attendance.length ? attendance.map((row, index) => <View key={row.id ?? row.attendanceId ?? index} style={{ gap: 2 }}>
          <GuardText>{row.inAt ? time(row.inAt) : 'Not started'}{row.outAt ? ' – ' + time(row.outAt) : ''}</GuardText>
          {row.lateMinutes > 0 && <GuardText muted>{row.lateMinutes} min late</GuardText>}
        </View>) : <GuardText muted>No attendance records yet.</GuardText>}
      </GuardCard>

      <GuardCard><GuardTitle>{t('Notifications')}</GuardTitle>
        {!notifications ? <GuardLoading label="Loading notifications" /> : notifications.length ? notifications.map(row => <View key={row.id} style={{ gap: 2 }}>
          <GuardText>{(row.isRead ? '' : '• ') + row.title}</GuardText><GuardText muted>{row.message}</GuardText>
        </View>) : <GuardText muted>No notifications.</GuardText>}
      </GuardCard>

      <GuardCard><GuardTitle>{t('Profile')}</GuardTitle>
        <GuardText>{profile?.fullName ?? '—'}</GuardText>
        <GuardText muted>{[profile?.mobileNumber, profile?.employeeCode, profile?.securityAgency].filter(Boolean).join(' · ')}</GuardText>
      </GuardCard>

      <GuardCard><GuardTitle>{t('Settings')}</GuardTitle>
        <GuardText muted>{t('Language')}</GuardText>
        <View style={guardStyles.wrap}>{languageOptions.map(([language, label]) => <GuardButton key={language} label={label} secondary
          selected={preferences.language === language} onPress={() => save({ language })} />)}</View>
        <GuardText muted>{t('Theme')}</GuardText>
        <View style={guardStyles.wrap}>{(['system', 'light', 'dark'] as const).map(theme => <GuardButton key={theme} label={t(theme[0]!.toUpperCase() + theme.slice(1))}
          secondary selected={preferences.theme === theme} onPress={() => save({ theme })} />)}</View>
        <GuardButton label="Login & Security" icon="shield-checkmark-outline" secondary onPress={() => router.push('/guard-security')} />
      </GuardCard>

      <GuardButton label={t('Log out')} onPress={onLogout} secondary />
    </GuardScroll>
  </GuardTheme>;
}
