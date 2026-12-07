import { model, Schema } from 'mongoose';

/*
 * Society service directory: master categories and each society's providers (plumber, electrician, ...).
 * Shared by the Admin Web API (manages providers) and the Resident API (reads them). This module imports no Admin Web
 * or platform model, because both services register their own AuditLog and AdminGrant.
 */
const oid = Schema.Types.ObjectId;

/** `icon` is a key the clients map to their own icon set; unknown keys fall back to a generic icon. */
export const ServiceCategory = model('ServiceCategory', new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  slug: { type: String, required: true, unique: true, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
  description: { type: String, maxlength: 300 },
  icon: { type: String, required: true, default: 'other-services' },
  displayOrder: { type: Number, required: true, default: 1000 },
  isActive: { type: Boolean, required: true, default: true },
}, { collection: 'service_categories', timestamps: true, strict: 'throw' }).index({ isActive: 1, displayOrder: 1 }));

export const coverages = ['ALL_BLOCKS', 'SELECTED_BLOCKS'] as const;
const provider = new Schema({
  societyId: { type: oid, ref: 'Society', required: true },
  categoryId: { type: oid, ref: 'ServiceCategory', required: true },
  providerName: { type: String, required: true, trim: true, maxlength: 100 },
  serviceName: { type: String, required: true, trim: true, maxlength: 120 },
  /** Contacts are E.164 strings, e.g. +919876543210. */
  primaryContact: { type: String, required: true, match: /^\+[1-9]\d{4,14}$/ },
  alternateContact: { type: String, match: /^\+[1-9]\d{4,14}$/ },
  description: { type: String, maxlength: 1000 }, availableTiming: { type: String, maxlength: 120 }, address: { type: String, maxlength: 300 },
  coverage: { type: String, enum: coverages, required: true, default: 'ALL_BLOCKS' },
  blockIds: { type: [{ type: oid, ref: 'Block' }], default: [] },
  isActive: { type: Boolean, required: true, default: true },
  createdBy: { type: oid, ref: 'User', required: true }, updatedBy: { type: oid, ref: 'User' },
  /** Set when an administrator archives the provider; archived providers are never listed. */
  deletedAt: Date,
}, { collection: 'society_service_providers', timestamps: true, strict: 'throw' });
provider.index({ societyId: 1, isActive: 1 });
provider.index({ societyId: 1, categoryId: 1 });
provider.index({ societyId: 1, providerName: 1 });
export const SocietyServiceProvider = model('SocietyServiceProvider', provider);

export const societyServiceModels = [ServiceCategory, SocietyServiceProvider];

export const defaultCategories = [
  ['Plumbing', 'plumbing', 'Leaks, taps, pipes and bathroom fittings'],
  ['AC Installation', 'ac-installation', 'New air conditioner fitting and relocation'],
  ['AC Repair', 'ac-repair', 'Air conditioner servicing, gas refill and repair'],
  ['Painting', 'painting', 'Interior and exterior painting'],
  ['Carpenter', 'carpenter', 'Furniture, doors and woodwork'],
  ['Electrician', 'electrician', 'Wiring, switches, fans and lights'],
  ['Cleaning', 'cleaning', 'Home, kitchen and bathroom cleaning'],
  ['Pest Control', 'pest-control', 'Cockroach, termite, rodent and mosquito treatment'],
  ['Appliance Repair', 'appliance-repair', 'Washing machine, refrigerator, microwave and other repairs'],
  ['RO Water Purifier', 'ro-water-purifier', 'Water purifier installation, filters and service'],
  ['Internet / Broadband', 'internet-broadband', 'Broadband connections and support'],
  ['Other Services', 'other-services', 'Other useful local services'],
] as const;

/** Adds missing default categories. Existing ones are never changed, so a deactivated or renamed category stays so. */
export async function seedServiceCategories() {
  const slugs = defaultCategories.map(([, slug]) => slug);
  const known = new Set((await ServiceCategory.find({ slug: { $in: slugs } }).select('slug').lean()).map(row => row.slug));
  const missing = defaultCategories.flatMap(([name, slug, description], index) => known.has(slug) ? []
    : [{ name, slug, description, icon: slug, displayOrder: slug === 'other-services' ? 1000 : (index + 1) * 10, isActive: true }]);
  if (!missing.length) return 0;
  try { return (await ServiceCategory.insertMany(missing, { ordered: false })).length; }
  catch (error) {
    // The Admin and Resident APIs may seed at the same moment; the unique slug keeps one copy.
    if (typeof error === 'object' && error && 'code' in error && error.code === 11000) return 0;
    throw error;
  }
}

export async function prepareSocietyServices() {
  await Promise.all(societyServiceModels.map(item => item.createIndexes()));
  return seedServiceCategories();
}
