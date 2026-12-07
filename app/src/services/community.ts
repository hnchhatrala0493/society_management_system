import { apiRequest } from './api';
import { query, type Pagination } from './notices';

/* Maintenance bills, events, amenities and notifications of the active flat. The server takes society and flat from the session and calculates every amount. */
const post = <T>(path: string, body: object = {}, method: 'POST' | 'PATCH' = 'POST') => apiRequest<T>(path, { method, body: JSON.stringify(body) });
export type Page<T> = { items: T[]; pagination: Pagination };

export type Payment = { id: string; amountMinor: number; method: string; reference: string | null; receivedOn: string; receiptNumber: string; reversed: boolean; reversalReason: string | null };
export const invoiceLabels = { PENDING: 'Pending', PARTIALLY_PAID: 'Part paid', OVERDUE: 'Overdue', PAID: 'Paid', CANCELLED: 'Cancelled' } as const;
export type Invoice = { id: string; number: string; flat: string | null; period: string; periodStart: string; periodEnd: string; frequency: Frequency; currency: string; lines: { name: string; amountMinor: number }[]; amountMinor: number; dueDate: string; instructions: string;
  lateFeeMinor: number; totalMinor: number; paidMinor: number; pendingMinor: number; status: keyof typeof invoiceLabels; cancelReason: string | null; payments: Payment[] };
export const frequencyLabels = { MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', YEARLY: 'Yearly' } as const;
export type Frequency = keyof typeof frequencyLabels;
export type Maintenance = { enabled: boolean; applies: boolean; currency: string; plan: { frequency: Frequency; amountMinor: number; dueDays: number; instructions: string; lateFeeMinor: number; graceDays: number; billingStart: string } | null;
  current: Invoice | null; totals: { pendingMinor: number; paidMinor: number; lateFeeMinor: number } };
const maintenance = '/resident/maintenance';
export const getMaintenance = (signal?: AbortSignal) => apiRequest<Maintenance>(maintenance, { signal });
export const listInvoices = (view: string, page: number, signal?: AbortSignal) => apiRequest<Page<Invoice>>(maintenance + '/invoices' + query({ view, page, limit: 20 }), { signal });
export const getInvoice = (id: string, signal?: AbortSignal) => apiRequest<Invoice>(maintenance + '/invoices/' + id, { signal });
export const receiptPath = (id: string, paymentId: string) => maintenance + '/invoices/' + id + '/receipts/' + paymentId;

export type Rsvp = { id: string; adults: number; children: number; guests: number; guestNames: string[]; total: number; notes: string; status: 'CONFIRMED' | 'CANCELLED'; amountMinor: number; paymentStatus: 'NOT_REQUIRED' | 'DUE' | 'PAID';
  token: string | null; tokenStatus: 'ACTIVE' | 'USED' | 'INVALID' | 'EXPIRED' | null; checkedIn: number; checkedInAt: string | null; cancelReason: string | null };
export type SocietyEvent = { id: string; title: string; description: string; eventType: string; venue: string | null; startsAt: string; endsAt: string | null; status: string; phase: 'UPCOMING' | 'ONGOING' | 'PAST'; hasImage: boolean; rsvpOpensAt: string | null; rsvpClosesAt: string | null;
  capacity: number | null; available: number | null; maxPerFlat: number | null; guestsAllowed: boolean; tokensEnabled: boolean; singleEntry: boolean; feeMinor: number; instructions: string; cancelReason: string | null; canRsvp: boolean; rsvpMessage: string | null; rsvp: Rsvp | null };
export type RsvpInput = { adults: number; children: number; guests: number; guestNames: string[]; notes: string };
const events = '/resident/events';
export const listEvents = (phase: string, page: number, signal?: AbortSignal) => apiRequest<Page<SocietyEvent>>(events + query({ phase, page, limit: 20 }), { signal });
export const getEvent = (id: string, signal?: AbortSignal) => apiRequest<SocietyEvent>(events + '/' + id, { signal });
export const saveRsvp = (id: string, input: RsvpInput, update: boolean) => post<SocietyEvent>(events + '/' + id + '/rsvp', input, update ? 'PATCH' : 'POST');
export const cancelRsvp = (id: string) => post<SocietyEvent>(events + '/' + id + '/rsvp/cancel');
export const eventImage = (event: SocietyEvent) => event.hasImage ? events + '/' + event.id + '/image' : null;

export type Amenity = { id: string; name: string; description: string; location: string; openDays: number[]; opensAt: string | null; closesAt: string | null; slotMinutes: number | null; maxPersons: number | null; feeMinor: number; depositMinor: number; advanceDays: number; cancelHours: number;
  cancellationPolicy: string; rules: string; approvalRequired: boolean; hasImage: boolean; bookable: boolean };
export type Slot = { startTime: string; endTime: string; available: boolean; left: number };
export const bookingLabels = { PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled', COMPLETED: 'Completed' } as const;
export type Booking = { id: string; amenityId: string; amenity: string; location: string; date: string; startTime: string; endTime: string; status: keyof typeof bookingLabels; resident: string; flat: string | null; persons: number | null; purpose: string | null; notes: string; feeMinor: number; depositMinor: number;
  adminRemarks: string | null; rejectionReason: string | null; cancelReason: string | null; cancelUntil: string | null; canCancel: boolean; cancellationPolicy: string };
const amenities = '/resident/amenities', bookings = '/resident/amenity-bookings';
export const listAmenities = (signal?: AbortSignal) => apiRequest<{ items: Amenity[] }>(amenities, { signal });
export const getAmenity = (id: string, signal?: AbortSignal) => apiRequest<Amenity>(amenities + '/' + id, { signal });
export const listSlots = (id: string, date: string, signal?: AbortSignal) => apiRequest<{ date: string; message: string | null; slots: Slot[] }>(amenities + '/' + id + '/slots' + query({ date }), { signal });
export const bookAmenity = (id: string, input: { date: string; startTime: string; persons: number; purpose: string; notes?: string; acceptTerms: true }) => post<Booking>(amenities + '/' + id + '/bookings', input);
export const listBookings = (status: string, page: number, signal?: AbortSignal) => apiRequest<Page<Booking>>(bookings + query({ status, page, limit: 20 }), { signal });
export const getBooking = (id: string, signal?: AbortSignal) => apiRequest<Booking>(bookings + '/' + id, { signal });
export const cancelBooking = (id: string) => post<Booking>(bookings + '/' + id + '/cancel');
export const amenityImage = (amenity: Amenity) => amenity.hasImage ? amenities + '/' + amenity.id + '/image' : null;

export type AppNotification = { id: string; title: string; message: string; type: string; read: boolean; createdAt: string; resourceType: string | null; resourceId: string | null };
export const listNotifications = (page: number, signal?: AbortSignal) => apiRequest<Page<AppNotification>>('/notifications' + query({ page, limit: 20 }), { signal });
export const markNotificationsRead = () => post('/notifications/read');
