import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import mongoose from 'mongoose';
import { User } from './auth/models.js';
import { Block, Flat, residentModels, Society, SocietyMembership } from './resident/models.js';

async function main() {
  if (process.env.NODE_ENV !== 'development') throw new Error('Development environment required');
  const uri = process.env.MONGODB_URI ?? '';
  if (!/^mongodb:\/\/127\.0\.0\.1(?::\d+)?\/myegate_dev$/.test(uri)) throw new Error('Use the loopback myegate_dev database');
  const phone = parsePhoneNumberFromString(process.env.SEED_MOBILE_NUMBER ?? '');
  if (!phone?.isValid() || !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(phone.getType() ?? '')) throw new Error('Configure a sandbox SEED_MOBILE_NUMBER');
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    await Promise.all([User.init(), ...residentModels.map(model => model.init())]);
    const user = await User.findOne({ mobileNumber: phone.number }) ?? await User.create({
      mobileNumber: phone.number, countryCode: '+' + phone.countryCallingCode, fullName: 'Rajesh Kumar Patel', profileCompleted: true,
    });
    if (user.fullName !== 'Rajesh Kumar Patel') throw new Error('The configured number already belongs to a different fixture');
    const society = await Society.findOne({ societyCode: 'GV-TEST' }) ?? await Society.create({
      name: 'Green Valley Residency', societyCode: 'GV-TEST', country: 'IN', timezone: 'Asia/Kolkata',
    });
    const blockKey = { societyId: society._id, blockCode: 'A' };
    const block = await Block.findOne(blockKey) ?? await Block.create({ ...blockKey, blockName: 'A Wing', totalFloors: 8 });
    const flatKey = { societyId: society._id, blockId: block._id, flatNumber: '302' };
    const flat = await Flat.findOne(flatKey) ?? await Flat.create({ ...flatKey, floorNumber: 3 });
    const membershipKey = { userId: user._id, societyId: society._id, flatId: flat._id };
    if (!await SocietyMembership.exists(membershipKey)) await SocietyMembership.create({
      ...membershipKey, residentType: 'OWNER', role: 'RESIDENT_OWNER', status: 'APPROVED', approvedAt: new Date(),
    });
    console.log('Development dashboard fixture ready. Sign-in requires OTP.');
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch(() => {
  console.error('Seed failed. Check NODE_ENV, the loopback myegate_dev URI, SEED_MOBILE_NUMBER, and MongoDB availability.');
  process.exitCode = 1;
});
