import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { myEgateEmblem } from '../branding';
import { BrandLoader } from '../components/BrandLoader';
import { Button } from '../ui';
import { SPLASH_CONFIG } from './config';
import type { StartupPhase } from './initializeApp';

const skyline = require('../../assets/splash/society-entrance.webp');

/*
 * Resident App start-up: the MyEgate orbit loader while settings and the session are restored, a retry screen if that
 * fails, and a short fade into the first route. Real progress is unknown, so the bar is indeterminate.
 */
type Props = { phase: StartupPhase; exiting: boolean; visible: boolean; waiting: boolean; failed: boolean; onReady: () => void; onExitComplete: () => void; onRetry: () => void };

export function AppLoadingScreen({ exiting, visible, waiting, failed, onReady, onExitComplete, onRetry }: Props) {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(1);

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

  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return <Animated.View onLayout={onReady} style={[styles.root, fade]} testID="myegate-startup">
    <StatusBar style="dark" />
    <BrandLoader logo={myEgateEmblem} skyline={skyline} active={visible && !exiting} slow={waiting}
      title={failed ? 'Unable to connect' : undefined}
      tagline={failed ? 'MyEgate couldn’t load your app settings. Try again to continue.' : undefined}
      action={failed ? <View style={styles.retry}>
        <Text accessibilityRole="alert" style={styles.hidden}>Unable to connect</Text>
        <Button label="Retry" onPress={onRetry} />
      </View> : undefined} />
  </Animated.View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  retry: { width: 260, maxWidth: '84%' },
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
