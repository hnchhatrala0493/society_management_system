import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CircleCheck, FileText } from 'lucide-react';
import type { z } from 'zod';
import { brochureDownload, brochureFormSchema, contactMethods, designations, loadBrochureOptions, properties, submitBrochure, timelines, type BrochureOptions, type BrochureReceipt } from './brochure-api';

type Values = z.infer<typeof brochureFormSchema>;
const delivery = {
  pending: 'Your email is awaiting processing. Keep your enquiry reference for follow-up.',
  queued: 'Your email is queued. Check your inbox and spam folder once it has been sent.',
  sent: 'The email provider accepted your brochure email. Delivery has not yet been confirmed.',
  delivered: 'The email provider confirmed delivery. Check your inbox and spam folder.',
  failed: 'Your enquiry was saved, but the brochure email could not be sent. Contact us with your reference.',
} satisfies Record<BrochureReceipt['emailStatus'], string>;

export default function BrochureForm({ source, demoLink }: { source: Record<string, string>; demoLink: ReactNode }) {
  const [load, setLoad] = useState(0);
  const [options, setOptions] = useState<BrochureOptions>();
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState('');
  const [confirmation, setConfirmation] = useState<{ receipt: BrochureReceipt; firstName: string; email: string }>();
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const attempt = useRef<{ payload: string; id: string }>(null);
  const sending = useRef(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({
    resolver: zodResolver(brochureFormSchema),
    defaultValues: { interestedFeatures: [], interestedPlanId: '', marketingConsent: false, privacyConsent: false },
  });

  useEffect(() => {
    const controller = new AbortController();
    void loadBrochureOptions(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
      .then(result => { if (!controller.signal.aborted) setOptions(result); })
      .catch(() => { if (!controller.signal.aborted) setUnavailable(true); });
    return () => controller.abort();
  }, [load]);
  useEffect(() => { if (confirmation) confirmationHeading.current?.focus(); }, [confirmation]);

  const issue = (name: keyof Values) => errors[name]?.message &&
    <small className="field-error" id={'brochure-' + name}>{errors[name]?.message}</small>;
  const accessibility = (name: keyof Values) => ({
    'aria-invalid': Boolean(errors[name]), 'aria-describedby': errors[name] ? 'brochure-' + name : undefined,
  });
  const input = (name: keyof Values, label: string, attrs: InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label>{label}<input {...register(name)} {...attrs} {...accessibility(name)} />{issue(name)}</label>;
  const select = (name: keyof Values, label: string, choices: readonly { id: string; name: string }[], required = true) =>
    <label>{label}<select {...register(name)} {...accessibility(name)} required={required}>
      <option value="">{required ? 'Select an option' : 'No preference'}</option>
      {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
    </select>{issue(name)}</label>;
  const choices = (labels: readonly string[]) => labels.map(name => ({ id: name, name }));

  const submit = handleSubmit(async values => {
    if (sending.current || !options?.enabled) return;
    sending.current = true;
    setFailure('');
    try {
      const fields = JSON.stringify({ ...values, totalUnits: Number(values.totalUnits), totalBuildings: Number(values.totalBuildings),
        interestedFeatures: values.interestedFeatures.filter(id => options.features.some(feature => feature.id === id && feature.availability === 'available')),
        interestedPlanId: options.plans.some(plan => plan.id === values.interestedPlanId) ? values.interestedPlanId : undefined,
        implementationTimeline: values.implementationTimeline || undefined, source });
      if (attempt.current?.payload !== fields) attempt.current = { payload: fields, id: crypto.randomUUID() };
      const receipt = await submitBrochure(JSON.stringify({ ...JSON.parse(fields), submissionId: attempt.current.id }));
      const [mailbox, domain] = values.email.split('@');
      setConfirmation({ receipt, firstName: values.fullName.split(/\s+/)[0]!, email: mailbox?.slice(0, 1) + '***@' + domain });
    } catch (error) {
      setFailure(error instanceof Error && error.message.startsWith('Too many requests.')
        ? error.message : 'We could not confirm your request. Please try again.');
    } finally {
      sending.current = false;
    }
  });

  if (confirmation) {
    const { firstName, email, receipt } = confirmation;
    return <section className="demo-form success">
      <CircleCheck size={40} aria-hidden="true" />
      <h2 ref={confirmationHeading} tabIndex={-1}>Thank You for Your Interest in MyEgate!</h2>
      <p>{firstName}, your brochure request was received.</p>
      <dl className="brochure-receipt"><dt>Enquiry reference</dt><dd>{receipt.referenceNumber}</dd><dt>Email</dt><dd>{email}</dd>
        <dt>Email status</dt><dd>{receipt.emailStatus}</dd></dl>
      <p>{delivery[receipt.emailStatus]}</p>
      <div className="actions">{receipt.downloadToken && <a className="btn primary" href={brochureDownload(receipt.downloadToken)} referrerPolicy="no-referrer">Download brochure</a>}
        {demoLink}<Link className="btn secondary" to="/">Return to Homepage</Link></div>
    </section>;
  }
  if (!options?.enabled) return <section className="demo-form">
    {unavailable || options ? <><h2>Brochure requests are currently unavailable</h2>
      <div className="actions">{unavailable && <button type="button" className="btn primary" onClick={() => { setUnavailable(false); setLoad(value => value + 1); }}>Try again</button>}
        <Link className="btn secondary" to="/contact">Contact MyEgate</Link></div></> : <p role="status">Loading brochure request form…</p>}
  </section>;

  return <form className="demo-form brochure-form" noValidate onSubmit={submit}>
    <div className="demo-form-heading"><FileText size={28} aria-hidden="true" /><div><h2>Request your product brochure</h2><p>Tell us about your property and what you’d like to explore.</p></div></div>
    <fieldset><legend>Contact information</legend><div className="input-grid">
      {input('fullName', 'Full name', { autoComplete: 'name', required: true })}
      {input('email', 'Email address', { autoComplete: 'email', type: 'email', required: true })}
      {input('countryCode', 'Calling code', { autoComplete: 'tel-country-code', type: 'tel', placeholder: '+91', required: true })}
      {input('phone', 'Mobile number', { autoComplete: 'tel-national', type: 'tel', inputMode: 'numeric', required: true })}
      {select('designation', 'Designation', choices(designations))}
    </div></fieldset>
    <fieldset><legend>Society or company</legend><div className="input-grid">
      {input('organizationName', 'Society or company name', { autoComplete: 'organization', required: true })}
      {select('propertyType', 'Property type', choices(properties))}
      {input('totalUnits', 'Number of flats or units', { inputMode: 'numeric', required: true })}
      {input('totalBuildings', 'Number of buildings', { inputMode: 'numeric', required: true })}
      {input('city', 'City', { autoComplete: 'address-level2', required: true })}
      {input('state', 'State', { autoComplete: 'address-level1', required: true })}
      {input('country', 'Country', { autoComplete: 'country-name', required: true })}
      {input('postalCode', 'Postal code (optional)', { autoComplete: 'postal-code' })}
      {input('existingSoftware', 'Existing software (optional)')}
    </div></fieldset>
    <fieldset><legend>Product interests</legend>
      {options.features.length ? <div className="checks">
        {options.features.map(feature => <label key={feature.id}>
          {feature.availability === 'available' && <input type="checkbox" value={feature.id} {...register('interestedFeatures')} />}
          {feature.name}{feature.availability !== 'available' && <small>{feature.availability === 'planned' ? 'Planned' : 'Unavailable'}</small>}
        </label>)}
      </div> : <p>No features are listed in the public catalog yet.</p>}{issue('interestedFeatures')}
      <div className="input-grid brochure-preferences">
        {options.plans.length > 0 && select('interestedPlanId', 'Subscription plan (optional)', options.plans, false)}
        {select('implementationTimeline', 'Implementation timeline (optional)', choices(timelines), false)}
        {select('preferredContactMethod', 'Preferred contact method', choices(contactMethods))}
        <label className="wide">Additional requirements (optional)<textarea rows={3} maxLength={2000} {...register('additionalRequirements')} {...accessibility('additionalRequirements')} />{issue('additionalRequirements')}</label>
      </div>
    </fieldset>
    <fieldset><legend>Consent</legend>
      <label className="consent"><input type="checkbox" required {...register('privacyConsent')} {...accessibility('privacyConsent')} />
        <span>I agree to the <Link to="/privacy-policy" target="_blank" rel="noreferrer">Privacy Policy</Link> and consent to receiving the requested brochure.</span></label>{issue('privacyConsent')}
      <label className="consent"><input type="checkbox" {...register('marketingConsent')} /><span>Send me occasional MyEgate product updates (optional).</span></label>
    </fieldset>
    {failure && <p role="alert" className="field-error">{failure}</p>}
    <div className="form-actions"><button className="btn primary" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Submitting…' : 'Request Product Brochure'}</button></div>
  </form>;
}
