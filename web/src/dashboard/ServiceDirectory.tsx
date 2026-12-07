import { AvatarCell } from '../components/InitialAvatar';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { AirVent, Archive, Bug, Building2, Clock3, Droplets, GlassWater, Hammer, LayoutGrid, MapPin, PaintRoller, Pencil, Phone, Plus, Search, Snowflake, Sparkles, WashingMachine, Wifi, X, Zap, type LucideIcon } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import type { Society } from '../types';
import { dialCodes, joinPhone, splitPhone } from './service-directory';
import { allBlocks } from './management';
import './service-directory.css';

/*
 * Society Management → Service Directory: local service providers shown to residents in the MyEgate app.
 * Viewing needs services:read; changes need a Society Admin with services:manage. The API enforces both.
 */
type Category = { id: string; name: string; slug: string; icon: string };
type Provider = {
  id: string; providerName: string; serviceName: string; category: (Category & { isActive: boolean }) | null; primaryContact: string;
  alternateContact: string | null; description: string | null; availableTiming: string | null; address: string | null;
  coverage: 'ALL_BLOCKS' | 'SELECTED_BLOCKS'; blocks: { id: string; name: string; code: string }[]; isActive: boolean;
};
type List = { items: Provider[]; counts: { active: number; inactive: number }; pagination: { page: number; limit: number; total: number; hasMore: boolean } };


const icons: Record<string, LucideIcon> = { plumbing: Droplets, 'ac-installation': AirVent, 'ac-repair': Snowflake, painting: PaintRoller, carpenter: Hammer,
  electrician: Zap, cleaning: Sparkles, 'pest-control': Bug, 'appliance-repair': WashingMachine, 'ro-water-purifier': GlassWater, 'internet-broadband': Wifi };
const timings = ['Mon–Sat, 9 AM – 6 PM', 'Every day, 8 AM – 8 PM', 'Weekends only', '24 × 7'];
const path = '/admin/society-services';
const statuses = [['all', 'All'], ['active', 'Active'], ['inactive', 'Inactive']] as const;

function CategoryIcon({ icon }: { icon?: string }) {
  const Icon = (icon && Object.hasOwn(icons, icon) && icons[icon]) || LayoutGrid;
  return <span className="service-icon" aria-hidden="true"><Icon size={20} strokeWidth={1.8} /></span>;
}

