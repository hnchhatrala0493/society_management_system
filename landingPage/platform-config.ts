import { createContext, useContext } from 'react';

export type LandingConfig = {
  heroHeading?: string; heroDescription?: string; heroImage?: string; demoVideo?: string; earlyAccess?: boolean;
  pricingVisible?: boolean; linkedin?: string; seoTitle?: string; seoDescription?: string; footer?: string;
  platformName?: string; supportEmail?: string; demoEnabled?: boolean; maintenanceAnnouncement?: string;
  branding?: { primaryLogo?: string; icon?: string; favicon?: string; socialImage?: string; primaryColor?: string; secondaryColor?: string; accentColor?: string };
};
const origin = (import.meta.env.VITE_DEMO_API_ORIGIN ?? '').replace(/\/+$/, '');
export const configAsset = (value: string) => value.startsWith('/') ? origin + value : value;
export const PlatformConfig = createContext<LandingConfig>({});
export const usePlatform = () => useContext(PlatformConfig);
export async function loadPlatform(signal: AbortSignal) {
  const response = await fetch(origin + '/api/v1/public/landing-config', { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('Public platform configuration unavailable');
  const payload = await response.json();
  if (!payload?.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) throw new Error('Invalid platform configuration');
  return payload.data as LandingConfig;
}
