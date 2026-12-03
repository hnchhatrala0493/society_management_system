import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';

export type Language = 'en' | 'gu' | 'hi';
export type Theme = 'system' | 'light' | 'dark';
type Preferences = { language: Language; theme: Theme; onboarded: boolean };
const key = 'myegate.guard.preferences';
const defaults: Preferences = { language: 'en', theme: 'system', onboarded: false };
export function useGuardPreferences() {
  const [preferences, setPreferences] = useState(defaults);
  const [loaded, setLoaded] = useState(false);
  const current = useRef(defaults);
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(key).then(raw => {
      if (!mounted || !raw) return;
      const value = JSON.parse(raw) as Partial<Preferences>;
      const next: Preferences = {
        language: value.language === 'gu' || value.language === 'hi' ? value.language : 'en',
        theme: value.theme === 'light' || value.theme === 'dark' ? value.theme : 'system',
        onboarded: value.onboarded === true,
      };
      current.current = next;
      setPreferences(next);
    }).catch(() => {}).finally(() => { if (mounted) setLoaded(true); });
    return () => { mounted = false; };
  }, []);
  function save(change: Partial<Preferences>) {
    const next = { ...current.current, ...change };
    current.current = next; setPreferences(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(key, JSON.stringify(next))).catch(() => {});
  }
  return { preferences, loaded, save };
}
export const languageOptions = [['en', 'English'], ['gu', 'ગુજરાતી'], ['hi', 'हिन्दी']] as const;
const copy: Record<string, [string, string]> = {
  Home: ['મુખ્ય પૃષ્ઠ', 'होम'], Visitors: ['મુલાકાતીઓ', 'आगंतुक'], 'Scan QR': ['QR સ્કેન', 'QR स्कैन'],
  History: ['ઇતિહાસ', 'इतिहास'], More: ['વધુ', 'और'], 'My Shift': ['મારી શિફ્ટ', 'मेरी शिफ्ट'],
  'Log out': ['લૉગ આઉટ', 'लॉग आउट'], 'Sign in': ['સાઇન ઇન', 'साइन इन'],
  'Send OTP': ['OTP મોકલો', 'OTP भेजें'], 'Verify and continue': ['ચકાસો અને આગળ વધો', 'सत्यापित करें और आगे बढ़ें'],
  'Mobile number': ['મોબાઇલ નંબર', 'मोबाइल नंबर'], 'One-time code': ['એક વખતનો કોડ', 'एक बार का कोड'],
  'Change mobile number': ['મોબાઇલ નંબર બદલો', 'मोबाइल नंबर बदलें'], 'Resend OTP': ['OTP ફરી મોકલો', 'OTP फिर भेजें'],
  'Select assignment': ['સોંપણી પસંદ કરો', 'असाइनमेंट चुनें'], 'Assigned shift': ['સોંપેલી શિફ્ટ', 'निर्धारित शिफ्ट'],
  'Gate dashboard': ['ગેટ ડેશબોર્ડ', 'गेट डैशबोर्ड'], 'Quick actions': ['ઝડપી કાર્યો', 'त्वरित कार्रवाइयाँ'],
  'Today’s summary': ['આજનો સારાંશ', 'आज का सारांश'], 'Pending approvals': ['બાકી મંજૂરીઓ', 'लंबित स्वीकृतियाँ'],
  Language: ['ભાષા', 'भाषा'], Theme: ['થીમ', 'थीम'], Settings: ['સેટિંગ્સ', 'सेटिंग्स'],
  'New visitor': ['નવા મુલાકાતી', 'नया आगंतुक'], 'Search visitors': ['મુલાકાતી શોધો', 'आगंतुक खोजें'],
  Pending: ['બાકી', 'लंबित'], Approved: ['મંજૂર', 'स्वीकृत'], Inside: ['અંદર', 'अंदर'], Rejected: ['નામંજૂર', 'अस्वीकृत'],
  Completed: ['પૂર્ણ', 'पूर्ण'], Expired: ['સમાપ્ત', 'समाप्त'], Cancelled: ['રદ', 'रद्द'],
  Retry: ['ફરી પ્રયાસ કરો', 'फिर प्रयास करें'], Back: ['પાછા', 'वापस'], Next: ['આગળ', 'आगे'],
  Skip: ['છોડો', 'छोड़ें'], 'Get started': ['શરૂ કરો', 'शुरू करें'], Notifications: ['સૂચનાઓ', 'सूचनाएँ'],
};
export const translator = (language: Language) => (label: string) => language === 'en'
  ? label : copy[label]?.[language === 'gu' ? 0 : 1] ?? label;
