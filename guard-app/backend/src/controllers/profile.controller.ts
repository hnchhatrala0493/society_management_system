import type { Services } from '../services';
import type { HandlerInput } from '../types';
import type { selectAssignmentBody, updateProfileBody, updateSettingsBody } from '../validators/profile.validators';
import type { idParams } from '../validators/common';
import { errors } from '../utils/http';

type In<B = undefined, P = undefined> = HandlerInput<B, undefined, P>;
export const profileController = (s: Services) => {
  const current = async (identity: In['identity']) => (await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId)).assignment;
  return {
    profile: async ({ identity }: In) => ({ data: await s.profile.profile(identity, await current(identity)) }),
    updateProfile: async ({ identity, body }: In<typeof updateProfileBody>) => ({ data: await s.profile.update(identity, await current(identity), body), message: 'Profile updated' }),
    assignments: async ({ identity }: In) => {
      const resolved = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
      return { data: { assignment: resolved.assignment ?? null, assignments: resolved.assignments } };
    },
    settings: async ({ identity }: In) => ({ data: await s.profile.preferences(identity.userId) }),
    updateSettings: async ({ identity, body }: In<typeof updateSettingsBody>) => ({ data: await s.profile.updateSettings(identity.userId, body), message: 'Settings updated' }),
    societies: async ({ identity }: In) => ({ data: { items: await s.profile.societies(identity.userId) } }),
    gates: async ({ identity, params }: In<undefined, typeof idParams>) => ({ data: { items: await s.profile.gates(identity.userId, params.id) } }),
    select: async ({ identity, body }: In<typeof selectAssignmentBody>) => {
      let shiftId: string;
      if ('shiftId' in body) shiftId = body.shiftId;
      else {
        const { assignments } = await s.assignments.current(identity.userId);
        const match = assignments.find(row => row.societyId === body.societyId && row.gateId === body.gateId);
        if (!match) throw errors.assignmentRequired();
        shiftId = match.id;
      }
      return { data: await s.assignments.select(identity.userId, identity.sessionId, shiftId), message: 'Assignment selected' };
    },
    currentAssignment: async ({ identity }: In) => {
      const resolved = await s.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
      if (!resolved.assignment) throw resolved.assignments.length ? errors.selectAssignment() : errors.assignmentRequired();
      return { data: resolved.assignment };
    },
  };
};
