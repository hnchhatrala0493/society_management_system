import { Types } from 'mongoose';
import { AuditLog } from '../models/shared';
import { GUARD_ROLE } from '../constants';
import { logger } from '../config/logger';

/**
 * Writes to the shared `auditlogs` collection read by the Admin Portal.
 * Only identifiers and changed field names are stored — never personal data.
 */
export async function audit(entry: {
  actorId: string; societyId?: string | null; action: string; resourceType: string; resourceId?: string | Types.ObjectId | null; changedFields?: string[];
}) {
  try {
    await AuditLog.create({
      actorId: entry.actorId, societyId: entry.societyId ?? undefined, actorRole: GUARD_ROLE, action: entry.action,
      resourceType: entry.resourceType, resourceId: entry.resourceId ?? undefined, changedFields: entry.changedFields,
    });
  } catch {
    // Auditing must not mask the primary result, but failures are surfaced in logs.
    logger.error({ action: entry.action, resourceType: entry.resourceType }, 'Audit log write failed');
  }
}
