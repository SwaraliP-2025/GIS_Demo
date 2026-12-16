import { randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);
const PASSWORD_KEY_LENGTH = 64;

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export function isValidRole(role) {
  return ['admin', 'officer', 'viewer'].includes(role);
}

export async function hashPassword(password, salt = randomBytes(16)) {
  const hash = await scryptAsync(password, salt, PASSWORD_KEY_LENGTH);
  return {
    salt: salt.toString('hex'),
    passwordHash: Buffer.from(hash).toString('hex'),
  };
}

export async function verifyPassword(password, account) {
  if (!account?.salt || !account?.passwordHash) return false;
  const salt = Buffer.from(account.salt, 'hex');
  const expected = Buffer.from(account.passwordHash, 'hex');
  if (salt.length !== 16 || expected.length !== PASSWORD_KEY_LENGTH) return false;
  const actual = Buffer.from(await scryptAsync(password, salt, PASSWORD_KEY_LENGTH));
  return timingSafeEqual(actual, expected);
}

export function createSessionStore(ttlMs = 8 * 60 * 60 * 1000) {
  const sessions = new Map();
  return {
    create(username) {
      const token = randomBytes(32).toString('hex');
      const expiresAt = Date.now() + ttlMs;
      sessions.set(token, { username, expiresAt });
      return { token, expiresAt };
    },
    get(token) {
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expiresAt <= Date.now()) {
        sessions.delete(token);
        return null;
      }
      return session;
    },
    delete(token) {
      sessions.delete(token);
    },
  };
}
