import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown, FileUp } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { roleLabel } from '../format';
import { pathFor, refreshSetup } from './support';

type Document = { _id: string; kind: string; mime: string; name: string; bytes: number };
const kinds = ['LOGO', 'COVER', 'REGISTRATION', 'PAN', 'GST', 'BYLAWS', 'RULES', 'FIRE_SAFETY', 'OCCUPANCY', 'OTHER'];
const encode = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = reject;
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.readAsDataURL(file);
});
const mimeTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

export function Documents({ id, readOnly = false }: { id: string; readOnly?: boolean }) {
  const [kind, setKind] = useState('LOGO');
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false);
  const path = pathFor(id) + '/documents';
  const listing = useQuery({ queryKey: ['setup', id, 'documents'], queryFn: ({ signal }) => request<Document[]>(path, { signal }) });
  useEffect(() => {
    if (!file || !mimeTypes.includes(file.type) || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => { URL.revokeObjectURL(url); setPreview(undefined); };
  }, [file]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    if (file.size > 2 * 1024 * 1024 || !mimeTypes.includes(file.type)) { toast.error('Choose a PDF, PNG, JPEG or WEBP under 2 MB.'); return; }
    setBusy(true);
    const form = event.currentTarget;
    try {
      await request(path, { method: 'POST', data: { name: file.name.replace(/[^\w .()-]/g, '_'), kind, mime: file.type, content: await encode(file) } });
      setFile(undefined);
      form.reset();
      toast.success('Document uploaded.');
      await refreshSetup();
    } catch (error) { toast.error(errorMessage(error)); }
    finally { setBusy(false); }
  }
  async function download(doc: Document) {
    try {
      const value = await request<{ content: string; mime: string; name: string }>(path + '/' + doc._id);
      const blob = new Blob([Uint8Array.from(atob(value.content), char => char.charCodeAt(0))], { type: value.mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = value.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { toast.error(errorMessage(error)); }
  }
  async function remove(doc: Document) {
    if (!window.confirm('Delete ' + doc.name + '?')) return;
    try { await request(path + '/' + doc._id, { method: 'DELETE' }); await refreshSetup(); toast.success('Document deleted.'); }
    catch (error) { toast.error(errorMessage(error)); }
  }
  return <section className="panel setup-section">
    <h2>Society documents</h2>
    {!readOnly && <form onSubmit={upload} className="setup-document-form">
      <label>Document type <select value={kind} onChange={e => setKind(e.target.value)}>{kinds.map(x => <option key={x} value={x}>{roleLabel(x)}</option>)}</select></label>
      <label>File <input type="file" accept={mimeTypes.join(',')} onChange={e => setFile(e.target.files?.[0])} /></label>
      {preview && <img className="setup-upload-preview" src={preview} alt="Selected image preview" />}
      <Button type="submit" disabled={!file || busy}><FileUp size={16} />{busy ? 'Uploading…' : 'Upload document'}</Button>
    </form>}
    {listing.isPending ? <p role="status">Loading documents…</p> : listing.isError ? <p role="alert">{errorMessage(listing.error)}</p>
      : !listing.data.length ? <p className="muted">No documents uploaded.</p>
        : <ul className="setup-records">{listing.data.map(doc => <li key={doc._id}><span><strong>{doc.name}</strong><small>{roleLabel(doc.kind)} · {Math.ceil(doc.bytes / 1024)} KB</small></span>
          <Button variant="ghost" onClick={() => void download(doc)}><FileDown size={16} />Download</Button>
          {!readOnly && <Button variant="outline" onClick={() => void remove(doc)}>Delete</Button>}</li>)}</ul>}
  </section>;
}
