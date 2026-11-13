import { q, one, tx } from './db.mjs';
import { fail, need, isStaff, int, optInt, str, oneOf, num, date, WO_STATUSES, PRIORITIES } from './core.mjs';
import { recordPmCompletion } from './maintenance.mjs';
import { signAttachments } from './files.mjs';

const OPEN = ['new', 'pending', 'assigned', 'in_progress', 'waiting_parts'];
// Statuses a technician may move their own job into.
const TECH_STATUSES = ['in_progress', 'waiting_parts', 'completed', 'assigned'];

const SELECT = `
  SELECT w.*, c.name AS customer_name, l.name AS location_name, l.address AS location_address, l.city AS location_city,
         e.name AS equipment_name, e.asset_tag AS equipment_tag, t.name AS technician_name,
         ru.name AS requested_by_name, p.title AS pm_title,
         (SELECT count(*)::int FROM attachments a WHERE a.entity_type='work_order' AND a.entity_id=w.id) AS attachment_count
    FROM work_orders w
    LEFT JOIN customers c ON c.id = w.customer_id
    LEFT JOIN locations l ON l.id = w.location_id
    LEFT JOIN equipment e ON e.id = w.equipment_id
    LEFT JOIN technicians t ON t.id = w.technician_id
    LEFT JOIN users ru ON ru.id = w.requested_by
    LEFT JOIN pm_schedules p ON p.id = w.pm_schedule_id`;

// Row-level scope: customers see their company's orders, technicians see orders assigned to them.
export function scope(u, params, alias = 'w') {
  if (u.role === 'customer') { params.push(u.customer_id || 0); return `${alias}.customer_id = $${params.length}`; }
  if (u.role === 'technician') { params.push(u.technician_id || 0); return `${alias}.technician_id = $${params.length}`; }
  return 'TRUE';
}

export async function loadWorkOrder(u, id) {
  const params = [id];
  const s = scope(u, params);
  const wo = await one(`${SELECT} WHERE w.id = $1 AND ${s}`, params);
  if (!wo) fail(404, 'Work order not found');
  return wo;
}

async function logEvent(c, woId, userId, type, message, from = null, to = null) {
  await c.query(
    `INSERT INTO work_order_events (work_order_id, user_id, type, from_status, to_status, message) VALUES ($1,$2,$3,$4,$5,$6)`,
    [woId, userId, type, from, to, message]);
}

// Validates that location/equipment belong to the selected customer.
async function checkRefs(customerId, locationId, equipmentId) {
  if (locationId) {
    const l = await one('SELECT customer_id FROM locations WHERE id = $1', [locationId]);
    if (!l) fail(400, 'Location not found');
    if (customerId && l.customer_id !== customerId) fail(400, 'Location does not belong to this customer');
  }
  if (equipmentId) {
    const e = await one('SELECT customer_id FROM equipment WHERE id = $1', [equipmentId]);
    if (!e) fail(400, 'Equipment not found');
    if (customerId && e.customer_id && e.customer_id !== customerId) fail(400, 'Equipment does not belong to this customer');
  }
}

