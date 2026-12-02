import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { myEgateEmblem } from '../branding';

export type Scene = 'splash' | 'visitor' | 'delivery' | 'community';

const images: Record<Scene, number> = {
  splash: require('../../assets/onboarding/splash-society.webp'),
  visitor: require('../../assets/onboarding/onboarding-visitor.webp'),
  delivery: require('../../assets/onboarding/onboarding-delivery.webp'),
  community: require('../../assets/onboarding/onboarding-community.webp'),
};

export function Artwork({ scene }: { scene: Scene }) {
  return <Image source={images[scene]} style={styles.art} contentFit="contain" contentPosition={scene === 'splash' ? 'bottom center' : 'center'} accessible={false} />;
}

export function MyEgateBrand({ compact = false, inverse = false }: { compact?: boolean; inverse?: boolean }) {
  return <View style={[styles.brand, compact && styles.compact]}>
    <Image source={myEgateEmblem} style={[compact ? styles.compactShield : styles.shield, inverse && styles.inverseShield]} contentFit="contain" accessible={false} />
    <Text style={[styles.wordmark, compact && styles.compactWordmark, inverse && styles.inverseText]}>My<Text style={inverse ? styles.inverseText : styles.royal}>Egate</Text></Text>
  </View>;
}

const styles = StyleSheet.create({
  art: { width: '100%', height: '100%' },
  brand: { alignItems: 'center', gap: 10 },
  compact: { flexDirection: 'row', gap: 7 },
  shield: { width: 104, height: 104 },
  compactShield: { width: 38, height: 38 },
  wordmark: { color: '#081538', fontSize: 48, fontWeight: '900', fontStyle: 'italic', letterSpacing: -2.4 },
  compactWordmark: { fontSize: 26, letterSpacing: -1 },
  inverseShield: { backgroundColor: '#FFFFFF', borderRadius: 25 },
  inverseText: { color: '#FFFFFF' },
  royal: { color: '#0052E0' },
});
