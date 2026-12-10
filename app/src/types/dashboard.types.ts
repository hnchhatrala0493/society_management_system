export type ResidentType = 'OWNER' | 'TENANT' | 'FAMILY_MEMBER';
export type Membership = {
  id: string;
  residentType: ResidentType;
  society: { id: string; name: string; timezone: string | null };
  block: { id: string; name: string; code: string };
  flat: { id: string; number: string; formattedNumber: string; floorNumber: number };
};
export type ResidentDashboard = {
  nextAction: 'DASHBOARD';
  membershipId: string;
  society: Membership['society'];
  block: Membership['block'];
  flat: Membership['flat'];
  resident: { id: string; fullName: string; avatar: string | null; type: ResidentType };
  counts: { pendingVisitorCount: number; pendingDeliveryCount: number; unreadNoticeCount: number;
    activeMaintenanceRequestCount: number; unreadNotificationCount: number };
  memberships: Membership[];
  /** Society Admin of the active society. */
  canManageSociety?: boolean;
  /** Visitors, deliveries and notices of the flat, newest first (same items as /dashboard/recent-activity). */
  recentActivity?: { type: 'VISITOR' | 'DELIVERY' | 'NOTICE'; id: string; title: string; status: string; at: string }[];
};
export type DashboardResult = ResidentDashboard | {
  nextAction: 'COMPLETE_PROFILE' | 'SELECT_SOCIETY' | 'SELECT_MEMBERSHIP' | 'PENDING_APPROVAL';
  memberships: Membership[];
};
