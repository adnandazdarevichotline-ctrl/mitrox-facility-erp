import crypto from 'node:crypto';
import { one } from './db.mjs';

const TOKEN_TTL_SEC = 60 * 60 * 12;

// Signing key derived from the project's platform secret, so no extra secret has to be managed.
function signingKey() {
  const base = process.env.JWT_SECRET || process.env.OPENKBS_API_KEY;
  if (!base) throw new Error('No signing secret configured');
  return crypto.createHash('sha256').update('mitrox-erp-token:' + base).digest();
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function signToken(user) {
  const payload = {
    uid: user.id,
    tv: user.token_version,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC,
  };
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createHmac('sha256', signingKey()).update(body).digest());
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', signingKey()).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (!payload.exp || payload.exp < Date.now() / 1000) return null;
  return payload;
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await new Promise((res, rej) =>
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const hash = await new Promise((res, rej) =>
    crypto.scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 },
      (e, k) => (e ? rej(e) : res(k))));
  return crypto.timingSafeEqual(hash, expected);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers';
  return null;
}

// Resolves the caller from the Authorization header; returns the user row with technician_id.
export async function authenticate(headers) {
  const h = headers?.authorization || headers?.Authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  const payload = verifyToken(token);
  if (!payload) return null;
  const user = await one(
    `SELECT u.id, u.email, u.name, u.role, u.phone, u.customer_id, u.active, u.token_version,
            t.id AS technician_id, c.name AS customer_name
       FROM users u
       LEFT JOIN technicians t ON t.user_id = u.id
       LEFT JOIN customers c ON c.id = u.customer_id
      WHERE u.id = $1`, [payload.uid]);
  if (!user || !user.active || user.token_version !== payload.tv) return null;
  return user;
}

export function publicUser(u) {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, phone: u.phone,
    customer_id: u.customer_id, customer_name: u.customer_name || null,
    technician_id: u.technician_id || null,
  };
}

// Simple in-memory login throttle per container (defence in depth against brute force).
const attempts = new Map();
export function throttle(key) {
  const now = Date.now();
  const rec = attempts.get(key) || { n: 0, t: now };
  if (now - rec.t > 15 * 60_000) { rec.n = 0; rec.t = now; }
  rec.n++;
  attempts.set(key, rec);
  return rec.n > 10;
}
export function clearThrottle(key) { attempts.delete(key); }
