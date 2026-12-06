/**
 * Read-only sign-in diagnosis for one account: why does /resident/auth/login answer INVALID_CREDENTIALS?
 * Usage (from backend/): node --env-file-if-exists=.env scripts/check-login.cjs 9876543210 [username]
 * Prints account state only. Never prints password hashes, tokens or OTPs, and changes nothing.
 */
const mongoose = require('mongoose');
const { parsePhoneNumberFromString } = require('libphonenumber-js/max');

async function main() {
  const [input, username] = process.argv.slice(2);
  if (!input) throw new Error('Usage: node --env-file-if-exists=.env scripts/check-login.cjs <mobile> [username]');
  const phone = parsePhoneNumberFromString(input.startsWith('+') ? input : '+91' + input.replace(/\D/g, ''));
  if (!phone?.isValid()) { console.log('Not a valid mobile number for the login API (INVALID_MOBILE):', input); return; }
  const mobileNumber = phone.number;
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  const db = mongoose.connection;
  console.log('Database:', db.name);
  const user = await db.collection('users').findOne({ mobileNumber });
  if (!user) {
    console.log(`No account with mobileNumber ${mobileNumber} in this database.`);
    const tail = mobileNumber.slice(-10);
    const similar = await db.collection('users').countDocuments({ mobileNumber: { $regex: tail + '$' } });
    if (similar) console.log(`${similar} account(s) end in the same 10 digits but with a different country code.`);
  } else {
    const now = new Date();
    console.log({
      mobileNumber: user.mobileNumber,
      status: user.status,
      passwordConfigured: Boolean(user.passwordConfigured),
      passwordHashPresent: typeof user.passwordHash === 'string',
      passwordHashFormat: typeof user.passwordHash === 'string' ? user.passwordHash.split('$').slice(0, 3).join('$') + '$…' : null,
      enabledLoginMethods: user.enabledLoginMethods ?? [],
      username: user.username ?? null,
      failedLoginAttempts: user.failedLoginAttempts ?? 0,
      lockedUntil: user.lockedUntil && user.lockedUntil > now ? user.lockedUntil : null,
      mobileVerifiedAt: user.mobileVerifiedAt ?? null,
      lastLoginAt: user.lastLoginAt ?? null,
    });
    const reasons = [];
    if (!user.passwordConfigured || typeof user.passwordHash !== 'string') reasons.push('No password is set: activate (OTP verify, then POST /resident/auth/set-password).');
    else if (!String(user.passwordHash).startsWith('$argon2id$')) reasons.push('Password hash is not Argon2id (set by another system?): reset the password.');
    if (!(user.enabledLoginMethods ?? []).includes('MOBILE_PASSWORD')) reasons.push('MOBILE_PASSWORD is not in enabledLoginMethods.');
    if (user.status !== 'active') reasons.push('Account is suspended (a correct password would give ACCOUNT_INACTIVE).');
    if (user.lockedUntil && user.lockedUntil > now) reasons.push('Account is locked until ' + user.lockedUntil.toISOString() + ' (RATE_LIMIT_EXCEEDED).');
    console.log(reasons.length ? 'Likely cause:\n - ' + reasons.join('\n - ') : 'Account is ready for mobile + password: the password entered is probably wrong.');
  }
  if (username) {
    const byName = await db.collection('users').findOne({ normalizedUsername: username.trim().toLowerCase() }, { projection: { mobileNumber: 1 } });
    console.log(byName ? `Username "${username}" belongs to ${byName.mobileNumber}.` : `No account has username "${username}".`);
  }
  await mongoose.disconnect();
}

main().catch(async error => { console.error('Check failed:', error.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
