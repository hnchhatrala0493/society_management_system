import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useId, useState } from 'react';
import { request } from '../api';
import { dateOffset } from '../format';
import type { Society } from '../types';
import type { Chart } from './types';

const axisDate = (date: string) => new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date));
export default function VisitorChart({ society, baseline, sessionId }: { society: Society; baseline: Chart; sessionId: string }) {
  const [period, setPeriod] = useState('last7');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const params = period === 'custom' ? { period, startDate: from, endDate: to } : { period };
  const valid = period !== 'custom' || Boolean(from && to && from <= to && to <= dateOffset(from, 92));
  const gradient = useId().replaceAll(':', '');
  const dates = useQuery({
    queryKey: ['society', sessionId, society.id, 'visitor-activity', period, from, to, society.permissionVersion],
    queryFn: ({ signal }) => request<Chart>('/admin/dashboard/visitor-activity', { signal, params }),
    enabled: period !== 'last7' && Boolean(valid),
  });
  const result = period === 'last7' ? baseline : valid ? dates.data : undefined;
  return <section className="panel activity-chart" aria-labelledby="visitor-activity">
    <div className="panel-heading"><div><h2 id="visitor-activity">Visitor Activity</h2><p>Visitor records by society-local date</p></div>
      <div className="select-field" aria-label="Visitor chart date range"><select value={period} onChange={event => setPeriod(event.target.value)}>
        <option value="today">Today</option><option value="last7">Last 7 days</option><option value="last30">Last 30 days</option>
        <option value="thisMonth">This month</option><option value="lastMonth">Last month</option><option value="custom">Custom range</option>
      </select></div>
    </div>
    {period === 'custom' && <div className="chart-dates">
      <label>From <input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label>To <input type="date" value={to} onChange={event => setTo(event.target.value)} /></label>
    </div>}
    {!result ? <div className="chart-empty" role={dates.isError ? 'alert' : 'status'}>
      {dates.isError ? <><p>Visitor activity could not load.</p><button type="button" className="text-button" onClick={() => void dates.refetch()}>Retry</button></>
        : dates.isFetching ? 'Loading visitor activity…' : 'Choose a start and end date within 93 days.'}
    </div> : <>
      <div className="chart-body" aria-label="Daily visitor activity chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={result.items} barGap={3} margin={{ left: -17, right: 8, top: 8 }}>
            <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#2790ff" /><stop offset="100%" stopColor="#0646f5" /></linearGradient></defs>
            <CartesianGrid stroke="#e7eef8" vertical={false} strokeDasharray="4 4" />
            <XAxis dataKey="date" tickFormatter={axisDate} axisLine={false} tickLine={false} tick={{ fill: '#53617d', fontSize: 12 }} minTickGap={16} />
            <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#53617d', fontSize: 12 }} domain={[0, maximum => Math.max(4, maximum)]} />
            <Tooltip labelFormatter={value => axisDate(String(value))} cursor={{ fill: '#eef5ff' }} contentStyle={{ borderRadius: 10, borderColor: '#e2e8f0' }} />
            <Bar dataKey="total" name="Total" fill={'url(#' + gradient + ')'} radius={[5, 5, 0, 0]} maxBarSize={21} />
            <Bar dataKey="approved" name="Approved" fill="#a9c9ff" radius={[4, 4, 0, 0]} maxBarSize={16} />
            <Bar dataKey="checkedIn" name="Checked in" fill="#20a584" radius={[4, 4, 0, 0]} maxBarSize={16} />
            <Bar dataKey="rejected" name="Rejected" fill="#ef9b9b" radius={[4, 4, 0, 0]} maxBarSize={16} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="chart-legend">{[['#0052e0', 'Total'], ['#a9c9ff', 'Approved'], ['#20a584', 'Checked in'], ['#ef9b9b', 'Rejected']].map(([color, name]) =>
        <span key={name}><i style={{ background: color }} />{name}</span>)}</div>
    </>}
  </section>;
}
