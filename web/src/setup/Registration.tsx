import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage } from '../api';
import { Button } from '../components/ui/button';
import { roleLabel } from '../format';
import { registerSociety } from '../services/superAdmin.service';
import { Fields } from './Forms';
import { address, basic, branding, contact, type Field } from './fields';
import { AddressFields } from './LocationFields';
import { confirmingDuplicate, refreshSetup } from './support';
import type { Values } from './types';

const steps = ['Basic Information', 'Address and Location', 'Contact Information', 'Society Administrator', 'Review and Submit'];
const status: Field[] = [{ key: 'status', label: 'Status', options: ['ACTIVE', 'INACTIVE', 'SUSPENDED'], required: true }];
const administrator: Field[] = [
  { key: 'fullName', label: 'Administrator full name' }, { key: 'mobileNumber', label: 'Mobile number (international format)', required: true },
  { key: 'email', label: 'Email', type: 'email' }, { key: 'designation', label: 'Designation' },
  { key: 'status', label: 'Assignment status', options: ['PENDING', 'APPROVED'], required: true },
];
const basicFields = basic.filter(field => !['email', 'contact', 'alternateContact', 'website'].includes(field.key))
  .map(field => field.key === 'type' ? { ...field, required: true, options: field.options?.filter(option => !['GATED_COMMUNITY', 'COOPERATIVE'].includes(option)) } : field);

export default function Registration() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [identity, setIdentity] = useState<Values>({});
  const [images, setImages] = useState<Values>({});
  const [operating, setOperating] = useState<Values>({ status: 'ACTIVE' });
  const [location, setLocation] = useState<Values>({ country: 'IN', timezone: 'Asia/Kolkata' });
  const [office, setOffice] = useState<Values>({});
  const [admin, setAdmin] = useState<Values>({ status: 'PENDING' });
  const [assign, setAssign] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const review = [
    { title: steps[0], fields: [...basicFields, ...branding, ...status], values: { ...identity, ...images, ...operating } },
    { title: steps[1], fields: address, values: location },
    { title: steps[2], fields: contact, values: office },
    ...(assign ? [{ title: steps[3], fields: administrator, values: admin }] : []),
  ];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure('');
    if (step === 1 && location.country === 'IN' && location.postalCode && !/^\d{6}$/.test(String(location.postalCode))) {
      setFailure('Enter a six-digit Indian PIN code.');
      return;
    }
    if (step < steps.length - 1) { setStep(step + 1); return; }
    setBusy(true);
    try {
      const created = await confirmingDuplicate(true, allowDuplicate => registerSociety({ allowDuplicate, basic: identity, address: location, branding: images,
        contact: office, status: operating.status, administrator: assign ? admin : undefined }));
      await refreshSetup();
      toast.success('Society created.');
      if (created.invitation === 'FAILED' || created.invitation === 'NOT_CONFIGURED') toast.warning('The administrator assignment was saved. Invitation delivery is unavailable.');
      navigate('/super-admin/societies/' + created.id);
    } catch (error) { setFailure(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <div className="dashboard-flow">
    <header className="setup-title"><div className="workspace-heading"><h1>Add Society</h1></div>
      <Link className="button outline" to="/super-admin/societies">All Societies</Link></header>
    <ol className="setup-tabs" aria-label="Registration steps">{steps.map((label, index) => <li key={label}>
      <button type="button" disabled={index > step || busy} aria-current={index === step ? 'step' : undefined} onClick={() => { setFailure(''); setStep(index); }}>{label}</button>
    </li>)}</ol>
    <form className="panel setup-section" onSubmit={event => void submit(event)}>
      <h2>{steps[step]}</h2>
      {step === 0 && <><p>MyEgate generates a unique society code when you submit.</p>
        <Fields fields={basicFields} value={identity} change={setIdentity} /><Fields fields={branding} value={images} change={setImages} />
        <Fields fields={status} value={operating} change={setOperating} /></>}
      {step === 1 && <AddressFields value={location} change={setLocation} required />}
      {step === 2 && <Fields fields={contact} value={office} change={setOffice} />}
      {step === 3 && <><label className="setup-toggle"><input type="checkbox" checked={assign} onChange={event => setAssign(event.target.checked)} />Assign a society administrator</label>
        {assign && <><p>Role · Society Administrator. Select Approved for an existing, verified account or Pending to invite by mobile number.</p>
          <Fields fields={administrator} value={admin} change={setAdmin} /></>}</>}
      {step === 4 && <div className="setup-review-grid">{review.map(group => <section className="setup-nested" key={group.title}>
        <h3>{group.title}</h3><dl>{group.fields.filter(field => group.values[field.key] !== undefined).map(field => <div key={field.key}>
          <dt>{field.label}</dt><dd>{field.options ? roleLabel(String(group.values[field.key])) : String(group.values[field.key])}</dd></div>)}</dl>
      </section>)}</div>}
      {failure && <p role="alert">{failure}</p>}
      <div className="setup-actions">{step > 0 && <Button type="button" variant="outline" disabled={busy} onClick={() => { setFailure(''); setStep(step - 1); }}>Back</Button>}
        <Button type="submit" disabled={busy}>{step < steps.length - 1 ? 'Continue' : busy ? 'Creating…' : 'Create Society'}</Button></div>
    </form>
  </div>;
}
