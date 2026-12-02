import { z } from 'zod';

export const designations = ['Chairman', 'Secretary', 'Treasurer', 'Committee Member', 'Society Manager', 'Builder', 'Property Developer', 'Facility Manager', 'Security Agency', 'Other'] as const;
export const properties = ['Residential Society', 'Commercial Property', 'Township', 'Apartment Complex', 'Mixed-use Property', 'Other'] as const;
export const timelines = ['Within 1 month', '1–3 months', '3–6 months', 'Exploring options'] as const;
export const contactMethods = ['Email', 'Phone'] as const;

const text = (max: number) => z.string().trim().min(1, 'This field is required').max(max);
const count = z.string().regex(/^[1-9][0-9]{0,5}$/, 'Enter a whole number from 1 to 999,999');
export const brochureFormSchema = z.object({
  fullName: text(100), email: z.string().trim().pipe(z.email('Enter a valid email address').max(254)),
  countryCode: z.string().trim().regex(/^\+[1-9]\d{0,2}$/, 'Enter a calling code such as +91'),
  phone: z.string().trim().regex(/^\d{6,14}$/, 'Enter 6 to 14 digits without the country code'),
  designation: z.enum(designations, { error: 'Select your designation' }),
  organizationName: text(160), propertyType: z.enum(properties, { error: 'Select a property type' }),
  totalUnits: count, totalBuildings: count, city: text(100), state: text(100), country: text(100),
  postalCode: z.string().trim().max(20), existingSoftware: z.string().trim().max(160),
  interestedFeatures: z.array(z.string().min(1).max(128)).max(50),
  interestedPlanId: z.string().max(128), implementationTimeline: z.union([z.literal(''), z.enum(timelines)]),
  preferredContactMethod: z.enum(contactMethods, { error: 'Select a contact method' }),
  additionalRequirements: z.string().trim().max(2000),
  privacyConsent: z.boolean().refine(Boolean, 'Consent is required to request the brochure'),
  marketingConsent: z.boolean(),
}).refine(value => value.countryCode.length + value.phone.length <= 16, { path: ['phone'], message: 'The full number may contain up to 15 digits' });

const configSchema = z.object({ enabled: z.boolean() });
const featuresSchema = z.array(z.object({
  id: z.string().min(1).max(128), name: z.string().min(1), availability: z.enum(['available', 'planned', 'unavailable']),
}));
const plansSchema = z.array(z.object({ id: z.string().min(1).max(128), name: z.string().min(1) }));
const receiptSchema = z.object({
  referenceNumber: z.string().min(1).max(100),
  emailStatus: z.enum(['pending', 'queued', 'sent', 'delivered', 'failed']),
  downloadToken: z.string().regex(/^(?!\.{1,2}$)[\w.-]{1,4096}$/).nullish(),
});
export type BrochureReceipt = z.infer<typeof receiptSchema>;
export type BrochureOptions = Awaited<ReturnType<typeof loadBrochureOptions>>;

const origin = (import.meta.env.VITE_BROCHURE_API_ORIGIN || import.meta.env.VITE_DEMO_API_ORIGIN || '').replace(/\/+$/, '');
async function publicData(path: string, init: RequestInit) {
  const response = await fetch(origin + '/api/public/' + path, {
    ...init, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error(response.status === 429
    ? 'Too many requests. Please wait a few minutes and try again.'
    : 'The brochure service is unavailable. Please try again.');
  return z.object({ data: z.unknown() }).parse(await response.json()).data;
}
export async function loadBrochureOptions(signal: AbortSignal) {
  const config = configSchema.parse(await publicData('brochure-config', { signal }));
  if (!config.enabled) return { ...config, features: [], plans: [] };
  const [features, plans] = await Promise.all([
    publicData('product-features', { signal }).then(data => featuresSchema.parse(data)),
    publicData('subscription-plans', { signal }).then(data => plansSchema.parse(data)),
  ]);
  return { ...config, features, plans };
}
export async function submitBrochure(payload: string) {
  return receiptSchema.parse(await publicData('brochure-requests', {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(12000), body: payload,
  }));
}
export const brochureDownload = (token: string) => origin + '/api/public/brochure-download/' + encodeURIComponent(token);
