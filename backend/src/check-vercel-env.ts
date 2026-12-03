import { ConfigurationError, loadConfig } from './config.js';

try {
  const config = loadConfig({ ...process.env, VERCEL: '1' });
  const loopback = /^(?:localhost\.?|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0|\[::\])(?::\d+)?$/i;
  const mongoHosts = config.MONGODB_URI.split('://', 2)[1]!.split(/[/?#]/, 1)[0]!.split('@').at(-1)!.split(',');
  const invalid = [
    ...(mongoHosts.some(host => loopback.test(host)) ? ['MONGODB_URI'] : []),
    ...(loopback.test(new URL(config.REDIS_URL).hostname) ? ['REDIS_URL'] : []),
  ];
  if (invalid.length) {
    throw new ConfigurationError(invalid.map(name => ({ name, reason: 'invalid' })));
  }
  console.log('Vercel Mobile API environment validation passed');
} catch (error) {
  if (error instanceof ConfigurationError) {
    console.error(JSON.stringify({ message: 'Vercel Mobile API environment validation failed', settings: error.settings }));
  } else {
    console.error('Vercel Mobile API environment validation failed');
  }
  process.exitCode = 1;
}
