import { api } from '../api.js';
import {
  html, ic, $, mount, href, statusChip, prioTag, dueLabel, woNo, fmtDate, availTag, STATUSES, STATUS_COLOR, PRIORITIES, empty, isStaff,
} from '../ui.js';
import { lineChart, hbars } from '../charts.js';

export async function dashboard(el, _p, ctx) {
  const d = await api('dashboard.summary');
  if (!ctx.alive()) return;
  const u = ctx.user;
  const c = d.counts;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const scopeNote = u.role === 'customer' ? `Service overview for ${u.customer_name || 'your company'}`
    : u.role === 'technician' ? 'Your assigned jobs and maintenance' : 'Operations overview — all customers and sites';
  const statusMap = Object.fromEntries(d.byStatus.map((r) => [r.status, r.n]));
  const prioMap = Object.fromEntries(d.byPriority.map((r) => [r.priority, r.n]));

  const kpi = (label, value, sub, link, alert, iconName) => html`
    <a class="kpi ${alert && value > 0 ? 'alert' : ''}" href="${href(link)}">
      <div class="k-label">${ic(iconName)}${label}</div><div class="k-value">${value}</div><div class="k-sub">${sub}</div></a>`;

  mount(el, html`<div class="reveal">
    <div class="page-head">
      <div><div class="eyebrow">${greet}, ${u.name.split(' ')[0]}</div><h1>Dashboard</h1><div class="muted">${scopeNote}</div></div>
      <div class="actions">
        ${u.role !== 'customer' ? html`<a class="btn" href="${href('/board')}">${ic('kanban')}Live board</a>` : ''}
        <a class="btn primary" href="${href('/work-orders/new')}">${ic('plus')}New work order</a>
      </div>
    </div>

    <div class="kpis">
      ${kpi('Open work orders', c.open, `${c.new} new · ${c.waiting_parts} waiting for parts`, '/work-orders?status=open', false, 'clipboard')}
      ${kpi('Emergency', c.emergency, 'Open emergency jobs', '/work-orders?status=open&priority=emergency', true, 'alert')}
      ${kpi('Overdue jobs', c.overdue, 'Past their deadline', '/work-orders?overdue=1', true, 'clock')}
      ${kpi('Completed', c.completed_month, `This month · ${c.completed_week} in last 7 days`, '/work-orders?status=completed', false, 'check')}
      ${kpi('Overdue maintenance', d.pm.overdue, `${d.pm.due_soon} due soon · ${d.pm.active} active plans`, '/maintenance?due=overdue', true, 'repeat')}
    </div>

    <div class="grid g-main" style="margin-top:18px">
      <div class="card">
        <div class="card-head"><h3>Work order flow · last 14 days</h3></div>
        <div class="card-body"><div data-trend></div></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Pipeline by status</h3><div class="actions"><a class="small" href="${href('/work-orders')}">All</a></div></div>
        <div class="card-body">
          ${STATUSES.map(([s, label]) => html`<a class="stat-line" style="text-decoration:none" href="${href('/work-orders?status=' + s)}">
            <span class="row" style="gap:8px"><span style="width:10px;height:10px;border-radius:2px;background:${STATUS_COLOR[s]}"></span>${label}</span><b>${statusMap[s] || 0}</b></a>`)}
          <div class="small muted" style="margin:14px 0 6px;text-transform:uppercase;letter-spacing:.08em">Open by priority</div>
          <div data-prio></div>
        </div>
      </div>
    </div>

    <div class="grid g-2" style="margin-top:18px">
      <div class="card">
        <div class="card-head"><h3>${ic('alert')} Needs attention</h3><div class="actions"><span class="small muted">Emergency, high priority or due within 24h</span></div></div>
        <div class="card-body flush">
          ${d.urgent.length ? d.urgent.map((w) => html`<a class="list-row" href="${href('/work-orders/' + w.id)}">
            <div class="lr-main"><b><span class="mono muted">${woNo(w.id)}</span> ${w.title}</b>
              <small>${w.customer_name || 'No customer'} · ${w.technician_name || 'Unassigned'} · Due ${dueLabel(w.due_date)}</small></div>
            <div class="row" style="gap:8px">${prioTag(w.priority)}${statusChip(w.status)}</div></a>`)
            : empty('Nothing urgent right now', 'check')}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${ic('repeat')} Maintenance due</h3><div class="actions"><a class="small" href="${href('/maintenance')}">All plans</a></div></div>
        <div class="card-body flush">
          ${d.pmDue.length ? d.pmDue.map((p) => {
            const overdue = p.next_due < new Date().toISOString().slice(0, 10);
            return html`<a class="list-row" href="${href('/maintenance/' + p.id)}">
              <div class="lr-main"><b>${p.title}</b><small>${p.equipment_name || '—'} · ${p.customer_name || '—'} · ${p.technician_name || 'Unassigned'}</small></div>
              <span class="${overdue ? 'due-overdue' : 'due-soon'} nowrap">${fmtDate(p.next_due)}${overdue ? ' · overdue' : ''}</span></a>`;
          }) : empty('No maintenance due', 'check')}
        </div>
      </div>
    </div>

    ${isStaff() ? html`<div class="card" style="margin-top:18px">
      <div class="card-head"><h3>${ic('wrench')} Technician workload</h3><div class="actions"><a class="small" href="${href('/technicians')}">Team</a></div></div>
      <div class="table-wrap"><table class="tbl responsive">
        <thead><tr><th>Technician</th><th>Availability</th><th class="num">Open jobs</th><th>Load</th><th class="num">Completed this month</th></tr></thead>
        <tbody>${d.technicians.map((t) => html`<tr class="link" data-href="${href('/technicians/' + t.id)}">
          <td class="title-cell" data-l="Technician"><b>${t.name}</b></td><td data-l="Availability">${availTag(t.availability)}</td>
          <td class="num" data-l="Open jobs">${t.open_jobs}</td>
          <td data-l="Load"><div class="meter" title="${t.open_jobs} open jobs"><i style="width:${Math.min(100, t.open_jobs * 20)}%"></i></div></td>
          <td class="num" data-l="Completed">${t.completed_month}</td></tr>`)}</tbody>
      </table></div>
    </div>` : ''}
  </div>`);

  const days = d.trend.map((t) => new Date(t.day + 'T00:00:00'));
  lineChart($('[data-trend]', el), {
    labels: days.map((x) => x.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })),
    tipLabels: days.map((x) => x.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })),
    series: [
      { name: 'Created', values: d.trend.map((t) => t.created) },
      { name: 'Completed', values: d.trend.map((t) => t.completed) },
    ],
    height: 330,
  });
  hbars($('[data-prio]', el), PRIORITIES.slice().reverse().map(([p, label]) => ({ label, value: prioMap[p] || 0 })));
  el.querySelectorAll('[data-href]').forEach((r) => r.addEventListener('click', () => {
    history.pushState({}, '', r.dataset.href); window.dispatchEvent(new Event('route'));
  }));
}
