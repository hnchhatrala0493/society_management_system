import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Env } from '../config/env';
import { Upload } from '../models/guard';
import { hmac, safeEqualHex, sha256 } from '../utils/crypto';
import { ResidentMedia, Visitor } from '../models/shared';
import { errors } from '../utils/http';
import { audit } from './audit.service';
import type { GuardContext } from './visitor.service';

export const UPLOAD_PURPOSES = ['visitor-photo', 'incident-attachment', 'profile-photo', 'parcel-photo'] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const kinds = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: (b: Buffer) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { mime: 'application/pdf', ext: 'pdf', test: (b: Buffer) => b.subarray(0, 5).toString('ascii') === '%PDF-' },
] as const;

/** Detects file type from content (magic bytes), never from the client-supplied name or MIME type. */
export function detectKind(buffer: Buffer, purpose: UploadPurpose) {
  const kind = kinds.find(item => item.test(buffer));
  if (!kind) throw errors.invalid('UNSUPPORTED_FILE_TYPE', 'Only JPEG, PNG, WEBP images (or PDF for incident attachments) are allowed');
  if (kind.mime === 'application/pdf' && purpose !== 'incident-attachment') throw errors.invalid('UNSUPPORTED_FILE_TYPE', 'PDF is only allowed for incident attachments');
  return kind;
}

export class StorageService {
  private s3?: Promise<{ client: import('@aws-sdk/client-s3').S3Client; module: typeof import('@aws-sdk/client-s3') }>;
  constructor(private env: Env) {}

  private async s3Client() {
    this.s3 ??= import('@aws-sdk/client-s3').then(module => ({ module, client: new module.S3Client({ region: this.env.AWS_REGION,
      // Other providers may reject the checksum headers the AWS SDK adds by default.
      ...(this.env.S3_ENDPOINT ? { endpoint: this.env.S3_ENDPOINT, forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
        requestChecksumCalculation: 'WHEN_REQUIRED' as const, responseChecksumValidation: 'WHEN_REQUIRED' as const } : {}),
      ...(this.env.AWS_ACCESS_KEY_ID && this.env.AWS_SECRET_ACCESS_KEY ? { credentials: { accessKeyId: this.env.AWS_ACCESS_KEY_ID, secretAccessKey: this.env.AWS_SECRET_ACCESS_KEY } } : {}) }) }));
    return this.s3;
  }

  private localPath(key: string) {
    const root = path.resolve(this.env.UPLOAD_DIR);
    const target = path.resolve(root, key);
    if (!target.startsWith(root + path.sep)) throw errors.invalid('INVALID_STORAGE_KEY', 'Invalid storage key');
    return target;
  }

