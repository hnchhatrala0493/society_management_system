import { HttpError } from './http.js';
import { allows, authorityFor } from './access/authority.js';
import { Society, SocietyMembership } from './resident/models.js';
import { membershipContext, type Identity } from './resident/service.js';
import { rulesOf, settingsDocument } from './society-settings/rules.js';

/*
 * The resident's active flat and what they may manage in it. Society, block and flat always come from the approved
 * membership selected in the session, never from the request.
 *
 * Primary member: the flat's earliest-approved owner; when no owner lives in the app, the earliest-approved tenant.
 *  - family members: only the primary member, with family:manage.
 *  - vehicles: any approved owner of the flat, or the primary member, with vehicles:manage.
 *  - daily help: the same people, with daily-help:manage.
 */
export async function activeFlat(identity: Identity, module?: 'notices' | 'parking' | 'billing' | 'events' | 'amenities' | 'dailyHelp') {
  const { active, allowed } = await membershipContext(identity);
  if (!active && allowed.length) throw new HttpError(409, 'SELECT_MEMBERSHIP', 'Select one of your flats to continue');
  if (!active) throw new HttpError(403, 'MEMBERSHIP_REQUIRED', 'An approved membership is required');
  if (module) {
    const society = await Society.findById(active.society.id).select('moduleConfig').lean();
    const rules = module === 'events' || module === 'notices' ? await rulesOf(active.society.id) : null;
    if ((society?.moduleConfig as Record<string, boolean> | undefined)?.[module] === false || (module === 'events' && !rules!.events.enabled) || (module === 'notices' && !rules!.noticeBoard.enabled)
      || (module === 'dailyHelp' && (await settingsDocument(active.society.id))?.dailyHelpEnabled === false)) throw new HttpError(403, 'MODULE_DISABLED', 'This feature is switched off for your society');
  }
  return { userId: identity.claims.sub, societyId: active.society.id, blockId: active.block.id, flatId: active.flat.id, flat: active.flat.formattedNumber,
    membershipId: active.id, residentType: active.residentType };
}
export type ActiveFlat = Awaited<ReturnType<typeof activeFlat>>;

export async function primaryMemberId(societyId: string, flatId: string) {
  const rows = await SocietyMembership.find({ societyId, flatId, status: 'APPROVED', residentType: { $in: ['OWNER', 'TENANT'] },
    $or: [{ moveOutDate: null }, { moveOutDate: { $gt: new Date() } }] }).select('userId residentType approvedAt').lean();
  const rank = (row: typeof rows[number]) => (row.residentType === 'OWNER' ? 0 : 1);
  const since = (row: typeof rows[number]) => +(row.approvedAt ?? row._id.getTimestamp());
  const first = rows.sort((a, b) => rank(a) - rank(b) || since(a) - since(b) || String(a._id).localeCompare(String(b._id)))[0];
  return first ? String(first.userId) : null;
}

export async function householdRights(flat: ActiveFlat) {
  const [primary, authority] = await Promise.all([primaryMemberId(flat.societyId, flat.flatId), authorityFor(flat.userId, flat.societyId)]);
  // Only what the resident holds on this very flat counts; society-wide staff rights do not make someone a household manager.
  const own = { ...authority, entries: authority.entries.filter(entry => entry.flatId === flat.flatId) };
  const isPrimary = primary === flat.userId;
  return { isPrimary, primaryMemberId: primary, canManageFamily: isPrimary && allows(own, 'family:manage', flat.flatId),
    canManageVehicles: (isPrimary || flat.residentType === 'OWNER') && allows(own, 'vehicles:manage', flat.flatId),
    canManageDailyHelp: (isPrimary || flat.residentType === 'OWNER') && allows(own, 'daily-help:manage', flat.flatId) };
}
export async function requireHousehold(flat: ActiveFlat, right: 'canManageFamily' | 'canManageVehicles' | 'canManageDailyHelp') {
  const rights = await householdRights(flat);
  if (!rights[right]) throw new HttpError(403, 'PRIMARY_MEMBER_REQUIRED', right === 'canManageFamily'
    ? 'Only the primary member of the flat can manage family members' : 'Only an owner or the primary member of the flat can manage ' + (right === 'canManageVehicles' ? 'vehicles' : 'daily help'));
  return rights;
}
