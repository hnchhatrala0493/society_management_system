import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, ClipboardPen, Megaphone, PackagePlus, UserPlus, Wrench, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useForm, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { localDate, roleLabel } from '../format';
import type { Society } from '../types';
import {
  availableActions, countryCodes, forms, maintenanceCategories, maintenancePriorities, noticeCategories, payload, successMessage,
  visitorCategories, type QuickAction, type QuickActionKey,
} from './quick-actions';

const icons: Record<QuickActionKey, typeof UserPlus> = {
  resident: UserPlus, visitor: ClipboardPen, delivery: PackagePlus, notice: Megaphone, maintenance: Wrench, booking: CalendarPlus,
};
type Option = { id: string; label: string };
type Values = Record<string, string>;
type Scope = { society: Society; sessionId: string };

export function QuickActions({ society, sessionId }: Scope) {
  const actions = availableActions(society.permissions);
  const [active, setActive] = useState<QuickAction | null>(null);
  if (!actions.length) return null;
  return <section className="panel quick-panel" aria-labelledby="quick-actions">
    <div className="panel-heading"><div><h2 id="quick-actions">Quick Actions</h2><p>Record common society tasks</p></div></div>
    <div className="quick-grid">{actions.map(action => {
      const Icon = icons[action.key];
      return <button type="button" key={action.key} className={'quick-link ' + action.tint} onClick={() => setActive(action)}>
        <span><Icon size={21} strokeWidth={1.8} /></span>{action.label}
      </button>;
    })}</div>
    {active && <ActionDrawer key={active.key} action={active} society={society} sessionId={sessionId} close={() => setActive(null)} />}
  </section>;
}

function defaults(key: QuickActionKey, society: Society): Values {
  const today = localDate(society.timezone);
  switch (key) {
    case 'resident': return { fullName: '', countryCode: '+91', mobileNumber: '', email: '', flatId: '', residentType: 'OWNER', moveInDate: '' };
    case 'visitor': return { flatId: '', gateId: '', fullName: '', purpose: '', category: 'Guest', vehicleNumber: '', expectedDate: today };
    case 'delivery': return { flatId: '', carrier: '' };
    case 'notice': return { title: '', category: 'General', body: '', expiresOn: '' };
    case 'maintenance': return { flatId: '', title: '', category: 'Plumbing', priority: 'MEDIUM' };
    case 'booking': return { amenityId: '', flatId: '', userId: '', date: today, startTime: '10:00', endTime: '11:00' };
  }
}

