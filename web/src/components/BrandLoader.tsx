import { Building2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import logo from '../assets/myegate-logo-256.png';
import skyline from '../assets/society-entrance.webp';

/*
 * MyEgate loading language (approved "Premium Orbit Ring + Glassmorphism" design).
 *
 * BrandLoader   full screen, only for application start: session restore, first workspace bootstrap, lazy shells.
 * InlineLoader  a section or panel waiting for its own request (skeletons stay the default for page content).
 *
 * The progress bar is indeterminate: real progress is unknown, so no percentage is ever shown. All motion is CSS
 * transforms/opacity (compositor only) and stops under prefers-reduced-motion.
 */
export const LOADER_TAGLINE = 'Building a Smarter & Safer Society Together';

export function BrandLoader({ title = 'Loading Your Dashboard...', tagline = LOADER_TAGLINE, slowAfterMs = 8000, overlay = false, leaving = false, children }: {
  title?: string; tagline?: string; slowAfterMs?: number; children?: ReactNode;
  /** Drawn over the signed-in shell by the global page loader instead of as a page of its own. */
  overlay?: boolean; leaving?: boolean;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (children) return;
    const timer = window.setTimeout(() => setSlow(true), slowAfterMs);
    return () => window.clearTimeout(timer);
  }, [children, slowAfterMs]);
  const Root = overlay ? 'div' : 'main';
  return <Root className={'brand-loader' + (overlay ? ' brand-loader-overlay' : '') + (leaving ? ' leaving' : '')} aria-busy={!children}>
    <img className="brand-loader-skyline" src={skyline} alt="" aria-hidden="true" />
    <span className="brand-loader-blob one" aria-hidden="true" /><span className="brand-loader-blob two" aria-hidden="true" />
    <span className="brand-loader-dots" aria-hidden="true" />
    <div className="brand-loader-content">
      <Orbit />
      <div role="status" aria-live="polite" className="brand-loader-copy">
        <h1>{title}</h1>
        <p>{tagline}</p>
      </div>
      {children ?? <>
        <div className="brand-loader-bar" role="progressbar" aria-label={title} aria-busy="true"><span /></div>
        <p className={'brand-loader-slow' + (slow ? ' visible' : '')} aria-live="polite">{slow ? 'This is taking longer than usual. Still connecting…' : ''}</p>
      </>}
      <div className="brand-loader-divider" aria-hidden="true"><span /><Building2 size={22} strokeWidth={1.6} /><span /></div>
    </div>
  </Root>;
}

function Orbit({ size = 'large' }: { size?: 'large' | 'small' }) {
  return <div className={'orbit orbit-' + size} aria-hidden="true">
    <span className="orbit-ring ring-1"><i /></span>
    <span className="orbit-ring ring-2"><i /><i /></span>
    <span className="orbit-ring ring-3"><i /></span>
    <div className="orbit-core">
      <img src={logo} alt="" />
      {size === 'large' && <span className="orbit-wordmark">My<b>Egate</b></span>}
    </div>
  </div>;
}

/** A panel or section waiting for its own data. Use skeletons for page content where the layout is known. */
export function InlineLoader({ label = 'Loading…' }: { label?: string }) {
  return <div className="inline-loader" role="status" aria-live="polite"><Orbit size="small" /><span>{label}</span></div>;
}
