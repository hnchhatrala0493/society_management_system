import mongoose from 'mongoose';
import { User } from '../../../../backend/src/auth/models';
import { Block, Flat, Society, SocietyMembership } from '../../../../backend/src/resident/models';
import { AdminGrant } from '../access';
import { loadPortalConfig } from '../config';
import { connectDatabase } from '../database';
import { devAccounts } from '../dev-accounts';
import { SecurityGuard } from '../dashboard.models';
import { Floor, SocietySettings } from '../setup/models';
import { PortalCredential } from '../portal-auth/models';
import { issueCredential } from '../portal-auth/service';

async function seed() {
  const config = loadPortalConfig(process.env);
  if (!config.devLogin) throw new Error('Developer login is disabled');
  await connectDatabase(config.MONGODB_URI);
  await Promise.all([User, Society, Block, Flat, Floor, SocietyMembership, AdminGrant, SecurityGuard, SocietySettings, PortalCredential].map(model => model.createIndexes()));
  const [platform, administrator, resident, guard] = devAccounts;
  const societyId = 'd00000000000000000000010';
  const blockId = 'd00000000000000000000011';
  const flatId = 'd00000000000000000000012';
  const insertOnly = { upsert: true, runValidators: true };

  for (const fixture of devAccounts) {
    if (await User.exists({ $or: [
      { mobileNumber: fixture.mobileNumber, _id: { $ne: fixture.id } },
      { _id: fixture.id, mobileNumber: { $ne: fixture.mobileNumber } },
    ] })) throw new Error('Development user identity conflict');
  }
  for (const fixture of devAccounts) {
    await User.updateOne({ _id: fixture.id, mobileNumber: fixture.mobileNumber },
      { $setOnInsert: { countryCode: '+91', fullName: fixture.fullName, profileCompleted: true, status: 'active',
        platformRoles: fixture.id === platform.id ? ['SUPER_ADMIN'] : [], createdAt: new Date(), updatedAt: new Date() } },
      { ...insertOnly, timestamps: false });
  }
  await Society.updateOne({ _id: societyId, societyCode: 'MYE-DEV' }, { $setOnInsert: {
    name: 'Development Society', slug: 'development-society', societyType: 'APARTMENT', status: 'ACTIVE',
    country: 'IN', timezone: 'Asia/Kolkata', createdBy: platform.id,
  } }, insertOnly);
  await SocietySettings.updateOne({ societyId }, { $setOnInsert: { timezone: 'Asia/Kolkata' } }, insertOnly);
  await Block.updateOne({ _id: blockId, societyId, blockCode: 'A' },
    { $setOnInsert: { blockName: 'Block A', totalFloors: 1 } }, insertOnly);
  await Floor.updateOne({ societyId, blockId, floorNumber: 1 }, { $setOnInsert: { label: 'Floor 1' } }, insertOnly);
  await Flat.updateOne({ _id: flatId, societyId, blockId, flatNumber: 'A-101' }, { $setOnInsert: { floorNumber: 1 } }, insertOnly);
  const approvedAt = new Date();
  await AdminGrant.updateOne({ societyId, userId: administrator.id },
    { $setOnInsert: { role: 'SOCIETY_ADMIN', status: 'APPROVED', assignedBy: platform.id, approvedAt } }, insertOnly);
  await SocietyMembership.updateOne({ societyId, flatId, userId: resident.id },
    { $setOnInsert: { role: 'RESIDENT_OWNER', residentType: 'OWNER', status: 'APPROVED', approvedBy: platform.id, approvedAt } }, insertOnly);
  await SecurityGuard.updateOne({ societyId, userId: guard.id }, { $setOnInsert: { status: 'ACTIVE' } }, insertOnly);
  // Admin Portal sign-in for the two development administrators. Passwords are generated, printed once and must be
  // changed at first sign-in; nothing is hard-coded. Re-running the seed keeps existing credentials.
  for (const [fixture, username] of [[platform, 'dev.platform'], [administrator, 'dev.society']] as const) {
    if (await PortalCredential.exists({ userId: fixture.id })) continue;
    const { temporaryPassword } = await issueCredential({ id: platform.id, role: 'SUPER_ADMIN' }, fixture.id, { username });
    console.log(fixture.fullName + ': username ' + username + ', temporary password ' + temporaryPassword);
  }
  console.log('Development accounts are ready.');
}

void seed().catch(() => {
  console.error('Development seed failed. Check local configuration, MongoDB availability and fixture identity conflicts.');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
