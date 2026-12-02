import mongoose from 'mongoose';
import pino from 'pino';
import { z } from 'zod';
import { User } from './auth/models.js';
import { loadConfig } from './config.js';

const args = z.tuple([
  z.string().regex(/^[a-f0-9]{24}$/),
  z.enum(['active', 'suspended']),
  z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
]).safeParse(process.argv.slice(2));
const logger = pino();

async function main() {
  if (!args.success) throw new Error('Usage: account-status <user-id> <active|suspended> <change-ticket>');
  const [userId, status, ticket] = args.data;
  const config = loadConfig(process.env);
  try {
    await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 5000, autoIndex: false });
    const result = await User.updateOne({ _id: userId, status: { $ne: status } }, {
      $set: { status }, $inc: { authVersion: 1 },
    });
    logger.info({ event: 'auth.account-status', userId, status, ticket, changed: result.modifiedCount === 1 });
    if (!result.modifiedCount) process.exitCode = 2;
  } finally {
    await mongoose.disconnect();
  }
}

void main().catch(() => {
  logger.error(args.success ? 'Account status update failed' : 'Usage: account-status <user-id> <active|suspended> <change-ticket>');
  process.exitCode = 1;
});
