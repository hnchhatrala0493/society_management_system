import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useId } from 'react';
import { errorMessage, request } from '../api';
import { roleLabel } from '../format';
import type { Society } from '../types';

type Trend = { from: string; to: string; total: number; previousTotal: number; percentChange: number | null; items: { date: string; count: number }[] };
type Statuses = { statuses: { status: string; count: number }[] };
type Scope = { society: Society; sessionId: string };

const axisDate = (date: string) => new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date));
const tick = { fill: '#53617d', fontSize: 11 };
const statusColor: Record<string, string> = { OPEN: '#f59e0b', ASSIGNED: '#7c3aed', IN_PROGRESS: '#0646f5', REOPENED: '#dc2626', RESOLVED: '#16a34a', CLOSED: '#94a3b8' };

/** Comparison text from real prior-period totals only. With no prior data it stays neutral rather than inventing a trend. */
export function comparison(trend: Pick<Trend, 'total' | 'previousTotal' | 'percentChange'>) {
  if (trend.percentChange === null) return trend.total ? 'No earlier period to compare' : 'No records in this period';
  if (trend.percentChange === 0) return 'Same as the previous 30 days';
  return (trend.percentChange > 0 ? '+' : '') + trend.percentChange + '% vs the previous 30 days';
}

function Panel({ title, description, state, children }: { title: string; description: string; state: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  children: React.ReactNode }) {
  return <section className="panel analytics-panel">
    <div className="panel-heading"><div><h2>{title}</h2><p>{description}</p></div></div>
    {state.isPending ? <div className="chart-empty" role="status">Loading…</div> : state.isError
      ? <div className="chart-empty" role="alert"><p>{errorMessage(state.error)}</p><button type="button" className="text-button" onClick={() => void state.refetch()}>Retry</button></div>
      : children}
  </section>;
}

function TrendChart({ society, sessionId, kind }: Scope & { kind: 'resident-growth' | 'delivery-trends' }) {
  const gradient = useId().replaceAll(':', '');
  const query = useQuery({ queryKey: ['society', sessionId, society.id, kind, society.permissionVersion],
    queryFn: ({ signal }) => request<Trend>('/admin/dashboard/' + kind, { signal, params: { period: 'last30' } }) });
  const resident = kind === 'resident-growth';
  const data = query.data;
  return <Panel title={resident ? 'Resident Growth' : 'Delivery Trend'} description={resident ? 'Residents approved per day, last 30 days' : 'Deliveries logged per day, last 30 days'} state={query}>
    {data && <>
      <div className="analytics-total"><strong>{data.total.toLocaleString('en-IN')}</strong><span>{comparison(data)}</span></div>
      <div className="analytics-chart"><ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data.items} margin={{ left: -22, right: 6, top: 6 }}>
          <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={resident ? '#0646f5' : '#f59e0b'} stopOpacity={0.35} />
            <stop offset="100%" stopColor={resident ? '#0646f5' : '#f59e0b'} stopOpacity={0} /></linearGradient></defs>
          <CartesianGrid stroke="#e7eef8" vertical={false} strokeDasharray="4 4" />
          <XAxis dataKey="date" tickFormatter={axisDate} axisLine={false} tickLine={false} tick={tick} minTickGap={24} />
          <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={tick} domain={[0, (maximum: number) => Math.max(3, maximum)]} />
          <Tooltip labelFormatter={value => axisDate(String(value))} contentStyle={{ borderRadius: 10, borderColor: '#e2e8f0' }} />
          <Area type="monotone" dataKey="count" name={resident ? 'Residents' : 'Deliveries'} stroke={resident ? '#0646f5' : '#d97706'} strokeWidth={2} fill={'url(#' + gradient + ')'} />
        </AreaChart>
      </ResponsiveContainer></div>
    </>}
  </Panel>;
}

function MaintenanceStatus({ society, sessionId }: Scope) {
  const query = useQuery({ queryKey: ['society', sessionId, society.id, 'maintenance-summary', society.permissionVersion],
    queryFn: ({ signal }) => request<Statuses>('/admin/dashboard/maintenance-summary', { signal }) });
  const rows = query.data?.statuses ?? [];
  return <Panel title="Maintenance Status" description="All requests by current status" state={query}>
    {rows.length ? <div className="analytics-chart"><ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} layout="vertical" margin={{ left: 12, right: 12 }}>
        <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={tick} />
        <YAxis type="category" dataKey="status" tickFormatter={roleLabel} axisLine={false} tickLine={false} tick={tick} width={86} />
        <Tooltip labelFormatter={value => roleLabel(String(value))} cursor={{ fill: '#eef5ff' }} contentStyle={{ borderRadius: 10, borderColor: '#e2e8f0' }} />
        <Bar dataKey="count" name="Requests" radius={[0, 5, 5, 0]} maxBarSize={18}>
          {rows.map(row => <Cell key={row.status} fill={statusColor[row.status] ?? '#0052e0'} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer></div> : <div className="chart-empty">No maintenance requests yet.</div>}
  </Panel>;
}

/** Optional analytics, each shown only with its module's read permission. */
export default function Analytics({ society, sessionId }: Scope) {
  const can = (permission: string) => society.permissions.includes(permission);
  const panels = [
    can('residents:read') && <TrendChart key="residents" society={society} sessionId={sessionId} kind="resident-growth" />,
    can('maintenance:read') && <MaintenanceStatus key="maintenance" society={society} sessionId={sessionId} />,
    can('deliveries:read') && <TrendChart key="deliveries" society={society} sessionId={sessionId} kind="delivery-trends" />,
  ].filter(Boolean);
  return panels.length ? <div className="analytics-grid">{panels}</div> : null;
}
