import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { loginErrorMessage } from '../hooks/useOtpLogin';
import * as cred from '../services/credentials';
import { GuardButton, GuardCard, GuardHeader, GuardLoading, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle, guardStyles, useGuardPalette } from './ui';

/** MyEgate brand colours for the sign-in surfaces (shared with the Resident App). */
export const brand = { primary: '#0052E0', electric: '#0085FF', navy: '#081538', bg: '#F5F7FC', white: '#FFFFFF', muted: '#53617D' };
const MIN_PASSWORD = 15;
const e164 = (digits: string) => '+91' + digits.replace(/\D/g, '').slice(-10);
const identifierOf = (value: string) => { const v = value.trim(); return /^\d{10}$/.test(v) ? '+91' + v : v; };

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try { await task(); } catch (cause) { setError(loginErrorMessage(cause)); } finally { pending.current = false; setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

function Input({ label, value, onChange, secret, pin, ...props }: { label: string; value: string; onChange: (value: string) => void; secret?: boolean; pin?: boolean;
  placeholder?: string; autoComplete?: 'username' | 'password' | 'new-password' | 'tel-national' | 'off'; keyboardType?: 'default' | 'number-pad' | 'phone-pad'; autoFocus?: boolean }) {
  const c = useGuardPalette();
  const [visible, setVisible] = useState(false);
  return <View style={{ gap: 6 }}>
    <Text style={{ color: c.text, fontWeight: '800' }}>{label}</Text>
    <View style={[guardStyles.field, styles.inputRow, { backgroundColor: c.surface, borderColor: c.line }]}>
      <TextInput value={value} onChangeText={text => onChange(pin ? text.replace(/\D/g, '').slice(0, 6) : text)} accessibilityLabel={label}
        secureTextEntry={(secret || pin) && !visible} autoCapitalize="none" autoCorrect={false} placeholderTextColor={c.muted}
        keyboardType={pin ? 'number-pad' : props.keyboardType} maxLength={pin ? 6 : undefined} {...props}
        style={[{ flex: 1, color: c.text, fontSize: 16, paddingVertical: 0 }, pin && styles.pin]} />
      {secret && <Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'} onPress={() => setVisible(!visible)} hitSlop={10}>
        <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={20} color={c.muted} /></Pressable>}
    </View>
  </View>;
}

function Rules({ password, confirmation }: { password: string; confirmation: string }) {
  const rules: [boolean, string][] = [[password.length >= MIN_PASSWORD, `At least ${MIN_PASSWORD} characters`], [password.length > 0 && password === confirmation, 'Both entries match']];
  return <View style={{ gap: 4 }}>{rules.map(([ok, text]) => <View key={text} style={guardStyles.row}>
    <Ionicons name={ok ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={ok ? '#16A34A' : brand.muted} /><Text style={{ color: brand.muted, fontSize: 13 }}>{text}</Text></View>)}
    <Text style={{ color: brand.muted, fontSize: 12 }}>Use a passphrase you do not use anywhere else. Common passwords are refused.</Text></View>;
}

function Tabs({ items, value, onChange }: { items: [string, string, keyof typeof Ionicons.glyphMap][]; value: string; onChange: (key: string) => void }) {
  return <View accessibilityRole="tablist" style={styles.tabs}>{items.map(([key, label, icon]) =>
    <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: value === key }} onPress={() => onChange(key)} style={[styles.tab, value === key && styles.tabOn]}>
      <Ionicons name={icon} size={16} color={value === key ? brand.primary : brand.muted} />
      <Text style={[styles.tabText, value === key && styles.tabTextOn]}>{label}</Text></Pressable>)}</View>;
}

const LinkText = ({ label, onPress }: { label: string; onPress: () => void }) =>
  <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8}><Text style={styles.link}>{label}</Text></Pressable>;

