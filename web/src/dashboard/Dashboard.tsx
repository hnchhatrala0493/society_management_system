import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Activity, CalendarDays, CarFront, ChevronRight, CircleMinus, Moon, PackageOpen, Sun, TrendingDown, TrendingUp, UsersRound, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import scene from '../../society.webp';
import { dayPart, localTime, roleLabel } from '../format';
import type { Bootstrap, Society } from '../types';
import type { Activity as Item, Dashboard as DashboardData, Event, Notice, Approval } from './types';
import { navigation } from './navigation';
import { GuardManagement } from './GuardManagement';
import { OperationalRecords } from './OperationalRecords';
import { ComplaintDesk } from './ServiceDesk';
import { VisitorReport } from './VisitorReport';
import { ResidentRequests } from './ResidentRequests';
import { ServiceDirectory } from './ServiceDirectory';
import { NoticeManagement } from './NoticeManagement';
import { AmenityManagement } from './AmenityManagement';
import { BillingManagement } from './BillingManagement';
import { EventManagement } from './EventManagement';
import { InitialAvatar } from '../components/InitialAvatar';
import { DailyHelpManagement } from './DailyHelpManagement';
import { ParkingManagement } from './ParkingManagement';
import { QuickActions } from './QuickActions';
import { availableActions } from './quick-actions';
import { SocietyStatisticsPanel } from '../components/Statistics';
import { PageLoadHold } from '../loading/GlobalLoader';

const VisitorChart = lazy(() => import('./VisitorChart'));
const Analytics = lazy(() => import('./Analytics'));
const definitions = [
  { key: 'totalResidents', title: 'Total Residents', icon: UsersRound, tint: 'blue', path: '/residents', foot: 'Approved active residents' },
  { key: 'visitorsToday', title: 'Visitors Today', icon: Activity, tint: 'violet', path: '/visitors', foot: 'Society-local check-ins' },
  { key: 'pendingDeliveries', title: 'Pending Deliveries', icon: PackageOpen, tint: 'amber', path: '/deliveries', foot: 'Awaiting collection' },
  { key: 'activeMaintenanceRequests', title: 'Active Maintenance Requests', icon: Wrench, tint: 'rose', path: '/maintenance', foot: 'Unresolved requests' },
  { key: 'amenityBookings', title: 'Amenity Bookings', icon: CalendarDays, tint: 'green', path: '/amenities', foot: 'Last 7 days' },
  { key: 'registeredVehicles', title: 'Registered Vehicles', icon: CarFront, tint: 'cyan', path: '/parking', foot: 'Active registrations' },
] as const;

export function StatusBadge({ status }: { status: string }) {
  const tint = ['APPROVED', 'CHECKED_IN', 'PUBLISHED', 'ACTIVE', 'RESOLVED'].includes(status) ? 'green' :
    ['PENDING', 'OPEN', 'ASSIGNED', 'IN_PROGRESS', 'REOPENED'].includes(status) ? 'amber' :
    ['REJECTED', 'CANCELLED', 'SUSPENDED'].includes(status) ? 'rose' : 'blue';
  return <span className={'status-badge ' + tint}>{roleLabel(status)}</span>;
}
export function ActivityList({ title, description, children, empty, path }: { title: string; description?: string;
  children?: ReactNode; empty?: string; path?: string }) {
  return <section className="panel activity-panel">
    <div className="panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      {path && <Link className="text-button" to={path}>View details</Link>}</div>
    {children ? <ul className="activity-list">{children}</ul> : <p className="empty-line">{empty ?? 'No records to display.'}</p>}
  </section>;
}
function ActivityRow({ title, detail, status, icon, category, single }: { single?: boolean;  title: string; detail?: string | null; status?: string; icon?: ReactNode; category?: string | null }) {
  return <li>{icon ? <span className="activity-icon">{icon}</span> : <InitialAvatar name={title} single={single} size={38} />}
    <div><strong>{title}</strong>{detail && <small>{detail}</small>}</div>
    {status ? <StatusBadge status={status} /> : category && <span className="activity-category">{category}</span>}</li>;
}

function useGreeting(timezone: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(refresh, 60000 - current.getTime() % 60000 + 25);
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [timezone]);
  return dayPart(timezone, now);
}

