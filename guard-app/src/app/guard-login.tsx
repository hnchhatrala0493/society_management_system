import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { myEgateEmblem } from '../branding';
import { languageOptions, translator, useGuardPreferences } from '../guard/preferences';
import { GuardBadge, GuardButton, GuardCard, GuardField, GuardHeader, GuardHero, GuardLoading, GuardNotice, GuardScroll, GuardText, GuardTheme, GuardTitle, guardStyles, type IconName } from '../guard/ui';
import { useOtpLogin } from '../hooks/useOtpLogin';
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
  const [country, setCountry] = useState('+91');
  const otp = useOtpLogin(() => { clearSessionNotice(); router.replace('/guard'); }, 'guard');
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
  const t = translator(preferences.language);
  const item = intro[step]!;
  function send() {
    const digits = phone.replace(/[ ()-]/g, '');
    if (!/^\d{7,15}$/.test(digits) || (country === '+91' && !/^[6-9]\d{9}$/.test(digits))) {
      otp.setError('Enter a valid mobile number.');
      return;
    }
    void otp.send(country, digits);
  }
  const legal = [
    ['Privacy Policy', process.env.EXPO_PUBLIC_GUARD_PRIVACY_URL],
    ['Terms', process.env.EXPO_PUBLIC_GUARD_TERMS_URL],
    ['Contact support', process.env.EXPO_PUBLIC_GUARD_SUPPORT_URL],
  ].filter(([, value]) => value?.startsWith('https://'));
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
        <GuardHero title={t(otp.challenge ? 'Verify and continue' : 'Sign in')} copy={otp.challenge ? 'Code sent to ' + otp.challenge.maskedMobileNumber : 'Use the mobile number registered to your guard assignment.'}>
          <Image source={myEgateEmblem} style={{ width: 56, height: 56 }} /><GuardBadge label={'Version ' + version} />
        </GuardHero>
        {sessionNotice && <GuardNotice text={sessionNotice} error />}
        {status?.updateRequired && <GuardNotice text={`This version (${version}) is no longer supported. Update MyEgate Guard to ${status.latestVersion} to continue.`} error />}
        {status?.maintenanceMode && <GuardNotice text="MyEgate Guard is under maintenance. Please try again shortly." error />}
        {!status?.updateRequired && status?.updateAvailable && <GuardNotice text={`A newer version (${status.latestVersion}) is available.`} />}
        {otp.error && <GuardNotice text={otp.error} error />}
        {!apiConfigured && <GuardNotice text="The Guard API URL is not configured. Set EXPO_PUBLIC_API_BASE_URL (for example http://192.168.1.20:5002/api)." error />}
        {__DEV__ && otp.challenge?.devOtp && <GuardNotice text={'Development code (mock SMS provider): ' + otp.challenge.devOtp} />}
        <GuardCard>{otp.challenge ? <>
          <GuardField label={t('One-time code')} autoFocus value={otp.code} onChangeText={value => otp.setCode(value.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="sms-otp" maxLength={6} />
          <GuardButton label={t('Verify and continue')} onPress={() => void otp.verify()} disabled={otp.busy || blocked || !/^\d{6}$/.test(otp.code)} />
          <GuardButton label={otp.remaining ? t('Resend OTP') + ' · ' + otp.remaining + 's' : t('Resend OTP')} onPress={() => void otp.resend()} disabled={otp.busy || otp.remaining > 0} secondary />
          <GuardButton label={t('Change mobile number')} onPress={otp.reset} disabled={otp.busy} secondary />
        </> : <>
          <GuardTitle>{t('Mobile number')}</GuardTitle><View style={guardStyles.wrap}>{['+91', '+1', '+44', '+971'].map(value =>
            <GuardButton key={value} label={value} selected={country === value} secondary onPress={() => setCountry(value)} />)}</View>
          <GuardField label={t('Mobile number')} keyboardType="phone-pad" autoComplete="tel-national" value={phone} onChangeText={value => { setPhone(value); otp.setError(''); }} maxLength={24} />
          <GuardButton label={t('Send OTP')} onPress={send} disabled={otp.busy || !phone.trim() || !apiConfigured || blocked} />
        </>}{otp.busy && <GuardText muted>Checking your request…</GuardText>}</GuardCard>
        {legal.length > 0 && <View style={guardStyles.wrap}>{legal.map(([label, url]) => <GuardButton key={label} label={label!} secondary
          onPress={() => void Linking.openURL(url!).catch(() => otp.setError('Could not open the link.'))} />)}</View>}
        {__DEV__ && <GuardButton label="Open development preview" secondary onPress={() => router.push({ pathname: '/guard', params: { preview: '1' } })} />}
      </>}
    </GuardScroll>
  </GuardTheme>;
}