export function GuardBrandHero({ children }: { children?: ReactNode }) {
  return <LinearGradient colors={[brand.electric, brand.primary, brand.navy]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
    <View style={styles.heroBadge}><Ionicons name="shield-checkmark" size={26} color={brand.primary} /></View>
    <Text accessibilityRole="header" style={styles.heroTitle}>MyEgate Guard</Text>
    <Text style={styles.heroCopy}>Secure access for security personnel</Text>
    <Text style={styles.slogan}>Smart Living. Secure Community.</Text>
    {children}
  </LinearGradient>;
}

// ====================================================================================================
/** The sign-in card: mobile + password, trusted-device MPIN, username + password. */
export function GuardSignInCard({ blocked, onActivate }: { blocked: boolean; onActivate: () => void }) {
  const [method, setMethod] = useState<cred.LoginMethod>('mobile');
  const [methods, setMethods] = useState<cred.Methods | null>(null);
  const [trusted, setTrusted] = useState<cred.TrustedDevice | null>(null);
  const [biometric, setBiometric] = useState(false);
  const [mobile, setMobile] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mpin, setMpin] = useState('');
  const action = useAction();
  useEffect(() => {
    void (async () => {
      const [remembered, device, bio] = await Promise.all([cred.lastMethod(), cred.trustedDevice(), cred.biometricEnabled()]);
      setTrusted(device); setBiometric(bio && Boolean(device)); setMethod(remembered === 'mpin' && !device ? 'mobile' : remembered);
      cred.loginMethods().then(setMethods).catch(() => {});
    })();
  }, []);
  const tabs = ([['mobile', 'Mobile', 'call-outline'], ['mpin', 'MPIN', 'keypad-outline'], ['username', 'Username', 'person-outline']] as [cred.LoginMethod, string, keyof typeof Ionicons.glyphMap][])
    .filter(([key]) => !methods || (key === 'mobile' ? methods.mobilePassword : key === 'mpin' ? methods.mpin : methods.usernamePassword));
  const select = (key: string) => { setMethod(key as cred.LoginMethod); action.setError(''); setPassword(''); setMpin(''); };
  const done = () => router.replace('/guard');
  const signIn = () => action.run(async () => {
    if (method === 'mobile') await cred.loginWithMobile(e164(mobile), password);
    else if (method === 'username') await cred.loginWithUsername(username.trim(), password);
    else await cred.loginWithMpin(mpin);
    setPassword(''); setMpin('');
    done();
  });
  const biometricSignIn = () => action.run(async () => {
    const stored = await cred.biometricMpin();
    if (!stored) throw new Error('Biometric sign-in was cancelled. Enter your MPIN instead.');
    await cred.loginWithMpin(stored);
    done();
  });
  const ready = method === 'mpin' ? /^\d{6}$/.test(mpin) : password.length > 0 && (method === 'mobile' ? /^[6-9]\d{9}$/.test(mobile) : username.trim().length >= 4);

  return <View style={styles.card}>
    <Text style={styles.cardTitle}>Welcome Back</Text>
    {tabs.length > 1 && <Tabs items={tabs} value={method} onChange={select} />}
    {method === 'mobile' && <>
      <Input label="Mobile number" placeholder="10-digit mobile number" keyboardType="phone-pad" autoComplete="tel-national" value={mobile}
        onChange={value => setMobile(value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '').slice(0, 10))} />
      <Input label="Password" secret autoComplete="password" value={password} onChange={setPassword} />
    </>}
    {method === 'username' && <>
      <Input label="Username" placeholder="your.username" autoComplete="username" value={username} onChange={setUsername} />
      <Input label="Password" secret autoComplete="password" value={password} onChange={setPassword} />
    </>}
    {method === 'mpin' && (trusted ? <>
      <View style={styles.trusted}><Ionicons name="shield-checkmark" size={18} color="#16A34A" />
        <Text style={{ flex: 1, color: brand.navy, fontSize: 13 }}>Trusted phone for {trusted.mobileNumber.slice(0, 3)} •••• {trusted.mobileNumber.slice(-4)}</Text></View>
      <Input label="6-digit MPIN" pin autoFocus placeholder="••••••" value={mpin} onChange={setMpin} />
      {biometric && <GuardButton label="Use fingerprint or Face ID" icon="finger-print" secondary disabled={action.busy} onPress={() => void biometricSignIn()} />}
    </> : <GuardNotice text="MPIN works only on a phone where you set it up. Sign in with your password, then turn on MPIN in Settings › Login & Security." />)}
    {action.error ? <GuardNotice text={action.error} error /> : null}
    {(method !== 'mpin' || trusted) && <GuardButton label={action.busy ? 'Signing in…' : 'Sign In'} disabled={action.busy || !ready || blocked} onPress={() => void signIn()} />}
    <View style={[guardStyles.row, { justifyContent: 'space-between' }]}>
      {method === 'mpin'
        ? <LinkText label="Forgot MPIN?" onPress={() => { select('mobile'); action.setError('Sign in with your password, then reset your MPIN in Login & Security.'); }} />
        : <LinkText label="Forgot password?" onPress={() => router.push('/guard-forgot')} />}
      <LinkText label="First-time sign-in" onPress={onActivate} />
    </View>
  </View>;
}

