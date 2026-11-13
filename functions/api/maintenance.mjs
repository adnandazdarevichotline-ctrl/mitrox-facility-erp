// Equipment registry and preventive maintenance.
import { q, one, tx } from './db.mjs';
import { fail, need, isStaff, int, optInt, str, oneOf, num, date } from './core.mjs';
import { signAttachments } from './files.mjs';

const EQ_STATUS = ['operational', 'needs_attention', 'out_of_service', 'retired'];
const FREQ = ['daily', 'weekly', 'monthly', 'yearly'];
const OUTCOMES = ['ok', 'issues_found', 'not_completed'];

const toISO = (d) => d.toISOString().slice(0, 10);

export function advance(dateStr, frequency, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  if (frequency === 'daily') d.setUTCDate(d.getUTCDate() + n);
  if (frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * n);
  if (frequency === 'monthly') d.setUTCMonth(d.getUTCMonth() + n);
  if (frequency === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + n);
  return toISO(d);
}

// Records a completion and rolls the schedule forward to the next future due date.
export async function recordPmCompletion(c, { scheduleId, workOrderId = null, userId, technicianId, notes, laborHours, checklist = [], outcome = 'ok' }) {
  const p = (await c.query('SELECT * FROM pm_schedules WHERE id = $1 FOR UPDATE', [scheduleId])).rows[0];
  if (!p) fail(404, 'Schedule not found');
  const due = typeof p.next_due === 'string' ? p.next_due : toISO(p.next_due);
  const today = toISO(new Date());
  let next = advance(due, p.frequency, p.interval_count);
  while (next <= today) next = advance(next, p.frequency, p.interval_count);
  const r = (await c.query(
    `INSERT INTO pm_completions (pm_schedule_id, work_order_id, due_date, completed_by, technician_id, checklist_results, notes, labor_hours, outcome)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [scheduleId, workOrderId, due, userId, technicianId, JSON.stringify(checklist), notes || null, laborHours || null, outcome])).rows[0];
  await c.query('UPDATE pm_schedules SET next_due = $1, last_completed = CURRENT_DATE WHERE id = $2', [next, scheduleId]);
  return { id: r.id, next_due: next };
}

function eqScope(u, params) {
  if (u.role === 'customer') { params.push(u.customer_id || 0); return `e.customer_id = $${params.length}`; }
  return 'TRUE';
}

function pmScope(u, params) {
  if (u.role === 'customer') { params.push(u.customer_id || 0); return `p.customer_id = $${params.length}`; }
  if (u.role === 'technician') { params.push(u.technician_id || 0); return `p.technician_id = $${params.length}`; }
  return 'TRUE';
}

const PM_SELECT = `
  SELECT p.*, e.name AS equipment_name, e.asset_tag AS equipment_tag, c.name AS customer_name,
         l.name AS location_name, t.name AS technician_name,
         CASE WHEN p.next_due < CURRENT_DATE THEN 'overdue'
              WHEN p.next_due <= CURRENT_DATE + p.reminder_days THEN 'due_soon' ELSE 'scheduled' END AS due_state
    FROM pm_schedules p
    LEFT JOIN equipment e ON e.id = p.equipment_id
    LEFT JOIN customers c ON c.id = p.customer_id
    LEFT JOIN locations l ON l.id = p.location_id
    LEFT JOIN technicians t ON t.id = p.technician_id`;

export const actions = {
  'equipment.list': async (u, b) => {
    need(u);
    const params = [];
    const cond = [eqScope(u, params)];
    if (b.customer_id) { params.push(int(b.customer_id)); cond.push(`e.customer_id = $${params.length}`); }
    if (b.location_id) { params.push(int(b.location_id)); cond.push(`e.location_id = $${params.length}`); }
    if (b.status) { params.push(oneOf(b.status, EQ_STATUS, 'status')); cond.push(`e.status = $${params.length}`); }
    if (b.search) {
      params.push(`%${String(b.search).slice(0, 100)}%`);
      const i = params.length;
      cond.push(`(e.name ILIKE $${i} OR e.asset_tag ILIKE $${i} OR e.serial_number ILIKE $${i} OR e.model ILIKE $${i} OR e.manufacturer ILIKE $${i})`);
    }
    const r = await q(
      `SELECT e.*, c.name AS customer_name, l.name AS location_name,
         (SELECT min(p.next_due) FROM pm_schedules p WHERE p.equipment_id = e.id AND p.active) AS next_pm,
         (SELECT count(*)::int FROM work_orders w WHERE w.equipment_id = e.id AND w.status NOT IN ('completed','cancelled')) AS open_wo,
         (SELECT a.file_key FROM attachments a WHERE a.entity_type='equipment' AND a.entity_id=e.id AND a.mime LIKE 'image/%' ORDER BY a.created_at LIMIT 1) AS photo_key
         FROM equipment e LEFT JOIN customers c ON c.id = e.customer_id LEFT JOIN locations l ON l.id = e.location_id
        WHERE ${cond.join(' AND ')} ORDER BY e.asset_tag LIMIT 1000`, params);
    const withPhotos = await signAttachments(r.rows.filter((x) => x.photo_key).map((x) => ({ id: x.id, file_key: x.photo_key })));
    const photoMap = Object.fromEntries(withPhotos.map((x) => [x.id, x.url]));
    return { equipment: r.rows.map(({ photo_key, ...e }) => ({ ...e, photo_url: photoMap[e.id] || null })) };
  },

  'equipment.get': async (u, b) => {
    need(u);
    const params = [int(b.id)];
    const s = eqScope(u, params);
    const equipment = await one(
      `SELECT e.*, c.name AS customer_name, l.name AS location_name, l.address AS location_address
         FROM equipment e LEFT JOIN customers c ON c.id = e.customer_id LEFT JOIN locations l ON l.id = e.location_id
        WHERE e.id = $1 AND ${s}`, params);
    if (!equipment) fail(404, 'Equipment not found');
    const history = (await q(
      `SELECT w.id, w.title, w.status, w.priority, w.created_at, w.completed_at, w.resolution, w.labor_hours, t.name AS technician_name
         FROM work_orders w LEFT JOIN technicians t ON t.id = w.technician_id
        WHERE w.equipment_id = $1 ORDER BY w.created_at DESC LIMIT 200`, [equipment.id])).rows;
    const pmParams = [equipment.id];
    const schedules = (await q(`${PM_SELECT} WHERE p.equipment_id = $1 ORDER BY p.next_due`, pmParams)).rows;
    const completions = (await q(
      `SELECT pc.*, p.title, t.name AS technician_name, us.name AS completed_by_name
         FROM pm_completions pc JOIN pm_schedules p ON p.id = pc.pm_schedule_id
         LEFT JOIN technicians t ON t.id = pc.technician_id LEFT JOIN users us ON us.id = pc.completed_by
        WHERE p.equipment_id = $1 ORDER BY pc.completed_at DESC LIMIT 200`, [equipment.id])).rows;
    const attachments = await signAttachments((await q(
      `SELECT * FROM attachments WHERE entity_type='equipment' AND entity_id=$1 ORDER BY created_at`, [equipment.id])).rows);
    return { equipment, history, schedules, completions, attachments };
  },

  'equipment.save': async (u, b) => {
    need(u, 'admin', 'manager');
    const customerId = optInt(b.customer_id);
    const locationId = optInt(b.location_id);
    if (locationId) {
      const l = await one('SELECT customer_id FROM locations WHERE id = $1', [locationId]);
      if (!l) fail(400, 'Location not found');
      if (customerId && l.customer_id !== customerId) fail(400, 'Location does not belong to this customer');
    }
    let tag = str(b.asset_tag, { max: 60 });
    if (!tag) {
      const n = await one(`SELECT coalesce(max(id),0)+1 AS n FROM equipment`);
      tag = `EQ-${String(n.n).padStart(5, '0')}`;
    }
    const f = [tag, str(b.name, { required: true, name: 'Name', max: 200 }), str(b.category, { max: 80 }),
      str(b.manufacturer, { max: 120 }), str(b.model, { max: 120 }), str(b.serial_number, { max: 120 }),
      customerId, locationId, date(b.install_date), date(b.warranty_until),
      oneOf(b.status, EQ_STATUS, 'status', 'operational'), str(b.notes, { max: 4000 })];
    const dupe = await one('SELECT id FROM equipment WHERE asset_tag = $1 AND id <> $2', [tag, b.id ? int(b.id) : 0]);
    if (dupe) fail(409, 'Asset ID already in use');
    if (b.id) {
      const r = await q(
        `UPDATE equipment SET asset_tag=$1, name=$2, category=$3, manufacturer=$4, model=$5, serial_number=$6,
            customer_id=$7, location_id=$8, install_date=$9, warranty_until=$10, status=$11, notes=$12 WHERE id=$13`,
        [...f, int(b.id)]);
      if (!r.rowCount) fail(404, 'Equipment not found');
      return { id: int(b.id) };
    }
    const r = await one(
      `INSERT INTO equipment (asset_tag, name, category, manufacturer, model, serial_number, customer_id, location_id,
          install_date, warranty_until, status, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, f);
    return { id: r.id };
  },

  'equipment.setStatus': async (u, b) => {
    need(u, 'admin', 'manager', 'technician');
    await q('UPDATE equipment SET status = $1 WHERE id = $2', [oneOf(b.status, EQ_STATUS, 'status'), int(b.id)]);
    return { ok: true };
  },

  'equipment.delete': async (u, b) => {
    need(u, 'admin');
    await q('DELETE FROM equipment WHERE id = $1', [int(b.id)]);
    return { ok: true };
  },

  'pm.list': async (u, b) => {
    need(u);
    const params = [];
    const cond = [pmScope(u, params)];
    if (b.frequency) { params.push(oneOf(b.frequency, FREQ, 'frequency')); cond.push(`p.frequency = $${params.length}`); }
    if (b.due === 'overdue') cond.push('p.active AND p.next_due < CURRENT_DATE');
    if (b.due === 'due_soon') cond.push('p.active AND p.next_due >= CURRENT_DATE AND p.next_due <= CURRENT_DATE + p.reminder_days');
    if (b.active !== 'all') cond.push('p.active');
    const r = await q(`${PM_SELECT} WHERE ${cond.join(' AND ')} ORDER BY p.next_due LIMIT 1000`, params);
    return { schedules: r.rows };
  },

  'pm.get': async (u, b) => {
    need(u);
    const params = [int(b.id)];
    const s = pmScope(u, params);
    const schedule = await one(`${PM_SELECT} WHERE p.id = $1 AND ${s}`, params);
    if (!schedule) fail(404, 'Schedule not found');
    const completions = (await q(
      `SELECT pc.*, t.name AS technician_name, us.name AS completed_by_name,
         (SELECT count(*)::int FROM attachments a WHERE a.entity_type='pm_completion' AND a.entity_id = pc.id) AS attachment_count
         FROM pm_completions pc LEFT JOIN technicians t ON t.id = pc.technician_id LEFT JOIN users us ON us.id = pc.completed_by
        WHERE pc.pm_schedule_id = $1 ORDER BY pc.completed_at DESC LIMIT 200`, [schedule.id])).rows;
    const openWo = await one(
      `SELECT id, status FROM work_orders WHERE pm_schedule_id = $1 AND status NOT IN ('completed','cancelled') ORDER BY id DESC LIMIT 1`,
      [schedule.id]);
    return { schedule, completions, openWorkOrder: openWo };
  },

  'pm.save': async (u, b) => {
    need(u, 'admin', 'manager');
    const equipmentId = optInt(b.equipment_id);
    let customerId = optInt(b.customer_id);
    let locationId = optInt(b.location_id);
    if (equipmentId) {
      const e = await one('SELECT customer_id, location_id FROM equipment WHERE id = $1', [equipmentId]);
      if (!e) fail(400, 'Equipment not found');
      customerId = customerId || e.customer_id;
      locationId = locationId || e.location_id;
    }
    const frequency = oneOf(b.frequency, FREQ, 'frequency');
    if (!frequency) fail(400, 'Frequency is required');
    const startDate = date(b.start_date) || toISO(new Date());
    const checklist = (Array.isArray(b.checklist) ? b.checklist : String(b.checklist || '').split('\n'))
      .map((s) => String(s).trim()).filter(Boolean).slice(0, 50);
    const reminder = Math.min(Math.max(parseInt(b.reminder_days ?? 3, 10) || 0, 0), 60);
    const intervalCount = Math.min(Math.max(parseInt(b.interval_count ?? 1, 10) || 1, 1), 52);
    const f = [str(b.title, { required: true, name: 'Title', max: 200 }), str(b.description, { max: 4000 }),
      equipmentId, customerId, locationId, optInt(b.technician_id), frequency, intervalCount, startDate,
      reminder, JSON.stringify(checklist), num(b.estimated_hours), b.active !== false];
    if (b.id) {
      const nextDue = date(b.next_due);
      const r = await q(
        `UPDATE pm_schedules SET title=$1, description=$2, equipment_id=$3, customer_id=$4, location_id=$5, technician_id=$6,
            frequency=$7, interval_count=$8, start_date=$9, reminder_days=$10, checklist=$11, estimated_hours=$12, active=$13,
            next_due = coalesce($14, next_due) WHERE id=$15`, [...f, nextDue, int(b.id)]);
      if (!r.rowCount) fail(404, 'Schedule not found');
      return { id: int(b.id) };
    }
    const r = await one(
      `INSERT INTO pm_schedules (title, description, equipment_id, customer_id, location_id, technician_id, frequency,
          interval_count, start_date, reminder_days, checklist, estimated_hours, active, next_due)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$9) RETURNING id`, f);
    return { id: r.id };
  },

  'pm.delete': async (u, b) => {
    need(u, 'admin', 'manager');
    await q('DELETE FROM pm_schedules WHERE id = $1', [int(b.id)]);
    return { ok: true };
  },

  'pm.complete': async (u, b) => {
    need(u, 'admin', 'manager', 'technician');
    const id = int(b.id);
    const p = await one('SELECT * FROM pm_schedules WHERE id = $1', [id]);
    if (!p) fail(404, 'Schedule not found');
    if (u.role === 'technician' && p.technician_id !== u.technician_id) fail(403, 'This schedule is not assigned to you');
    const checklist = Array.isArray(b.checklist_results)
      ? b.checklist_results.slice(0, 50).map((c) => ({ item: String(c.item || '').slice(0, 300), done: !!c.done, note: String(c.note || '').slice(0, 500) }))
      : [];
    const result = await tx((c) => recordPmCompletion(c, {
      scheduleId: id, userId: u.id, technicianId: u.technician_id || p.technician_id,
      notes: str(b.notes, { max: 4000 }), laborHours: num(b.labor_hours), checklist,
      outcome: oneOf(b.outcome, OUTCOMES, 'outcome', 'ok'),
    }));
    return result;
  },

  // Creates a work order for the current occurrence so it shows on the live board.
  'pm.generateWorkOrder': async (u, b) => {
    need(u, 'admin', 'manager');
    const p = await one(`${PM_SELECT} WHERE p.id = $1`, [int(b.id)]);
    if (!p) fail(404, 'Schedule not found');
    const existing = await one(
      `SELECT id FROM work_orders WHERE pm_schedule_id = $1 AND status NOT IN ('completed','cancelled')`, [p.id]);
    if (existing) fail(409, `Work order #${existing.id} is already open for this schedule`);
    const status = p.technician_id ? 'assigned' : 'new';
    const checklist = (p.checklist || []).map((c) => `• ${c}`).join('\n');
    const id = await tx(async (c) => {
      const r = (await c.query(
        `INSERT INTO work_orders (title, description, category, priority, status, customer_id, location_id, equipment_id,
            technician_id, requested_by, due_date, pm_schedule_id)
         VALUES ($1,$2,'Preventive Maintenance','medium',$3,$4,$5,$6,$7,$8,$9::date + time '17:00',$10) RETURNING id`,
        [`PM: ${p.title}`, [p.description, checklist].filter(Boolean).join('\n\n') || null, status, p.customer_id,
          p.location_id, p.equipment_id, p.technician_id, u.id, p.next_due, p.id])).rows[0];
      await c.query(`INSERT INTO work_order_events (work_order_id, user_id, type, to_status, message) VALUES ($1,$2,'created',$3,$4)`,
        [r.id, u.id, status, 'Generated from preventive maintenance schedule']);
      return r.id;
    });
    return { id };
  },

  'pm.completion': async (u, b) => {
    need(u);
    const pc = await one(
      `SELECT pc.*, p.title, p.customer_id, p.technician_id AS schedule_tech, p.frequency, p.interval_count, e.name AS equipment_name, e.asset_tag AS equipment_tag,
              c.name AS customer_name, l.name AS location_name, t.name AS technician_name, us.name AS completed_by_name
         FROM pm_completions pc JOIN pm_schedules p ON p.id = pc.pm_schedule_id
         LEFT JOIN equipment e ON e.id = p.equipment_id LEFT JOIN customers c ON c.id = p.customer_id
         LEFT JOIN locations l ON l.id = p.location_id LEFT JOIN technicians t ON t.id = pc.technician_id
         LEFT JOIN users us ON us.id = pc.completed_by WHERE pc.id = $1`, [int(b.id)]);
    if (!pc) fail(404, 'Report not found');
    if (u.role === 'customer' && pc.customer_id !== u.customer_id) fail(404, 'Report not found');
    const attachments = await signAttachments((await q(
      `SELECT * FROM attachments WHERE entity_type='pm_completion' AND entity_id=$1 ORDER BY created_at`, [pc.id])).rows);
    return { completion: pc, attachments };
  },
};
