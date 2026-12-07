import { useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Save } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, request } from '../api';
import { Button } from '../components/ui/button';
import { roleLabel } from '../format';
import { Documents } from './Documents';
import { Fields } from './Forms';
import { AddressFields } from './LocationFields';
import * as fields from './fields';
import { pathFor, refreshSetup } from './support';
import type { BlockPlan, Committee, Contact, Detail, Draft, Values } from './types';

const titles = ['Basic Information', 'Address and Location', 'Infrastructure', 'Management and Committee',
  'Security and Facilities', 'Billing Configuration', 'Documents and Branding', 'Review and Activate'];
const block = (): BlockPlan => ({ name: '', code: '', floors: 1, flatsPerFloor: 1, numbering: 'COMPACT' });
type Preview = Array<{ code: string; name: string; totalFlats: number; floors: Array<{ floorNumber: number; flatNumbers: string[] }> }>;
const list = (value: string) => [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))];

function Review({ value }: { value: unknown }): ReactNode {
  if (Array.isArray(value)) return value.length ? <ul className="setup-review-list">{value.map((child, index) => <li key={index}><Review value={child} /></li>)}</ul> : 'None';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([key, item]) => item !== undefined && !/^(country|state|city|postalCode)Id$/.test(key));
    return entries.length ? <dl className="setup-review">{entries.map(([key, child]) =>
      <div key={key}><dt>{key.replace(/([A-Z])/g, ' $1')}</dt><dd><Review value={child} /></dd></div>)}</dl> : 'Not provided';
  }
  return value === true ? 'Yes' : value === false ? 'No' : value === undefined ? 'Not provided' : String(value);
}

