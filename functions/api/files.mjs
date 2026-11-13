import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { q, one } from './db.mjs';
import { fail, need, isStaff, int, str, oneOf } from './core.mjs';

const s3 = new S3Client({ region: process.env.AWS_REGION || 'eu-central-1' });
const BUCKET = () => process.env.STORAGE_BUCKET;
const MAX_SIZE = 25 * 1024 * 1024;
const ENTITIES = ['work_order', 'equipment', 'pm_completion'];
const KINDS = ['before', 'after', 'photo', 'document', 'report'];
const ALLOWED_MIME = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf|text\/plain|text\/csv|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel|zip))$/;

// Files live under a private prefix; reads go through short-lived signed URLs.
export async function signAttachments(rows) {
  return Promise.all(rows.map(async (a) => ({
    ...a,
    url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET(), Key: a.file_key }), { expiresIn: 3600 }),
  })));
}

// Confirms the caller may see (write=false) or attach to (write=true) the entity.
async function checkEntityAccess(u, type, id, write) {
  if (type === 'work_order') {
    const { loadWorkOrder } = await import('./workorders.mjs');
    await loadWorkOrder(u, id);
    return;
  }
  if (type === 'equipment') {
    const e = await one('SELECT customer_id FROM equipment WHERE id = $1', [id]);
    if (!e) fail(404, 'Equipment not found');
    if (u.role === 'customer' && (write || e.customer_id !== u.customer_id)) fail(403, 'Not allowed');
    return;
  }
  if (type === 'pm_completion') {
    const c = await one(
      `SELECT p.customer_id, p.technician_id FROM pm_completions pc JOIN pm_schedules p ON p.id = pc.pm_schedule_id WHERE pc.id = $1`, [id]);
    if (!c) fail(404, 'Maintenance report not found');
    if (u.role === 'customer' && (write || c.customer_id !== u.customer_id)) fail(403, 'Not allowed');
    return;
  }
  fail(400, 'Invalid entity');
}

export const actions = {
  'files.uploadUrl': async (u, b) => {
    need(u);
    const type = oneOf(b.entity_type, ENTITIES, 'entity');
    const id = int(b.entity_id);
    await checkEntityAccess(u, type, id, true);
    const mime = String(b.mime || '');
    if (!ALLOWED_MIME.test(mime)) fail(400, 'This file type is not allowed');
    if (!(Number(b.size) > 0) || Number(b.size) > MAX_SIZE) fail(400, 'Files must be smaller than 25 MB');
    const safe = String(b.file_name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
    const key = `files/${type}/${id}/${crypto.randomUUID()}-${safe}`;
    const uploadUrl = await getSignedUrl(s3,
      new PutObjectCommand({ Bucket: BUCKET(), Key: key, ContentType: mime }), { expiresIn: 900 });
    return { uploadUrl, key };
  },

  'files.attach': async (u, b) => {
    need(u);
    const type = oneOf(b.entity_type, ENTITIES, 'entity');
    const id = int(b.entity_id);
    await checkEntityAccess(u, type, id, true);
    const key = String(b.key || '');
    if (!key.startsWith(`files/${type}/${id}/`) || key.includes('..')) fail(400, 'Invalid file key');
    const r = await one(
      `INSERT INTO attachments (entity_type, entity_id, kind, file_key, file_name, mime, size, caption, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [type, id, oneOf(b.kind, KINDS, 'kind', 'document'), key, str(b.file_name, { max: 200 }) || 'file',
        str(b.mime, { max: 100 }), Number(b.size) || null, str(b.caption, { max: 500 }), u.id]);
    if (type === 'work_order') {
      await q(`INSERT INTO work_order_events (work_order_id, user_id, type, message) VALUES ($1,$2,'attachment',$3)`,
        [id, u.id, `Uploaded ${b.kind || 'document'}: ${b.file_name}`]);
    }
    return { id: r.id };
  },

  'files.list': async (u, b) => {
    need(u);
    const type = oneOf(b.entity_type, ENTITIES, 'entity');
    const id = int(b.entity_id);
    await checkEntityAccess(u, type, id, false);
    const rows = (await q(
      `SELECT a.*, us.name AS uploaded_by_name FROM attachments a LEFT JOIN users us ON us.id = a.uploaded_by
        WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at`, [type, id])).rows;
    return { attachments: await signAttachments(rows) };
  },

  'files.delete': async (u, b) => {
    need(u);
    const a = await one('SELECT * FROM attachments WHERE id = $1', [int(b.id)]);
    if (!a) fail(404, 'File not found');
    if (!isStaff(u) && a.uploaded_by !== u.id) fail(403, 'You can only delete files you uploaded');
    await checkEntityAccess(u, a.entity_type, a.entity_id, true);
    await q('DELETE FROM attachments WHERE id = $1', [a.id]);
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET(), Key: a.file_key })).catch((e) => console.error('s3 delete', e.message));
    return { ok: true };
  },

  // Photo gallery across work orders (before/after) — scoped like work orders.
  'files.gallery': async (u, b) => {
    need(u);
    const params = [];
    let s = 'TRUE';
    if (u.role === 'customer') { params.push(u.customer_id || 0); s = `w.customer_id = $1`; }
    if (u.role === 'technician') { params.push(u.technician_id || 0); s = `w.technician_id = $1`; }
    if (b.kind) { params.push(oneOf(b.kind, KINDS, 'kind')); s += ` AND a.kind = $${params.length}`; }
    const rows = (await q(
      `SELECT a.*, w.title AS work_order_title, c.name AS customer_name, us.name AS uploaded_by_name
         FROM attachments a JOIN work_orders w ON a.entity_type = 'work_order' AND w.id = a.entity_id
         LEFT JOIN customers c ON c.id = w.customer_id LEFT JOIN users us ON us.id = a.uploaded_by
        WHERE ${s} ORDER BY a.created_at DESC LIMIT 200`, params)).rows;
    return { attachments: await signAttachments(rows) };
  },
};
