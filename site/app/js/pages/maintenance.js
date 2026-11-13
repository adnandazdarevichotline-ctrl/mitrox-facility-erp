import { api, uploadFile } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, woNo, fmtDate, fmtDateTime, num, freqLabel, pmDue, FREQUENCIES, field, input, textarea, select,
  formData, modal, confirmDialog, toast, toastError, empty, isStaff, wireLinks, downloadCsv, lightbox,
} from '../ui.js';
import { outcomeTag } from './equipment.js';

const OUTCOMES = [['ok', 'OK — all checks passed'], ['issues_found', 'Issues found'], ['not_completed', 'Not completed']];

async function planForm(p = {}) {
  const [customers, equipment, techs] = await Promise.all([
    api('customers.list').then((r) => r.customers),
    api('equipment.list').then((r) => r.equipment),
    api('technicians.options').then((r) => r.technicians),
  ]);
  const locations = p.customer_id ? (await api('locations.list', { customer_id: p.customer_id })).locations : [];
  const checklist = Array.isArray(p.checklist) ? p.checklist.join('\n') : '';
  return {
    body: html`<div class="form-grid">
      ${field('Plan title', input('title', p.title, 'required maxlength="200" placeholder="e.g. Quarterly HVAC filter change"'), { required: true, full: true })}
      ${field('Equipment', select('equipment_id', equipment.map((e) => [e.id, `${e.asset_tag} — ${e.name}${e.customer_name ? ' (' + e.customer_name + ')' : ''}`]), p.equipment_id, { empty: '— No specific equipment —' }), { full: true, hint: 'Customer and location default to the equipment’s own.' })}
      ${field('Customer', select('customer_id', customers.map((c) => [c.id, c.name]), p.customer_id, { empty: '—' }))}
      ${field('Location', select('location_id', locations.map((l) => [l.id, l.name]), p.location_id, { empty: '—' }))}
      ${field('Frequency', select('frequency', FREQUENCIES, p.frequency || 'monthly', { attrs: 'required' }), { required: true })}
      ${field('Repeat every', input('interval_count', p.interval_count || 1, 'type="number" min="1" max="52"'), { hint: 'e.g. 3 with Monthly = quarterly' })}
      ${field(p.id ? 'Start date' : 'First due date', input('start_date', p.start_date || new Date().toISOString().slice(0, 10), 'type="date" required'), { required: true })}
      ${p.id ? field('Next due date', input('next_due', p.next_due, 'type="date"')) : ''}
      ${field('Reminder (days before due)', input('reminder_days', p.reminder_days ?? 3, 'type="number" min="0" max="60"'))}
      ${field('Assigned technician', select('technician_id', techs.map((t) => [t.id, t.name]), p.technician_id, { empty: 'Unassigned' }))}
      ${field('Estimated hours', input('estimated_hours', p.estimated_hours ?? '', 'type="number" step="0.25" min="0"'))}
      ${field('Description', textarea('description', p.description || '', 'rows="2"'), { full: true })}
      ${field('Checklist (one item per line)', textarea('checklist', checklist, 'rows="5" placeholder="Inspect belts\nReplace filters\nCheck refrigerant pressure"'), { full: true })}
      ${p.id ? html`<label class="check" style="grid-column:1/-1"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Plan is active (generates reminders)</label>` : ''}
    </div>`,
    onOpen: (form) => {
      const loadLocs = async () => {
        const ls = form.customer_id.value ? (await api('locations.list', { customer_id: form.customer_id.value })).locations : [];
        form.location_id.innerHTML = String(html`<option value="">—</option>${ls.map((l) => html`<option value="${l.id}">${l.name}</option>`)}`);
      };
      form.customer_id.addEventListener('change', loadLocs);
      form.equipment_id.addEventListener('change', async () => {
        const e = equipment.find((x) => String(x.id) === form.equipment_id.value);
        if (!e) return;
        if (e.customer_id) { form.customer_id.value = e.customer_id; await loadLocs(); }
        if (e.location_id) form.location_id.value = e.location_id;
      });
    },
  };
}

