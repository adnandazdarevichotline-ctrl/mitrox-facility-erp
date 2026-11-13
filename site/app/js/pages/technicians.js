import { api } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, statusChip, prioTag, dueLabel, woNo, fmtDate, fmtDateTime, num, initials, availTag,
  AVAILABILITY, field, input, textarea, select, modal, toast, toastError, empty, isStaff, wireLinks, freqLabel,
} from '../ui.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function techForm(t = {}) {
  const days = t.work_days || [1, 2, 3, 4, 5];
  return html`<div class="form-grid">
    ${field('Full name', input('name', t.name, 'required maxlength="120"'), { required: true })}
    ${field('Trade / specialty', input('trade', t.trade, 'placeholder="e.g. HVAC Technician"'))}
    ${field('Email', input('email', t.email, 'type="email"'))}
    ${field('Phone', input('phone', t.phone, 'type="tel"'))}
    ${field('Skills', input('skills', (t.skills || []).join(', '), 'placeholder="Comma separated: Chillers, Boilers, PLC"'), { full: true })}
    ${field('Availability', select('availability', AVAILABILITY, t.availability || 'available'))}
    ${field('Hourly rate', input('hourly_rate', t.hourly_rate ?? '', 'type="number" step="0.01" min="0"'))}
    <div class="field full"><span>Working days</span><div class="seg">
      ${[1, 2, 3, 4, 5, 6, 0].map((d) => html`<label><input type="checkbox" name="work_days" data-multi="1" value="${d}" ${days.includes(d) ? 'checked' : ''}><span>${DAYS[d]}</span></label>`)}
    </div></div>
    ${field('Shift start', input('shift_start', t.shift_start || '08:00', 'type="time"'))}
    ${field('Shift end', input('shift_end', t.shift_end || '17:00', 'type="time"'))}
    ${field('Notes', textarea('notes', t.notes || '', 'rows="3"'), { full: true })}
    ${t.id ? html`<label class="check full"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}> Active (inactive technicians cannot be assigned)</label>` : ''}
  </div>`;
}
const saveTech = (d, id) => api('technicians.save', { ...d, id, work_days: (d.work_days || []).map(Number), active: id ? d.active : true });

