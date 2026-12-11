import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';

/*
 * MyEgate full-screen loader (approved "Premium Orbit Ring + Glassmorphism" design), React Native version.
 * The same file lives in the Resident app (app/src/components) and the Guard app (guard-app/src/guard): keep them equal.
 *
 * Only for application start (session restore, first dashboard bootstrap). Never for ordinary requests, and never
 * over an operation in progress. The progress bar is indeterminate: no percentage is shown because real progress is
 * unknown. Animations use the native driver (transform/opacity only) and stop when the OS asks for reduced motion.
 */
export const LOADER_TITLE = 'Loading Your Dashboard...';
export const LOADER_TAGLINE = 'Building a Smarter & Safer Society Together';

type Props = {
  logo: ImageSourcePropType; skyline: ImageSourcePropType;
  title?: string; tagline?: string;
  /** Shown instead of the progress bar, e.g. a retry button after a failure. */
  action?: ReactNode;
  /** Note under the bar for a slow start; defaults to appearing after slowAfterMs. */
  slow?: boolean; slowAfterMs?: number;
  active?: boolean; testID?: string;
};

export function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let current = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (current) setReduce(value); }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { current = false; subscription.remove(); };
  }, []);
  return reduce;
}

/**
 * A repeating 0→1 value on the native driver (0→1→0 when bouncing); stays at `still` when motion is off. Each cycle
 * restarts from its completion callback rather than Animated.loop, which stopped after one cycle on react-native-web.
 */
function useLoop(duration: number, run: boolean, still = 0, bounce = false) {
  const [value] = useState(() => new Animated.Value(still));
  useEffect(() => {
    if (!run) { value.setValue(still); return; }
    let stopped = false;
    let current: Animated.CompositeAnimation | undefined;
    const cycle = () => {
      if (stopped) return;
      value.setValue(0);
      const forward = Animated.timing(value, { toValue: 1, duration, easing: bounce ? Easing.inOut(Easing.sin) : Easing.linear, useNativeDriver: true });
      current = bounce ? Animated.sequence([forward, Animated.timing(value, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true })]) : forward;
      current.start(({ finished }) => { if (finished) cycle(); });
    };
    cycle();
    return () => { stopped = true; current?.stop(); };
  }, [bounce, duration, run, still, value]);
  return value;
}

export function BrandLoader({ logo, skyline, title = LOADER_TITLE, tagline = LOADER_TAGLINE, action, slow, slowAfterMs = 8000, active = true, testID }: Props) {
  const { width, height } = useWindowDimensions();
  const reduce = useReduceMotion();
  const animate = active && !reduce;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (action || slow !== undefined || !active) return;
    const timer = setTimeout(() => setLate(true), slowAfterMs);
    return () => clearTimeout(timer);
  }, [action, active, slow, slowAfterMs]);
  const showSlow = !action && (slow ?? late);

  const size = Math.min(width * 0.68, height * 0.36, 300);
  const barWidth = Math.min(300, width * 0.72);
  const outer = useLoop(9000, animate);
  const middle = useLoop(13000, animate);
  const inner = useLoop(18000, animate);
  const breathe = useLoop(1600, animate, 0, true);
  const sweep = useLoop(1700, animate);
  const spin = (value: Animated.Value, reverse = false) => ({ transform: [{ rotate: value.interpolate({ inputRange: [0, 1], outputRange: reverse ? ['360deg', '0deg'] : ['0deg', '360deg'] }) }] });

  return <View style={styles.root} testID={testID} accessibilityRole="progressbar" accessibilityLabel={title} accessibilityState={{ busy: !action }}>
    <LinearGradient colors={['#FFFFFF', '#F3F8FF', '#E8F1FF']} locations={[0, 0.5, 1]} style={StyleSheet.absoluteFill} />
    <Image source={skyline} resizeMode="cover" style={styles.skyline} accessible={false} />
    <LinearGradient colors={['#F3F8FF', '#F3F8FF00']} style={styles.skylineFade} pointerEvents="none" />
    <View style={[styles.blob, { width: size * 1.05, height: size * 1.05, left: -size * 0.42, top: -size * 0.5 }]} pointerEvents="none">
      <LinearGradient colors={['#0B3FCF', '#1A63F0']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: size }]} />
    </View>
    <View style={[styles.blobSoft, { width: size * 0.9, height: size * 0.9, right: -size * 0.45, bottom: height * 0.22, borderRadius: size }]} pointerEvents="none" />
    <Dots />

    <View style={styles.content}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible={false}>
        <Animated.View style={[styles.ring, styles.ringOuter, { borderRadius: size }, spin(outer)]}>
          <View style={[styles.dot, styles.dotCyanGlow, { top: size * 0.146 - 6, left: size * 0.146 - 6 }]} />
        </Animated.View>
        <Animated.View style={[styles.ring, styles.ringMiddle, { margin: size * 0.07, borderRadius: size }, spin(middle, true)]}>
          <View style={[styles.dot, styles.dotNavy, { top: size * 0.43 - 8, right: -8 }]} />
          <View style={[styles.dot, styles.dotCyan, { top: size * 0.43 - 6, left: -6 }]} />
        </Animated.View>
        <Animated.View style={[styles.ring, styles.ringInner, { margin: size * 0.15, borderRadius: size }, spin(inner)]}>
          <View style={[styles.dot, styles.dotSmall, { bottom: size * 0.03, right: size * 0.12 }]} />
        </Animated.View>
        <Animated.View style={[styles.core, { width: size * 0.56, height: size * 0.56, borderRadius: size },
          { transform: [{ scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] }) }] }]}>
          <Image source={logo} style={{ width: size * 0.3, height: size * 0.3 }} resizeMode="contain" accessible={false} />
          <Text style={[styles.wordmark, { fontSize: Math.max(18, size * 0.085) }]} accessible={false}>My<Text style={styles.wordmarkBlue}>Egate</Text></Text>
        </Animated.View>
      </View>

      <View style={styles.copy} accessibilityLiveRegion="polite">
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        <Text style={styles.tagline}>{tagline}</Text>
      </View>

      {action ?? <>
        <View style={[styles.track, { width: barWidth }]}>
          <Animated.View style={[styles.fill, { width: barWidth * 0.46 },
            animate ? { transform: [{ translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-barWidth * 0.48, barWidth * 1.04] }) }] }
              : { left: barWidth * 0.27, opacity: 0.85 }]}>
            <LinearGradient colors={['#0A49EE', '#2F8CFF', '#57C8FF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
        </View>
        <Text style={[styles.slow, { opacity: showSlow ? 1 : 0 }]} accessibilityLiveRegion="polite">
          {showSlow ? 'This is taking longer than usual. Still connecting…' : ' '}
        </Text>
      </>}

      <View style={styles.divider} accessible={false}>
        <View style={styles.dividerLine} /><Ionicons name="business-outline" size={22} color="#34508F" /><View style={styles.dividerLine} />
      </View>
    </View>
  </View>;
}

