import { hasCompletedOnboarding } from '../onboarding/storage';
import { SPLASH_CONFIG } from './config';
import { endSession, restoreSession } from '../services/api';

export type StartupDestination = 'welcome' | '/login' | '/home';
export type StartupPhase = 'initializing' | 'session' | 'finalizing';

export async function initializeApp(demoSignedIn: boolean, onPhase: (phase: StartupPhase) => void, signal?: AbortSignal): Promise<StartupDestination> {
  if (demoSignedIn) return '/home';
  onPhase('session');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const [completed, account] = await Promise.race([
      Promise.all([hasCompletedOnboarding(), restoreSession()]),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error('Startup cancelled'));
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort);
        timer = setTimeout(() => reject(new Error('Startup settings timed out')), SPLASH_CONFIG.INITIALIZATION_TIMEOUT);
      }),
    ]);
    onPhase('finalizing');
    if (account?.user.roles.includes('SECURITY_GUARD')) {
      void endSession().catch(() => {});
      return '/login';
    }
    if (account) return '/home';
    return completed ? '/login' : 'welcome';
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}
