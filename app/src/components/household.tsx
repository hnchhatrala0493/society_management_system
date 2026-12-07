import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { loadImage } from '../services/files';
import type { Pagination } from '../services/notices';
import { Button, Icon, color, s } from '../ui';
import { message, useLoad } from '../visitorScreens';
import { InitialAvatar } from './InitialAvatar';

/* Shared by the notice, family and vehicle screens. */

/** A private photo; until it is there, or when there is none, the initials of `name` or else an icon. */
export function PrivatePhoto({ path, icon, label, name, single, size = 60, wide }: { path: string | null; icon: string; label: string; name?: string; single?: boolean; size?: number; wide?: boolean }) {
  const [image, setImage] = useState<{ path: string; uri: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    loadImage(path, controller.signal).then(uri => { if (!controller.signal.aborted) setImage({ path, uri }); }).catch(() => {});
    return () => controller.abort();
  }, [path]);
  const box = wide ? h.wide : { width: size, height: size, borderRadius: name ? size / 2 : size * 0.28 };
  if (path && image?.path === path) return <Image source={{ uri: image.uri }} accessibilityLabel={label} resizeMode={wide ? 'contain' : 'cover'} style={[box, h.image]} />;
  if (name && !wide) return <InitialAvatar name={name} single={single} size={size} />;
  return <View style={[box, h.empty]}><Icon name={icon} size={wide ? 44 : size * 0.48} /></View>;
}

export function PhotoField({ label, uri, path, onChange }: { label: string; uri: string | null; path: string | null; onChange: (uri: string | null) => void }) {
  const [error, setError] = useState('');
  async function take(camera: boolean) {
    setError('');
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) { setError('Allow camera access in Settings to take a photo.'); return; }
      const options = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 0.8 };
      const result = await (camera ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options));
      if (!result.canceled && result.assets[0]) onChange(result.assets[0].uri);
    } catch { setError(camera ? 'The camera is not available on this device.' : 'Your photos are not available on this device.'); }
  }
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <View style={[s.card, h.photoCard]}>
      {uri ? <Image source={{ uri }} accessibilityLabel="Chosen photo" style={[h.preview, h.image]} /> : <PrivatePhoto path={path} icon="image-outline" label="Current photo" size={84} />}
      <View style={[s.grow, { gap: 8 }]}>
        <Button label="Take Photo" icon="camera-outline" variant="outline" onPress={() => void take(true)} />
        <Button label="Choose Photo" icon="images-outline" variant="outline" onPress={() => void take(false)} />
        {uri && <Button label="Undo" variant="ghost" onPress={() => onChange(null)} />}
      </View>
    </View>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </View>;
}

/** Asks before something that takes effect for the whole flat. Stays open, showing the reason, when the server refuses. */
export function Confirm({ title, text, action, danger = true, run, onClose }: { title: string; text: string; action: string; danger?: boolean; run: () => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await run(); } catch (cause) { setError(message(cause, 'Please try again.')); setBusy(false); return; }
    onClose();
  }
  return <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
    <View style={h.backdrop}><View accessibilityViewIsModal accessibilityRole="alert" style={[s.card, h.dialog]}>
      <Text accessibilityRole="header" style={s.section}>{title}</Text>
      <Text style={s.body}>{text}</Text>
      {error ? <Text style={s.error}>{error}</Text> : null}
      <Button label={busy ? 'Please wait…' : action} variant={danger ? 'danger' : 'primary'} disabled={busy} onPress={() => void confirm()} />
      <Button label="Keep as it is" variant="outline" disabled={busy} onPress={onClose} />
    </View></View>
  </Modal>;
}

/** Page 1 on focus and on refresh, later pages on demand. `key` names the filters; a page is shown only for the filters it was loaded with. */
export function usePages<T extends { id: string }, P extends { items: T[]; pagination: Pagination }>(key: string, load: (page: number, signal?: AbortSignal) => Promise<P>) {
  const [more, setMore] = useState<{ key: string; first: P; items: T[]; pagination: Pagination }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState('');
  const list = useLoad(useCallback(async (signal: AbortSignal) => ({ key, page: await load(1, signal) }), [key, load]));
  const first = list.data?.key === key ? list.data.page : undefined;
  const extra = more && first && more.key === key && more.first === first ? more : undefined;
  const seen = new Set(first?.items.map(item => item.id));
  const items = [...(first?.items ?? []), ...(extra?.items.filter(item => !seen.has(item.id)) ?? [])];
  const pagination = extra?.pagination ?? first?.pagination;
  async function loadMore() {
    if (!first || !pagination?.hasMore || loadingMore) return;
    setLoadingMore(true);
    setProblem('');
    try {
      const page = await load(pagination.page + 1);
      setMore({ key, first, items: [...(extra?.items ?? []), ...page.items], pagination: page.pagination });
    } catch (error) { setProblem(message(error, 'Could not load more.')); }
    finally { setLoadingMore(false); }
  }
  return { first, items, error: list.error, busy: list.busy, refreshing: Boolean(first) && list.busy, reload: () => void list.reload(), hasMore: Boolean(pagination?.hasMore), loadMore: () => void loadMore(), loadingMore, problem };
}

export const LoadMore = ({ pages }: { pages: { hasMore: boolean; loadMore: () => void; loadingMore: boolean; problem: string } }) => <>
  {pages.problem ? <Text accessibilityRole="alert" style={s.error}>{pages.problem}</Text> : null}
  {pages.hasMore && <Button label={pages.loadingMore ? 'Loading…' : 'Load More'} variant="outline" disabled={pages.loadingMore} onPress={pages.loadMore} />}
</>;

export const CardLink = ({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) =>
  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.card, pressed && h.pressed]}>{children}</Pressable>;

const h = StyleSheet.create({
  image: { backgroundColor: color.tint },
  empty: { backgroundColor: color.tint, alignItems: 'center', justifyContent: 'center' },
  wide: { width: '100%', height: 220, borderRadius: 16 },
  preview: { width: 84, height: 84, borderRadius: 24 },
  photoCard: { flexDirection: 'row', alignItems: 'center' },
  pressed: { opacity: 0.7 },
  backdrop: { flex: 1, backgroundColor: 'rgba(8, 21, 56, 0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  dialog: { width: '100%', maxWidth: 420 },
});
