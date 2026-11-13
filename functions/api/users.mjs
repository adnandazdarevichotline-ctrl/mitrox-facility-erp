import { q, one, tx } from './db.mjs';
import { signToken, hashPassword, verifyPassword, validatePassword, publicUser, throttle, clearThrottle } from './auth.mjs';
import { fail, need, int, optInt, str, oneOf } from './core.mjs';

const ROLES = ['admin', 'manager', 'technician', 'customer'];
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

async function loadUserForSession(id) {
  return one(
    `SELECT u.*, t.id AS technician_id, c.name AS customer_name
       FROM users u LEFT JOIN technicians t ON t.user_id = u.id
       LEFT JOIN customers c ON c.id = u.customer_id WHERE u.id = $1`, [id]);
}

export const actions = {
  'auth.status': async () => {
    const r = await one('SELECT count(*)::int AS n FROM users');
    return { needsSetup: r.n === 0 };
  },

  // First-run: creates the initial administrator. Only works while there are no users.
  'auth.setup': async (_u, b) => {
    const name = str(b.name, { required: true, name: 'Name', max: 120 });
    const email = str(b.email, { required: true, name: 'Email', max: 200 }).toLowerCase();
    if (!emailOk(email)) fail(400, 'Invalid email');
    const pwErr = validatePassword(b.password);
    if (pwErr) fail(400, pwErr);
    const hash = await hashPassword(b.password);
    const created = await tx(async (c) => {
      await c.query('LOCK TABLE users IN EXCLUSIVE MODE');
      const n = (await c.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
      if (n > 0) fail(409, 'Setup has already been completed');
      return (await c.query(
        `INSERT INTO users (email, password_hash, name, role) VALUES ($1,$2,$3,'admin') RETURNING id`,
        [email, hash, name])).rows[0];
    });
    const user = await loadUserForSession(created.id);
    return { token: signToken(user), user: publicUser(user) };
  },

  'auth.login': async (_u, b, ctx) => {
    const email = String(b.email || '').trim().toLowerCase();
    const key = `${ctx.ip}|${email}`;
    if (throttle(key)) fail(429, 'Too many attempts. Try again in 15 minutes.');
    const row = await one('SELECT id, password_hash, active FROM users WHERE email = $1', [email]);
    const ok = row && row.active && await verifyPassword(String(b.password || ''), row.password_hash);
    if (!ok) fail(401, 'Invalid email or password');
    clearThrottle(key);
    await q('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
    const user = await loadUserForSession(row.id);
    return { token: signToken(user), user: publicUser(user) };
  },

  'auth.me': async (u) => { need(u); return { user: publicUser(u) }; },

  // Signs the user out everywhere by invalidating all issued tokens.
  'auth.logoutAll': async (u) => {
    need(u);
    await q('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [u.id]);
    return { ok: true };
  },

  'auth.changePassword': async (u, b) => {
    need(u);
    const row = await one('SELECT password_hash FROM users WHERE id = $1', [u.id]);
    if (!await verifyPassword(String(b.current || ''), row.password_hash)) fail(400, 'Current password is incorrect');
    const pwErr = validatePassword(b.password);
    if (pwErr) fail(400, pwErr);
    const r = await one(
      'UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2 RETURNING token_version',
      [await hashPassword(b.password), u.id]);
    return { token: signToken({ id: u.id, token_version: r.token_version }) };
  },

  'auth.updateProfile': async (u, b) => {
    need(u);
    await q('UPDATE users SET name = COALESCE($1, name), phone = $2 WHERE id = $3',
      [str(b.name, { max: 120 }), str(b.phone, { max: 50 }), u.id]);
    return { user: publicUser(await loadUserForSession(u.id)) };
  },

  'users.list': async (u) => {
    need(u, 'admin', 'manager');
    const r = await q(
      `SELECT u.id, u.email, u.name, u.role, u.phone, u.customer_id, u.active, u.last_login_at, u.created_at,
              c.name AS customer_name, t.id AS technician_id
         FROM users u LEFT JOIN customers c ON c.id = u.customer_id
         LEFT JOIN technicians t ON t.user_id = u.id
        ORDER BY u.active DESC, u.role, u.name`);
    return { users: r.rows };
  },

  'users.create': async (u, b) => {
    need(u, 'admin', 'manager');
    const role = oneOf(b.role, ROLES, 'role');
    if (!role) fail(400, 'Role is required');
    if (u.role === 'manager' && !['technician', 'customer'].includes(role))
      fail(403, 'Managers can only create technician and customer accounts');
    const name = str(b.name, { required: true, name: 'Name', max: 120 });
    const email = str(b.email, { required: true, name: 'Email', max: 200 }).toLowerCase();
    if (!emailOk(email)) fail(400, 'Invalid email');
    const pwErr = validatePassword(b.password);
    if (pwErr) fail(400, pwErr);
    const customerId = role === 'customer' ? optInt(b.customer_id) : null;
    if (role === 'customer' && !customerId) fail(400, 'Customer accounts must be linked to a customer');
    const technicianId = role === 'technician' ? optInt(b.technician_id) : null;
    const hash = await hashPassword(b.password);
    const phone = str(b.phone, { max: 50 });
    const id = await tx(async (c) => {
      const exists = await c.query('SELECT 1 FROM users WHERE email = $1', [email]);
      if (exists.rowCount) fail(409, 'A user with this email already exists');
      const row = (await c.query(
        `INSERT INTO users (email, password_hash, name, role, phone, customer_id)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [email, hash, name, role, phone, customerId])).rows[0];
      if (role === 'technician') {
        if (technicianId) {
          const t = await c.query('UPDATE technicians SET user_id = $1 WHERE id = $2 AND user_id IS NULL', [row.id, technicianId]);
          if (!t.rowCount) fail(400, 'Technician profile not found or already linked to a login');
        } else {
          await c.query('INSERT INTO technicians (user_id, name, email, phone) VALUES ($1,$2,$3,$4)',
            [row.id, name, email, phone]);
        }
      }
      return row.id;
    });
    return { id };
  },

  'users.update': async (u, b) => {
    need(u, 'admin', 'manager');
    const id = int(b.id);
    const target = await one('SELECT id, role FROM users WHERE id = $1', [id]);
    if (!target) fail(404, 'User not found');
    const role = oneOf(b.role, ROLES, 'role', target.role);
    if (u.role === 'manager' && (!['technician', 'customer'].includes(target.role) || !['technician', 'customer'].includes(role)))
      fail(403, 'Managers can only manage technician and customer accounts');
    if (id === u.id && (role !== u.role || b.active === false)) fail(400, 'You cannot change your own role or deactivate yourself');
    const active = b.active === undefined ? true : !!b.active;
    const customerId = role === 'customer' ? optInt(b.customer_id) : null;
    if (role === 'customer' && !customerId) fail(400, 'Customer accounts must be linked to a customer');
    const email = str(b.email, { required: true, name: 'Email', max: 200 }).toLowerCase();
    if (!emailOk(email)) fail(400, 'Invalid email');
    const dupe = await one('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [email, id]);
    if (dupe) fail(409, 'A user with this email already exists');
    // Role or activation change invalidates existing sessions.
    await q(
      `UPDATE users SET name=$1, email=$2, phone=$3, role=$4, customer_id=$5, active=$6,
              token_version = token_version + CASE WHEN role <> $4 OR active <> $6 THEN 1 ELSE 0 END
        WHERE id=$7`,
      [str(b.name, { required: true, name: 'Name', max: 120 }), email, str(b.phone, { max: 50 }),
        role, customerId, active, id]);
    if (role === 'technician') {
      const t = await one('SELECT id FROM technicians WHERE user_id = $1', [id]);
      if (!t) await q('INSERT INTO technicians (user_id, name, email) VALUES ($1,$2,$3)', [id, b.name, email]);
    }
    return { ok: true };
  },

  'users.resetPassword': async (u, b) => {
    need(u, 'admin', 'manager');
    const id = int(b.id);
    const target = await one('SELECT role FROM users WHERE id = $1', [id]);
    if (!target) fail(404, 'User not found');
    if (u.role === 'manager' && !['technician', 'customer'].includes(target.role)) fail(403, 'Not allowed');
    const pwErr = validatePassword(b.password);
    if (pwErr) fail(400, pwErr);
    await q('UPDATE users SET password_hash=$1, token_version = token_version + 1 WHERE id=$2',
      [await hashPassword(b.password), id]);
    return { ok: true };
  },
};