function Dots() {
  return <View style={styles.dots} pointerEvents="none">
    {Array.from({ length: 20 }, (_, index) => <View key={index} style={styles.gridDot} />)}
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: '#F3F8FF' },
  skyline: { position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', height: '46%', opacity: 0.38 },
  skylineFade: { position: 'absolute', left: 0, right: 0, bottom: '30%', height: '18%' },
  blob: { position: 'absolute', borderRadius: 999, borderWidth: 24, borderColor: '#4D8DFF2E', overflow: 'hidden' },
  blobSoft: { position: 'absolute', backgroundColor: '#DBE8FF99' },
  dots: { position: 'absolute', top: 54, right: 22, width: 104, flexDirection: 'row', flexWrap: 'wrap', gap: 17, opacity: 0.55 },
  gridDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#8FB0FF' },
  content: { alignItems: 'center', gap: 20, paddingHorizontal: 24, paddingBottom: 48 },
  ring: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  ringOuter: { borderWidth: 2, borderColor: '#1D5BEA00', borderTopColor: '#1D5BEA', borderLeftColor: '#59A3FF' },
  ringMiddle: { borderWidth: 1.5, borderColor: '#7FB4FF73', borderRightColor: '#1D6BF3' },
  ringInner: { backgroundColor: '#E3EEFF', borderWidth: 1, borderColor: '#FFFFFFCC', shadowColor: '#2756C7', shadowOpacity: 0.2, shadowRadius: 20, shadowOffset: { width: 0, height: 14 }, elevation: 6 },
  dot: { position: 'absolute', width: 12, height: 12, borderRadius: 6, backgroundColor: '#E9F6FF' },
  dotCyanGlow: { shadowColor: '#3FA2FF', shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  dotNavy: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#1747D6', shadowColor: '#2F6DFF', shadowOpacity: 0.6, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  dotCyan: { backgroundColor: '#2FD0F0', shadowColor: '#6FE3FF', shadowOpacity: 0.9, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  dotSmall: { width: 9, height: 9, borderRadius: 5, shadowColor: '#7FD2FF', shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 3 },
  core: { alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: '#FFFFFFF2', borderWidth: 6, borderColor: '#FFFFFFB3',
    shadowColor: '#1D4FD4', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  wordmark: { color: '#0B1A4A', fontWeight: '800', letterSpacing: -0.4 },
  wordmarkBlue: { color: '#1268F3' },
  copy: { alignItems: 'center', gap: 8 },
  title: { color: '#0B1A4A', fontSize: 24, fontWeight: '700', textAlign: 'center' },
  tagline: { color: '#3F5080', fontSize: 15, textAlign: 'center' },
  track: { height: 12, borderRadius: 6, backgroundColor: '#DFE6FB', overflow: 'hidden' },
  fill: { position: 'absolute', top: 0, bottom: 0, borderRadius: 6, overflow: 'hidden' },
  slow: { minHeight: 18, color: '#3F5080', fontSize: 13, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 },
  dividerLine: { width: 60, height: 1.5, backgroundColor: '#8AA3D8' },
});
