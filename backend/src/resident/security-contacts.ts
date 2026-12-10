import { z } from 'zod';
import { define, type Limiter } from '../core/routes.js';
import { notify } from '../core/events.js';
import { activeFlat } from '../household.js';
import { HttpError } from '../http.js';
import { audit, Gate, GuardShift, SecurityGuard } from '../platform/models.js';
import { User } from '../auth/models.js';
import { Society } from './models.js';

/*
 * Contact Security in the Resident App. Contacts are the ones the society office keeps on the society record
 * (Admin Portal society setup: security gate, emergency and office numbers). The alert reaches the guards on duty now,
 * in their notification list and as a push; it never reaches anyone else.
 */
const tag = 'Contact security';
const roles = 'approved resident of the flat';
const kinds = { EMERGENCY: 'Emergency', SUSPICIOUS: 'Suspicious activity', ASSISTANCE: 'Help needed', NOISE: 'Noise or disturbance' } as const;
const kindCodes = Object.keys(kinds) as [keyof typeof kinds, ...(keyof typeof kinds)[]];
const note = z.string().trim().min(1).max(300).regex(/^(?:[^\p{Cc}]|[\t\n\r])+$/u, 'Remove control characters');

/** Guards on a current shift of the society, by gate. */
async function onDuty(societyId: string) {
  const now = new Date();
  const shifts = await GuardShift.find({ societyId, status: 'SCHEDULED', startsAt: { $lte: now }, endsAt: { $gt: now } }).select('guardId gateId').lean();
  const guards = await SecurityGuard.find({ _id: { $in: shifts.map(row => row.guardId) }, societyId, status: 'ACTIVE' }).select('userId').lean();
  const active = new Map(guards.map(row => [String(row._id), String(row.userId)]));
  const live = shifts.filter(row => active.has(String(row.guardId)));
  return { userIds: [...new Set(live.map(row => active.get(String(row.guardId))!))], byGate: live.reduce((map, row) => map.set(String(row.gateId), (map.get(String(row.gateId)) ?? 0) + 1), new Map<string, number>()) };
}

export function securityContactRoutes(limit: Limiter) {
  return [
    define({ method: 'get', path: '/resident/security-contacts', tag, roles, summary: 'Security, emergency and office contacts of your society, and its gates with guards on duty',
      query: z.strictObject({}), run: async ({ identity }) => {
        const flat = await activeFlat(identity);
        const [society, gates, duty] = await Promise.all([Society.findById(flat.societyId).select('name contact').lean(),
          Gate.find({ societyId: flat.societyId, status: 'ACTIVE' }).select('name direction').sort({ name: 1 }).lean(), onDuty(flat.societyId)]);
        const contact = (society?.contact ?? {}) as Record<string, string | undefined>;
        const phone = (key: string, label: string) => contact[key] ? [{ key, label, phone: contact[key]! }] : [];
        return {
          society: society?.name ?? null,
          contacts: [...phone('securityMobile', 'Security gate'), ...phone('emergencyMobile', 'Emergency'), ...phone('officeMobile', 'Society office')],
          officeEmail: contact.officeEmail ?? null, officeHours: contact.officeOpeningTime && contact.officeClosingTime ? { opens: contact.officeOpeningTime, closes: contact.officeClosingTime } : null,
          gates: gates.map(gate => ({ id: String(gate._id), name: gate.name, direction: gate.direction, guardsOnDuty: duty.byGate.get(String(gate._id)) ?? 0 })),
          guardsOnDuty: duty.userIds.length, alertKinds: kindCodes.map(code => ({ code, label: kinds[code] })),
        };
      } }),

    define({ method: 'post', path: '/resident/security-alerts', tag, roles, status: 201, message: 'The guards on duty have been alerted',
      summary: 'Alert the guards on duty. 5 per hour per resident; audited', body: z.strictObject({ kind: z.enum(kindCodes), message: note.optional() }),
      run: async ({ identity, body }) => {
        const flat = await activeFlat(identity);
        const { userIds } = await onDuty(flat.societyId);
        if (!userIds.length) throw new HttpError(409, 'NO_GUARD_ON_DUTY', 'No guard is on duty right now. Call the security or emergency number instead.');
        // Counted only when an alert actually goes out.
        await limit('security-alert', flat.userId, 5, 3600);
        const resident = await User.findById(flat.userId).select('fullName').lean();
        await notify(userIds, flat.societyId, { title: kinds[body.kind] + ' · ' + flat.flat,
          message: (resident?.fullName ?? 'A resident') + ' (' + flat.flat + ')' + (body.message ? ': ' + body.message : ' needs security.'),
          type: 'SECURITY_ALERT', resourceType: 'Flat', resourceId: flat.flatId }, 'guard');
        await audit({ societyId: flat.societyId, actorId: flat.userId, action: 'security.alert_raised', resourceType: 'Flat', resourceId: flat.flatId });
        return { kind: body.kind, guardsAlerted: userIds.length, sentAt: new Date().toISOString() };
      } }),
  ];
}
