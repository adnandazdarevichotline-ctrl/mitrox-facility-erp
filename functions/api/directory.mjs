// Customers, locations and technicians.
import { q, one } from './db.mjs';
import { fail, need, isStaff, int, optInt, str, oneOf, num, date } from './core.mjs';

const AVAIL = ['available', 'busy', 'off_duty', 'on_leave'];

function customerFields(b) {
  return [
    str(b.name, { required: true, name: 'Customer name', max: 200 }),
    str(b.contact_name, { max: 120 }), str(b.email, { max: 200 }), str(b.phone, { max: 50 }),
    str(b.address, { max: 500 }), str(b.notes, { max: 4000 }),
  ];
}

function locationFields(b) {
  return [
    int(b.customer_id, 'customer'),
    str(b.name, { required: true, name: 'Location name', max: 200 }),
    str(b.address, { max: 500 }), str(b.city, { max: 120 }),
    str(b.contact_name, { max: 120 }), str(b.contact_phone, { max: 50 }), str(b.notes, { max: 4000 }),
  ];
}

const timeOk = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

export const actions = {
  'customers.list': async (u) => {
    need(u);
    const where = u.role === 'customer' ? 'WHERE c.id = $1' : '';
    const params = u.role === 'customer' ? [u.customer_id] : [];
    const r = await q(
      `SELECT c.*,
         (SELECT count(*)::int FROM locations l WHERE l.customer_id = c.id) AS location_count,
         (SELECT count(*)::int FROM equipment e WHERE e.customer_id = c.id) AS equipment_count,
         (SELECT count(*)::int FROM work_orders w WHERE w.customer_id = c.id AND w.status NOT IN ('completed','cancelled')) AS open_wo_count
         FROM customers c ${where} ORDER BY c.name`, params);
    return { customers: r.rows };
  },

  'customers.get': async (u, b) => {
    need(u);
    const id = int(b.id);
    if (u.role === 'customer' && u.customer_id !== id) fail(403, 'Not allowed');
    if (u.role === 'technician') fail(403, 'Not allowed');
    const customer = await one('SELECT * FROM customers WHERE id = $1', [id]);
    if (!customer) fail(404, 'Customer not found');
    const locations = (await q('SELECT * FROM locations WHERE customer_id = $1 ORDER BY name', [id])).rows;
    const users = isStaff(u)
      ? (await q('SELECT id, name, email, active FROM users WHERE customer_id = $1 ORDER BY name', [id])).rows : [];
    return { customer, locations, users };
  },

  'customers.save': async (u, b) => {
    need(u, 'admin', 'manager');
    const f = customerFields(b);
    if (b.id) {
      const r = await q(
        `UPDATE customers SET name=$1, contact_name=$2, email=$3, phone=$4, address=$5, notes=$6 WHERE id=$7`,
        [...f, int(b.id)]);
      if (!r.rowCount) fail(404, 'Customer not found');
      return { id: int(b.id) };
    }
    const r = await one(
      `INSERT INTO customers (name, contact_name, email, phone, address, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, f);
    return { id: r.id };
  },

  'customers.delete': async (u, b) => {
    need(u, 'admin');
    await q('DELETE FROM customers WHERE id = $1', [int(b.id)]);
    return { ok: true };
  },

  // Every role that creates work orders needs the location list; customers only see their own.
  'locations.list': async (u, b) => {
    need(u);
    const params = [];
    const cond = [];
    if (u.role === 'customer') { params.push(u.customer_id); cond.push(`l.customer_id = $${params.length}`); }
    else if (b.customer_id) { params.push(int(b.customer_id)); cond.push(`l.customer_id = $${params.length}`); }
    const r = await q(
      `SELECT l.*, c.name AS customer_name FROM locations l JOIN customers c ON c.id = l.customer_id
       ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY c.name, l.name`, params);
    return { locations: r.rows };
  },

  'locations.save': async (u, b) => {
    need(u, 'admin', 'manager');
    const f = locationFields(b);
    if (b.id) {
      const r = await q(
        `UPDATE locations SET customer_id=$1, name=$2, address=$3, city=$4, contact_name=$5, contact_phone=$6, notes=$7 WHERE id=$8`,
        [...f, int(b.id)]);
      if (!r.rowCount) fail(404, 'Location not found');
      return { id: int(b.id) };
    }
    const r = await one(
      `INSERT INTO locations (customer_id, name, address, city, contact_name, contact_phone, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, f);
    return { id: r.id };
  },

  'locations.delete': async (u, b) => {
    need(u, 'admin', 'manager');
    await q('DELETE FROM locations WHERE id = $1', [int(b.id)]);
    return { ok: true };
  },

  'technicians.list': async (u) => {
    need(u, 'admin', 'manager', 'technician');
    const params = [];
    let where = '';
    if (u.role === 'technician') { params.push(u.technician_id || 0); where = 'WHERE t.id = $1'; }
    const r = await q(
      `SELECT t.*, us.email AS login_email, us.active AS login_active,
         (SELECT count(*)::int FROM work_orders w WHERE w.technician_id = t.id
            AND w.status IN ('assigned','in_progress','waiting_parts')) AS open_jobs,
         (SELECT count(*)::int FROM work_orders w WHERE w.technician_id = t.id
            AND w.status NOT IN ('completed','cancelled') AND w.due_date < now()) AS overdue_jobs,
         (SELECT count(*)::int FROM work_orders w WHERE w.technician_id = t.id
            AND w.status = 'completed' AND w.completed_at >= now() - interval '30 days') AS completed_30d,
         (SELECT min(w.due_date) FROM work_orders w WHERE w.technician_id = t.id
            AND w.status NOT IN ('completed','cancelled') AND w.due_date IS NOT NULL) AS next_deadline
         FROM technicians t LEFT JOIN users us ON us.id = t.user_id
         ${where} ORDER BY t.active DESC, t.name`, params);
    return { technicians: r.rows };
  },

  // Lightweight list for assignment dropdowns.
  'technicians.options': async (u) => {
    need(u, 'admin', 'manager', 'technician');
    const r = await q(`SELECT id, name, availability, trade FROM technicians WHERE active ORDER BY name`);
    return { technicians: r.rows };
  },

  'technicians.get': async (u, b) => {
    need(u, 'admin', 'manager', 'technician');
    const id = int(b.id);
    if (u.role === 'technician' && u.technician_id !== id) fail(403, 'Not allowed');
    const technician = await one(
      `SELECT t.*, us.email AS login_email FROM technicians t LEFT JOIN users us ON us.id = t.user_id WHERE t.id = $1`, [id]);
    if (!technician) fail(404, 'Technician not found');
    const active = (await q(
      `SELECT w.id, w.title, w.status, w.priority, w.due_date, w.scheduled_start, c.name AS customer_name, l.name AS location_name
         FROM work_orders w LEFT JOIN customers c ON c.id = w.customer_id LEFT JOIN locations l ON l.id = w.location_id
        WHERE w.technician_id = $1 AND w.status NOT IN ('completed','cancelled')
        ORDER BY w.due_date NULLS LAST, w.created_at`, [id])).rows;
    const history = (await q(
      `SELECT w.id, w.title, w.status, w.priority, w.completed_at, w.due_date, w.labor_hours, w.started_at,
              c.name AS customer_name, l.name AS location_name
         FROM work_orders w LEFT JOIN customers c ON c.id = w.customer_id LEFT JOIN locations l ON l.id = w.location_id
        WHERE w.technician_id = $1 AND w.status IN ('completed','cancelled')
        ORDER BY w.completed_at DESC NULLS LAST, w.updated_at DESC LIMIT 100`, [id])).rows;
    const pm = (await q(
      `SELECT p.id, p.title, p.frequency, p.interval_count, p.next_due, e.name AS equipment_name, c.name AS customer_name
         FROM pm_schedules p LEFT JOIN equipment e ON e.id = p.equipment_id LEFT JOIN customers c ON c.id = p.customer_id
        WHERE p.technician_id = $1 AND p.active ORDER BY p.next_due`, [id])).rows;
    const stats = await one(
      `SELECT count(*) FILTER (WHERE status='completed')::int AS completed,
              count(*) FILTER (WHERE status='completed' AND (due_date IS NULL OR completed_at <= due_date))::int AS on_time,
              coalesce(sum(labor_hours) FILTER (WHERE status='completed'),0)::float AS hours,
              avg(extract(epoch FROM completed_at - created_at)/3600) FILTER (WHERE status='completed')::float AS avg_turnaround_h
         FROM work_orders WHERE technician_id = $1`, [id]);
    return { technician, active, history, pm, stats };
  },

  'technicians.save': async (u, b) => {
    need(u, 'admin', 'manager');
    const workDays = Array.isArray(b.work_days) ? b.work_days.map(Number).filter((d) => d >= 0 && d <= 6) : [1, 2, 3, 4, 5];
    const shiftStart = b.shift_start || '08:00';
    const shiftEnd = b.shift_end || '17:00';
    if (!timeOk(shiftStart) || !timeOk(shiftEnd)) fail(400, 'Invalid shift time');
    const skills = (Array.isArray(b.skills) ? b.skills : String(b.skills || '').split(','))
      .map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
    const f = [
      str(b.name, { required: true, name: 'Name', max: 120 }), str(b.email, { max: 200 }), str(b.phone, { max: 50 }),
      str(b.trade, { max: 120 }), skills, oneOf(b.availability, AVAIL, 'availability', 'available'),
      workDays, shiftStart, shiftEnd, num(b.hourly_rate), str(b.notes, { max: 4000 }), b.active !== false,
    ];
    if (b.id) {
      const r = await q(
        `UPDATE technicians SET name=$1, email=$2, phone=$3, trade=$4, skills=$5, availability=$6, work_days=$7,
                shift_start=$8, shift_end=$9, hourly_rate=$10, notes=$11, active=$12 WHERE id=$13`, [...f, int(b.id)]);
      if (!r.rowCount) fail(404, 'Technician not found');
      return { id: int(b.id) };
    }
    const r = await one(
      `INSERT INTO technicians (name, email, phone, trade, skills, availability, work_days, shift_start, shift_end, hourly_rate, notes, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, f);
    return { id: r.id };
  },

  'technicians.setAvailability': async (u, b) => {
    need(u, 'admin', 'manager', 'technician');
    const id = int(b.id);
    if (u.role === 'technician' && u.technician_id !== id) fail(403, 'Not allowed');
    await q('UPDATE technicians SET availability = $1 WHERE id = $2', [oneOf(b.availability, AVAIL, 'availability'), id]);
    return { ok: true };
  },

  // Calendar feed: scheduled/due work orders and PM due dates in a window.
  'technicians.schedule': async (u, b) => {
    need(u, 'admin', 'manager', 'technician');
    const from = date(b.from) || new Date().toISOString().slice(0, 10);
    const to = date(b.to) || new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const techFilter = u.role === 'technician' ? (u.technician_id || 0) : optInt(b.technician_id);
    const p = [from, to];
    let wf = '', pf = '';
    if (techFilter) { p.push(techFilter); wf = `AND w.technician_id = $3`; pf = `AND p.technician_id = $3`; }
    const workOrders = (await q(
      `SELECT w.id, w.title, w.status, w.priority, w.technician_id, w.scheduled_start, w.due_date,
              c.name AS customer_name, l.name AS location_name
         FROM work_orders w LEFT JOIN customers c ON c.id = w.customer_id LEFT JOIN locations l ON l.id = w.location_id
        WHERE w.status NOT IN ('cancelled')
          AND ((w.scheduled_start >= $1::date AND w.scheduled_start < $2::date + 1)
            OR (w.due_date >= $1::date AND w.due_date < $2::date + 1)) ${wf}
        ORDER BY coalesce(w.scheduled_start, w.due_date)`, p)).rows;
    const pm = (await q(
      `SELECT p.id, p.title, p.next_due, p.technician_id, e.name AS equipment_name, c.name AS customer_name
         FROM pm_schedules p LEFT JOIN equipment e ON e.id = p.equipment_id LEFT JOIN customers c ON c.id = p.customer_id
        WHERE p.active AND p.next_due >= $1::date AND p.next_due <= $2::date ${pf} ORDER BY p.next_due`, p)).rows;
    const technicians = (await q(
      `SELECT id, name, availability, work_days, shift_start, shift_end FROM technicians
        WHERE active ${techFilter ? 'AND id = $1' : ''} ORDER BY name`, techFilter ? [techFilter] : [])).rows;
    return { workOrders, pm, technicians, from, to };
  },
};
