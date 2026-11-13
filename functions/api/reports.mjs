// Dashboard, reminders and management reports.
import { q, one } from './db.mjs';
import { need, isStaff, int, date } from './core.mjs';
import { scope } from './workorders.mjs';

const OPEN = `('new','pending','assigned','in_progress','waiting_parts')`;

function pmScope(u, params) {
  if (u.role === 'customer') { params.push(u.customer_id || 0); return `p.customer_id = $${params.length}`; }
  if (u.role === 'technician') { params.push(u.technician_id || 0); return `p.technician_id = $${params.length}`; }
  return 'TRUE';
}

export const actions = {
  'dashboard.summary': async (u) => {
    need(u);
    const wp = [];
    const ws = scope(u, wp);
    const counts = await one(
      `SELECT count(*) FILTER (WHERE status IN ${OPEN})::int AS open,
              count(*) FILTER (WHERE status = 'new')::int AS new,
              count(*) FILTER (WHERE status IN ${OPEN} AND priority = 'emergency')::int AS emergency,
              count(*) FILTER (WHERE status IN ${OPEN} AND due_date < now())::int AS overdue,
              count(*) FILTER (WHERE status = 'completed' AND completed_at >= date_trunc('month', now()))::int AS completed_month,
              count(*) FILTER (WHERE status = 'completed' AND completed_at >= now() - interval '7 days')::int AS completed_week,
              count(*) FILTER (WHERE status = 'waiting_parts')::int AS waiting_parts
         FROM work_orders w WHERE ${ws}`, wp);
    const byStatus = (await q(`SELECT status, count(*)::int AS n FROM work_orders w WHERE ${ws} GROUP BY status`, wp)).rows;
    const byPriority = (await q(
      `SELECT priority, count(*)::int AS n FROM work_orders w WHERE ${ws} AND status IN ${OPEN} GROUP BY priority`, wp)).rows;
    const trend = (await q(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.created_at >= d AND w.created_at < d + interval '1 day') AS created,
              (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.completed_at >= d AND w.completed_at < d + interval '1 day') AS completed
         FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d
        ORDER BY d`, wp)).rows;
    const urgent = (await q(
      `SELECT w.id, w.title, w.status, w.priority, w.due_date, c.name AS customer_name, t.name AS technician_name
         FROM work_orders w LEFT JOIN customers c ON c.id = w.customer_id LEFT JOIN technicians t ON t.id = w.technician_id
        WHERE ${ws} AND w.status IN ${OPEN} AND (w.priority IN ('emergency','high') OR w.due_date < now() + interval '1 day')
        ORDER BY CASE w.priority WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, w.due_date NULLS LAST LIMIT 10`, wp)).rows;
    const pp = [];
    const ps = pmScope(u, pp);
    const pm = await one(
      `SELECT count(*) FILTER (WHERE next_due < CURRENT_DATE)::int AS overdue,
              count(*) FILTER (WHERE next_due >= CURRENT_DATE AND next_due <= CURRENT_DATE + reminder_days)::int AS due_soon,
              count(*)::int AS active
         FROM pm_schedules p WHERE p.active AND ${ps}`, pp);
    const pmDue = (await q(
      `SELECT p.id, p.title, p.next_due, e.name AS equipment_name, c.name AS customer_name, t.name AS technician_name
         FROM pm_schedules p LEFT JOIN equipment e ON e.id = p.equipment_id LEFT JOIN customers c ON c.id = p.customer_id
         LEFT JOIN technicians t ON t.id = p.technician_id
        WHERE p.active AND ${ps} AND p.next_due <= CURRENT_DATE + p.reminder_days ORDER BY p.next_due LIMIT 10`, pp)).rows;
    let technicians = [];
    if (isStaff(u)) {
      technicians = (await q(
        `SELECT t.id, t.name, t.availability,
           count(w.id) FILTER (WHERE w.status IN ('assigned','in_progress','waiting_parts'))::int AS open_jobs,
           count(w.id) FILTER (WHERE w.status = 'completed' AND w.completed_at >= date_trunc('month', now()))::int AS completed_month
           FROM technicians t LEFT JOIN work_orders w ON w.technician_id = t.id
          WHERE t.active GROUP BY t.id ORDER BY open_jobs DESC, t.name LIMIT 12`)).rows;
    }
    return { counts, byStatus, byPriority, trend, urgent, pm, pmDue, technicians };
  },

  // In-app reminders: overdue/due-soon PM, overdue jobs, and new unassigned requests.
  'notifications.list': async (u) => {
    need(u);
    const items = [];
    const pp = [];
    const ps = pmScope(u, pp);
    const pm = (await q(
      `SELECT p.id, p.title, p.next_due, (p.next_due < CURRENT_DATE) AS overdue, e.name AS equipment_name
         FROM pm_schedules p LEFT JOIN equipment e ON e.id = p.equipment_id
        WHERE p.active AND ${ps} AND p.next_due <= CURRENT_DATE + p.reminder_days ORDER BY p.next_due LIMIT 20`, pp)).rows;
    for (const p of pm) items.push({
      type: p.overdue ? 'pm_overdue' : 'pm_due', ref: 'pm', id: p.id, date: p.next_due,
      text: `${p.overdue ? 'Overdue' : 'Due'} maintenance: ${p.title}${p.equipment_name ? ' — ' + p.equipment_name : ''}`,
    });
    const wp = [];
    const ws = scope(u, wp);
    const wo = (await q(
      `SELECT w.id, w.title, w.due_date, w.status, w.priority FROM work_orders w
        WHERE ${ws} AND w.status IN ${OPEN} AND (w.due_date < now() ${isStaff(u) ? `OR w.status = 'new' OR (w.priority = 'emergency' AND w.technician_id IS NULL)` : ''})
        ORDER BY w.due_date NULLS LAST LIMIT 20`, wp)).rows;
    for (const w of wo) {
      const overdue = w.due_date && new Date(w.due_date) < new Date();
      items.push({
        type: overdue ? 'wo_overdue' : w.priority === 'emergency' ? 'wo_emergency' : 'wo_new', ref: 'wo', id: w.id, date: w.due_date,
        text: overdue ? `Overdue work order #${w.id}: ${w.title}` : `${w.priority === 'emergency' ? 'Emergency' : 'New'} request #${w.id}: ${w.title}`,
      });
    }
    return { items };
  },

  'reports.monthly': async (u, b) => {
    need(u, 'admin', 'manager', 'customer');
    const months = Math.min(Math.max(int(b.months || 12, 'months'), 1), 36);
    const wp = [];
    const ws = scope(u, wp);
    const monthly = (await q(
      `WITH m AS (SELECT generate_series(date_trunc('month', now()) - make_interval(months => ${months - 1}),
                                         date_trunc('month', now()), interval '1 month') AS m)
       SELECT to_char(m.m, 'YYYY-MM') AS month,
         (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.created_at >= m.m AND w.created_at < m.m + interval '1 month') AS created,
         (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.completed_at >= m.m AND w.completed_at < m.m + interval '1 month') AS completed,
         (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.status = 'cancelled' AND w.updated_at >= m.m AND w.updated_at < m.m + interval '1 month') AS cancelled,
         (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.completed_at >= m.m AND w.completed_at < m.m + interval '1 month'
             AND w.due_date IS NOT NULL AND w.completed_at <= w.due_date) AS on_time,
         (SELECT count(*)::int FROM work_orders w WHERE ${ws} AND w.completed_at >= m.m AND w.completed_at < m.m + interval '1 month'
             AND w.due_date IS NOT NULL) AS with_deadline,
         (SELECT coalesce(sum(w.labor_hours),0)::float FROM work_orders w WHERE ${ws} AND w.completed_at >= m.m AND w.completed_at < m.m + interval '1 month') AS labor_hours,
         (SELECT avg(extract(epoch FROM w.completed_at - w.created_at)/3600)::float FROM work_orders w WHERE ${ws}
             AND w.completed_at >= m.m AND w.completed_at < m.m + interval '1 month') AS avg_turnaround_h,
         (SELECT count(*)::int FROM pm_completions pc JOIN pm_schedules p ON p.id = pc.pm_schedule_id
             WHERE ${u.role === 'customer' ? `p.customer_id = $1` : 'TRUE'} AND pc.completed_at >= m.m AND pc.completed_at < m.m + interval '1 month') AS pm_completed
       FROM m ORDER BY m.m`, wp)).rows;
    return { monthly };
  },

  'reports.technicians': async (u, b) => {
    need(u, 'admin', 'manager');
    const from = date(b.from) || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const to = date(b.to) || new Date().toISOString().slice(0, 10);
    const r = await q(
      `SELECT t.id, t.name, t.trade, t.availability,
         count(w.id) FILTER (WHERE w.status = 'completed' AND w.completed_at >= $1::date AND w.completed_at < $2::date + 1)::int AS completed,
         count(w.id) FILTER (WHERE w.status = 'completed' AND w.completed_at >= $1::date AND w.completed_at < $2::date + 1
             AND w.due_date IS NOT NULL AND w.completed_at <= w.due_date)::int AS on_time,
         count(w.id) FILTER (WHERE w.status = 'completed' AND w.completed_at >= $1::date AND w.completed_at < $2::date + 1
             AND w.due_date IS NOT NULL)::int AS with_deadline,
         coalesce(sum(w.labor_hours) FILTER (WHERE w.status = 'completed' AND w.completed_at >= $1::date AND w.completed_at < $2::date + 1),0)::float AS labor_hours,
         avg(extract(epoch FROM w.completed_at - coalesce(w.started_at, w.created_at))/3600)
             FILTER (WHERE w.status = 'completed' AND w.completed_at >= $1::date AND w.completed_at < $2::date + 1)::float AS avg_job_h,
         count(w.id) FILTER (WHERE w.status IN ('assigned','in_progress','waiting_parts'))::int AS open_jobs,
         count(w.id) FILTER (WHERE w.status IN ('assigned','in_progress','waiting_parts') AND w.due_date < now())::int AS overdue_jobs,
         (SELECT count(*)::int FROM pm_completions pc WHERE pc.technician_id = t.id AND pc.completed_at >= $1::date AND pc.completed_at < $2::date + 1) AS pm_completed
         FROM technicians t LEFT JOIN work_orders w ON w.technician_id = t.id
        WHERE t.active GROUP BY t.id ORDER BY completed DESC, t.name`, [from, to]);
    return { from, to, technicians: r.rows };
  },

  'reports.overduePm': async (u) => {
    need(u, 'admin', 'manager', 'customer');
    const pp = [];
    const ps = pmScope(u, pp);
    const r = await q(
      `SELECT p.id, p.title, p.frequency, p.interval_count, p.next_due, p.last_completed, (CURRENT_DATE - p.next_due) AS days_overdue,
              e.name AS equipment_name, e.asset_tag, c.name AS customer_name, l.name AS location_name, t.name AS technician_name
         FROM pm_schedules p LEFT JOIN equipment e ON e.id = p.equipment_id LEFT JOIN customers c ON c.id = p.customer_id
         LEFT JOIN locations l ON l.id = p.location_id LEFT JOIN technicians t ON t.id = p.technician_id
        WHERE p.active AND ${ps} AND p.next_due < CURRENT_DATE ORDER BY p.next_due`, pp);
    return { schedules: r.rows };
  },

  'reports.customers': async (u, b) => {
    need(u, 'admin', 'manager');
    const from = date(b.from) || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const to = date(b.to) || new Date().toISOString().slice(0, 10);
    const r = await q(
      `SELECT c.id, c.name,
         count(w.id) FILTER (WHERE w.created_at >= $1::date AND w.created_at < $2::date + 1)::int AS requested,
         count(w.id) FILTER (WHERE w.completed_at >= $1::date AND w.completed_at < $2::date + 1)::int AS completed,
         count(w.id) FILTER (WHERE w.status IN ${OPEN})::int AS open,
         coalesce(sum(w.labor_hours) FILTER (WHERE w.completed_at >= $1::date AND w.completed_at < $2::date + 1),0)::float AS labor_hours
         FROM customers c LEFT JOIN work_orders w ON w.customer_id = c.id
        GROUP BY c.id ORDER BY requested DESC, c.name`, [from, to]);
    return { from, to, customers: r.rows };
  },
};
