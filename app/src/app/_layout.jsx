import { Stack, usePathname } from 'expo-router';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppLoadingScreen } from '../startup/AppLoadingScreen';
import { GlobalPageLoader } from '../loading/GlobalPageLoader';
import { MaintenanceGate } from '../maintenance';
import { usePushNotifications } from '../push';
import { hideNativeSplash } from '../startup/nativeSplash';
import { StartupRoutingContext } from '../startup/routing';
import { useAppInitialization } from '../startup/useAppInitialization';
import { color } from '../theme';
import { VisitProvider, useVisits } from '../visits';

export default function Layout() {
  return <VisitProvider><StartupRoot /></VisitProvider>;
}

function StartupRoot() {
  const { demoSignedIn } = useVisits();
  const [visible, setVisible] = useState(false);
  const [onboardingCompleted, setOnboardingCompleted] = useState(false);
  // Bumped by Retry on the global loader's error screen: remounts the screens so they request their data again.
  const [reloadKey, setReloadKey] = useState(0);
  const visibleFrame = useRef(/** @type {number | null} */ (null));
  const { state, exiting, canShowRoutes, isMinimumSplashTimeCompleted, isTargetSplashTimeCompleted, retry, setSplashAnimationCompleted } = useAppInitialization(demoSignedIn, visible);
  const pathname = usePathname();
  usePushNotifications(canShowRoutes && !['/', '/welcome', '/login'].includes(pathname));

  const onSplashLayout = useCallback(() => {
    if (visible || visibleFrame.current !== null) return;
    visibleFrame.current = requestAnimationFrame(() => {
      hideNativeSplash();
      setVisible(true);
      visibleFrame.current = null;
    });
  }, [visible]);

  useEffect(() => () => {
    if (visibleFrame.current !== null) cancelAnimationFrame(visibleFrame.current);
  }, []);

  const onSplashExit = useCallback(() => setSplashAnimationCompleted(true), [setSplashAnimationCompleted]);
  const destination = state.status === 'ready' ? state.destination : 'welcome';

  return <StartupRoutingContext.Provider value={{
    destination: onboardingCompleted ? '/login' : destination,
    markOnboardingComplete: () => setOnboardingCompleted(true),
  }}>
    <View style={styles.root}>
      <Stack
        screenLayout={({ children }) => canShowRoutes ? <Fragment key={reloadKey}>{children}</Fragment> : <View style={styles.root} />}
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bg } }}
      >
        <Stack.Screen name="index" options={{ contentStyle: { backgroundColor: '#B6DDFF' }, animation: 'none' }} />
      </Stack>
      {/* The active society's Resident App maintenance mode covers every screen except sign-in and switching society. */}
      <MaintenanceGate enabled={canShowRoutes && !demoSignedIn} />
      <GlobalPageLoader enabled={canShowRoutes} onRetry={() => setReloadKey(key => key + 1)} />
      {!canShowRoutes && <View style={StyleSheet.absoluteFill}>
        <AppLoadingScreen
          phase={state.status === 'loading' ? state.phase : state.status === 'ready' ? 'finalizing' : 'initializing'}
          exiting={exiting}
          visible={visible}
          waiting={isTargetSplashTimeCompleted && state.status === 'loading'}
          failed={state.status === 'error' && isMinimumSplashTimeCompleted}
          onReady={onSplashLayout}
          onExitComplete={onSplashExit}
          onRetry={retry}
        />
      </View>}
    </View>
  </StartupRoutingContext.Provider>;
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: '#B6DDFF' } });