export async function list(el, _p, ctx) {
  const staff = isStaff();
  const filters = { frequency: ctx.query.frequency || '', due: ctx.query.due || '', search: '', active: '' };

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 05</div><h1>Preventive maintenance</h1><div class="muted">Recurring service plans, reminders and completion reports</div></div>
      <div class="actions">${staff ? html`<button class="btn" data-export>${ic('download')}CSV</button><button class="btn primary" data-new>${ic('plus')}New plan</button>` : ''}</div>
    </div>
    <div class="kpis" data-kpis></div>
    <div class="tabs" data-tabs>${[['', 'All'], ...FREQUENCIES].map(([v, l]) => html`<button data-tab="${v}" class="${filters.frequency === v ? 'active' : ''}">${l}</button>`)}</div>
    <form class="toolbar" data-filters>
      <input class="input grow" name="search" placeholder="Search plan, equipment or customer">
      ${select('due', [['overdue', 'Overdue'], ['due_soon', 'Due soon']], filters.due, { empty: 'Any due state', attrs: 'class="input"' })}
      ${staff ? select('active', [['all', 'Include paused plans']], '', { empty: 'Active plans only', attrs: 'class="input"' }) : ''}
    </form>
    <div class="card"><div data-results></div></div>`);

  let rows = [];
  const render = () => {
    const s = filters.search.trim().toLowerCase();
    const list = rows.filter((p) => !s || `${p.title} ${p.equipment_name || ''} ${p.equipment_tag || ''} ${p.customer_name || ''} ${p.location_name || ''}`.toLowerCase().includes(s));
    const box = $('[data-results]', el);
    if (!list.length) return mount(box, empty('No maintenance plans match', 'repeat'));
    mount(box, html`<div class="table-wrap"><table class="tbl responsive">
      <thead><tr><th>Plan</th><th>Equipment</th><th>Customer / location</th><th>Frequency</th><th>Technician</th><th>Last done</th><th>Next due</th></tr></thead>
      <tbody>${list.map((p) => html`<tr class="link" data-href="${href('/maintenance/' + p.id)}">
        <td class="title-cell"><b>${p.title}</b>${p.active ? '' : html`<small>Paused</small>`}</td>
        <td data-l="Equipment">${p.equipment_name ? html`${p.equipment_name}<div class="mono small muted">${p.equipment_tag}</div>` : '—'}</td>
        <td data-l="Customer">${p.customer_name || '—'}<div class="small muted">${p.location_name || ''}</div></td>
        <td data-l="Frequency">${freqLabel(p.frequency, p.interval_count)}</td>
        <td data-l="Technician">${p.technician_name || html`<span class="muted">Unassigned</span>`}</td>
        <td data-l="Last done" class="nowrap">${fmtDate(p.last_completed)}</td>
        <td data-l="Next due">${p.active ? pmDue(p.due_state, p.next_due) : html`<span class="muted">${fmtDate(p.next_due)}</span>`}</td></tr>`)}</tbody></table></div>`);
    wireLinks(box);
  };
  const renderKpis = () => {
    const act = rows.filter((p) => p.active);
    const n = (st) => act.filter((p) => p.due_state === st).length;
    mount($('[data-kpis]', el), html`
      <div class="kpi"><div class="k-label">${ic('repeat')}Active plans</div><div class="k-value">${act.length}</div><div class="k-sub">In this view</div></div>
      <div class="kpi ${n('overdue') ? 'alert' : ''}"><div class="k-label">${ic('alert')}Overdue</div><div class="k-value">${n('overdue')}</div><div class="k-sub">Past their due date</div></div>
      <div class="kpi"><div class="k-label">${ic('bell')}Due soon</div><div class="k-value">${n('due_soon')}</div><div class="k-sub">Within reminder window</div></div>
      <div class="kpi"><div class="k-label">${ic('calendar')}Scheduled</div><div class="k-value">${n('scheduled')}</div><div class="k-sub">Not yet due</div></div>`);
  };
  const load = async () => {
    const params = { frequency: filters.frequency || undefined, due: filters.due || undefined, active: filters.active || undefined };
    try { rows = (await api('pm.list', params)).schedules; } catch (e) { return toastError(e); }
    if (!ctx.alive()) return;
    renderKpis(); render();
  };

  $$('[data-tab]', el).forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]', el).forEach((x) => x.classList.toggle('active', x === b));
    filters.frequency = b.dataset.tab; load();
  }));
  const form = $('[data-filters]', el);
  form.addEventListener('input', (e) => {
    Object.assign(filters, formData(form));
    if (e.target.name === 'search') render(); else load();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  const openNew = async (pre = {}) => {
    const f = await planForm(pre);
    const r = await modal({ title: 'New maintenance plan', wide: true, submitLabel: 'Create plan', ...f, onSubmit: (d) => api('pm.save', d) });
    if (r) { toast('Maintenance plan created'); navigate(`/maintenance/${r.id}`); }
  };
  $('[data-new]', el)?.addEventListener('click', () => openNew());
  $('[data-export]', el)?.addEventListener('click', () => downloadCsv('maintenance-plans.csv', rows.map((p) => ({
    plan: p.title, equipment: p.equipment_name, asset_id: p.equipment_tag, customer: p.customer_name, location: p.location_name,
    frequency: freqLabel(p.frequency, p.interval_count), technician: p.technician_name, last_completed: p.last_completed, next_due: p.next_due, state: p.due_state, active: p.active,
  }))));
  await load();
  if (staff && ctx.query.new) {
    history.replaceState({}, '', '/app/maintenance');
    openNew({ equipment_id: ctx.query.equipment_id ? Number(ctx.query.equipment_id) : null });
  }
}

export async function detail(el, { id }, ctx) {
  const u = ctx.user;
  const staff = isStaff();
  const { schedule: p, completions, openWorkOrder } = await api('pm.get', { id });
  if (!ctx.alive()) return;
  ctx.setCrumbs(`Maintenance / ${p.title}`);
  const reload = () => detail(el, { id }, ctx);
  const canComplete = staff || (u.role === 'technician' && u.technician_id === p.technician_id);
  const checklist = p.checklist || [];

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Preventive maintenance · ${freqLabel(p.frequency, p.interval_count)}</div><h1>${p.title}</h1>
        <div class="row" style="margin-top:8px">${p.active ? pmDue(p.due_state, p.next_due) : html`<span class="tag">Paused</span>`}</div></div>
      <div class="actions">
        ${canComplete && p.active ? html`<button class="btn primary" data-complete>${ic('check')}Record completion</button>` : ''}
        ${staff ? (openWorkOrder
          ? html`<a class="btn" href="${href('/work-orders/' + openWorkOrder.id)}">${ic('clipboard')}${woNo(openWorkOrder.id)} open</a>`
          : html`<button class="btn" data-gen>${ic('clipboard')}Create work order</button>`) : ''}
        ${staff ? html`<button class="btn" data-edit>${ic('edit')}Edit</button><button class="btn ghost" data-delete>${ic('trash')}</button>` : ''}
      </div>
    </div>
    <div class="grid g-main">
      <div class="stack">
        <div class="card"><div class="card-head"><h3>${ic('clipboard')} Checklist</h3><div class="actions"><span class="small muted">${checklist.length} items</span></div></div>
          <div class="card-body">${p.description ? html`<p style="margin:0 0 12px;white-space:pre-wrap">${p.description}</p>` : ''}
            ${checklist.length ? html`<ol style="margin:0;padding-left:20px;line-height:1.9">${checklist.map((c) => html`<li>${c}</li>`)}</ol>` : html`<div class="muted small">No checklist defined.</div>`}</div></div>
        <div class="card"><div class="card-head"><h3>${ic('clock')} Completion history</h3><div class="actions"><span class="small muted">${completions.length} records</span></div></div>
          <div class="card-body flush">${completions.length ? html`<div class="table-wrap"><table class="tbl responsive">
            <thead><tr><th>Completed</th><th>Was due</th><th>By</th><th>Outcome</th><th class="num">Hours</th><th class="num">Photos</th><th></th></tr></thead>
            <tbody>${completions.map((c) => {
              const late = c.due_date && String(c.completed_at).slice(0, 10) > c.due_date;
              return html`<tr class="link" data-href="${href('/maintenance/completions/' + c.id)}">
                <td class="nowrap" data-l="Completed">${fmtDateTime(c.completed_at)}</td>
                <td class="nowrap" data-l="Was due">${fmtDate(c.due_date)}${late ? html` <span class="small" style="color:var(--warn)">late</span>` : ''}</td>
                <td data-l="By">${c.technician_name || c.completed_by_name || '—'}</td>
                <td data-l="Outcome">${outcomeTag(c.outcome)}</td>
                <td class="num" data-l="Hours">${num(c.labor_hours, 1)}</td>
                <td class="num" data-l="Photos">${c.attachment_count || '—'}</td>
                <td><span class="small" style="color:var(--signal-ink)">Report ›</span></td></tr>`;
            })}</tbody></table></div>` : empty('Not completed yet', 'clock')}</div></div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-head"><h3>Plan details</h3></div><div class="card-body"><dl class="dl">
          <dt>Equipment</dt><dd>${p.equipment_id ? html`<a href="${href('/equipment/' + p.equipment_id)}">${p.equipment_name}</a> <span class="mono small muted">${p.equipment_tag}</span>` : '—'}</dd>
          <dt>Customer</dt><dd>${p.customer_name || '—'}</dd>
          <dt>Location</dt><dd>${p.location_name || '—'}</dd>
          <dt>Technician</dt><dd>${p.technician_id && u.role !== 'customer' ? html`<a href="${href('/technicians/' + p.technician_id)}">${p.technician_name}</a>` : (p.technician_name || 'Unassigned')}</dd>
          <dt>Frequency</dt><dd>${freqLabel(p.frequency, p.interval_count)}</dd>
          <dt>Started</dt><dd>${fmtDate(p.start_date)}</dd>
          <dt>Next due</dt><dd><b>${fmtDate(p.next_due)}</b></dd>
          <dt>Last done</dt><dd>${fmtDate(p.last_completed)}</dd>
          <dt>Reminder</dt><dd>${p.reminder_days} day${p.reminder_days === 1 ? '' : 's'} before due</dd>
          <dt>Est. hours</dt><dd>${num(p.estimated_hours, 1)}</dd>
        </dl></div></div>
      </div>
    </div>`);
  wireLinks(el);

  $('[data-complete]', el)?.addEventListener('click', async () => {
    let files = [];
    const r = await modal({
      title: `Record completion — due ${fmtDate(p.next_due)}`, wide: true, submitLabel: 'Save completion',
      body: html`<div class="form-grid">
        ${checklist.length ? html`<div class="field full"><span>Checklist</span><div class="stack" style="gap:6px">${checklist.map((c, i) => html`
          <div class="row" style="gap:10px;align-items:flex-start"><label class="check" style="flex:1"><input type="checkbox" name="ck_${i}" checked> ${c}</label>
          <input class="input" name="cn_${i}" placeholder="Note (optional)" style="max-width:220px;padding:5px 8px;border:1px solid var(--line-2);border-radius:var(--radius)"></div>`)}</div></div>` : ''}
        ${field('Outcome', select('outcome', OUTCOMES, 'ok'))}
        ${field('Labor hours', input('labor_hours', p.estimated_hours ?? '', 'type="number" step="0.25" min="0"'))}
        ${field('Notes / findings', textarea('notes', '', 'rows="3"'), { full: true })}
        ${field('Photos & documents', html`<input type="file" name="files" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx">`, { full: true, hint: 'Attached to the completion report.' })}
      </div>`,
      onOpen: (form) => form.files.addEventListener('change', () => { files = [...form.files.files]; }),
      onSubmit: async (d) => {
        const res = await api('pm.complete', {
          id: p.id, notes: d.notes, labor_hours: d.labor_hours, outcome: d.outcome,
          checklist_results: checklist.map((item, i) => ({ item, done: !!d[`ck_${i}`], note: d[`cn_${i}`] || '' })),
        });
        for (const f of files) {
          try { await uploadFile('pm_completion', res.id, f, /^image\//.test(f.type) ? 'photo' : 'document'); } catch (e) { toastError(e); }
        }
        return res;
      },
    });
    if (r) { toast(`Completion saved — next due ${fmtDate(r.next_due)}`); reload(); }
  });
  $('[data-gen]', el)?.addEventListener('click', async () => {
    try { const r = await api('pm.generateWorkOrder', { id: p.id }); toast(`${woNo(r.id)} created`); navigate(`/work-orders/${r.id}`); } catch (e) { toastError(e); }
  });
  $('[data-edit]', el)?.addEventListener('click', async () => {
    const f = await planForm(p);
    const r = await modal({ title: 'Edit maintenance plan', wide: true, ...f, onSubmit: (d) => api('pm.save', { ...d, id: p.id }) });
    if (r) { toast('Plan saved'); reload(); }
  });
  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!await confirmDialog('Delete plan', `Delete “${p.title}” and its completion history? Consider pausing it instead (Edit → uncheck active).`, 'Delete')) return;
    try { await api('pm.delete', { id: p.id }); toast('Plan deleted'); navigate('/maintenance', { replace: true }); } catch (e) { toastError(e); }
  });
}

export async function completionReport(el, { id }, ctx) {
  const { completion: c, attachments } = await api('pm.completion', { id });
  if (!ctx.alive()) return;
  ctx.setCrumbs('Maintenance / Completion report');
  const photos = attachments.filter((a) => /^image\//.test(a.mime || ''));
  const docs = attachments.filter((a) => !/^image\//.test(a.mime || ''));
  const results = c.checklist_results || [];
  const done = results.filter((r) => r.done).length;

  mount(el, html`
    <div class="row no-print" style="margin-bottom:14px">
      <a class="btn" href="${href('/maintenance/' + c.pm_schedule_id)}">${ic('chevLeft')}Back to plan</a><span class="spacer"></span>
      <button class="btn primary" data-print>${ic('printer')}Print / Save as PDF</button>
    </div>
    <article class="report-page">
      <div class="rp-head">
        <div class="brand-mark"><div class="brand-logo">M</div><div><div class="brand-name" style="color:var(--ink)">MITROX</div><div class="brand-sub">FACILITY SERVICES</div></div></div>
        <div style="text-align:right"><h1>Maintenance report</h1><div class="mono">PM-${String(c.id).padStart(5, '0')}</div><div class="small muted">Issued ${fmtDate(new Date())}</div></div>
      </div>
      <div class="grid g-2" style="gap:24px">
        <dl class="dl">
          <dt>Plan</dt><dd><b>${c.title}</b></dd>
          <dt>Customer</dt><dd>${c.customer_name || '—'}</dd>
          <dt>Location</dt><dd>${c.location_name || '—'}</dd>
          <dt>Equipment</dt><dd>${c.equipment_name ? html`${c.equipment_name} <span class="mono small">(${c.equipment_tag})</span>` : '—'}</dd>
        </dl>
        <dl class="dl">
          <dt>Frequency</dt><dd>${freqLabel(c.frequency, c.interval_count)}</dd>
          <dt>Was due</dt><dd>${fmtDate(c.due_date)}</dd>
          <dt>Completed</dt><dd>${fmtDateTime(c.completed_at)}</dd>
          <dt>Technician</dt><dd>${c.technician_name || c.completed_by_name || '—'}</dd>
          <dt>Labor hours</dt><dd>${c.labor_hours != null ? num(c.labor_hours, 2) + ' h' : '—'}</dd>
        </dl>
      </div>
      <h2>Outcome</h2>
      <div>${outcomeTag(c.outcome)}</div>
      ${results.length ? html`<h2>Checklist · ${done}/${results.length} completed</h2>
        <ul class="check-list">${results.map((r) => html`<li class="${r.done ? 'ok' : 'no'}">${ic(r.done ? 'check' : 'x')}<div><div>${r.item}</div>${r.note ? html`<div class="small muted">${r.note}</div>` : ''}</div></li>`)}</ul>` : ''}
      <h2>Notes & findings</h2>
      <p style="white-space:pre-wrap;margin:0">${c.notes || '—'}</p>
      ${c.work_order_id ? html`<p class="small muted">Performed under work order ${woNo(c.work_order_id)}.</p>` : ''}
      ${photos.length ? html`<h2>Photos</h2><div class="gallery">${photos.map((a) => html`<div class="thumb" data-lb="${a.url}" data-cap="${a.caption || a.file_name}"><img src="${a.url}" alt=""><span class="cap">${a.caption || a.file_name}</span></div>`)}</div>` : ''}
      ${docs.length ? html`<h2>Attached documents</h2><ul style="margin:0;padding-left:18px">${docs.map((a) => html`<li><a href="${a.url}" target="_blank" rel="noopener">${a.file_name}</a></li>`)}</ul>` : ''}
      <div class="sig"><div>Technician signature</div><div>Customer signature</div></div>
    </article>`);
  $('[data-print]', el).addEventListener('click', () => window.print());
  $$('[data-lb]', el).forEach((t) => t.addEventListener('click', () => lightbox(t.dataset.lb, t.dataset.cap)));
}
