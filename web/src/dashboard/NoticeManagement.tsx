import { useMutation, useQuery } from '@tanstack/react-query';
import { Paperclip, Pin, Plus, Search, Trash2 } from 'lucide-react';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import { AvatarCell } from '../components/InitialAvatar';
import { localTime, roleLabel } from '../format';
import type { Society } from '../types';
import { allBlocks, Check, Drawer, Input, Listing, Pages, Pick, Status, toIso, toLocal, useList, useWrite, type Pagination } from './management';

/*
 * Notice board management. Reading needs notices:read; every change has its own permission (create, update, publish,
 * archive), which a Society Admin can give to a custom role. The API enforces all of them.
 */
type Attachment = { id: string; name: string; mime: string; bytes: number };
type Notice = { id: string; title: string; description: string; category: string | null; priority: string; isPinned: boolean; publishAt: string; expiryAt: string | null; attachments: Attachment[]; status: string; state: string;
  targetAudience: string; targetBlockIds: string[]; createdByRole: string | null; readCount: number };
type Stats = { audienceCount: number; readCount: number; unreadCount: number; readers: { name: string; flat: string; readAt: string }[] };

const base = '/admin/notices';
const categories = ['General', 'Maintenance', 'Meeting', 'Festival / Event', 'Emergency', 'Water / Electricity', 'Security', 'Billing', 'Other'];
const audiences = [['ALL_RESIDENTS', 'All residents'], ['OWNERS_ONLY', 'Owners only'], ['TENANTS_ONLY', 'Tenants only'], ['SELECTED_BLOCKS', 'Selected blocks']] as const;
const states = [['', 'All except archived'], ['DRAFT', 'Drafts'], ['SCHEDULED', 'Scheduled'], ['PUBLISHED', 'Published'], ['EXPIRED', 'Expired'], ['UNPUBLISHED', 'Unpublished'], ['ARCHIVED', 'Archived']] as const;
const priorities = [['NORMAL', 'Normal'], ['IMPORTANT', 'Important'], ['URGENT', 'Urgent']] as const;
const MAX_FILE = 2 * 1024 * 1024;

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(new Error(file.name + ' could not be read.'));
  reader.readAsDataURL(file);
});

