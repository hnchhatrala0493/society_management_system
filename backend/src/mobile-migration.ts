import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import mongoose from 'mongoose';
import { User } from './auth/models.js';

const missingMobile = { $or: [{ mobileNumber: { $exists: false } }, { mobileNumber: null }] };
const legacySecrets = { password: '', passwordHash: '', resetPasswordToken: '', resetPasswordExpires: '', passwordChangedAt: '' };

export async function assertMobileSchemaReady() {
  if (await User.collection.findOne(missingMobile, { projection: { _id: 1 } })) {
    throw new Error('User data requires the mobile authentication migration');
  }
  if (await mongoose.connection.db?.listCollections({ name: User.collection.name }).hasNext()) {
    const indexes = await User.collection.listIndexes().toArray();
    if (indexes.some(index => index.unique && 'phone' in index.key && !index.sparse && !index.partialFilterExpression)) {
      throw new Error('User data requires the mobile authentication migration');
    }
  }
}

export async function prepareMobileSchema() {
  const legacy = User.collection.find(missingMobile, { projection: { phone: 1, name: 1, phoneVerifiedAt: 1 } });
  let updated = 0;
  for await (const row of legacy) {
    const phone = typeof row.phone === 'string' ? parsePhoneNumberFromString(row.phone) : undefined;
    if (!phone?.isValid() || !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType() ?? '')) {
      throw new Error('A legacy account has an invalid mobile number. Correct it or archive the test fixture before retrying.');
    }
    if (await User.collection.findOne({ mobileNumber: phone.number, _id: { $ne: row._id } }, { projection: { _id: 1 } })) {
      throw new Error('Multiple accounts normalize to the same mobile number. Resolve the collision before retrying.');
    }
    const fullName = typeof row.name === 'string' ? row.name.trim() : '';
    const fields = {
      mobileNumber: phone.number, countryCode: '+' + phone.countryCallingCode,
      ...(row.phoneVerifiedAt instanceof Date ? { mobileVerifiedAt: row.phoneVerifiedAt } : {}),
      ...(fullName ? { fullName } : {}), profileCompleted: Boolean(fullName),
    };
    const result = await User.collection.updateOne({ _id: row._id, ...missingMobile }, { $set: fields, $inc: { authVersion: 1 } });
    updated += result.modifiedCount;
  }
  await User.createIndexes();
  const indexes = await User.collection.listIndexes().toArray();
  for (const index of indexes) {
    if (index.unique && 'phone' in index.key && !index.sparse && !index.partialFilterExpression) {
      await User.collection.dropIndex(index.name);
    }
  }
  return updated;
}

export async function purgeLegacySecrets() {
  await assertMobileSchemaReady();
  const legacy = { $or: Object.keys(legacySecrets).map(field => ({ [field]: { $exists: true } })) };
  if (await User.collection.findOne(legacy, { projection: { _id: 1 } }) && !await User.collection.findOne({
    ...legacy, lastLoginAt: { $type: 'date' },
  }, { projection: { _id: 1 } })) {
    throw new Error('Verify a migrated account through OTP before removing legacy credentials');
  }
  // Accounts that set a password under the credential sign-in feature keep their Argon2id hash and change date;
  // only the pre-OTP fields are removed from them.
  const preOtpOnly = { password: '', resetPasswordToken: '', resetPasswordExpires: '' };
  const unconfigured = await User.collection.updateMany({ ...legacy, passwordConfigured: { $ne: true } }, { $unset: legacySecrets });
  const configured = await User.collection.updateMany({ passwordConfigured: true,
    $or: Object.keys(preOtpOnly).map(field => ({ [field]: { $exists: true } })) }, { $unset: preOtpOnly });
  return unconfigured.modifiedCount + configured.modifiedCount;
}
