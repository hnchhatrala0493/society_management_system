import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useOtpLogin } from '../hooks/useOtpLogin';
import { MyEgateBrand } from '../onboarding/Artwork';
import { apiConfigured, apiRequest, demoAvailable } from '../services/api';
import * as cred from '../services/credentials';
import { gradients } from '../theme';
import { Button, Field, Frame, Header, Icon, Row, color, s } from '../ui';
import { useVisits } from '../visits';

const MIN_PASSWORD = 8;
const message = (error) => error instanceof Error ? error.message : 'Something went wrong. Try again.';
const toE164 = (country, value) => country + value.replace(/\D/g, '');

/** Runs one async action at a time with busy and error state. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const run = useCallback(async (/** @type {() => Promise<unknown>} */ task) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try { await task(); } catch (cause) { setError(message(cause)); } finally { pending.current = false; setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

/** @param {import('react-native').TextInputProps & { label?: string }} props */
function PasswordField({ label = 'Password', value, onChangeText, autoComplete = 'current-password', ...props }) {
  const [visible, setVisible] = useState(false);
  return <Field label={label} value={value} onChangeText={onChangeText} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false}
    autoComplete={autoComplete} textContentType={autoComplete === 'new-password' ? 'newPassword' : 'password'} {...props}
    action={<Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'} onPress={() => setVisible(!visible)} style={a.eye}>
      <Icon name={visible ? 'eye-off-outline' : 'eye-outline'} size={20} tint={color.muted} /></Pressable>} />;
}

/** @param {{ label: string, value: string, onChangeText: (value: string) => void, autoFocus?: boolean }} props */
function PinField({ label, value, onChangeText, autoFocus = false }) {
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={text => onChangeText(text.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad"
      secureTextEntry maxLength={6} autoFocus={autoFocus} textContentType="oneTimeCode" style={a.pin} placeholder="••••••" placeholderTextColor="#B8C2D6" />
  </View>;
}

function Rules({ password, confirmation }) {
  const rules = /** @type {[boolean, string][]} */ ([[password.length >= MIN_PASSWORD, `At least ${MIN_PASSWORD} characters`], [password.length > 0 && password === confirmation, 'Both entries match']]);
  return <View style={a.rules}>{rules.map(([ok, text]) => <View key={text} style={a.rule}>
    <Icon name={ok ? 'checkmark-circle' : 'ellipse-outline'} size={16} tint={ok ? color.success : color.muted} /><Text style={s.small}>{text}</Text></View>)}
    <Text style={s.small}>Use a passphrase you do not use anywhere else. Common passwords are refused.</Text></View>;
}

/** @param {{ items: string[][], value: string, onChange: (key: any) => void }} props */
function Segments({ items, value, onChange }) {
  return <View accessibilityRole="tablist" style={a.segments}>{items.map(([key, label, icon]) =>
    <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: value === key }} onPress={() => onChange(key)} style={[a.segment, value === key && a.segmentOn]}>
      <Icon name={icon} size={16} tint={value === key ? color.primary : color.muted} />
      <Text style={[a.segmentText, value === key && a.segmentTextOn]}>{label}</Text></Pressable>)}</View>;
}

function Hero({ title = 'Welcome Back', subtitle = 'Sign in to access your society' }) {
  return <LinearGradient colors={gradients.welcome} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={a.hero}>
    <View style={a.brand}><MyEgateBrand compact /></View>
    <Text accessibilityRole="header" style={a.heroTitle}>{title}</Text>
    <Text style={a.heroSubtitle}>{subtitle}</Text>
    <Text style={a.slogan}>Smart Living. Secure Community.</Text>
  </LinearGradient>;
}

const Alert = ({ text }) => text ? <View accessibilityRole="alert" style={a.alert}><Icon name="alert-circle" size={18} tint="#a52a41" /><Text style={[s.error, s.grow]}>{text}</Text></View> : null;
const Link = ({ label, onPress }) => <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8}><Text style={s.link}>{label}</Text></Pressable>;

// ====================================================================================================
const COUNTRIES = [['+91', 'India'], ['+1', 'United States / Canada'], ['+44', 'United Kingdom'], ['+971', 'United Arab Emirates']];
const USERNAME = /^[A-Za-z][A-Za-z0-9._]{3,29}$/;
function mobileProblem(country, value) {
  const digits = value.replace(/\D/g, '');
  if (!digits) return 'Enter your mobile number';
  if (country === '+91' ? !/^[6-9]\d{9}$/.test(digits) : digits.length < 7 || digits.length > 14) {
    return country === '+91' ? 'Enter a valid 10-digit mobile number' : 'Enter a valid mobile number';
  }
  return '';
}
function usernameProblem(value) {
  const name = value.trim();
  if (!name) return 'Enter your username';
  return USERNAME.test(name) ? '' : 'Usernames have 4–30 letters, numbers, dots or underscores and start with a letter';
}
/** Server answers are already user-facing; a few get wording that matches the tab the resident used. */
function signInMessage(error, method) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (code === 'INVALID_CREDENTIALS') return method === 'username' ? 'Incorrect username or password.' : 'Incorrect mobile number or password.';
  if (code === 'VALIDATION_ERROR') return method === 'username' ? 'Check your username and password.' : 'Check your mobile number and password.';
  return message(error);
}