// ====================================================================================================
/** Office-code activation (when SMS is off, or by choice). */
export function GuardCodeActivation({ onBack }: { onBack: () => void }) {
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const action = useAction();
  return <View style={styles.card}>
    <Text style={styles.cardTitle}>Activate with office code</Text>
    <GuardText muted>Your society admin can give you a one-time code. It works once and expires.</GuardText>
    <Input label="Mobile number" keyboardType="phone-pad" placeholder="10-digit mobile number" value={mobile} onChange={value => setMobile(value.replace(/\D/g, '').slice(0, 10))} />
    <Input label="One-time code" placeholder="XXXX-XXXX-XXXX" value={code} onChange={setCode} />
    <Input label="Username (optional)" autoComplete="username" placeholder="your.username" value={username} onChange={setUsername} />
    <Input label="New password" secret autoComplete="new-password" value={password} onChange={setPassword} />
    <Input label="Confirm password" secret autoComplete="new-password" value={confirmation} onChange={setConfirmation} />
    <Rules password={password} confirmation={confirmation} />
    {action.error ? <GuardNotice text={action.error} error /> : null}
    <GuardButton label={action.busy ? 'Activating…' : 'Activate and sign in'}
      disabled={action.busy || !/^[6-9]\d{9}$/.test(mobile) || code.trim().length < 12 || password.length < MIN_PASSWORD || password !== confirmation}
      onPress={() => void action.run(async () => {
        await cred.activateWithCode({ mobileNumber: e164(mobile), code, ...(username.trim() ? { username: username.trim() } : {}), password, confirmation });
        router.replace('/guard');
      })} />
    <GuardButton label="Back to sign in" secondary onPress={onBack} />
  </View>;
}

// ====================================================================================================
export function GuardSetupScreen() {
  const [step, setStep] = useState<'loading' | 'password' | 'mpin'>('loading');
  const [status, setStatus] = useState<cred.CredentialStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [mpin, setMpin] = useState('');
  const [mpinConfirm, setMpinConfirm] = useState('');
  const [bio, setBio] = useState(false);
  const [mobile, setMobile] = useState('');
  const action = useAction();
  const { setError } = action;
  useEffect(() => {
    void (async () => {
      try {
        const next = await cred.credentialStatus();
        setStatus(next);
        setMobile(next.mobileNumber);
        if (!next.passwordConfigured) setStep('password');
        else if (next.methods.mpin && !next.device.mpinEnabled) setStep('mpin');
        else router.replace('/guard');
      } catch (error) { setError(loginErrorMessage(error)); }
    })();
  }, [setError]);
  return <GuardTheme theme="light"><GuardHeader title={step === 'mpin' ? 'Set up MPIN' : 'Create your password'} /><GuardScroll>
    {step === 'loading' && (action.error ? <GuardNotice text={action.error} error /> : <GuardLoading label="Checking your account" />)}
    {step === 'password' && <GuardCard>
      <GuardText>Your number is verified. From now on, sign in with your password — SMS codes are only for recovering your account.</GuardText>
      <Input label="Username (optional)" autoComplete="username" placeholder="your.username" value={username} onChange={setUsername} />
      <Input label="New password" secret autoComplete="new-password" value={password} onChange={setPassword} />
      <Input label="Confirm password" secret autoComplete="new-password" value={confirmation} onChange={setConfirmation} />
      <Rules password={password} confirmation={confirmation} />
      {action.error ? <GuardNotice text={action.error} error /> : null}
      <GuardButton label={action.busy ? 'Saving…' : 'Create password'} disabled={action.busy || password.length < MIN_PASSWORD || password !== confirmation}
        onPress={() => void action.run(async () => {
          await cred.setupPassword({ ...(username.trim() ? { username: username.trim() } : {}), password, confirmation });
          if (status?.methods.mpin) setStep('mpin'); else router.replace('/guard');
        })} />
    </GuardCard>}
    {step === 'mpin' && <GuardCard>
      <GuardText>An MPIN gives quick sign-in on this phone only. Avoid birthdays, repeated digits and parts of your mobile number.</GuardText>
      <Input label="New 6-digit MPIN" pin value={mpin} onChange={setMpin} />
      <Input label="Confirm MPIN" pin value={mpinConfirm} onChange={setMpinConfirm} />
      {cred.biometricsAvailable() && <View style={[guardStyles.row, { justifyContent: 'space-between' }]}><GuardText>Unlock MPIN with fingerprint / Face ID</GuardText><Switch value={bio} onValueChange={setBio} /></View>}
      {action.error ? <GuardNotice text={action.error} error /> : null}
      <GuardButton label={action.busy ? 'Saving…' : 'Enable MPIN'} disabled={action.busy || !/^\d{6}$/.test(mpin) || mpin !== mpinConfirm}
        onPress={() => void action.run(async () => {
          await cred.setupMpin(mobile, { mpin, confirmation: mpinConfirm });
          if (bio) await cred.enableBiometrics(mpin);
          router.replace('/guard');
        })} />
      <GuardButton label="Skip for now" secondary onPress={() => router.replace('/guard')} />
    </GuardCard>}
  </GuardScroll></GuardTheme>;
}

