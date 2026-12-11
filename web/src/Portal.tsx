import { useQuery } from '@tanstack/react-query';
import { Building2, LogOut } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { toast } from 'sonner';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Brand } from './components/Brand';
import { roleLabel } from './format';
import { errorMessage, httpStatus, queryClient } from './api';
import { bootstrap, logout, switchSociety } from './services/auth.service';
import { Button } from './components/ui/button';
import { administratorHome, portalGate } from './guard';
import { useAuth } from './state';
import { PasswordChange } from './PasswordChange';
import { BrandLoader } from './components/BrandLoader';
import { beginPageLoad, GlobalLoader, PageLoadHold } from './loading/GlobalLoader';
import type { Society } from './types';

const Login = lazy(() => import('./Login').then(module => ({ default: module.Login })));
const SuperAdminLayout = lazy(() => import('./components/SuperAdminLayout'));
const SocietyAdminLayout = lazy(() => import('./components/AdminLayout'));
const SocietySetup = lazy(() => import('./setup/SocietySetup'));

export function Portal() {
  const auth = useAuth();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const data = useQuery({ queryKey: ['bootstrap', auth.session?.sessionId], queryFn: ({ signal }) => bootstrap(signal),
    enabled: !!auth.session, refetchInterval: 10000 });
  const options = data.data?.societies ?? [];
  const society = data.data?.activeSociety ?? undefined;
  const gate = portalGate({ resolved: auth.resolved, signedIn: Boolean(auth.session), loading: data.isPending,
    status: data.isError ? httpStatus(data.error) ?? 503 : undefined, societyCount: options.length, selected: !!society });

  async function choose(item: Society) {
    if (busy) return;
    setBusy(true);
    beginPageLoad('Loading ' + item.name + '...');
    try {
      await switchSociety(item.id);
      await queryClient.cancelQueries({ queryKey: ['society'] });
      queryClient.removeQueries({ queryKey: ['society'] });
      await data.refetch();
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  function signOut() {
    void logout().catch(() => toast.error('Signed out locally. Server session revocation could not be confirmed.'));
  }
  if (gate === 'login') return <Suspense fallback={<BrandLoader title="Loading MyEgate..." />}><Login reason={auth.reason} /></Suspense>;
  if (gate === 'loading') return <BrandLoader />;
  if (gate === 'unauthorized' || gate === 'expired') return <main className="gate"><div className="gate-card">
    <h1>{gate === 'expired' ? 'Session expired' : 'Administrator access required'}</h1>
    <p>{gate === 'expired' ? 'Sign in again to continue.' : data.isError ? errorMessage(data.error) : 'Contact your society office to request access.'}</p>
    <Button onClick={() => { void logout(gate).catch(() => toast.error('Server session revocation could not be confirmed.')); }}>Return to sign-in</Button>
  </div></main>;
  // An issued or reset password must be replaced before anything else; the API refuses other requests until then.
  if (data.data?.passwordChangeRequired) return <PasswordChange forced username={data.data.administrator.username} signOut={signOut} />;
  const redirect = data.data && administratorHome(data.data.platformAdmin, location.pathname);
  if (redirect) return <Navigate to={redirect} replace />;
  if (data.data?.platformAdmin) return <Suspense fallback={<BrandLoader />}><SuperAdminLayout administrator={data.data.administrator} links={data.data.navigation} signOut={signOut} /><GlobalLoader /></Suspense>;
  if (!society && data.data?.canSetup && (options.length === 0 || /^\/setup(?:\/|$)/.test(location.pathname))) {
    return <main className="workspace">
      <div className="panel flex items-center justify-between gap-3 mb-4"><Brand />
        <div className="flex gap-3">{options.length > 0 && <Link className="button outline" to="/">Choose active society</Link>}
          <Button variant="outline" onClick={signOut}>Log out</Button></div>
      </div>
      <Suspense fallback={<PageLoadHold><p role="status">Loading setup...</p></PageLoadHold>}><SocietySetup platformAdmin={data.data.platformAdmin} /></Suspense>
      <GlobalLoader />
    </main>;
  }
  if (gate === 'error') return <main className="gate"><div className="gate-card"><h1>Portal unavailable</h1>
    <p role="alert">{data.isError ? errorMessage(data.error) : 'No approved society assignment is available.'}</p>
    <Button onClick={() => void data.refetch()}>Retry</Button> <Button variant="ghost" onClick={signOut}>Log out</Button>
  </div></main>;
  if (gate === 'societies') return <main className="gate"><div className="gate-card">
    <Brand /><h1>Select a society</h1>
    {data.data?.canSetup && <Link className="button outline" to="/setup">Society Setup</Link>}
    <div className="society-list">{options.map(item => <button type="button" disabled={busy} className="society-option" key={item.id} onClick={() => void choose(item)}>
      <Building2 size={20} /><span><strong>{item.name}</strong><small>{roleLabel(item.role)}</small></span>
    </button>)}</div>
    <Button variant="ghost" onClick={signOut}><LogOut size={16} />Log out</Button>
  </div></main>;
  if (!data.data || !society || !auth.session) return null;
  return <Suspense fallback={<BrandLoader />}>
    <SocietyAdminLayout key={auth.session.sessionId} administrator={data.data.administrator} society={society} societies={options}
      sessionId={auth.session.sessionId} canSetup={data.data.canSetup} manageActive={data.data.platformAdmin || data.data.setupSocietyIds.includes(society.id)} platformAdmin={data.data.platformAdmin} switching={busy} choose={choose} signOut={signOut} />
    <GlobalLoader />
  </Suspense>;
}
