import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Building2, ShieldCheck } from 'lucide-react';
import icon from '../../myegate-logo.png';
import scene from '../../society.webp';
import { Button } from '../components/ui/button';
import '../style.css';
import { ChangeMpinForm, ForgotMpinForm, MpinAuthenticationTab, MpinLoginForm, MpinSecuritySettings,
  ResetMpinForm, SetMpinForm, TrustedDevices, type TrustedBrowser } from './forms';

type Screen = 'login' | 'setup' | 'forgot' | 'reset' | 'change' | 'security';
const wait = () => new Promise<void>(resolve => setTimeout(resolve, 250));
const fixtureDevices: TrustedBrowser[] = [
  { id: 'fixture-laptop', name: 'Example laptop', expiresAt: '2030-03-31', lastUsedAt: '2030-03-01' },
  { id: 'fixture-phone', name: 'Example mobile browser', expiresAt: '2030-03-25', lastUsedAt: null },
];

function Preview() {
  const [screen, setScreen] = useState<Screen>('login');
  const [mode, setMode] = useState<'otp' | 'mpin'>('mpin');
  const [enabled, setEnabled] = useState(true);
  const [devices, setDevices] = useState(fixtureDevices);
  return <main className="auth-layout mpin-preview">
    <section className="auth-form">
      <div className="auth-wordmark"><div className="brand"><img src={icon} alt="" /><span>My<span>Egate</span></span></div></div>
      <div className="auth-card">
        <div className="auth-mark"><ShieldCheck size={23} /></div>
        <h1>Administrator Portal</h1>
        <p className="status-info">Local MPIN preview. Use synthetic input.</p>
        <nav className="mpin-actions" aria-label="Preview screen">
          {(['login', 'setup', 'forgot', 'reset', 'change', 'security'] as const).map(value => <Button key={value}
            variant={screen === value ? 'primary' : 'ghost'} aria-pressed={screen === value}
            onClick={() => setScreen(value)}>{value.charAt(0).toUpperCase() + value.slice(1)}</Button>)}
        </nav>
        {screen === 'login' && <>
          <MpinAuthenticationTab mode={mode} onChange={setMode} />
          {mode === 'mpin' ? <MpinLoginForm onLogin={wait} onForgot={() => setScreen('forgot')} /> :
            <p role="status" className="muted">The existing OTP login is available in the administrator portal.</p>}
        </>}
        {screen === 'setup' && <SetMpinForm onSet={async () => { await wait(); setEnabled(true); }} onSkip={() => setScreen('security')} />}
        {screen === 'forgot' && <ForgotMpinForm onSend={async () => { await wait(); return { challengeId: 'fixture' }; }}
          onVerify={async () => { await wait(); setScreen('reset'); }} />}
        {screen === 'reset' && <ResetMpinForm onReset={async () => { await wait(); setDevices([]); }} />}
        {screen === 'change' && <ChangeMpinForm onChange={wait} />}
        {screen === 'security' && <>
          <MpinSecuritySettings enabled={enabled} lastChangedAt="2030-03-01" lastUsedAt="2030-03-02">
            <Button onClick={() => setScreen('setup')}>Set MPIN</Button>
            <Button variant="ghost" onClick={() => setScreen('change')}>Change MPIN</Button>
            <Button variant="ghost" onClick={() => setScreen('forgot')}>Reset MPIN</Button>
            <Button variant="ghost" onClick={() => { setEnabled(false); setDevices([]); }}>Disable MPIN</Button>
          </MpinSecuritySettings>
          <TrustedDevices devices={devices} onRevoke={async id => { await wait(); setDevices(list => list.filter(device => device.id !== id)); }} />
        </>}
      </div>
    </section>
    <aside className="auth-art" style={{ backgroundImage: 'linear-gradient(180deg,#08153808 28%,#081538e8 100%),url(' + scene + ')' }}>
      <div><Building2 size={25} /><h2>Smart Living.<br />Secure Community.</h2></div>
    </aside>
  </main>;
}

if (import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) {
  createRoot(document.getElementById('root')!).render(<Preview />);
}
