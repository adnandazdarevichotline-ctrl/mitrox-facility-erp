/**
 * MITROX Facility ERP — API
 *
 * Single action-dispatched endpoint: POST { action, ...params } with `Authorization: Bearer <token>`.
 * Every action checks the caller's role and scopes data (customers → own company, technicians → own jobs).
 */
import { migrate } from './db.mjs';
import { authenticate } from './auth.mjs';
import { HttpError } from './core.mjs';
import { actions as userActions } from './users.mjs';
import { actions as directoryActions } from './directory.mjs';
import { actions as woActions } from './workorders.mjs';
import { actions as maintenanceActions } from './maintenance.mjs';
import { actions as fileActions } from './files.mjs';
import { actions as reportActions } from './reports.mjs';
import { actions as seedActions } from './seed.mjs';

const ACTIONS = {
  ...userActions, ...directoryActions, ...woActions, ...maintenanceActions,
  ...fileActions, ...reportActions, ...seedActions,
};
const PUBLIC = new Set(['auth.status', 'auth.setup', 'auth.login']);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

const json = (data, statusCode = 200) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS },
  body: JSON.stringify(data),
});

export const handler = async (event) => {
  const method = event.requestContext?.http?.method || event.httpMethod || 'POST';
  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (method !== 'POST') return json({ error: 'Use POST' }, 405);

  try {
    let raw = event.body || '{}';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString();
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const fn = ACTIONS[body.action];
    if (!fn) return json({ error: 'Unknown action' }, 400);

    await migrate();
    const headers = event.headers || {};
    const user = PUBLIC.has(body.action) ? null : await authenticate(headers);
    if (!PUBLIC.has(body.action) && !user) return json({ error: 'Session expired. Please sign in again.' }, 401);
    const ip = (headers['x-forwarded-for'] || '').split(',')[0].trim() || event.requestContext?.http?.sourceIp || '';
    return json(await fn(user, body, { ip }));
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    if (err.code === '23503') return json({ error: 'This record is referenced by other data and cannot be changed this way' }, 409);
    if (err.code === '23505') return json({ error: 'A record with these details already exists' }, 409);
    console.error(err);
    return json({ error: 'Internal server error' }, 500);
  }
};