export function NoticeManagement({ society }: { society: Society }) {
  const can = (action: string) => society.permissions.includes('notices:' + action);
  const [filters, setFilters] = useState({ status: '', category: '', priority: '' });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Notice | 'new'>();
  const [viewing, setViewing] = useState<string>();
  const q = useDeferredValue(search.trim());
  const key = ['society', society.id, 'notices-admin'];
  const list = useList<{ items: Notice[]; pagination: Pagination }>(key, base, { ...filters, search: q, page, limit: 20 });
  const write = useWrite(key);
  const filter = (name: keyof typeof filters) => (value: string) => { setFilters(current => ({ ...current, [name]: value })); setPage(1); };
  /** A scheduled notice is already published, only later: showing it now is a change of its time. */
  const showNow = (notice: Notice) => {
    if (!window.confirm('Publish “' + notice.title + '” to residents now?')) return;
    write.mutate(notice.state === 'SCHEDULED' ? { path: base + '/' + notice.id, method: 'PATCH', data: { publishAt: null }, message: 'Notice published.' }
      : { path: base + '/' + notice.id + '/publish', data: new Date(notice.publishAt) > new Date() ? { publishAt: new Date(Date.now() - 300_000).toISOString() } : {}, message: 'Notice published.' });
  };
  const act = (notice: Notice, step: string, message: string, question?: string) => { if (!question || window.confirm(question)) write.mutate({ path: base + '/' + notice.id + '/' + step, message }); };

  return <section className="manage" aria-label="Notices">
    <div className="panel service-toolbar">
      <label className="request-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Search notices</span><input type="search" maxLength={60} placeholder="Search notices" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
      <Pick label="Status" value={filters.status} onChange={filter('status')} options={states} />
      <Pick label="Category" value={filters.category} onChange={filter('category')} options={[['', 'All categories'], ...categories.map(name => [name, name] as const)]} />
      <Pick label="Priority" value={filters.priority} onChange={filter('priority')} options={[['', 'Any priority'], ...priorities]} />
      {can('create') && <Button className="service-add" onClick={() => setEditing('new')}><Plus size={17} />New notice</Button>}
    </div>
    <Listing result={list} empty={list.data && !list.data.items.length ? 'No notices match. Create one to reach your residents.' : undefined}>
      <div className="panel manage-table"><table><thead><tr><th>Notice</th><th>Status</th><th>Audience</th><th>Shown</th><th>Read</th><th>Actions</th></tr></thead>
        <tbody>{list.data?.items.map(notice => <tr key={notice.id}>
          <td><AvatarCell name={notice.title} single><button type="button" className="text-button" onClick={() => setViewing(notice.id)}>{notice.title}</button>
            <div className="manage-marks">{notice.isPinned && <Pin size={14} aria-label="Pinned" />}{notice.priority !== 'NORMAL' && <Status value={notice.priority} />}<small>{notice.category}</small>
              {notice.attachments.length > 0 && <small><Paperclip size={12} aria-hidden="true" /> {notice.attachments.length}</small>}</div></AvatarCell></td>
          <td><Status value={notice.state} /></td>
          <td>{audiences.find(([value]) => value === notice.targetAudience)?.[1]}</td>
          <td>{localTime(notice.publishAt, society.timezone)}{notice.expiryAt && <small>until {localTime(notice.expiryAt, society.timezone)}</small>}</td>
          <td>{notice.readCount}</td>
          <td><div className="manage-actions">
            {can('update') && notice.status !== 'ARCHIVED' && <><Button variant="outline" onClick={() => setEditing(notice)}>Edit</Button>
              <Button variant="outline" disabled={write.isPending} onClick={() => write.mutate({ path: base + '/' + notice.id, method: 'PATCH', data: { isPinned: !notice.isPinned }, message: notice.isPinned ? 'Notice unpinned.' : 'Notice pinned.' })}>{notice.isPinned ? 'Unpin' : 'Pin'}</Button></>}
            {can('publish') && (['DRAFT', 'UNPUBLISHED'].includes(notice.state) || (notice.state === 'SCHEDULED' && can('update'))) && <Button disabled={write.isPending} onClick={() => showNow(notice)}>Publish now</Button>}
            {can('publish') && notice.status === 'PUBLISHED' && <Button variant="outline" disabled={write.isPending} onClick={() => act(notice, 'unpublish', 'Notice unpublished.', 'Hide “' + notice.title + '” from residents?')}>Unpublish</Button>}
            {can('archive') && notice.status !== 'ARCHIVED' && <Button variant="ghost" disabled={write.isPending} onClick={() => act(notice, 'archive', 'Notice archived.', 'Archive “' + notice.title + '”? Residents will no longer see it. Its read records are kept.')}>Archive</Button>}
          </div></td>
        </tr>)}</tbody></table></div>
    </Listing>
    <Pages pagination={list.data?.pagination} onPage={setPage} />
    {editing && <NoticeForm society={society} listKey={key} notice={editing === 'new' ? null : editing} canPublish={can('publish')} canAttach={can('update')} onClose={() => setEditing(undefined)} />}
    {viewing && <NoticeDetails society={society} listKey={key} id={viewing} canEdit={can('update')} onClose={() => setViewing(undefined)} />}
  </section>;
}

