import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarDays, CircleCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { features, solutions } from './content';
import { track } from './marketing';

function indiaDateTime() {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);
}

export const formSchema = z.object({
  fullName: z.string().trim().min(1, 'Enter your name').max(100),
  email: z.email('Enter a valid business email').max(254),
  phone: z.string().trim().regex(/^\+?[\d ()-]{8,24}$/, 'Enter a valid contact number').refine(value => /^\d{8,15}$/.test(value.replace(/\D/g, '')), 'Enter 8 to 15 digits'),
  designation: z.string().trim().min(1, 'Select your role').max(100),
  organizationName: z.string().trim().min(1, 'Enter your society or organization name').max(160),
  city: z.string().trim().min(1, 'Enter a city').max(100),
  state: z.string().trim().min(1, 'Enter a state').max(100),
  totalFlats: z.string().regex(/^$|^\d{1,6}$/, 'Enter a whole number').refine(value => Number(value) <= 100000, 'Enter up to 100,000 flats'),
  organizationType: z.string().min(1, 'Select an organization type').max(80),
  existingSoftware: z.string().trim().max(160),
  interestedModules: z.array(z.string()).max(12),
  preferredDate: z.union([z.literal(''), z.iso.date()]),
  preferredTime: z.union([z.literal(''), z.iso.time({ precision: -1 })]),
  requirements: z.string().trim().max(2000),
  consent: z.boolean().refine(Boolean, 'Consent is required'),
}).superRefine(({ preferredDate, preferredTime }, context) => {
  if (Boolean(preferredDate) !== Boolean(preferredTime)) context.addIssue({ code: 'custom', path: [preferredDate ? 'preferredTime' : 'preferredDate'], message: 'Provide both a date and a time' });
  if (preferredDate && preferredTime && preferredDate + 'T' + preferredTime <= indiaDateTime()) {
    context.addIssue({ code: 'custom', path: ['preferredDate'], message: 'Choose a future date and time (IST)' });
  }
});
type FormValues = z.infer<typeof formSchema>;
const steps: { label: string; fields: (keyof FormValues)[] }[] = [
  { label: 'Personal information', fields: ['fullName', 'email', 'phone', 'designation'] },
  { label: 'Society information', fields: ['organizationName', 'city', 'state', 'totalFlats', 'organizationType', 'existingSoftware'] },
  { label: 'Demo preferences', fields: ['preferredDate', 'preferredTime', 'interestedModules', 'requirements', 'consent'] },
];
export default function DemoForm({ source }: { source: Record<string, string> }) {
  const [search] = useSearchParams();
  const earlyAccess = search.get('interest') === 'early-access';
  const [step, setStep] = useState(0);
  const [reference, setReference] = useState('');
  const [failure, setFailure] = useState('');
  const submission = useRef('');
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { register, handleSubmit, trigger, formState: { errors, isSubmitting } } = useForm<FormValues>({
    resolver: zodResolver(formSchema), defaultValues: {
      fullName: '', email: '', phone: '', designation: '', organizationName: '', city: '', state: '', totalFlats: '', organizationType: '',
      existingSoftware: '', interestedModules: [], preferredDate: '', preferredTime: '', requirements: earlyAccess ? 'Early access enquiry' : '', consent: false,
    },
  });
  const issue = (name: keyof FormValues) => errors[name]?.message && <small className="field-error" id={name + '-error'}>{errors[name]?.message}</small>;
  const input = (name: keyof FormValues, label: string, type = 'text', options: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label>{label}<input {...register(name)} {...options} type={type} aria-invalid={Boolean(errors[name])} aria-describedby={errors[name] ? name + '-error' : undefined} />{issue(name)}</label>;
  const go = (index: number) => {
    setStep(index);
    requestAnimationFrame(() => heading.current?.focus());
  };
  const next = async () => {
    if (await trigger(steps[step]!.fields, { shouldFocus: true })) go(step + 1);
  };
  const submit = handleSubmit(async values => {
    if (sending.current) return;
    sending.current = true;
    setFailure('');
    try {
      submission.current ||= crypto.randomUUID();
      const { totalFlats, preferredDate, preferredTime, ...other } = values;
      const api = (import.meta.env.VITE_DEMO_API_ORIGIN ?? '').replace(/\/+$/, '');
      const response = await fetch(api + '/api/demo-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ ...other, totalFlats: totalFlats ? Number(totalFlats) : undefined, preferredDate: preferredDate || undefined,
          preferredTime: preferredTime || undefined, submissionId: submission.current, source }),
      });
      const result = await response.json();
      if (response.status === 429) throw new Error('Too many requests from this network. Please wait a little while and try again.');
      if (!response.ok || typeof result.data?.referenceNumber !== 'string') throw new Error(result.message || 'Your demo request could not be saved.');
      setReference(result.data.referenceNumber);
      track('demo_submitted');
      if (earlyAccess) track('early_access_submitted');
    } catch (error) {
      setFailure(error instanceof Error && error.name !== 'TypeError' && error.name !== 'SyntaxError'
        ? error.message : 'The booking service is unavailable. Please try again.');
    } finally { sending.current = false; }
  }, validation => {
    const invalid = steps.findIndex(item => item.fields.some(field => validation[field]));
    if (invalid >= 0) go(invalid);
  });
  if (reference) return <div className="demo-form success" role="status"><CircleCheck size={40} /><h2>Demo request received</h2>
    <p>Thank you. Our team will contact you to confirm a demo time. If email confirmations are enabled, you will also receive one shortly.</p>
    <p>Save your request reference for follow-up.</p><strong>{reference}</strong><Link className="btn secondary" to="/">Back to home</Link></div>;
  return <form className="demo-form" noValidate onSubmit={event => {
    if (step === steps.length - 1) void submit(event);
    else { event.preventDefault(); void next(); }
  }}>
    <div className="demo-form-heading"><CalendarDays size={30} /><div><h2>{earlyAccess ? 'Request Early Access' : 'Book a Free Demo'}</h2><p>Share your details so our team can follow up about your society.</p></div></div>
    <ol className="booking-steps" aria-label="Demo request progress">{steps.map(({ label }, index) =>
      <li key={label} aria-current={step === index ? 'step' : undefined} data-done={index < step}>{label}</li>)}</ol>
    <h3 ref={heading} tabIndex={-1} className="booking-step-title">{steps[step]!.label}</h3>
    <div className="input-grid">
      {step === 0 && <>
      {input('fullName', 'Full name *', 'text', { autoComplete: 'name', placeholder: 'Enter your name', required: true })}
      {input('phone', 'Contact number *', 'tel', { autoComplete: 'tel', placeholder: '+91 90000 00000', required: true })}
      {input('email', 'Business email *', 'email', { autoComplete: 'email', placeholder: 'Enter your email', required: true })}
      <label className="wide">Your role *<select {...register('designation')} aria-invalid={Boolean(errors.designation)} required><option value="">Select your role</option>
        {['Society committee member', 'Society administrator', 'Property manager', 'Builder or developer', 'Security agency representative', 'Resident', 'Other'].map(role => <option key={role}>{role}</option>)}</select>{issue('designation')}</label>
      </>}
      {step === 1 && <>
      {input('organizationName', 'Society / organization name *', 'text', { autoComplete: 'organization', placeholder: 'Enter society name', required: true })}
      {input('totalFlats', 'Number of flats (optional)', 'text', { inputMode: 'numeric', placeholder: 'Enter number of flats' })}
      {input('city', 'City *', 'text', { autoComplete: 'address-level2', placeholder: 'Enter city', required: true })}
      {input('state', 'State *', 'text', { autoComplete: 'address-level1', placeholder: 'Enter state', required: true })}
      <label>Organization type *<select aria-invalid={Boolean(errors.organizationType)} {...register('organizationType')} required><option value="">Select a type</option>{solutions.map(([name]) => <option key={name}>{name}</option>)}<option>Other</option></select>{issue('organizationType')}</label>
      {input('existingSoftware', 'Existing software (optional)')}
      </>}
      {step === 2 && <>
      <p className="wide form-note">Date and time are optional preferences. The team will confirm availability separately.</p>
      {input('preferredDate', 'Preferred date', 'date', { min: indiaDateTime().slice(0, 10) })}{input('preferredTime', 'Preferred time (IST)', 'time')}
      <label className="wide">Additional requirements (optional)<textarea {...register('requirements')} placeholder="e.g. visitor management, maintenance, AI assistant" maxLength={2000} rows={3} />{issue('requirements')}</label>
        <fieldset className="wide"><legend>Interested modules</legend><div className="checks">{features.map(item =>
          <label key={item.title}><input type="checkbox" value={item.title} {...register('interestedModules')} />{item.title}</label>)}</div>{issue('interestedModules')}</fieldset>
      <div className="wide"><label className="consent"><input type="checkbox" {...register('consent')} aria-invalid={Boolean(errors.consent)} required />
        <span>I agree that MyEgate may contact me about this request. <Link to="/privacy-policy" target="_blank" rel="noreferrer">Privacy policy</Link></span></label>{issue('consent')}</div>
      </>}
    </div>
    {failure && <p role="alert" className="field-error">{failure}</p>}
    <div className="form-actions booking-actions">{step > 0 && <button type="button" className="btn secondary" disabled={isSubmitting} onClick={() => go(step - 1)}>Previous</button>}
      <button className="btn primary" disabled={isSubmitting} type="submit">{step === steps.length - 1 ? (isSubmitting ? 'Submitting…' : 'Request a Demo') : 'Next'}</button></div>
  </form>;
}
