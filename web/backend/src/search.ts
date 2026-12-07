import { Types } from 'mongoose';
import { z } from 'zod';
import type { Request } from 'express';
import { User } from '../../../backend/src/auth/models';
import { Delivery, Flat, MaintenanceRequest, Notice, SocietyMembership, Visitor } from '../../../backend/src/resident/models';
import { publishedStatus } from '../../../backend/src/notices/visibility';
import { Vehicle } from './dashboard.models';
import { audit } from './setup/service';
import { requireActiveSociety, type Permission } from './access';

const query = z.strictObject({ q: z.string().trim().min(2).max(80) });
const outputs = z.array(z.object({ id: z.string(), category: z.string(), label: z.string(), path: z.string() }));

export function searchRoute(identity: (request: Request) => Promise<{ claims: { sub: string }; adminActiveSocietyId?: string; platform?: boolean }>) {
  return {
    path: '/admin/search', method: 'get' as const, authenticated: true, permission: 'dashboard:read', output: outputs,
    queryParameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 80 } }],
    async run(req: Request) {
      const { q } = query.parse(req.query);
      const actor = await identity(req);
      const context = await requireActiveSociety(actor.claims.sub, actor.adminActiveSocietyId);
      const societyId = context.id;
      if (actor.platform) await audit({ id: actor.claims.sub, platform: true }, societyId, 'society.search.viewed');
      const term = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const allowed = (permission: Permission) => context.permissions.includes(permission);
      const groups = await Promise.all([
        allowed('residents:read') ? SocietyMembership.aggregate<{ id: string; label: string }>([
          { $match: { societyId: new Types.ObjectId(societyId) } },
          { $group: { _id: '$userId' } },
          { $lookup: { from: User.collection.name, localField: '_id', foreignField: '_id', pipeline: [
            { $match: { fullName: term } }, { $project: { fullName: 1 } },
          ], as: 'user' } },
          { $unwind: '$user' }, { $sort: { 'user.fullName': 1, _id: 1 } }, { $limit: 5 },
          { $project: { _id: 0, id: { $toString: '$_id' }, label: '$user.fullName' } },
        ]).then(rows => rows.map(row => ({ ...row, category: 'Residents', path: '/residents' }))) : [],
        allowed('residents:read') ? Flat.find({ societyId, flatNumber: term }).select('flatNumber').sort({ flatNumber: 1, _id: 1 }).limit(5).lean()
          .then(rows => rows.map(row => ({ id: String(row._id), label: row.flatNumber, category: 'Flats', path: '/residents' }))) : [],
        allowed('visitors:read') ? Visitor.find({ societyId, fullName: term }).select('fullName').sort({ createdAt: -1, _id: -1 }).limit(5).lean()
          .then(rows => rows.map(row => ({ id: String(row._id), label: row.fullName ?? '', category: 'Visitors', path: '/visitors' }))) : [],
        allowed('deliveries:read') ? Delivery.find({ societyId, carrier: term }).select('carrier').sort({ createdAt: -1, _id: -1 }).limit(5).lean()
          .then(rows => rows.map(row => ({ id: String(row._id), label: row.carrier ?? '', category: 'Deliveries', path: '/deliveries' }))) : [],
        allowed('maintenance:read') ? MaintenanceRequest.find({ societyId, title: term }).select('title').sort({ createdAt: -1, _id: -1 }).limit(5).lean()
          .then(rows => rows.map(row => ({ id: String(row._id), label: row.title ?? '', category: 'Maintenance', path: '/maintenance' }))) : [],
        allowed('notices:read') ? Notice.find({ societyId, title: term, publishedAt: { $lte: new Date() }, status: publishedStatus } as never).select('title').sort({ publishedAt: -1, _id: -1 }).limit(5).lean()
          .then(rows => rows.map(row => ({ id: String(row._id), label: row.title ?? '', category: 'Notices', path: '/notices' }))) : [],
        allowed('parking:read') ? Vehicle.find({ societyId, registrationNumber: term, deletedAt: { $exists: false } } as never).select('registrationNumber').sort({ registrationNumber: 1, _id: 1 }).limit(5).lean()
          .then(rows => rows.map(row => ({ id: String(row._id), label: row.registrationNumber, category: 'Vehicles', path: '/parking' }))) : [],
      ]);
      return groups.flat();
    },
  };
}
