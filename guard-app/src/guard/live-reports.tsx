import { useState } from 'react';
import { View } from 'react-native';
import { GuardBadge, GuardButton, GuardCard, GuardEmpty, GuardText, GuardTitle, guardStyles } from './ui';
import { State, minutes, useResource, when } from './live-operations';
import type { Page } from './model';

/* Gate reports of the guard's current assignment (Guard API /guard/reports/*). Figures come from the server; nothing is computed on the phone. */

type Daily = {
  date: string; gate: { id: string; name: string };
  statistics: { todaysVisitors: number; approvedVisitors: number; rejectedVisitors: number; cancelledVisitors: number; visitorsInside: number; completedVisits: number;
    deliveryEntries: number; cabEntries: number; dailyHelpEntries: number; vehiclesInside: number; pendingParcelCollections: number; pendingApprovals: number };
  parcelsReceived: number; staffEntries: number;
  visitorsByCategory: { category: string; count: number }[];
  checkInsByHour: { hour: number; count: number }[];
};
type ShiftRow = { shiftId: string; name: string | null; status: string; startsAt: string; endsAt: string;
  attendance: { state: string; startedAt: string | null; endedAt: string | null; workedMinutes: number; breakMinutes: number };
  activity: { visitorCheckIns: number; visitorCheckOuts: number; vehicleEntries: number } };

const views = [['today', 'Today'], ['yesterday', 'Yesterday'], ['shifts', 'My shifts']] as const;
type ReportView = typeof views[number][0];

/** Calendar day in the phone's zone; the server reads it in the society's timezone. */
const dayKey = (offset: number) => { const date = new Date(Date.now() + offset * 86_400_000); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); };
const hourLabel = (hour: number) => (hour % 12 || 12) + (hour < 12 ? ' am' : ' pm');

export function LiveReports() {
  const [view, setView] = useState<ReportView>('today');
  return <>
    <View style={guardStyles.wrap}>{views.map(([key, label]) => <GuardButton key={key} label={label} secondary={view !== key} onPress={() => setView(key)} />)}</View>
    {view === 'shifts' ? <ShiftReport /> : <DailyReport key={view} date={view === 'today' ? undefined : dayKey(-1)} />}
  </>;
}

function Figure({ label, value }: { label: string; value: number | string }) {
  return <View style={{ minWidth: '45%', flexGrow: 1 }}><GuardText muted>{label}</GuardText><GuardTitle>{String(value)}</GuardTitle></View>;
}

function DailyReport({ date }: { date?: string }) {
  const report = useResource<Daily>('/guard/reports/daily' + (date ? '?date=' + date : ''), date ? [] : ['visitor:checked-in', 'visitor:checked-out', 'dashboard:updated']);
  const data = report.data;
  const busiest = data?.checkInsByHour.reduce<{ hour: number; count: number } | null>((top, row) => !top || row.count > top.count ? row : top, null);
  return <State busy={report.busy} error={report.error} onRetry={report.reload}>
    {data && <>
      <GuardCard><GuardTitle>{data.gate.name}</GuardTitle><GuardText muted>{date ? 'Yesterday' : 'Today'} · {data.date}</GuardText>
        <View style={guardStyles.wrap}>
          <Figure label="Visitors" value={data.statistics.todaysVisitors} />
          <Figure label="Approved" value={data.statistics.approvedVisitors} />
          <Figure label="Rejected" value={data.statistics.rejectedVisitors} />
          <Figure label="Checked out" value={data.statistics.completedVisits} />
          <Figure label="Deliveries" value={data.statistics.deliveryEntries} />
          <Figure label="Cabs" value={data.statistics.cabEntries} />
          <Figure label="Parcels received" value={data.parcelsReceived} />
          <Figure label="Staff entries" value={data.staffEntries} />
        </View>
      </GuardCard>
      {!date && <GuardCard><GuardTitle>Right now</GuardTitle><View style={guardStyles.wrap}>
        <Figure label="Visitors inside" value={data.statistics.visitorsInside} />
        <Figure label="Vehicles inside" value={data.statistics.vehiclesInside} />
        <Figure label="Waiting approval" value={data.statistics.pendingApprovals} />
        <Figure label="Parcels to collect" value={data.statistics.pendingParcelCollections} />
      </View></GuardCard>}
      <GuardCard><GuardTitle>By category</GuardTitle>
        {data.visitorsByCategory.length ? data.visitorsByCategory.map(row => <View key={row.category} style={[guardStyles.row, { justifyContent: 'space-between' }]}><GuardText>{row.category}</GuardText><GuardText>{row.count}</GuardText></View>)
          : <GuardText muted>No visitors recorded at this gate.</GuardText>}
        {busiest && busiest.count > 0 && <GuardText muted>Busiest hour: {hourLabel(busiest.hour)} ({busiest.count} check-ins)</GuardText>}
      </GuardCard>
    </>}
  </State>;
}

function ShiftReport() {
  const [page, setPage] = useState(1);
  const list = useResource<Page<ShiftRow>>('/guard/reports/shift-summary?page=' + page + '&limit=10', ['shift:updated']);
  return <State busy={list.busy} error={list.error} onRetry={list.reload}>
    {list.data && !list.data.items.length && <GuardEmpty title="No shifts in the last 7 days" copy="Shifts assigned to you at this society appear here." />}
    {list.data?.items.map(row => <GuardCard key={row.shiftId}>
      <View style={[guardStyles.row, { justifyContent: 'space-between' }]}><GuardTitle>{row.name ?? 'Shift'}</GuardTitle><GuardBadge label={row.status.charAt(0) + row.status.slice(1).toLowerCase().replace(/_/g, ' ')} /></View>
      <GuardText muted>{when(row.startsAt)} – {when(row.endsAt)}</GuardText>
      {row.attendance.startedAt ? <GuardText>Worked {minutes(row.attendance.workedMinutes)} · breaks {minutes(row.attendance.breakMinutes)}</GuardText> : <GuardText muted>Not attended</GuardText>}
      <GuardText muted>{row.activity.visitorCheckIns} check-ins · {row.activity.visitorCheckOuts} check-outs · {row.activity.vehicleEntries} vehicles</GuardText>
    </GuardCard>)}
    <View style={guardStyles.wrap}>
      {page > 1 && <GuardButton label="Newer" secondary onPress={() => setPage(page - 1)} />}
      {list.data?.pagination.hasNextPage && <GuardButton label="Older" secondary onPress={() => setPage(page + 1)} />}
    </View>
  </State>;
}
