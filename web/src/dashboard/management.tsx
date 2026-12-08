import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { errorMessage, queryClient, request } from '../api';
import { Button } from '../components/ui/button';
import './service-directory.css';
import './management.css';

/* Shared by the notice, parking, billing, event and amenity pages. */
export type Pagination = { page: number; limit: number; total: number; hasMore: boolean };
export type BlockRow = { _id: string; blockName: string; blockCode: string; status: string };

export async function allBlocks(signal: AbortSignal) {
  const items: BlockRow[] = [];
  for (let page = 1; ; page++) {
    const result = await request<{ items: BlockRow[]; pagination: { total: number } }>('/admin/blocks', { signal, params: { page, limit: 100 } });
    items.push(...result.items);
    if (!result.items.length || items.length >= result.pagination.total) return items.sort((a, b) => a.blockCode.localeCompare(b.blockCode, undefined, { numeric: true }));
  }
}

/** A list that keeps its present page on screen while the next one loads. Empty parameters are left out. */
export function useList<T>(key: readonly unknown[], path: string, params: Record<string, string | number> = {}, enabled = true) {
  const sent = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== ''));
  return useQuery({ queryKey: [...key, path, sent], enabled, placeholderData: keepPreviousData, queryFn: ({ signal }) => request<T>(path, { signal, params: sent }) });
}

/** One write: shows the outcome and reloads everything under `key`. */
export function useWrite(key: readonly unknown[], done?: () => void) {
  return useMutation({
    mutationFn: ({ path, method = 'POST', data }: { path: string; method?: 'POST' | 'PATCH' | 'DELETE'; data?: object; message: string }) => request<{ id?: string }>(path, { method, ...(method !== 'DELETE' && { data: data ?? {} }) }),
    onSuccess: async (_, { message }) => { toast.success(message); done?.(); await queryClient.invalidateQueries({ queryKey: key }); },
    onError: error => toast.error(errorMessage(error)),
  });
}

export function Listing({ result, empty, children }: { result: { isPending: boolean; isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown }; empty?: string; children: ReactNode }) {
  if (result.isPending) return <div className="service-grid" role="status" aria-label="Loading">{[1, 2, 3].map(item => <div key={item} className="skeleton service-skeleton" />)}</div>;
  if (result.isError) return <div className="panel service-empty"><p role="alert">{errorMessage(result.error)}</p><Button variant="outline" onClick={() => void result.refetch()}>Retry</Button></div>;
  if (empty) return <div className="panel service-empty"><p>{empty}</p></div>;
  return <div aria-busy={result.isFetching}>{children}</div>;
}

export function Pages({ pagination, onPage }: { pagination?: Pagination; onPage: (page: number) => void }) {
  if (!pagination || pagination.total <= pagination.limit) return null;
  return <nav className="service-pages" aria-label="Pages">
    <Button variant="outline" disabled={pagination.page <= 1} onClick={() => onPage(pagination.page - 1)}>Previous</Button>
    <span>Page {pagination.page} of {Math.ceil(pagination.total / pagination.limit)}</span>
    <Button variant="outline" disabled={!pagination.hasMore} onClick={() => onPage(pagination.page + 1)}>Next</Button>
  </nav>;
}

export function Tabs<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void }) {
  return <div className="lead-pipeline" role="group" aria-label={label}>{options.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}</div>;
}

export const Pick = ({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: readonly (readonly [string, string])[] }) =>
  <label className="service-select"><span className="sr-only">{label}</span><select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;

const tones: Record<string, string> = { AVAILABLE: 'success', OCCUPIED: 'warning', APPROVED: 'success', PUBLISHED: 'success', ACTIVE: 'success', RESOLVED: 'success', COMPLETED: 'success', INSIDE: 'success', PAID: 'success', CONFIRMED: 'success', PARTIALLY_PAID: 'info', DUE: 'warning', OVERDUE: 'danger', CANCELLED: 'danger', PENDING: 'warning', OPEN: 'warning', SCHEDULED: 'warning', ASSIGNED: 'info', BOOKED: 'info',
  CHARGING: 'info', DRAFT: 'info', BLOCKED: 'danger', SUSPENDED: 'danger', REJECTED: 'danger', LOST: 'danger', URGENT: 'danger', IMPORTANT: 'warning' };
export const Status = ({ value }: { value: string }) => <span className={'lead-status lead-status-' + (tones[value] ?? 'muted')}>{value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')}</span>;

export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="lead-drawer action-drawer service-drawer" aria-labelledby={id} onClose={onClose}>
    <header className="action-head"><div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button></header>
    {children}
  </dialog>;
}

export function Input({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="action-field"><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div>;
}
export const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) =>
  <label className="service-switch"><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />{label}</label>;
export const Foot = ({ busy, label, onClose }: { busy: boolean; label: string; onClose: () => void }) =>
  <div className="action-foot"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving…' : label}</Button></div>;

/** Asks for one line of text, such as the reason of a rejection. */
export function AskText({ title, label, action, busy, max = 300, onSubmit, onClose }: { title: string; label: string; action: string; busy: boolean; max?: number; onSubmit: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const submit = (event: FormEvent) => { event.preventDefault(); if (text.trim()) onSubmit(text.trim()); };
  return <Drawer title={title} onClose={onClose}><form onSubmit={submit}><fieldset className="action-fields" disabled={busy}>
    <Input label={label}>{id => <textarea id={id} required rows={3} maxLength={max} value={text} onChange={event => setText(event.target.value.replace(/[\r\n]/g, ' '))} />}</Input>
    <Foot busy={busy} label={action} onClose={onClose} />
  </fieldset></form></Drawer>;
}

/** A private image served as JSON. */
export function PrivateImage({ path, alt }: { path: string; alt: string }) {
  const image = useQuery({ queryKey: ['image', path], queryFn: ({ signal }) => request<{ mime: string; content: string }>(path, { signal }) });
  return image.data?.mime.startsWith('image/') ? <img className="manage-photo" alt={alt} src={'data:' + image.data.mime + ';base64,' + image.data.content} /> : image.isError ? <small>The photo could not be loaded.</small> : <small role="status">Loading photo…</small>;
}

/** Between an ISO time and the value of a datetime-local field (the administrator's own clock). */
export const toLocal = (iso: string | null) => { if (!iso) return ''; const date = new Date(iso); return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
export const toIso = (local: string) => local ? new Date(local).toISOString() : null;

/** Amounts are stored in paise and typed in rupees. */
export const rupees = (minor: number, currency = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(minor / 100);
export const toMinor = (text: string) => Math.round(Number(text || 0) * 100);

export function saveBlob(content: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Shrinks a photo in the browser until it fits the upload limit. */
export async function imageContent(file: File) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error('Choose a JPEG, PNG or WebP image.'); });
  for (const size of [1280, 960, 640]) {
    const scale = Math.min(1, size / Math.max(picture.width, picture.height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale);
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const content = canvas.toDataURL('image/jpeg', .8).split(',')[1] ?? '';
    if (content.length < 660_000) return content;
  }
  throw new Error('This image is too large.');
}
