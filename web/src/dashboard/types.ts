export type Metric = number | null;
export type Metrics = { totalResidents: Metric; visitorsToday: Metric; visitorsYesterday: Metric;
  pendingDeliveries: Metric; activeMaintenanceRequests: Metric; amenityBookings: Metric; registeredVehicles: Metric };
export type Chart = { from: string; to: string; items: Array<{ date: string; total: number; approved: number; checkedIn: number; rejected: number }> };
export type Activity = { id: string; status: string; title: string | null; createdAt: string; category: string | null; priority: string | null;
  flatNumber: string | null; purpose: string | null; checkedInAt: string | null };
export type Notice = { id: string; title: string | null; category: string | null; publishedAt: string; status: string };
export type Event = { id: string; title: string; venue: string | null; startsAt: string; image: string | null };
export type Approval = { id: string; fullName: string | null; flatNumber: string | null; residentType: string; createdAt: string };
export type Notification = { id: string; title: string; message: string; type: string; isRead: boolean; createdAt: string };
export type Dashboard = {
  metrics: Metrics; visitors: Chart | null; occupancy: { total: number; occupied: number; vacant: number } | null;
  notices: Notice[] | null; recentVisitors: Activity[] | null; deliveries: Activity[] | null; maintenance: Activity[] | null;
  events: Event[] | null; approvals: Approval[] | null; unreadNotifications: number;
};
