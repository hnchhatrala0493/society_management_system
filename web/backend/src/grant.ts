import mongoose from 'mongoose';
import { z } from 'zod';
import { objectId } from '../../../backend/src/auth/schemas';
import { User } from '../../../backend/src/auth/models';
import { Society } from '../../../backend/src/resident/models';
import { AdminGrant, roles } from './access';

async function run() {
  const [userId, societyId, role, status] = z.tuple([objectId, objectId, z.enum(roles), z.enum(['APPROVED', 'REVOKED'])]).parse(process.argv.slice(2));
  if (!process.env.MONGODB_URI) throw new Error('Missing MONGODB_URI');
  try {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 5000 });
    const [user, society] = await Promise.all([User.exists({ _id: userId, status: 'active', mobileVerifiedAt: { $type: 'date' } }), Society.exists({ _id: societyId, status: 'ACTIVE' })]);
    if (!user || !society) throw new Error('Expected active society and verified user');
    await AdminGrant.createIndexes();
    await AdminGrant.updateOne({ userId, societyId }, { $set: { role, status } }, { upsert: status === 'APPROVED', runValidators: true });
    console.log(JSON.stringify({ event: 'admin.grant', userId, societyId, role, status }));
  } finally { await mongoose.disconnect(); }
}
void run().catch(() => { console.error('Grant update failed. Use <verifiedUserId> <societyId> <role> <APPROVED|REVOKED>.'); process.exitCode = 1; });
