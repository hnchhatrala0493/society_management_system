import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useRef, useState } from 'react';

export const companies = [
  ['TechNova Pvt. Ltd.', 'Ahmedabad, Gujarat', 'business-outline', '#5145e5'],
  ['Apex Industries', 'Vadodara, Gujarat', 'construct-outline', '#cd750d'],
  ['Inova Solutions', 'Surat, Gujarat', 'bulb-outline', '#038977'],
  ['Bytech Systems', 'Rajkot, Gujarat', 'hardware-chip-outline', '#2864db'],
];

export const hosts = [
  ['Rahul Shah', 'Manager · IT Department'], ['Priya Mehta', 'HR Manager'],
  ['Amit Patel', 'Facility Manager'], ['Neha Joshi', 'Admin Executive'],
  ['Vikram Singh', 'Security Manager'],
];

export const demoProfile = { name: 'Himanshu Joshi', email: '', phone: '', organization: '' };
/** @typedef {{ name: string, email: string, phone: string, organization: string }} Profile */
/** @typedef {Profile & { company: string, host: string, purpose: string, date: string, time: string, people: number, idType: string, vehicle: string, notes: string, idFile?: string, photo?: string }} Draft */
/** @type {Draft} */
const emptyDraft = { ...demoProfile, name: '', company: '', host: '', purpose: '', date: '', time: '', people: 1, idType: '', vehicle: '', notes: '' };

export function dateKey(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function dateLabel(date) {
  return date ? new Date(date + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export function isActivePass(visit) {
  return visit.status === 'Approved' && visit.date >= dateKey(new Date());
}

function seedVisits() {
  return ['Approved', 'Pending', 'Completed', 'Rejected'].map((status, index) => {
    const date = new Date();
    date.setDate(date.getDate() + [1, 8, -4, -10][index]);
    return { ...demoProfile, id: 'VISIT-DEMO-00' + (index + 1), company: companies[index][0], host: hosts[index][0], status, date: dateKey(date), time: ['03:30 PM', '11:00 AM', '10:30 AM', '04:00 PM'][index], people: 1, purpose: 'Business Meeting' };
  });
}

/** @typedef {ReturnType<typeof seedVisits>[number]} Visit */
/** @typedef {{ visits: Visit[], profile: Profile, demoSignedIn: boolean, setDemoSignedIn: import('react').Dispatch<import('react').SetStateAction<boolean>>, setProfile: import('react').Dispatch<import('react').SetStateAction<Profile>>, draft: Draft, startDraft: (previous?: Partial<Draft>) => void, updateDraft: (values: Partial<Draft>) => void, submit: () => Promise<boolean>, ready: boolean, storageError: boolean, refreshVisits: () => Promise<void>, readAlerts: string[], markAlertRead: (id: string) => void }} VisitState */
const VisitContext = createContext(/** @type {VisitState | null} */ (null));
const storageKey = 'visitpro.requests.v1';

export function VisitProvider({ children }) {
  const [visits, setVisits] = useState(seedVisits);
  const [demoSignedIn, setDemoSignedIn] = useState(false);
  const [profile, setProfile] = useState({ ...demoProfile, name: '' });
  const [draft, setDraft] = useState(emptyDraft);
  const [readAlerts, setReadAlerts] = useState(/** @type {string[]} */ ([]));
  const [storageError, setStorageError] = useState(false);
  const [ready, setReady] = useState(false);
  const submitted = useRef(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(storageKey).then((value) => {
      if (active && value) setVisits(JSON.parse(value));
    }).catch(() => {
      if (active) setStorageError(true);
    }).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  async function refreshVisits() {
    const current = visits;
    try {
      const data = await AsyncStorage.getItem(storageKey);
      if (data) {
        const stored = JSON.parse(data);
        setVisits(latest => latest === current ? stored : latest);
      }
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  function markAlertRead(id) {
    setReadAlerts(current => current.includes(id) ? current : [...current, id]);
  }

  /** @param {Partial<Draft>} previous */
  function startDraft(previous = {}) {
    submitted.current = false;
    setDraft({ ...emptyDraft, ...profile, company: previous.company || '', host: previous.host || '', purpose: previous.purpose || '' });
  }

  function updateDraft(values) {
    setDraft((current) => ({ ...current, ...values }));
  }

  async function submit() {
    if (!ready || submitted.current) return false;
    submitted.current = true;
    // Identity attachments stay in memory and are never written to local storage.
    const { idFile, photo, ...details } = draft;
    const next = [{ ...details, id: 'VISIT-' + Date.now(), status: 'Pending', hasId: Boolean(idFile), hasPhoto: Boolean(photo) }, ...visits];
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(next));
      setVisits(next);
      setDraft(emptyDraft);
      setStorageError(false);
      return true;
    } catch {
      submitted.current = false;
      setStorageError(true);
      return false;
    }
  }

  return <VisitContext.Provider value={{ visits, profile, setProfile, demoSignedIn, setDemoSignedIn, draft, startDraft, updateDraft, submit, ready, storageError, refreshVisits, readAlerts, markAlertRead }}>{children}</VisitContext.Provider>;
}

export function useVisits() {
  const state = useContext(VisitContext);
  if (!state) throw new Error('Visit screens require VisitProvider.');
  return state;
}
