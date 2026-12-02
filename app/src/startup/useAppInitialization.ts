import { useEffect, useState } from 'react';
import { initializeApp, type StartupDestination, type StartupPhase } from './initializeApp';

import { SPLASH_CONFIG } from './config';

const splashDuration = Math.max(SPLASH_CONFIG.MIN_DURATION, SPLASH_CONFIG.TARGET_DURATION);

type Initialization =
  | { status: 'loading'; phase: StartupPhase }
  | { status: 'ready'; destination: StartupDestination }
  | { status: 'error' };

export function useAppInitialization(demoSignedIn: boolean, visible: boolean) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Initialization>({ status: 'loading', phase: 'initializing' });
  const [isMinimumSplashTimeCompleted, setMinimumSplashTimeCompleted] = useState(false);
  const [isTargetSplashTimeCompleted, setTargetSplashTimeCompleted] = useState(false);
  const [isSplashAnimationCompleted, setSplashAnimationCompleted] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const minimum = setTimeout(() => setMinimumSplashTimeCompleted(true), SPLASH_CONFIG.MIN_DURATION);
    const target = setTimeout(() => setTargetSplashTimeCompleted(true), splashDuration);
    return () => { clearTimeout(minimum); clearTimeout(target); };
  }, [visible]);

  useEffect(() => {
    if (isSplashAnimationCompleted) return;
    let active = true;
    const controller = new AbortController();
    void initializeApp(demoSignedIn, phase => {
      if (active) setState({ status: 'loading', phase });
    }, controller.signal).then(destination => {
      if (active) setState({ status: 'ready', destination });
    }).catch(() => {
      if (active) setState({ status: 'error' });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt, demoSignedIn, isSplashAnimationCompleted]);

  // Authentication is the existing synchronous, in-memory session snapshot.
  const isAuthReady = visible;
  const isAppReady = state.status === 'ready';
  const isOnboardingReady = state.status === 'ready';
  const exiting = isAppReady && isAuthReady && isOnboardingReady && isMinimumSplashTimeCompleted && isTargetSplashTimeCompleted;
  const canShowRoutes = exiting && isSplashAnimationCompleted;

  function retry() {
    setState({ status: 'loading', phase: 'initializing' });
    setAttempt(previous => previous + 1);
  }

  return {
    state, isAppReady, isAuthReady, isOnboardingReady, isMinimumSplashTimeCompleted,
    isSplashAnimationCompleted, isTargetSplashTimeCompleted, exiting, canShowRoutes, retry, setSplashAnimationCompleted,
  };
}
