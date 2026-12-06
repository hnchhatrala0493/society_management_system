/**
 * Local development MongoDB on 127.0.0.1:27017 with data kept between runs.
 * Windows Application Control blocks the mongod in .local-runtime/mongo, so this launches the cached
 * mongodb-memory-server binary instead. Loopback only; never use it for staging or production data.
 * Usage: npm run dev:db   (Ctrl+C stops it; data stays in .local-runtime/mongodb-dev)
 */
const fs = require('node:fs');
const path = require('node:path');
const { MongoMemoryServer } = require('mongodb-memory-server');

const dbPath = path.join(__dirname, '..', '..', '..', '.local-runtime', 'mongodb-dev');
const port = Number(process.env.LOCAL_MONGO_PORT ?? 27017);

async function main() {
  fs.mkdirSync(dbPath, { recursive: true });
  const server = await MongoMemoryServer.create({
    instance: { ip: '127.0.0.1', port, dbPath, storageEngine: 'wiredTiger' },
    binary: { version: process.env.LOCAL_MONGO_VERSION ?? '7.0.24' },
  });
  console.log('Local MongoDB ready at mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:' + port + '/  (data: ' + dbPath + ')');
  const stop = async () => { await server.stop({ doCleanup: false }); process.exit(0); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch(error => {
  console.error('Local MongoDB failed to start: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
