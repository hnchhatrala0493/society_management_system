import { createContext, useContext } from 'react';
import type { StartupDestination } from './initializeApp';

type StartupRouting = {
  destination: StartupDestination;
  markOnboardingComplete: () => void;
};

export const StartupRoutingContext = createContext<StartupRouting | null>(null);

export function useStartupRouting() {
  const routing = useContext(StartupRoutingContext);
  if (!routing) throw new Error('Startup routing requires the root startup provider.');
  return routing;
}
