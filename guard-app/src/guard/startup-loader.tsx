import type { ReactNode } from 'react';
import { myEgateEmblem } from '../branding';
import { BrandLoader } from './BrandLoader';

const skyline = require('../../assets/splash/society-entrance.webp');

/** Guard App start-up loader: session restore and the first dashboard load only, never over gate operations. */
export function GuardStartupLoader({ title, tagline, action }: { title?: string; tagline?: string; action?: ReactNode }) {
  return <BrandLoader logo={myEgateEmblem} skyline={skyline} title={title} tagline={tagline} action={action} testID="guard-startup" />;
}
