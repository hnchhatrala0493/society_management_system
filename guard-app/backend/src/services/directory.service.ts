import { Types } from 'mongoose';
import { Block, DomesticStaff, Flat, Floor, SocietyMembership, User, Vehicle, Wing, WingFloorPlacement } from '../models/shared';
import { errors } from '../utils/http';
import { pageResult, skip, type PageInput } from '../utils/pagination';
import { displayName } from './pass.service';
import type { GuardContext } from './visitor.service';
import { filter as q } from '../utils/query';

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const occupancyFilter = (societyId: string) => ({ societyId, status: 'APPROVED' as const, $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] });

/**
 * Directory views expose only what a guard needs to route a visitor: flat
 * labels and resident display names (first name + initial). No contact data.
 */
export class DirectoryService {
  async wings(ctx: GuardContext) {
    const { societyId } = ctx.assignment;
    const [blocks, wings] = await Promise.all([
      Block.find({ societyId, status: 'ACTIVE' }).sort({ blockCode: 1 }).lean(),
      Wing.find({ societyId, status: 'ACTIVE' }).sort({ code: 1 }).lean(),
    ]);
    return { buildings: blocks.map(block => ({ id: String(block._id), name: block.blockName, code: block.blockCode, totalFloors: block.totalFloors,
      wings: wings.filter(wing => wing.blockId.equals(block._id)).map(wing => ({ id: String(wing._id), name: wing.name, code: wing.code })) })) };
  }

  private async residentsByFlat(societyId: string, flatIds: Types.ObjectId[]) {
    const members = await SocietyMembership.find(q({ ...occupancyFilter(societyId), flatId: { $in: flatIds } })).select('userId flatId residentType').lean();
    const users = await User.find({ _id: { $in: members.map(row => row.userId) }, status: 'active' }).select('fullName').lean();
    const names = new Map(users.map(row => [String(row._id), row.fullName]));
    const result = new Map<string, { displayName: string; residentType: string }[]>();
    for (const member of members) {
      if (!names.has(String(member.userId))) continue;
      const list = result.get(String(member.flatId)) ?? [];
      list.push({ displayName: displayName(names.get(String(member.userId))), residentType: member.residentType });
      result.set(String(member.flatId), list);
    }
    return result;
  }

  async flats(ctx: GuardContext, query: PageInput & { blockId?: string; wingId?: string; search?: string; occupied?: boolean; floorNumber?: number }) {
    const { societyId } = ctx.assignment;
    const blocks = await Block.find({ societyId, status: 'ACTIVE', ...(query.blockId ? { _id: query.blockId } : {}) }).select('blockName blockCode').lean();
    const filter: Record<string, unknown> = { societyId, status: 'ACTIVE', blockId: { $in: blocks.map(row => row._id) } };
    if (query.wingId) {
      const wing = await Wing.findOne({ _id: query.wingId, societyId, status: 'ACTIVE' }).lean();
      if (!wing) throw errors.notFound('Wing');
      const placements = await WingFloorPlacement.find({ societyId, wingId: wing._id }).select('floorId').lean();
      const floors = await Floor.find({ _id: { $in: placements.map(row => row.floorId) }, societyId }).select('blockId floorNumber').lean();
      filter.$or = floors.length ? floors.map(floor => ({ blockId: floor.blockId, floorNumber: floor.floorNumber })) : [{ _id: null }];
    }
    if (query.search) filter.flatNumber = new RegExp(escape(query.search.toUpperCase()));
    if (query.floorNumber !== undefined) filter.floorNumber = query.floorNumber;
    if (query.occupied !== undefined) {
      const occupied = await SocietyMembership.distinct('flatId', q(occupancyFilter(societyId)));
      filter._id = query.occupied ? { $in: occupied } : { $nin: occupied };
    }
    const [rows, total] = await Promise.all([
      Flat.find(filter).sort({ blockId: 1, floorNumber: 1, flatNumber: 1 }).skip(skip(query)).limit(query.limit).lean(),
      Flat.countDocuments(filter),
    ]);
    const residents = await this.residentsByFlat(societyId, rows.map(row => row._id));
    return pageResult(rows.map(row => {
      const block = blocks.find(item => item._id.equals(row.blockId))!;
      const list = residents.get(String(row._id)) ?? [];
      return { id: String(row._id), label: row.flatNumber.startsWith(block.blockCode + '-') ? row.flatNumber : block.blockCode + '-' + row.flatNumber,
        flatNumber: row.flatNumber, floorNumber: row.floorNumber, building: { id: String(block._id), name: block.blockName, code: block.blockCode },
        occupied: list.length > 0, residentCount: list.length, primaryResident: list[0]?.displayName ?? null };
    }), total, query);
  }

  async flat(ctx: GuardContext, id: string) {
    const { societyId } = ctx.assignment;
    const flat = await Flat.findOne({ _id: id, societyId, status: 'ACTIVE' }).lean();
    if (!flat) throw errors.notFound('Flat');
    const [block, residents, vehicles, staff] = await Promise.all([
      Block.findOne({ _id: flat.blockId, societyId }).lean(),
      this.residentsByFlat(societyId, [flat._id]),
      Vehicle.find(q({ societyId, flatId: flat._id, status: 'ACTIVE', approvalStatus: { $in: [null, 'APPROVED'] } })).select('registrationNumber').lean(),
      DomesticStaff.countDocuments({ societyId, flatIds: flat._id, status: 'ACTIVE' }),
    ]);
    const list = residents.get(String(flat._id)) ?? [];
    return { id: String(flat._id), label: block ? (flat.flatNumber.startsWith(block.blockCode + '-') ? flat.flatNumber : block.blockCode + '-' + flat.flatNumber) : flat.flatNumber,
      flatNumber: flat.flatNumber, floorNumber: flat.floorNumber, building: block ? { id: String(block._id), name: block.blockName, code: block.blockCode } : null,
      occupied: list.length > 0, residents: list, registeredVehicles: vehicles.map(row => row.registrationNumber), domesticStaffCount: staff };
  }

