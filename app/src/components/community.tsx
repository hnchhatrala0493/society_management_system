import { type ReactNode } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { apiConfigured } from '../services/api';
import { Button, Frame, Header, color, s } from '../ui';
import { Notice } from '../visitorScreens';
import { CardLink } from './household';
import { InitialAvatar } from './InitialAvatar';

/* Shared by the maintenance, event, amenity and notification screens. */
export const money = (minor: number, currency = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: minor % 100 ? 2 : 0, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
/** A calendar day (YYYY-MM-DD) of the society. Read at noon so that no time zone moves it to another day. */
export const day = (date: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date + 'T12:00:00'));
export const clock = (time: string) => { const [hour = 0, minute = 0] = time.split(':').map(Number); return (hour % 12 || 12) + ':' + String(minute).padStart(2, '0') + (hour % 24 < 12 ? ' am' : ' pm'); };

export const refresher = (busy: boolean, reload: () => void) => apiConfigured ? <RefreshControl refreshing={busy} onRefresh={reload} tintColor={color.primary} /> : undefined;
export const Failed = ({ title, text, retry }: { title: string; text: string; retry: () => void }) => <Notice icon="alert-circle-outline" title={title} text={text} alert><Button label="Retry" icon="refresh" onPress={retry} /></Notice>;
export const Problem = ({ text }: { text: string }) => text ? <Text accessibilityRole="alert" style={s.error}>{text}</Text> : null;

/** Grey rows in the shape of the list that is loading. */
export const Skeleton = ({ label, rows = 4 }: { label: string; rows?: number }) => <View accessibilityRole="progressbar" accessibilityLabel={label} style={c.list}>
  {Array.from({ length: rows }, (_, index) => <View key={index} style={[s.card, c.row]}><View style={c.circle} /><View style={[s.grow, { gap: 8 }]}><View style={[c.bar, { width: '62%' }]} /><View style={[c.bar, { width: '40%' }]} /></View></View>)}
</View>;

/** Avatar, title, details and status of one record. */
export const RecordCard = ({ name, single, title, lines, end, onPress, children }: { name?: string | null; single?: boolean; title: string; lines: (string | null | false | undefined)[]; end?: ReactNode; onPress: () => void; children?: ReactNode }) =>
  <CardLink label={title} onPress={onPress}><View style={c.row}>
    <InitialAvatar name={name ?? title} single={single} />
    <View style={[s.grow, c.copy]}><Text numberOfLines={2} style={c.title}>{title}</Text>{lines.filter(Boolean).map((line, index) => <Text key={index} style={s.small}>{line}</Text>)}</View>
    {end}
  </View>{children}</CardLink>;

/** A list or details screen: offline, failed, loading, then the content. */
export function Screen({ title, caption, back, state, loading, reload, header, children }: { title: string; caption?: string; back?: () => void; state: { error?: string; ready: boolean; refreshing: boolean }; loading: string; reload: () => void; header?: ReactNode; children: ReactNode }) {
  return <Frame header={<Header title={title} caption={caption} onBack={back} />} refreshControl={refresher(state.refreshing, reload)}>
    {!apiConfigured ? <Notice icon="cloud-offline-outline" title={title + ' unavailable'} text="This will appear when MyEgate is connected." /> : <>
      {header}
      {state.error ? <Failed title={'Could not load'} text={state.error} retry={reload} /> : !state.ready ? <Skeleton label={loading} /> : children}
    </>}
  </Frame>;
}

const c = StyleSheet.create({
  list: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { gap: 2, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '700', color: color.ink },
  circle: { width: 44, height: 44, borderRadius: 22, backgroundColor: color.line },
  bar: { height: 12, borderRadius: 6, backgroundColor: color.line },
});
