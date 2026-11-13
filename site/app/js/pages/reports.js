import { api } from '../api.js';
import { html, ic, $, $$, mount, href, num, fmtDate, freqLabel, empty, downloadCsv, wireLinks, loading } from '../ui.js';
import { barChart, hbars } from '../charts.js';

const isoDay = (d) => d.toISOString().slice(0, 10);
const monthLabel = (m, long) => new Date(m + '-01T00:00:00').toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short' });
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');

export async function reports(el, _p, ctx) {
  const staff = ['admin', 'manager'].includes(ctx.user.role);
  const tabs = [['monthly', 'Monthly report'], ...(staff ? [['technicians', 'Technician performance']] : []), ['overdue', 'Overdue maintenance'], ...(staff ? [['customers', 'Customers']] : [])];
  let tab = tabs.some(([k]) => k === ctx.query.tab) ? ctx.query.tab : 'monthly';
  const range = { from: isoDay(new Date(Date.now() - 30 * 864e5)), to: isoDay(new Date()) };
  let months = 12;
  let csv = null;

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 07</div><h1>Reports</h1><div class="muted">${staff ? 'Operational performance across all customers' : `Service activity for ${ctx.user.customer_name || 'your company'}`}</div></div>
      <div class="actions no-print"><button class="btn" data-csv>${ic('download')}Export CSV</button><button class="btn" data-print>${ic('printer')}Print</button></div>
    </div>
    <div class="tabs no-print">${tabs.map(([k, l]) => html`<button data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`)}</div>
    <div class="toolbar no-print" data-controls></div>
    <div data-body></div>`);

  const controls = () => {
    const box = $('[data-controls]', el);
    if (tab === 'monthly') {
      mount(box, html`<label class="small muted">Period</label><select class="input" data-months>${[6, 12, 24].map((m) => html`<option value="${m}" ${m === months ? 'selected' : ''}>Last ${m} months</option>`)}</select>`);
      $('[data-months]', box).addEventListener('change', (e) => { months = Number(e.target.value); load(); });
    } else if (tab === 'overdue') {
      mount(box, html`<span class="small muted">Active plans past their due date, most overdue first.</span>`);
    } else {
      mount(box, html`<label class="small muted">From</label><input class="input" type="date" data-from value="${range.from}">
        <label class="small muted">To</label><input class="input" type="date" data-to value="${range.to}">
        ${[['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', '12 months']].map(([d, l]) => html`<button class="btn sm" data-preset="${d}">${l}</button>`)}`);
      $('[data-from]', box).addEventListener('change', (e) => { range.from = e.target.value; load(); });
      $('[data-to]', box).addEventListener('change', (e) => { range.to = e.target.value; load(); });
      $$('[data-preset]', box).forEach((b) => b.addEventListener('click', () => {
        range.from = isoDay(new Date(Date.now() - Number(b.dataset.preset) * 864e5)); range.to = isoDay(new Date());
        controls(); load();
      }));
    }
  };

  const load = async () => {
    const body = $('[data-body]', el);
    mount(body, loading());
    try {
      if (tab === 'monthly') await monthly(body);
      else if (tab === 'technicians') await technicians(body);
      else if (tab === 'overdue') await overdue(body);
      else await customers(body);
    } catch (e) { mount(body, html`<div class="card">${empty(e.message, 'alert')}</div>`); }
  };

  async function monthly(body) {
    const { monthly: rows } = await api('reports.monthly', { months });
    if (!ctx.alive()) return;
    const t = rows.reduce((a, r) => ({
      created: a.created + r.created, completed: a.completed + r.completed, on_time: a.on_time + r.on_time,
      with_deadline: a.with_deadline + r.with_deadline, hours: a.hours + r.labor_hours, pm: a.pm + r.pm_completed,
    }), { created: 0, completed: 0, on_time: 0, with_deadline: 0, hours: 0, pm: 0 });
    const cur = rows[rows.length - 1] || {};
    mount(body, html`
      <div class="kpis">
        <div class="kpi"><div class="k-label">${ic('clipboard')}Requests</div><div class="k-value">${t.created}</div><div class="k-sub">${cur.created ?? 0} this month</div></div>
        <div class="kpi"><div class="k-label">${ic('check')}Completed</div><div class="k-value">${t.completed}</div><div class="k-sub">${cur.completed ?? 0} this month</div></div>
        <div class="kpi"><div class="k-label">${ic('clock')}On time</div><div class="k-value">${pct(t.on_time, t.with_deadline)}</div><div class="k-sub">Of jobs with a deadline</div></div>
        <div class="kpi"><div class="k-label">${ic('repeat')}PM completed</div><div class="k-value">${t.pm}</div><div class="k-sub">${num(t.hours, 1)} labor hours on jobs</div></div>
      </div>
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Work orders per month</h3><div class="actions"><span class="small muted">Created vs completed</span></div></div>
        <div class="card-body" data-chart></div></div>
      <div class="card"><div class="card-head"><h3>Monthly breakdown</h3></div><div class="card-body flush"><div class="table-wrap"><table class="tbl responsive">
        <thead><tr><th>Month</th><th class="num">Created</th><th class="num">Completed</th><th class="num">Cancelled</th><th class="num">On time</th><th class="num">Avg. turnaround</th><th class="num">Labor h</th><th class="num">PM done</th></tr></thead>
        <tbody>${[...rows].reverse().map((r) => html`<tr><td data-l="Month"><b>${monthLabel(r.month, true)}</b></td>
          <td class="num" data-l="Created">${r.created}</td><td class="num" data-l="Completed">${r.completed}</td><td class="num" data-l="Cancelled">${r.cancelled}</td>
          <td class="num" data-l="On time">${pct(r.on_time, r.with_deadline)}</td>
          <td class="num" data-l="Turnaround">${r.avg_turnaround_h != null ? num(r.avg_turnaround_h, 1) + ' h' : '—'}</td>
          <td class="num" data-l="Labor h">${num(r.labor_hours, 1)}</td><td class="num" data-l="PM done">${r.pm_completed}</td></tr>`)}</tbody>
        <tfoot><tr><td><b>Total</b></td><td class="num"><b>${t.created}</b></td><td class="num"><b>${t.completed}</b></td><td></td><td class="num"><b>${pct(t.on_time, t.with_deadline)}</b></td><td></td><td class="num"><b>${num(t.hours, 1)}</b></td><td class="num"><b>${t.pm}</b></td></tr></tfoot>
      </table></div></div></div>`);
    barChart($('[data-chart]', body), {
      labels: rows.map((r) => monthLabel(r.month)), tipLabels: rows.map((r) => monthLabel(r.month, true)),
      series: [{ name: 'Created', values: rows.map((r) => r.created) }, { name: 'Completed', values: rows.map((r) => r.completed) }],
    });
    csv = ['monthly-report.csv', rows.map((r) => ({ month: r.month, created: r.created, completed: r.completed, cancelled: r.cancelled, on_time: r.on_time, with_deadline: r.with_deadline, avg_turnaround_h: r.avg_turnaround_h, labor_hours: r.labor_hours, pm_completed: r.pm_completed }))];
  }

  async function technicians(body) {
    const { technicians: rows } = await api('reports.technicians', range);
    if (!ctx.alive()) return;
    mount(body, html`
      <div class="grid g-2" style="margin-bottom:16px">
        <div class="card"><div class="card-head"><h3>Jobs completed</h3><div class="actions"><span class="small muted">${fmtDate(range.from)} – ${fmtDate(range.to)}</span></div></div><div class="card-body" data-hb1></div></div>
        <div class="card"><div class="card-head"><h3>On-time completion</h3><div class="actions"><span class="small muted">Jobs with a deadline</span></div></div><div class="card-body" data-hb2></div></div>
      </div>
      <div class="card"><div class="card-body flush"><div class="table-wrap"><table class="tbl responsive">
        <thead><tr><th>Technician</th><th class="num">Completed</th><th class="num">On time</th><th class="num">Labor h</th><th class="num">Avg. job</th><th class="num">PM done</th><th class="num">Open now</th><th class="num">Overdue now</th></tr></thead>
        <tbody>${rows.map((t) => html`<tr class="link" data-href="${href('/technicians/' + t.id)}">
          <td class="title-cell"><b>${t.name}</b><small>${t.trade || ''}</small></td>
          <td class="num" data-l="Completed">${t.completed}</td><td class="num" data-l="On time">${pct(t.on_time, t.with_deadline)}</td>
          <td class="num" data-l="Labor h">${num(t.labor_hours, 1)}</td><td class="num" data-l="Avg. job">${t.avg_job_h != null ? num(t.avg_job_h, 1) + ' h' : '—'}</td>
          <td class="num" data-l="PM done">${t.pm_completed}</td><td class="num" data-l="Open">${t.open_jobs}</td>
          <td class="num" data-l="Overdue" style="${t.overdue_jobs ? 'color:var(--bad);font-weight:600' : ''}">${t.overdue_jobs}</td></tr>`)}</tbody></table></div></div></div>`);
    wireLinks(body);
    hbars($('[data-hb1]', body), rows.map((t) => ({ label: t.name, value: t.completed })));
    const withDl = rows.filter((t) => t.with_deadline);
    if (withDl.length) hbars($('[data-hb2]', body), withDl.map((t) => ({ label: t.name, value: (100 * t.on_time) / t.with_deadline, display: pct(t.on_time, t.with_deadline), title: `${t.name}: ${t.on_time} of ${t.with_deadline} on time` })), { max: 100 });
    else mount($('[data-hb2]', body), empty('No completed jobs with deadlines in this period', 'clock'));
    csv = [`technician-performance-${range.from}-${range.to}.csv`, rows.map((t) => ({ technician: t.name, trade: t.trade, completed: t.completed, on_time: t.on_time, with_deadline: t.with_deadline, labor_hours: t.labor_hours, avg_job_h: t.avg_job_h, pm_completed: t.pm_completed, open_jobs: t.open_jobs, overdue_jobs: t.overdue_jobs }))];
  }

  async function overdue(body) {
    const { schedules: rows } = await api('reports.overduePm');
    if (!ctx.alive()) return;
    if (!rows.length) { mount(body, html`<div class="card">${empty('No overdue preventive maintenance — everything is on schedule', 'check')}</div>`); csv = null; return; }
    mount(body, html`<div class="card"><div class="card-head"><h3>${rows.length} overdue plan${rows.length > 1 ? 's' : ''}</h3></div><div class="card-body flush"><div class="table-wrap"><table class="tbl responsive">
      <thead><tr><th>Plan</th><th>Equipment</th><th>Customer / location</th><th>Frequency</th><th>Technician</th><th>Was due</th><th class="num">Days overdue</th></tr></thead>
      <tbody>${rows.map((p) => html`<tr class="link" data-href="${href('/maintenance/' + p.id)}">
        <td class="title-cell"><b>${p.title}</b><small>Last done ${fmtDate(p.last_completed)}</small></td>
        <td data-l="Equipment">${p.equipment_name || '—'}<div class="mono small muted">${p.asset_tag || ''}</div></td>
        <td data-l="Customer">${p.customer_name || '—'}<div class="small muted">${p.location_name || ''}</div></td>
        <td data-l="Frequency">${freqLabel(p.frequency, p.interval_count)}</td><td data-l="Technician">${p.technician_name || 'Unassigned'}</td>
        <td data-l="Was due" class="nowrap">${fmtDate(p.next_due)}</td>
        <td class="num" data-l="Days overdue" style="color:var(--bad);font-weight:700">${p.days_overdue}</td></tr>`)}</tbody></table></div></div></div>`);
    wireLinks(body);
    csv = ['overdue-maintenance.csv', rows.map((p) => ({ plan: p.title, equipment: p.equipment_name, asset_id: p.asset_tag, customer: p.customer_name, location: p.location_name, technician: p.technician_name, due: p.next_due, days_overdue: p.days_overdue }))];
  }

  async function customers(body) {
    const { customers: rows } = await api('reports.customers', range);
    if (!ctx.alive()) return;
    mount(body, html`
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h3>Requests by customer</h3><div class="actions"><span class="small muted">${fmtDate(range.from)} – ${fmtDate(range.to)}</span></div></div><div class="card-body" data-hb></div></div>
      <div class="card"><div class="card-body flush"><div class="table-wrap"><table class="tbl responsive">
        <thead><tr><th>Customer</th><th class="num">Requested</th><th class="num">Completed</th><th class="num">Open now</th><th class="num">Labor h</th></tr></thead>
        <tbody>${rows.map((c) => html`<tr class="link" data-href="${href('/customers/' + c.id)}"><td><b>${c.name}</b></td>
          <td class="num" data-l="Requested">${c.requested}</td><td class="num" data-l="Completed">${c.completed}</td>
          <td class="num" data-l="Open">${c.open}</td><td class="num" data-l="Labor h">${num(c.labor_hours, 1)}</td></tr>`)}</tbody></table></div></div></div>`);
    wireLinks(body);
    hbars($('[data-hb]', body), rows.map((c) => ({ label: c.name, value: c.requested })));
    csv = [`customers-${range.from}-${range.to}.csv`, rows.map((c) => ({ customer: c.name, requested: c.requested, completed: c.completed, open: c.open, labor_hours: c.labor_hours }))];
  }

  $$('[data-tab]', el).forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    $$('[data-tab]', el).forEach((x) => x.classList.toggle('active', x === b));
    history.replaceState({}, '', `/app/reports?tab=${tab}`);
    controls(); load();
  }));
  $('[data-csv]', el).addEventListener('click', () => csv && downloadCsv(...csv));
  $('[data-print]', el).addEventListener('click', () => window.print());
  controls();
  await load();
}
