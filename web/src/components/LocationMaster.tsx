import { useMutation, useQuery } from '@tanstack/react-query';
import { Building2, Download, FileUp, Globe2, History, Landmark, Mail, MapPin, Pencil, Plus, Power, Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { download, errorMessage, queryClient, request } from '../api';
import { Button } from './ui/button';
import '../setup/setup.css';
import './location-master.css';

/*
 * Location Master Management (Super Admin): countries, states, cities and postal codes used across MyEgate, their
 * imports, and the link between each society and the master. The API (/super-admin/locations) enforces platform access.
 * Manual edits are marked verified so later imports keep them.
 */
type Kind = 'countries' | 'states' | 'cities' | 'postal-codes';
type Tab = Kind | 'societies' | 'imports';
type Source = { name: string; version: string | null } | null;
type Base = { id: string; isActive: boolean; verified: boolean; source: Source; countryName?: string | null; stateName?: string | null; cityName?: string | null };
type Country = Base & { name: string; officialName: string | null; iso2: string; iso3: string; numericCode: string | null; phoneCode: string | null;
  currencyCode: string | null; currencyName: string | null; timezone: string | null; postalCodeFormat: string | null; postalCodeRegex: string | null; hasPostalCodes: boolean | null };
type State = Base & { countryId: string; name: string; stateCode: string | null; isoCode: string | null };
type City = Base & { countryId: string; stateId: string; name: string; cityCode: string | null; latitude: number | null; longitude: number | null };
type Postal = Base & { countryId: string; stateId: string | null; cityId: string | null; postalCode: string; areaName: string; locality: string | null;
  latitude: number | null; longitude: number | null };
type Item = Country | State | City | Postal;
type Page<T> = { items: T[]; pagination: { page: number; limit: number; total: number; hasMore: boolean } };
type Counts = { read: number; valid: number; inserted: number; updated: number; unchanged: number; skippedVerified: number; duplicates: number; rejected: number; withoutCity: number };
type Rejected = { line: number; code: string; message: string; value?: string };
type ImportRun = { id: string; kind: Kind; provider: string; sourceName: string; sourceVersion: string | null; fileName: string | null; dryRun: boolean;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED'; counts: Partial<Counts>; failure: string | null; startedAt: string; finishedAt: string | null };
type ImportResult = { importId: string; status: string; dryRun: boolean; counts: Counts; rejectedRows: Rejected[]; failure?: string };
type Summary = { counts: Record<'countries' | 'states' | 'cities' | 'postalCodes', number>; postalCodesWithoutCity: number;
  societies: { total: number; linked: number }; recentImports: ImportRun[] };
type SocietyRow = { id: string; name: string; societyCode: string; status: string; address: string | null; locality: string | null; country: string | null;
  state: string | null; city: string | null; postalCode: string | null; countryId: string | null; stateId: string | null; cityId: string | null; postalCodeId: string | null; linked: boolean };
type Filters = { q: string; status: 'all' | 'active' | 'inactive'; countryId: string; stateId: string; cityId: string; withoutCity: boolean };

const base = '/super-admin/locations';
const tabs: [Tab, string, typeof Globe2][] = [['countries', 'Countries', Globe2], ['states', 'States', Landmark], ['cities', 'Cities', Building2],
  ['postal-codes', 'Postal codes', Mail], ['societies', 'Societies', MapPin], ['imports', 'Imports', History]];
const singular: Record<Kind, string> = { countries: 'country', states: 'state', cities: 'city', 'postal-codes': 'postal code' };
const templates: Record<Kind, string[]> = {
  countries: ['iso2', 'iso3', 'name', 'officialName', 'numericCode', 'phoneCode', 'currencyCode', 'currencyName', 'timezone', 'postalCodeFormat', 'postalCodeRegex', 'hasPostalCodes'],
  states: ['country', 'name', 'stateCode', 'isoCode'],
  cities: ['country', 'state', 'name', 'cityCode', 'latitude', 'longitude'],
  'postal-codes': ['country', 'state', 'city', 'postalCode', 'areaName', 'locality', 'latitude', 'longitude'],
};
const emptyFilters: Filters = { q: '', status: 'all', countryId: '', stateId: '', cityId: '', withoutCity: false };
const params = (filters: Filters, page?: number) => ({ q: filters.q.trim() || undefined, status: filters.status, countryId: filters.countryId || undefined,
  stateId: filters.stateId || undefined, cityId: filters.cityId || undefined, withoutCity: filters.withoutCity ? 'true' : undefined, page, limit: 25 });
const when = (value: string | null) => value ? new Date(value).toLocaleString() : '—';
const save = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function StatusBadge({ active }: { active: boolean }) {
  return <span className={'lead-status ' + (active ? 'lead-status-success' : 'lead-status-muted')}>{active ? 'Active' : 'Inactive'}</span>;
}
function SourceCell({ item }: { item: Base }) {
  return <>{item.verified ? <span className="lead-status lead-status-info">Verified</span> : <span>{item.source?.name ?? '—'}</span>}
    {item.source?.version && !item.verified && <small className="request-sub">{item.source.version}</small>}</>;
}

/** A search box and a list of matches from one level of the master. */
function PlaceSelect({ kind, label, value, onChange, parent, disabled, required }: {
  kind: 'countries' | 'states' | 'cities'; label: string; value: string; onChange: (id: string, name?: string) => void;
  parent?: { key: 'countryId' | 'stateId'; id: string }; disabled?: boolean; required?: boolean;
}) {
  const id = useId();
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const blocked = Boolean(parent && !parent.id) || disabled;
  const list = useQuery({ queryKey: ['locations', 'options', kind, parent?.id ?? '', search], enabled: !blocked, staleTime: 60_000,
    queryFn: ({ signal }) => request<Page<{ id: string; name: string; iso2?: string }>>(base + '/' + kind,
      { signal, params: { q: search || undefined, status: 'all', limit: 100, ...(parent ? { [parent.key]: parent.id } : {}) } }) });
  const items = list.data?.items ?? [];
  return <div className="action-field location-select">
    <label htmlFor={id}>{label}</label>
    <div className="location-select-row">
      <input type="search" aria-label={'Search ' + label.toLowerCase()} placeholder="Search" value={q} disabled={blocked} maxLength={60} onChange={event => setQ(event.target.value)} />
      <select id={id} value={value} disabled={blocked} required={required} onChange={event => onChange(event.target.value, items.find(item => item.id === event.target.value)?.name)}>
        <option value="">{blocked ? 'Choose the level above first' : list.isPending ? 'Loading…' : items.length ? 'Any' : 'No matches'}</option>
        {items.map(item => <option key={item.id} value={item.id}>{item.name}{item.iso2 ? ' (' + item.iso2 + ')' : ''}</option>)}
      </select>
    </div>
    {list.data && list.data.pagination.total > items.length && <small>Showing {items.length} of {list.data.pagination.total}. Search to narrow the list.</small>}
  </div>;
}

export default function LocationMaster() {
  const [tab, setTab] = useState<Tab>('countries');
  const summary = useQuery({ queryKey: ['locations', 'summary'], queryFn: ({ signal }) => request<Summary>(base + '/summary', { signal }) });
  const cards = summary.data ? [
    ['Countries', summary.data.counts.countries], ['States', summary.data.counts.states], ['Cities', summary.data.counts.cities],
    ['Postal codes', summary.data.counts.postalCodes], ['Postal codes without a city', summary.data.postalCodesWithoutCity],
    ['Societies linked', summary.data.societies.linked + ' / ' + summary.data.societies.total],
  ] as const : [];
  return <div className="dashboard-flow location-master">
    <header className="setup-title"><div className="workspace-heading"><h1>Location Master</h1>
      <p className="muted">Countries, states, cities and postal codes used for society addresses and resident registration.</p></div></header>
    {summary.isError ? <p role="alert">{errorMessage(summary.error)}</p> :
      <div className="setup-summary">{cards.map(([label, count]) => <section className="panel" key={label}><span>{label}</span>
        <strong>{typeof count === 'number' ? count.toLocaleString() : count}</strong></section>)}</div>}
    <nav className="lead-pipeline location-tabs" aria-label="Location master sections">
      {tabs.map(([value, label, Icon]) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}><Icon size={15} aria-hidden="true" /> {label}</button>)}
    </nav>
    {tab === 'societies' ? <Societies /> : tab === 'imports' ? <Imports /> : <Records key={tab} kind={tab} />}
  </div>;
}

function Records({ kind }: { kind: Kind }) {
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const deferred = useDeferredValue(filters);
  const change = (next: Partial<Filters>) => { setFilters(current => ({ ...current, ...next })); setPage(1); };
  const key = ['locations', kind, deferred, page];
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Page<Item>>(base + '/' + kind, { signal, params: params(deferred, page) }) });
  const toggle = useMutation({
    mutationFn: (item: Item) => request<Item>(base + '/' + kind + '/' + item.id, { method: 'PATCH', data: { isActive: !item.isActive } }),
    onSuccess: async item => { toast.success((item.isActive ? 'Activated ' : 'Deactivated ') + singular[kind] + '.'); await queryClient.invalidateQueries({ queryKey: ['locations'] }); },
    onError: error => toast.error(errorMessage(error)),
  });
  const exporting = useMutation({
    mutationFn: () => download(base + '/' + kind + '/export', { params: { ...params(filters), page: undefined, limit: undefined } }),
    onSuccess: ({ blob, filename }) => save(blob, filename ?? 'myegate-' + kind + '.csv'),
    onError: error => toast.error(errorMessage(error)),
  });
  const columns: [string, (item: Item) => ReactNode][] = kind === 'countries' ? [
    ['Country', item => { const row = item as Country; return <><strong>{row.name}</strong>{row.officialName && <small className="request-sub">{row.officialName}</small>}</>; }],
    ['ISO codes', item => { const row = item as Country; return row.iso2 + ' · ' + row.iso3 + (row.numericCode ? ' · ' + row.numericCode : ''); }],
    ['Phone · currency', item => { const row = item as Country; return [row.phoneCode, row.currencyCode].filter(Boolean).join(' · ') || '—'; }],
    ['Postal codes', item => { const row = item as Country; return row.hasPostalCodes === false ? 'Not used' : row.postalCodeFormat ?? (row.hasPostalCodes ? 'Used' : 'Unknown'); }],
  ] : kind === 'states' ? [
    ['State', item => <strong>{(item as State).name}</strong>], ['Country', item => item.countryName ?? '—'],
    ['Code', item => [(item as State).stateCode, (item as State).isoCode].filter(Boolean).join(' · ') || '—'],
  ] : kind === 'cities' ? [
    ['City', item => <strong>{(item as City).name}</strong>], ['State', item => item.stateName ?? '—'], ['Country', item => item.countryName ?? '—'],
    ['Coordinates', item => { const row = item as City; return row.latitude === null ? '—' : row.latitude.toFixed(3) + ', ' + row.longitude?.toFixed(3); }],
  ] : [
    ['Code', item => <strong className="postal-code">{(item as Postal).postalCode}</strong>],
    ['Area', item => <>{(item as Postal).areaName}{(item as Postal).locality && <small className="request-sub">{(item as Postal).locality}</small>}</>],
    ['City', item => item.cityName ?? <span className="lead-status lead-status-warning">Not linked</span>], ['State', item => item.stateName ?? '—'],
    ['Country', item => item.countryName ?? '—'],
  ];
  return <section className="panel setup-section" aria-label={kind}>
    <div className="location-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search</span>
        <input type="search" value={filters.q} maxLength={60} placeholder={kind === 'postal-codes' ? 'Code or area' : kind === 'countries' ? 'Name or ISO code' : 'Name'}
          onChange={event => change({ q: event.target.value })} /></label>
      <div className="action-field location-status"><label htmlFor={'status-' + kind}>Status</label>
        <select id={'status-' + kind} value={filters.status} onChange={event => change({ status: event.target.value as Filters['status'] })}>
          <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
      <div className="location-actions">
        <Button variant="outline" onClick={() => setImporting(true)}><FileUp size={16} /> Import CSV</Button>
        <Button variant="outline" disabled={exporting.isPending} onClick={() => exporting.mutate()}><Download size={16} /> {exporting.isPending ? 'Exporting…' : 'Export CSV'}</Button>
        <Button onClick={() => setEditing('new')}><Plus size={16} /> Add {singular[kind]}</Button>
      </div>
    </div>
    {kind !== 'countries' && <div className="location-filters">
      <PlaceSelect kind="countries" label="Country" value={filters.countryId} onChange={id => change({ countryId: id, stateId: '', cityId: '' })} />
      {kind !== 'states' && <PlaceSelect kind="states" label="State" value={filters.stateId} parent={{ key: 'countryId', id: filters.countryId }} onChange={id => change({ stateId: id, cityId: '' })} />}
      {kind === 'postal-codes' && <PlaceSelect kind="cities" label="City" value={filters.cityId} parent={{ key: 'stateId', id: filters.stateId }} onChange={id => change({ cityId: id })} />}
      {kind === 'postal-codes' && <label className="request-check location-check"><input type="checkbox" checked={filters.withoutCity} onChange={event => change({ withoutCity: event.target.checked, cityId: '' })} />
        Only codes not linked to a city</label>}
    </div>}
    {list.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading" /> :
      list.isError ? <p role="alert">{errorMessage(list.error)}</p> :
      list.data.items.length ? <div className="setup-table"><table>
        <thead><tr>{[...columns.map(([label]) => label), 'Source', 'Status', ''].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{list.data.items.map(item => <tr key={item.id}>
          {columns.map(([label, cell]) => <td key={label}>{cell(item)}</td>)}
          <td><SourceCell item={item} /></td><td><StatusBadge active={item.isActive} /></td>
          <td className="location-row-actions">
            <Button variant="ghost" aria-label={'Edit ' + singular[kind]} title="Edit" onClick={() => setEditing(item)}><Pencil size={15} /></Button>
            <Button variant="outline" disabled={toggle.isPending} onClick={() => toggle.mutate(item)}><Power size={14} /> {item.isActive ? 'Deactivate' : 'Activate'}</Button>
          </td>
        </tr>)}</tbody>
      </table></div> : <p className="empty-line">{filters.q || filters.countryId ? 'Nothing matches these filters.' : 'No ' + kind.replace('-', ' ') + ' yet. Import a CSV or add one.'}</p>}
    {list.data && list.data.pagination.total > list.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page} of {Math.ceil(list.data.pagination.total / list.data.pagination.limit)} · {list.data.pagination.total.toLocaleString()} records</span>
      <Button variant="outline" disabled={!list.data.pagination.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    {editing && <Editor kind={kind} item={editing === 'new' ? undefined : editing} close={() => setEditing(null)} />}
    {importing && <ImportDialog kind={kind} close={() => setImporting(false)} />}
  </section>;
}

function Drawer({ title, subtitle, icon, close, children }: { title: string; subtitle?: string; icon: ReactNode; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="lead-drawer action-drawer location-drawer" aria-labelledby={titleId} onClose={close}>
    <header className="action-head"><span className="quick-icon">{icon}</span>
      <div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button></header>
    {children}
  </dialog>;
}

type Field = { name: string; label: string; hint?: string; type?: 'text' | 'number' | 'select'; options?: [string, string][]; create?: true; maxLength?: number };
const fields: Record<Kind, Field[]> = {
  countries: [
    { name: 'iso2', label: 'ISO alpha-2 code', hint: 'For example IN. Cannot be changed later.', create: true, maxLength: 2 },
    { name: 'iso3', label: 'ISO alpha-3 code', maxLength: 3 }, { name: 'name', label: 'Name', maxLength: 100 }, { name: 'officialName', label: 'Official name', maxLength: 200 },
    { name: 'numericCode', label: 'ISO numeric code', hint: 'Three digits, for example 356', maxLength: 3 }, { name: 'phoneCode', label: 'Phone code', hint: 'For example +91', maxLength: 12 },
    { name: 'currencyCode', label: 'Currency code', maxLength: 3 }, { name: 'currencyName', label: 'Currency name', maxLength: 60 },
    { name: 'timezone', label: 'Primary time zone', hint: 'IANA name, for example Asia/Kolkata', maxLength: 64 },
    { name: 'hasPostalCodes', label: 'Uses postal codes', type: 'select', options: [['', 'Unknown'], ['true', 'Yes'], ['false', 'No']] },
    { name: 'postalCodeFormat', label: 'Postal code format', hint: '# is a digit, @ a letter. For example ######', maxLength: 60 },
    { name: 'postalCodeRegex', label: 'Postal code pattern', hint: 'Regular expression used to check new codes', maxLength: 200 },
  ],
  states: [{ name: 'name', label: 'Name', maxLength: 100 }, { name: 'stateCode', label: 'State code', hint: 'Code used by your data source', maxLength: 20 },
    { name: 'isoCode', label: 'ISO 3166-2 code', hint: 'For example IN-GJ', maxLength: 6 }],
  cities: [{ name: 'name', label: 'Name', maxLength: 100 }, { name: 'cityCode', label: 'City code', maxLength: 20 },
    { name: 'latitude', label: 'Latitude', type: 'number' }, { name: 'longitude', label: 'Longitude', type: 'number' }],
  'postal-codes': [{ name: 'postalCode', label: 'Postal code', hint: 'Kept exactly as typed, including leading zeros', maxLength: 20 },
    { name: 'areaName', label: 'Area or post office', maxLength: 120 }, { name: 'locality', label: 'Locality', maxLength: 120 },
    { name: 'latitude', label: 'Latitude', type: 'number' }, { name: 'longitude', label: 'Longitude', type: 'number' }],
};

function Editor({ kind, item, close }: { kind: Kind; item?: Item; close: () => void }) {
  const record = item as Record<string, unknown> | undefined;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields[kind].map(field =>
    [field.name, record?.[field.name] === null || record?.[field.name] === undefined ? '' : String(record[field.name])])));
  const [parents, setParents] = useState({ countryId: (record?.countryId as string) ?? '', stateId: (record?.stateId as string) ?? '', cityId: (record?.cityId as string) ?? '' });
  const saveRecord = useMutation({
    mutationFn: (body: Record<string, unknown>) => request<Item>(base + '/' + kind + (item ? '/' + item.id : ''), { method: item ? 'PATCH' : 'POST', data: body }),
    onSuccess: async () => { toast.success((item ? 'Saved ' : 'Added ') + singular[kind] + '.'); await queryClient.invalidateQueries({ queryKey: ['locations'] }); close(); },
    onError: error => toast.error(errorMessage(error)),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, unknown> = {};
    for (const field of fields[kind]) {
      if (field.create && item) continue;
      const value = values[field.name]?.trim() ?? '';
      if (!value) continue;
      body[field.name] = field.type === 'number' ? Number(value) : field.name === 'hasPostalCodes' ? value === 'true' : value;
    }
    if (!item && kind === 'states') body.countryId = parents.countryId;
    if (!item && kind === 'cities') body.stateId = parents.stateId;
    if (!item && kind === 'postal-codes') { body.countryId = parents.countryId; if (parents.stateId) body.stateId = parents.stateId; }
    if (kind === 'postal-codes' && parents.cityId && parents.cityId !== record?.cityId) body.cityId = parents.cityId;
    saveRecord.mutate(body);
  }
  const needsParent = !item && ((kind === 'states' && !parents.countryId) || (kind === 'cities' && !parents.stateId) || (kind === 'postal-codes' && !parents.countryId));
  return <Drawer title={(item ? 'Edit ' : 'Add ') + singular[kind]} subtitle={item ? 'Saving marks this record verified, so imports will not overwrite it.' : undefined}
    icon={item ? <Pencil size={20} /> : <Plus size={20} />} close={close}>
    <form className="action-fields" onSubmit={submit}>
      {kind !== 'countries' && !item && <PlaceSelect kind="countries" label="Country" required value={parents.countryId} onChange={id => setParents({ countryId: id, stateId: '', cityId: '' })} />}
      {(kind === 'cities' || kind === 'postal-codes') && !item && <PlaceSelect kind="states" label="State" required={kind === 'cities'} value={parents.stateId}
        parent={{ key: 'countryId', id: parents.countryId }} onChange={id => setParents(current => ({ ...current, stateId: id, cityId: '' }))} />}
      {kind === 'postal-codes' && <PlaceSelect kind="cities" label="City" value={parents.cityId} parent={{ key: 'stateId', id: parents.stateId }}
        onChange={id => setParents(current => ({ ...current, cityId: id }))} />}
      {fields[kind].filter(field => !(field.create && item)).map(field => <div className="action-field" key={field.name}>
        <label htmlFor={'field-' + field.name}>{field.label}</label>
        {field.type === 'select' ? <select id={'field-' + field.name} value={values[field.name]} onChange={event => setValues({ ...values, [field.name]: event.target.value })}>
          {field.options!.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          : <input id={'field-' + field.name} type={field.type === 'number' ? 'number' : 'text'} step="any" maxLength={field.maxLength} value={values[field.name]}
            required={['name', 'iso2', 'iso3', 'postalCode', 'areaName'].includes(field.name) && !item}
            onChange={event => setValues({ ...values, [field.name]: event.target.value })} />}
        {field.hint && <small>{field.hint}</small>}
      </div>)}
      <div className="setup-actions"><Button variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={saveRecord.isPending || needsParent}>{saveRecord.isPending ? 'Saving…' : item ? 'Save changes' : 'Add ' + singular[kind]}</Button></div>
    </form>
  </Drawer>;
}

function CountsList({ counts, dryRun }: { counts: Partial<Counts>; dryRun: boolean }) {
  const rows: [string, number | undefined][] = [['Rows read', counts.read], [dryRun ? 'Would add' : 'Added', counts.inserted], [dryRun ? 'Would update' : 'Updated', counts.updated],
    ['Unchanged', counts.unchanged], ['Kept (verified by an administrator)', counts.skippedVerified], ['Duplicates in file', counts.duplicates],
    ['Rejected', counts.rejected], ['Postal codes without a matching city', counts.withoutCity]];
  return <dl className="lead-fields location-counts">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value!.toLocaleString()}</dd></div>)}</dl>;
}
function RejectedTable({ rows }: { rows: Rejected[] }) {
  return rows.length ? <div className="setup-table location-errors"><table><thead><tr><th scope="col">Line</th><th scope="col">Problem</th><th scope="col">Value</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.line + row.code + (row.value ?? '')}><td>{row.line}</td><td><strong>{row.code}</strong><small className="request-sub">{row.message}</small></td><td>{row.value ?? '—'}</td></tr>)}</tbody>
  </table></div> : null;
}

