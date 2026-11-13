export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const fail = (status, message) => { throw new HttpError(status, message); };

export function need(user, ...roles) {
  if (!user) fail(401, 'Not signed in');
  if (roles.length && !roles.includes(user.role)) fail(403, 'You do not have permission for this action');
}

export const isStaff = (u) => u.role === 'admin' || u.role === 'manager';

export function int(v, name = 'id') {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) fail(400, `Invalid ${name}`);
  return n;
}

export function optInt(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) fail(400, 'Invalid reference');
  return n;
}

export function str(v, { max = 2000, required = false, name = 'field' } = {}) {
  if (v === undefined || v === null || String(v).trim() === '') {
    if (required) fail(400, `${name} is required`);
    return null;
  }
  const s = String(v).trim();
  if (s.length > max) fail(400, `${name} is too long`);
  return s;
}

export function oneOf(v, allowed, name, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  if (!allowed.includes(v)) fail(400, `Invalid ${name}`);
  return v;
}

export function date(v) {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d)) fail(400, 'Invalid date');
  return v;
}

export function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) fail(400, 'Invalid number');
  return n;
}

// Build "SET a=$1, b=$2" for the provided keys only (partial updates).
export function setClause(fields, startIndex = 1) {
  const keys = Object.keys(fields);
  return {
    sql: keys.map((k, i) => `${k} = $${i + startIndex}`).join(', '),
    values: keys.map((k) => fields[k]),
  };
}

export const WO_STATUSES = ['new', 'pending', 'assigned', 'in_progress', 'waiting_parts', 'completed', 'cancelled'];
export const PRIORITIES = ['low', 'medium', 'high', 'emergency'];
