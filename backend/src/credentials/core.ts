/**
 * MyEgate credential core: password, username, MPIN, trusted-device and activation-code rules and hashing.
 *
 * Shared by the Resident API (this file) and the Guard API (guard-app/backend/src/credentials/core.ts is a
 * byte-identical copy, checked by guard-app/backend/tests/credentials-core.test.ts). Keep it free of imports
 * other than node:crypto so both builds compile it unchanged.
 */
import { argon2, createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const LOGIN_METHODS = ['MOBILE_PASSWORD', 'USERNAME_PASSWORD', 'MPIN'] as const;
export type LoginMethod = typeof LOGIN_METHODS[number];
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;
export const MPIN_LENGTH = 6;

// ---------- Usernames ----------
const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'root', 'support', 'help', 'security', 'guard', 'myegate',
  'system', 'superadmin', 'super_admin', 'owner', 'resident', 'null', 'undefined', 'me', 'api', 'login', 'test']);

/** Lower-cased canonical form used for uniqueness and lookup. */
export const normalizeUsername = (value: string) => value.trim().toLowerCase();

/** 4–30 characters: letters, digits, dot, underscore; starts with a letter; no consecutive or trailing punctuation. */
export function usernameProblem(value: string): string | undefined {
  const name = normalizeUsername(value);
  if (name.length < 4 || name.length > 30) return 'Use 4 to 30 characters';
  if (!/^[a-z][a-z0-9._]*$/.test(name)) return 'Start with a letter and use only letters, numbers, dots and underscores';
  if (/[._]{2}|[._]$/.test(name)) return 'Do not repeat or end with a dot or underscore';
  if (/^\d+$/.test(name.replace(/[._]/g, '')) || /\d{7,}/.test(name)) return 'Do not use a phone number as a username';
  if (RESERVED_USERNAMES.has(name.replace(/[._]/g, ''))) return 'This username is reserved';
  return undefined;
}

// ---------- Passwords ----------
/** Long passwords and passphrases that appear in public breach corpora or are predictable for this product. */
const COMMON_PASSWORDS = new Set([
  'passwordpassword', 'password1234567', 'password12345678', 'password123456789', '123456789012345', '1234567890123456',
  '12345678901234567890', '111111111111111', '000000000000000', 'qwertyuiopasdfgh', 'qwertyuiopasdfghjkl', '1q2w3e4r5t6y7u8i',
  '1qaz2wsx3edc4rfv', 'qazwsxedcrfvtgb', 'iloveyouiloveyou', 'letmeinletmein', 'welcomewelcome', 'welcome12345678',
  'administrator123', 'adminadminadmin', 'changemechangeme', 'trustno1trustno1', 'correcthorsebatterystaple',
  'thequickbrownfox', 'thequickbrownfoxjumps', 'myegatemyegate', 'myegate123456789', 'smartlivingsecurecommunity',
  'securecommunity123', 'societysociety123', 'residentresident', 'securityguard123', 'abcdefghijklmnop',
]);

function looksSequential(value: string) {
  const lower = value.toLowerCase();
  const runs = ['abcdefghijklmnopqrstuvwxyz', '0123456789012345678901234567890', 'qwertyuiopasdfghjklzxcvbnm', '9876543210987654321098765432'];
  return runs.some(run => run.includes(lower));
}

/**
 * Password-only authentication policy (NIST SP 800-63B rev. 4): at least 15 characters, up to 128, any characters
 * including spaces; no composition rules; rejects common/compromised values and values derived from the account.
 */
export function passwordProblem(password: string, context: { username?: string | null; mobileNumber?: string | null; fullName?: string | null } = {}): string | undefined {
  const length = [...password].length;
  if (length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters. A short phrase works well.`;
  if (length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters`;
  const folded = password.toLowerCase().replace(/\s+/g, '');
  if (COMMON_PASSWORDS.has(folded) || COMMON_PASSWORDS.has(password.toLowerCase())) return 'This password is too common. Choose another.';
  if (/^(.)\1+$/.test(folded) || /^(.{1,4})\1+$/.test(folded) || looksSequential(folded)) return 'Avoid repeated or sequential characters';
  const digits = context.mobileNumber?.replace(/\D/g, '').slice(-10);
  if (digits && digits.length >= 6 && password.replace(/\D/g, '').includes(digits)) return 'Do not include your mobile number';
  const name = context.username ? normalizeUsername(context.username) : '';
  if (name.length >= 4 && folded.includes(name) && folded.length - name.length < 8) return 'Do not base your password on your username';
  const first = context.fullName?.trim().split(/\s+/)[0]?.toLowerCase();
  if (first && first.length >= 4 && folded.startsWith(first) && folded.length - first.length < 8) return 'Do not base your password on your name';
  return undefined;
}

// ---------- MPIN ----------
const COMMON_MPINS = new Set(['121212', '696969', '112233', '123123', '654321', '123321', '159753', '101010', '123654', '147258',
  '258369', '147852', '159357', '135790', '246810', '102030', '112211', '000007', '007007', '786786', '420420', '999000']);

export const isSixDigits = (value: string) => /^\d{6}$/.test(value);

export function mpinProblem(value: string, context: { mobileNumber?: string | null } = {}): string | undefined {
  if (!isSixDigits(value)) return 'Enter exactly six digits';
  if (COMMON_MPINS.has(value) || /^(\d)\1{5}$|^(\d{2})\2{2}$|^(\d{3})\3$/.test(value) ||
      ['01234567890123', '98765432109876'].some(sequence => sequence.includes(value))) return 'Choose a less predictable MPIN';
  const digits = context.mobileNumber?.replace(/\D/g, '') ?? '';
  if (digits.length >= 10 && (digits.endsWith(value) || digits.slice(-10).startsWith(value))) return 'Do not use part of your mobile number';
  // DDMMYY dates (birthdays) are among the most guessed PINs.
  if (/^(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])\d{2}$/.test(value)) return 'Do not use a date such as a birthday';
  return undefined;
}

