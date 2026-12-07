import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Bell, Building2, CalendarDays, Car, Dumbbell, History as HistoryIcon, Megaphone, ReceiptText, Settings2, ShieldCheck, SquareParking, UsersRound } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorCode, errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { localTime } from '../format';
import type { Society } from '../types';
import { display, grouped, isDirty, readDraft, toDraft, type Category, type Draft, type Field, type History, type Settings } from './fields';
import './settings.css';

const icons = { business: Building2, receipt: ReceiptText, people: UsersRound, car: Car, parking: SquareParking, fitness: Dumbbell, calendar: CalendarDays, notifications: Bell, megaphone: Megaphone, shield: ShieldCheck };
const base = '/admin/society-settings';
const leave = () => window.confirm('Discard your unsaved changes?');

/** Field names a refused save complains about, for example values.contactEmail. */
function refusedFields(error: unknown) {
  const details = (error as { response?: { data?: { error?: { details?: { path?: string }[] } } } }).response?.data?.error?.details;
  return Array.isArray(details) ? details.flatMap(item => item.path?.match(/^values\.(\w+)/)?.[1] ?? []) : [];
}

function FieldInput({ field, value, error, currency, onChange }: { field: Field; value: Draft[string] | undefined; error?: string; currency: string; onChange: (value: Draft[string]) => void }) {
  const id = useId();
  const help = field.locked ? 'Switched off by MyEgate for your society.' : field.help;
  const notes = <>{help && <small id={id + 'h'}>{help}</small>}{error && <small id={id + 'e'} className="field-error" role="alert">{error}</small>}</>;
  const common = { id, disabled: field.locked, 'aria-invalid': error ? true : undefined, 'aria-describedby': [help && id + 'h', error && id + 'e'].filter(Boolean).join(' ') || undefined };
  if (field.type === 'boolean') return <div className="settings-field wide"><label className="settings-switch" htmlFor={id}>
    <span><strong>{field.label}</strong>{notes}</span><input {...common} type="checkbox" role="switch" aria-label={field.label} checked={value === true} onChange={event => onChange(event.target.checked)} /></label></div>;
  if (field.type === 'choices') {
    const chosen = Array.isArray(value) ? value : [];
    return <fieldset className="settings-field wide"><legend>{field.label}</legend>{notes}<div className="settings-choices">{field.options?.map(([code, label]) => <label key={code}>
      <input type="checkbox" checked={chosen.includes(code)} disabled={field.locked} onChange={event => onChange(event.target.checked ? [...chosen, code] : chosen.filter(item => item !== code))} />{label}</label>)}</div></fieldset>;
  }
  const text = String(value ?? '');
  const area = field.type === 'multiline' || field.type === 'list';
  return <div className={'settings-field' + (area ? ' wide' : '')}><label htmlFor={id}>{field.label}</label>
    {field.type === 'select' ? <select {...common} value={text} onChange={event => onChange(event.target.value)}>{field.options?.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select>
      : area ? <textarea {...common} rows={4} value={text} onChange={event => onChange(event.target.value)} />
      : field.type === 'money' ? <div className="settings-money"><span>{currency}</span><input {...common} inputMode="decimal" value={text} onChange={event => onChange(event.target.value)} /></div>
      : <input {...common} type={field.type === 'date' ? 'date' : 'text'} inputMode={field.type === 'integer' ? 'numeric' : field.type === 'phone' ? 'tel' : field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : undefined}
        placeholder={field.type === 'integer' && field.optional ? 'Not set' : undefined} value={text} onChange={event => onChange(event.target.value)} />}
    {notes}</div>;
}

function ConfirmSave({ warnings, onSave, onClose }: { warnings: { label: string; text: string }[]; onSave: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="settings-dialog" aria-labelledby={id} onClose={onClose}>
    <h2 id={id}>Save these changes?</h2>
    <ul>{warnings.map(item => <li key={item.label}><strong>{item.label}</strong>{item.text}</li>)}</ul>
    <div><Button variant="outline" onClick={() => dialog.current?.close()}>Go back</Button><Button onClick={() => { dialog.current?.close(); onSave(); }}>Save changes</Button></div>
  </dialog>;
}

type FormProps = { category: Category; currency: string; society: Society; onDirty: (dirty: boolean) => void; onSaved: (category: Category) => Promise<void>; reload: () => void };
function CategoryForm({ category, currency, society, onDirty, onSaved, reload }: FormProps) {
  // The version being edited. A newer one read in the background replaces it only while nothing is being edited.
  const [read, setRead] = useState(category);
  const [seen, setSeen] = useState(category);
  const [draft, setDraft] = useState(() => toDraft(category));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ text: string; stale: boolean }>();
  const [warnings, setWarnings] = useState<{ label: string; text: string }[]>();
  const [saving, setSaving] = useState(false);
  const dirty = isDirty(read, draft);
  if (category !== seen && !dirty && !saving) { setSeen(category); setRead(category); setDraft(toDraft(category)); }

  useEffect(() => {
    if (!dirty) return;
    onDirty(true);
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    const link = (event: MouseEvent) => { if (event.target instanceof Element && event.target.closest('a[href]') && !leave()) { event.preventDefault(); event.stopPropagation(); } };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', link, true);
    return () => { onDirty(false); window.removeEventListener('beforeunload', unload); document.removeEventListener('click', link, true); };
  }, [dirty, onDirty]);

  function reset() { setDraft(toDraft(read)); setErrors({}); setProblem(undefined); }
  async function save() {
    setSaving(true);
    setProblem(undefined);
    try {
      const saved = await request<Category>(base + '/' + read.path, { method: 'PUT', data: { revision: read.revision, values: readDraft(read, draft).values } });
      setRead(saved);
      setDraft(toDraft(saved));
      toast.success(saved.title + ' settings saved.');
      await onSaved(saved);
    } catch (error) {
      const keys = refusedFields(error);
      setErrors(Object.fromEntries(keys.map(key => [key, 'Check this value.'])));
      const text = keys.length && errorMessage(error) === 'Invalid request' ? 'Some values were not accepted. Check the marked fields.' : errorMessage(error);
      setProblem({ text, stale: errorCode(error) === 'SETTINGS_CHANGED' });
      toast.error(text);
    } finally { setSaving(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || !dirty) return;
    const result = readDraft(read, draft);
    setErrors(result.errors);
    if (Object.keys(result.errors).length) { setProblem({ text: 'Correct the marked fields to save.', stale: false }); return; }
    setProblem(undefined);
    if (result.warnings.length) setWarnings(result.warnings); else void save();
  }
  function change(key: string, value: Draft[string]) {
    setDraft(current => ({ ...current, [key]: value }));
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([other]) => other !== key)));
  }
  return <form className="panel settings-form" noValidate onSubmit={submit} aria-label={read.title + ' settings'}>
    <header><h2>{read.title}</h2><p>{read.description}{read.updatedAt && ' · Last changed ' + localTime(read.updatedAt, society.timezone) + (read.updatedBy ? ' by ' + read.updatedBy : '')}</p></header>
    {problem && <div className="settings-alert" role="alert"><span>{problem.text}</span>{problem.stale && <Button variant="outline" onClick={() => { reset(); reload(); }}>Load the latest</Button>}</div>}
    <fieldset disabled={saving}>{grouped(read.fields).map((group, index) => <section className="settings-group" key={group.title ?? index}>{group.title && <h3>{group.title}</h3>}
      <div className="settings-inputs">{group.fields.map(field => <FieldInput key={field.key} field={field} currency={currency} value={draft[field.key]} error={errors[field.key]} onChange={value => change(field.key, value)} />)}</div></section>)}</fieldset>
    <footer className="settings-foot"><p className={dirty ? 'dirty' : undefined} role="status">{saving ? 'Saving…' : dirty ? 'You have unsaved changes' : 'No unsaved changes'}</p>
      <div><Button variant="outline" disabled={!dirty || saving} onClick={reset}>Cancel</Button><Button type="submit" disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save changes'}</Button></div></footer>
    {warnings && <ConfirmSave warnings={warnings} onClose={() => setWarnings(undefined)} onSave={() => void save()} />}
  </form>;
}

