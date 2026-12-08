import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Linking, Pressable, Text, TextInput, View } from 'react-native';
import { myEgateEmblem } from '../branding';
import { languageOptions, translator, useGuardPreferences } from '../guard/preferences';
import { OtpBoxes } from '../guard/otp-input';
import { GuardButton, GuardCard, GuardHeader, GuardHero, GuardLoading, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle, guardStyles, useGuardPalette, type IconName } from '../guard/ui';
import { useAndroidBack } from '../hooks/useAndroidBack';
import { mobileError, useOtpLogin, validMobile } from '../hooks/useOtpLogin';
import { GuardBrandHero, GuardCodeActivation, GuardSignInCard } from '../guard/credential-screens';
import { apiConfigured, checkAppStatus, clearSessionNotice, useSessionNotice, type AppStatus } from '../services/api';

const intro: { title: string; copy: string; icon: IconName }[] = [
  { title: 'Smart Visitor Management', copy: 'Register visitors digitally and keep records organized at the gate.', icon: 'people-outline' },
  { title: 'Instant Resident Approval', copy: 'Check the resident’s decision before confirming a visitor’s entry.', icon: 'checkmark-circle-outline' },
  { title: 'Manage Your Gate Efficiently', copy: 'Review gate activity, deliveries and shift responsibilities in one place.', icon: 'shield-checkmark-outline' },
];

export default function GuardLogin() {
  const { preferences, loaded, save } = useGuardPreferences();
  const [step, setStep] = useState(0);
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const [phone, setPhone] = useState('');
  const [touched, setTouched] = useState(false);
  // SMS OTP is first-time activation (and recovery): after it, the guard creates a password (and optional MPIN).
  const otp = useOtpLogin(() => { clearSessionNotice(); router.replace('/guard-setup'); }, 'guard');
  const [mode, setMode] = useState<'signin' | 'sms' | 'code'>('signin');
  const sessionNotice = useSessionNotice();
  const [status, setStatus] = useState<AppStatus | null>(null);
  const version = Constants.expoConfig?.version ?? '1.0.0';
  useEffect(() => {
    if (!apiConfigured) return;
    let active = true;
    // Forced-update and maintenance status. A failed check never blocks sign-in: the server enforces both anyway.
    checkAppStatus(version).then(value => { if (active) setStatus(value); }).catch(() => {});
    return () => { active = false; };
  }, [version]);
  const blocked = Boolean(status?.updateRequired || status?.maintenanceMode);
  useAndroidBack(() => {
    if (choosingLanguage) setChoosingLanguage(false);
    else if (!preferences.onboarded) {
      if (!step) return false;
      setStep(step - 1);
    } else if (mode === 'signin') return false;
    else if (!otp.busy) {
      if (!otp.challenge) setMode('signin');
      otp.reset();
    }
    return true;
  });
  const t = translator(preferences.language);
  const item = intro[step]!;
  // Explain as soon as 10 digits are in (or the field was left), so a disabled Send OTP is never a mystery.
  const inputError = touched || phone.length >= 10 ? mobileError(phone) : '';
  const links = {
    terms: process.env.EXPO_PUBLIC_GUARD_TERMS_URL,
    privacy: process.env.EXPO_PUBLIC_GUARD_PRIVACY_URL,
    support: process.env.EXPO_PUBLIC_GUARD_SUPPORT_URL,
  };
  const open = (url?: string) => url?.startsWith('https://')
    ? void Linking.openURL(url).catch(() => otp.setError('Could not open the link.'))
    : otp.setError('This link is not available yet. Contact your society office.');
  return <GuardTheme theme={preferences.theme}>
    <GuardHeader title={choosingLanguage ? t('Language') : 'Smart Security. Seamless Access.'}
      action={!choosingLanguage ? <GuardButton label={t('Language')} icon="language-outline" secondary onPress={() => setChoosingLanguage(true)} /> : undefined} />
    <GuardScroll>
      {!loaded ? <GuardLoading label="Loading guard workspace" /> : choosingLanguage ? <GuardCard>
        <GuardTitle>{t('Language')}</GuardTitle>{languageOptions.map(([language, label]) => <GuardButton key={language} label={label}
          secondary selected={preferences.language === language} onPress={() => save({ language })} />)}
        <GuardButton label={t('Back')} onPress={() => setChoosingLanguage(false)} />
      </GuardCard> : !preferences.onboarded ? <>
        <GuardHero title={t(item.title)} copy={t(item.copy)}><Ionicons name={item.icon} size={68} color="#8EF0EB" /></GuardHero>
        <View accessibilityLabel={`Page ${step + 1} of ${intro.length}`} style={guardStyles.row}>{intro.map((_, index) =>
          <View key={index} style={{ width: index === step ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: index === step ? '#007A7D' : '#C3D7EA' }} />)}</View>
        <GuardButton label={step === 2 ? t('Get started') : t('Next')} onPress={() => step === 2 ? save({ onboarded: true }) : setStep(step + 1)} />
        <GuardButton label={t('Skip')} onPress={() => save({ onboarded: true })} secondary />
      </> : <>
        {mode === 'signin' ? <GuardBrandHero /> : <View style={{ alignItems: 'center', gap: 10, paddingTop: 8 }}>
          <Image source={myEgateEmblem} style={{ width: 72, height: 72 }} accessibilityLabel="MyEgate Guard" />
          <GuardTitle>{otp.challenge ? t('Verify OTP') : t('Welcome Back')}</GuardTitle>
          <GuardText muted>{otp.challenge
            ? t('Enter the 6-digit code sent to') + ' ' + otp.challenge.maskedMobileNumber
            : 'First-time sign-in: verify your registered number with an SMS code.'}</GuardText>
        </View>}
        {sessionNotice && <GuardNotice text={sessionNotice} error />}
        {status?.updateRequired && <GuardNotice text={`This version (${version}) is no longer supported. Update MyEgate Guard to ${status.latestVersion} to continue.`} error />}
        {status?.maintenanceMode && <GuardNotice text="MyEgate Guard is under maintenance. Please try again shortly." error />}
        {!status?.updateRequired && status?.updateAvailable && <GuardNotice text={`A newer version (${status.latestVersion}) is available.`} />}
        {!apiConfigured && <GuardNotice text={__DEV__ ? 'The Guard API URL is not configured. Set EXPO_PUBLIC_API_BASE_URL (for example http://192.168.1.20:5002/api).' : 'This app build is misconfigured. Contact your society office.'} error />}
        {mode === 'signin' && <GuardSignInCard blocked={blocked} onActivate={() => setMode('sms')} />}
        {mode === 'code' && <GuardCodeActivation onBack={() => setMode('signin')} />}
        {mode === 'sms' && otp.error && <GuardNotice text={otp.error} error />}
        {mode === 'sms' && <GuardCard>{otp.challenge ? <>
          <OtpBoxes value={otp.code} autoFocus disabled={otp.busy} error={Boolean(otp.error)}
            onChange={value => { otp.setCode(value); if (otp.error) otp.setError(''); }} />
          <GuardButton label={otp.busy ? t('Verifying…') : t('Verify OTP')} onPress={() => void otp.verify()}
            disabled={otp.busy || blocked || otp.code.length !== 6} />
          <GuardButton label={otp.remaining ? `${t('Resend OTP in')} ${otp.remaining}s` : t('Resend OTP')}
            onPress={() => void otp.resend()} disabled={otp.busy || otp.remaining > 0} secondary />
          <GuardButton label={t('Change Mobile Number')} onPress={otp.reset} disabled={otp.busy} secondary />
        </> : <>
          <MobileInput label={t('Mobile Number')} placeholder={t('Enter your mobile number')} value={phone} error={inputError}
            onChange={value => { setPhone(value); otp.setError(''); }} onBlur={() => setTouched(true)}
            onSubmit={() => { setTouched(true); if (validMobile(phone) && !blocked) void otp.send(phone); }} />
          <GuardButton label={otp.busy ? t('Checking…') : t('Continue')} onPress={() => { setTouched(true); void otp.send(phone); }}
            disabled={otp.busy || !validMobile(phone) || !apiConfigured || blocked} />
        </>}{otp.busy && <GuardText muted>{otp.challenge ? 'Verifying your code…' : 'Checking your number and sending the code…'}</GuardText>}
          {!otp.challenge && <GuardButton label="I have a code from my society admin" onPress={() => setMode('code')} secondary />}
          <GuardButton label="Back to sign in" onPress={() => { otp.reset(); setMode('signin'); }} secondary />
        </GuardCard>}
        <Text style={{ textAlign: 'center', color: '#526783', fontSize: 13, lineHeight: 19 }}>
          {t('By continuing, you agree to our')}{' '}
          <Text accessibilityRole="link" style={{ color: '#007A7D', fontWeight: '800' }} onPress={() => open(links.terms)}>{t('Terms & Conditions')}</Text>
          {' '}{t('and')}{' '}
          <Text accessibilityRole="link" style={{ color: '#007A7D', fontWeight: '800' }} onPress={() => open(links.privacy)}>{t('Privacy Policy')}</Text>
        </Text>
        {links.support?.startsWith('https://') && <GuardButton label={t('Contact support')} secondary onPress={() => open(links.support)} />}
        <GuardText muted>{'Version ' + version}</GuardText>
      </>}
    </GuardScroll>
  </GuardTheme>;
}

