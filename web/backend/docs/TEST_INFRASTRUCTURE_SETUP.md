# MyEgate isolated integration test infrastructure

## Prerequisites

Use Node.js 24.x and the existing repository dependencies. An authorized Windows administrator must supply dedicated local MongoDB and Redis, approved Docker Desktop access, dedicated external test services, or an approved isolated CI runner. The existing backend CI workflow uses MongoDB 8.0 and Redis 8 on an isolated runner. Production and application development connection settings are unsuitable for these suites.

## Windows setup after approval

For the Docker option, have the administrator provision and start Docker Desktop under the organization's Windows policy. Obtain approval for any image pull. In PowerShell, confirm `docker version` shows a server and check that loopback ports 27018 and 6380 are free. Check `docker ps -a` for the fixture names before creating containers.

```powershell
docker run --detach --rm --name myegate-test-mongo --publish 127.0.0.1:27018:27017 mongo:8.0
docker run --detach --rm --name myegate-test-redis --publish 127.0.0.1:6380:6379 redis:8
docker ps --filter name=myegate-test
```

These are dedicated disposable instances for one operator on a trusted local machine. The example has no database authentication and binds the published ports to loopback. On shared hosts, use approved access controls and dedicated credentials. For an external instance, get explicit confirmation from its owner that the server and account are test-only and permit random database creation and deletion. For Redis, allocate a dedicated instance because fixture OTP and rate-limit keys can live past individual tests. Use the provider's Redis TCP URL and approved TLS settings where applicable.

Set only test variables in the current shell, after verifying container ownership and port mapping. Do not add these values to either application .env file. Inject authenticated test URLs through an approved secret source without echoing them.

```powershell
$env:TEST_MONGODB_URI = 'mongodb+srv://himanshupatel0493:WIotO8op5sfe5QIL@himanshucluster.rdxdf.mongodb.net:27018/'
$env:TEST_REDIS_URL = 'redis://127.0.0.1:6380'
```

## Connection and cleanup smoke test

Run this against the two containers created above. MongoDB exercises ping, insert, read, and cleanup in a fresh random database. Redis exercises ping and one temporary random key with a TTL and targeted deletion. For authenticated services, run equivalent commands through authenticated client sessions on the dedicated instance.

```powershell
@"
try {
  const fixture = db.getSiblingDB('myegate_smoke_' + ObjectId().toHexString());
  assert.eq(1, fixture.runCommand({ ping: 1 }).ok);
  try {
    assert(fixture.probe.insertOne({ _id: 'smoke', value: 'fixture' }).acknowledged);
    assert.eq('fixture', fixture.probe.findOne({ _id: 'smoke' }).value);
  } finally {
    assert.eq(1, fixture.dropDatabase().ok);
  }
  print('MongoDB smoke passed');
  quit(0);
} catch {
  print('MongoDB smoke failed');
  quit(1);
}
"@ | docker exec -i myegate-test-mongo mongosh --quiet
if ($LASTEXITCODE -ne 0) { throw 'MongoDB smoke failed' }

if ((docker exec myegate-test-redis redis-cli PING) -ne 'PONG') { throw 'Redis ping failed' }
$key = 'myegate:smoke:' + [guid]::NewGuid().ToString('N')
try {
  if ((docker exec myegate-test-redis redis-cli SET $key fixture EX 60 NX) -ne 'OK') { throw 'Redis write failed' }
  if ((docker exec myegate-test-redis redis-cli GET $key) -ne 'fixture') { throw 'Redis read failed' }
} finally {
  docker exec myegate-test-redis redis-cli DEL $key | Out-Null
}
if ((docker exec myegate-test-redis redis-cli EXISTS $key) -ne '0') { throw 'Redis cleanup failed' }
```

Confirm the host can reach the published ports before running the suites:

```powershell
if (!(Test-NetConnection 127.0.0.1 -Port 27018 -InformationLevel Quiet)) { throw 'MongoDB host port unavailable' }
if (!(Test-NetConnection 127.0.0.1 -Port 6380 -InformationLevel Quiet)) { throw 'Redis host port unavailable' }
```

The two Node integration suites connect with `dbName` overrides using `myegate_test_` and `myegate_portal_test_` prefixes and randomized suffixes. Teardown drops the connected fixture database. Redis operations in the reviewed suites disconnect or delete targeted keys. The suite guards check only that both test URLs exist. They do not verify ownership or reject production hosts, so verify the endpoints before setting the variables. Never use shared live endpoints or Redis flush commands.

## Running the existing suites

Once readiness is verified and Phase 3 is approved, run the suites from the repository root in the shell holding the isolated URLs. Run them sequentially. The Admin API foundation tests also run without either URL.

```powershell
npm.cmd --prefix backend test
if ($LASTEXITCODE -ne 0) { throw 'Backend checks failed' }
npm.cmd --prefix web/backend test
if ($LASTEXITCODE -ne 0) { throw 'Admin API checks failed' }
```

Authenticated browser regression also needs an approved local API and web stack seeded with its disposable records, plus an installed approved Playwright browser. The existing `web/tests/portal-regression.cjs` exports a function that takes the browser and a loopback base URL with fixture login credentials. The two test connection variables alone do not start or seed that stack.

When done with containers created specifically for this run, stop only those two containers to release their ports and clear the disposable Redis state. Clear the shell variables.

```powershell
docker stop myegate-test-mongo myegate-test-redis
Remove-Item Env:TEST_MONGODB_URI, Env:TEST_REDIS_URL -ErrorAction SilentlyContinue
```

## Troubleshooting and current limitations

A missing `docker version` server indicates Docker Desktop is unavailable or not running. An address-in-use error requires checking the port owner and choosing an approved unused test mapping. If MongoDB or Redis is starting, check the container status and retry the ping after it is ready. Do not change Windows execution policy to run a blocked binary. If the suites report a skip, verify both variable names are set in the process running npm and keep their values out of logs.

Phase 2 found no approved reachable service or active isolated CI runner in this session. The commands above are setup instructions, not completed smoke-test evidence. Connectivity, authenticated browser checks, and integration suite initialization remain unverified.
