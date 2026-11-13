import { api } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, statusChip, prioTag, dueLabel, woNo, fmtDate, fmtDateTime, relTime, num,
  STATUS_LABEL, PRIORITIES, CATEGORIES, field, input, textarea, select, modal, confirmDialog, toast, toastError, isStaff,
  attachmentsPanel, toLocalInput, fromLocalInput, initials, ROLE_LABEL,
} from '../ui.js';

const OPEN = ['new', 'pending', 'assigned', 'in_progress', 'waiting_parts'];

// Status transitions offered as buttons, per role.
function actionsFor(u, w) {
  const staff = ['admin', 'manager'].includes(u.role);
  const a = [];
  const add = (to, label, iconName, cls = '') => { if (w.status !== to) a.push({ to, label, iconName, cls }); };
  if (staff) {
    if (w.status === 'new') add('pending', 'Mark pending', 'clock');
    if (OPEN.includes(w.status)) {
      if (w.technician_id && ['new', 'pending'].includes(w.status)) add('assigned', 'Mark assigned', 'user');
      if (w.technician_id) add('in_progress', 'Start work', 'play');
      add('waiting_parts', 'Waiting for parts', 'package');
      add('completed', 'Complete', 'check', 'primary');
      add('cancelled', 'Cancel', 'x', 'ghost');
    } else add(w.technician_id ? 'assigned' : 'pending', 'Reopen', 'refresh');
  } else if (u.role === 'technician') {
    if (OPEN.includes(w.status)) {
      if (w.status !== 'in_progress') add('in_progress', w.status === 'waiting_parts' ? 'Resume work' : 'Start work', 'play', w.status === 'assigned' ? 'primary' : '');
      if (w.status === 'in_progress') add('waiting_parts', 'Waiting for parts', 'package');
      add('completed', 'Complete job', 'check', w.status === 'in_progress' ? 'primary' : '');
    }
  } else if (u.role === 'customer') {
    if (['new', 'pending'].includes(w.status)) add('cancelled', 'Cancel request', 'x', 'ghost');
  }
  return a;
}