// ====================================================================================================
export function GuardForgotScreen() {
  const [identifier, setIdentifier] = useState('');
  const [started, setStarted] = useState<{ channel: 'SMS'; challengeId?: string; maskedMobileNumber?: string | null } | { channel: 'ADMIN_CODE'; message?: string } | null>(null);
  const [useCode, setUseCode] = useState(false);
  const [otp, setOtp] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const action = useAction();
  const proofReady = useCode ? code.trim().length >= 12 : /^\d{6}$/.test(otp);
  return <GuardTheme theme="light"><GuardHeader title="Forgot password" back={() => router.back()} /><GuardScroll><GuardCard>
    {!started ? <>
      <GuardText>Enter your registered mobile number or username. If it belongs to an active guard, a code is sent to the registered number.</GuardText>
      <Input label="Mobile number or username" placeholder="10-digit mobile or username" value={identifier} onChange={setIdentifier} />
      {action.error ? <GuardNotice text={action.error} error /> : null}
      <GuardButton label={action.busy ? 'Please wait…' : 'Continue'} disabled={action.busy || identifier.trim().length < 4}
        onPress={() => void action.run(async () => { const result = await cred.forgotPassword(identifierOf(identifier)); setStarted(result); setUseCode(result.channel === 'ADMIN_CODE'); })} />
      <LinkText label="I have a code from my society admin" onPress={() => { setStarted({ channel: 'ADMIN_CODE' }); setUseCode(true); }} />
    </> : <>
      {started.channel === 'SMS' && !useCode && <GuardText>If the account exists, a code was sent to {started.maskedMobileNumber ?? 'its registered number'}.</GuardText>}
      {started.channel === 'ADMIN_CODE' && <GuardText>{started.message ?? 'Enter the one-time reset code from your society admin.'}</GuardText>}
      {!identifier.trim() && <Input label="Mobile number or username" value={identifier} onChange={setIdentifier} />}
      {useCode ? <Input label="One-time code" placeholder="XXXX-XXXX-XXXX" value={code} onChange={setCode} />
        : <Input label="6-digit SMS code" pin autoFocus value={otp} onChange={setOtp} />}
      <Input label="New password" secret autoComplete="new-password" value={password} onChange={setPassword} />
      <Input label="Confirm password" secret autoComplete="new-password" value={confirmation} onChange={setConfirmation} />
      <Rules password={password} confirmation={confirmation} />
      {action.error ? <GuardNotice text={action.error} error /> : null}
      <GuardButton label={action.busy ? 'Resetting…' : 'Reset password'} disabled={action.busy || !proofReady || identifier.trim().length < 4 || password.length < MIN_PASSWORD || password !== confirmation}
        onPress={() => void action.run(async () => {
          await cred.resetPassword({ identifier: identifierOf(identifier), password, confirmation,
            ...(useCode ? { code } : { challengeId: started.channel === 'SMS' ? started.challengeId : undefined, otp }) });
          router.replace('/guard');
        })} />
      {started.channel === 'SMS' && <LinkText label={useCode ? 'Use the SMS code instead' : 'Use a code from my society admin'} onPress={() => setUseCode(!useCode)} />}
      <GuardText muted>Resetting signs you out on every other device.</GuardText>
    </>}
  </GuardCard></GuardScroll></GuardTheme>;
}

