import { usePathname } from 'expo-router';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { myEgateEmblem } from '../branding';
import { BrandLoader } from '../guard/BrandLoader';
import { GuardButton } from '../guard/ui';
import { pageLoader, pageTitle } from './page-loader';

const skyline = require('../../assets/splash/society-entrance.webp');

/*
 * The Guard App's single global page loader, mounted once in the root layout. Only route changes open a loading
 * window (sign-in → workspace and back). Gate work inside the workspace — visitor entry, approvals, checkout, scans,
 * refreshes and polling — happens on one route and is never covered. "/" is the start-up screen, which shows the same
 * loader itself while the session is restored. Retry remounts the screens so they request their data again.
 */
export function GlobalPageLoader({ onRetry }: { onRetry: () => void }) {
  const pathname = usePathname();
  const enabled = pathname !== '/';
  const state = useSyncExternalStore(pageLoader.subscribe, pageLoader.getState);
  useLayoutEffect(() => {
    if (enabled) pageLoader.begin(pageTitle(pathname));
    else pageLoader.dismiss();
  }, [enabled, pathname]);
  useEffect(() => () => pageLoader.dismiss(), []);

  // Fades out after the page is ready; `faded` is the navigation whose fade-out has finished.
  const [opacity] = useState(() => new Animated.Value(1));
  const [faded, setFaded] = useState(0);
  const { navigation, visible } = state;
  useEffect(() => {
    if (visible) { opacity.setValue(1); return; }
    const fade = Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true });
    fade.start(({ finished }) => { if (finished) setFaded(navigation); });
    return () => fade.stop();
  }, [navigation, opacity, visible]);
  if (!enabled || (!visible && faded === navigation)) return null;

  const failure = state.failure;
  const retry = () => { pageLoader.begin(state.title); onRetry(); };
  return <Animated.View style={[StyleSheet.absoluteFill, styles.layer, { opacity }]} pointerEvents={state.visible ? 'auto' : 'none'}>
    <BrandLoader logo={myEgateEmblem} skyline={skyline} key={failure ? 'failed' : 'loading'}
      title={failure ? (failure.kind === 'timeout' ? 'This is taking too long' : 'This screen could not be loaded') : state.title}
      tagline={failure?.message}
      action={failure ? <View style={styles.actions}>
        <GuardButton label="Retry" onPress={retry} />
        <GuardButton label="Continue" secondary onPress={() => pageLoader.dismiss()} />
      </View> : undefined} testID="global-page-loader" />
  </Animated.View>;
}

const styles = StyleSheet.create({
  layer: { zIndex: 1000, elevation: 1000 },
  actions: { width: 260, maxWidth: '84%', gap: 10 },
});
