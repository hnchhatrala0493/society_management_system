import { model, Schema } from 'mongoose';

const societyId = { type: Schema.Types.ObjectId, ref: 'Society', required: true };
const options = { strict: 'throw', timestamps: true } as const;
export const CommunityEvent = model('CommunityEvent', new Schema({
  societyId, title: { type: String, required: true, trim: true }, venue: String, image: String,
  startsAt: { type: Date, required: true },
  status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'CANCELLED'], required: true },
}, options).index({ societyId: 1, status: 1, startsAt: 1 }));
export const AmenityBooking = model('AmenityBooking', new Schema({
  societyId, userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  amenityId: { type: Schema.Types.ObjectId, ref: 'Amenity', required: true },
  startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'], required: true },
}, options).index({ societyId: 1, status: 1, startsAt: 1 }));
export const Vehicle = model('Vehicle', new Schema({
  societyId, flatId: { type: Schema.Types.ObjectId, ref: 'Flat', required: true },
  registrationNumber: { type: String, required: true, uppercase: true, trim: true },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', required: true },
}, options).index({ societyId: 1, registrationNumber: 1 }, { unique: true }).index({ societyId: 1, status: 1 }));
export const SecurityGuard = model('SecurityGuard', new Schema({
  societyId, userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['ACTIVE', 'INACTIVE'], required: true },
  agencyName: String, supervisorUserId: { type: Schema.Types.ObjectId, ref: 'User' }, employeeCode: String, photo: String,
}, options).index({ societyId: 1, userId: 1 }, { unique: true }).index({ societyId: 1, status: 1 }));
export const dashboardModels = [CommunityEvent, AmenityBooking, Vehicle, SecurityGuard];