// ---------- Argon2id ----------
// OWASP minimum profile for Argon2id: 19 MiB memory, 2 passes, 1 lane. Stored in PHC string format.
const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 } as const;
type Purpose = 'password' | 'mpin';

function derive(message: string, nonce: Buffer, params: typeof PARAMS, purpose: Purpose, pepper?: string) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2('argon2id', {
      message: Buffer.from(message.normalize('NFKC'), 'utf8'), nonce, ...params,
      associatedData: Buffer.from('myegate:' + purpose + ':v1'),
      ...(pepper ? { secret: Buffer.from(pepper, 'utf8') } : {}),
    }, (error, key) => error ? reject(error) : resolve(key));
  });
}
const b64 = (value: Buffer) => value.toString('base64').replace(/=+$/, '');

async function hashSecret(value: string, purpose: Purpose, pepper?: string) {
  const nonce = randomBytes(16);
  const key = await derive(value, nonce, PARAMS, purpose, pepper);
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(nonce)}$${b64(key)}`;
}

async function verifySecret(value: string, encoded: string | null | undefined, purpose: Purpose, pepper?: string) {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]{16,})\$([A-Za-z0-9+/]{32,})$/.exec(encoded ?? '');
  if (!match) {
    // Equalize timing for unknown accounts and accounts without a credential.
    await derive(value, Buffer.alloc(16), PARAMS, purpose, pepper);
    return false;
  }
  const params = { memory: Number(match[1]), passes: Number(match[2]), parallelism: Number(match[3]), tagLength: 32 } as const;
  if (params.memory < 8192 || params.memory > 262144 || params.passes < 1 || params.passes > 10 || params.parallelism !== 1) return false;
  const expected = Buffer.from(match[5]!, 'base64');
  if (expected.length !== 32) return false;
  const actual = await derive(value, Buffer.from(match[4]!, 'base64'), params as typeof PARAMS, purpose, pepper);
  return timingSafeEqual(actual, expected);
}

export const hashPassword = (password: string) => hashSecret(password, 'password');
export const verifyPassword = (password: string, encoded: string | null | undefined) => verifySecret(password, encoded, 'password');
/** MPINs are low-entropy: always peppered with a server-held secret and only accepted from a trusted device. */
export const hashMpin = (mpin: string, pepper: string) => hashSecret(mpin, 'mpin', pepper);
export const verifyMpin = (mpin: string, encoded: string | null | undefined, pepper: string) => verifySecret(mpin, encoded, 'mpin', pepper);
/** True when a stored hash uses weaker parameters than the current profile and should be re-hashed after login. */
export const needsRehash = (encoded: string | null | undefined) => !(encoded ?? '').startsWith(`$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$`);

// ---------- Trusted devices ----------
/**
 * Device credential: a 256-bit random secret generated by the server when the device is registered, returned once,
 * and kept by the app in the platform keystore (Expo SecureStore, this-device-only). The server stores only its
 * SHA-256 digest. MPIN login needs both this secret (possession of the registered device) and the MPIN.
 */
export const generateDeviceSecret = () => randomBytes(32).toString('base64url');
export const isDeviceSecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const digestDeviceSecret = (secret: string) => createHash('sha256').update('myegate:device-credential:v1\0').update(secret).digest('hex');
export function deviceSecretMatches(secret: string, digest: string | null | undefined) {
  if (!isDeviceSecret(secret) || !/^[a-f0-9]{64}$/.test(digest ?? '')) return false;
  return timingSafeEqual(Buffer.from(digestDeviceSecret(secret), 'hex'), Buffer.from(digest!, 'hex'));
}

// ---------- One-time activation and reset codes ----------
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // no 0/O, 1/I/L, U
/** 12 characters from a 30-symbol alphabet (~59 bits), shown as XXXX-XXXX-XXXX. Single use, expiring, attempt-limited. */
export function generateOneTimeCode() {
  let code = '';
  for (let i = 0; i < 12; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code.replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3');
}
export const normalizeOneTimeCode = (value: string) => value.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0');
export const isOneTimeCode = (value: string) => new RegExp(`^[${CODE_ALPHABET}]{12}$`).test(normalizeOneTimeCode(value));
export const digestOneTimeCode = (code: string) => createHash('sha256').update('myegate:credential-code:v1\0').update(normalizeOneTimeCode(code)).digest('hex');
