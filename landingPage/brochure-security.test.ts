import { afterEach, expect, it, vi } from 'vitest';
import { submitBrochure } from './brochure-api';

afterEach(() => vi.unstubAllGlobals());

it.each(['.', '..'])('rejects the dot-segment download token %s', async downloadToken => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    data: { referenceNumber: 'MYE-BR-2026-000001', emailStatus: 'queued', downloadToken },
  })));
  await expect(submitBrochure('{}')).rejects.toThrow();
});

it('rejects redirects on requests carrying contact information', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({
    data: { referenceNumber: 'MYE-BR-2026-000001', emailStatus: 'queued' },
  }));
  vi.stubGlobal('fetch', fetch);
  await submitBrochure('{}');
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/brochure-requests'),
    expect.objectContaining({ method: 'POST', redirect: 'error' }));
});
