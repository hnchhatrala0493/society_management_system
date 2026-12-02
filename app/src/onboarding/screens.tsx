import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import Animated, { FadeIn, ZoomIn, useAnimatedStyle, useReducedMotion, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { color, gradients } from '../theme';
import { useVisits } from '../visits';
import { Artwork, MyEgateBrand, type Scene } from './Artwork';
import Svg, { Path } from 'react-native-svg';
import { completeOnboarding } from './storage';
import { useStartupRouting } from '../startup/routing';

const colors = { blue: color.primary, navy: color.ink, secondary: color.muted, inactive: '#C4D2F4' };
const background = ['#EEF4FF', '#F3F1FF', '#FFFFFF'] as const;
const buttonGradient = gradients.primary;

type Slide = { scene: Scene; first: string; prefix?: string; accent: string; description: string; icon: 'people-outline' | 'cube-outline' | 'notifications-outline' };

const slides: Slide[] = [
  { scene: 'visitor', first: 'Manage Visitors', accent: 'with Ease', description: 'Allow, track and manage your society visitors securely.', icon: 'people-outline' },
  { scene: 'delivery', first: 'Track Deliveries', accent: 'Safely', description: 'Get notified about your parcels and courier deliveries.', icon: 'cube-outline' },
  { scene: 'community', first: 'Stay Connected', prefix: 'with ', accent: 'Your Society', description: 'Receive important notices, announcements and updates.', icon: 'notifications-outline' },
];

export function Startup() {
  const { demoSignedIn } = useVisits();
  const { destination } = useStartupRouting();
  const [showSlides, setShowSlides] = useState(false);

  if (demoSignedIn) return <Redirect href="/home" />;
  if (destination === '/login') return <Redirect href="/login" />;
  if (showSlides) return <Onboarding />;
  return <WelcomeLanding onStart={() => setShowSlides(true)} />;
}

function Atmosphere({ dim = false }: { dim?: boolean }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, dim && { opacity: 0.19 }]} aria-hidden>
    <Svg width="100%" height="38%" viewBox="0 0 420 280" preserveAspectRatio="none">
      <Path d="M0 0h420v132C334 169 342 89 237 122S74 177 0 139Z" fill="#E5E9FD" opacity={0.77} />
      <Path d="M0 0h420v77c-79 35-159-20-234 20S68 135 0 98Z" fill="#D9E9FF" opacity={0.75} />
    </Svg>
  </View>;
}

