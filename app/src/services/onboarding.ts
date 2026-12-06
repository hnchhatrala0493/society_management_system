import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiRequest } from './api';

/*
 * New resident onboarding: find a society by location, pick block and flat, send a request, follow it, and complete the
 * profile after the society office approves. The server checks every id against its own records; the app only displays.
 */
export type Place = { id: string; name: string; societyCount: number };
export type SocietyOption = {
  id: string; name: string; address: string | null; city: string; state: string; country: string; postalCode: string | null; logo: string | null;
  contact: { phone: string | null; email: string | null } | null;
};
export type BlockOption = { id: string; name: string; code: string; totalFloors: number };
export type FlatOption = { id: string; number: string; floorNumber: number };
export type RequestStatus = 'PENDING' | 'NEEDS_INFORMATION' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'SUSPENDED' | 'INACTIVE';
export type JoinRequest = {
  id: string; reference: string | null; status: RequestStatus; statusMessage: string; residentType: string; verifiedMobile: string;
  society: { id: string; name: string | null; city: string | null; state: string | null; country: string | null };
  block: { id: string; name: string; code: string } | null;
  flat: { id: string; number: string; formattedNumber: string } | null;
  submittedAt: string | null; reviewedAt: string | null; decisionReason: string | null;
  requestedInformation: string | null; informationResponse: string | null;
  history: { status: string; at: string; note: string | null }[];
};
export type Completion = {
  onboardingStatus: 'NOT_STARTED' | 'PENDING' | 'NEEDS_INFORMATION' | 'REJECTED' | 'APPROVED' | 'COMPLETED';
  request: JoinRequest | null; profileCompleted: boolean; missingFields: 'fullName'[]; optionalFields: 'email'[];
  values: { fullName: string | null; email: string | null };
  verified: { mobileNumber: string; mobileVerified: boolean }; passwordConfigured: boolean;
};

const query = (values: Record<string, string | undefined>) =>
  '?' + Object.entries(values).flatMap(([key, value]) => value ? [key + '=' + encodeURIComponent(value)] : []).join('&');
const post = <T>(path: string, body: object) => apiRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const onboarding = {
  countries: (signal?: AbortSignal) => apiRequest<{ items: Place[] }>('/resident-onboarding/countries', { signal }),
  states: (countryId: string, signal?: AbortSignal) => apiRequest<{ items: Place[] }>('/resident-onboarding/states' + query({ countryId }), { signal }),
  cities: (stateId: string, signal?: AbortSignal) => apiRequest<{ items: Place[] }>('/resident-onboarding/cities' + query({ stateId }), { signal }),
  societies: (place: { countryId: string; stateId: string; cityId: string }, search?: string, signal?: AbortSignal) =>
    apiRequest<{ items: SocietyOption[]; notListedMessage: string }>('/resident-onboarding/societies' + query({ ...place, search: search?.trim() || undefined }), { signal }),
  // Reused, unchanged onboarding lookups. searchByName finds a society by name or code wherever it is (also when its address is incomplete).
  searchByName: (q: string, signal?: AbortSignal) => apiRequest<{ items: { id: string; name: string; city: string | null; state: string | null; logo: string | null }[] }>(
    '/societies/search' + query({ q: q.trim(), limit: '20' }), { signal }),
  blocks: (societyId: string, signal?: AbortSignal) => apiRequest<{ items: BlockOption[] }>('/onboarding/societies/' + societyId + '/blocks', { signal }),
  flats: (blockId: string, signal?: AbortSignal) => apiRequest<{ items: FlatOption[] }>('/onboarding/blocks/' + blockId + '/flats', { signal }),
  submit: (body: { societyId: string; blockId: string; flatId: string; residentType: 'OWNER' | 'TENANT' }) => post<JoinRequest>('/resident-onboarding/requests', body),
  myRequest: (signal?: AbortSignal) => apiRequest<{ request: JoinRequest | null }>('/resident-onboarding/my-request', { signal }),
  provideInformation: (id: string, response: string) => post<JoinRequest>('/resident-onboarding/requests/' + id + '/provide-information', { response }),
  cancel: (id: string, reason?: string) => post<JoinRequest>('/resident-onboarding/requests/' + id + '/cancel', reason ? { reason } : {}),
  completion: (signal?: AbortSignal) => apiRequest<Completion>('/resident-onboarding/profile-completion', { signal }),
  completeProfile: (body: { fullName: string; email?: string }) => post<Completion>('/resident-onboarding/complete-profile', body),
};

/** Where a signed-in resident without a usable membership should go next. */
export function nextScreen(completion: Completion) {
  switch (completion.onboardingStatus) {
    case 'NOT_STARTED': return '/join-society' as const;
    case 'APPROVED': return '/complete-profile' as const;
    case 'COMPLETED': return '/home' as const;
    default: return '/join-status' as const;
  }
}

// ---------- Draft (survives an app restart; holds only ids and display names, never personal data) ----------
export type Draft = {
  step: number;
  country?: Place; state?: Place; city?: Place; society?: { id: string; name: string; address: string | null; city: string | null; state: string | null };
  block?: BlockOption; flat?: FlatOption; residentType?: 'OWNER' | 'TENANT';
};
const draftKey = '@myegate/join-society-draft';
export async function loadDraft(): Promise<Draft | null> {
  try {
    const value = JSON.parse((await AsyncStorage.getItem(draftKey)) ?? 'null');
    return value && typeof value === 'object' && typeof value.step === 'number' ? value as Draft : null;
  } catch { return null; }
}
export const saveDraft = (draft: Draft) => AsyncStorage.setItem(draftKey, JSON.stringify(draft)).catch(() => {});
export const clearDraft = () => AsyncStorage.removeItem(draftKey).catch(() => {});
