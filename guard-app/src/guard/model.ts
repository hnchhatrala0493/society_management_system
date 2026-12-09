export type Assignment = { id: string; shiftId: string; societyId: string; societyName: string; gateId: string; gateName: string; timezone: string | null;
  startsAt: string; endsAt: string; shiftName: string | null; enabledModules: string[];
  settings: { qrVisitorPassEnabled: boolean; dailyHelpEnabled: boolean; parkingEnabled: boolean } };
export type Selection = { assignment: Assignment | null; assignments: Assignment[] };
export type AttendanceState = { state: 'NOT_STARTED' | 'ON_DUTY' | 'ON_BREAK' | 'COMPLETED'; attendanceId: string | null; startedAt: string | null;
  endedAt: string | null; breakMinutes: number; workedMinutes: number; onBreakSince: string | null };
export type Statistics = { todaysVisitors: number; pendingApprovals: number; readyForCheckIn: number; rejectedVisitors: number; visitorsInside: number;
  completedVisits: number; expectedVisitors: number; deliveries: number; staffAttendance: { present: number; checkedInToday: number; totalActive: number }; vehiclesInside: number;
  pendingParcelCollections: number; currentShift: AttendanceState & { shiftId: string } };
export type Activity = { type: 'VISITOR' | 'PARCEL' | 'STAFF'; id: string; title: string; subtitle: string; status: string; at: string };
/** A visitor as returned by the Guard API (shared visitors collection). */
export type ApiVisitor = { id: string; flatId: string; flat: { id: string; label: string; blockName: string | null }; name: string; category: string; purpose: string;
  mobileNumber: string | null; vehicleNumber: string | null; vehicleType: string | null; hasPhoto: boolean; residentName?: string | null; status: string;
  approvalRequestedAt: string | null; decidedAt: string | null; rejectionReason: string | null; cancelReason: string | null; approvalStatus: string; visitStatus: string;
  approvalExpiresAt: string | null; entryTime: string | null; exitTime: string | null; createdAt: string;
  visitorCount: number; company: string | null; durationMinutes: number | null; entryType: 'INVITATION' | 'WALK_IN';
  preCheckout: { status: 'NOT_REQUESTED' | 'REQUESTED' | 'CONFIRMED_BY_GUARD' | 'CANCELLED'; expectedDepartureAt: string | null; note: string | null };
  /** Present on every visitor the Guard API returns; optional here so older cached rows still type-check. */
  gateId?: string | null; notes?: string | null; escalatedAt?: string | null; lifecycleStatus?: string };
/** GET /visitors/:id/timeline — events come from the visitor record and the shared audit log. */
export type TimelineEvent = { type: string; at: string; actor: { role: string; name: string | null } | null; gate: string | null };
export type Timeline = { visitorId: string; status: string; lifecycleStatus: string; events: TimelineEvent[] };
/** GET /visitors/overstay rows: the visitor plus the server's own overstay measurement. */
export type OverstayVisitor = ApiVisitor & { insideMinutes: number | null; overstayThresholdMinutes: number };
/** POST /approvals/:id/escalate */
export type Escalation = { visitor: ApiVisitor; notified: { supervisors: number; residents: number } };
/** PATCH /visitors/:id body: the only fields the server accepts. All while pending; only notes after the resident decision. */
export type VisitorChanges = Partial<{ name: string; purpose: string; mobileNumber: string; countryCode: string; visitorCount: number;
  vehicleNumber: string; vehicleType: string; notes: string; company: string }>;
export const vehicleTypes = ['Car', 'Bike', 'Scooter', 'Auto', 'Truck', 'Van', 'Other'] as const;
export type Profile = { guardId: string; userId: string; fullName: string | null; mobileNumber: string | null; employeeCode: string | null;
  securityAgency: string | null; supervisor: { id: string; name: string } | null; accountStatus: string };
export type Dashboard = { profile: Profile; assignment: Assignment; statistics: Statistics; pendingApprovals: ApiVisitor[]; recentActivity: Activity[] };
export type Page<T> = { items: T[]; pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean } };
export const categories = ['Guest', 'Delivery', 'Cab', 'Domestic staff', 'Service provider', 'Contractor', 'Vehicle', 'Other'] as const;
export const statuses = ['Pending', 'Approved', 'Inside', 'Rejected', 'Completed', 'Expired', 'Cancelled'] as const;
export type Category = typeof categories[number];
export type Status = typeof statuses[number];
export type Visit = { id: string; name: string; category: Category; flat: string; purpose: string; vehicle?: string; status: Status; created: number; entered?: number; exited?: number; pass?: boolean };
export const flats = ['A · 101', 'A · 102', 'B · 201', 'B · 202', 'C · 301'];
export function visitStatus(visit: Visit, now: number): Status {
  return visit.status === 'Pending' && now - visit.created >= 900000 ? 'Expired' : visit.status;
}
export function transition(visit: Visit, next: Status, now: number): Visit {
  const current = visitStatus(visit, now);
  if ((current === 'Pending' && ['Approved', 'Rejected', 'Cancelled'].includes(next)) ||
    (current === 'Approved' && next === 'Inside') || (current === 'Inside' && next === 'Completed')) {
    return { ...visit, status: next, ...(next === 'Inside' && { entered: now }), ...(next === 'Completed' && { exited: now }) };
  }
  return visit;
}
export function samples(now: number): Visit[] {
  return [
    { id: 'guest', name: 'Sample guest', category: 'Guest', flat: flats[0]!, purpose: 'Practice entry', status: 'Pending', created: now - 60000 },
    { id: 'courier', name: 'Sample courier', category: 'Delivery', flat: flats[2]!, purpose: 'Parcel drop', status: 'Inside', entered: now - 180000, created: now - 480000 },
    { id: 'worker', name: 'Sample technician', category: 'Service provider', flat: flats[3]!, purpose: 'Practice service call', status: 'Completed', entered: now - 1500000, exited: now - 420000, created: now - 1800000 },
  ];
}
