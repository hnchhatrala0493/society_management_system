/* Rules and wording of the Daily Help screens. No React or API imports, so the Node tests can load this file. */
export const helperTypeLabels = { HOUSE_MAID: 'House Maid', COOK: 'Cook', DRIVER: 'Driver', CLEANER: 'Cleaner', BABYSITTER: 'Babysitter', LAUNDRY: 'Laundry', GARDENER: 'Gardener', CARETAKER: 'Caretaker', OTHER: 'Other' } as const;
export const identityLabels = { AADHAAR: 'Aadhaar', PAN: 'PAN', VOTER_ID: 'Voter ID', DRIVING_LICENCE: 'Driving licence', PASSPORT: 'Passport', OTHER: 'Other' } as const;
export const helperStatusLabels = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected', SUSPENDED: 'Suspended', INACTIVE: 'Inactive' } as const;
export const dayLabels = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' } as const;
export type HelperType = keyof typeof helperTypeLabels;
export type IdentityType = keyof typeof identityLabels;
export type HelperStatus = keyof typeof helperStatusLabels;
export type Day = keyof typeof dayLabels;

export type HelperForm = { fullName: string; mobile: string; helperType: string; otherWork: string; address: string; identityType: string; identityNumber: string; contactName: string; contactMobile: string; days: Day[]; arrival: string; departure: string };
export type HelperInput = { fullName: string; mobileNumber: string; helperType: HelperType; otherWorkType: string | null; address: string | null; identityType?: IdentityType | null; identityNumber?: string;
  emergencyContact: { name: string; mobileNumber: string } | null; workingDays: Day[]; preferredArrivalTime: string | null; preferredDepartureTime: string | null };

const digits = (value: string) => value.replace(/\D/g, '');
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What is wrong with the form, or an empty string. `savedIdentity` is the document type already on file. */
export function helperProblem(form: HelperForm, savedIdentity: string | null = null) {
  const id = form.identityType ? form.identityNumber.toUpperCase().replace(/[\s-]/g, '') : '';
  if (form.fullName.trim().length < 2) return 'Enter the full name.';
  if (digits(form.mobile).length < 10) return 'Enter a 10-digit mobile number.';
  if (!form.helperType) return 'Choose the kind of help.';
  if (form.helperType === 'OTHER' && !form.otherWork.trim()) return 'Describe the kind of work.';
  if (form.identityType && !id && form.identityType !== savedIdentity) return 'Enter the identity document number.';
  if (id && form.identityType === 'AADHAAR' && !/^\d{12}$/.test(id)) return 'An Aadhaar number has 12 digits.';
  if (id && form.identityType === 'PAN' && !/^[A-Z]{5}\d{4}[A-Z]$/.test(id)) return 'Enter a valid PAN, for example ABCDE1234F.';
  if (id && !/^[A-Z0-9/]{6,20}$/.test(id)) return 'Enter a valid identity document number.';
  if (Boolean(form.contactName.trim()) !== Boolean(form.contactMobile.trim())) return 'Enter both the name and the number of the emergency contact.';
  if (form.contactMobile.trim() && digits(form.contactMobile).length < 10) return 'Enter a 10-digit emergency contact number.';
  if ([form.arrival, form.departure].some(time => time && !clock.test(time))) return 'Enter times as HH:MM, for example 07:30.';
  return '';
}
/** The request for a valid form. The identity is left out when it was not changed. */
export function helperInput(form: HelperForm, savedIdentity: string | null = null): HelperInput {
  const id = form.identityType ? form.identityNumber.trim() : '';
  return { fullName: form.fullName.trim(), mobileNumber: form.mobile.trim(), helperType: form.helperType as HelperType, otherWorkType: form.helperType === 'OTHER' ? form.otherWork.trim() : null, address: form.address.trim() || null,
    ...(id ? { identityType: form.identityType as IdentityType, identityNumber: id } : !form.identityType && savedIdentity ? { identityType: null } : {}),
    emergencyContact: form.contactName.trim() ? { name: form.contactName.trim(), mobileNumber: form.contactMobile.trim() } : null, workingDays: form.days, preferredArrivalTime: form.arrival || null, preferredDepartureTime: form.departure || null };
}

export const duration = (minutes: number | null) => minutes === null ? 'Inside now' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + (minutes % 60) + ' min' : '');
export const workingDays = (days: string[]) => days.length === 7 ? 'Every day' : days.map(day => dayLabels[day as Day] ?? day).join(', ');
/** `YYYY-MM` moved by some months. */
export function moveMonth(month: string, by: number) {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index - 1 + by, 1)).toISOString().slice(0, 7);
}
export function monthRange(month: string) {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return { from: month + '-01', to: new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10) };
}