function ImportDialog({ kind, close }: { kind: Kind; close: () => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [sourceVersion, setSourceVersion] = useState('');
  const [overwriteVerified, setOverwrite] = useState(false);
  const [checked, setChecked] = useState<ImportResult | null>(null);
  const [applied, setApplied] = useState<ImportResult | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => request<ImportResult>(base + '/imports', { method: 'POST', timeout: 120000, data: {
      kind, csv: file!.text, dryRun, overwriteVerified, fileName: file!.name, sourceName: sourceName.trim() || undefined, sourceVersion: sourceVersion.trim() || undefined } }),
    onSuccess: async (result, dryRun) => {
      if (dryRun) setChecked(result); else { setApplied(result); toast.success('Import finished.'); }
      await queryClient.invalidateQueries({ queryKey: ['locations'] });
    },
    onError: error => toast.error(errorMessage(error)),
  });
  async function choose(list: FileList | null) {
    const chosen = list?.[0];
    setChecked(null); setApplied(null);
    if (!chosen) { setFile(null); return; }
    if (chosen.size > 2_400_000) { toast.error('Files over 2.4 MB must be imported with the command-line importer (see the location master guide).'); return; }
    setFile({ name: chosen.name, text: await chosen.text() });
  }
  const template = () => save(new Blob([templates[kind].join(',') + '\n'], { type: 'text/csv' }), 'myegate-' + kind + '-template.csv');
  const result = applied ?? checked;
  return <Drawer title={'Import ' + kind.replace('-', ' ')} subtitle="Check the file first. Nothing is saved until you import." icon={<FileUp size={20} />} close={close}>
    <div className="action-fields">
      <p className="muted">Columns: <code>{templates[kind].join(', ')}</code>. <button type="button" className="link-button" onClick={template}>Download template</button>.
        {kind !== 'countries' && ' "country" is the ISO alpha-2 code; "state" a state code or name. Import parent levels first.'}</p>
      <div className="action-field"><label htmlFor="location-file">CSV file (UTF-8)</label>
        <input id="location-file" type="file" accept=".csv,text/csv" onChange={event => { void choose(event.target.files); }} /></div>
      <div className="action-field"><label htmlFor="location-source">Data source</label>
        <input id="location-source" maxLength={120} placeholder="For example India Post, All India Pincode Directory" value={sourceName} onChange={event => setSourceName(event.target.value)} /></div>
      <div className="action-field"><label htmlFor="location-version">Source version or date</label>
        <input id="location-version" maxLength={60} placeholder="For example 2026-12-01" value={sourceVersion} onChange={event => setSourceVersion(event.target.value)} /></div>
      <label className="request-check"><input type="checkbox" checked={overwriteVerified} onChange={event => { setOverwrite(event.target.checked); setChecked(null); }} />
        <span>Also update records an administrator verified. Leave off unless this file is known to be more accurate.</span></label>
      {result && <section aria-live="polite"><h3 className="request-heading">{applied ? 'Import result' : 'Check result (nothing saved yet)'}</h3>
        {result.failure && <p role="alert">{result.failure}</p>}
        <CountsList counts={result.counts} dryRun={!applied} />
        {result.rejectedRows.length > 0 && <><p className="muted">Rejected rows are skipped; the rest can still be imported.</p><RejectedTable rows={result.rejectedRows} /></>}
      </section>}
      <div className="setup-actions"><Button variant="outline" onClick={close}>{applied ? 'Close' : 'Cancel'}</Button>
        {!applied && <Button variant="outline" disabled={!file || run.isPending} onClick={() => run.mutate(true)}>{run.isPending && !checked ? 'Checking…' : 'Check file'}</Button>}
        {!applied && <Button disabled={!checked || run.isPending || checked.status !== 'COMPLETED'} onClick={() => run.mutate(false)}>{run.isPending && checked ? 'Importing…' : 'Import'}</Button>}
      </div>
    </div>
  </Drawer>;
}

