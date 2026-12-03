import { describe, expect, it } from 'vitest';
import { formSchema } from './demo-form';
import { campaign } from './marketing';

const valid = {
  fullName: 'Test Contact', email: 'test@example.test', phone: '+919000000098', designation: 'Society administrator',
  organizationName: 'Example Society', city: 'Surat', state: 'Gujarat', totalFlats: '50',
  organizationType: 'Residential Societies', existingSoftware: '', interestedModules: ['Society Notices'],
  preferredDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), preferredTime: '14:00', requirements: '', consent: true,
};

describe('demo request form', () => {
  it('accepts complete contact, organization and scheduling information', () => {
    expect(formSchema.safeParse(valid).success).toBe(true);
  });
  it('requires consent and validates contact numbers and flat counts', () => {
    for (const change of [{ consent: false }, { phone: '--------' }, { totalFlats: '100001' }]) {
      expect(formSchema.safeParse({ ...valid, ...change }).success).toBe(false);
    }
  });
  it('requires both a date and time when scheduling preferences are supplied', () => {
    expect(formSchema.safeParse({ ...valid, preferredTime: '' }).success).toBe(false);
  });
  it('rejects past scheduling preferences', () => {
    expect(formSchema.safeParse({ ...valid, preferredDate: '2000-01-01' }).success).toBe(false);
  });
  it('keeps only bounded campaign fields', () => {
    expect(campaign('?utm_source=%3Cnewsletter%3E&email=test@example.test&utm_campaign=pilot')).toEqual({
      utm_source: 'newsletter', utm_campaign: 'pilot',
    });
  });
});
