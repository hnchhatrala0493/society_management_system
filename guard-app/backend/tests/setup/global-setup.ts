import { MongoMemoryServer } from 'mongodb-memory-server';

/** Starts an isolated in-memory MongoDB. Tests never touch a real database. */
export default async function globalSetup() {
  const server = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
  (globalThis as { __MONGOD__?: MongoMemoryServer }).__MONGOD__ = server;
  process.env.GUARD_TEST_MONGO_URI = server.getUri();
}
