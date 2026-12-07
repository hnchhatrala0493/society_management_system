import { StyleSheet, Text, View } from 'react-native';
import { avatarColor, avatarInitials } from '../avatar';

/** Circle with a person's initials, or with `single` the first letter of a record. `seed` picks the colour when the name is not unique. Decorative: the name is always written beside it. */
export function InitialAvatar({ name, seed, single, size = 44 }: { name?: string | null; seed?: string; single?: boolean; size?: number }) {
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden testID="initial-avatar" style={[a.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(seed ?? name) }]}>
    <Text allowFontScaling={false} style={[a.letters, { fontSize: size * 0.39 }]}>{avatarInitials(name, single)}</Text>
  </View>;
}

const a = StyleSheet.create({
  circle: { flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  letters: { color: '#FFFFFF', fontWeight: '800' },
});
