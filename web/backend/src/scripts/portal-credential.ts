import mongoose from 'mongoose';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { User } from '../../../../backend/src/auth/models';
import { loadPortalConfig } from '../config';
import { connectDatabase } from '../database';
import { PortalCredential } from '../portal-auth/models';
import { issueCredential, resetCredentialPassword } from '../portal-auth/service';
import { platformIds } from '../setup/service';

/*
 * Issues or resets the Admin Portal sign-in of a Super Admin. Nobody ranks above a Super Admin, so this is done on the
 * server by an operator, not in the portal. Society Admin and staff credentials are issued in the portal itself.
 *
 *   npm run portal:credential -- --mobile +919876543210 --username platform.owner     issue
 *   npm run portal:credential -- --mobile +919876543210 --reset                       reset
 *
 * A temporary password is generated and printed once, to this terminal only. It must be changed at first sign-in.
 */
function argument(name: string) {
  const index = process.argv.indexOf('--' + name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const config = loadPortalConfig(process.env);
  const phone = parsePhoneNumberFromString(argument('mobile') ?? '');
  const reset = process.argv.includes('--reset');
  const username = argument('username');
  if (!phone?.isValid() || (!reset && !username)) throw new Error('Usage: --mobile <+E.164 number> (--username <name> | --reset)');
  await connectDatabase(config.MONGODB_URI);
  await PortalCredential.createIndexes();
  const user = await User.findOne({ mobileNumber: phone.number, status: 'active' }).select('platformRoles').lean();
  if (!user) throw new Error('No active account with this mobile number');
  const id = user._id.toString();
  if (!user.platformRoles.includes('SUPER_ADMIN') && !platformIds(config.platformAdminIds).has(id)) {
    throw new Error('This account is not a Super Admin. Issue Society Admin and staff credentials in the Admin Portal.');
  }
  const actor = { id, role: 'SUPER_ADMIN' as const };
  const result = reset ? await resetCredentialPassword(actor, id, {}) : { ...await issueCredential(actor, id, { username: username! }), revokedSessions: 0 };
  console.log(reset ? 'Password reset. Portal sessions ended: ' + result.revokedSessions : 'Portal sign-in created for ' + username);
  console.log('Temporary password (shown once; must be changed at first sign-in): ' + result.temporaryPassword);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/mongo/i.test(error.message) ? error.message : 'Portal credential command failed. Check configuration and database access.');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
