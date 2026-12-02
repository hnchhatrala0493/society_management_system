export function campaign(search: string) {
  const query = new URLSearchParams(search);
  return Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign'].flatMap(key => {
    const value = query.get(key)?.replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 100);
    return value ? [[key, value]] : [];
  }));
}

export function track(event: 'demo_click' | 'demo_submitted') {
  const endpoint = import.meta.env.VITE_ANALYTICS_ENDPOINT?.trim();
  if (endpoint && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl !== true && navigator.doNotTrack !== '1') {
    void fetch(endpoint, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event }) }).catch(() => {});
  }
}
