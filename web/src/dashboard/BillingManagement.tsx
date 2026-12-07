import { useQuery } from '@tanstack/react-query';
import { Plus, Search, Trash2 } from 'lucide-react';
import { Fragment, useDeferredValue, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { localTime, shortDate } from '../format';
import type { Society } from '../types';
import { AskText, Check, Drawer, Foot, Input, Listing, Pages, Pick, rupees, saveBlob, Status, Tabs, toMinor, useList, useWrite, type Pagination } from './management';

/*
 * Maintenance billing of the active society. billing:read shows it; billing:manage changes the settings, issues invoices and
 * records payments. Every amount and period comes from the API.
 */
type Payment = { id: string; amountMinor: number; method: string; reference: string | null; receivedOn: string; remarks: string | null; receiptNumber: string; recordedAt: string; reversed: boolean; reversalReason: string | null };
type Invoice = { id: string; number: string; flat: string | null; resident: string | null; period: string; amountMinor: number; lateFeeMinor: number; totalMinor: number; paidMinor: number; pendingMinor: number; dueDate: string; status: string; currency: string;
  lines: { name: string; amountMinor: number }[]; payments: Payment[]; cancelReason: string | null };
type Frequency = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
type Settings = { saved: boolean; enabled: boolean; frequency: Frequency; currency: string; amountMinor: number; charges: { name: string; amountMinor: number }[]; billingStart: string; dueDays: number; instructions: string; lateFeeEnabled: boolean; lateFeeMinor: number;
  graceDays: number; appliesTo: 'ALL' | 'SELECTED'; version: number; flatIds: string[]; overrides: { flatId: string; amountMinor: number }[]; flats: Record<string, string>; today: string; updatedAt: string | null; periods: { start: string; end: string; label: string; invoices: number }[] };
type Scope = { society: Society; listKey: readonly unknown[]; manage: boolean };
const base = '/admin/billing';
const frequencies = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['YEARLY', 'Yearly']] as const;
const methods = [['UPI', 'UPI'], ['BANK_TRANSFER', 'Bank transfer'], ['CHEQUE', 'Cheque'], ['CASH', 'Cash'], ['OTHER', 'Other']] as const;

export function BillingManagement({ society }: { society: Society }) {
  const [section, setSection] = useState<'invoices' | 'settings'>('invoices');
  const scope = { society, listKey: ['society', society.id, 'billing'], manage: society.permissions.includes('billing:manage') };
  return <section className="manage" aria-label="Maintenance billing">
    <Tabs label="Section" options={[['invoices', 'Invoices'], ['settings', 'Maintenance settings']]} value={section} onChange={setSection} />
    {section === 'invoices' ? <Invoices {...scope} onSettings={() => setSection('settings')} /> : <SettingsView {...scope} />}
  </section>;
}

/* ----------------------------------------------------------------- invoices */

