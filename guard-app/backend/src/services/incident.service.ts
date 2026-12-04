import { Types } from 'mongoose';
import { GUARD_ROLE, INCIDENT_NOTIFY_ROLES, NOTIFICATION_TYPES, REALTIME_EVENTS } from '../constants';
import { AdminGrant, SecurityGuard, SecurityIncident } from '../models/shared';
import { deterministicId } from '../utils/crypto';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { publish, rooms } from '../sockets/publisher';
import { audit } from './audit.service';
import { notify } from './notification.service';
import type { GuardContext, VisitorService } from './visitor.service';
import { filter as q } from '../utils/query';

type IncidentRow = NonNullable<Awaited<ReturnType<typeof SecurityIncident.findOne>>> & { createdAt: Date };
function view(row: IncidentRow, viewerId: string) {
  return { id: String(row._id), title: row.title, category: row.category ?? 'Other', description: row.details ?? '', priority: row.severity,
    location: row.location ?? null, attachmentKeys: row.attachmentKeys ?? [], gateId: row.gateId ? String(row.gateId) : null,
    reportedBy: { id: String(row.reportedBy), isMe: String(row.reportedBy) === viewerId }, reportedAt: row.incidentAt, createdAt: row.createdAt,
    resolutionStatus: row.status, comments: (row.comments ?? []).map(item => ({ id: String(item._id), body: item.body, authorRole: item.authorRole ?? null,
      isMine: String(item.authorId) === viewerId, createdAt: item.createdAt })) };
}

export class IncidentService {
  constructor(private visitors: VisitorService) {}

  async create(ctx: GuardContext, input: { clientRequestId: string; category: string; title?: string; description: string; priority: 'LOW' | 'MEDIUM' | 'HIGH';
    location: string; incidentAt?: Date; attachmentKeys?: string[] }) {
    const { societyId } = ctx.assignment;
    for (const key of input.attachmentKeys ?? []) await this.visitors.verifyUpload(societyId, key, ['incident-attachment']);
    const now = new Date();
    if (input.incidentAt && input.incidentAt.getTime() > now.getTime() + 5 * 60_000) throw errors.invalid('INVALID_INCIDENT_TIME', 'Incident time cannot be in the future');
    const id = new Types.ObjectId(deterministicId('guard-incident', societyId, ctx.userId, input.clientRequestId));
    try {
      await SecurityIncident.create({ _id: id, societyId, reportedBy: ctx.userId, gateId: ctx.assignment.gateId, guardId: ctx.assignment.guardId,
        title: input.title ?? `${input.category} incident at ${input.location}`, incidentAt: input.incidentAt ?? now, severity: input.priority,
        status: 'OPEN', details: input.description, category: input.category, location: input.location, attachmentKeys: input.attachmentKeys,
        clientRequestId: input.clientRequestId });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const existing = await SecurityIncident.findOne({ _id: id, societyId }).lean<IncidentRow>();
      if (!existing) throw errors.conflict('IDEMPOTENCY_CONFLICT', 'clientRequestId was already used');
      return { incident: view(existing, ctx.userId), duplicate: true };
    }
    const row = (await SecurityIncident.findById(id).lean<IncidentRow>())!;
    // Notify authorized Society Admin roles and the guard's supervisor.
    const [admins, guard] = await Promise.all([
      AdminGrant.find({ societyId, status: 'APPROVED', role: { $in: INCIDENT_NOTIFY_ROLES }, revokedAt: { $exists: false } }).select('userId').lean(),
      SecurityGuard.findById(ctx.assignment.guardId).select('supervisorUserId').lean(),
    ]);
    const recipients = [...admins.map(row => String(row.userId)), ...(guard?.supervisorUserId ? [String(guard.supervisorUserId)] : [])].filter(id => id !== ctx.userId);
    await notify({ userIds: recipients, societyId, app: 'resident', type: NOTIFICATION_TYPES.incidentReported,
      title: `${input.priority} priority security incident`, message: `${row.title} — reported at ${ctx.assignment.gateName}.`, resourceType: 'incident', resourceId: String(id) });
    await audit({ actorId: ctx.userId, societyId, action: 'guard.incident.reported', resourceType: 'security_incident', resourceId: id });
    // Other guards of the society see it without polling; the payload carries no reporter-specific fields.
    publish([rooms.society(societyId)], REALTIME_EVENTS.incidentUpdated, { incidentId: String(id), status: row.status, severity: row.severity, change: 'CREATED' });
    return { incident: view(row, ctx.userId), duplicate: false };
  }

  async list(ctx: GuardContext, query: PageInput & { from?: Date; to?: Date; status?: string; priority?: string; category?: string; mine?: string }) {
    const filter = { societyId: ctx.assignment.societyId, ...(query.status ? { status: query.status } : {}), ...(query.priority ? { severity: query.priority } : {}),
      ...(query.category ? { category: query.category } : {}), ...(query.mine === 'true' ? { reportedBy: ctx.userId } : {}),
      ...(query.from || query.to ? { incidentAt: { ...(query.from ? { $gte: query.from } : {}), ...(query.to ? { $lt: query.to } : {}) } } : {}) };
    const [rows, total] = await Promise.all([
      SecurityIncident.find(q(filter)).sort({ incidentAt: -1, _id: -1 }).skip(skip(query)).limit(query.limit).lean<IncidentRow[]>(),
      SecurityIncident.countDocuments(q(filter)),
    ]);
    return pageResult(rows.map(row => view(row, ctx.userId)), total, query);
  }

  async get(ctx: GuardContext, id: string) {
    const row = await SecurityIncident.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean<IncidentRow>();
    if (!row) throw errors.notFound('Incident');
    return view(row, ctx.userId);
  }

  async comment(ctx: GuardContext, id: string, body: string) {
    const row = await SecurityIncident.findOneAndUpdate({ _id: id, societyId: ctx.assignment.societyId, 'comments.99': { $exists: false } },
      { $push: { comments: { authorId: ctx.userId, authorRole: GUARD_ROLE, body, createdAt: new Date() } } }, { returnDocument: 'after' }).lean<IncidentRow>();
    if (!row) {
      if (!await SecurityIncident.exists({ _id: id, societyId: ctx.assignment.societyId })) throw errors.notFound('Incident');
      throw errors.conflict('COMMENT_LIMIT', 'Comment limit reached for this incident');
    }
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.incident.commented', resourceType: 'security_incident', resourceId: id });
    publish([rooms.society(ctx.assignment.societyId)], REALTIME_EVENTS.incidentUpdated, { incidentId: id, status: row.status, severity: row.severity, change: 'UPDATE_ADDED' });
    return view(row, ctx.userId);
  }
}