function Imports() {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['locations', 'imports', page], queryFn: ({ signal }) => request<Page<ImportRun>>(base + '/imports', { signal, params: { page, limit: 25 } }) });
  return <section className="panel setup-section" aria-label="Import history">
    <p className="muted">Every import and every check is recorded with its source, counts and rejected rows. Large datasets are imported with
      <code> npm run locations:import</code> on the server; those runs appear here too.</p>
    {list.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading imports" /> :
      list.isError ? <p role="alert">{errorMessage(list.error)}</p> :
      list.data.items.length ? <div className="setup-table"><table>
        <thead><tr>{['Started', 'Data', 'Source', 'Result', 'Status', ''].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{list.data.items.map(row => <tr key={row.id}>
          <td>{when(row.startedAt)}<small className="request-sub">{row.fileName ?? row.provider}</small></td>
          <td>{row.kind.replace('-', ' ')}{row.dryRun && <small className="request-sub">Check only</small>}</td>
          <td>{row.sourceName}{row.sourceVersion && <small className="request-sub">{row.sourceVersion}</small>}</td>
          <td>{(row.counts.inserted ?? 0).toLocaleString()} new · {(row.counts.updated ?? 0).toLocaleString()} updated
            {row.counts.rejected ? <small className="request-sub">{row.counts.rejected.toLocaleString()} rejected</small> : null}</td>
          <td><span className={'lead-status ' + (row.status === 'COMPLETED' ? 'lead-status-success' : row.status === 'FAILED' ? 'lead-status-warning' : 'lead-status-info')}>{row.status.toLowerCase()}</span></td>
          <td><Button variant="outline" onClick={() => setSelected(row.id)}>Details</Button></td>
        </tr>)}</tbody>
      </table></div> : <p className="empty-line">No imports yet.</p>}
    {list.data && list.data.pagination.total > list.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span>
      <Button variant="outline" disabled={!list.data.pagination.hasMore} onClick={() => setPage(page + 1)}>Next</Button></div>}
    {selected && <ImportDetail id={selected} close={() => setSelected(null)} />}
  </section>;
}

