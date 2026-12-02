export function administratorHome(platformAdmin: boolean, pathname: string) {
  const platformPath = pathname === '/super-admin' || pathname.startsWith('/super-admin/');
  if (platformAdmin && !platformPath) return '/super-admin/dashboard';
  if (!platformAdmin && platformPath) return '/admin/dashboard';
}

export function portalGate(state: { resolved: boolean; signedIn: boolean; loading: boolean; status?: number; societyCount: number; selected: boolean }) {
  if (!state.resolved) return 'loading';
  if (!state.signedIn) return 'login';
  if (state.loading) return 'loading';
  if (state.status === 403) return 'unauthorized';
  if (state.status === 401) return 'expired';
  if (state.status || state.societyCount === 0) return 'error';
  return state.selected ? 'portal' : 'societies';
}
