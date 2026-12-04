import { z } from 'zod';
import { clientRequestId, isoDate } from './common';

export const SYNC_OPERATIONS = ['visitor.create', 'visitor.check-in', 'visitor.check-out', 'visitor.cancel', 'parcel.create', 'parcel.collect',
  'staff.check-in', 'staff.check-out', 'vehicle.check-in', 'vehicle.check-out', 'incident.create'] as const;
export const syncBatchBody = z.strictObject({
  deviceId: z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(),
  records: z.array(z.strictObject({
    clientRecordId: clientRequestId,
    operation: z.enum(SYNC_OPERATIONS),
    clientTimestamp: isoDate.optional(),
    payload: z.record(z.string(), z.unknown()),
  })).min(1).max(50),
});
export const syncChangesQuery = z.strictObject({ since: isoDate, limit: z.coerce.number().int().min(1).max(200).default(100) });