export function ServiceDirectory({ society }: { society: Society }) {
  const [status, setStatus] = useState<typeof statuses[number][0]>('all');
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Provider | 'new' | null>(null);
  const q = useDeferredValue(search.trim());
  const canManage = society.role === 'SOCIETY_ADMIN' && society.permissions.includes('services:manage');
  const key = ['society', society.id, 'services'];
  const categories = useQuery({ queryKey: [...key, 'categories'], queryFn: ({ signal }) => request<{ items: Category[] }>('/service-categories', { signal }) });
  const list = useQuery({
    queryKey: [...key, 'list', status, categoryId, q, page], placeholderData: keepPreviousData,
    queryFn: ({ signal }) => request<List>(path, { signal, params: { status, page, limit: 12, ...(categoryId ? { categoryId } : {}), ...(q ? { search: q } : {}) } }),
  });
  const change = useMutation({
    mutationFn: ({ provider, action }: { provider: Provider; action: 'toggle' | 'archive' }) => action === 'archive'
      ? request(path + '/' + provider.id, { method: 'DELETE' })
      : request(path + '/' + provider.id + '/status', { method: 'PATCH', data: { isActive: !provider.isActive } }),
    onSuccess: async (_, { provider, action }) => {
      toast.success(action === 'archive' ? provider.providerName + ' archived.' : provider.isActive
        ? provider.providerName + ' is now hidden from residents.' : provider.providerName + ' is now visible to residents.');
      // Archiving the only card on a later page would leave that page empty.
      if (action === 'archive' && list.data?.items.length === 1 && page > 1) setPage(page - 1);
      await queryClient.invalidateQueries({ queryKey: [...key, 'list'] });
    },
    onError: error => toast.error(errorMessage(error)),
  });
  const data = list.data;
  const counts = data?.counts;
  const filtered = Boolean(q || categoryId || status !== 'all');
  const reset = () => { setSearch(''); setCategoryId(''); setStatus('all'); setPage(1); };

  return <section className="service-directory" aria-label="Service providers">
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search providers</span>
        <input type="search" value={search} maxLength={60} placeholder="Provider, service or number" onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <label className="service-select"><span className="sr-only">Category</span>
        <select value={categoryId} onChange={event => { setCategoryId(event.target.value); setPage(1); }}>
          <option value="">All categories</option>
          {categories.data?.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
      <div className="lead-pipeline" role="group" aria-label="Filter by status">
        {statuses.map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(value); setPage(1); }}>
          {label}{counts ? ' · ' + (value === 'all' ? counts.active + counts.inactive : counts[value]) : ''}</button>)}
      </div>
      {canManage && <Button className="service-add" onClick={() => setEditing('new')}><Plus size={17} />Add provider</Button>}
    </div>

    {list.isPending ? <div className="service-grid" role="status" aria-label="Loading service providers">{[1, 2, 3].map(item => <div key={item} className="skeleton service-skeleton" />)}</div>
      : list.isError ? <div className="panel service-empty"><p role="alert">{errorMessage(list.error)}</p><Button variant="outline" onClick={() => void list.refetch()}>Retry</Button></div>
      : data && data.items.length ? <ul className="service-grid" aria-busy={list.isFetching}>{data.items.map(item => <li key={item.id} className={'panel service-card' + (item.isActive ? '' : ' is-inactive')}>
        <header><CategoryIcon icon={item.category?.icon} />
          <AvatarCell name={item.providerName}><h2>{item.providerName}</h2><p>{item.serviceName}</p></AvatarCell>
          <span className={'lead-status lead-status-' + (item.isActive ? 'success' : 'muted')}>{item.isActive ? 'Active' : 'Inactive'}</span></header>
        <p className="service-category">{item.category?.name ?? 'Uncategorised'}{item.category && !item.category.isActive && ' (category switched off, hidden from residents)'}</p>
        {item.description && <p className="service-description">{item.description}</p>}
        <ul className="service-facts">
          <li><Phone size={15} aria-hidden="true" /><span><a href={'tel:' + item.primaryContact}>{item.primaryContact}</a>
            {item.alternateContact && <> · <a href={'tel:' + item.alternateContact}>{item.alternateContact}</a></>}</span></li>
          {item.availableTiming && <li><Clock3 size={15} aria-hidden="true" /><span>{item.availableTiming}</span></li>}
          {item.address && <li><MapPin size={15} aria-hidden="true" /><span>{item.address}</span></li>}
          <li><Building2 size={15} aria-hidden="true" /><span>{item.coverage === 'ALL_BLOCKS' ? 'All blocks' : item.blocks.map(block => block.name).join(', ') || 'No blocks'}</span></li>
        </ul>
        {canManage && <footer>
          <Button variant="outline" onClick={() => setEditing(item)} aria-label={'Edit ' + item.providerName}><Pencil size={15} />Edit</Button>
          <Button variant="outline" disabled={change.isPending} aria-label={(item.isActive ? 'Deactivate ' : 'Activate ') + item.providerName}
            onClick={() => change.mutate({ provider: item, action: 'toggle' })}>{item.isActive ? 'Deactivate' : 'Activate'}</Button>
          <Button variant="ghost" className="service-archive" disabled={change.isPending} aria-label={'Archive ' + item.providerName} onClick={() => {
            if (window.confirm('Archive ' + item.providerName + '? Residents will no longer see this provider and it leaves this list.')) change.mutate({ provider: item, action: 'archive' });
          }}><Archive size={16} /></Button>
        </footer>}
      </li>)}</ul>
      : <div className="panel service-empty"><CategoryIcon />
        <h2>{filtered ? 'No matching providers' : 'No service providers yet'}</h2>
        <p>{filtered ? 'Try another search, category or status.' : 'Add the plumbers, electricians and other services your residents can rely on. They appear in the MyEgate app.'}</p>
        {filtered ? <Button variant="outline" onClick={reset}>Clear filters</Button> : canManage && <Button onClick={() => setEditing('new')}><Plus size={17} />Add provider</Button>}
      </div>}

    {data && data.pagination.total > data.pagination.limit && <nav className="service-pages" aria-label="Pages">
      <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page} of {Math.ceil(data.pagination.total / data.pagination.limit)}</span>
      <Button variant="outline" disabled={!data.pagination.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
    </nav>}
    {editing && <ProviderForm society={society} categories={categories.data?.items ?? []} provider={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
  </section>;
}

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return <div className="action-field"><label htmlFor={id}>{label}</label>{children}
    {error ? <small className="field-error" role="alert" id={id + '-note'}>{error}</small> : hint && <small id={id + '-note'}>{hint}</small>}</div>;
}