export async function detail(el, { id }, ctx) {
  const u = ctx.user;
  const staff = isStaff();
  const { workOrder: w, events, attachments } = await api('workorders.get', { id });
  if (!ctx.alive()) return;
  ctx.setCrumbs(`Work orders / ${woNo(w.id)}`);
  const reload = () => detail(el, { id }, ctx);
  const closed = !OPEN.includes(w.status);
  const canEdit = staff || (u.role === 'customer' && w.status === 'new');
  const canWorkNotes = u.role === 'technician' && !closed;
  const evIcon = { created: 'plus', status: 'refresh', assign: 'user', comment: 'message', attachment: 'image', priority: 'alert' };

  mount(el, html`
    <div class="page-head">
      <div>
        <div class="eyebrow"><span class="mono">${woNo(w.id)}</span> · ${w.category || 'General'} · opened ${relTime(w.created_at)}</div>
        <h1>${w.title}</h1>
        <div class="row" style="margin-top:8px">${statusChip(w.status)}${prioTag(w.priority)}${w.pm_title ? html`<span class="tag">${ic('repeat')}Preventive maintenance</span>` : ''}</div>
      </div>
      <div class="actions">
        <a class="btn" href="${href(`/work-orders/${w.id}/report`)}">${ic('printer')}Service report</a>
        ${canEdit ? html`<button class="btn" data-edit>${ic('edit')}Edit</button>` : ''}
        ${u.role === 'admin' ? html`<button class="btn ghost" data-delete title="Delete">${ic('trash')}</button>` : ''}
      </div>
    </div>

    ${actionsFor(u, w).length ? html`<div class="card" style="margin-bottom:18px"><div class="card-body row">
      <span class="small muted" style="text-transform:uppercase;letter-spacing:.08em;margin-right:6px">Update status</span>
      ${actionsFor(u, w).map((a) => html`<button class="btn sm ${a.cls}" data-status="${a.to}">${ic(a.iconName)}${a.label}</button>`)}
      ${staff && !closed ? html`<span class="spacer"></span><button class="btn sm signal" data-assign>${ic('user')}${w.technician_id ? 'Reassign' : 'Assign technician'}</button>` : ''}
    </div></div>` : ''}

    <div class="grid g-main">
      <div class="stack">
        <div class="card"><div class="card-head"><h3>Issue description</h3></div>
          <div class="card-body" style="white-space:pre-wrap">${w.description || html`<span class="muted">No description provided.</span>`}</div></div>

        <div class="card"><div class="card-head"><h3>${ic('camera')} Photos & documentation</h3><div class="actions"><span class="small muted">${attachments.length} file${attachments.length === 1 ? '' : 's'}</span></div></div>
          <div class="card-body" data-files></div></div>

        ${(w.resolution || w.labor_hours || w.parts_used || canWorkNotes || (staff && w.status === 'completed')) ? html`
        <div class="card"><div class="card-head"><h3>${ic('wrench')} Work performed</h3>
          ${(canWorkNotes || staff) ? html`<div class="actions"><button class="btn sm" data-worknotes>${ic('edit')}Update</button></div>` : ''}</div>
          <div class="card-body"><dl class="dl">
            <dt>Resolution</dt><dd style="white-space:pre-wrap">${w.resolution || html`<span class="muted">Not recorded yet</span>`}</dd>
            <dt>Labor hours</dt><dd>${w.labor_hours != null ? num(w.labor_hours, 2) + ' h' : '—'}</dd>
            <dt>Parts used</dt><dd style="white-space:pre-wrap">${w.parts_used || '—'}</dd>
          </dl></div></div>` : ''}

        <div class="card"><div class="card-head"><h3>${ic('message')} Activity</h3></div>
          <div class="card-body">
            <ul class="timeline">${events.map((e) => html`<li>
              <span class="dot">${ic(evIcon[e.type] || 'clock')}</span>
              <div><div class="t-head"><b>${e.user_name || 'System'}</b>
                ${e.type === 'status' ? html` changed status ${e.from_status ? html`from <b>${STATUS_LABEL[e.from_status]}</b> ` : ''}to <b>${STATUS_LABEL[e.to_status]}</b>`
                  : e.type === 'comment' ? ' commented' : e.type === 'created' ? ' created this work order' : html` · ${e.message}`}
                <time title="${fmtDateTime(e.created_at)}">${relTime(e.created_at)}</time></div>
                ${(e.type === 'comment' || (e.type === 'status' && e.message)) ? html`<div class="t-msg">${e.message}</div>` : ''}</div>
            </li>`)}</ul>
            <form data-comment class="row" style="align-items:flex-start;margin-top:6px">
              <span class="avatar" style="background:var(--ink)">${initials(u.name)}</span>
              <textarea name="message" class="input" rows="2" placeholder="Add a comment or update…" style="flex:1;min-width:200px;padding:8px 10px;border:1px solid var(--line-2);border-radius:var(--radius)"></textarea>
              <button class="btn primary" type="submit">${ic('message')}Post</button>
            </form>
          </div></div>
      </div>

      <div class="stack">
        <div class="card"><div class="card-head"><h3>Details</h3></div><div class="card-body"><dl class="dl">
          <dt>Customer</dt><dd>${staff && w.customer_id ? html`<a href="${href('/customers/' + w.customer_id)}">${w.customer_name}</a>` : (w.customer_name || '—')}</dd>
          <dt>Location</dt><dd>${w.location_name || '—'}${w.location_address ? html`<div class="small muted">${w.location_address}${w.location_city ? ', ' + w.location_city : ''}</div>` : ''}</dd>
          <dt>Equipment</dt><dd>${w.equipment_id ? html`<a href="${href('/equipment/' + w.equipment_id)}">${w.equipment_name}</a><div class="small muted mono">${w.equipment_tag}</div>` : '—'}</dd>
          <dt>Contact</dt><dd>${w.contact_name || '—'}${w.contact_phone ? html`<div><a href="tel:${w.contact_phone}">${w.contact_phone}</a></div>` : ''}</dd>
          <dt>Requested by</dt><dd>${w.requested_by_name || '—'}</dd>
          ${w.pm_schedule_id ? html`<dt>PM plan</dt><dd><a href="${href('/maintenance/' + w.pm_schedule_id)}">${w.pm_title}</a></dd>` : ''}
        </dl></div></div>

        <div class="card"><div class="card-head"><h3>Schedule</h3></div><div class="card-body"><dl class="dl">
          <dt>Technician</dt><dd>${w.technician_id ? (u.role === 'customer' ? w.technician_name : html`<a href="${href('/technicians/' + w.technician_id)}">${w.technician_name}</a>`) : html`<span class="muted">Unassigned</span>`}</dd>
          <dt>Scheduled</dt><dd>${fmtDateTime(w.scheduled_start)}</dd>
          <dt>Deadline</dt><dd>${dueLabel(w.due_date, closed)}</dd>
          <dt>Created</dt><dd>${fmtDateTime(w.created_at)}</dd>
          <dt>Started</dt><dd>${fmtDateTime(w.started_at)}</dd>
          <dt>Completed</dt><dd>${fmtDateTime(w.completed_at)}</dd>
        </dl></div></div>
      </div>
    </div>`);

  attachmentsPanel($('[data-files]', el), {
    entityType: 'work_order', entityId: w.id, attachments, layout: 'ba', onChange: reload,
    kinds: u.role === 'customer' ? ['before', 'photo', 'document'] : ['before', 'after', 'photo', 'document', 'report'],
    canUpload: u.role !== 'customer' || OPEN.includes(w.status),
  });

  const setStatus = async (to) => {
    if (to === 'completed') return completeModal();
    if (to === 'cancelled') {
      const r = await modal({ title: 'Cancel work order', danger: true, submitLabel: 'Cancel work order',
        body: html`${field('Reason (optional)', textarea('note', '', 'rows="3"'), { full: true })}`,
        onSubmit: (d) => api('workorders.setStatus', { id: w.id, status: 'cancelled', note: d.note || undefined }) });
      if (r) { toast('Work order cancelled'); reload(); }
      return;
    }
    let note;
    if (to === 'waiting_parts') {
      const r = await modal({ title: 'Waiting for parts', submitLabel: 'Update status',
        body: field('Which parts are needed?', textarea('note', '', 'rows="3" placeholder="Part numbers, supplier, expected delivery…"'), { full: true }),
        onSubmit: (d) => d });
      if (!r) return;
      note = r.note || undefined;
    }
    try { await api('workorders.setStatus', { id: w.id, status: to, note }); toast(`Status: ${STATUS_LABEL[to]}`); ctx.refreshNotifications(); reload(); } catch (e) { toastError(e); }
  };

  const completeModal = async () => {
    const r = await modal({
      title: `Complete ${woNo(w.id)}`, submitLabel: 'Mark completed', wide: true,
      body: html`<div class="form-grid">
        ${field('Resolution / work performed', textarea('resolution', w.resolution || '', 'rows="5" required'), { full: true, required: true })}
        ${field('Labor hours', input('labor_hours', w.labor_hours ?? '', 'type="number" step="0.25" min="0"'))}
        ${field('Parts used', textarea('parts_used', w.parts_used || '', 'rows="2"'))}
        <p class="small muted full" style="margin:0">Tip: upload “after” photos in the documentation section to complete the before/after record.${w.pm_schedule_id ? ' Completing this job also logs a preventive maintenance completion and schedules the next occurrence.' : ''}</p>
      </div>`,
      onSubmit: (d) => api('workorders.setStatus', { id: w.id, status: 'completed', ...d }),
    });
    if (r) { toast('Work order completed'); ctx.refreshNotifications(); reload(); }
  };

  $$('[data-status]', el).forEach((b) => b.addEventListener('click', () => setStatus(b.dataset.status)));

  $('[data-assign]', el)?.addEventListener('click', async () => {
    const { technicians } = await api('technicians.options');
    const r = await modal({
      title: 'Assign technician', submitLabel: 'Save assignment',
      body: html`<div class="form-grid">
        ${field('Technician', select('technician_id', technicians.map((t) => [t.id, `${t.name} — ${t.trade || 'General'} (${t.availability.replace('_', ' ')})`]), w.technician_id, { empty: 'Unassigned' }), { full: true })}
        ${field('Scheduled start', input('scheduled_start', toLocalInput(w.scheduled_start), 'type="datetime-local"'))}
        ${field('Deadline', input('due_date', toLocalInput(w.due_date), 'type="datetime-local"'))}
      </div>`,
      onSubmit: (d) => api('workorders.assign', { id: w.id, technician_id: d.technician_id || null,
        scheduled_start: fromLocalInput(d.scheduled_start), due_date: fromLocalInput(d.due_date) }),
    });
    if (r) { toast('Assignment saved'); reload(); }
  });

  $('[data-worknotes]', el)?.addEventListener('click', async () => {
    const r = await modal({
      title: 'Work performed', wide: true,
      body: html`<div class="form-grid">
        ${field('Resolution / notes', textarea('resolution', w.resolution || '', 'rows="5"'), { full: true })}
        ${field('Labor hours', input('labor_hours', w.labor_hours ?? '', 'type="number" step="0.25" min="0"'))}
        ${field('Parts used', textarea('parts_used', w.parts_used || '', 'rows="2"'))}
      </div>`,
      onSubmit: (d) => api('workorders.update', { id: w.id, ...d }),
    });
    if (r) { toast('Saved'); reload(); }
  });

  $('[data-edit]', el)?.addEventListener('click', async () => {
    const custId = w.customer_id;
    const [locations, equipment, customers] = await Promise.all([
      custId ? api('locations.list', { customer_id: custId }).then((r) => r.locations) : [],
      custId ? api('equipment.list', { customer_id: custId }).then((r) => r.equipment) : [],
      staff ? api('customers.list').then((r) => r.customers) : [],
    ]);
    const r = await modal({
      title: `Edit ${woNo(w.id)}`, wide: true,
      body: html`<div class="form-grid">
        ${field('Title', input('title', w.title, 'required maxlength="200"'), { full: true, required: true })}
        ${staff ? field('Category', select('category', CATEGORIES.map((c) => [c, c]), w.category, { empty: '—' })) : ''}
        ${field('Priority', select('priority', PRIORITIES, w.priority))}
        ${field('Description', textarea('description', w.description || '', 'rows="5"'), { full: true })}
        ${staff ? field('Customer', select('customer_id', customers.map((c) => [c.id, c.name]), w.customer_id, { empty: '—' }), { hint: 'Changing the customer clears location and equipment.' }) : ''}
        ${field('Location', select('location_id', locations.map((l) => [l.id, l.name]), w.location_id, { empty: '—' }))}
        ${field('Equipment', select('equipment_id', equipment.map((e) => [e.id, `${e.asset_tag} · ${e.name}`]), w.equipment_id, { empty: '—' }))}
        ${field('Contact name', input('contact_name', w.contact_name || ''))}
        ${field('Contact phone', input('contact_phone', w.contact_phone || ''))}
      </div>`,
      onOpen: (form) => {
        form.customer_id?.addEventListener('change', async () => {
          const cid = form.customer_id.value;
          const [ls, es] = cid ? await Promise.all([
            api('locations.list', { customer_id: cid }).then((x) => x.locations),
            api('equipment.list', { customer_id: cid }).then((x) => x.equipment)]) : [[], []];
          form.location_id.innerHTML = String(html`<option value="">—</option>${ls.map((l) => html`<option value="${l.id}">${l.name}</option>`)}`);
          form.equipment_id.innerHTML = String(html`<option value="">—</option>${es.map((e) => html`<option value="${e.id}">${e.asset_tag} · ${e.name}</option>`)}`);
        });
      },
      onSubmit: (d) => api('workorders.update', {
        id: w.id, ...d, customer_id: staff ? (d.customer_id || null) : undefined,
        location_id: d.location_id || null, equipment_id: d.equipment_id || null,
      }),
    });
    if (r) { toast('Work order updated'); reload(); }
  });

  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!await confirmDialog('Delete work order', `Permanently delete ${woNo(w.id)} with its history and attachments records? This cannot be undone.`, 'Delete')) return;
    try { await api('workorders.delete', { id: w.id }); toast('Work order deleted'); navigate('/work-orders', { replace: true }); } catch (e) { toastError(e); }
  });

  $('[data-comment]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = e.target.message.value.trim();
    if (!msg) return;
    try { await api('workorders.comment', { id: w.id, message: msg }); reload(); } catch (ex) { toastError(ex); }
  });
}

