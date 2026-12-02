import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertCircle, ChevronRight, History, Settings2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from './ui/button';
import './platform-settings.css';

type Value = string | number | boolean;
type Field = { key: string; label: string; kind: string; choices?: string[]; defaultValue: Value };
type Category = { category: string; label: string; description: string; fields: Field[] };
type Snapshot = Category & { values: Record<string, Value>; version: number; updatedAt?: string; updatedBy?: string };
type Entry = { _id: string; version: number; reason: string; requestId: string; updatedAt: string; updatedBy: string; updatedByName?: string;
  changes: Record<string, { before: Value; after: Value }> };
const path = '/platform-settings';
const api = import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:5001/api/v1';
const assetUrl = (value: Value) => new URL(String(value), new URL(api, window.location.origin)).href;
const reasonSchema = z.object({ reason: z.string().trim().min(5, 'Enter a change reason of at least five characters.').max(500) });
const format = (value: Value) => typeof value === 'boolean' ? value ? 'On' : 'Off' : String(value || (value === 0 ? '0' : 'Empty'));

function Editor({ snapshot, filter, onDirty, onRefresh }: {
  snapshot: Snapshot; filter: string; onDirty: (dirty: boolean) => void; onRefresh: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(snapshot.values);
  const [failure, setFailure] = useState('');
  const { register, handleSubmit, getValues, trigger, reset, formState: { errors } } = useForm<z.infer<typeof reasonSchema>>({
    resolver: zodResolver(reasonSchema), defaultValues: { reason: '' },
  });
  const dirty = Object.keys(draft).some(key => draft[key] !== snapshot.values[key]);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const change = (key: string, value: Value) => setDraft(previous => ({ ...previous, [key]: value }));
  const action = useMutation({
    mutationFn: ({ endpoint, data }: { endpoint?: string; data: object }) => request(path + (endpoint ?? '/category/' + snapshot.category),
      { method: endpoint ? 'POST' : 'PATCH', data }),
    onSuccess: async () => { setFailure(''); setDraft(snapshot.values); reset(); await onRefresh(); toast.success('Platform settings saved.'); },
    onError: cause => setFailure(errorMessage(cause)),
  });
  const upload = useMutation({
    mutationFn: async ({ file }: { file: File; key: string }) => {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
        throw new Error('Choose a PNG, JPEG or WebP image up to 2 MB.');
      }
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Image could not be read.'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.readAsDataURL(file);
      });
      return request<{ url: string }>(path + '/branding/upload', { method: 'POST', data: { mime: file.type, data } });
    },
    onSuccess: (result, input) => { setFailure(''); change(input.key, result.url); },
    onError: error => setFailure(error instanceof Error && !('response' in error) ? error.message : errorMessage(error)),
  });
  const busy = action.isPending || upload.isPending;
  const visible = snapshot.fields.filter(field => !filter || (snapshot.label + ' ' + field.label).toLowerCase().includes(filter));
  async function restore(targetVersion?: number) {
    if (busy || !await trigger('reason', { shouldFocus: true })) return;
    if (!window.confirm(targetVersion === undefined ? 'Replace this category with its platform defaults?' : 'Restore this earlier settings version?')) return;
    action.mutate({ endpoint: targetVersion === undefined ? '/reset-category' : '/rollback', data: {
      category: snapshot.category, version: snapshot.version, reason: getValues('reason').trim(), targetVersion,
    } });
  }
  const [historyPage, setHistoryPage] = useState(1);
  const [historyKey, setHistoryKey] = useState('');
  const historyPath = path + '/history' + (historyKey ? '/' + snapshot.category + '.' + historyKey : '');
  const history = useQuery({ queryKey: ['platform-settings', 'history', snapshot.category, historyKey, historyPage],
    queryFn: ({ signal }) => request<{ items: Entry[]; total: number; page: number; limit: number }>(historyPath,
      { signal, params: { category: snapshot.category, page: historyPage } }) });
  return <div className="dashboard-flow">
    <form className="panel platform-config-card" onSubmit={handleSubmit(({ reason }) => action.mutate({
      data: { version: snapshot.version, reason, values: draft },
    }))}>
      <header className="platform-config-title"><div><h2>{snapshot.label}</h2><p>{snapshot.description}</p></div>
        <span className={'status-badge ' + (dirty ? 'amber' : 'green')}>{dirty ? 'Unsaved changes' : snapshot.version ? 'Configured' : 'Defaults'}</span></header>
      <dl className="platform-config-meta"><div><dt>Version</dt><dd>{snapshot.version}</dd></div>
        <div><dt>Last updated</dt><dd>{snapshot.updatedAt ? new Date(snapshot.updatedAt).toLocaleString() : '—'}</dd></div>
        <div><dt>Updated by</dt><dd>{snapshot.updatedBy ?? 'Platform defaults'}</dd></div></dl>
      {!visible.length && <p role="status">No settings match your search in this category.</p>}
      <fieldset className="platform-config-fields" disabled={busy}>{visible.map(field => {
        const value = draft[field.key] ?? field.defaultValue;
        if (field.kind === 'toggle') return <label className="platform-config-toggle" key={field.key}>
          <span>{field.label}</span><input type="checkbox" role="switch" checked={Boolean(value)}
            onChange={event => change(field.key, event.target.checked)} /></label>;
        if (field.kind === 'image') return <div className="platform-config-image" key={field.key}>
          <label>{field.label}<input type="text" value={String(value)} onChange={event => change(field.key, event.target.value)} placeholder="Public HTTPS image URL" /></label>
          {typeof value === 'string' && (/^\/api\/v1\/public\/branding\/assets\/[a-f\d]{24}$/.test(value) ||
            (value === snapshot.values[field.key] && value.startsWith('https://'))) &&
            <img src={assetUrl(value)} alt={field.label + ' preview'} referrerPolicy="no-referrer" />}
          <label>Upload {field.label.toLowerCase()}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) upload.mutate({ file, key: field.key });
            event.currentTarget.value = '';
          }} /></label>
          {value && <Button type="button" variant="outline" onClick={() => change(field.key, '')}>Clear image</Button>}
        </div>;
        return <label key={field.key}>{field.label}{field.kind === 'select'
          ? <select value={String(value)} onChange={event => change(field.key, event.target.value)}>{field.choices?.map(option => <option key={option}>{option}</option>)}</select>
          : field.kind === 'textarea' ? <textarea rows={3} value={String(value)} onChange={event => change(field.key, event.target.value)} />
            : <input type={field.kind} value={String(value)} onChange={event => change(field.key, field.kind === 'number'
              ? event.target.value === '' ? '' : Number(event.target.value) : event.target.value)} />}</label>;
      })}</fieldset>
      <div className="platform-config-save">
        <label>Change reason<input {...register('reason')} maxLength={500} aria-invalid={Boolean(errors.reason)} placeholder="Why are these settings changing?" /></label>
        {errors.reason && <p className="field-error" role="alert">{errors.reason.message}</p>}
        {failure && <p className="status-error" role="alert">{failure}</p>}
        <div className="setup-actions"><Button type="submit" disabled={busy || !dirty}>{action.isPending ? 'Saving…' : 'Save Changes'}</Button>
          <Button type="button" variant="outline" disabled={busy || !dirty} onClick={() => { setDraft(snapshot.values); setFailure(''); reset(); }}>Reset Changes</Button>
          <Button type="button" variant="ghost" disabled={busy || dirty || !snapshot.version} onClick={() => void restore()}>Restore platform defaults</Button></div>
      </div>
    </form>
    <section className="panel platform-config-card">
      <header className="platform-config-title"><div><h2><History size={18} /> Change history</h2><p>Compare saved revisions or restore an earlier version.</p></div></header>
      <label>Filter history by setting<select value={historyKey} onChange={event => { setHistoryKey(event.target.value); setHistoryPage(1); }}>
        <option value="">All settings</option>{snapshot.fields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
      </select></label>
      {history.isPending ? <p role="status">Loading history…</p> : history.isError ? <p role="alert">{errorMessage(history.error)}</p> :
        !history.data.items.length ? <p>No changes have been saved for this category.</p> :
          <div className="platform-history">{history.data.items.map(entry => <details key={entry._id}>
            <summary>Version {entry.version} · {entry.updatedByName ?? entry.updatedBy} · {new Date(entry.updatedAt).toLocaleString()}</summary>
            <p>{entry.reason}</p><small>Request {entry.requestId}</small>
            <dl>{Object.entries(entry.changes).map(([key, item]) => <div key={key}>
              <dt>{snapshot.fields.find(field => field.key === key)?.label ?? key}</dt><dd>{format(item.before)} → {format(item.after)}</dd>
            </div>)}</dl>
            {entry.version < snapshot.version && <Button type="button" variant="outline" disabled={busy || dirty} onClick={() => void restore(entry.version)}>Restore this version</Button>}
          </details>)}</div>}
      {history.data && history.data.total > history.data.limit && <div className="setup-actions">
        <Button variant="outline" disabled={historyPage <= 1} onClick={() => setHistoryPage(page => page - 1)}>Previous</Button>
        <Button variant="outline" disabled={historyPage * history.data.limit >= history.data.total} onClick={() => setHistoryPage(page => page + 1)}>Next</Button>
      </div>}
    </section>
  </div>;
}

