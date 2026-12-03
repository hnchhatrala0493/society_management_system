export type Assignment = { id: string; societyName: string; gateName: string; timezone: string | null; startsAt: string; endsAt: string; permissions: string[]; enabledModules: string[] };
export type Selection = { assignment: Assignment | null; assignments: Assignment[] };
export type Dashboard = { profile: { id: string; fullName: string | null }; assignment: Assignment; counts?: { pending: number; inside: number } };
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