function NoticeForm({ society, listKey, notice, canPublish, canAttach, onClose }: { society: Society; listKey: readonly unknown[]; notice: Notice | null; canPublish: boolean; canAttach: boolean; onClose: () => void }) {
  const live = notice?.status === 'PUBLISHED';
  const planned = notice && notice.status !== 'ARCHIVED' && new Date(notice.publishAt) > new Date() ? toLocal(notice.publishAt) : '';
  const [values, setValues] = useState({ title: notice?.title ?? '', description: notice?.description ?? '', category: notice?.category ?? 'General', priority: notice?.priority ?? 'NORMAL', targetAudience: notice?.targetAudience ?? 'ALL_RESIDENTS',
    publishAt: planned, expiryAt: toLocal(notice?.expiryAt ?? null) });
  const [blockIds, setBlockIds] = useState<string[]>(notice?.targetBlockIds ?? []);
  const [pinned, setPinned] = useState(notice?.isPinned ?? false);
  const [files, setFiles] = useState<File[]>([]);
  const blocks = useQuery({ queryKey: [...listKey, 'blocks'], enabled: values.targetAudience === 'SELECTED_BLOCKS', queryFn: ({ signal }) => allBlocks(signal) });
  const set = (name: keyof typeof values) => (event: { target: { value: string } }) => setValues(current => ({ ...current, [name]: event.target.value }));
  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      const { publishAt, expiryAt, ...rest } = values;
      const schedule = toIso(publishAt);
      const data = { ...rest, title: rest.title.trim(), description: rest.description.trim(), isPinned: pinned, targetBlockIds: values.targetAudience === 'SELECTED_BLOCKS' ? blockIds : [] };
      // Times left alone are not sent, so an old notice can still be corrected after it expired.
      const times = { ...(publishAt !== planned && { publishAt: schedule }), ...(expiryAt !== toLocal(notice?.expiryAt ?? null) && { expiryAt: toIso(expiryAt) }) };
      let saved = notice
        ? await request<Notice>(base + '/' + notice.id, { method: 'PATCH', data: { ...data, ...times } })
        : await request<Notice>(base, { method: 'POST', data: { ...data, ...times, status: 'DRAFT' } });
      // Attachments go up before publishing, so residents never see the notice without them.
      for (const file of files) saved = await request<Notice>(base + '/' + saved.id + '/attachments', { method: 'POST', data: { name: file.name.replace(/[^\w .()-]+/g, '_').slice(-120), content: await readBase64(file) } });
      if (publish) saved = await request<Notice>(base + '/' + saved.id + '/publish', { method: 'POST', data: schedule ? { publishAt: schedule } : {} });
      return saved;
    },
    onSuccess: async saved => {
      toast.success(saved.state === 'SCHEDULED' ? 'Notice scheduled.' : saved.state === 'PUBLISHED' ? 'Notice published.' : 'Notice saved.');
      await queryClient.invalidateQueries({ queryKey: listKey });
      onClose();
    },
    // A new notice may already be saved as a draft when a later step fails: show it in the list.
    onError: async error => { toast.error(errorMessage(error) + (notice ? '' : ' If a draft was saved, it is in the list.')); await queryClient.invalidateQueries({ queryKey: listKey }); if (!notice) onClose(); },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const publish = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'publish';
    const schedule = values.publishAt ? new Date(values.publishAt) : null;
    const problem = !values.title.trim() ? 'Enter a title.' : !values.description.trim() ? 'Enter the message.' : values.targetAudience === 'SELECTED_BLOCKS' && !blockIds.length ? 'Select at least one block.'
      : values.expiryAt && new Date(values.expiryAt) <= (schedule ?? new Date()) ? 'The expiry must be after the publish time.' : files.some(file => file.size > MAX_FILE) ? 'Each attachment can be at most 2 MB.'
        : files.length + (notice?.attachments.length ?? 0) > 5 ? 'A notice can have at most 5 attachments.' : '';
    if (problem) toast.error(problem); else save.mutate(publish);
  }
  return <Drawer title={notice ? 'Edit notice' : 'New notice'} subtitle={society.name} onClose={onClose}><form noValidate onSubmit={submit}><fieldset className="action-fields" disabled={save.isPending}>
    <Input label="Title">{id => <input id={id} maxLength={150} value={values.title} onChange={set('title')} />}</Input>
    <Input label="Message">{id => <textarea id={id} rows={7} maxLength={5000} value={values.description} onChange={set('description')} />}</Input>
    <div className="action-row"><Input label="Category">{id => <select id={id} value={values.category} onChange={set('category')}>{[...new Set([...categories, values.category])].map(name => <option key={name}>{name}</option>)}</select>}</Input>
      <Input label="Priority">{id => <select id={id} value={values.priority} onChange={set('priority')}>{priorities.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Input></div>
    <Input label="Audience">{id => <select id={id} value={values.targetAudience} onChange={set('targetAudience')}>{audiences.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</Input>
    {values.targetAudience === 'SELECTED_BLOCKS' && (blocks.isError ? <small className="field-error" role="alert">{errorMessage(blocks.error)}</small> : !blocks.data ? <small role="status">Loading blocks…</small>
      : <div className="request-choice service-blocks" role="group" aria-label="Blocks">{blocks.data.filter(block => block.status === 'ACTIVE' || blockIds.includes(block._id)).map(block => <label key={block._id}>
        <input type="checkbox" checked={blockIds.includes(block._id)} onChange={event => setBlockIds(event.target.checked ? [...blockIds, block._id] : blockIds.filter(item => item !== block._id))} />{block.blockName}</label>)}</div>)}
    <div className="action-row"><Input label="Publish at (optional)" hint="Empty: as soon as you publish">{id => <input id={id} type="datetime-local" value={values.publishAt} onChange={set('publishAt')} />}</Input>
      <Input label="Expires (optional)">{id => <input id={id} type="datetime-local" value={values.expiryAt} onChange={set('expiryAt')} />}</Input></div>
    <Check label="Pin to the top" checked={pinned} onChange={setPinned} />
    {canAttach && <Input label="Attachments (optional)" hint="PDF, JPEG, PNG or WebP. Up to 5 files of 2 MB.">{id => <input id={id} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={event => setFiles([...event.target.files ?? []])} />}</Input>}
    <div className="action-foot"><Button variant="outline" onClick={onClose}>Cancel</Button>
      <Button type="submit" variant={live || !canPublish ? undefined : 'outline'}>{save.isPending ? 'Saving…' : live ? 'Save changes' : 'Save draft'}</Button>
      {canPublish && !live && <Button type="submit" value="publish">{values.publishAt ? 'Schedule' : 'Publish now'}</Button>}</div>
  </fieldset></form></Drawer>;
}

function NoticeDetails({ society, listKey, id, canEdit, onClose }: { society: Society; listKey: readonly unknown[]; id: string; canEdit: boolean; onClose: () => void }) {
  const notice = useList<Notice>(listKey, base + '/' + id);
  const stats = useList<Stats>(listKey, base + '/' + id + '/read-stats');
  const write = useWrite(listKey);
  const open = useMutation({
    mutationFn: (file: Attachment) => request<{ name: string; mime: string; content: string }>(base + '/' + id + '/attachments/' + file.id),
    onSuccess: file => {
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.content), char => char.charCodeAt(0))], { type: file.mime }));
      Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onError: error => toast.error(errorMessage(error)),
  });
  const row = notice.data;
  return <Drawer title={row?.title ?? 'Notice'} subtitle={society.name} onClose={onClose}><div className="manage-body">
    {notice.isError ? <p role="alert">{errorMessage(notice.error)}</p> : !row ? <p role="status">Loading…</p> : <>
      <div className="manage-marks"><Status value={row.state} />{row.priority !== 'NORMAL' && <Status value={row.priority} />}<small>{row.category}</small></div>
      <p className="manage-text">{row.description}</p>
      <dl className="manage-facts"><dt>Created by</dt><dd>{row.createdByRole ? roleLabel(row.createdByRole) : '—'}</dd><dt>Shown from</dt><dd>{localTime(row.publishAt, society.timezone)}</dd><dt>Expires</dt><dd>{row.expiryAt ? localTime(row.expiryAt, society.timezone) : 'Never'}</dd></dl>
      <h3>Attachments</h3>
      {row.attachments.length ? <ul className="manage-list">{row.attachments.map(file => <li key={file.id}><button type="button" className="text-button" disabled={open.isPending} onClick={() => open.mutate(file)}>{file.name}</button><small>{Math.ceil(file.bytes / 1024)} KB</small>
        {canEdit && <Button variant="ghost" aria-label={'Remove ' + file.name} disabled={write.isPending} onClick={() => { if (window.confirm('Remove ' + file.name + '?')) write.mutate({ path: base + '/' + id + '/attachments/' + file.id, method: 'DELETE', message: 'Attachment removed.' }); }}><Trash2 size={15} /></Button>}</li>)}</ul> : <p className="muted">None</p>}
      <h3>Read statistics</h3>
      {stats.data ? <><dl className="manage-facts"><dt>Residents addressed</dt><dd>{stats.data.audienceCount}</dd><dt>Read</dt><dd>{stats.data.readCount}</dd><dt>Not read</dt><dd>{stats.data.unreadCount}</dd></dl>
        <ul className="manage-list">{stats.data.readers.map((reader, index) => <li key={index}><span>{reader.name} · {reader.flat}</span><small>{localTime(reader.readAt, society.timezone)}</small></li>)}</ul></> : stats.isError ? <p role="alert">{errorMessage(stats.error)}</p> : <p role="status">Loading…</p>}
    </>}
  </div></Drawer>;
}
