import { model, Schema, Types } from 'mongoose';
import { HttpError } from '../../../backend/src/http';
import { defaults, fields, values, type Category, type SettingValue } from './settings-registry';

type Revision = {
  category: Category; version: number; values: Record<string, SettingValue>;
  changes: Record<string, { before: SettingValue; after: SettingValue }>;
  updatedBy: Types.ObjectId; updatedByName?: string; updatedAt?: Date; reason: string; requestId: string;
};
const revision = new Schema<Revision>({
  category: { type: String, required: true },
  version: { type: Number, required: true },
  values: { type: Schema.Types.Mixed, required: true },
  changes: { type: Schema.Types.Mixed, required: true },
  updatedBy: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
  updatedByName: String,
  reason: { type: String, required: true },
  requestId: { type: String, required: true },
}, { timestamps: { createdAt: 'updatedAt', updatedAt: false }, strict: 'throw' });
revision.index({ category: 1, version: -1 }, { unique: true });
revision.index({ updatedAt: -1, _id: -1 });
export const PlatformSetting = model('PlatformSetting', revision);

export const BrandingAsset = model('PlatformBrandingAsset', new Schema({
  mime: { type: String, required: true },
  bytes: { type: Buffer, required: true, select: false },
  uploadedBy: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
}, { timestamps: true, strict: 'throw' }));

type Snapshot = { category: Category; version: number; values: Record<string, SettingValue>; updatedAt?: Date; updatedBy?: string };
type Change = { category: Category; version: number; values: unknown; reason: string; actor: { id: string; name?: string }; requestId: string };
const conflict = () => new HttpError(409, 'SETTING_VERSION_CONFLICT', 'Settings changed. Reload the category before saving again.');

export class SettingsService {
  private cache = new Map<Category, { expires: number; value: Snapshot }>();

  async get(category: Category, fresh = false): Promise<Snapshot> {
    const cached = this.cache.get(category);
    if (!fresh && cached && cached.expires > Date.now()) return cached.value;
    const latest = await PlatformSetting.findOne({ category }).sort({ version: -1 })
      .select('version values updatedAt updatedBy updatedByName').lean();
    const result = { category, version: latest?.version ?? 0,
      values: values(category).parse({ ...defaults(category), ...latest?.values }) as Record<string, SettingValue>,
      updatedAt: latest?.updatedAt, updatedBy: latest?.updatedByName || latest?.updatedBy?.toString() };
    const current = this.cache.get(category);
    if (!current || current.value.version <= result.version) {
      this.cache.set(category, { value: result, expires: Date.now() + 2000 });
    }
    return result;
  }

  async change(input: Change) {
    const current = await this.get(input.category, true);
    if (current.version !== input.version) throw conflict();
    const next = values(input.category).parse(input.values) as Record<string, SettingValue>;
    const changes = Object.fromEntries(Object.keys(next).filter(key => next[key] !== current.values[key])
      .map(key => [key, { before: current.values[key], after: next[key] }]));
    if (!Object.keys(changes).length) return current;
    for (const [key, value] of Object.entries(next)) {
      if (fields(input.category)[key]?.kind !== 'image' || typeof value !== 'string' || !value.startsWith('/')) continue;
      if (!await BrandingAsset.exists({ _id: value.split('/').at(-1) })) throw new HttpError(400, 'INVALID_BRANDING_ASSET', 'Select an existing branding image');
    }
    try {
      const stored = await new PlatformSetting({ category: input.category, version: current.version + 1, values: next, changes,
        updatedBy: new Types.ObjectId(input.actor.id), updatedByName: input.actor.name, reason: input.reason, requestId: input.requestId }).save();
      const result = { category: input.category, version: stored.version, values: next, updatedAt: stored.updatedAt,
        updatedBy: input.actor.name || input.actor.id };
      const cached = this.cache.get(input.category);
      if (!cached || cached.value.version <= result.version) this.cache.set(input.category, { value: result, expires: Date.now() + 2000 });
      return result;
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === 11000) throw conflict();
      throw error;
    }
  }

  async history(category?: Category, page = 1, key?: string) {
    const filter = { ...(category ? { category } : {}), ...(key ? { ['changes.' + key]: { $exists: true } } : {}) };
    const [items, total] = await Promise.all([
      PlatformSetting.find(filter).select('-values -__v').sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * 25).limit(25).lean(),
      PlatformSetting.countDocuments(filter),
    ]);
    return { items, total, page, limit: 25 };
  }

  async historicalValues(category: Category, version: number) {
    if (version === 0) return defaults(category);
    const row = await PlatformSetting.findOne({ category, version }).select('values').lean();
    if (!row) throw new HttpError(404, 'SETTING_VERSION_NOT_FOUND', 'Settings version unavailable');
    return { ...defaults(category), ...row.values };
  }

  async demoPolicy() {
    const [demo, features] = await Promise.all([this.get('demo'), this.get('features')]);
    return { enabled: demo.values.enabled === true && features.values.demoBooking === true,
      defaultStatus: demo.values.defaultStatus === 'CONTACTED' ? 'CONTACTED' : 'NEW' } as const;
  }
}

export const platformSettings = new SettingsService();