function ProviderForm({ society, categories, provider, onClose }: { society: Society; categories: Category[]; provider: Provider | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [primaryCode, primaryNumber] = splitPhone(provider?.primaryContact);
  const [alternateCode, alternateNumber] = splitPhone(provider?.alternateContact);
  const [values, setValues] = useState({
    categoryId: provider?.category?.id ?? '', providerName: provider?.providerName ?? '', serviceName: provider?.serviceName ?? '',
    primaryCode, primaryContact: primaryNumber, alternateCode, alternateContact: alternateNumber, description: provider?.description ?? '',
    availableTiming: provider?.availableTiming ?? '', address: provider?.address ?? '', coverage: provider?.coverage ?? 'ALL_BLOCKS' as Provider['coverage'],
  });
  const [blockIds, setBlockIds] = useState<string[]>(provider?.blocks.map(block => block.id) ?? []);
  const [isActive, setIsActive] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { dialog.current?.showModal(); }, []);
  const blocks = useQuery({ queryKey: ['society', society.id, 'services', 'blocks'], queryFn: ({ signal }) => allBlocks(signal) });
  // A block or category switched off later stays selectable for the provider that already uses it.
  const blockOptions = blocks.data?.filter(block => block.status === 'ACTIVE' || provider?.blocks.some(item => item.id === block._id)) ?? [];
  const current = provider?.category;
  const categoryOptions = current && !categories.some(item => item.id === current.id) ? [...categories, current] : categories;

  function set(field: keyof typeof values, value: string) {
    setValues(state => ({ ...state, [field]: value }));
    setErrors(state => ({ ...state, [field.replace('Code', 'Contact')]: '' }));
  }
  const save = useMutation({
    mutationFn: (data: object) => request<Provider>(provider ? path + '/' + provider.id : path, { method: provider ? 'PUT' : 'POST', data }),
    onSuccess: async () => {
      toast.success(provider ? 'Provider updated.' : 'Provider added to the directory.');
      await queryClient.invalidateQueries({ queryKey: ['society', society.id, 'services', 'list'] });
      dialog.current?.close();
    },
    onError: error => {
      const response = axios.isAxiosError(error) ? error.response?.data : undefined;
      const details = (response?.error?.details ?? []) as { path: string }[];
      const message = response?.error?.code === 'VALIDATION_ERROR' ? 'Check this field.' : errorMessage(error);
      if (details.length) setErrors(Object.fromEntries(details.map(item => [item.path.split('.')[0]!, message])));
      else toast.error(errorMessage(error));
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!values.categoryId) problems.categoryId = 'Select a service category.';
    if (!values.providerName.trim()) problems.providerName = 'Enter the provider name.';
    if (!values.serviceName.trim()) problems.serviceName = 'Enter the service name.';
    if (!values.primaryContact.trim()) problems.primaryContact = 'Enter a contact number.';
    if (values.coverage === 'SELECTED_BLOCKS' && !blockIds.length) problems.blockIds = 'Select at least one block.';
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const { primaryCode: code, alternateCode: otherCode, ...rest } = values;
    const alternateContact = joinPhone(otherCode, values.alternateContact);
    save.mutate({ ...rest, primaryContact: joinPhone(code, values.primaryContact), alternateContact: alternateContact || null,
      blockIds: values.coverage === 'SELECTED_BLOCKS' ? blockIds : [], ...(provider ? {} : { isActive }) });
  }
  const input = (field: 'providerName' | 'serviceName' | 'availableTiming' | 'address', maxLength: number, placeholder: string) =>
    <input id={uid + field} value={values[field]} maxLength={maxLength} placeholder={placeholder} aria-invalid={Boolean(errors[field])} onChange={event => set(field, event.target.value)} />;
  const phone = (field: 'primary' | 'alternate', label: string, hint?: string) => {
    const number = field === 'primary' ? 'primaryContact' : 'alternateContact';
    const code = field === 'primary' ? 'primaryCode' : 'alternateCode';
    const codes = dialCodes.includes(values[code]) ? dialCodes : [values[code], ...dialCodes];
    return <Field id={uid + number} label={label} error={errors[number]} hint={hint}><div className="service-phone">
      <select aria-label={label + ': country code'} value={values[code]} onChange={event => set(code, event.target.value)}>{codes.map(item => <option key={item}>{item}</option>)}</select>
      <input id={uid + number} type="tel" inputMode="tel" autoComplete="off" maxLength={20} value={values[number]} aria-invalid={Boolean(errors[number])}
        onChange={event => set(number, event.target.value)} placeholder="98765 43210" /></div></Field>;
  };

  return <dialog ref={dialog} className="lead-drawer action-drawer service-drawer" aria-labelledby={uid + 'title'} onClose={onClose}>
    <header className="action-head"><CategoryIcon icon={categoryOptions.find(item => item.id === values.categoryId)?.icon} />
      <div><h2 id={uid + 'title'}>{provider ? 'Edit provider' : 'Add provider'}</h2><p>{society.name}</p></div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button></header>
    <form noValidate onSubmit={submit}><fieldset className="action-fields" disabled={save.isPending}>
      <Field id={uid + 'categoryId'} label="Service category" error={errors.categoryId}>
        <select id={uid + 'categoryId'} value={values.categoryId} aria-invalid={Boolean(errors.categoryId)} onChange={event => set('categoryId', event.target.value)}>
          <option value="">Select a category</option>{categoryOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
      <Field id={uid + 'providerName'} label="Provider name" error={errors.providerName}>{input('providerName', 100, 'Person or business name')}</Field>
      <Field id={uid + 'serviceName'} label="Service name" error={errors.serviceName}>{input('serviceName', 120, 'e.g. Tap, pipe and leak repair')}</Field>
      {phone('primary', 'Primary contact number')}
      {phone('alternate', 'Alternate contact number (optional)')}
      <Field id={uid + 'availableTiming'} label="Available timing (optional)" error={errors.availableTiming}>{input('availableTiming', 120, 'e.g. Mon–Sat, 9 AM – 6 PM')}
        <div className="service-presets">{timings.map(item => <button key={item} type="button" aria-pressed={values.availableTiming === item} onClick={() => set('availableTiming', item)}>{item}</button>)}</div></Field>
      <Field id={uid + 'description'} label="Description (optional)" error={errors.description}>
        <textarea id={uid + 'description'} rows={3} maxLength={1000} value={values.description} onChange={event => set('description', event.target.value)} placeholder="What residents should know, such as visiting charges" /></Field>
      <Field id={uid + 'address'} label="Address (optional)" error={errors.address}>{input('address', 300, 'Shop or office address')}</Field>
      <div className="action-field" role="radiogroup" aria-labelledby={uid + 'coverage'}>
        <label id={uid + 'coverage'}>Visible to residents of</label>
        <div className="request-choice">{([['ALL_BLOCKS', 'All blocks'], ['SELECTED_BLOCKS', 'Selected blocks']] as const).map(([value, label]) => <label key={value}>
          <input type="radio" name={uid + 'coverage'} checked={values.coverage === value} onChange={() => { set('coverage', value); setErrors(state => ({ ...state, blockIds: '' })); }} />{label}</label>)}</div>
        {values.coverage === 'SELECTED_BLOCKS' && (blocks.isPending ? <small role="status">Loading blocks…</small>
          : blocks.isError ? <small className="field-error" role="alert">{errorMessage(blocks.error)} <button type="button" className="link-button" onClick={() => void blocks.refetch()}>Retry</button></small>
          : blockOptions.length ? <div className="request-choice service-blocks" role="group" aria-label="Blocks">{blockOptions.map(block => <label key={block._id}>
            <input type="checkbox" checked={blockIds.includes(block._id)} onChange={event => {
              setBlockIds(event.target.checked ? [...blockIds, block._id] : blockIds.filter(item => item !== block._id));
              setErrors(state => ({ ...state, blockIds: '' }));
            }} />{block.blockName}</label>)}</div> : <small>No active blocks. Add blocks in Society Setup first.</small>)}
        {errors.blockIds && <small className="field-error" role="alert">{errors.blockIds}</small>}
      </div>
      {!provider && <label className="service-switch"><input type="checkbox" checked={isActive} onChange={event => setIsActive(event.target.checked)} />Show to residents right away</label>}
      <div className="action-foot"><Button variant="outline" onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button type="submit">{save.isPending ? 'Saving…' : provider ? 'Save changes' : 'Add provider'}</Button></div>
    </fieldset></form>
  </dialog>;
}
