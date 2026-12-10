import { router, type Href } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { Screen, RecordCard } from './components/community';
import { LoadMore, usePages } from './components/household';
import { listNotifications, markNotificationsRead, type AppNotification, type Page } from './services/community';
import { Badge } from './ui';
import { Notice, when } from './visitorScreens';

/** Where a notification leads; others stay on the list. */
function target(row: AppNotification): Href | null {
  if (row.resourceType === 'MaintenanceBilling' || row.resourceType === 'MaintenanceInvoice') return '/resident/maintenance';
  if (row.resourceType === 'CommunityEvent' && row.resourceId) return `/resident/events/${row.resourceId}`;
  if (row.resourceType === 'AmenityBooking' && row.resourceId) return `/resident/amenities/booking/${row.resourceId}`;
  if (row.resourceType === 'VisitorInvitation' && row.resourceId) return `/visitor-invitation/${row.resourceId}`;
  if (row.resourceType === 'Visitor' && row.resourceId && row.type !== 'VISITOR_APPROVAL_ESCALATED') return `/visitor-request/${row.resourceId}`;
  // Requests are for the office; the rest concern the flat of the person reading.
  if (row.resourceType === 'DailyHelp' && row.resourceId && !row.type.endsWith('REQUESTED')) return `/resident/daily-help/${row.resourceId}`;
  return null;
}

export function NotificationsScreen() {
  const pages = usePages<AppNotification, Page<AppNotification>>('all', useCallback((page: number, signal?: AbortSignal) => listNotifications(page, signal), []));
  const unread = pages.first?.items.some(row => !row.read) ?? false;
  // What was new keeps its mark until the list is loaded again.
  useEffect(() => { if (unread) markNotificationsRead().catch(() => {}); }, [unread]);
  return <Screen title="Notifications" loading="Loading notifications" reload={pages.reload} state={{ error: pages.error, ready: Boolean(pages.first), refreshing: pages.refreshing }}>
    {!pages.items.length && <Notice icon="notifications-outline" title="No notifications" text="Updates from your society appear here." />}
    {pages.items.map(row => <RecordCard key={row.id} single title={row.title} lines={[row.message, when(row.createdAt)]} end={row.read ? undefined : <Badge status="New" />} onPress={() => { const path = target(row); if (path) router.push(path); }} />)}
    <LoadMore pages={pages} />
  </Screen>;
}