// ====================================================================================================
export function GuardSecurityScreen() {
  const [status, setStatus] = useState<cred.CredentialStatus | null>(null);
  const [devices, setDevices] = useState<Awaited<ReturnType<typeof cred.trustedDevices>>['items']>([]);
  const [biometric, setBiometric] = useState(false);
  const [mobile, setMobile] = useState('');
  const [panel, setPanel] = useState('');
  const [f, setFields] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const action = useAction();
  const { run } = action;
  const input = (name: string) => ({ value: f[name] ?? '', onChange: (value: string) => setFields(previous => ({ ...previous, [name]: value })) });
  const open = (name: string) => { setPanel(panel === name ? '' : name); setFields({}); action.setError(''); setNotice(''); };
  const load = useCallback(async () => {
    const [next, list, bio] = await Promise.all([cred.credentialStatus(), cred.trustedDevices(), cred.biometricEnabled()]);
    setStatus(next); setDevices(list.items); setBiometric(bio && next.device.mpinEnabled); setMobile(next.mobileNumber);
  }, []);
  useEffect(() => { void run(load); }, [run, load]);
  const submit = (task: () => Promise<unknown>, done: string) => action.run(async () => { await task(); setPanel(''); setFields({}); setNotice(done); await load(); });

  return <GuardTheme theme="light"><GuardHeader title="Login & Security" back={() => router.back()} /><GuardScroll>
    {!status ? (action.error ? <GuardNotice text={action.error} error /> : <GuardLoading label="Loading sign-in settings" />) : <>
      {notice ? <GuardNotice text={notice} /> : null}
      <GuardCard>
        <GuardTitle>Password</GuardTitle>
        <GuardText muted>{status.passwordConfigured ? 'Set. Changing it signs you out on your other devices.' : 'Not set yet.'}</GuardText>
        <GuardButton label={status.passwordConfigured ? 'Change password' : 'Create password'} secondary
          onPress={() => status.passwordConfigured ? open('password') : router.push('/guard-setup')} />
        {panel === 'password' && <>
          <Input label="Current password" secret {...input('current')} />
          <Input label="New password" secret autoComplete="new-password" {...input('password')} />
          <Input label="Confirm new password" secret autoComplete="new-password" {...input('confirmation')} />
          <Rules password={f.password ?? ''} confirmation={f.confirmation ?? ''} />
          <GuardButton label="Save password" disabled={action.busy || !f.current || (f.password ?? '').length < MIN_PASSWORD || f.password !== f.confirmation}
            onPress={() => void submit(() => cred.changePassword({ currentPassword: f.current!, password: f.password!, confirmation: f.confirmation! }), 'Password changed. Other devices were signed out.')} />
        </>}
        {status.passwordConfigured && <>
          <GuardText muted>{'Username: ' + (status.username ?? 'not set')}</GuardText>
          <GuardButton label={status.username ? 'Change username' : 'Add username'} secondary onPress={() => open('username')} />
          {panel === 'username' && <>
            <Input label="Username" autoComplete="username" placeholder="your.username" {...input('username')} />
            <Input label="Current password" secret {...input('current')} />
            <GuardButton label="Save username" disabled={action.busy || !f.current || (f.username ?? '').trim().length < 4}
              onPress={() => void submit(() => cred.changeUsername({ username: f.username!.trim(), currentPassword: f.current! }), 'Username saved.')} />
          </>}
        </>}
      </GuardCard>

      {status.methods.mpin && status.passwordConfigured && <GuardCard>
        <GuardTitle>MPIN on this phone</GuardTitle>
        <GuardText muted>{!status.device.mpinEnabled ? 'Not set up on this phone.' : status.device.mpinLocked ? 'Locked after too many wrong attempts. Reset it with your password.' : 'On.'}</GuardText>
        <View style={guardStyles.wrap}>
          {!status.device.mpinEnabled && <GuardButton label="Set up MPIN" secondary onPress={() => open('mpin-setup')} />}
          {status.device.mpinEnabled && !status.device.mpinLocked && <GuardButton label="Change MPIN" secondary onPress={() => open('mpin-change')} />}
          {status.device.mpinEnabled && <GuardButton label="Forgot / reset MPIN" secondary onPress={() => open('mpin-reset')} />}
          {status.device.mpinEnabled && <GuardButton label="Turn off MPIN" secondary onPress={() => void submit(cred.disableMpin, 'MPIN turned off on this phone.')} />}
        </View>
        {(panel === 'mpin-setup' || panel === 'mpin-reset') && <>
          <Input label="New 6-digit MPIN" pin {...input('mpin')} />
          <Input label="Confirm MPIN" pin {...input('confirmation')} />
          <Input label="Current password" secret {...input('current')} />
          <GuardButton label="Save MPIN" disabled={action.busy || !/^\d{6}$/.test(f.mpin ?? '') || f.mpin !== f.confirmation || !f.current}
            onPress={() => void submit(() => cred.setupMpin(mobile, { mpin: f.mpin!, confirmation: f.confirmation!, currentPassword: f.current, reset: panel === 'mpin-reset' }), 'MPIN saved for this phone.')} />
        </>}
        {panel === 'mpin-change' && <>
          <Input label="Current MPIN" pin {...input('current')} />
          <Input label="New MPIN" pin {...input('mpin')} />
          <Input label="Confirm new MPIN" pin {...input('confirmation')} />
          <GuardButton label="Change MPIN" disabled={action.busy || !/^\d{6}$/.test(f.current ?? '') || !/^\d{6}$/.test(f.mpin ?? '') || f.mpin !== f.confirmation}
            onPress={() => void submit(() => cred.changeMpin({ currentMpin: f.current!, mpin: f.mpin!, confirmation: f.confirmation! }), 'MPIN changed.')} />
        </>}
        {status.device.mpinEnabled && !status.device.mpinLocked && cred.biometricsAvailable() && <>
          <View style={[guardStyles.row, { justifyContent: 'space-between' }]}><GuardText>Fingerprint / Face ID unlock</GuardText>
            <Switch value={biometric || panel === 'biometric'} onValueChange={value => value ? open('biometric') : void submit(cred.disableBiometrics, 'Biometric unlock turned off.')} /></View>
          {panel === 'biometric' && <>
            <GuardText muted>Enter your MPIN once. It stays in this phone&apos;s secure storage and is released only after a biometric check.</GuardText>
            <Input label="Your MPIN" pin {...input('mpin')} />
            <GuardButton label="Turn on" disabled={action.busy || !/^\d{6}$/.test(f.mpin ?? '')} onPress={() => void submit(async () => {
              await cred.changeMpin({ currentMpin: f.mpin!, mpin: f.mpin!, confirmation: f.mpin! }); // verifies the MPIN with the server first
              await cred.enableBiometrics(f.mpin!);
            }, 'Biometric unlock turned on.')} />
          </>}
        </>}
      </GuardCard>}

      {devices.length > 0 && <GuardCard>
        <GuardTitle>Trusted devices</GuardTitle>
        {devices.map(device => <View key={device.id} style={[guardStyles.row, { justifyContent: 'space-between' }]}>
          <View style={{ flex: 1 }}><GuardText>{device.deviceName + (device.current ? ' (this phone)' : '')}</GuardText>
            <GuardText muted>{(device.locked ? 'MPIN locked · ' : '') + (device.lastUsedAt ? 'Last used ' + new Date(device.lastUsedAt).toLocaleDateString() : 'Not used yet')}</GuardText></View>
          <GuardButton label="Remove" secondary onPress={() => void submit(() => cred.revokeTrustedDevice(device.id, device.current), 'Device removed. Its MPIN no longer works.')} />
        </View>)}
      </GuardCard>}
      {action.error ? <GuardNotice text={action.error} error /> : null}
    </>}
  </GuardScroll></GuardTheme>;
}

