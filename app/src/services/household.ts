import { apiRequest } from './api';
import { query, type Pagination } from './notices';

/* Family members, vehicles, parking reports and EV charging of the active flat. The server takes the flat from the session. */
const send = <T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: object) => apiRequest<T>(path, { method, ...(body && { body: JSON.stringify(body) }) });

export const relationshipLabels = { SPOUSE: 'Spouse', SON: 'Son', DAUGHTER: 'Daughter', FATHER: 'Father', MOTHER: 'Mother', BROTHER: 'Brother', SISTER: 'Sister', OTHER: 'Other' } as const;
export type Relationship = keyof typeof relationshipLabels;
export type Gender = 'MALE' | 'FEMALE' | 'OTHER';
export type FamilyMember = { id: string; fullName: string; relationship: Relationship; mobileNumber: string | null; email: string | null; dateOfBirth: string | null; gender: Gender | null; isEmergencyContact: boolean; hasPhoto: boolean;
  status: string; createdAt: string };
export type FamilyInput = { fullName: string; relationship: Relationship; mobileNumber: string | null; email: string | null; dateOfBirth: string | null; gender: Gender | null; isEmergencyContact: boolean };
const family = '/resident/family-members';
export const listFamily = (signal?: AbortSignal) => apiRequest<{ items: FamilyMember[]; canManage: boolean }>(family, { signal });
export const getFamilyMember = (id: string, signal?: AbortSignal) => apiRequest<FamilyMember>(family + '/' + id, { signal });
export const saveFamilyMember = (input: FamilyInput, id?: string) => send<FamilyMember>(id ? 'PATCH' : 'POST', id ? family + '/' + id : family, input);
export const removeFamilyMember = (id: string) => send('DELETE', family + '/' + id);
export const familyPhotoPath = (id: string) => family + '/' + id + '/photo';

export const vehicleTypeLabels = { TWO_WHEELER: 'Two wheeler', FOUR_WHEELER: 'Four wheeler', OTHER: 'Other' } as const;
export const ownershipLabels = { OWNED: 'Mine', FAMILY: 'Family member', OTHER: 'Other' } as const;
export const vehicleStatusLabels = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected', BLOCKED: 'Blocked', INACTIVE: 'Inactive' } as const;
export type VehicleType = keyof typeof vehicleTypeLabels;
export type Ownership = keyof typeof ownershipLabels;
export type ResidentVehicle = { id: string; registrationNumber: string; vehicleType: VehicleType | null; isElectric: boolean; brand: string | null; model: string | null; colour: string | null; ownershipType: Ownership | null;
  familyMember: { id: string; fullName: string } | null; parkingPreference: string | null; notes: string | null; flat: string | null; status: 'ACTIVE' | 'INACTIVE'; displayStatus: keyof typeof vehicleStatusLabels;
  decisionReason: string | null; hasPhoto: boolean; parkingSlot: { id: string; name: string; location: string | null } | null; createdAt: string };
export type VehicleInput = { registrationNumber: string; vehicleType: VehicleType; isElectric: boolean; brand: string | null; model: string | null; colour: string | null; ownershipType: Ownership; familyMemberId: string | null;
  parkingPreference: string | null; notes: string | null };
export type VehicleTag = { id: string; type: 'QR' | 'RFID'; code: string; status: 'ACTIVE' | 'INACTIVE' | 'LOST' | 'REPLACED'; createdAt: string | null };
export type VehicleVisit = { id: string; vehicleId: string | null; vehicleNumber: string; status: 'INSIDE' | 'EXITED'; entryAt: string; exitAt: string | null; entryGate: string | null; exitGate: string | null; entryMethod: string; guard: string | null };
const vehicles = '/resident/vehicles';
export const listVehicles = (signal?: AbortSignal) => apiRequest<{ items: ResidentVehicle[]; canManage: boolean }>(vehicles, { signal });
export const getVehicle = (id: string, signal?: AbortSignal) => apiRequest<ResidentVehicle>(vehicles + '/' + id, { signal });
export const saveVehicle = (input: VehicleInput, id?: string) => send<ResidentVehicle>(id ? 'PATCH' : 'POST', id ? vehicles + '/' + id : vehicles, input);
export const removeVehicle = (id: string) => send('DELETE', vehicles + '/' + id);
export const setVehicleActive = (id: string, active: boolean) => send<ResidentVehicle>('POST', vehicles + '/' + id + (active ? '/activate' : '/deactivate'), {});
export const vehiclePhotoPath = (id: string) => vehicles + '/' + id + '/photo';
export const vehicleHistory = (input: { page: number; vehicleId?: string; from?: string }, signal?: AbortSignal) => apiRequest<{ items: VehicleVisit[]; pagination: Pagination }>(vehicles + '/history' + query({ ...input, limit: 20 }), { signal });
export const findVehicle = (number: string) => apiRequest<{ registered: boolean; flat: string | null; vehicleType: VehicleType | null; colour: string | null }>(vehicles + '/search' + query({ number }));
export const listTags = (id: string, signal?: AbortSignal) => apiRequest<{ items: VehicleTag[] }>(vehicles + '/' + id + '/tags', { signal });
export const generateVehicleQr = (id: string) => send<VehicleTag>('POST', vehicles + '/' + id + '/qr', {});
export const reportTagLost = (id: string) => send<VehicleTag>('POST', '/resident/vehicle-tags/' + id + '/lost', {});

export type Violation = { id: string; vehicleNumber: string | null; reportedFlat: string | null; location: string; description: string; status: 'OPEN' | 'ASSIGNED' | 'RESOLVED' | 'REJECTED'; resolution: string | null; hasPhoto: boolean; mine: boolean; createdAt: string | null };
const violations = '/resident/parking-violations';
export const listViolations = (page: number, signal?: AbortSignal) => apiRequest<{ items: Violation[]; pagination: Pagination }>(violations + query({ page, limit: 20 }), { signal });
export const reportViolation = (input: { vehicleNumber?: string; reportedFlatId?: string; location: string; description: string }) => send<Violation>('POST', violations, input);
export type ReportableFlat = { id: string; flatNumber: string; label: string; block: { id: string; name: string }; residents: { name: string; type: 'OWNER' | 'TENANT' }[] };
export const searchFlats = (q: string) => apiRequest<{ items: ReportableFlat[] }>(violations + '/flats' + query({ q }));
export const violationPhotoPath = (id: string) => violations + '/' + id + '/photo';

export type Station = { id: string; name: string; location: string | null; connectors: number; powerKw: number | null; ratePerHour: number; ratePerKwh: number; booked: { connector: number; startsAt: string; endsAt: string }[] };
export type Charging = { id: string; station: string | null; connector: number; vehicle: string | null; startsAt: string; endsAt: string; status: 'BOOKED' | 'CHARGING' | 'COMPLETED' | 'CANCELLED'; energyKwh: number | null; amount: number | null };
export const listStations = (from: string, to: string, signal?: AbortSignal) => apiRequest<{ items: Station[] }>('/resident/ev/stations' + query({ from, to }), { signal });
export const listCharging = (signal?: AbortSignal) => apiRequest<{ items: Charging[] }>('/resident/ev/bookings' + query({ limit: 20 }), { signal });
export const bookCharging = (input: { stationId: string; vehicleId: string; startsAt: string; endsAt: string }) => send<Charging>('POST', '/resident/ev/bookings', input);
export const moveCharging = (id: string, step: 'cancel' | 'start' | 'stop') => send<Charging>('POST', '/resident/ev/bookings/' + id + '/' + step, {});
