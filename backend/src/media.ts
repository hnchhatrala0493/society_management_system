import { model, Schema } from 'mongoose';
import { HttpError } from './http.js';

/*
 * Small private images (vehicle, family member, parking violation, event, amenity, daily help, visitor at the gate). One image per record; uploading again replaces it.
 * Shared by the Resident and Admin APIs, so this module imports no platform or Admin Web model.
 */
const oid = Schema.Types.ObjectId;
export const mediaKinds = ['VEHICLE', 'FAMILY', 'VIOLATION', 'EVENT', 'AMENITY', 'DAILY_HELP', 'VISITOR'] as const;
export type MediaKind = typeof mediaKinds[number];
export const ResidentMedia = model('ResidentMedia', new Schema({
  societyId: { type: oid, ref: 'Society', required: true }, kind: { type: String, enum: mediaKinds, required: true }, ownerId: { type: oid, required: true },
  mime: { type: String, required: true }, bytes: { type: Number, required: true }, content: { type: Buffer, required: true }, uploadedBy: { type: oid, ref: 'User', required: true },
}, { collection: 'residentmedia', timestamps: true, strict: 'throw' }).index({ kind: 1, ownerId: 1 }, { unique: true }));

export const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const IMAGE_LIMIT = 512 * 1024;

/** The type found in the file's own bytes; a client's file name or content type is never trusted. */
export function detectFile(content: Buffer) {
  const ascii = content.subarray(0, 12).toString('latin1');
  if (content.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (ascii.startsWith('RIFF') && ascii.slice(8) === 'WEBP') return 'image/webp';
  if (ascii.startsWith('%PDF-')) return 'application/pdf';
  return null;
}

export async function saveMedia(kind: MediaKind, owner: { societyId: string; ownerId: string; uploadedBy: string }, content: Buffer) {
  const mime = detectFile(content);
  if (!mime || !imageTypes.includes(mime) || content.length > IMAGE_LIMIT) throw new HttpError(400, 'INVALID_IMAGE', 'Use a JPEG, PNG or WebP image of at most 512 KB');
  await ResidentMedia.updateOne({ kind, ownerId: owner.ownerId }, { $set: { ...owner, kind, mime, bytes: content.length, content } }, { upsert: true, runValidators: true });
}

export async function readMedia(kind: MediaKind, societyId: string, ownerId: string) {
  const row = await ResidentMedia.findOne({ kind, societyId, ownerId });
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Photo unavailable');
  return { mime: row.mime, content: Buffer.from(row.content) };
}
export const withMedia = async (kind: MediaKind, ownerIds: unknown[]) =>
  new Set((await ResidentMedia.find({ kind, ownerId: { $in: ownerIds } as never }).select('ownerId').lean()).map(row => String(row.ownerId)));