/** Indian mobile number only: digits, at most 10, numeric keyboard. No country picker (+91 is implied). */
function MobileInput({ label, placeholder, value, error, onChange, onBlur, onSubmit }: {
  label: string; placeholder: string; value: string; error: string; onChange: (digits: string) => void; onBlur: () => void; onSubmit: () => void;
}) {
  const c = useGuardPalette();
  return <View style={{ gap: 6 }}>
    <Text style={{ color: c.text, fontWeight: '800' }}>{label}</Text>
    <Pressable accessible={false} style={[guardStyles.field, { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface,
      borderColor: error ? '#C62828' : c.line }]}>
      <Ionicons name="call-outline" size={18} color={c.teal} />
      {/* No maxLength: autofill and paste deliver "+91 87808 70844" or "087808 70844", which must be normalised, not truncated. */}
      <TextInput value={value} onChangeText={text => onChange(normaliseMobile(text))} onBlur={onBlur} onSubmitEditing={onSubmit}
        placeholder={placeholder} placeholderTextColor={c.muted} keyboardType="number-pad" inputMode="numeric"
        autoComplete="tel-national" textContentType="telephoneNumber" returnKeyType="done" accessibilityLabel={label}
        style={{ flex: 1, color: c.text, fontSize: 17, letterSpacing: 1, paddingVertical: 0 }} />
    </Pressable>
    {error ? <Text accessibilityLiveRegion="polite" style={{ color: '#C62828', fontSize: 13 }}>{error}</Text> : null}
  </View>;
}

/** Digits only; drops a leading +91 / 91 / 0 from pasted or autofilled numbers; at most 10 digits. */
function normaliseMobile(text: string) {
  let digits = text.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length > 10 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}