export default function PlatformSettings() {
  const [category, setCategory] = useState('general');
  const [search, setSearch] = useState('');
  const [dirty, setDirty] = useState(false);
  const filter = search.trim().toLowerCase();
  const list = useQuery({ queryKey: ['platform-settings', 'categories'],
    queryFn: ({ signal }) => request<{ items: Category[] }>(path + '/categories', { signal }) });
  const config = useQuery({ queryKey: ['platform-settings', 'category', category],
    queryFn: ({ signal }) => request<Snapshot>(path + '/category/' + category, { signal }),
    refetchOnWindowFocus: false, refetchOnReconnect: false });
  const readiness = useQuery({ queryKey: ['platform-settings', 'readiness'], enabled: category === 'maintenance',
    queryFn: ({ signal }) => request<{ database: string; redis: string }>('/ready', { signal }) });
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function select(next: string) {
    if (next === category || (dirty && !window.confirm('Leave this category and discard unsaved changes?'))) return;
    setDirty(false);
    setCategory(next);
  }
  const categories = list.data?.items.filter(item => !filter || [item.label, ...item.fields.map(field => field.label)]
    .some(label => label.toLowerCase().includes(filter))) ?? [];
  return <div className="dashboard-flow platform-settings">
    <header className="workspace-heading"><h1>Platform Settings</h1><p>Manage global configuration, branding, and public product information.</p></header>
    <label className="platform-search">Search settings <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search categories or fields" /></label>
    {list.isError && <div role="alert" className="status-error"><AlertCircle size={16} /> {errorMessage(list.error)}</div>}
    <div className="platform-config-layout"><nav className="panel platform-category-nav" aria-label="Settings categories">
      {list.isPending ? <p role="status">Loading categories…</p> : categories.map(item => <button key={item.category} type="button"
        onClick={() => select(item.category)} aria-current={item.category === category ? 'page' : undefined}>
        <Settings2 size={16} />{item.label}<ChevronRight size={14} /></button>)}
      {!list.isPending && !categories.length && <p>No matching categories.</p>}
    </nav>
    {config.isPending ? <div className="skeleton skeleton-banner" role="status" aria-label="Loading configuration" /> :
      config.isError ? <div className="panel"><p role="alert">{errorMessage(config.error)}</p><Button variant="outline" onClick={() => void config.refetch()}>Retry</Button></div> :
      <div className="dashboard-flow">
        {category === 'maintenance' && <section className="panel platform-config-card">
          <h2>Current readiness</h2>
          {readiness.isPending ? <p role="status">Checking MongoDB and Redis…</p> : readiness.isError ?
            <p role="alert">{errorMessage(readiness.error)}</p> :
            <p>API ready · MongoDB {readiness.data.database} · Redis {readiness.data.redis}</p>}
        </section>}
        <Editor key={category + ':' + config.data.version} snapshot={config.data} filter={filter} onDirty={setDirty}
          onRefresh={() => queryClient.invalidateQueries({ queryKey: ['platform-settings'] })} />
      </div>}
    </div>
  </div>;
}