function ActionDrawer({ action, society, sessionId, close }: Scope & { action: QuickAction; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // One key per opened form, so a retried submission returns the first record instead of creating a duplicate.
  const [submissionId] = useState(() => crypto.randomUUID());
  const form = useForm<Values>({ defaultValues: defaults(action.key, society), resolver: zodResolver(forms[action.key] as never) });
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = form;
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function submit(values: Values) {
    try {
      const result = await request<{ id: string; status: string }>(action.path, { method: 'POST', data: payload(action.key, values, submissionId) });
      toast.success(successMessage[action.key](result.status));
      await queryClient.invalidateQueries({ queryKey: ['society', sessionId, society.id] });
      dialog.current?.close();
    } catch (error) { toast.error(errorMessage(error)); }
  }
  const Icon = icons[action.key];
  const scope = { society, sessionId };
  const flatId = watch('flatId');
  const field = (name: string, label: string, control: ReactNode, hint?: string) => <Field key={name} name={name} label={label} errors={errors} hint={hint}>{control}</Field>;
  const text = (name: string, label: string, props: { type?: string; maxLength?: number; placeholder?: string; autoComplete?: string } = {}) =>
    field(name, label, <input id={'qa-' + name} {...props} {...register(name)} aria-invalid={Boolean(errors[name])} />);
  const select = (name: string, label: string, options: readonly string[], format: (value: string) => string = value => value) =>
    field(name, label, <select id={'qa-' + name} {...register(name)}>{options.map(option => <option key={option} value={option}>{format(option)}</option>)}</select>);
  const flat = field('flatId', 'Flat', <FlatPicker {...scope} value={flatId ?? ''} onChange={value => {
    setValue('flatId', value, { shouldValidate: true });
    if (action.key === 'booking') setValue('userId', '');
  }} />);

  const body: Record<QuickActionKey, ReactNode> = {
    resident: <>
      {text('fullName', 'Full name', { maxLength: 100, autoComplete: 'off' })}
      <div className="action-row">{select('countryCode', 'Country code', countryCodes)}{text('mobileNumber', 'Mobile number', { type: 'tel', maxLength: 24, autoComplete: 'off' })}</div>
      {text('email', 'Email (optional)', { type: 'email', maxLength: 254, autoComplete: 'off' })}
      {flat}
      <div className="action-row">{select('residentType', 'Resident type', ['OWNER', 'TENANT'], roleLabel)}{text('moveInDate', 'Move-in date (optional)', { type: 'date' })}</div>
      <p className="action-note">The resident signs in to the MyEgate app with an OTP sent to this mobile number. No password is created.</p>
    </>,
    visitor: <>
      {flat}
      {field('gateId', 'Entry gate', <RemoteSelect {...scope} id="qa-gateId" path="/admin/gates" empty="No active entry gates. Add one in Society Setup." register={register} name="gateId" />)}
      {text('fullName', 'Visitor name', { maxLength: 80, autoComplete: 'off' })}
      {text('purpose', 'Purpose of visit', { maxLength: 120 })}
      <div className="action-row">{select('category', 'Category', visitorCategories)}{text('vehicleNumber', 'Vehicle number', { maxLength: 16 })}</div>
      {text('expectedDate', 'Visit date', { type: 'date' })}
      <p className="action-note">The pass is pre-approved for the whole visit day at the selected gate.</p>
    </>,
    delivery: <>{flat}{text('carrier', 'Courier or sender', { maxLength: 60, placeholder: 'For example, Blue Dart' })}</>,
    notice: <>
      {text('title', 'Title', { maxLength: 150 })}
      {select('category', 'Category', noticeCategories)}
      {field('body', 'Message', <textarea id="qa-body" rows={6} maxLength={5000} {...register('body')} aria-invalid={Boolean(errors.body)} />)}
      {text('expiresOn', 'Show until (optional)', { type: 'date' })}
      <p className="action-note">The notice is published immediately to residents of {society.name}.</p>
    </>,
    maintenance: <>
      {flat}{text('title', 'Issue', { maxLength: 120 })}
      <div className="action-row">{select('category', 'Category', maintenanceCategories)}{select('priority', 'Priority', maintenancePriorities, roleLabel)}</div>
    </>,
    booking: <>
      {field('amenityId', 'Amenity', <RemoteSelect {...scope} id="qa-amenityId" path="/admin/amenities" empty="No active amenities. Add one in Society Setup." register={register} name="amenityId" />)}
      {flat}
      {field('userId', 'Booked for', <RemoteSelect {...scope} id="qa-userId" path={flatId ? '/admin/flats/' + flatId + '/members' : ''} register={register} name="userId"
        empty={flatId ? 'This flat has no approved residents.' : 'Select a flat first.'}
        map={(rows: { userId: string; fullName: string | null; residentType: string }[]) => rows.map(row => ({ id: row.userId, label: (row.fullName ?? 'Resident') + ' · ' + roleLabel(row.residentType) }))} />)}
      <div className="action-row three">{text('date', 'Date', { type: 'date' })}{text('startTime', 'Start', { type: 'time' })}{text('endTime', 'End', { type: 'time' })}</div>
    </>,
  };

  return <dialog ref={dialog} className="lead-drawer action-drawer" aria-labelledby={titleId} onClose={close}>
    <header className="action-head">
      <span className={'quick-icon ' + action.tint}><Icon size={20} /></span>
      <div><h2 id={titleId}>{action.label}</h2><p>{society.name}</p></div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button>
    </header>
    <form noValidate onSubmit={event => void handleSubmit(submit)(event)}>
      <fieldset disabled={isSubmitting} className="action-fields">{body[action.key]}</fieldset>
      <footer className="action-foot">
        <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : action.label}</Button>
      </footer>
    </form>
  </dialog>;
}

function Field({ name, label, errors, hint, children }: { name: string; label: string; errors: FieldErrors<Values>; hint?: string; children: ReactNode }) {
  const message = errors[name]?.message;
  return <div className="action-field">
    <label htmlFor={'qa-' + name}>{label}</label>{children}
    {message ? <small className="field-error" role="alert">{String(message)}</small> : hint && <small>{hint}</small>}
  </div>;
}

export function FlatPicker({ society, sessionId, value, onChange }: Scope & { value: string; onChange: (value: string) => void }) {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const flats = useQuery({ queryKey: ['society', sessionId, society.id, 'lookup-flats', term],
    queryFn: ({ signal }) => request<Option[]>('/admin/lookups/flats', { signal, params: term ? { q: term } : {} }) });
  const rows = flats.data ?? [];
  return <div className="flat-picker">
    <input type="search" aria-label="Search flats" placeholder="Search, for example A-101" maxLength={24} value={search}
      onChange={event => setSearch(event.target.value.replace(/[^\w -]/g, ''))} />
    <select id="qa-flatId" value={rows.some(row => row.id === value) ? value : ''} onChange={event => onChange(event.target.value)}
      aria-invalid={!value} disabled={flats.isPending}>
      <option value="">{flats.isPending ? 'Loading flats…' : flats.isError ? 'Flats could not load' : rows.length ? 'Select a flat' : 'No matching flats'}</option>
      {rows.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select>
  </div>;
}

function RemoteSelect<T>({ society, sessionId, id, path, empty, register, name, map }: Scope & {
  id: string; path: string; empty: string; register: UseFormRegister<Values>; name: string; map?: (rows: T[]) => Option[];
}) {
  const options = useQuery({ queryKey: ['society', sessionId, society.id, 'lookup', path], enabled: Boolean(path),
    queryFn: async ({ signal }) => {
      const rows = await request<unknown[]>(path, { signal });
      return map ? map(rows as T[]) : rows as Option[];
    } });
  const rows = options.data ?? [];
  const placeholder = !path ? empty : options.isPending ? 'Loading…' : options.isError ? errorMessage(options.error) : rows.length ? 'Select' : empty;
  return <select id={id} {...register(name)} disabled={!path || options.isPending || !rows.length}>
    <option value="">{placeholder}</option>{rows.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
  </select>;
}
