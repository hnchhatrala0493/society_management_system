import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, FadeIn, FadeInUp, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
import { myEgateEmblem } from '../branding';
import { Button, Glyph } from '../ui';
import { SPLASH_CONFIG } from './config';
import type { StartupPhase } from './initializeApp';

const palette = { navy: '#081538', royal: '#0646F5', sky: '#B6DDFF', light: '#F8FAFF', lavender: '#E7E5FF', track: '#D8DFFF', muted: '#53617D' };
const background = ['#148AFA', palette.sky, palette.light, palette.lavender] as const;
const progress = ['#1438FF', '#0085FF'] as const;
const entrance = require('../../assets/splash/society-entrance.webp');
const topWave = require('../../assets/splash/background-wave-top.png');
const bottomWave = require('../../assets/splash/background-wave-bottom.png');

const preparationCopy = [
  ['Initializing MyEgate...', 'Setting up your society experience...'],
  ['Preparing MyEgate...', 'Getting the app ready to open...'],
  ['Preparing your experience...', 'MyEgate will be ready shortly...'],
  ['Almost ready...', 'Finishing startup preparation...'],
  ['Getting things ready...', 'Preparing your MyEgate experience...'],
] as const;
const progressMilestones = [0.20, 0.40, 0.60, 0.85, 0.96];
const stageDuration = SPLASH_CONFIG.TARGET_DURATION / progressMilestones.length;

type Props = { phase: StartupPhase; exiting: boolean; visible: boolean; waiting: boolean; failed: boolean; onReady: () => void; onExitComplete: () => void; onRetry: () => void };

