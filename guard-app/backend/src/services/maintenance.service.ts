import { SocietySettings } from '../models/shared';
import { AppError } from '../utils/http';

/*
 * Guard App maintenance mode of one society. A Society Admin switches it on under Society Settings → Guard App
 * maintenance (backend/src/society-settings/config.ts, stored as SocietySettings.guardAppMaintenance). Defaults match
 * that file. Enforced in routes/builder.ts for every gate (assignment) route; the society always comes from the guard's
 * server-resolved assignment, never from the request.
 */
export type GuardMaintenance = { enabled: boolean; title: string; message: string; expectedEndAt: string | null };
const DEFAULTS = { title: 'Guard App Under Maintenance', message: 'Maintenance is in progress. Visitor check-out, incident reports and emergency contacts remain available.' };

export async function guardMaintenance(societyId: string): Promise<GuardMaintenance> {
  const doc = await SocietySettings.findOne({ societyId }).select('guardAppMaintenance').lean<{ guardAppMaintenance?: Partial<Record<'enabled' | 'title' | 'message' | 'expectedEndAt', unknown>> }>();
  const saved = doc?.guardAppMaintenance ?? {};
  const text = (value: unknown, fallback: string) => typeof value === 'string' ? value : fallback;
  return { enabled: saved.enabled === true, title: text(saved.title, DEFAULTS.title), message: text(saved.message, DEFAULTS.message),
    expectedEndAt: typeof saved.expectedEndAt === 'string' && saved.expectedEndAt ? saved.expectedEndAt : null };
}

/**
 * Gate operations that stay available during maintenance, so nobody is trapped inside and security work goes on:
 * every kind of exit, incident reporting and its attachments, emergency contacts, ending a shift and handing it over,
 * and the reads these screens need (who is inside, the visitor being checked out, the dashboard). The normal
 * authorization of each route still applies. Everything else, such as new entries, approvals, QR passes, parcels and
 * offline sync, is refused with 503 SOCIETY_MAINTENANCE.
 */
export const MAINTENANCE_ALLOWED_OPERATIONS = [
  // Exits
  'post /visitors/:id/check-out', 'post /visitors/:id/pre-checkout/confirm', 'post /vehicles/:id/check-out', 'post /vehicles/exit',
  'post /daily-help/:id/check-out', 'post /staff/:id/check-out', 'post /cabs/:id/check-out', 'post /deliveries/:id/check-out',
  'post /service-providers/visits/:id/check-out',
  // Security and emergencies
  'get /emergency/contacts', 'get /incidents', 'get /incidents/:id', 'post /incidents', 'post /incidents/:id/updates', 'post /incidents/:id/comments',
  'post /uploads/incident-attachment', 'post /approvals/:id/escalate',
  // Ending duty
  'get /shifts/current', 'post /shifts/end', 'post /shifts/break/end', 'get /shifts/handover', 'post /shifts/handover', 'post /shifts/handover/:id/acknowledge',
  // Reads for the screens above
  'get /dashboard', 'get /dashboard/inside', 'get /visitors/inside', 'get /visitors/overstay', 'get /visitors/:id', 'get /visitors/:id/status',
  'get /visitors/:id/photo', 'get /vehicles/inside', 'get /daily-help/inside', 'get /gates/current', 'get /society', 'get /profile/permissions',
] as const;
const allowed = new Set<string>(MAINTENANCE_ALLOWED_OPERATIONS);
export const allowedDuringMaintenance = (method: string, path: string) => allowed.has(method.toLowerCase() + ' ' + path);

export const maintenanceRefused = (status: GuardMaintenance, societyId: string) => new AppError(503, 'SOCIETY_MAINTENANCE', status.message || status.title,
  [{ path: 'maintenance', code: 'GUARD_APP', societyId, title: status.title, message: status.message, expectedEndAt: status.expectedEndAt }]);

/** Refuses a gate operation that maintenance does not allow. */
export async function enforceGuardMaintenance(method: string, path: string, societyId: string) {
  if (allowedDuringMaintenance(method, path)) return;
  const status = await guardMaintenance(societyId);
  if (status.enabled) throw maintenanceRefused(status, societyId);
}