  async upload(ctx: GuardContext, purpose: UploadPurpose, buffer: Buffer) {
    if (this.env.STORAGE_PROVIDER === 'none') throw errors.unavailable('File storage is not configured');
    if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) throw errors.invalid('INVALID_FILE_SIZE', 'File must be between 1 byte and 5 MB');
    const kind = detectKind(buffer, purpose);
    const key = `guard/${ctx.assignment.societyId}/${purpose}/${randomUUID()}.${kind.ext}`;
    if (this.env.STORAGE_PROVIDER === 's3') {
      const { client, module } = await this.s3Client();
      await client.send(new module.PutObjectCommand({ Bucket: this.env.STORAGE_BUCKET, Key: key, Body: buffer, ContentType: kind.mime,
        // Other providers encrypt on their own terms; several refuse this AWS header.
        ...(this.env.S3_ENDPOINT ? {} : { ServerSideEncryption: 'AES256' as const }) }));
    } else {
      const target = this.localPath(key);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buffer, { flag: 'wx' });
    }
    const row = await Upload.create({ societyId: ctx.assignment.societyId, uploadedBy: ctx.userId, purpose, provider: this.env.STORAGE_PROVIDER,
      storageKey: key, mime: kind.mime, bytes: buffer.length, sha256: sha256(buffer) });
    await audit({ actorId: ctx.userId, societyId: ctx.assignment.societyId, action: 'guard.upload.created', resourceType: 'upload', resourceId: row._id });
    return { id: String(row._id), storageKey: key, mime: kind.mime, bytes: buffer.length, purpose };
  }

  /** Streams an upload only to guards of the same society. */
  async read(ctx: GuardContext, id: string) {
    return this.open(await Upload.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean());
  }

  /** The file behind a visitor's photoKey, within one society. */
  async readKey(societyId: string, storageKey: string) {
    return this.open(await Upload.findOne({ societyId, storageKey }).lean());
  }

  private async open(row: { provider: string; storageKey: string; mime: string } | null) {
    if (!row) throw errors.notFound('File');
    if (row.provider === 's3') {
      const { client, module } = await this.s3Client();
      const object = await client.send(new module.GetObjectCommand({ Bucket: this.env.STORAGE_BUCKET, Key: row.storageKey }));
      return { mime: row.mime, body: Buffer.from(await object.Body!.transformToByteArray()) };
    }
    return { mime: row.mime, body: await readFile(this.localPath(row.storageKey)) };
  }

  /**
   * Short-lived URL for an upload of the guard's society. S3 objects get a
   * presigned GET; local (development) files get an HMAC-signed path that
   * `readSigned` verifies. Nothing is ever publicly listable.
   */
  async signedUrl(ctx: GuardContext, id: string, apiBase: string) {
    const row = await Upload.findOne({ _id: id, societyId: ctx.assignment.societyId }).lean();
    if (!row) throw errors.notFound('File');
    const ttl = this.env.SIGNED_URL_TTL_SECONDS;
    const expiresAt = new Date(Date.now() + ttl * 1000);
    if (row.provider === 's3') {
      const { client, module } = await this.s3Client();
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
      const url = await getSignedUrl(client, new module.GetObjectCommand({ Bucket: this.env.STORAGE_BUCKET, Key: row.storageKey }), { expiresIn: ttl });
      return { url, expiresAt, mime: row.mime };
    }
    const expires = Math.floor(expiresAt.getTime() / 1000);
    const signature = hmac(this.env.AUTH_HASH_SECRET, 'guard-file', String(row._id), String(expires));
    return { url: `${apiBase}/files/${String(row._id)}?expires=${expires}&signature=${signature}`, expiresAt, mime: row.mime };
  }

  async readSigned(id: string, expires: number, signature: string) {
    const expected = hmac(this.env.AUTH_HASH_SECRET, 'guard-file', id, String(expires));
    if (expires * 1000 < Date.now() || !safeEqualHex(signature, expected)) throw errors.forbidden('SIGNED_URL_INVALID', 'Link expired or invalid');
    const row = await Upload.findById(id).lean();
    if (!row || row.provider !== 'local') throw errors.notFound('File');
    return { mime: row.mime, body: await readFile(this.localPath(row.storageKey)) };
  }

  /**
   * Retention: visitor and parcel photos are kept UPLOAD_RETENTION_DAYS,
   * incident attachments at least a year, profile photos while in use.
   */
  async purgeExpired(batch = 100) {
    const now = Date.now();
    const days = this.env.UPLOAD_RETENTION_DAYS;
    const rows = await Upload.find({ $or: [
      { purpose: { $in: ['visitor-photo', 'parcel-photo'] }, createdAt: { $lt: new Date(now - days * 86_400_000) } },
      { purpose: 'incident-attachment', createdAt: { $lt: new Date(now - Math.max(days, 365) * 86_400_000) } },
    ] }).limit(batch).lean();
    for (const row of rows) {
      try {
        if (row.provider === 's3') {
          const { client, module } = await this.s3Client();
          await client.send(new module.DeleteObjectCommand({ Bucket: this.env.STORAGE_BUCKET, Key: row.storageKey }));
        } else {
          await rm(this.localPath(row.storageKey), { force: true });
        }
        const shown = await Visitor.distinct('_id', { societyId: row.societyId, photoKey: row.storageKey });
        if (shown.length) await ResidentMedia.deleteMany({ kind: 'VISITOR', ownerId: { $in: shown as never } });
        await Visitor.updateMany({ societyId: row.societyId, photoKey: row.storageKey }, { $unset: { photoKey: 1 } });
        await Upload.deleteOne({ _id: row._id });
      } catch {
        // Leave the record; the next run retries.
      }
    }
    return rows.length;
  }
}
