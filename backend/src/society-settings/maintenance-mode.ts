import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { HttpError } from '../http.js';
import { maintenanceModeKeys } from './config.js';
import { rulesFrom, settingsDocument } from './rules.js';

/*
 * Society maintenance mode, set by a Society Admin under Society Settings (config.ts: residentAppMaintenance and
 * guardAppMaintenance). Each app reads only its own switch, and only for the society the server resolved for the caller.
 * The Guard API reads guardAppMaintenance itself (guard-app/backend/src/services/maintenance.service.ts).
 */
export type MaintenanceApp = keyof typeof maintenanceModeKeys;
export type MaintenanceStatus = { enabled: boolean; title: string; message: string; expectedEndAt: string | null };

export async function maintenanceStatus(societyId: string, app: MaintenanceApp): Promise<MaintenanceStatus> {
  const values = rulesFrom(await settingsDocument(societyId))[maintenanceModeKeys[app]];
  return { enabled: values.enabled === true, title: values.title, message: values.message, expectedEndAt: values.expectedEndAt || null };
}

/** Ids of the societies whose app is in maintenance. Usually none, which keeps the check below to one small query. */
export async function societiesInMaintenance(app: MaintenanceApp) {
  const ids = await mongoose.models.SocietySettings?.distinct('societyId', { [maintenanceModeKeys[app] + '.enabled']: true }) ?? [];
  return new Set(ids.map(String));
}

/** 503 with what the app needs to draw its maintenance screen. The message is the one the Society Admin wrote. */
export class MaintenanceError extends HttpError {
  details: { path: string; code: string; societyId: string; title: string; message: string; expectedEndAt: string | null }[];
  constructor(societyId: string, status: MaintenanceStatus) {
    super(503, 'SOCIETY_MAINTENANCE', status.message || status.title);
    this.details = [{ path: 'maintenance', code: 'RESIDENT_APP', societyId, title: status.title, message: status.message, expectedEndAt: status.expectedEndAt }];
  }
}

/**
 * Resident API paths that keep working while the active society is in maintenance: signing in and out, the account and its
 * profile, the maintenance status itself, switching to or joining another society, and push registration. Society
 * settings stay reachable too: they are for the Society Admin only, who must always be able to end maintenance.
 * Everything else under /api/v1 belongs to the active society and is refused.
 */
export const residentMaintenanceExempt = [
  /^\/auth\//, /^\/resident\/auth\//, /^\/app\//, /^\/profile(\/|$)/, /^\/residents\/me(\/memberships)?$/, /^\/avatars\//,
  /^\/societies\/search$/, /^\/onboarding\//, /^\/societies\/[^/]+\/blocks(\/|$)/, /^\/residents\/join-request(s\/me|s\/[^/]+\/cancel)?$/,
  /^\/resident-onboarding\//, /^\/resident\/memberships\/request$/, /^\/master\//, /^\/locations\//, /^\/notifications\/device$/, /^\/guard\//, /^\/society\/settings(\/|$)/,
];

type Identity = { claims: { sub: string }; activeMembershipId?: string };
type Dependencies = {
  authenticate: (header?: string) => Promise<Identity>;
  /** The caller's active society, as every resident route resolves it. */
  activeSociety: (identity: Identity) => Promise<string | undefined>;
  connect: () => Promise<void>;
};

/** Express middleware for /api/v1 of the Resident API. Requests that fail to authenticate go on, so the route answers them as usual. */
export function residentMaintenance(deps: Dependencies) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const header = req.get('authorization');
    if (!header || residentMaintenanceExempt.some(pattern => pattern.test(req.path))) return next();
    (async () => {
      await deps.connect();
      const closed = await societiesInMaintenance('residentApp');
      if (!closed.size) return;
      const identity = await deps.authenticate(header).catch(() => undefined);
      if (!identity) return;
      const societyId = await deps.activeSociety(identity);
      if (societyId && closed.has(societyId)) throw new MaintenanceError(societyId, await maintenanceStatus(societyId, 'residentApp'));
    })().then(() => next(), next);
  };
}