  async searchResidents(ctx: GuardContext, query: { q: string; limit: number }) {
    const { societyId } = ctx.assignment;
    const pattern = new RegExp(escape(query.q), 'i');
    const flatMatches = await Flat.find({ societyId, status: 'ACTIVE', flatNumber: new RegExp(escape(query.q.toUpperCase())) }).select('_id').limit(query.limit).lean();
    const members = await SocietyMembership.find(q(occupancyFilter(societyId))).select('userId flatId').lean();
    const users = await User.find({ _id: { $in: members.map(row => row.userId) }, status: 'active', fullName: pattern }).select('_id').limit(query.limit).lean();
    const userIds = new Set(users.map(row => String(row._id)));
    const flatIds = [...new Set([...flatMatches.map(row => String(row._id)), ...members.filter(row => userIds.has(String(row.userId))).map(row => String(row.flatId))])].slice(0, query.limit);
    const results = await Promise.all(flatIds.map(flatId => this.flat(ctx, flatId).catch(() => null)));
    return { items: results.filter(Boolean).map(flat => ({ flatId: flat!.id, label: flat!.label, building: flat!.building, occupied: flat!.occupied, residents: flat!.residents })) };
  }

  /** Towers (blocks) of the assigned society with flat counts. */
  async towers(ctx: GuardContext) {
    const { societyId } = ctx.assignment;
    const blocks = await Block.find({ societyId, status: 'ACTIVE' }).sort({ blockCode: 1 }).lean();
    const counts = await Flat.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { societyId: new Types.ObjectId(societyId), status: 'ACTIVE', blockId: { $in: blocks.map(row => row._id) } } },
      { $group: { _id: '$blockId', count: { $sum: 1 } } },
    ]);
    return { items: blocks.map(block => ({ id: String(block._id), name: block.blockName, code: block.blockCode, totalFloors: block.totalFloors,
      unitCount: counts.find(row => row._id.equals(block._id))?.count ?? 0 })) };
  }

  /** Floors of a tower. Uses the admin-created floor records; falls back to floors derived from flats. */
  async floors(ctx: GuardContext, towerId: string) {
    const { societyId } = ctx.assignment;
    const block = await Block.findOne({ _id: towerId, societyId, status: 'ACTIVE' }).lean();
    if (!block) throw errors.notFound('Tower');
    const [floors, counts] = await Promise.all([
      Floor.find({ societyId, blockId: block._id, status: 'ACTIVE' }).sort({ floorNumber: 1 }).lean(),
      Flat.aggregate<{ _id: number; count: number }>([{ $match: { societyId: new Types.ObjectId(societyId), blockId: block._id, status: 'ACTIVE' } },
        { $group: { _id: '$floorNumber', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    ]);
    const numbers = [...new Set([...floors.map(row => row.floorNumber), ...counts.map(row => row._id)])].sort((a, b) => a - b);
    return { tower: { id: String(block._id), name: block.blockName, code: block.blockCode },
      items: numbers.map(floorNumber => {
        const floor = floors.find(row => row.floorNumber === floorNumber);
        return { id: floor ? String(floor._id) : null, floorNumber, label: floor?.label ?? (floorNumber === 0 ? 'Ground' : 'Floor ' + floorNumber),
          unitCount: counts.find(row => row._id === floorNumber)?.count ?? 0 };
      }) };
  }

  /** Units on a floor record. */
  async unitsOnFloor(ctx: GuardContext, floorId: string, query: PageInput) {
    const { societyId } = ctx.assignment;
    const floor = await Floor.findOne({ _id: floorId, societyId, status: 'ACTIVE' }).lean();
    if (!floor || !await Block.exists({ _id: floor.blockId, societyId, status: 'ACTIVE' })) throw errors.notFound('Floor');
    return this.flats(ctx, { ...query, blockId: String(floor.blockId), floorNumber: floor.floorNumber });
  }

  /** Flat search by tower (name or code) and flat number, e.g. tower=A&number=101 or q="A-101". */
  async searchUnits(ctx: GuardContext, query: PageInput & { tower?: string; number?: string; q?: string }) {
    const { societyId } = ctx.assignment;
    let tower = query.tower?.trim(), number = query.number?.trim();
    if (query.q && !tower && !number) {
      const match = /^\s*([A-Za-z0-9]+)\s*[-/ ]\s*([A-Za-z0-9]+)\s*$/.exec(query.q);
      if (match) { tower = match[1]; number = match[2]; } else number = query.q.trim();
    }
    let blockId: string | undefined;
    if (tower) {
      const pattern = new RegExp('^' + escape(tower) + '$', 'i');
      const block = await Block.findOne({ societyId, status: 'ACTIVE', $or: [{ blockCode: pattern }, { blockName: pattern }, { blockName: new RegExp('^tower\\s*' + escape(tower) + '$', 'i') }] }).lean();
      if (!block) return { items: [], pagination: { page: query.page, limit: query.limit, total: 0, totalPages: 0, hasNextPage: false } };
      blockId = String(block._id);
    }
    return this.flats(ctx, { ...query, ...(blockId ? { blockId } : {}), ...(number ? { search: number } : {}) });
  }

  /** Display-only resident list for a unit: first name + initial and resident type. */
  async unitResidents(ctx: GuardContext, flatId: string) {
    const unit = await this.flat(ctx, flatId);
    return { unitId: unit.id, label: unit.label, occupied: unit.occupied, items: unit.residents };
  }
}