function Invoices({ society, listKey, manage, onSettings }: Scope & { onSettings: () => void }) {
  const [status, setStatus] = useState<'' | 'PENDING' | 'OVERDUE' | 'PAID' | 'CANCELLED'>('');
  const [period, setPeriod] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string>();
  const q = useDeferredValue(search.trim());
  const settings = useList<Settings>(listKey, base + '/settings');
  const list = useList<{ items: Invoice[]; pagination: Pagination; summary: { invoices: number; billedMinor: number; receivedMinor: number; pendingMinor: number; overdue: number } }>(listKey, base + '/invoices', { status, periodStart: period, search: q, page, limit: 20 });
  const write = useWrite(listKey);
  const currency = settings.data?.currency, chosen = settings.data?.periods.find(item => item.start === period);
  const total = list.data?.summary;
  return <>
    {settings.data && !settings.data.enabled && <div className="panel service-empty"><p>{settings.data.saved ? 'Maintenance billing is switched off. Earlier invoices are kept.' : 'Maintenance billing is not set up yet.'}</p>{manage && <Button onClick={onSettings}>Open maintenance settings</Button>}</div>}
    {total && <div className="manage-totals">{([['Billed', rupees(total.billedMinor, currency)], ['Received', rupees(total.receivedMinor, currency)], ['Pending', rupees(total.pendingMinor, currency)], ['Overdue invoices', total.overdue]] as const).map(([label, value]) => <div key={label} className="panel total"><span>{label}</span><strong>{value}</strong></div>)}</div>}
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Flat or resident</span><input type="search" maxLength={60} placeholder="Flat or resident" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Tabs label="Status" value={status} onChange={value => { setStatus(value); setPage(1); }} options={[['', 'All'], ['PENDING', 'Pending'], ['OVERDUE', 'Overdue'], ['PAID', 'Paid'], ['CANCELLED', 'Cancelled']]} />
      <Pick label="Period" value={period} onChange={value => { setPeriod(value); setPage(1); }} options={[['', 'All periods'], ...(settings.data?.periods.map(item => [item.start, item.label + ' · ' + item.invoices] as const) ?? [])]} />
      {manage && settings.data?.enabled && chosen && <Button variant="outline" disabled={write.isPending} onClick={() => { if (window.confirm('Issue invoices for ' + chosen.label + ' to every flat that has none? Residents are notified.')) write.mutate({ path: base + '/invoices', data: { periodStart: chosen.start }, message: 'Invoices issued.' }); }}>Issue missing invoices</Button>}
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? 'No invoices match.' : undefined}>
      <div className="panel manage-table stack"><table><thead><tr><th>Flat</th><th>Period</th><th>Amount</th><th>Received</th><th>Pending</th><th>Due</th><th>Status</th></tr></thead><tbody>{list.data?.items.map(row => <tr key={row.id}>
        <td><AvatarCell name={row.resident ?? row.flat} single={!row.resident}><button type="button" className="text-button" onClick={() => setOpen(row.id)}>{row.flat ?? 'Flat'}</button><small>{row.resident ?? 'No resident'}</small></AvatarCell></td>
        <td data-label="Period">{row.period}</td><td data-label="Amount"><span>{rupees(row.totalMinor, row.currency)}{row.lateFeeMinor > 0 && <small>incl. late fee {rupees(row.lateFeeMinor, row.currency)}</small>}</span></td>
        <td data-label="Received">{rupees(row.paidMinor, row.currency)}</td><td data-label="Pending">{rupees(row.pendingMinor, row.currency)}</td><td data-label="Due">{shortDate(row.dueDate)}</td><td data-label="Status"><Status value={row.status} /></td></tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {open && <InvoiceDetails society={society} listKey={listKey} manage={manage} id={open} today={settings.data?.today ?? ''} onClose={() => setOpen(undefined)} />}
  </>;
}

function InvoiceDetails({ society, listKey, manage, id, today, onClose }: Scope & { id: string; today: string; onClose: () => void }) {
  const result = useList<Invoice>(listKey, base + '/invoices/' + id);
  const [paying, setPaying] = useState(false);
  const [asking, setAsking] = useState<{ path: string; title: string; action: string; message: string }>();
  const write = useWrite(listKey, () => setAsking(undefined));
  const row = result.data;
  const receipt = async (payment: Payment) => {
    try {
      const file = await request<{ mime: string; content: string }>(base + '/invoices/' + id + '/receipts/' + payment.id);
      saveBlob(Uint8Array.from(atob(file.content), letter => letter.charCodeAt(0)), file.mime, payment.receiptNumber + '.pdf');
    } catch (error) { toast.error(errorMessage(error)); }
  };
  if (row && paying) return <PaymentForm listKey={listKey} row={row} today={today} onClose={() => setPaying(false)} />;
  if (asking) return <AskText title={asking.title} label="Reason, shown to the resident" action={asking.action} busy={write.isPending} onClose={() => setAsking(undefined)} onSubmit={reason => write.mutate({ path: asking.path, data: { reason }, message: asking.message })} />;
  return <Drawer title={row ? 'Flat ' + (row.flat ?? '') : 'Invoice'} subtitle={row?.number} onClose={onClose}><div className="manage-body">
    {result.isError ? <p role="alert">{errorMessage(result.error)}</p> : !row ? <p role="status">Loading…</p> : <>
      <div className="manage-marks"><Status value={row.status} />{row.cancelReason && <small>{row.cancelReason}</small>}</div>
      <dl className="manage-facts"><dt>Period</dt><dd>{row.period}</dd><dt>Due</dt><dd>{shortDate(row.dueDate)}</dd>{row.lines.map(item => <Fragment key={item.name}><dt>{item.name}</dt><dd>{rupees(item.amountMinor, row.currency)}</dd></Fragment>)}
        <dt>Late fee</dt><dd>{rupees(row.lateFeeMinor, row.currency)}</dd><dt>Total</dt><dd><strong>{rupees(row.totalMinor, row.currency)}</strong></dd><dt>Received</dt><dd>{rupees(row.paidMinor, row.currency)}</dd><dt>Pending</dt><dd>{rupees(row.pendingMinor, row.currency)}</dd></dl>
      {manage && row.pendingMinor > 0 && <div className="manage-actions"><Button onClick={() => setPaying(true)}>Record received payment</Button>
        {!row.paidMinor && <Button variant="outline" onClick={() => setAsking({ path: base + '/invoices/' + id + '/cancel', title: 'Cancel this invoice', action: 'Cancel invoice', message: 'Invoice cancelled.' })}>Cancel invoice</Button>}</div>}
      <h3>Payments</h3>
      {row.payments.length ? <ul className="manage-list">{row.payments.map(item => <li key={item.id}><span><strong>{rupees(item.amountMinor, row.currency)}</strong> · {item.method.replace('_', ' ').toLowerCase()} {item.reference}<br /><small>{item.receiptNumber} · received {shortDate(item.receivedOn)} · entered {localTime(item.recordedAt, society.timezone)}{item.reversed && ' · reversed: ' + item.reversalReason}</small></span>
        {!item.reversed && <span className="manage-actions"><Button variant="outline" onClick={() => void receipt(item)}>Receipt</Button>{manage && <Button variant="ghost" onClick={() => setAsking({ path: base + '/invoices/' + id + '/payments/' + item.id + '/reverse', title: 'Reverse ' + item.receiptNumber, action: 'Reverse payment', message: 'Payment reversed.' })}>Reverse</Button>}</span>}</li>)}</ul> : <p className="muted">No payment has been received.</p>}
    </>}
  </div></Drawer>;
}

function PaymentForm({ listKey, row, today, onClose }: { listKey: readonly unknown[]; row: Invoice; today: string; onClose: () => void }) {
  const [amount, setAmount] = useState(String(row.pendingMinor / 100));
  const [method, setMethod] = useState('UPI');
  const [reference, setReference] = useState('');
  const [receivedOn, setReceivedOn] = useState(today);
  const [remarks, setRemarks] = useState('');
  // Sending the same form again after a lost answer records one payment.
  const [submissionId] = useState(() => crypto.randomUUID());
  const write = useWrite(listKey, onClose);
  const submit = (event: FormEvent) => { event.preventDefault(); write.mutate({ path: base + '/invoices/' + row.id + '/payments', data: { submissionId, amountMinor: toMinor(amount), method, receivedOn, ...(reference.trim() && { reference: reference.trim() }), ...(remarks.trim() && { remarks: remarks.trim() }) }, message: 'Payment recorded. The resident can see the receipt.' }); };
  return <Drawer title="Record received payment" subtitle={'Flat ' + (row.flat ?? '') + ' · ' + row.period} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={write.isPending}>
    <p className="action-note">Record a payment only after the society has received it.</p>
    <Input label={'Amount received (pending ' + rupees(row.pendingMinor, row.currency) + ')'}>{id => <input id={id} type="number" required min="0.01" step="0.01" max={row.pendingMinor / 100} value={amount} onChange={event => setAmount(event.target.value)} />}</Input>
    <Input label="Method">{id => <select id={id} value={method} onChange={event => setMethod(event.target.value)}>{methods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Input>
    <Input label={method === 'CASH' ? 'Reference (optional)' : 'Transaction or cheque number'}>{id => <input id={id} required={method !== 'CASH'} maxLength={80} value={reference} onChange={event => setReference(event.target.value)} />}</Input>
    <Input label="Received on">{id => <input id={id} type="date" required max={today} value={receivedOn} onChange={event => setReceivedOn(event.target.value)} />}</Input>
    <Input label="Remarks (optional)">{id => <input id={id} maxLength={300} value={remarks} onChange={event => setRemarks(event.target.value)} />}</Input>
    <Foot busy={write.isPending} label="Record payment" onClose={onClose} />
  </fieldset></form></Drawer>;
}

/* ----------------------------------------------------------------- settings */

function SettingsView(scope: Scope) {
  const result = useList<Settings>(scope.listKey, base + '/settings');
  return <Listing result={result}>{result.data && <SettingsForm key={result.data.version} {...scope} saved={result.data} />}</Listing>;
}

function FlatChooser({ societyId, label, onAdd }: { societyId: string; label: string; onAdd: (flat: { id: string; label: string }) => void }) {
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const flats = useQuery({ queryKey: ['society', societyId, 'billing-flats', q], queryFn: ({ signal }) => request<{ id: string; label: string }[]>('/admin/lookups/flats', { signal, params: q ? { q } : {} }) });
  return <div className="manage-row"><Input label={label}>{id => <input id={id} type="search" placeholder="Search, for example A-101" maxLength={24} value={text} onChange={event => setText(event.target.value.replace(/[^\w -]/g, ''))} />}</Input>
    <Pick label={label + ': matching flats'} value="" onChange={value => { const found = flats.data?.find(item => item.id === value); if (found) onAdd(found); }} options={[['', flats.isPending ? 'Loading flats…' : flats.data?.length ? 'Add a flat…' : 'No matching flats'], ...(flats.data?.map(item => [item.id, item.label] as const) ?? [])]} /></div>;
}

function SettingsForm({ society, listKey, manage, saved }: Scope & { saved: Settings }) {
  const [value, setValue] = useState({ ...saved, amount: String(saved.amountMinor / 100), late: String(saved.lateFeeMinor / 100), charges: saved.charges.map(item => ({ name: item.name, amount: String(item.amountMinor / 100) })), overrides: saved.overrides.map(item => ({ flatId: item.flatId, amount: String(item.amountMinor / 100) })) });
  const [labels, setLabels] = useState(saved.flats);
  const write = useWrite(listKey);
  const set = (change: Partial<typeof value>) => setValue(current => ({ ...current, ...change }));
  const replace = <T,>(list: T[], index: number, change: Partial<T>) => list.map((item, at) => at === index ? { ...item, ...change } : item);
  const perFlat = toMinor(value.amount) + value.charges.reduce((sum, item) => sum + toMinor(item.amount), 0);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (value.appliesTo === 'SELECTED' && !value.flatIds.length) { toast.error('Select at least one flat.'); return; }
    if (Number(value.billingStart.slice(8)) > 28) { toast.error('Choose a start day from 1 to 28.'); return; }
    if (value.enabled && !perFlat) { toast.error('Enter an amount to bill.'); return; }
    if (value.enabled && !saved.enabled && !window.confirm('Switch maintenance billing on? Invoices for the current period are issued and residents are notified.')) return;
    write.mutate({ path: base + '/settings', message: 'Maintenance settings saved.', data: { enabled: value.enabled, frequency: value.frequency, amountMinor: toMinor(value.amount), charges: value.charges.map(item => ({ name: item.name.trim(), amountMinor: toMinor(item.amount) })), billingStart: value.billingStart, dueDays: value.dueDays, instructions: value.instructions,
      lateFeeEnabled: value.lateFeeEnabled, lateFeeMinor: toMinor(value.late), graceDays: value.graceDays, appliesTo: value.appliesTo, flatIds: value.appliesTo === 'SELECTED' ? value.flatIds : [], version: value.version,
      overrides: value.overrides.filter(item => value.appliesTo === 'ALL' || value.flatIds.includes(item.flatId)).map(item => ({ flatId: item.flatId, amountMinor: toMinor(item.amount) })) } });
  }
  return <form className="panel" onSubmit={submit}><fieldset className="manage-form" disabled={!manage || write.isPending}>
    {!manage && <p className="muted">Only a Society Admin can change these settings.</p>}
    <Check label="Maintenance billing is on" checked={value.enabled} onChange={enabled => set({ enabled })} />
    <div className="manage-row">
      <Input label="Frequency">{id => <select id={id} value={value.frequency} onChange={event => set({ frequency: event.target.value as Frequency })}>{frequencies.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select>}</Input>
      <Input label="Billing starts on" hint="Day 1 to 28. Later periods start on the same day.">{id => <input id={id} type="date" required value={value.billingStart} onChange={event => set({ billingStart: event.target.value })} />}</Input>
      <Input label="Due after (days)" hint="Counted from the first day of each period.">{id => <input id={id} type="number" required min={0} max={90} value={value.dueDays} onChange={event => set({ dueDays: Number(event.target.value) })} />}</Input>
    </div>
    {saved.saved && (value.frequency !== saved.frequency || value.billingStart !== saved.billingStart) && <p className="action-note">Invoices already issued stay exactly as they are. The new cycle must start after the last billed period.</p>}
    <div className="manage-row"><Input label={'Maintenance amount per flat (' + value.currency + ')'}>{id => <input id={id} type="number" required min={0} step="0.01" value={value.amount} onChange={event => set({ amount: event.target.value })} />}</Input></div>
    <strong>Other charges</strong>
    {value.charges.map((item, index) => <div className="manage-row" key={index}>
      <input aria-label={'Name of charge ' + (index + 1)} placeholder="For example, Water" required maxLength={60} value={item.name} onChange={event => set({ charges: replace(value.charges, index, { name: event.target.value }) })} />
      <input aria-label={'Amount of charge ' + (index + 1)} type="number" required min="0.01" step="0.01" value={item.amount} onChange={event => set({ charges: replace(value.charges, index, { amount: event.target.value }) })} />
      <Button variant="ghost" aria-label="Remove charge" onClick={() => set({ charges: value.charges.filter((_, at) => at !== index) })}><Trash2 size={16} /></Button></div>)}
    {manage && <div><Button variant="outline" onClick={() => set({ charges: [...value.charges, { name: '', amount: '' }] })}><Plus size={16} />Add charge</Button></div>}
    <p><strong>{rupees(perFlat, value.currency)}</strong> per flat, {frequencies.find(([key]) => key === value.frequency)?.[1].toLowerCase()}</p>
    <Input label="Payment instructions, shown to residents">{id => <textarea id={id} rows={3} maxLength={1000} value={value.instructions} onChange={event => set({ instructions: event.target.value })} />}</Input>
    <Check label="Charge a late fee" checked={value.lateFeeEnabled} onChange={lateFeeEnabled => set({ lateFeeEnabled })} />
    {value.lateFeeEnabled && <div className="manage-row">
      <Input label={'Late fee (' + value.currency + '), added once'}>{id => <input id={id} type="number" required min="0.01" step="0.01" value={value.late} onChange={event => set({ late: event.target.value })} />}</Input>
      <Input label="Grace days after the due date">{id => <input id={id} type="number" required min={0} max={90} value={value.graceDays} onChange={event => set({ graceDays: Number(event.target.value) })} />}</Input></div>}
    <Input label="Applies to">{id => <select id={id} value={value.appliesTo} onChange={event => set({ appliesTo: event.target.value as 'ALL' | 'SELECTED' })}><option value="ALL">All active flats</option><option value="SELECTED">Selected flats</option></select>}</Input>
    {value.appliesTo === 'SELECTED' && <>{manage && <FlatChooser societyId={society.id} label="Flats to bill" onAdd={flat => { setLabels(current => ({ ...current, [flat.id]: flat.label })); if (!value.flatIds.includes(flat.id)) set({ flatIds: [...value.flatIds, flat.id] }); }} />}
      <div className="manage-actions">{value.flatIds.map(id => <Button key={id} variant="outline" aria-label={'Remove flat ' + (labels[id] ?? '')} onClick={() => set({ flatIds: value.flatIds.filter(item => item !== id) })}>{labels[id] ?? 'Flat'} ×</Button>)}</div></>}
    <div><strong>Flats with their own amount</strong> <small className="muted">replaces the maintenance amount; other charges still apply</small></div>
    {value.overrides.map((item, index) => <div className="manage-row" key={item.flatId}><span>{labels[item.flatId] ?? 'Flat'}</span>
      <input aria-label={'Amount for ' + (labels[item.flatId] ?? 'flat')} type="number" required min={0} step="0.01" value={item.amount} onChange={event => set({ overrides: replace(value.overrides, index, { amount: event.target.value }) })} />
      <Button variant="ghost" aria-label="Remove flat amount" onClick={() => set({ overrides: value.overrides.filter((_, at) => at !== index) })}><Trash2 size={16} /></Button></div>)}
    {manage && <FlatChooser societyId={society.id} label="Add a flat with its own amount" onAdd={flat => { setLabels(current => ({ ...current, [flat.id]: flat.label })); if (!value.overrides.some(item => item.flatId === flat.id)) set({ overrides: [...value.overrides, { flatId: flat.id, amount: value.amount }] }); }} />}
    {manage && <div className="action-foot"><Button type="submit" disabled={write.isPending}>{write.isPending ? 'Saving…' : 'Save settings'}</Button></div>}
    {saved.updatedAt && <small className="muted">Last saved {localTime(saved.updatedAt, society.timezone)}</small>}
  </fieldset></form>;
}
