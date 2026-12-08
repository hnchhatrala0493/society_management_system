import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, apiRequest } from './api';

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
  societyBlocks: (societyId: string, signal?: AbortSignal) => apiRequest<{ items: BlockOption[] }>('/societies/' + societyId + '/blocks', { signal }),
  societyFlats: (societyId: string, blockId: string, signal?: AbortSignal) =>
    apiRequest<{ items: (FlatOption & { formattedNumber: string })[] }>('/societies/' + societyId + '/blocks/' + blockId + '/flats', { signal }),
  /** Another society or flat, for someone who already lives in one. */
  requestMembership: (body: { societyId: string; blockId: string; flatId: string; residentType: 'OWNER' | 'TENANT' }) => post<JoinRequest>('/resident/memberships/request', body),
  request: (id: string, signal?: AbortSignal) => apiRequest<JoinRequest>('/resident-onboarding/requests/' + id, { signal }),
  myRequests: (signal?: AbortSignal) => apiRequest<{ items: { id: string; status: RequestStatus; decisionReason: string | null; society: { name: string | null }; flat: { formattedNumber: string } | null }[] }>('/residents/join-requests/me', { signal }),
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

// ---------- Location master (countries, states, cities with societies; societies by location) ----------
/*
 * The location master lists only places that have societies accepting registration (withSocieties=true). These lists
 * are read-only reference data, cached on the device for an hour. When the server has no master data yet (or is an
 * older version without /locations), the screens fall back to the lists above, built from society addresses.
 */
export type PlaceSource = 'master' | 'legacy';
export type MasterSociety = SocietyOption & { locality: string | null; postalArea: string | null; countryCode: string };
type PlacePage = { items: Place[]; pagination: { total: number } };
const CACHE_PREFIX = '@myegate/locations:v1:';
const CACHE_TTL = 60 * 60 * 1000;
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  try {
    const stored = JSON.parse((await AsyncStorage.getItem(CACHE_PREFIX + key)) ?? 'null') as { at: number; value: T } | null;
    if (stored && Date.now() - stored.at < CACHE_TTL) return stored.value;
  } catch { /* a damaged cache entry is simply refetched */ }
  const value = await load();
  AsyncStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), value })).catch(() => {});
  return value;
}
const masterList = (path: string, values: Record<string, string | undefined>, signal?: AbortSignal) => {
  const url = '/locations/' + path + query({ ...values, withSocieties: 'true', limit: '100' });
  // Searches are not cached; full lists are.
  return values.q ? apiRequest<PlacePage>(url, { signal }) : cached(url, () => apiRequest<PlacePage>(url, { signal }));
};
const unavailable = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.code === 'NOT_FOUND');

export const places = {
  /** Countries to choose from, and which API they come from. */
  async countries(signal?: AbortSignal): Promise<{ source: PlaceSource; items: Place[] }> {
    try {
      const master = await masterList('countries', {}, signal);
      if (master.items.length) return { source: 'master', items: master.items };
    } catch (error) { if (!unavailable(error)) throw error; }
    return { source: 'legacy', items: (await onboarding.countries(signal)).items };
  },
  states: (source: PlaceSource, countryId: string, q: string, signal?: AbortSignal) => source === 'master'
    ? masterList('states', { countryId, q: q || undefined }, signal) : onboarding.states(countryId, signal).then(result => ({ ...result, pagination: { total: result.items.length } })),
  cities: (source: PlaceSource, stateId: string, q: string, signal?: AbortSignal) => source === 'master'
    ? masterList('cities', { stateId, q: q || undefined }, signal) : onboarding.cities(stateId, signal).then(result => ({ ...result, pagination: { total: result.items.length } })),
  /** Societies of a city from the location master, with their postal code and area. */
  societies: (place: { countryId: string; stateId: string; cityId: string }, search?: string, signal?: AbortSignal) =>
    apiRequest<{ items: MasterSociety[]; notListedMessage: string }>('/locations/societies' + query({ ...place, q: search && search.trim().length >= 2 ? search.trim() : undefined, limit: '50' }), { signal }),
  /** Postal code and area of one society, looked up by its name (for societies found with the name search). */
  async postalDetails(society: { id: string; name: string }, signal?: AbortSignal) {
    try {
      const result = await apiRequest<{ items: MasterSociety[] }>('/locations/societies' + query({ q: society.name.slice(0, 60), limit: '50' }), { signal });
      const match = result.items.find(item => item.id === society.id);
      return match ? { postalCode: match.postalCode, postalArea: match.postalArea, locality: match.locality } : null;
    } catch (error) {
      if (unavailable(error)) return null;
      throw error;
    }
  },
};

// ---------- Draft (survives an app restart; holds only ids and display names, never personal data) ----------
export type Draft = {
  step: number;
  /** Which API the country, state and city ids came from. Drafts saved before the location master are 'legacy'. */
  source?: PlaceSource;
  country?: Place; state?: Place; city?: Place;
  society?: { id: string; name: string; address: string | null; city: string | null; state: string | null;
    /** undefined: not looked up yet; null: the society has no postal code on record. */
    postalCode?: string | null; postalArea?: string | null; locality?: string | null };
  /** The resident confirmed the society's postal code on the review step. */
  postalConfirmed?: boolean;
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