export function AppLoadingScreen({ phase, exiting, visible, waiting, failed, onReady, onExitComplete, onRetry }: Props) {
  const reducedMotion = useReducedMotion();
  const { height, width } = useWindowDimensions();
  const containerWidth = Math.min(width, 640);
  const opacity = useSharedValue(1);
  const logoIn = useSharedValue(reducedMotion ? 1 : 0);
  const sloganIn = useSharedValue(reducedMotion ? 1 : 0);
  const float = useSharedValue(0);
  const [stage, setStage] = useState(0);
  const status = stage === 1 && phase === 'session'
    ? ['Restoring your settings...', 'Getting the app ready to open...']
    : preparationCopy[stage];
  const compact = height < 700;
  const sloganFontSize = containerWidth < 370 ? 16 : 18;
  const lineWidth = containerWidth < 370 ? 30 : 36;

  useEffect(() => {
    if (!exiting) {
      opacity.set(1);
      return;
    }
    if (reducedMotion) {
      onExitComplete();
      return;
    }
    opacity.set(withTiming(0, { duration: SPLASH_CONFIG.EXIT_ANIMATION_DURATION }, finished => {
      if (finished) scheduleOnRN(onExitComplete);
    }));
    return () => cancelAnimation(opacity);
  }, [exiting, onExitComplete, opacity, reducedMotion]);

  useEffect(() => {
    if (!visible) return;
    logoIn.set(reducedMotion ? 1 : withTiming(1, { duration: SPLASH_CONFIG.LOGO_ANIMATION_DURATION, easing: Easing.out(Easing.cubic) }));
    sloganIn.set(reducedMotion ? 1 : withDelay(
      SPLASH_CONFIG.LOGO_ANIMATION_DURATION,
      withTiming(1, { duration: 600, easing: Easing.out(Easing.cubic) }),
    ));
    return () => {
      cancelAnimation(logoIn);
      cancelAnimation(sloganIn);
    };
  }, [logoIn, reducedMotion, sloganIn, visible]);

  useEffect(() => {
    if (!visible) return;
    const timers = preparationCopy.slice(1).map((_, index) =>
      setTimeout(() => setStage(index + 1), stageDuration * (index + 1)));
    return () => timers.forEach(clearTimeout);
  }, [visible]);

  useEffect(() => {
    if (!visible || exiting || failed || reducedMotion) return;
    float.set(withRepeat(withTiming(1, { duration: 2600, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => cancelAnimation(float);
  }, [exiting, failed, float, reducedMotion, visible]);

  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  const logoStyle = useAnimatedStyle(() => ({ opacity: logoIn.get(), transform: [{ translateY: -3 * float.get() }, { scale: 0.85 + logoIn.get() * 0.15 }] }));

  const sloganStyle = useAnimatedStyle(() => ({
    opacity: sloganIn.get(),
    transform: [{ translateY: 8 * (1 - sloganIn.get()) }],
  }));
  const leftLine = useAnimatedStyle(() => ({
    transform: [{ translateX: lineWidth * (1 - sloganIn.get()) / 2 }, { scaleX: sloganIn.get() }],
  }));
  const rightLine = useAnimatedStyle(() => ({
    transform: [{ translateX: -lineWidth * (1 - sloganIn.get()) / 2 }, { scaleX: sloganIn.get() }],
  }));

  const artMotion = useAnimatedStyle(() => ({ transform: [{ translateY: -2 * float.get() }] }));

  return <Animated.View onLayout={onReady} style={[styles.root, fade]} testID="myegate-startup">
    <LinearGradient colors={background} locations={[0, 0.29, 0.73, 1]} style={StyleSheet.absoluteFill} />
    <Image source={topWave} style={styles.topWave} contentFit="fill" accessible={false} />
    <Image source={bottomWave} style={styles.bottomWave} contentFit="fill" accessible={false} />
    <StatusBar style="light" />
    <SafeAreaView style={styles.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        <View style={[styles.content, { width: containerWidth }]}>
          <View style={[styles.brand, { paddingTop: Math.max(24, height * 0.105) }]}>
            <Animated.View style={[styles.logoGlow, logoStyle]}>
              <Image source={myEgateEmblem} style={{ width: compact ? 76 : 101, height: compact ? 76 : 101 }} contentFit="contain" accessible={false} />
            </Animated.View>
            <Animated.View entering={reducedMotion ? undefined : FadeInUp.duration(500).withInitialValues({ opacity: 0, transform: [{ translateY: 12 }] })}>
              <Text accessibilityRole="header" style={[styles.wordmark, { fontSize: compact ? 41 : 48 }]}>My<Text style={styles.royal}>Egate</Text></Text>
            </Animated.View>
            <Animated.View style={[styles.sloganRow, sloganStyle]}>
              <Animated.View accessible={false} style={[styles.sloganLine, { width: lineWidth }, leftLine]} />
              <Text style={[styles.slogan, { fontSize: sloganFontSize }]}>Smart Living. Secure Community.</Text>
              <Animated.View accessible={false} style={[styles.sloganLine, { width: lineWidth }, rightLine]} />
            </Animated.View>
          </View>
          <Animated.View entering={reducedMotion ? undefined : FadeInUp.duration(800).withInitialValues({ opacity: 0, transform: [{ translateY: 20 }] })} style={[styles.art, { height: Math.min(410, containerWidth * 0.74) }]}>
            <Animated.View style={[StyleSheet.absoluteFill, artMotion]}><Image source={entrance} placeholder={require('../../assets/onboarding/splash-society.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="center" accessible={false} /></Animated.View>
          </Animated.View>
          {failed ? <View style={styles.status}>
            <Glyph name="cloud-offline-outline" size={44} />
            <Text accessibilityRole="alert" style={styles.statusTitle}>Unable to connect</Text>
            <Text style={styles.statusCopy}>MyEgate couldn’t load your app settings. Try again to continue.</Text>
            <View style={styles.retry}><Button label="Retry" onPress={onRetry} /></View>
          </View> : <View style={styles.status}>
            <AnimatedSpinner active={visible && !exiting} reducedMotion={reducedMotion} />
            <Animated.View key={status[0]} entering={reducedMotion ? undefined : FadeIn.duration(260)} style={styles.message} accessibilityLiveRegion="polite">
              <Text accessibilityRole="header" style={styles.statusTitle}>{status[0]}</Text>
              <Text style={styles.statusCopy}>{status[1]}</Text>
            </Animated.View>
            <LoadingProgressBar visible={visible} exiting={exiting} waiting={waiting} reducedMotion={reducedMotion} />
          </View>}
        </View>
      </ScrollView>
    </SafeAreaView>
  </Animated.View>;
}

function AnimatedSpinner({ active, reducedMotion }: { active: boolean; reducedMotion: boolean }) {
  const turn = useSharedValue(0);
  useEffect(() => {
    if (active && !reducedMotion) turn.set(withRepeat(withTiming(360, { duration: SPLASH_CONFIG.SPINNER_DURATION, easing: Easing.linear }), -1));
    return () => cancelAnimation(turn);
  }, [active, reducedMotion, turn]);
  const rotate = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));
  return <Animated.View style={rotate} aria-hidden>
    <Svg width={42} height={42} viewBox="0 0 44 44">
      <Defs><SvgGradient id="spinner" x1="0%" y1="80%" x2="88%" y2="16%">
        <Stop offset="0" stopColor="#B6DDFF" stopOpacity={0.35} />
        <Stop offset="0.45" stopColor="#72A7FF" />
        <Stop offset="1" stopColor={palette.royal} />
      </SvgGradient></Defs>
      <Path d="M7.28 13.5 A17 17 0 1 0 36.72 13.5" fill="none" stroke="url(#spinner)" strokeWidth={5} strokeLinecap="round" />
    </Svg>
  </Animated.View>;
}

function LoadingProgressBar({ visible, exiting, waiting, reducedMotion }: { visible: boolean; exiting: boolean; waiting: boolean; reducedMotion: boolean }) {
  const fill = useSharedValue(0);
  const sweep = useSharedValue(0);
  const trackWidth = useSharedValue(0);
  useEffect(() => {
    if (!visible) return;
    if (exiting) fill.set(reducedMotion ? 1 : withTiming(1, { duration: 160 }));
    else if (reducedMotion) fill.set(0.5);
    else fill.set(withSequence(...progressMilestones.map(value => withTiming(value, { duration: stageDuration, easing: Easing.linear }))));
    return () => cancelAnimation(fill);
  }, [exiting, fill, reducedMotion, visible]);

  useEffect(() => {
    if (!waiting || exiting || reducedMotion) return;
    sweep.set(withRepeat(withTiming(1, { duration: 1350, easing: Easing.inOut(Easing.quad) }), -1, true));
    return () => cancelAnimation(sweep);
  }, [exiting, reducedMotion, sweep, waiting]);

  const fillStyle = useAnimatedStyle(() => ({ width: trackWidth.get() * fill.get() }));
  const sweepStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (sweep.get() * 0.67 - 0.26) * trackWidth.get() }] }));
  return <View accessibilityRole="progressbar" accessibilityLabel="Loading MyEgate" style={styles.track} onLayout={event => trackWidth.set(event.nativeEvent.layout.width)}>
    <Animated.View style={[styles.fill, fillStyle]}>
      <LinearGradient colors={progress} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
      {waiting && !exiting && !reducedMotion && <Animated.View style={[styles.sweep, sweepStyle]}>
        <LinearGradient colors={['#FFFFFF00', '#FFFFFF78', '#FFFFFF00']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
      </Animated.View>}
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1 },
  content: { flexGrow: 1, alignSelf: 'center', alignItems: 'center', paddingBottom: 53 },
  topWave: { position: 'absolute', top: 0, width: '100%', height: '24%' },
  bottomWave: { position: 'absolute', bottom: 0, width: '100%', height: '13%' },
  brand: { width: '100%', alignItems: 'center', paddingHorizontal: 20, zIndex: 1 },
  logoGlow: { alignItems: 'center', justifyContent: 'center', borderRadius: 70, backgroundColor: '#FFFFFF28', boxShadow: '0px 0px 30px 13px rgba(255,255,255,0.52)' },
  wordmark: { color: palette.navy, fontWeight: '900', fontStyle: 'italic', letterSpacing: -1.6, textAlign: 'center' },
  royal: { color: palette.royal },
  sloganRow: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 10 },
  slogan: { flexShrink: 1, color: palette.navy, fontWeight: '600', fontStyle: 'italic', textAlign: 'center' },
  sloganLine: { flexShrink: 0, height: 1.5, borderRadius: 1, backgroundColor: '#0052E0' },
  art: { width: '100%', marginTop: -5 },
  status: { width: '100%', marginTop: -8, alignItems: 'center', gap: 8, paddingHorizontal: 20, zIndex: 1 },
  message: { alignItems: 'center', gap: 8 },
  statusTitle: { color: palette.navy, fontSize: 22, fontWeight: '700', textAlign: 'center' },
  statusCopy: { color: palette.muted, fontSize: 14, textAlign: 'center' },
  track: { marginTop: 12, width: '84%', height: 8, borderRadius: 8, backgroundColor: palette.track, overflow: 'hidden' },
  sweep: { position: 'absolute', width: '48%', height: '100%' },
  fill: { height: '100%', borderRadius: 8, overflow: 'hidden' },
  retry: { width: '84%', marginTop: 6 },
});