export function Wizard({ initial, platformAdmin }: { initial?: Detail; platformAdmin: boolean }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState(initial ? { id: initial.id, code: initial.code, version: initial.version } : undefined);
  const [draft, setDraft] = useState<Draft>(initial?.data ?? { basic: { name: '' }, address: { country: 'IN', timezone: 'Asia/Kolkata' } });
  const [step, setStep] = useState(initial?.data.wizardStep ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [amenities, setAmenities] = useState(initial?.data.security?.amenities?.join(', ') ?? '');

  function section<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    if (key === 'infrastructure') setPreview(undefined);
  }
  async function persist(wizardStep: number) {
    const data = { ...draft, wizardStep };
    if (!saved) {
      const created = await request<{ id: string; code: string; version: number }>('/admin/societies', { method: 'POST', data });
      setSaved(created);
      return created;
    }
    const next = await request<{ version: number }>(pathFor(saved.id), { method: 'PATCH', data: { data, version: saved.version } });
    const updated = { ...saved, version: next.version };
    setSaved(updated);
    return updated;
  }
  async function perform(action: 'next' | 'draft' | 'activate' | 'preview') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const record = await persist(action === 'next' ? Math.min(step + 1, titles.length - 1) : step);
      if (action === 'preview') setPreview(await request<Preview>(pathFor(record.id) + '/preview', { method: 'POST', data: draft }));
      else if (action === 'next') setStep(previous => Math.min(previous + 1, titles.length - 1));
      else if (action === 'draft') {
        await refreshSetup();
        toast.success('Society draft saved.');
        void navigate('/super-admin/societies');
      } else {
        await request(pathFor(record.id) + '/activate', { method: 'POST' });
        await refreshSetup();
        toast.success('Society activated.');
        void navigate('/super-admin/societies/' + record.id);
      }
    } catch (cause) { const message = errorMessage(cause); setError(message); toast.error(message); }
    finally { setBusy(false); }
  }

  const blocks = draft.infrastructure?.blocks ?? [];
  const committee = draft.management?.committee ?? [];
  const contacts = draft.security?.emergencyContacts ?? [];
  const currentTitle = titles[step]!;
  function updateRows<K extends 'management' | 'security', V>(key: K, name: string, rows: V[]) {
    section(key, { ...draft[key], [name]: rows });
  }

  return <div className="dashboard-flow">
    <header className="workspace-heading"><h1>{initial ? 'Continue society setup' : 'Register a society'}</h1>
      <p>{saved ? saved.code + ' · Draft' : 'A society code is assigned when you first save.'}</p></header>
    <ol className="setup-progress">{titles.map((title, index) => <li key={title}>
      <button type="button" disabled={index > step || busy} aria-current={index === step ? 'step' : undefined}
        onClick={() => setStep(index)}><span>{index < step ? <Check size={16} /> : index + 1}</span>{title}</button></li>)}</ol>
    <form className="panel setup-section" onSubmit={event => { event.preventDefault(); void perform(step === 7 ? 'activate' : 'next'); }}>
      <h2>{currentTitle}</h2>
      {error && <p className="status-error" role="alert">{error}</p>}
      {step === 0 && <Fields fields={fields.basic} value={draft.basic ?? {}} change={value => section('basic', value)} />}
      {step === 1 && <AddressFields value={draft.address ?? {}} change={value => section('address', value)} />}
      {step === 2 && <>
        <Fields fields={fields.infra} value={Object.fromEntries(Object.entries(draft.infrastructure ?? {}).filter(([key]) => key !== 'blocks')) as Values}
          change={value => section('infrastructure', { ...value, blocks })} />
        {blocks.map((value, index) => <fieldset key={index} className="setup-nested">
          <legend>Block {index + 1}</legend>
          <Fields fields={fields.blockFields} value={value} change={next => section('infrastructure', {
            ...draft.infrastructure, blocks: blocks.map((item, n) => n === index ? next as BlockPlan : item),
          })} />
          <Button variant="ghost" onClick={() => section('infrastructure', { ...draft.infrastructure, blocks: blocks.filter((_, n) => n !== index) })}>Remove block</Button>
        </fieldset>)}
        <div className="setup-actions"><Button variant="outline" onClick={() => section('infrastructure', { ...draft.infrastructure, blocks: [...blocks, block()] })}>Add block</Button>
          <Button variant="ghost" disabled={busy || !blocks.length} onClick={() => void perform('preview')}>Preview generated flats</Button></div>
        {preview && <ul className="setup-records">{preview.map(plan => <li key={plan.code}><span><strong>{plan.code} · {plan.totalFlats} flats</strong>
          <small>{plan.floors[0]?.flatNumbers.slice(0, 8).join(', ')}{(plan.floors.length > 1 || (plan.floors[0]?.flatNumbers.length ?? 0) > 8) ? ' …' : ''}</small>
        </span></li>)}</ul>}
      </>}
      {step === 3 && <>
        <Fields fields={fields.office} value={{ officeContact: draft.management?.officeContact, workingHours: draft.management?.workingHours }}
          change={value => section('management', { ...value, committee })} />
        {committee.map((entry, index) => <fieldset key={index} className="setup-nested"><legend>Committee member {index + 1}</legend>
          <Fields fields={[{ key: 'phone', label: 'Mobile (+country code)', required: true }, { key: 'position', label: 'Position', required: true,
            options: fields.positions.filter(position => platformAdmin || position !== 'ADMINISTRATOR') }]} value={entry}
            change={value => updateRows('management', 'committee', committee.map((item, n) => n === index ? value as Committee : item))} />
          <Button variant="ghost" onClick={() => updateRows('management', 'committee', committee.filter((_, n) => n !== index))}>Remove member</Button>
        </fieldset>)}
        <Button variant="outline" onClick={() => updateRows('management', 'committee', [...committee, { phone: '', position: 'MEMBER' }])}>Add committee member</Button>
        <p className="muted">Invitations become available after activation. Members verify their own mobile numbers at sign-in.</p>
      </>}
      {step === 4 && <>
        <Fields fields={fields.security} value={Object.fromEntries(Object.entries(draft.security ?? {}).filter(([key]) => key !== 'amenities' && key !== 'emergencyContacts')) as Values}
          change={value => section('security', { ...value, amenities: draft.security?.amenities, emergencyContacts: contacts })} />
        <div className="setup-fields"><label>Amenities (comma separated)
          <input value={amenities} onChange={event => { setAmenities(event.target.value); section('security', { ...draft.security, amenities: list(event.target.value) }); }} /></label></div>
        {contacts.map((entry, index) => <fieldset className="setup-nested" key={index}><legend>Emergency contact {index + 1}</legend>
          <Fields fields={[{ key: 'name', label: 'Name', required: true }, { key: 'phone', label: 'Phone (+country code)', required: true }]} value={entry}
            change={value => updateRows('security', 'emergencyContacts', contacts.map((item, n) => n === index ? value as Contact : item))} />
          <Button variant="ghost" onClick={() => updateRows('security', 'emergencyContacts', contacts.filter((_, n) => n !== index))}>Remove contact</Button>
        </fieldset>)}
        <Button variant="outline" onClick={() => updateRows('security', 'emergencyContacts', [...contacts, { name: '', phone: '' }])}>Add emergency contact</Button>
      </>}
      {step === 5 && <Fields fields={fields.billing} value={draft.billing ?? {}} change={value => section('billing', value)} />}
      {step === 6 && <Fields fields={fields.branding} value={draft.branding ?? {}} change={value => section('branding', value)} />}
      {step === 7 && <div className="setup-review-grid">{Object.entries(draft).filter(([key]) => key !== 'wizardStep').map(([key, value]) => <section className="setup-nested" key={key}>
        <h3>{roleLabel(key)}</h3><Review value={value} />
      </section>)}</div>}
      <footer className="setup-actions">
        {step > 0 && <Button variant="outline" disabled={busy} onClick={() => setStep(step - 1)}><ChevronLeft size={16} />Previous</Button>}
        <Button variant="outline" disabled={busy} onClick={() => void perform('draft')}><Save size={15} />Save as Draft</Button>
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : step === 7 ? 'Activate society' : 'Next'}{step < 7 && <ChevronRight size={16} />}</Button>
      </footer>
    </form>
    {step === 6 && saved && <Documents id={saved.id} />}
  </div>;
}
