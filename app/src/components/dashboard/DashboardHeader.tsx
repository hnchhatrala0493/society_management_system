import { useEffect, useState } from 'react';
import { AppState, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Glyph, Icon, color } from '../../ui';
import type { ResidentDashboard } from '../../types/dashboard.types';
import { getTimeBasedGreeting } from '../../utils/getTimeBasedGreeting';

const types = { OWNER: 'Owner', TENANT: 'Tenant', FAMILY_MEMBER: 'Family Member' };
export function DashboardHeader({ data, loading, onNotifications, onProfile, onSociety }: {
  data?: ResidentDashboard; loading: boolean; onNotifications: () => void; onProfile: () => void; onSociety: () => void;
}) {
  const zone = data?.society.timezone;
  const [now, setNow] = useState(() => new Date());
  const [invalidImage, setInvalidImage] = useState<string>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const current = new Date();
      setNow(current);
      timer = setTimeout(update, 60000 - current.getTime() % 60000 + 30);
    };
    update();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [zone]);
  const greeting = getTimeBasedGreeting(zone, now);
  const initials = data?.resident.fullName.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
  const avatar = data?.resident.avatar;
  const count = data?.counts.unreadNotificationCount ?? 0;
  return <View style={styles.row}>
    {loading ? <View accessibilityLabel="Loading resident details" accessibilityState={{ busy: true }} style={styles.copy}>
      <View style={[styles.skeleton, { width: '48%', height: 12 }]} />
      <View style={[styles.skeleton, { width: '85%', height: 24 }]} />
      <View style={[styles.skeleton, { width: '62%', height: 13 }]} />
    </View> : <View style={styles.copy}>
      <View style={styles.greeting}><Text style={styles.secondary}>{greeting.text}</Text><Icon name={greeting.icon} size={16} tint={color.muted} /></View>
      {data && <>
        <Pressable accessibilityRole="button" accessibilityLabel={data.society.name + ', switch society'} onPress={onSociety} hitSlop={6} style={styles.society}>
          <Icon name="business-outline" size={15} /><Text numberOfLines={1} style={styles.societyName}>{data.society.name}</Text><Icon name="chevron-down" size={15} />
        </Pressable>
        <Text numberOfLines={2} accessibilityRole="header" style={styles.name}>{data.resident.fullName}</Text>
        <Text style={styles.flat}>Flat {data.flat.formattedNumber}<Text style={styles.type}> • {types[data.resident.type]}</Text></Text>
      </>}
    </View>}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={count ? 'Notifications, ' + count + ' unread' : 'Notifications'} onPress={onNotifications}>
        <Glyph name="notifications-outline" />
        {count > 0 && <Text style={styles.badge}>{count > 99 ? '99+' : count}</Text>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Profile" onPress={onProfile} style={styles.avatar}>
        {avatar?.startsWith('https://') && avatar !== invalidImage
          ? <Image source={{ uri: avatar }} onError={() => setInvalidImage(avatar)} style={styles.photo} />
          : initials ? <Text style={styles.initials}>{initials}</Text> : <Icon name="person-outline" size={21} />}
      </Pressable>
    </View>
  </View>;
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  greeting: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  society: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: 6, minHeight: 34, paddingHorizontal: 11, borderRadius: 17, backgroundColor: color.tint },
  societyName: { flexShrink: 1, color: color.primary, fontSize: 13, fontWeight: '700' },
  secondary: { color: color.muted, fontSize: 15, fontWeight: '500' },
  name: { color: '#081538', fontSize: 23, fontWeight: '700', flexShrink: 1 },
  flat: { color: '#0052E0', fontSize: 14, fontWeight: '500' },
  type: { color: color.muted, fontWeight: '500' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  avatar: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: color.tint },
  initials: { color: '#0052E0', fontWeight: '700' },
  photo: { width: 44, height: 44 },
  badge: { position: 'absolute', top: -4, right: -5, minWidth: 18, paddingHorizontal: 3, borderRadius: 10,
    textAlign: 'center', backgroundColor: '#0052E0', color: '#fff', fontWeight: '700', fontSize: 10 },
  skeleton: { backgroundColor: color.tint, borderRadius: 7, marginBottom: 4 },
});
