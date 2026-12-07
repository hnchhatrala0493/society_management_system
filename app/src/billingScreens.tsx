import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Problem, RecordCard, Screen, day, money } from './components/community';
import { LoadMore, usePages } from './components/household';
import { frequencyLabels, getInvoice, getMaintenance, invoiceLabels, listInvoices, receiptPath, type Invoice, type Page, type Payment } from './services/community';
import { saveFile } from './services/files';
import { Badge, Button, Row, color, s } from './ui';
import { Chips, Facts, Notice, message, useLoad, type Option } from './visitorScreens';

const tabs: readonly Option[] = [['Current', 'CURRENT'], ['Pending', 'PENDING'], ['Paid', 'PAID'], ['History', 'HISTORY']];
const empty: Record<string, string> = { CURRENT: 'There is no bill for the current period.', PENDING: 'Nothing is pending. Thank you.', PAID: 'Paid bills and their receipts appear here.', HISTORY: 'Your bills appear here.' };
const list = () => router.canGoBack() ? router.back() : router.replace('/resident/maintenance');

/** Maintenance bills of the flat, following the billing plan that the society saved (monthly, quarterly or yearly). */
export function MaintenanceScreen() {
  const [view, setView] = useState('CURRENT');
  const overview = useLoad(getMaintenance);
  const pages = usePages<Invoice, Page<Invoice>>(view, useCallback((page: number, signal?: AbortSignal) => listInvoices(view, page, signal), [view]));
  const reload = () => { void overview.reload(); pages.reload(); };
  const data = overview.data, plan = data?.plan;
  return <Screen title="Maintenance" caption={plan ? frequencyLabels[plan.frequency] + ' billing' : undefined} loading="Loading maintenance" reload={reload}
    state={{ error: overview.error ?? pages.error, ready: Boolean(data), refreshing: Boolean(data) && (overview.busy || pages.refreshing) }}>
    {data && <>
      {!data.enabled && <Notice icon="receipt-outline" title="Billing is not active" text="Your society has not switched on maintenance billing. Earlier bills stay available below." />}
      {data.enabled && !data.applies && <Notice icon="receipt-outline" title="No maintenance for this flat" text="Your society does not bill this flat." />}
      <View style={m.totals}>{([['Pending', data.totals.pendingMinor], ['Paid', data.totals.paidMinor], ['Late fees', data.totals.lateFeeMinor]] as const).map(([label, value]) =>
        <View key={label} accessible accessibilityLabel={label + ': ' + money(value, data.currency)} style={m.total}><Text style={s.small}>{label}</Text><Text numberOfLines={1} adjustsFontSizeToFit style={m.amount}>{money(value, data.currency)}</Text></View>)}</View>
      <Chips role="tab" options={tabs} value={view} onChange={setView} />
      {!pages.first ? <Text style={s.body}>Loading bills…</Text> : !pages.items.length ? <Notice icon="receipt-outline" title="No bills" text={empty[view]!} /> : pages.items.map(row => <RecordCard key={row.id} single name="Maintenance" title={row.period} onPress={() => router.push(`/resident/maintenance/${row.id}`)}
        lines={[money(row.totalMinor, row.currency) + (row.lateFeeMinor ? ' including late fee ' + money(row.lateFeeMinor, row.currency) : ''), row.status !== 'CANCELLED' && (row.pendingMinor ? 'Pending ' + money(row.pendingMinor, row.currency) + ' · due ' + day(row.dueDate) : 'Paid ' + money(row.paidMinor, row.currency))]}
        end={<Badge status={invoiceLabels[row.status]} />} />)}
      <LoadMore pages={pages} />
      {plan && view === 'CURRENT' && <Facts rows={[['Billing', frequencyLabels[plan.frequency]], ['Amount', money(plan.amountMinor, data.currency)], ['Due', plan.dueDays + ' days after the period starts'], ['Late fee', plan.lateFeeMinor ? money(plan.lateFeeMinor, data.currency) + ' after ' + plan.graceDays + ' grace days' : 'None']]} />}
      <Row icon="construct-outline" title="Repair Requests" subtitle="Plumbing, electrical and other repairs" onPress={() => router.push('/resident/maintenance-requests')} />
    </>}
  </Screen>;
}

