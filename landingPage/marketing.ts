export function campaign(search: string) {
  const query = new URLSearchParams(search);
  return Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign'].flatMap(key => {
    const value = query.get(key)?.replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 100);
    return value ? [[key, value]] : [];
  }));
}

export function analyticsConsent(value?: 'allow' | 'decline') {
  try {
    if (value) localStorage.setItem('myegate-analytics', value);
    return localStorage.getItem('myegate-analytics');
  } catch { return null; }
}

export function track(event: 'demo_click' | 'demo_submitted' | 'pricing_monthly' | 'pricing_yearly' | 'video_view' | 'google_play_click' | 'early_access_click' | 'early_access_submitted') {
  const endpoint = import.meta.env.VITE_ANALYTICS_ENDPOINT?.trim();
  if (endpoint && analyticsConsent() === 'allow' && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl !== true && navigator.doNotTrack !== '1') {
    void fetch(endpoint, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event }) }).catch(() => {});
  }
}
