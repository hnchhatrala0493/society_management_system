/**
 * Credential-free descriptions of data dependency targets and connection failures.
 * Never include usernames, passwords, query strings or raw error messages (which may echo URLs).
 */

export function describeRedisTarget(url: string) {
  try {
    const parsed = new URL(url);
    return {
      scheme: parsed.protocol.replace(/:$/, ''),
      host: parsed.hostname,
      port: Number(parsed.port || 6379),
      database: Number(parsed.pathname.slice(1) || 0),
      tls: parsed.protocol === 'rediss:',
      authentication: Boolean(parsed.username || parsed.password),
    };
  } catch {
    return { scheme: 'unparseable' };
  }
}

export function describeMongoTarget(uri: string) {
  const [scheme = '', rest = ''] = uri.split('://', 2);
  const authority = rest.split(/[/?#]/, 1)[0] ?? '';
  return {
    scheme,
    hosts: authority.split('@').at(-1)?.split(',') ?? [],
    authentication: authority.includes('@'),
  };
}

const redisHints: [RegExp, string, string][] = [
  [/ECONNREFUSED/, 'refused', 'No Redis server is listening at this host and port. Start one (docker compose up -d redis, or a local redis-server) or correct REDIS_URL.'],
  [/ENOTFOUND|EAI_AGAIN/, 'dns', 'The Redis hostname does not resolve. Check the host in REDIS_URL and the network/DNS connection.'],
  [/ETIMEDOUT|timed? ?out/i, 'timeout', 'The connection timed out. Check firewalls, cloud allow-lists, the port, and REDIS_CONNECT_TIMEOUT_MS.'],
  [/ECONNRESET|EPIPE|Connection is closed/i, 'reset', 'The server closed the connection. Cloud Redis usually requires TLS: use a rediss:// URL.'],
  [/NOAUTH|WRONGPASS|invalid (?:username|password)|AUTH/i, 'authentication', 'Redis rejected the credentials. Check the username/password in REDIS_URL (URL-encode special characters).'],
  [/certificate|SSL|TLS|self[- ]signed|wrong version number|EPROTO/i, 'tls', 'The TLS handshake failed. Use rediss:// only when the server expects TLS, and redis:// otherwise.'],
];

/** Classifies a Redis connection error without echoing its message. */
export function diagnoseRedisError(error: unknown) {
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code: unknown }).code) : undefined;
  const text = `${code ?? ''} ${error instanceof Error ? error.message : ''}`;
  const match = redisHints.find(([pattern]) => pattern.test(text));
  return { code, reason: match?.[1] ?? 'unknown', hint: match?.[2] ?? 'Check that REDIS_URL points at a reachable Redis server.' };
}

/** Removes connection strings and user:password@ fragments from a driver message and bounds its length. */
export function sanitizeErrorMessage(message: string) {
  return message
    .replace(/\b(?:mongodb(?:\+srv)?|rediss?):\/\/\S*/gi, '<connection-string>')
    .replace(/[^\s:/@]+:[^\s/@]+@/g, '<credentials>@')
    .slice(0, 300);
}

const mongoHints: [RegExp, string, string][] = [
  [/ECONNREFUSED/, 'refused', 'No MongoDB server is listening at this host and port. Start it (for loopback development: npm run dev:db) or correct MONGODB_URI.'],
  [/querySrv|ENOTFOUND|EAI_AGAIN|ESERVFAIL/, 'dns', 'The MongoDB host (or its mongodb+srv DNS record) does not resolve. Check the cluster host name and DNS/network access.'],
  [/bad auth|Authentication failed|AuthenticationFailed|SCRAM/i, 'authentication', 'MongoDB rejected the credentials. Check the database user and password (URL-encode special characters) and authSource.'],
  [/whitelist|IP that isn't|not allowed to access/i, 'network-access', 'Atlas refused this client. Add this machine\'s public IP to the Atlas Network Access list.'],
  [/SSL|TLS|certificate|EPROTO/i, 'tls', 'The TLS handshake failed. Atlas requires TLS; for a local server do not set tls=true.'],
  [/ETIMEDOUT|timed out|Server selection/i, 'timeout', 'No MongoDB server answered in time. Check network access, firewalls and MONGODB_SERVER_SELECTION_TIMEOUT_MS.'],
];

/** Name, code and sanitized message of a MongoDB connection error, with a classification and fix hint. */
export function diagnoseMongoError(error: unknown) {
  const chain: unknown[] = [];
  for (let current = error; current && chain.length < 4; current = (current as { cause?: unknown }).cause) chain.push(current);
  const field = (key: 'code' | 'codeName' | 'name') => chain.map(item => (item as Record<string, unknown>)[key]).find(value => value !== undefined);
  const message = sanitizeErrorMessage(chain.map(item => item instanceof Error ? item.message : '').filter(Boolean).join(' <- '));
  const text = `${String(field('code') ?? '')} ${String(field('codeName') ?? '')} ${message}`;
  const match = mongoHints.find(([pattern]) => pattern.test(text));
  return {
    errorName: field('name') as string | undefined, code: field('code') as string | number | undefined,
    codeName: field('codeName') as string | undefined, message,
    reason: match?.[1] ?? 'unknown', hint: match?.[2] ?? 'Check MONGODB_URI and that the MongoDB server is reachable from this machine.',
  };
}
