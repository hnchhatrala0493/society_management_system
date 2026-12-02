import { z } from 'zod';
import type { loadPortalConfig } from '../config';
import type { InvitationProvider } from './registration';

export function createInvitationProvider(config: ReturnType<typeof loadPortalConfig>): InvitationProvider | undefined {
  if (!config.invitationTemplateId || !config.MSG91_AUTH_KEY) return;
  return async (mobile, societyName) => {
    const response = await fetch('https://control.msg91.com/api/v5/flow', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
      headers: { authkey: config.MSG91_AUTH_KEY!, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ template_id: config.invitationTemplateId,
        recipients: [{ mobiles: mobile.slice(1), SOCIETY: societyName }] }),
    });
    if (!response.ok || !z.object({ type: z.literal('success') }).safeParse(await response.json()).success) {
      throw new Error('Administrator invitation delivery failed');
    }
  };
}