function WelcomeBanner({ administrator, society }: { administrator: Bootstrap['administrator']; society: Society }) {
  const greeting = useGreeting(society.timezone);
  return <section className="welcome-banner">
    <div className="welcome-copy">
      <span className="greeting-icon">{greeting === 'Good Night' ? <Moon size={19} /> : <Sun size={20} />}</span>
      <h1>{greeting}{administrator.fullName ? ', ' + administrator.fullName : ''}!</h1>
      <p>{roleLabel(society.role)} <span>·</span> {society.name}</p>
    </div>
    <div className="welcome-scene"><img src={scene} alt="" /></div>
  </section>;
}

function StatCard({ definition, count, prior }: { definition: typeof definitions[number]; count: number; prior: number | null }) {
  const change = prior === null ? null : count - prior;
  const Trend = change === null || change === 0 ? CircleMinus : change > 0 ? TrendingUp : TrendingDown;
  return <Link to={definition.path} className={'stat-card ' + definition.tint}>
    <div className="stat-top"><span className="stat-icon"><definition.icon size={21} strokeWidth={1.8} /></span><ChevronRight size={15} aria-hidden /></div>
    <span className="stat-label">{definition.title}</span>
    <strong className="stat-number">{count.toLocaleString('en-IN')}</strong>
    <small><Trend size={14} />{change === null ? definition.foot : change === 0 ? 'Same as yesterday' : (change > 0 ? '+' : '') + change + ' vs yesterday'}</small>
  </Link>;
}

function RecordList({ title, rows, timezone, path, empty, visitor }: { title: string; rows: Item[]; timezone: string; path?: string; empty: string; visitor?: boolean }) {
  return <ActivityList title={title} path={path} empty={empty}>
    {rows.length ? rows.map(row => <ActivityRow key={row.id} title={row.title ?? (row.category || 'Record ' + row.id.slice(-5))}
      detail={[row.flatNumber && 'Flat ' + row.flatNumber, row.purpose ?? row.priority, localTime(row.checkedInAt ?? row.createdAt, timezone)].filter(Boolean).join(' · ')}
      single={!visitor} status={row.status} />) : null}
  </ActivityList>;
}
function NoticeList({ rows, timezone, path }: { rows: Notice[]; timezone: string; path?: string }) {
  return <ActivityList title="Recent Notices" path={path} empty="No active notices have been published.">
    {rows.length ? rows.map(row => <ActivityRow key={row.id} single title={row.title ?? 'Published notice'} detail={[row.category, localTime(row.publishedAt, timezone)].filter(Boolean).join(' · ')} status={row.status} />) : null}
  </ActivityList>;
}
function EventList({ rows, timezone, path }: { rows: Event[]; timezone: string; path?: string }) {
  return <ActivityList title="Upcoming Events" path={path} empty="There are no upcoming published events.">
    {rows.length ? rows.map(row => <ActivityRow key={row.id} single title={row.title} icon={row.image?.startsWith('https://') ? <img src={row.image} alt="" referrerPolicy="no-referrer" /> : undefined}
      detail={[localTime(row.startsAt, timezone), row.venue].filter(Boolean).join(' · ')} />) : null}
  </ActivityList>;
}
function Approvals({ rows, path }: { rows: Approval[]; path?: string }) {
  return <ActivityList title="Pending Resident Approvals" path={path} empty="No residents are waiting for approval.">
    {rows.length ? rows.map(row => <ActivityRow key={row.id} title={row.fullName ?? 'Profile incomplete'}
      detail={[row.flatNumber && 'Flat ' + row.flatNumber, roleLabel(row.residentType)].filter(Boolean).join(' · ')}
      status="PENDING" />) : null}
  </ActivityList>;
}
function Occupancy({ value }: { value: NonNullable<DashboardData['occupancy']> }) {
  const percent = value.total ? Math.round(100 * value.occupied / value.total) : 0;
  return <section className="panel occupancy"><div className="panel-heading"><div><h2>Flat Occupancy</h2><p>Active flats in this society</p></div></div>
    <div className="occupancy-total"><strong>{value.occupied.toLocaleString('en-IN')}</strong><span>of {value.total.toLocaleString('en-IN')} occupied</span></div>
    <div className="meter" role="meter" aria-label="Occupied flats" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: percent + '%' }} /></div>
    <p className="muted">{value.vacant} vacant flats</p>
  </section>;
}
function Chart({ data, society, sessionId }: { data: DashboardData; society: Society; sessionId: string }) {
  return data.visitors ? <Suspense fallback={<PageLoadHold><div className="panel chart-empty" role="status">Loading visitor chart…</div></PageLoadHold>}>
    <VisitorChart baseline={data.visitors} society={society} sessionId={sessionId} />
  </Suspense> : null;
}

