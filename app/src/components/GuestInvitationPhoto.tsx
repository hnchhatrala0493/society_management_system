import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../services/api';
import { loadImage } from '../services/files';
import { invitationPhotoPath, removeInvitationPhoto } from '../services/visitors';
import { Button, Icon, color, s } from '../ui';
import { Confirm } from './household';

/*
 * Guest photo of an invitation. The image comes from GET /visitors/invitations/:id/photo with the resident's session (never a public
 * URL) and is held only in memory as a data URI. Removing it calls DELETE on the same path and changes nothing else: the invitation,
 * its QR pass, its approval and its visits stay as they are.
 */

type State = { key: string; status: 'loading' } | { key: string; status: 'ready'; uri: string } | { key: string; status: 'missing' | 'error'; text: string };

export function GuestInvitationPhoto({ invitationId, hasPhoto, name, onRemoved }: {
  invitationId: string; hasPhoto: boolean; name: string; onRemoved: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [removed, setRemoved] = useState(false);
  const [state, setState] = useState<State>();
  const [viewing, setViewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');
  const insets = useSafeAreaInsets();
  const wanted = hasPhoto && !removed;
  const key = invitationId + ':' + attempt;

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    loadImage(invitationPhotoPath(invitationId), controller.signal).then(
      uri => { if (!controller.signal.aborted) setState({ key, status: 'ready', uri }); },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        // 404: removed by someone else, past its retention date, or not this resident's invitation. Never shows the path or token.
        if (cause instanceof ApiError && cause.status === 404) setState({ key, status: 'missing', text: 'This photo is no longer available.' });
        else setState({ key, status: 'error', text: cause instanceof Error && cause.message ? cause.message : 'The photo could not be loaded.' });
      });
    return () => controller.abort();
  }, [wanted, invitationId, key]);

  const current: State | undefined = wanted ? (state?.key === key ? state : { key, status: 'loading' }) : undefined;
  const ready = current?.status === 'ready' ? current : undefined;

  return <View style={[s.card, p.card]}>
    <Text accessibilityRole="header" style={s.section}>Guest Photo</Text>
    {notice ? <Text accessibilityRole="alert" style={[s.body, p.success]}>{notice}</Text> : null}
    {!current ? <Placeholder icon="person-outline" text="No photo added for this guest." />
      : current.status === 'loading' ? <View accessibilityRole="progressbar" accessibilityLabel="Loading guest photo" style={[p.frame, p.centre]}><ActivityIndicator size="large" color={color.primary} /></View>
        : current.status === 'ready' ? <Pressable accessibilityRole="imagebutton" accessibilityLabel={'Photo of ' + name + '. Opens a larger view'} onPress={() => setViewing(true)}
          style={({ pressed }) => [p.frame, pressed && { opacity: 0.8 }]}>
          <Image source={{ uri: current.uri }} resizeMode="cover" style={p.image} />
          <View style={p.zoom}><Icon name="expand-outline" size={16} tint={color.paper} /><Text style={p.zoomText}>View</Text></View>
        </Pressable>
          : <><Placeholder icon={current.status === 'missing' ? 'image-outline' : 'cloud-offline-outline'} text={current.text} />
            <Button label="Try again" icon="refresh" variant="outline" onPress={() => setAttempt(value => value + 1)} /></>}
    {ready && <Button label="Remove Photo" icon="trash-outline" variant="danger" onPress={() => { setNotice(''); setConfirming(true); }} />}

    {viewing && ready && <Modal visible transparent animationType="fade" onRequestClose={() => setViewing(false)} supportedOrientations={['portrait', 'landscape']}>
      <View accessibilityViewIsModal style={[p.viewer, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
        <View style={p.viewerBar}>
          <Text numberOfLines={1} style={p.viewerTitle}>{name}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close photo" hitSlop={12} onPress={() => setViewing(false)} style={p.close}><Icon name="close" size={26} tint={color.paper} /></Pressable>
        </View>
        <Image source={{ uri: ready.uri }} resizeMode="contain" accessibilityLabel={'Photo of ' + name} style={p.full} />
      </View>
    </Modal>}

    {confirming && <Confirm title="Remove guest photo?" action="Remove Photo"
      text="The guard will no longer see this photo when the guest arrives. The invitation, its QR code and the visit history stay as they are."
      run={async () => {
        await removeInvitationPhoto(invitationId);
        // Only after the server confirms: drop the image from memory and show the empty state.
        setRemoved(true);
        setState(undefined);
        setNotice('Photo removed.');
        onRemoved();
      }} onClose={() => setConfirming(false)} />}
  </View>;
}

function Placeholder({ icon, text }: { icon: string; text: string }) {
  return <View style={[p.frame, p.centre, p.empty]}><Icon name={icon} size={44} /><Text style={[s.small, p.centreText]}>{text}</Text></View>;
}

const p = StyleSheet.create({
  card: { gap: 12 },
  frame: { width: '100%', aspectRatio: 4 / 3, maxHeight: 320, borderRadius: 16, overflow: 'hidden', backgroundColor: color.tint },
  centre: { alignItems: 'center', justifyContent: 'center' },
  empty: { gap: 8, padding: 16 },
  centreText: { textAlign: 'center' },
  image: { width: '100%', height: '100%' },
  zoom: { position: 'absolute', right: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(8, 21, 56, 0.6)', borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5 },
  zoomText: { color: color.paper, fontSize: 12, fontWeight: '700' },
  success: { color: color.success, fontWeight: '700' },
  viewer: { flex: 1, backgroundColor: '#050B1A', paddingHorizontal: 12, gap: 12 },
  viewerBar: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  viewerTitle: { flex: 1, color: color.paper, fontSize: 17, fontWeight: '700' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  full: { flex: 1, width: '100%' },
});
