import { afterEach, describe, expect, it, vi } from 'vitest';
import { brochureDownload, brochureFormSchema, loadBrochureOptions, submitBrochure } from './brochure-api';

const valid = {
  fullName: 'Test Resident', email: 'test@example.com', countryCode: '+91', phone: '9000000000',
  designation: 'Secretary', organizationName: 'Example Society', propertyType: 'Residential Society',
  totalUnits: '100', totalBuildings: '2', city: 'Pune', state: 'Maharashtra', country: 'India',
  postalCode: '', existingSoftware: '', interestedFeatures: [], interestedPlanId: '',
  implementationTimeline: '', preferredContactMethod: 'Email', additionalRequirements: '',
  privacyConsent: true, marketingConsent: false,
};
const json = (data: unknown) => Response.json({ data });
afterEach(() => vi.unstubAllGlobals());

describe('brochure request form', () => {
  it('accepts a valid request without marketing consent', () => {
    expect(brochureFormSchema.parse(valid).marketingConsent).toBe(false);
  });

  it.each([
    { fullName: '' }, { email: 'wrong' }, { phone: '+919000000000' },
    { countryCode: '+999', phone: '12345678901234' }, { totalUnits: '1.5' }, { privacyConsent: false },
  ])('rejects invalid or missing fields: %j', values => {
    expect(brochureFormSchema.safeParse({ ...valid, ...values }).success).toBe(false);
  });
});

describe('public brochure API', () => {
  it('loads only the published options supplied by the public API and preserves availability', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ enabled: true }))
      .mockResolvedValueOnce(json([{ id: 'ai', name: 'AI Assistant', availability: 'planned' }]))
      .mockResolvedValueOnce(json([{ id: 'starter', name: 'Starter' }]));
    vi.stubGlobal('fetch', fetch);
    const result = await loadBrochureOptions(new AbortController().signal);
    expect(result).toEqual({ enabled: true, features: [{ id: 'ai', name: 'AI Assistant', availability: 'planned' }],
      plans: [{ id: 'starter', name: 'Starter' }] });
    expect(fetch.mock.calls.map(call => call[0].split('/api/public/')[1])).toEqual(['brochure-config', 'product-features', 'subscription-plans']);
  });

  it('skips catalog requests when the form is disabled', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ enabled: false }));
    vi.stubGlobal('fetch', fetch);
    expect(await loadBrochureOptions(new AbortController().signal)).toMatchObject({ enabled: false });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the submitted reference and email status and constrains the download link to the API', async () => {
    const data = { referenceNumber: 'MYE-BR-2026-000001', emailStatus: 'queued', downloadToken: 'signed.test-token' };
    const fetch = vi.fn().mockResolvedValue(json(data));
    vi.stubGlobal('fetch', fetch);
    const payload = JSON.stringify({ ...valid, submissionId: 'stable-id' });
    expect(await submitBrochure(payload)).toEqual(data);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/public/brochure-requests'), expect.objectContaining({ body: payload, credentials: 'omit' }));
    expect(brochureDownload(data.downloadToken)).toMatch(/\/api\/public\/brochure-download\/signed\.test-token$/);
  });

  it('rejects an arbitrary download URL returned in place of a token', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      referenceNumber: 'MYE-BR-2026-000001', emailStatus: 'queued', downloadToken: 'https://other.example/file.pdf',
    })));
    await expect(submitBrochure('{}')).rejects.toThrow();
  });
});