function ImportDetail({ id, close }: { id: string; close: () => void }) {
  const detail = useQuery({ queryKey: ['locations', 'imports', 'detail', id], queryFn: ({ signal }) => request<ImportRun & { rejectedRows: Rejected[]; license?: string }>(base + '/imports/' + id, { signal }) });
  const data = detail.data;
  return <Drawer title="Import details" subtitle={data ? data.kind.replace('-', ' ') + ' · ' + when(data.startedAt) : undefined} icon={<History size={20} />} close={close}>
    {detail.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading import" /> :
      detail.isError ? <p role="alert">{errorMessage(detail.error)}</p> : data && <div className="action-fields">
        <dl className="lead-fields"><div><dt>Source</dt><dd>{data.sourceName}{data.sourceVersion ? ' (' + data.sourceVersion + ')' : ''}</dd></div>
          <div><dt>File</dt><dd>{data.fileName ?? '—'}</dd></div><div><dt>Mode</dt><dd>{data.dryRun ? 'Check only, nothing saved' : 'Imported'}</dd></div>
          <div><dt>Finished</dt><dd>{when(data.finishedAt)}</dd></div></dl>
        {data.failure && <p role="alert">{data.failure}</p>}
        <CountsList counts={data.counts} dryRun={data.dryRun} />
        {data.rejectedRows.length > 0 && <><h3 className="request-heading">Rejected rows{data.rejectedRows.length >= 500 ? ' (first 500)' : ''}</h3><RejectedTable rows={data.rejectedRows} /></>}
      </div>}
  </Drawer>;
}