/* ---------- Printable service report ---------- */
export async function report(el, { id }, ctx) {
  const { workOrder: w, events, attachments } = await api('workorders.get', { id });
  if (!ctx.alive()) return;
  ctx.setCrumbs(`Work orders / ${woNo(w.id)} / Service report`);
  const photos = attachments.filter((a) => /^image\//.test(a.mime || ''));
  const before = photos.filter((a) => a.kind === 'before');
  const after = photos.filter((a) => a.kind === 'after');
  const other = photos.filter((a) => !['before', 'after'].includes(a.kind));
  const docs = attachments.filter((a) => !/^image\//.test(a.mime || ''));
  const statusEvents = events.filter((e) => e.type === 'status' || e.type === 'assign' || e.type === 'created');
  const pics = (list) => html`<div class="gallery">${list.map((a) => html`<div class="thumb" style="cursor:default"><img src="${a.url}" alt=""><span class="cap">${a.caption || a.file_name}</span></div>`)}</div>`;

  mount(el, html`
    <div class="row no-print" style="margin-bottom:14px">
      <a class="btn" href="${href('/work-orders/' + w.id)}">${ic('chevLeft')}Back to work order</a><span class="spacer"></span>
      <button class="btn primary" onclick="window.print()">${ic('printer')}Print / Save as PDF</button>
    </div>
    <article class="report-page">
      <div class="rp-head">
        <div><div class="brand-mark"><div class="brand-logo">M</div><div><div class="brand-name" style="color:var(--ink)">MITROX</div><div class="brand-sub">FACILITY SERVICES</div></div></div></div>
        <div style="text-align:right"><h1>Service report</h1><div class="mono">${woNo(w.id)}</div><div class="small muted">Issued ${fmtDate(new Date())}</div></div>
      </div>
      <div class="grid g-2" style="gap:24px">
        <dl class="dl">
          <dt>Customer</dt><dd>${w.customer_name || '—'}</dd>
          <dt>Location</dt><dd>${w.location_name || '—'}${w.location_address ? html`<br><span class="small">${w.location_address}${w.location_city ? ', ' + w.location_city : ''}</span>` : ''}</dd>
          <dt>Contact</dt><dd>${w.contact_name || '—'} ${w.contact_phone || ''}</dd>
          <dt>Equipment</dt><dd>${w.equipment_name ? html`${w.equipment_name} <span class="mono small">(${w.equipment_tag})</span>` : '—'}</dd>
        </dl>
        <dl class="dl">
          <dt>Status</dt><dd>${STATUS_LABEL[w.status]}</dd>
          <dt>Priority</dt><dd style="text-transform:capitalize">${w.priority}</dd>
          <dt>Technician</dt><dd>${w.technician_name || '—'}</dd>
          <dt>Requested</dt><dd>${fmtDateTime(w.created_at)}</dd>
          <dt>Completed</dt><dd>${fmtDateTime(w.completed_at)}</dd>
        </dl>
      </div>
      <h2>Reported issue</h2>
      <p style="margin:0"><b>${w.title}</b></p>
      <p style="white-space:pre-wrap;margin:6px 0 0">${w.description || '—'}</p>
      <h2>Work performed</h2>
      <p style="white-space:pre-wrap;margin:0">${w.resolution || '—'}</p>
      <dl class="dl" style="margin-top:12px"><dt>Labor hours</dt><dd>${w.labor_hours != null ? num(w.labor_hours, 2) + ' h' : '—'}</dd>
        <dt>Parts used</dt><dd style="white-space:pre-wrap">${w.parts_used || '—'}</dd></dl>
      ${before.length || after.length ? html`<h2>Before & after</h2>
        <div class="grid g-2"><div><b class="small">BEFORE</b>${before.length ? pics(before) : html`<p class="muted small">No photos</p>`}</div>
        <div><b class="small">AFTER</b>${after.length ? pics(after) : html`<p class="muted small">No photos</p>`}</div></div>` : ''}
      ${other.length ? html`<h2>Additional photos</h2>${pics(other)}` : ''}
      ${docs.length ? html`<h2>Attached documents</h2><ul style="margin:0;padding-left:18px">${docs.map((a) => html`<li>${a.file_name}</li>`)}</ul>` : ''}
      <h2>Job history</h2>
      <table class="tbl"><tbody>${statusEvents.map((e) => html`<tr><td class="nowrap small">${fmtDateTime(e.created_at)}</td>
        <td>${e.type === 'status' ? `Status → ${STATUS_LABEL[e.to_status]}` : e.message}${e.type === 'status' && e.message ? html`<br><span class="small muted">${e.message}</span>` : ''}</td>
        <td class="small">${e.user_name || ''}${e.user_role ? ` (${ROLE_LABEL[e.user_role]})` : ''}</td></tr>`)}</tbody></table>
      <div class="sig"><div>Technician signature</div><div>Customer signature</div></div>
    </article>`);
}