export function Dashboard({ data, administrator, society, sessionId }: {
  data: DashboardData; administrator: Bootstrap['administrator']; society: Society; sessionId: string;
}) {
  const actions = availableActions(society.permissions).length > 0;
  return <div className="dashboard-flow">
    <WelcomeBanner administrator={administrator} society={society} />
    <div className="stat-grid">
      {definitions.map(definition => {
        const count = data.metrics[definition.key];
        return count === null ? null : <StatCard key={definition.key} definition={definition} count={count}
          prior={definition.key === 'visitorsToday' ? data.metrics.visitorsYesterday : null} />;
      })}
    </div>
    <SocietyStatisticsPanel society={society} sessionId={sessionId} />
    {(data.visitors || actions) && <div className={data.visitors && actions ? 'dashboard-primary' : undefined}>
      <Chart data={data} society={society} sessionId={sessionId} />
      <QuickActions society={society} sessionId={sessionId} />
    </div>}
    <Suspense fallback={<PageLoadHold />}><Analytics society={society} sessionId={sessionId} /></Suspense>
    <div className="dashboard-secondary">
      {data.notices && <NoticeList rows={data.notices.slice(0, 4)} timezone={society.timezone} path="/notices" />}
      {data.recentVisitors && <RecordList title="Today's Visitors" visitor rows={data.recentVisitors.slice(0, 4)} timezone={society.timezone} path="/visitors" empty="No visitor records for today." />}
      {data.maintenance && <RecordList title="Maintenance Requests" rows={data.maintenance.slice(0, 4)} timezone={society.timezone} path="/maintenance" empty="No active maintenance requests." />}
      {data.events && <EventList rows={data.events.slice(0, 4)} timezone={society.timezone} path="/events" />}
      {data.approvals && <Approvals rows={data.approvals.slice(0, 4)} path="/residents" />}
      {data.occupancy && <Occupancy value={data.occupancy} />}
    </div>
  </div>;
}

export function Workspace({ data, society, sessionId, path }: { data: DashboardData; society: Society; sessionId: string; path: string }) {
  const title = navigation(society).find(item => item.path === path)?.label ?? 'Workspace';
  return <div className="dashboard-flow">
    <header className="workspace-heading"><h1>{title}</h1><p>{society.name}</p></header>
    {path === '/reports' && <>
      {data.occupancy && <Occupancy value={data.occupancy} />}
      <Chart data={data} society={society} sessionId={sessionId} />
      <div className="stat-grid">
        {definitions.filter(definition => definition.key !== 'visitorsToday').map(definition => {
          const count = data.metrics[definition.key];
          return count === null ? null : <StatCard key={definition.key} definition={definition} count={count} prior={null} />;
        })}
      </div>
    </>}
    {path === '/visitors' && <><Chart data={data} society={society} sessionId={sessionId} /><RecordList title="Today's Visitors" visitor rows={data.recentVisitors ?? []} timezone={society.timezone} empty="No visitor records for today." />
        <VisitorReport key={society.id} society={society} /></>}
    {path === '/residents' && <>{data.occupancy && <Occupancy value={data.occupancy} />}<ResidentRequests key={'requests-' + society.id} society={society} />
        <OperationalRecords key={society.id} society={society} type="residents" /></>}
    {path === '/deliveries' && <OperationalRecords key={society.id} society={society} type="deliveries" />}
    {path === '/maintenance' && <><OperationalRecords key={society.id} society={society} type="maintenance" /><ComplaintDesk key={'complaints-' + society.id} society={society} /></>}
    {path === '/service-directory' && <ServiceDirectory key={society.id} society={society} />}
    {path === '/guards' && <GuardManagement key={society.id} society={society} />}
    {path === '/notices' && <NoticeManagement key={society.id} society={society} />}
    {path === '/daily-help' && <DailyHelpManagement key={society.id} society={society} />}
    {path === '/parking' && <ParkingManagement key={society.id} society={society} sessionId={sessionId} />}
    {path === '/events' && (society.permissions.includes('events:manage') ? <EventManagement key={society.id} society={society} /> : <EventList rows={data.events ?? []} timezone={society.timezone} />)}
    {path === '/billing' && <BillingManagement key={society.id} society={society} />}
    {path === '/amenities' && <AmenityManagement key={society.id} society={society} />}
  </div>;
}