/** Country code selector shown inside the mobile field; India (+91) is the default. */
function CountryCode({ value, open, onToggle }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Country code ${value}. Change country`} accessibilityState={{ expanded: open }}
    onPress={onToggle} style={a.country}>
    <Text style={a.countryText}>{value}</Text><Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} tint={color.muted} />
  </Pressable>;
}
function CountryList({ value, onSelect }) {
  return <View accessibilityRole="radiogroup" style={a.countryList}>{COUNTRIES.map(([code, name]) =>
    <Pressable key={code} accessibilityRole="radio" accessibilityState={{ checked: value === code }} onPress={() => onSelect(code)} style={[a.countryRow, value === code && a.countryRowOn]}>
      <Text style={[a.countryCode, value === code && a.countryTextOn]}>{code}</Text><Text style={[s.small, s.grow]}>{name}</Text>
      {value === code && <Icon name="checkmark" size={16} tint={color.primary} />}
    </Pressable>)}</View>;
}
const FieldError = ({ text }) => text ? <Text accessibilityLiveRegion="polite" style={a.fieldError}>{text}</Text> : null;

export function LoginScreen() {
  const navigation = useNavigation();
  const params = useLocalSearchParams();
  const { setDemoSignedIn } = useVisits();
  const [method, setMethod] = useState(/** @type {'mobile' | 'username'} */ ('mobile'));
  const [usingMpin, setUsingMpin] = useState(false);
  const [methods, setMethods] = useState(/** @type {cred.Methods | null} */ (null));
  const [trusted, setTrusted] = useState(/** @type {cred.TrustedDevice | null} */ (null));
  const [biometric, setBiometric] = useState(false);
  const [country, setCountry] = useState('+91');
  const [countryOpen, setCountryOpen] = useState(false);
  const [mobile, setMobile] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mpin, setMpin] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState(params.notice === 'password-reset' ? 'Your password was changed. Sign in with your new password.' : '');
  const action = useAction();

  useEffect(() => {
    void (async () => {
      const [remembered, device, bio] = await Promise.all([cred.lastMethod(), cred.trustedDevice(), cred.biometricEnabled()]);
      setTrusted(device); setBiometric(bio && Boolean(device));
      if (remembered === 'username') setMethod('username');
      if (remembered === 'mpin' && device) setUsingMpin(true);
      if (apiConfigured) cred.loginMethods().then(setMethods).catch(() => {});
    })();
  }, []);

  const tabs = [['mobile', 'Mobile + Password', 'call-outline'], ['username', 'Username + Password', 'person-outline']]
    .filter(([key]) => !methods || (key === 'mobile' ? methods.mobilePassword : methods.usernamePassword));
  const mpinAvailable = Boolean(trusted) && methods?.mpin !== false;
  const done = () => router.dismissTo('/home');
  const select = (key) => { setMethod(key); setUsingMpin(false); setSubmitted(false); action.setError(''); setPassword(''); };
  const problems = {
    mobile: method === 'mobile' ? mobileProblem(country, mobile) : '',
    username: method === 'username' ? usernameProblem(username) : '',
    password: password ? '' : 'Enter your password',
  };
  const signIn = () => {
    setSubmitted(true); setNotice('');
    if (problems.mobile || problems.username || problems.password) return;
    void action.run(async () => {
      try {
        if (method === 'mobile') await cred.loginWithMobile(country, mobile, password);
        else await cred.loginWithUsername(username, password);
      } catch (error) { throw new Error(signInMessage(error, method)); }
      setPassword('');
      done();
    });
  };
  const signInWithMpin = () => action.run(async () => { await cred.loginWithMpin(mpin); setMpin(''); done(); });
  const signInWithBiometrics = () => action.run(async () => {
    const stored = await cred.biometricMpin();
    if (!stored) throw new Error('Biometric sign-in was cancelled. Enter your MPIN instead.');
    await cred.loginWithMpin(stored);
    done();
  });
  const show = (key) => submitted ? problems[key] : '';

  return <Frame header={navigation.canGoBack() ? <Header title="" /> : undefined} contentStyle={a.page}>
    <Hero subtitle="Sign in to access your society" />
    <View style={[a.card, a.overlap]}>
      {notice ? <View accessibilityRole="alert" style={a.trusted}><Icon name="checkmark-circle" size={18} tint={color.success} /><Text style={[s.small, s.grow]}>{notice}</Text></View> : null}
      {usingMpin && trusted ? <>
        <View style={a.trusted}><Icon name="shield-checkmark" size={18} tint={color.success} />
          <Text style={[s.small, s.grow]}>Trusted phone for {trusted.mobileNumber.slice(0, 3)} •••• {trusted.mobileNumber.slice(-4)}</Text></View>
        <PinField label="6-digit MPIN" value={mpin} onChangeText={setMpin} autoFocus />
        <Alert text={action.error} />
        <Button label={action.busy ? 'Signing in…' : 'Sign In'} disabled={action.busy || !/^\d{6}$/.test(mpin)} onPress={() => void signInWithMpin()} />
        {biometric && <Button label="Use fingerprint or Face ID" icon="finger-print" variant="outline" disabled={action.busy} onPress={() => void signInWithBiometrics()} />}
        <View style={s.between}>
          <Link label="Use password instead" onPress={() => { setUsingMpin(false); action.setError(''); }} />
          <Link label="Forgot MPIN?" onPress={() => { setUsingMpin(false); action.setError('Sign in with your password, then reset your MPIN in Login & Security.'); }} />
        </View>
      </> : <>
        {tabs.length > 1 && <Segments items={tabs} value={method} onChange={select} />}
        {method === 'mobile' ? <View>
          <Field label="Mobile number" keyboardType="phone-pad" autoComplete="tel-national" textContentType="telephoneNumber" placeholder={country === '+91' ? '10-digit mobile number' : 'Mobile number'}
            maxLength={country === '+91' ? 10 : 14} value={mobile} onChangeText={value => { setMobile(value.replace(/[^\d]/g, '')); action.setError(''); }}
            prefix={<CountryCode value={country} open={countryOpen} onToggle={() => setCountryOpen(!countryOpen)} />} />
          {countryOpen && <CountryList value={country} onSelect={code => { setCountry(code); setCountryOpen(false); }} />}
          <FieldError text={show('mobile')} />
        </View> : <View>
          <Field label="Username" autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" placeholder="your.username" maxLength={30}
            value={username} onChangeText={value => { setUsername(value); action.setError(''); }} />
          <FieldError text={show('username')} />
        </View>}
        <View>
          <PasswordField value={password} onChangeText={value => { setPassword(value); action.setError(''); }} onSubmitEditing={signIn} returnKeyType="go" />
          <FieldError text={show('password')} />
        </View>
        <View style={a.forgotRow}><Link label="Forgot Password?" onPress={() => router.push('/forgot-password')} /></View>
        <Alert text={action.error} />
        <Button label={action.busy ? 'Signing in…' : 'Sign In'} disabled={action.busy} onPress={signIn} />
        {action.busy && <ActivityIndicator accessibilityLabel="Signing in" color={color.primary} />}
        {mpinAvailable && <Button label="Sign in with MPIN" icon="keypad-outline" variant="outline" disabled={action.busy} onPress={() => { setUsingMpin(true); action.setError(''); }} />}
      </>}
    </View>
    <View style={[s.between, a.footer]}>
      <Text style={[s.small, s.grow]}>First time here?</Text>
      <Link label="Activate account" onPress={() => router.push('/activate')} />
    </View>
    <View style={[s.between, a.footer]}>
      <Text style={[s.small, s.grow]}>New resident? Join your society.</Text>
      <Link label="Register" onPress={() => router.push('/register')} />
    </View>
    <View style={a.secureNote}><Icon name="lock-closed" size={13} tint={color.muted} /><Text style={s.small}>Your session is stored securely on this device.</Text></View>
    {demoAvailable && <Button label="Continue with Demo" variant="outline" onPress={() => { setDemoSignedIn(true); done(); }} />}
  </Frame>;
}

// ====================================================================================================
export function ActivateScreen() {
  const [methods, setMethods] = useState(/** @type {cred.Methods | null} */ (null));
  const [mode, setMode] = useState('sms');
  const [country, setCountry] = useState('+91');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const action = useAction();
  const otp = useOtpLogin(() => router.replace('/setup-credentials'));

  useEffect(() => { cred.loginMethods().then(value => { setMethods(value); if (!value.smsOtp) setMode('code'); }).catch(() => {}); }, []);
  const activate = () => action.run(async () => {
    await cred.activateWithCode({ mobileNumber: toE164(country, mobile), code, ...(username.trim() ? { username: username.trim() } : {}), password, confirmation });
    router.dismissTo('/home');
  });

  return <Frame header={<Header title="Activate account" />}>
    <Text style={s.body}>Verify your registered mobile number, then create your own password. MyEgate never sends or sets passwords for you.</Text>
    {methods?.smsOtp !== false && <Segments items={[['sms', 'SMS code', 'chatbubble-outline'], ['code', 'Office code', 'key-outline']]} value={mode} onChange={setMode} />}
    <View style={a.card}>
      {mode === 'sms' ? <>
        {!otp.challenge ? <>
          <Field label="Registered mobile number" keyboardType="phone-pad" value={mobile} onChangeText={setMobile} placeholder="10-digit mobile number"
            prefix={<Pressable accessibilityRole="button" accessibilityLabel={`Country code ${country}`} onPress={() => setCountry(country === '+91' ? '+1' : '+91')} style={a.country}><Text style={s.link}>{country}</Text></Pressable>} />
          <Button label={otp.busy ? 'Sending…' : 'Send SMS code'} disabled={otp.busy || !mobile.trim()} onPress={() => void otp.send(country, mobile.trim())} />
        </> : <>
          <Text style={s.body}>Code sent to {otp.challenge.maskedMobileNumber}</Text>
          <PinField label="6-digit SMS code" value={otp.code} onChangeText={otp.setCode} autoFocus />
          <Button label={otp.busy ? 'Verifying…' : 'Verify and continue'} disabled={otp.busy || !/^\d{6}$/.test(otp.code)} onPress={() => void otp.verify()} />
          <Button label={otp.remaining ? `Resend in ${otp.remaining}s` : 'Resend code'} variant="outline" disabled={otp.busy || otp.remaining > 0} onPress={() => void otp.resend()} />
        </>}
        <Alert text={otp.error} />
      </> : <>
        <Text style={s.small}>Your society office can give you a one-time code (valid for a limited time, usable once).</Text>
        <Field label="Registered mobile number" keyboardType="phone-pad" value={mobile} onChangeText={setMobile} placeholder="10-digit mobile number"
          prefix={<Pressable accessibilityRole="button" accessibilityLabel={`Country code ${country}`} onPress={() => setCountry(country === '+91' ? '+1' : '+91')} style={a.country}><Text style={s.link}>{country}</Text></Pressable>} />
        <Field label="One-time code" autoCapitalize="characters" autoCorrect={false} placeholder="XXXX-XXXX-XXXX" value={code} onChangeText={setCode} />
        <Field label="Username (optional)" autoCapitalize="none" autoCorrect={false} placeholder="your.username" value={username} onChangeText={setUsername} />
        <PasswordField label="New password" autoComplete="new-password" value={password} onChangeText={setPassword} />
        <PasswordField label="Confirm password" autoComplete="new-password" value={confirmation} onChangeText={setConfirmation} />
        <Rules password={password} confirmation={confirmation} />
        <Alert text={action.error} />
        <Button label={action.busy ? 'Activating…' : 'Activate and sign in'} disabled={action.busy || !mobile.trim() || code.trim().length < 12 || password.length < MIN_PASSWORD || password !== confirmation}
          onPress={() => void activate()} />
      </>}
    </View>
  </Frame>;
}

// ====================================================================================================
/**
 * New resident registration, step 1: verify the mobile number by SMS. The verified number becomes an account with no
 * society access; the resident then finds their society and flat and asks the society office to approve them.
 */
export function RegisterScreen() {
  const [country, setCountry] = useState('+91');
  const [countryOpen, setCountryOpen] = useState(false);
  const [mobile, setMobile] = useState('');
  const [touched, setTouched] = useState(false);
  const otp = useOtpLogin(() => router.replace('/connect-society'));
  const problem = mobileProblem(country, mobile);

  return <Frame header={<Header title="Register as a resident" caption="Step 1 of 6 · Verify your mobile" />}>
    <Hero title="Welcome home" subtitle="Verify your mobile number to find your society and send a request to join it." />
    <View style={a.card}>
      {!otp.challenge ? <>
        <View>
          <Field label="Mobile number" keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="10-digit mobile number"
            value={mobile} onChangeText={value => { setMobile(value); if (otp.alreadyRegistered) otp.reset(); else otp.setError(''); }} onBlur={() => setTouched(true)}
            prefix={<CountryCode value={country} open={countryOpen} onToggle={() => setCountryOpen(!countryOpen)} />} />
          {countryOpen && <CountryList value={country} onSelect={code => { setCountry(code); setCountryOpen(false); }} />}
          <FieldError text={touched ? problem : ''} />
        </View>
        <Text style={s.small}>We send a one-time SMS code. Standard SMS rates may apply. Your number is shared only with the society you choose.</Text>
        <Alert text={otp.error} />
        {otp.alreadyRegistered ? <>
          <Button label="Sign in with password" icon="log-in-outline" onPress={() => router.replace('/login')} />
          <Button label="Forgot password" variant="outline" onPress={() => router.replace('/forgot-password')} />
        </> : <Button label={otp.busy ? 'Sending…' : 'Send OTP'} disabled={otp.busy || Boolean(problem)} onPress={() => { setTouched(true); if (!problem) void otp.send(country, mobile.trim()); }} />}
      </> : <>
        <Text style={s.body}>Enter the 6-digit code sent to {otp.challenge.maskedMobileNumber}.</Text>
        <PinField label="6-digit SMS code" value={otp.code} onChangeText={otp.setCode} autoFocus />
        <Alert text={otp.error} />
        <Button label={otp.busy ? 'Verifying…' : 'Verify and continue'} disabled={otp.busy || !/^\d{6}$/.test(otp.code)} onPress={() => void otp.verify()} />
        <Button label={otp.remaining ? `Resend in ${otp.remaining}s` : 'Resend code'} variant="outline" disabled={otp.busy || otp.remaining > 0} onPress={() => void otp.resend()} />
        <Link label="Change mobile number" onPress={otp.reset} />
      </>}
    </View>
    <View style={[s.between, a.footer]}>
      <Text style={[s.small, s.grow]}>Already a resident?</Text>
      <Link label="Sign in" onPress={() => router.replace('/login')} />
    </View>
  </Frame>;
}

// ====================================================================================================
/** After an SMS-verified sign-in: create the password (and optionally an MPIN for this phone). */
export function SetupCredentialsScreen() {
  const [step, setStep] = useState('password');
  const [methods, setMethods] = useState(/** @type {cred.Methods | null} */ (null));
  const [mobileNumber, setMobileNumber] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [mpin, setMpin] = useState('');
  const [mpinConfirm, setMpinConfirm] = useState('');
  const [useBiometrics, setUseBiometrics] = useState(false);
  const action = useAction();
  const { setError } = action;

  useEffect(() => {
    void (async () => {
      try {
        const [status, me] = await Promise.all([cred.credentialStatus(), apiRequest('/auth/me')]);
        setMethods(status.methods); setMobileNumber(me.user.mobileNumber);
        if (status.passwordConfigured) setStep(status.methods.mpin && !status.device.mpinEnabled ? 'mpin' : 'done');
      } catch (error) { setError(message(error)); }
    })();
  }, [setError]);
  useEffect(() => { if (step === 'done') router.dismissTo('/home'); }, [step]);

  const savePassword = () => action.run(async () => {
    await cred.setupPassword({ ...(username.trim() ? { username: username.trim() } : {}), password, confirmation });
    setPassword(''); setConfirmation('');
    setStep(methods?.mpin ? 'mpin' : 'done');
  });
  const saveMpin = () => action.run(async () => {
    await cred.setupMpin(mobileNumber, { mpin, confirmation: mpinConfirm });
    if (useBiometrics) await cred.enableBiometrics(mpin);
    setStep('done');
  });

  return <Frame header={<Header title={step === 'mpin' ? 'Set up MPIN' : 'Create your password'} back={false} />}>
    {step === 'password' && <View style={a.card}>
      <Text style={s.body}>Your mobile number is verified. From now on you sign in with a password — SMS codes are only used to recover your account.</Text>
      <Field label="Username (optional)" autoCapitalize="none" autoCorrect={false} placeholder="your.username" value={username} onChangeText={setUsername} />
      <PasswordField label="New password" autoComplete="new-password" value={password} onChangeText={setPassword} />
      <PasswordField label="Confirm password" autoComplete="new-password" value={confirmation} onChangeText={setConfirmation} />
      <Rules password={password} confirmation={confirmation} />
      <Alert text={action.error} />
      <Button label={action.busy ? 'Saving…' : 'Create password'} disabled={action.busy || password.length < MIN_PASSWORD || password !== confirmation} onPress={() => void savePassword()} />
    </View>}
    {step === 'mpin' && <View style={a.card}>
      <Text style={s.body}>An MPIN lets you sign in quickly on this phone only. Avoid birthdays, repeated digits and parts of your mobile number.</Text>
      <PinField label="New 6-digit MPIN" value={mpin} onChangeText={setMpin} />
      <PinField label="Confirm MPIN" value={mpinConfirm} onChangeText={setMpinConfirm} />
      {cred.biometricsAvailable() && <View style={s.between}><Text style={[s.label, s.grow]}>Unlock MPIN with fingerprint or Face ID</Text>
        <Switch value={useBiometrics} onValueChange={setUseBiometrics} /></View>}
      <Alert text={action.error} />
      <Button label={action.busy ? 'Saving…' : 'Enable MPIN'} disabled={action.busy || !/^\d{6}$/.test(mpin) || mpin !== mpinConfirm} onPress={() => void saveMpin()} />
      <Button label="Skip for now" variant="outline" onPress={() => setStep('done')} />
    </View>}
  </Frame>;
}

// ====================================================================================================
/** A seconds counter that ticks down to zero; start it with `restart(seconds)`. */
function useCountdown() {
  const [remaining, setRemaining] = useState(0);
  const running = remaining > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setRemaining(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return { remaining, restart: setRemaining };
}

/** Forgot password: registered mobile number → SMS code → new password → back to sign-in. */
export function ForgotPasswordScreen() {
  const [step, setStep] = useState(/** @type {'mobile' | 'otp' | 'password' | 'office'} */ ('mobile'));
  const [country, setCountry] = useState('+91');
  const [countryOpen, setCountryOpen] = useState(false);
  const [mobile, setMobile] = useState('');
  const [challenge, setChallenge] = useState(/** @type {{ challengeId: string, maskedMobileNumber: string | null } | null} */ (null));
  const [otp, setOtp] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const action = useAction();
  const { remaining, restart } = useCountdown();
  const mobileError = mobile ? mobileProblem(country, mobile) : '';

  const send = () => action.run(async () => {
    const result = await cred.forgotPassword(country, mobile);
    if (result.channel === 'ADMIN_CODE') { setStep('office'); return; }
    setChallenge(result); setOtp(''); restart(result.resendAfter); setStep('otp');
  });
  const verify = () => action.run(async () => {
    if (!challenge) throw new Error('Request a new code.');
    const result = await cred.verifyRecoveryOtp(country, mobile, challenge.challengeId, otp);
    setResetToken(result.resetToken); setOtp(''); setStep('password');
  });
  const reset = () => action.run(async () => {
    try {
      await cred.resetPassword({ resetToken, newPassword: password, confirmPassword: confirmation });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'INVALID_RESET_TOKEN') {
        setResetToken(''); setChallenge(null); setStep('mobile');
      }
      throw error;
    }
    setResetToken(''); setPassword(''); setConfirmation('');
    router.replace({ pathname: '/login', params: { notice: 'password-reset' } });
  });
  const resetWithCode = () => action.run(async () => {
    await cred.resetWithOfficeCode({ identifier: country + mobile.replace(/\D/g, ''), code, password, confirmation });
    router.dismissTo('/home');
  });
  const mobileInput = <View>
    <Field label="Registered mobile number" keyboardType="phone-pad" autoComplete="tel-national" placeholder={country === '+91' ? '10-digit mobile number' : 'Mobile number'}
      maxLength={country === '+91' ? 10 : 14} value={mobile} onChangeText={value => { setMobile(value.replace(/[^\d]/g, '')); action.setError(''); }}
      prefix={<CountryCode value={country} open={countryOpen} onToggle={() => setCountryOpen(!countryOpen)} />} />
    {countryOpen && <CountryList value={country} onSelect={value => { setCountry(value); setCountryOpen(false); }} />}
    <FieldError text={mobile.length >= (country === '+91' ? 10 : 7) ? mobileError : ''} />
  </View>;
  const passwordInputs = <>
    <PasswordField label="New password" autoComplete="new-password" value={password} onChangeText={setPassword} />
    <PasswordField label="Confirm new password" autoComplete="new-password" value={confirmation} onChangeText={setConfirmation} />
    <Rules password={password} confirmation={confirmation} />
  </>;
  const steps = ['mobile', 'otp', 'password'];

  return <Frame header={<Header title="Forgot password" />}>
    {step !== 'office' && <View accessibilityLabel={`Step ${steps.indexOf(step) + 1} of 3`} style={a.steps}>{steps.map((key, index) =>
      <View key={key} style={[a.step, steps.indexOf(step) >= index && a.stepOn]} />)}</View>}
    <View style={a.card}>
      {step === 'mobile' && <>
        <Text style={s.body}>Enter your registered mobile number. If it belongs to a MyEgate account, we will send a 6-digit verification code to it.</Text>
        {mobileInput}
        <Alert text={action.error} />
        <Button label={action.busy ? 'Sending…' : 'Send OTP'} disabled={action.busy || !mobile || Boolean(mobileError)} onPress={() => void send()} />
        <Link label="I have a code from my society office" onPress={() => { action.setError(''); setStep('office'); }} />
      </>}
      {step === 'otp' && challenge && <>
        <Text style={s.body}>If the number is registered, a code was sent to {challenge.maskedMobileNumber ?? 'it'}. Enter it below.</Text>
        <PinField label="6-digit SMS code" value={otp} onChangeText={value => { setOtp(value); action.setError(''); }} autoFocus />
        <Alert text={action.error} />
        <Button label={action.busy ? 'Verifying…' : 'Verify code'} disabled={action.busy || !/^\d{6}$/.test(otp)} onPress={() => void verify()} />
        <Button label={remaining ? `Resend code in ${remaining}s` : 'Resend code'} variant="outline" disabled={action.busy || remaining > 0} onPress={() => void send()} />
        <Link label="Change mobile number" onPress={() => { setChallenge(null); setOtp(''); action.setError(''); setStep('mobile'); }} />
      </>}
      {step === 'password' && <>
        <Text style={s.body}>Your number is verified. Choose a new password.</Text>
        {passwordInputs}
        <Alert text={action.error} />
        <Button label={action.busy ? 'Saving…' : 'Reset password'} disabled={action.busy || password.length < MIN_PASSWORD || password !== confirmation} onPress={() => void reset()} />
        <Text style={s.small}>Resetting signs you out on every device. You will sign in again with the new password.</Text>
      </>}
      {step === 'office' && <>
        <Text style={s.body}>Enter the one-time reset code your society office gave you.</Text>
        {mobileInput}
        <Field label="One-time code" autoCapitalize="characters" autoCorrect={false} placeholder="XXXX-XXXX-XXXX" value={code} onChangeText={setCode} />
        {passwordInputs}
        <Alert text={action.error} />
        <Button label={action.busy ? 'Resetting…' : 'Reset password'}
          disabled={action.busy || !mobile || Boolean(mobileError) || code.trim().length < 12 || password.length < MIN_PASSWORD || password !== confirmation}
          onPress={() => void resetWithCode()} />
        <Link label="Use an SMS code instead" onPress={() => { action.setError(''); setStep('mobile'); }} />
      </>}
    </View>
  </Frame>;
}

// ====================================================================================================
export function SecurityScreen() {
  const [status, setStatus] = useState(/** @type {cred.CredentialStatus | null} */ (null));
  const [mobileNumber, setMobileNumber] = useState('');
  const [devices, setDevices] = useState(/** @type {any[]} */ ([]));
  const [biometric, setBiometric] = useState(false);
  const [panel, setPanel] = useState('');
  const [fields, setFields] = useState(/** @type {Record<string, string>} */ ({}));
  const [notice, setNotice] = useState('');
  const action = useAction();
  const field = (name) => ({ value: fields[name] ?? '', onChangeText: (value) => setFields(previous => ({ ...previous, [name]: value })) });
  const open = (name) => { setPanel(panel === name ? '' : name); setFields({}); action.setError(''); setNotice(''); };

  async function load() {
    const [next, me, list, bio] = await Promise.all([cred.credentialStatus(), apiRequest('/auth/me'), cred.trustedDevices(), cred.biometricEnabled()]);
    setStatus(next); setMobileNumber(me.user.mobileNumber); setDevices(list.items); setBiometric(bio && next.device.mpinEnabled);
  }
  // Loads once on open; later reloads happen after each change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void action.run(load); }, []);
  const submit = (task, done) => action.run(async () => { await task(); setPanel(''); setFields({}); setNotice(done); await load(); });
  const f = fields;

  if (!status) return <Frame header={<Header title="Login & Security" />}><Text style={s.body}>{action.error || 'Loading…'}</Text></Frame>;
  return <Frame header={<Header title="Login & Security" />}>
    {notice ? <View style={a.trusted}><Icon name="checkmark-circle" size={18} tint={color.success} /><Text style={[s.small, s.grow]}>{notice}</Text></View> : null}
    <Text style={s.section}>Password</Text>
    <Row icon="lock-closed-outline" title={status.passwordConfigured ? 'Change password' : 'Create password'}
      subtitle={status.passwordConfigured ? 'Signs you out on your other devices' : 'Required for sign-in with mobile number or username'}
      onPress={() => status.passwordConfigured ? open('password') : router.push('/setup-credentials')} />
    {panel === 'password' && <View style={a.card}>
      <PasswordField label="Current password" {...field('current')} />
      <PasswordField label="New password" autoComplete="new-password" {...field('password')} />
      <PasswordField label="Confirm new password" autoComplete="new-password" {...field('confirmation')} />
      <Rules password={f.password ?? ''} confirmation={f.confirmation ?? ''} />
      <Alert text={action.error} />
      <Button label="Save password" disabled={action.busy || !f.current || (f.password ?? '').length < MIN_PASSWORD || f.password !== f.confirmation}
        onPress={() => void submit(() => cred.changePassword({ currentPassword: f.current, password: f.password, confirmation: f.confirmation }), 'Password changed. Other devices were signed out.')} />
    </View>}
    {status.passwordConfigured && <Row icon="at-outline" title="Username" subtitle={status.username ?? 'Not set — add one to sign in with a username'} onPress={() => open('username')} />}
    {panel === 'username' && <View style={a.card}>
      <Field label="Username" autoCapitalize="none" autoCorrect={false} placeholder="your.username" {...field('username')} />
      <PasswordField label="Current password" {...field('current')} />
      <Alert text={action.error} />
      <Button label="Save username" disabled={action.busy || !f.current || (f.username ?? '').trim().length < 4}
        onPress={() => void submit(() => cred.changeUsername({ username: f.username.trim(), currentPassword: f.current }), 'Username saved.')} />
    </View>}

    {status.methods.mpin && status.passwordConfigured && <>
      <Text style={s.section}>MPIN on this phone</Text>
      {!status.device.mpinEnabled ? <Row icon="keypad-outline" title="Set up MPIN" subtitle="Quick sign-in on this phone only" onPress={() => open('mpin-setup')} />
        : status.device.mpinLocked ? <Row icon="lock-open-outline" tint={color.warning} title="MPIN locked — reset it" subtitle="Too many wrong attempts. Confirm your password to set a new MPIN." onPress={() => open('mpin-reset')} />
          : <>
            <Row icon="keypad-outline" title="Change MPIN" onPress={() => open('mpin-change')} />
            <Row icon="refresh-outline" title="Forgot MPIN" subtitle="Set a new one with your password" onPress={() => open('mpin-reset')} />
            {cred.biometricsAvailable() && <Row icon="finger-print" title="Fingerprint / Face ID" subtitle="Unlocks your MPIN on this phone" onPress={() => open('biometric')}
              end={<Switch value={biometric} onValueChange={value => value ? open('biometric') : void submit(cred.disableBiometrics, 'Biometric unlock turned off.')} />} />}
            <Row icon="close-circle-outline" tint={color.error} title="Turn off MPIN on this phone" onPress={() => void submit(cred.disableMpin, 'MPIN turned off on this phone.')} />
          </>}
      {(panel === 'mpin-setup' || panel === 'mpin-reset') && <View style={a.card}>
        <PinField label="New 6-digit MPIN" {...field('mpin')} />
        <PinField label="Confirm MPIN" {...field('confirmation')} />
        <PasswordField label="Current password" {...field('current')} />
        <Alert text={action.error} />
        <Button label="Save MPIN" disabled={action.busy || !/^\d{6}$/.test(f.mpin ?? '') || f.mpin !== f.confirmation || !f.current}
          onPress={() => void submit(() => cred.setupMpin(mobileNumber, { mpin: f.mpin, confirmation: f.confirmation, currentPassword: f.current, reset: panel === 'mpin-reset' }), 'MPIN saved for this phone.')} />
      </View>}
      {panel === 'mpin-change' && <View style={a.card}>
        <PinField label="Current MPIN" {...field('current')} />
        <PinField label="New MPIN" {...field('mpin')} />
        <PinField label="Confirm new MPIN" {...field('confirmation')} />
        <Alert text={action.error} />
        <Button label="Change MPIN" disabled={action.busy || !/^\d{6}$/.test(f.current ?? '') || !/^\d{6}$/.test(f.mpin ?? '') || f.mpin !== f.confirmation}
          onPress={() => void submit(() => cred.changeMpin({ currentMpin: f.current, mpin: f.mpin, confirmation: f.confirmation }), 'MPIN changed.')} />
      </View>}
      {panel === 'biometric' && !biometric && <View style={a.card}>
        <Text style={s.body}>Enter your MPIN once. It is kept in this phone&apos;s secure storage and released only after a fingerprint or Face ID check.</Text>
        <PinField label="Your MPIN" {...field('mpin')} />
        <Alert text={action.error} />
        <Button label="Turn on" disabled={action.busy || !/^\d{6}$/.test(f.mpin ?? '')} onPress={() => void submit(async () => {
          // Confirms the MPIN with the server first (same value in and out), so a mistyped MPIN is never stored.
          await cred.changeMpin({ currentMpin: f.mpin, mpin: f.mpin, confirmation: f.mpin });
          await cred.enableBiometrics(f.mpin);
        }, 'Biometric unlock turned on.')} />
      </View>}
    </>}

    {devices.length > 0 && <>
      <Text style={s.section}>Trusted devices</Text>
      {devices.map(device => <Row key={device.id} icon={device.platform === 'ios' ? 'phone-portrait-outline' : 'phone-portrait'} title={device.deviceName + (device.current ? ' (this phone)' : '')}
        subtitle={(device.locked ? 'MPIN locked · ' : '') + (device.lastUsedAt ? 'Last used ' + new Date(device.lastUsedAt).toLocaleDateString() : 'Not used yet')}
        onPress={() => {}} end={<Link label="Remove" onPress={() => void submit(() => cred.revokeTrustedDevice(device.id, device.current), 'Device removed. Its MPIN no longer works.')} />} />)}
    </>}
    {!panel && <Alert text={action.error} />}
  </Frame>;
}

const a = StyleSheet.create({
  page: { paddingHorizontal: 0, paddingTop: 0, gap: 18 },
  hero: { paddingHorizontal: 24, paddingTop: 34, paddingBottom: 64, gap: 6, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  brand: { alignSelf: 'flex-start', backgroundColor: '#FFFFFF', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 14 },
  heroTitle: { fontSize: 30, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.6 },
  heroSubtitle: { fontSize: 15, color: '#DCE7FF' },
  slogan: { fontSize: 12, fontWeight: '700', color: '#9CC7FF', marginTop: 8, letterSpacing: 0.4, textTransform: 'uppercase' },
  overlap: { marginHorizontal: 20, marginTop: -48 },
  card: { padding: 18, gap: 14, borderRadius: 24, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line, boxShadow: '0px 10px 30px rgba(8, 21, 56, 0.10)' },
  segments: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: color.bg },
  segment: { flex: 1, minHeight: 44, borderRadius: 11, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: color.paper, boxShadow: '0px 2px 8px rgba(8, 21, 56, 0.08)' },
  segmentText: { fontSize: 13, fontWeight: '600', color: color.muted, flexShrink: 1 },
  segmentTextOn: { color: color.primary, fontWeight: '800' },
  country: { minHeight: 48, paddingLeft: 13, paddingRight: 10, flexDirection: 'row', alignItems: 'center', gap: 4, borderRightWidth: 1, borderRightColor: color.line },
  countryText: { fontSize: 15, fontWeight: '700', color: color.ink },
  countryTextOn: { color: color.primary },
  countryList: { marginTop: 6, borderRadius: 14, borderWidth: 1, borderColor: color.line, backgroundColor: '#fff', overflow: 'hidden' },
  countryRow: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  countryRowOn: { backgroundColor: color.tint },
  countryCode: { width: 44, fontSize: 14, fontWeight: '700', color: color.ink },
  fieldError: { marginTop: 6, fontSize: 12, fontWeight: '600', color: '#a52a41' },
  forgotRow: { alignItems: 'flex-end', marginTop: -4 },
  footer: { marginHorizontal: 24, gap: 6 },
  secureNote: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  steps: { flexDirection: 'row', gap: 6 },
  step: { flex: 1, height: 4, borderRadius: 2, backgroundColor: color.line },
  stepOn: { backgroundColor: color.primary },
  eye: { width: 46, height: 48, alignItems: 'center', justifyContent: 'center' },
  pin: { minHeight: 56, borderWidth: 1, borderColor: color.line, borderRadius: 14, backgroundColor: '#fff', textAlign: 'center', fontSize: 26, letterSpacing: 14, color: color.ink, fontWeight: '700' },
  rules: { gap: 6 },
  rule: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  alert: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 12, backgroundColor: '#FFF4F5', alignItems: 'flex-start' },
  trusted: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 12, backgroundColor: '#ECFDF3', alignItems: 'center' },
  notice: { flexDirection: 'row', gap: 10, padding: 12, borderRadius: 14, backgroundColor: color.tint, alignItems: 'flex-start' },
  center: { textAlign: 'center', paddingHorizontal: 28 },
});
