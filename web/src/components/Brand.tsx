import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import icon from '../../myegate-logo.png';

const api = (import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:5001/api/v1').replace(/\/+$/, '');
type PublicBrand = { icon?: string; primaryLogo?: string; favicon?: string };
export function usePublicBrand() {
  return useQuery({ queryKey: ['platform-settings', 'public-branding'],
    queryFn: async ({ signal }) => {
      const result = await fetch(api + '/public/branding', { signal, credentials: 'omit' });
      if (!result.ok) throw new Error('Platform branding unavailable');
      return (await result.json()).data as PublicBrand;
    }, staleTime: 120000 }).data;
}
function toAsset(value: string) {
  return value.startsWith('/') ? new URL(value, new URL(api, window.location.origin)).href : value;
}
export function PublicFavicon() {
  const favicon = usePublicBrand()?.favicon;
  useEffect(() => {
    const element = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!element || !favicon) return;
    const prior = element.href;
    element.href = toAsset(favicon);
    return () => { element.href = prior; };
  }, [favicon]);
  return null;
}
export function Brand({ compact = false }: { compact?: boolean }) {
  const branding = usePublicBrand();
  const configured = branding?.icon || branding?.primaryLogo;
  return <div className="brand"><img src={configured ? toAsset(configured) : icon} alt={compact ? 'MyEgate' : ''}
    onError={event => { if (configured && !event.currentTarget.src.endsWith(icon)) event.currentTarget.src = icon; }} />
    <span hidden={compact}>My<span>Egate</span></span></div>;
}