function ChangeHistory({ queryKey, currency, society }: { queryKey: unknown[]; currency: string; society: Society }) {
  const list = useInfiniteQuery({ queryKey: [...queryKey, 'history'], initialPageParam: 1, queryFn: ({ pageParam, signal }) => request<History>(base + '/history', { signal, params: { page: pageParam, limit: 20 } }),
    getNextPageParam: last => last.pagination.hasMore ? last.pagination.page + 1 : undefined });
  const items = list.data?.pages.flatMap(page => page.items) ?? [];
  return <section className="panel settings-form"><header><h2>Change history</h2><p>Visible to Society Admins only</p></header>
    {list.isPending ? <div className="settings-group" role="status" aria-label="Loading change history"><div className="skeleton" style={{ height: 180 }} /></div>
      : list.isError ? <div className="settings-empty"><strong>Could not load the history</strong><p role="alert">{errorMessage(list.error)}</p><Button variant="outline" onClick={() => void list.refetch()}>Retry</Button></div>
      : !items.length ? <div className="settings-empty"><HistoryIcon size={28} /><strong>No changes yet</strong><p>Saved changes will be listed here.</p></div>
      : <ol className="settings-history">{items.map(item => <li key={item.id}><strong>{item.title}</strong><br />
        <small>{item.updatedBy ?? 'Unknown'} · {item.source === 'ADMIN_WEB' ? 'Admin Web' : 'Resident App'} · {localTime(item.at, society.timezone)}</small>
        <dl>{item.changes.map(change => <div key={change.field}><dt>{change.label}</dt><dd><del>{display(change, change.from, currency)}</del> → {display(change, change.to, currency)}</dd></div>)}</dl></li>)}</ol>}
    {list.hasNextPage && <div className="settings-more"><Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading…' : 'Load more'}</Button></div>}
  </section>;
}

export default function SocietySettingsPage({ society, sessionId }: { society: Society; sessionId: string }) {
  const [params, setParams] = useSearchParams();
  const dirty = useRef(false);
  const [onDirty] = useState(() => (value: boolean) => { dirty.current = value; });
  const queryKey = ['society', sessionId, society.id, 'society-settings'];
  const settings = useQuery({ queryKey, queryFn: async ({ signal }) => {
    const data = await request<Settings>(base, { signal });
    // The server answers for the active society of the session. Never show it under another society's name.
    if (data.society.id !== society.id) { void queryClient.invalidateQueries({ queryKey: ['bootstrap'] }); throw new Error('Active society changed'); }
    return data;
  } });
  const heading = <div className="settings-top"><header className="workspace-heading"><h1>Society Settings</h1><p>These settings apply to {society.name} only.</p></header><span className="settings-chip"><ShieldCheck size={15} />Society Admin only</span></div>;
  if (settings.isPending) return <div className="settings-page">{heading}<div className="settings-body" role="status" aria-label="Loading society settings"><div className="skeleton" style={{ height: 420 }} /><div className="skeleton" style={{ height: 420 }} /></div></div>;
  if (!settings.data) return <div className="settings-page">{heading}<section className="panel settings-empty"><strong>Could not load the settings</strong><p role="alert">{errorMessage(settings.error)}</p><Button onClick={() => void settings.refetch()}>Retry</Button></section></div>;
  const { categories, currency } = settings.data;
  if (!categories.length) return <div className="settings-page">{heading}<section className="panel settings-empty"><Settings2 size={28} /><strong>No settings available</strong></section></div>;
  const tab = params.get('category');
  const category = categories.find(item => item.path === tab) ?? categories[0];
  const open = (path: string) => { if (path !== tab && (!dirty.current || leave())) setParams({ category: path }); };
  async function saved(next: Category) {
    queryClient.setQueryData<Settings>(queryKey, current => current && { ...current, categories: current.categories.map(item => item.key === next.key ? next : item) });
    // Other pages read these values too.
    await Promise.all(['society', 'setup', 'bootstrap'].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
  }
  return <div className="settings-page">{heading}<div className="settings-body">
    <nav className="panel settings-nav" aria-label="Settings categories">{categories.map(item => {
      const Icon = icons[item.icon as keyof typeof icons] ?? Settings2;
      return <button type="button" key={item.key} aria-current={tab !== 'history' && item === category ? 'page' : undefined} onClick={() => open(item.path)}><Icon size={19} /><span><strong>{item.title}</strong><small>{item.description}</small></span></button>;
    })}<hr /><button type="button" aria-current={tab === 'history' ? 'page' : undefined} onClick={() => open('history')}><HistoryIcon size={19} /><span><strong>Change history</strong><small>Who changed what, and when</small></span></button></nav>
    {tab === 'history' ? <ChangeHistory queryKey={queryKey} currency={currency} society={society} />
      : category && <CategoryForm key={category.key} category={category} currency={currency} society={society} onDirty={onDirty} onSaved={saved} reload={() => void settings.refetch()} />}
  </div></div>;
}