const styles = StyleSheet.create({
  hero: { borderRadius: 24, padding: 22, gap: 4 },
  heroBadge: { width: 48, height: 48, borderRadius: 14, backgroundColor: brand.white, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  heroTitle: { color: brand.white, fontSize: 26, fontWeight: '800' },
  heroCopy: { color: '#DCE7FF', fontSize: 14, fontWeight: '600' },
  slogan: { color: '#9CC7FF', fontSize: 11, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase', marginTop: 8 },
  card: { borderRadius: 22, padding: 16, gap: 12, backgroundColor: brand.white, borderWidth: 1, borderColor: '#DCE5F5', boxShadow: '0px 10px 30px rgba(8, 21, 56, 0.10)' },
  cardTitle: { color: brand.navy, fontSize: 20, fontWeight: '800' },
  tabs: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: brand.bg },
  tab: { flex: 1, minHeight: 44, borderRadius: 11, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: brand.white, boxShadow: '0px 2px 8px rgba(8, 21, 56, 0.08)' },
  tabText: { fontSize: 13, fontWeight: '600', color: brand.muted },
  tabTextOn: { color: brand.primary, fontWeight: '800' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pin: { textAlign: 'center', fontSize: 24, letterSpacing: 12, fontWeight: '700' },
  trusted: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 12, backgroundColor: '#ECFDF3', alignItems: 'center' },
  link: { color: brand.primary, fontWeight: '800', fontSize: 14 },
});