export async function list(el, _p, ctx) {
  const staff = isStaff();
  if (ctx.user.role === 'technician' && ctx.user.technician_id) return navigate(`/technicians/${ctx.user.technician_id}`, { replace: true });
  const { technicians } = await api('technicians.list');
  if (!ctx.alive()) return;
  const now = new Date();
  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 02</div><h1>Technicians</h1><div class="muted">${technicians.filter((t) => t.active).length} active · ${technicians.filter((t) => t.active && t.availability === 'available').length} available now</div></div>
      <div class="actions"><a class="btn" href="${href('/schedule')}">${ic('calendar')}Team schedule</a>
        ${staff ? html`<button class="btn primary" data-new>${ic('plus')}Add technician</button>` : ''}</div>
    </div>
    ${technicians.length ? html`<div class="tech-grid">${technicians.map((t) => html`
      <a class="tech-card" href="${href('/technicians/' + t.id)}" style="${t.active ? '' : 'opacity:.55'}">
        <div class="tc-top"><span class="avatar">${initials(t.name)}</span>
          <div style="min-width:0;flex:1"><h3>${t.name}</h3><div class="small muted">${t.trade || 'General technician'}${t.active ? '' : ' · inactive'}</div></div>
          ${availTag(t.availability)}</div>
        <div>${(t.skills || []).slice(0, 4).map((s) => html`<span class="tag">${s}</span>`)}</div>
        <div class="tc-stats">
          <div><b>${t.open_jobs}</b><span>Open jobs</span></div>
          <div><b style="${t.overdue_jobs ? 'color:var(--bad)' : ''}">${t.overdue_jobs}</b><span>Overdue</span></div>
          <div><b>${t.completed_30d}</b><span>Done · 30d</span></div>
        </div>
        <div class="small muted">${ic('clock')} Next deadline: ${t.next_deadline ? html`<span class="${new Date(t.next_deadline) < now ? 'due-overdue' : ''}">${fmtDateTime(t.next_deadline)}</span>` : 'none'}</div>
      </a>`)}</div>` : empty('No technicians yet', 'wrench')}`);

  $('[data-new]', el)?.addEventListener('click', async () => {
    const r = await modal({ title: 'Add technician', wide: true, body: techForm(), submitLabel: 'Add technician', onSubmit: (d) => saveTech(d) });
    if (r) { toast('Technician added. Create a login for them under Users & Roles.'); navigate(`/technicians/${r.id}`); }
  });
}

export async function detail(el, { id }, ctx) {
  const staff = isStaff();
  const self = ctx.user.technician_id === id;
  const { technician: t, active, history, pm, stats } = await api('technicians.get', { id });
  if (!ctx.alive()) return;
  ctx.setCrumbs(`Technicians / ${t.name}`);
  const reload = () => detail(el, { id }, ctx);
  const onTimeRate = stats.completed ? Math.round((100 * stats.on_time) / stats.completed) : null;
  const today = new Date().toISOString().slice(0, 10);

  mount(el, html`
    <div class="page-head">
      <div class="row" style="gap:16px;align-items:center">
        <span class="avatar" style="width:56px;height:56px;font-size:18px;background:var(--ink)">${initials(t.name)}</span>
        <div><div class="eyebrow">${t.trade || 'Technician'}${t.active ? '' : ' · INACTIVE'}</div><h1>${t.name}</h1>
          <div class="row small muted" style="gap:14px">${t.phone ? html`<a href="tel:${t.phone}">${ic('phone')} ${t.phone}</a>` : ''}${t.email ? html`<a href="mailto:${t.email}">${t.email}</a>` : ''}</div></div>
      </div>
      <div class="actions">
        ${(staff || self) ? html`<div class="row" style="gap:6px"><span class="small muted">Availability</span>
          ${select('availability', AVAILABILITY, t.availability, { attrs: 'class="input" data-avail style="padding:7px 10px;border:1px solid var(--line-2);border-radius:var(--radius)"' })}</div>` : availTag(t.availability)}
        ${staff ? html`<button class="btn" data-edit>${ic('edit')}Edit profile</button>` : ''}
      </div>
    </div>

    <div class="kpis" style="grid-template-columns:repeat(5,1fr)">
      <div class="kpi"><div class="k-label">Open jobs</div><div class="k-value">${active.length}</div><div class="k-sub">${active.filter((w) => w.due_date && new Date(w.due_date) < new Date()).length} overdue</div></div>
      <div class="kpi"><div class="k-label">Completed</div><div class="k-value">${stats.completed}</div><div class="k-sub">All time</div></div>
      <div class="kpi"><div class="k-label">On-time rate</div><div class="k-value">${onTimeRate == null ? '—' : onTimeRate + '%'}</div><div class="k-sub">Completed by deadline</div></div>
      <div class="kpi"><div class="k-label">Labor hours</div><div class="k-value">${num(stats.hours, 0)}</div><div class="k-sub">Logged on completed jobs</div></div>
      <div class="kpi"><div class="k-label">Avg turnaround</div><div class="k-value">${stats.avg_turnaround_h == null ? '—' : num(stats.avg_turnaround_h, 1)}</div><div class="k-sub">Hours, request → done</div></div>
    </div>

    <div class="grid g-main" style="margin-top:18px">
      <div class="stack">
        <div class="card"><div class="card-head"><h3>${ic('clipboard')} Current assignments & deadlines</h3></div>
          <div class="card-body flush">${active.length ? html`<div class="table-wrap"><table class="tbl responsive">
            <thead><tr><th>No.</th><th>Job</th><th>Priority</th><th>Status</th><th>Scheduled</th><th>Deadline</th></tr></thead>
            <tbody>${active.map((w) => html`<tr class="link" data-href="${href('/work-orders/' + w.id)}">
              <td class="mono" data-l="No.">${woNo(w.id)}</td>
              <td class="title-cell"><b>${w.title}</b><small>${w.customer_name || ''}${w.location_name ? ' · ' + w.location_name : ''}</small></td>
              <td data-l="Priority">${prioTag(w.priority)}</td><td data-l="Status">${statusChip(w.status)}</td>
              <td data-l="Scheduled" class="nowrap">${fmtDateTime(w.scheduled_start)}</td><td data-l="Deadline" class="nowrap">${dueLabel(w.due_date)}</td></tr>`)}</tbody></table></div>`
            : empty('No open assignments', 'check')}</div></div>

        <div class="card"><div class="card-head"><h3>${ic('clock')} Work history</h3><div class="actions"><span class="small muted">Last ${history.length}</span></div></div>
          <div class="card-body flush">${history.length ? html`<div class="table-wrap"><table class="tbl responsive">
            <thead><tr><th>No.</th><th>Job</th><th>Status</th><th>Completed</th><th>On time</th><th class="num">Hours</th></tr></thead>
            <tbody>${history.map((w) => {
              const onTime = w.status === 'completed' && w.due_date ? new Date(w.completed_at) <= new Date(w.due_date) : null;
              return html`<tr class="link" data-href="${href('/work-orders/' + w.id)}">
                <td class="mono" data-l="No.">${woNo(w.id)}</td>
                <td class="title-cell"><b>${w.title}</b><small>${w.customer_name || ''}${w.location_name ? ' · ' + w.location_name : ''}</small></td>
                <td data-l="Status">${statusChip(w.status)}</td><td data-l="Completed" class="nowrap">${fmtDate(w.completed_at)}</td>
                <td data-l="On time">${onTime == null ? html`<span class="muted">—</span>` : onTime ? html`<span style="color:var(--ok)">${ic('check')} Yes</span>` : html`<span style="color:var(--bad)">${ic('x')} Late</span>`}</td>
                <td class="num" data-l="Hours">${w.labor_hours != null ? num(w.labor_hours, 1) : '—'}</td></tr>`;
            })}</tbody></table></div>` : empty('No completed jobs yet', 'clock')}</div></div>
      </div>

      <div class="stack">
        <div class="card"><div class="card-head"><h3>Profile</h3></div><div class="card-body"><dl class="dl">
          <dt>Working days</dt><dd>${[1, 2, 3, 4, 5, 6, 0].filter((d) => (t.work_days || []).includes(d)).map((d) => DAYS[d]).join(', ') || '—'}</dd>
          <dt>Shift</dt><dd>${t.shift_start} – ${t.shift_end}</dd>
          <dt>Skills</dt><dd>${(t.skills || []).length ? t.skills.map((s) => html`<span class="tag">${s}</span>`) : '—'}</dd>
          ${staff ? html`<dt>Hourly rate</dt><dd>${t.hourly_rate != null ? num(t.hourly_rate, 2) : '—'}</dd>` : ''}
          <dt>App login</dt><dd>${t.login_email || html`<span class="muted">None${staff ? html` — <a href="${href('/users')}">create one</a>` : ''}</span>`}</dd>
          ${t.notes ? html`<dt>Notes</dt><dd style="white-space:pre-wrap">${t.notes}</dd>` : ''}
        </dl></div></div>
        <div class="card"><div class="card-head"><h3>${ic('repeat')} Maintenance plans</h3></div>
          <div class="card-body flush">${pm.length ? pm.map((p) => html`<a class="list-row" href="${href('/maintenance/' + p.id)}">
            <div class="lr-main"><b>${p.title}</b><small>${p.equipment_name || '—'} · ${freqLabel(p.frequency, p.interval_count)}</small></div>
            <span class="nowrap ${p.next_due < today ? 'due-overdue' : ''}">${fmtDate(p.next_due)}</span></a>`) : empty('No maintenance plans assigned', 'repeat')}</div></div>
      </div>
    </div>`);
  wireLinks(el);

  $('[data-avail]', el)?.addEventListener('change', async (e) => {
    try { await api('technicians.setAvailability', { id, availability: e.target.value }); toast('Availability updated'); } catch (ex) { toastError(ex); }
  });
  $('[data-edit]', el)?.addEventListener('click', async () => {
    const r = await modal({ title: `Edit ${t.name}`, wide: true, body: techForm(t), onSubmit: (d) => saveTech(d, id) });
    if (r) { toast('Profile saved'); reload(); }
  });
}