export function InvoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: row, error, busy, reload } = useLoad(useCallback((signal: AbortSignal) => getInvoice(id, signal), [id]));
  const [saving, setSaving] = useState('');
  const [problem, setProblem] = useState('');
  async function receipt(payment: Payment) {
    if (saving) return;
    setSaving(payment.id);
    setProblem('');
    try { await saveFile(receiptPath(id, payment.id), payment.receiptNumber + '.pdf', 'application/pdf'); } catch (cause) { setProblem(message(cause, 'The receipt could not be opened.')); }
    finally { setSaving(''); }
  }
  return <Screen title="Maintenance Bill" back={list} loading="Loading bill" reload={() => void reload()} state={{ error, ready: Boolean(row), refreshing: Boolean(row) && busy }}>
    {row && <>
      <View style={s.card}><View style={s.between}><Text accessibilityRole="header" style={[s.section, s.grow]}>{row.period}</Text><Badge status={invoiceLabels[row.status]} /></View>
        <Text style={m.due}>{money(row.pendingMinor, row.currency)}</Text><Text style={s.small}>{row.status === 'CANCELLED' ? 'Cancelled: ' + row.cancelReason : row.pendingMinor ? 'Pending · due ' + day(row.dueDate) : 'Nothing is pending'}</Text></View>
      <Facts rows={[['Bill number', row.number], ['Flat', row.flat], ['Billing', frequencyLabels[row.frequency]], ['From', day(row.periodStart)], ['To', day(row.periodEnd)], ...row.lines.map(line => [line.name, money(line.amountMinor, row.currency)] as [string, string]),
        ['Late fee', row.lateFeeMinor ? money(row.lateFeeMinor, row.currency) : null], ['Total', money(row.totalMinor, row.currency)], ['Paid', money(row.paidMinor, row.currency)], ['Pending', money(row.pendingMinor, row.currency)]]} />
      {row.pendingMinor > 0 && <View style={s.card}><Text style={s.section}>How to pay</Text><Text style={s.body}>{row.instructions || 'Ask your society office how to pay.'}</Text><Text style={s.small}>The bill shows as paid after the society office confirms that it received the payment.</Text></View>}
      <Text accessibilityRole="header" style={s.section}>Payments</Text>
      <Problem text={problem} />
      {!row.payments.length && <Text style={s.body}>No payment has been recorded.</Text>}
      {row.payments.map(payment => <View key={payment.id} style={s.card}>
        <View style={s.between}><Text style={[s.section, s.grow]}>{money(payment.amountMinor, row.currency)}</Text><Badge status={payment.reversed ? 'Reversed' : 'Received'} /></View>
        <Text style={s.small}>{payment.receiptNumber} · {day(payment.receivedOn)} · {payment.method.replace('_', ' ').toLowerCase()}{payment.reference ? ' ' + payment.reference : ''}</Text>
        {payment.reversed ? <Text style={s.error}>{payment.reversalReason}</Text> : <Button label={saving === payment.id ? 'Opening…' : 'View Receipt'} icon="download-outline" variant="outline" disabled={Boolean(saving)} onPress={() => void receipt(payment)} />}
      </View>)}
    </>}
  </Screen>;
}

const m = StyleSheet.create({
  totals: { flexDirection: 'row', gap: 8 },
  total: { flex: 1, minWidth: 0, padding: 12, gap: 3, borderRadius: 16, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper },
  amount: { fontSize: 18, fontWeight: '800', color: color.ink },
  due: { fontSize: 30, fontWeight: '800', color: color.ink },
});