function Societies() {
  const [q, setQ] = useState('');
  const [linked, setLinked] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<SocietyRow | null>(null);
  const search = useDeferredValue(q.trim());
  const list = useQuery({ queryKey: ['locations', 'societies', search, linked, page],
    queryFn: ({ signal }) => request<Page<SocietyRow>>(base + '/societies', { signal, params: { q: search || undefined, linked: linked || undefined, page, limit: 25 } }) });
  return <section className="panel setup-section" aria-label="Society locations">
    <p className="muted">Link each society to the master so residents find it by country, state, city and postal code. Linking checks that the
      state, city and postal code belong together. Societies not linked yet are still found by their city and state names.</p>
    <div className="location-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search societies</span>
        <input type="search" value={q} maxLength={60} placeholder="Society name" onChange={event => { setQ(event.target.value); setPage(1); }} /></label>
      <div className="lead-pipeline" role="group" aria-label="Filter by link">
        {([['', 'All'], ['false', 'Not linked'], ['true', 'Linked']] as const).map(([value, label]) =>
          <button key={value} type="button" aria-pressed={linked === value} onClick={() => { setLinked(value); setPage(1); }}>{label}</button>)}
      </div>
    </div>
    {list.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading societies" /> :
      list.isError ? <p role="alert">{errorMessage(list.error)}</p> :
      list.data.items.length ? <div className="setup-table"><table>
        <thead><tr>{['Society', 'Address on record', 'Postal code', 'Master link', ''].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{list.data.items.map(row => <tr key={row.id}>
          <td><strong>{row.name}</strong><small className="request-sub">{row.societyCode} · {row.status.toLowerCase()}</small></td>
          <td>{[row.locality, row.city, row.state, row.country].filter(Boolean).join(', ') || <span className="lead-status lead-status-warning">Missing</span>}</td>
          <td className="postal-code">{row.postalCode ?? '—'}</td>
          <td>{row.linked ? <span className="lead-status lead-status-success">Linked</span> : <span className="lead-status lead-status-muted">Not linked</span>}</td>
          <td><Button variant="outline" onClick={() => setSelected(row)}><MapPin size={14} /> {row.linked ? 'Change' : 'Link location'}</Button></td>
        </tr>)}</tbody>
      </table></div> : <p className="empty-line">No societies match.</p>}
    {list.data && list.data.pagination.total > list.data.pagination.limit && <div className="setup-actions">
      <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span>
      <Button variant="outline" disabled={!list.data.pagination.hasMore} onClick={() => setPage(page + 1)}>Next</Button></div>}
    {selected && <LinkSociety society={selected} close={() => setSelected(null)} />}
  </section>;
}

function LinkSociety({ society, close }: { society: SocietyRow; close: () => void }) {
  const [place, setPlace] = useState({ countryId: society.countryId ?? '', stateId: society.stateId ?? '', cityId: society.cityId ?? '' });
  const [postalCodeId, setPostalCodeId] = useState(society.postalCodeId ?? '');
  const [postalCode, setPostalCode] = useState(society.postalCode ?? '');
  const [locality, setLocality] = useState(society.locality ?? '');
  const codes = useQuery({ queryKey: ['locations', 'options', 'postal-codes', place.cityId], enabled: Boolean(place.cityId),
    queryFn: ({ signal }) => request<Page<Postal>>(base + '/postal-codes', { signal, params: { cityId: place.cityId, status: 'active', limit: 100 } }) });
  const link = useMutation({
    mutationFn: () => request(base + '/societies/' + society.id, { method: 'PATCH', data: { ...place,
      ...(postalCodeId ? { postalCodeId } : postalCode.trim() ? { postalCode: postalCode.trim() } : {}), ...(locality.trim() ? { locality: locality.trim() } : {}) } }),
    onSuccess: async () => { toast.success(society.name + ' is linked.'); await queryClient.invalidateQueries({ queryKey: ['locations'] }); close(); },
    onError: error => toast.error(errorMessage(error)),
  });
  return <Drawer title="Society location" subtitle={society.name} icon={<MapPin size={20} />} close={close}>
    <form className="action-fields" onSubmit={event => { event.preventDefault(); link.mutate(); }}>
      <p className="muted">On record: {[society.city, society.state, society.country, society.postalCode].filter(Boolean).join(', ') || 'no address'}.</p>
      <PlaceSelect kind="countries" label="Country" required value={place.countryId} onChange={id => { setPlace({ countryId: id, stateId: '', cityId: '' }); setPostalCodeId(''); }} />
      <PlaceSelect kind="states" label="State" required value={place.stateId} parent={{ key: 'countryId', id: place.countryId }}
        onChange={id => { setPlace(current => ({ ...current, stateId: id, cityId: '' })); setPostalCodeId(''); }} />
      <PlaceSelect kind="cities" label="City" required value={place.cityId} parent={{ key: 'stateId', id: place.stateId }}
        onChange={id => { setPlace(current => ({ ...current, cityId: id })); setPostalCodeId(''); }} />
      <div className="action-field"><label htmlFor="link-postal">Postal code</label>
        <select id="link-postal" value={postalCodeId} disabled={!place.cityId} onChange={event => {
          setPostalCodeId(event.target.value);
          const chosen = codes.data?.items.find(item => item.id === event.target.value);
          if (chosen) { setPostalCode(chosen.postalCode); if (!locality) setLocality(chosen.areaName); }
        }}>
          <option value="">{codes.data?.items.length ? 'Type it below, or choose' : 'No codes for this city in the master — type it below'}</option>
          {codes.data?.items.map(item => <option key={item.id} value={item.id}>{item.postalCode} · {item.areaName}</option>)}
        </select>
        <input aria-label="Postal code (typed)" maxLength={20} placeholder="Postal code" value={postalCode} disabled={Boolean(postalCodeId)} onChange={event => setPostalCode(event.target.value)} />
        <small>A typed code is checked against the country's format and against the codes the master knows for this state and city.</small></div>
      <div className="action-field"><label htmlFor="link-locality">Locality</label>
        <input id="link-locality" maxLength={120} value={locality} onChange={event => setLocality(event.target.value)} /></div>
      <div className="setup-actions"><Button variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={!place.cityId || link.isPending}>{link.isPending ? 'Saving…' : 'Save location'}</Button></div>
    </form>
  </Drawer>;
}
