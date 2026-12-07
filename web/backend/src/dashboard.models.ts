import { model, Schema } from 'mongoose';
import { AmenityBooking, amenityModels } from '../../../backend/src/amenities/models';
import { billingModels } from '../../../backend/src/billing/models';
import { CommunityEvent, eventModels } from '../../../backend/src/events/models';
import { Vehicle, vehicleModels } from '../../../backend/src/vehicles/models';
import { FamilyMember } from '../../../backend/src/family/models';
import { ResidentMedia } from '../../../backend/src/media';

const societyId = { type: Schema.Types.ObjectId, ref: 'Society', required: true };
const options = { strict: 'throw', timestamps: true } as const;
// Shared with the Resident API.
export { AmenityBooking, CommunityEvent, Vehicle };
export const SecurityGuard = model('SecurityGuard', new Schema({
  societyId, userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], required: true },
  agencyName: String, supervisorUserId: { type: Schema.Types.ObjectId, ref: 'User' }, employeeCode: String, photo: String,
}, options).index({ societyId: 1, userId: 1 }, { unique: true }).index({ societyId: 1, status: 1 }));
export const dashboardModels = [...eventModels, ...amenityModels, ...billingModels, SecurityGuard, ...vehicleModels, FamilyMember, ResidentMedia];