function Onboarding() {
  const { markOnboardingComplete } = useStartupRouting();
  const { width, height } = useWindowDimensions();
  const pageWidth = Math.min(width, 520);
  const reducedMotion = useReducedMotion();
  const pages = useRef<ScrollViewInstance>(null);
  const currentPage = useRef(0);
  const requestedPage = useRef<number | null>(null);
  const saving = useRef(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => pages.current?.scrollTo({ x: currentPage.current * pageWidth, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [pageWidth]);

  async function finish() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(false);
    try {
      await completeOnboarding();
      markOnboardingComplete();
    } catch {
      setError(true);
      AccessibilityInfo.announceForAccessibility('Could not save your progress. Please try again.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function goTo(index: number) {
    requestedPage.current = index;
    currentPage.current = index;
    setActive(index);
    pages.current?.scrollTo({ x: pageWidth * index, animated: !reducedMotion });
  }

  return <LinearGradient colors={background} style={styles.flex}><Atmosphere /><SafeAreaView style={styles.flex} testID="myegate-onboarding">
    <StatusBar style="dark" />
    <View style={[styles.shell, { width: pageWidth }]}>
      <View style={styles.topbar}>
        <Pressable accessibilityRole="button" disabled={busy} hitSlop={8} onPress={() => void finish()} style={({ pressed }) => [styles.skip, pressed && styles.pressed]}>
          <Text style={styles.link}>Skip</Text>
        </Pressable>
      </View>
      <ScrollView ref={pages} horizontal pagingEnabled showsHorizontalScrollIndicator={false} bounces={false} scrollEventThrottle={32} style={styles.flex} testID="onboarding-pages" onScrollBeginDrag={() => { requestedPage.current = null; }} onScroll={({ nativeEvent }) => {
        const next = Math.max(0, Math.min(slides.length - 1, Math.round(nativeEvent.contentOffset.x / pageWidth)));
        if (requestedPage.current !== null) {
          if (Math.abs(nativeEvent.contentOffset.x - requestedPage.current * pageWidth) > 1) return;
          requestedPage.current = null;
        }
        if (next !== currentPage.current) {
          currentPage.current = next;
          setActive(next);
        }
      }}>
        {slides.map((slide, index) => <OnboardingSlide
          key={slide.scene}
          slide={slide}
          active={active === index}
          width={pageWidth}
          artHeight={Math.min(410, Math.max(155, height * 0.43))}
          reducedMotion={reducedMotion}
        />)}
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.pagination} accessibilityLabel={`Page ${active + 1} of ${slides.length}`} accessible>
          {slides.map((slide, index) => <PaginationIndicator key={slide.scene} active={index === active} reducedMotion={reducedMotion} />)}
        </View>
        {error && <Text accessibilityRole="alert" style={styles.error}>Could not save your progress. Please try again.</Text>}
        <OnboardingButton label={busy ? 'Saving…' : active === slides.length - 1 ? 'Get Started' : 'Next'} disabled={busy} onPress={() => active === slides.length - 1 ? void finish() : goTo(active + 1)} />
      </View>
    </View>
  </SafeAreaView></LinearGradient>;
}

function OnboardingSlide({ slide, active, width, artHeight, reducedMotion }: {
  slide: Slide;
  active: boolean;
  width: number;
  artHeight: number;
  reducedMotion: boolean;
}) {
  return <ScrollView
    style={{ width, flexGrow: 0, flexShrink: 0 }}
    contentContainerStyle={styles.slide}
    showsVerticalScrollIndicator={false}
    aria-hidden={!active}
    importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
  >
    <View style={[styles.art, { height: artHeight }]}>
      {active && !reducedMotion
        ? <Animated.View entering={FadeIn.duration(260)} style={styles.flex}><Animated.View entering={ZoomIn.duration(260).withInitialValues({ transform: [{ scale: 0.97 }] })} style={styles.flex}><Artwork scene={slide.scene} /></Animated.View></Animated.View>
        : <Artwork scene={slide.scene} />}
    </View>
    <View style={styles.featureIcon} aria-hidden><Ionicons name={slide.icon} color={colors.blue} size={27} /></View>
    <Text accessibilityRole="header" style={styles.heading}>{slide.first}{'\n'}{slide.prefix}<Text style={styles.accent}>{slide.accent}</Text></Text>
    <Text style={styles.description}>{slide.description}</Text>
  </ScrollView>;
}

function PaginationIndicator({ active, reducedMotion }: { active: boolean; reducedMotion: boolean }) {
  const indicator = useAnimatedStyle(() => ({
    transform: [{ scale: reducedMotion ? (active ? 1 : 0.92) : withTiming(active ? 1 : 0.92, { duration: 170 }) }],
  }), [active, reducedMotion]);
  return <Animated.View style={[styles.dot, indicator]}>{active && <LinearGradient colors={buttonGradient} style={StyleSheet.absoluteFill} />}</Animated.View>;
}

function OnboardingButton({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, (pressed || disabled) && styles.pressed]}>
    <LinearGradient colors={buttonGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.buttonFill}>
      <Text style={styles.buttonText}>{label}</Text>
      {!disabled && <Ionicons name="arrow-forward" color="#FFFFFF" size={20} style={styles.arrow} />}
    </LinearGradient>
  </Pressable>;
}

export function Welcome() {
  return <WelcomeLanding onStart={() => router.replace('/')} />;
}

function WelcomeLanding({ onStart }: { onStart: () => void }) {
  const reducedMotion = useReducedMotion();
  return <LinearGradient colors={gradients.welcome} style={styles.flex}>
    <Atmosphere dim />
    <SafeAreaView style={styles.flex}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.welcome}>
        <View style={styles.welcomeBrand}><MyEgateBrand compact /></View>
        <Animated.View entering={reducedMotion ? undefined : FadeIn.duration(360)} style={styles.welcomeArt}><Artwork scene="visitor" /></Animated.View>
        <Text style={styles.welcomeLead}>Welcome to</Text>
        <Text accessibilityRole="header" style={styles.welcomeTitle}>MyEgate</Text>
        <Text style={styles.welcomeLead}>Smart Living. Secure Community.</Text>
        <View style={styles.welcomeActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Get Started" onPress={onStart} style={({ pressed }) => [styles.whiteButton, pressed && styles.pressed]}><Text style={styles.whiteButtonText}>Get Started</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="I Already Have an Account" onPress={() => router.push('/login')} style={({ pressed }) => [styles.welcomeOutline, pressed && styles.pressed]}><Text style={styles.welcomeOutlineText}>I Already Have an Account</Text></Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  </LinearGradient>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shell: { flex: 1, alignSelf: 'center' },
  topbar: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 24, minHeight: 54 },
  skip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  link: { fontSize: 17, fontWeight: '600', color: colors.blue },
  slide: { flexGrow: 1, paddingHorizontal: 22, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', gap: 9 },
  art: { width: '100%', maxWidth: 500 },
  heading: { color: colors.navy, fontSize: 30, lineHeight: 35, fontWeight: '800', letterSpacing: -0.85, textAlign: 'center', maxWidth: 400 },
  featureIcon: { width: 54, height: 54, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', boxShadow: '0px 5px 18px rgba(31, 78, 174, 0.12)' },
  accent: { color: colors.blue },
  description: { color: colors.secondary, fontSize: 16, lineHeight: 24, textAlign: 'center', maxWidth: 350 },
  footer: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 18, gap: 17 },
  pagination: { minHeight: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 14 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.inactive, overflow: 'hidden' },
  button: { borderRadius: 32, boxShadow: '0px 5px 14px rgba(0, 82, 217, 0.20)' },
  pressed: { opacity: 0.74 },
  buttonFill: { minHeight: 58, borderRadius: 32, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48, paddingVertical: 12 },
  buttonText: { fontSize: 18, fontWeight: '700', color: '#FFFFFF', textAlign: 'center' },
  arrow: { position: 'absolute', right: 19 },
  welcome: { flexGrow: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 22, gap: 9 },
  welcomeArt: { width: '100%', maxWidth: 410, aspectRatio: 1.45 },
  welcomeBrand: { paddingHorizontal: 13, paddingVertical: 5, borderRadius: 18, backgroundColor: '#F5F8FF' },
  welcomeLead: { color: '#E7F0FF', fontSize: 16, lineHeight: 23, textAlign: 'center' },
  welcomeTitle: { color: '#FFFFFF', fontSize: 46, fontWeight: '900', letterSpacing: -1.4 },
  welcomeActions: { width: '100%', marginTop: 14, gap: 10 },
  whiteButton: { minHeight: 54, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 28 },
  whiteButtonText: { color: color.primary, fontSize: 16, fontWeight: '800' },
  welcomeOutline: { minHeight: 54, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#AABFFF', borderRadius: 28 },
  welcomeOutlineText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  error: { color: '#9F243E', fontSize: 14, textAlign: 'center' },
});