async function applyStatus(c, u, wo, to, extra = {}) {
  if (!WO_STATUSES.includes(to)) fail(400, 'Invalid status');
  if (wo.status === to) return;
  const sets = ['status = $1', 'updated_at = now()'];
  const vals = [to];
  if (to === 'in_progress' && !wo.started_at) sets.push('started_at = now()');
  if (to === 'completed') sets.push('completed_at = now()');
  if (wo.status === 'completed' && to !== 'completed') sets.push('completed_at = NULL');
  vals.push(wo.id);
  await c.query(`UPDATE work_orders SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  await logEvent(c, wo.id, u.id, 'status', extra.note || null, wo.status, to);
  if (to === 'completed' && wo.pm_schedule_id) {
    await recordPmCompletion(c, {
      scheduleId: wo.pm_schedule_id, workOrderId: wo.id, userId: u.id, technicianId: wo.technician_id,
      notes: extra.resolution ?? wo.resolution, laborHours: extra.labor_hours ?? wo.labor_hours,
    });
  }
}

export const actions = {
  'workorders.list': async (u, b) => {
    need(u);
    const params = [];
    const cond = [scope(u, params)];
    if (b.status === 'open') cond.push(`w.status IN ('${OPEN.join("','")}')`);
    else if (b.status) { params.push(oneOf(b.status, WO_STATUSES, 'status')); cond.push(`w.status = $${params.length}`); }
    if (b.priority) { params.push(oneOf(b.priority, PRIORITIES, 'priority')); cond.push(`w.priority = $${params.length}`); }
    if (b.customer_id) { params.push(int(b.customer_id)); cond.push(`w.customer_id = $${params.length}`); }
    if (b.technician_id) { params.push(int(b.technician_id)); cond.push(`w.technician_id = $${params.length}`); }
    if (b.equipment_id) { params.push(int(b.equipment_id)); cond.push(`w.equipment_id = $${params.length}`); }
    if (b.overdue) cond.push(`w.status IN ('${OPEN.join("','")}') AND w.due_date < now()`);
    if (b.search) {
      params.push(`%${String(b.search).slice(0, 100)}%`);
      const i = params.length;
      cond.push(`(w.title ILIKE $${i} OR w.description ILIKE $${i} OR c.name ILIKE $${i} OR l.name ILIKE $${i} OR w.id::text = trim(both '%' from $${i}))`);
    }
    // Board view hides old closed orders to stay fast.
    if (b.board) cond.push(`(w.status IN ('${OPEN.join("','")}') OR w.updated_at > now() - interval '14 days')`);
    const limit = Math.min(Number(b.limit) || 300, 1000);
    const r = await q(
      `${SELECT} WHERE ${cond.join(' AND ')}
       ORDER BY CASE w.priority WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                w.created_at DESC LIMIT ${limit}`, params);
    return { workOrders: r.rows };
  },

  'workorders.get': async (u, b) => {
    need(u);
    const wo = await loadWorkOrder(u, int(b.id));
    const events = (await q(
      `SELECT ev.*, us.name AS user_name, us.role AS user_role FROM work_order_events ev
         LEFT JOIN users us ON us.id = ev.user_id WHERE ev.work_order_id = $1 ORDER BY ev.created_at`, [wo.id])).rows;
    const attachments = await signAttachments((await q(
      `SELECT a.*, us.name AS uploaded_by_name FROM attachments a LEFT JOIN users us ON us.id = a.uploaded_by
        WHERE a.entity_type = 'work_order' AND a.entity_id = $1 ORDER BY a.created_at`, [wo.id])).rows);
    return { workOrder: wo, events, attachments };
  },

  'workorders.create': async (u, b) => {
    need(u);
    let customerId = optInt(b.customer_id);
    if (u.role === 'customer') customerId = u.customer_id;
    const locationId = optInt(b.location_id);
    const equipmentId = optInt(b.equipment_id);
    await checkRefs(customerId, locationId, equipmentId);
    const staff = isStaff(u);
    const technicianId = staff ? optInt(b.technician_id) : (u.role === 'technician' ? u.technician_id : null);
    let status = 'new';
    if (staff && b.status) status = oneOf(b.status, WO_STATUSES, 'status');
    if (technicianId && ['new', 'pending'].includes(status)) status = 'assigned';
    const row = await tx(async (c) => {
      const r = (await c.query(
        `INSERT INTO work_orders (title, description, category, priority, status, customer_id, location_id, equipment_id,
            technician_id, contact_name, contact_phone, requested_by, scheduled_start, due_date, pm_schedule_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [str(b.title, { required: true, name: 'Title', max: 200 }), str(b.description, { max: 8000 }),
          str(b.category, { max: 80 }), oneOf(b.priority, PRIORITIES, 'priority', 'medium'), status,
          customerId, locationId, equipmentId, technicianId,
          str(b.contact_name, { max: 120 }), str(b.contact_phone, { max: 50 }), u.id,
          staff ? date(b.scheduled_start) : null, staff ? date(b.due_date) : null,
          staff ? optInt(b.pm_schedule_id) : null])).rows[0];
      await logEvent(c, r.id, u.id, 'created', 'Work order created', null, status);
      return r;
    });
    return { id: row.id };
  },

  'workorders.update': async (u, b) => {
    need(u);
    const wo = await loadWorkOrder(u, int(b.id));
    await tx(async (c) => {
      if (isStaff(u)) {
        const customerId = b.customer_id !== undefined ? optInt(b.customer_id) : wo.customer_id;
        const locationId = b.location_id !== undefined ? optInt(b.location_id) : wo.location_id;
        const equipmentId = b.equipment_id !== undefined ? optInt(b.equipment_id) : wo.equipment_id;
        await checkRefs(customerId, locationId, equipmentId);
        await c.query(
          `UPDATE work_orders SET title=$1, description=$2, category=$3, priority=$4, customer_id=$5, location_id=$6,
              equipment_id=$7, contact_name=$8, contact_phone=$9, scheduled_start=$10, due_date=$11,
              resolution=$12, labor_hours=$13, parts_used=$14, updated_at=now() WHERE id=$15`,
          [str(b.title ?? wo.title, { required: true, name: 'Title', max: 200 }), str(b.description ?? wo.description, { max: 8000 }),
            str(b.category ?? wo.category, { max: 80 }), oneOf(b.priority ?? wo.priority, PRIORITIES, 'priority'),
            customerId, locationId, equipmentId,
            str(b.contact_name ?? wo.contact_name, { max: 120 }), str(b.contact_phone ?? wo.contact_phone, { max: 50 }),
            b.scheduled_start !== undefined ? date(b.scheduled_start) : wo.scheduled_start,
            b.due_date !== undefined ? date(b.due_date) : wo.due_date,
            str(b.resolution ?? wo.resolution, { max: 8000 }), b.labor_hours !== undefined ? num(b.labor_hours) : wo.labor_hours,
            str(b.parts_used ?? wo.parts_used, { max: 4000 }), wo.id]);
        if (b.priority && b.priority !== wo.priority)
          await logEvent(c, wo.id, u.id, 'priority', `Priority changed from ${wo.priority} to ${b.priority}`);
      } else if (u.role === 'technician') {
        await c.query(
          `UPDATE work_orders SET resolution=$1, labor_hours=$2, parts_used=$3, updated_at=now() WHERE id=$4`,
          [str(b.resolution ?? wo.resolution, { max: 8000 }), b.labor_hours !== undefined ? num(b.labor_hours) : wo.labor_hours,
            str(b.parts_used ?? wo.parts_used, { max: 4000 }), wo.id]);
      } else {
        if (wo.status !== 'new') fail(403, 'This request is already being processed and can no longer be edited');
        const locationId = b.location_id !== undefined ? optInt(b.location_id) : wo.location_id;
        const equipmentId = b.equipment_id !== undefined ? optInt(b.equipment_id) : wo.equipment_id;
        await checkRefs(u.customer_id, locationId, equipmentId);
        await c.query(
          `UPDATE work_orders SET title=$1, description=$2, priority=$3, location_id=$4, equipment_id=$5,
              contact_name=$6, contact_phone=$7, updated_at=now() WHERE id=$8`,
          [str(b.title ?? wo.title, { required: true, name: 'Title', max: 200 }), str(b.description ?? wo.description, { max: 8000 }),
            oneOf(b.priority ?? wo.priority, PRIORITIES, 'priority'), locationId, equipmentId,
            str(b.contact_name ?? wo.contact_name, { max: 120 }), str(b.contact_phone ?? wo.contact_phone, { max: 50 }), wo.id]);
      }
    });
    return { ok: true };
  },

  'workorders.setStatus': async (u, b) => {
    need(u);
    const wo = await loadWorkOrder(u, int(b.id));
    const to = oneOf(b.status, WO_STATUSES, 'status');
    if (!to) fail(400, 'Status is required');
    if (u.role === 'technician') {
      if (!TECH_STATUSES.includes(to)) fail(403, 'Technicians cannot set this status');
      if (['completed', 'cancelled'].includes(wo.status)) fail(403, 'Closed work orders can only be reopened by a manager');
    }
    if (u.role === 'customer') {
      if (to !== 'cancelled' || !['new', 'pending'].includes(wo.status)) fail(403, 'You can only cancel requests that have not been assigned yet');
    }
    if (to === 'assigned' && !wo.technician_id) fail(400, 'Assign a technician first');
    await tx(async (c) => {
      if (to === 'completed' && (b.resolution !== undefined || b.labor_hours !== undefined || b.parts_used !== undefined)) {
        await c.query(
          `UPDATE work_orders SET resolution = coalesce($1, resolution), labor_hours = coalesce($2, labor_hours),
             parts_used = coalesce($3, parts_used) WHERE id = $4`,
          [str(b.resolution, { max: 8000 }), num(b.labor_hours), str(b.parts_used, { max: 4000 }), wo.id]);
      }
      await applyStatus(c, u, wo, to, { note: str(b.note, { max: 2000 }), resolution: b.resolution, labor_hours: b.labor_hours });
    });
    return { ok: true };
  },

  'workorders.assign': async (u, b) => {
    need(u, 'admin', 'manager');
    const wo = await loadWorkOrder(u, int(b.id));
    const techId = optInt(b.technician_id);
    let tech = null;
    if (techId) {
      tech = await one('SELECT id, name, active FROM technicians WHERE id = $1', [techId]);
      if (!tech || !tech.active) fail(400, 'Technician not found or inactive');
    }
    await tx(async (c) => {
      await c.query(
        `UPDATE work_orders SET technician_id=$1, scheduled_start=coalesce($2, scheduled_start),
            due_date=coalesce($3, due_date), updated_at=now() WHERE id=$4`,
        [techId, date(b.scheduled_start), date(b.due_date), wo.id]);
      await logEvent(c, wo.id, u.id, 'assign', tech ? `Assigned to ${tech.name}` : 'Technician unassigned');
      if (tech && ['new', 'pending'].includes(wo.status)) await applyStatus(c, u, wo, 'assigned');
      if (!tech && ['assigned', 'in_progress', 'waiting_parts'].includes(wo.status)) await applyStatus(c, u, wo, 'pending');
    });
    return { ok: true };
  },

  'workorders.comment': async (u, b) => {
    need(u);
    const wo = await loadWorkOrder(u, int(b.id));
    const msg = str(b.message, { required: true, name: 'Comment', max: 4000 });
    await q(`INSERT INTO work_order_events (work_order_id, user_id, type, message) VALUES ($1,$2,'comment',$3)`, [wo.id, u.id, msg]);
    await q('UPDATE work_orders SET updated_at = now() WHERE id = $1', [wo.id]);
    return { ok: true };
  },

  'workorders.delete': async (u, b) => {
    need(u, 'admin');
    await q('DELETE FROM work_orders WHERE id = $1', [int(b.id)]);
    return { ok: true };
  },
};
