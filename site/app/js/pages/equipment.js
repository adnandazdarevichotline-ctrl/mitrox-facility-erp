import { api } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, statusChip, woNo, fmtDate, num, eqStatus, EQ_STATUSES, CATEGORIES,
  field, input, textarea, select, formData, modal, confirmDialog, toast, toastError, empty, isStaff, wireLinks, attachmentsPanel,
  freqLabel, pmDue, downloadCsv,
} from '../ui.js';

async function equipmentForm(e = {}) {
  const customers = (await api('customers.list')).customers;
  const locations = e.customer_id ? (await api('locations.list', { customer_id: e.customer_id })).locations : [];
  return {
    body: html`<div class="form-grid">
      ${field('Equipment name', input('name', e.name, 'required maxlength="200" placeholder="e.g. Rooftop Unit RTU-3"'), { required: true })}
      ${field('Asset ID', input('asset_tag', e.asset_tag, 'maxlength="60" placeholder="Auto-generated if empty"'))}
      ${field('Category', select('category', CATEGORIES.map((c) => [c, c]), e.category, { empty: '—' }))}
      ${field('Status', select('status', EQ_STATUSES, e.status || 'operational'))}
      ${field('Manufacturer', input('manufacturer', e.manufacturer))}
      ${field('Model', input('model', e.model))}
      ${field('Serial number', input('serial_number', e.serial_number), { full: true })}
      ${field('Customer', select('customer_id', customers.map((c) => [c.id, c.name]), e.customer_id, { empty: '—' }))}
      ${field('Location', select('location_id', locations.map((l) => [l.id, l.name]), e.location_id, { empty: '—' }))}
      ${field('Install date', input('install_date', e.install_date, 'type="date"'))}
      ${field('Warranty until', input('warranty_until', e.warranty_until, 'type="date"'))}
      ${field('Notes', textarea('notes', e.notes || '', 'rows="3"'), { full: true })}
    </div>`,
    onOpen: (form) => form.customer_id.addEventListener('change', async () => {
      const ls = form.customer_id.value ? (await api('locations.list', { customer_id: form.customer_id.value })).locations : [];
      form.location_id.innerHTML = String(html`<option value="">—</option>${ls.map((l) => html`<option value="${l.id}">${l.name}</option>`)}`);
    }),
  };
}

export async function list(el, _p, ctx) {
  const staff = isStaff();
  const isCustomer = ctx.user.role === 'customer';
  const filters = { search: ctx.query.search || '', status: ctx.query.status || '', customer_id: ctx.query.customer_id || '' };
  const customers = isCustomer ? [] : (await api('customers.list')).customers;
  if (!ctx.alive()) return;
  let view = localStorage.getItem('mitrox.eqview') || 'grid';

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 04</div><h1>Equipment</h1><div class="muted">Asset register with maintenance history</div></div>
      <div class="actions">
        <div class="seg"><label><input type="radio" name="view" value="grid" ${view === 'grid' ? 'checked' : ''}><span>Grid</span></label><label><input type="radio" name="view" value="table" ${view === 'table' ? 'checked' : ''}><span>Table</span></label></div>
        ${staff ? html`<button class="btn" data-export>${ic('download')}CSV</button><button class="btn primary" data-new>${ic('plus')}Register equipment</button>` : ''}
      </div>
    </div>
    <form class="toolbar" data-filters>
      <input class="input grow" name="search" value="${filters.search}" placeholder="Search name, asset ID, serial, model or manufacturer">
      ${select('status', EQ_STATUSES, filters.status, { empty: 'Any status', attrs: 'class="input"' })}
      ${isCustomer ? '' : select('customer_id', customers.map((c) => [c.id, c.name]), filters.customer_id, { empty: 'All customers', attrs: 'class="input"' })}
    </form>
    <div data-results></div>`);

  let rows = [];
  const render = () => {
    const box = $('[data-results]', el);
    if (!rows.length) return mount(box, empty('No equipment found', 'cpu'));
    const today = new Date().toISOString().slice(0, 10);
    if (view === 'grid') {
      mount(box, html`<div class="eq-grid">${rows.map((e) => html`<a class="eq-card" href="${href('/equipment/' + e.id)}">
        <div class="eq-photo">${e.photo_url ? html`<img src="${e.photo_url}" alt="" loading="lazy">` : ic('cpu')}</div>
        <div class="eq-body"><div class="eq-tag">${e.asset_tag}</div><h4>${e.name}</h4>
          <div class="small muted">${[e.manufacturer, e.model].filter(Boolean).join(' ') || e.category || '—'}</div>
          <div class="small" style="margin-top:6px">${ic('pin')} ${e.customer_name || '—'}${e.location_name ? ' · ' + e.location_name : ''}</div>
          <div class="row" style="margin-top:8px;gap:6px">${eqStatus(e.status)}
            ${e.open_wo ? html`<span class="tag">${e.open_wo} open job${e.open_wo > 1 ? 's' : ''}</span>` : ''}
            ${e.next_pm ? html`<span class="tag ${e.next_pm < today ? 'due-overdue' : ''}">PM ${fmtDate(e.next_pm)}</span>` : ''}</div></div></a>`)}</div>`);
    } else {
      mount(box, html`<div class="card"><div class="table-wrap"><table class="tbl responsive">
        <thead><tr><th>Asset ID</th><th>Equipment</th><th>Serial no.</th><th>Customer / location</th><th>Status</th><th>Next PM</th><th class="num">Open jobs</th></tr></thead>
        <tbody>${rows.map((e) => html`<tr class="link" data-href="${href('/equipment/' + e.id)}">
          <td class="mono" data-l="Asset ID">${e.asset_tag}</td>
          <td class="title-cell"><b>${e.name}</b><small>${[e.category, e.manufacturer, e.model].filter(Boolean).join(' · ')}</small></td>
          <td class="mono" data-l="Serial">${e.serial_number || '—'}</td>
          <td data-l="Customer">${e.customer_name || '—'}<div class="small muted">${e.location_name || ''}</div></td>
          <td data-l="Status">${eqStatus(e.status)}</td>
          <td data-l="Next PM" class="nowrap ${e.next_pm && e.next_pm < today ? 'due-overdue' : ''}">${fmtDate(e.next_pm)}</td>
          <td class="num" data-l="Open jobs">${e.open_wo}</td></tr>`)}</tbody></table></div></div>`);
      wireLinks(box);
    }
  };
  const load = async () => {
    const params = { ...filters };
    Object.keys(params).forEach((k) => params[k] === '' && delete params[k]);
    try { rows = (await api('equipment.list', params)).equipment; } catch (e) { return toastError(e); }
    if (ctx.alive()) render();
  };
  const form = $('[data-filters]', el);
  let t;
  form.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { Object.assign(filters, formData(form)); load(); }, 250); });
  form.addEventListener('submit', (e) => e.preventDefault());
  $$('[name=view]', el).forEach((r) => r.addEventListener('change', () => { view = r.value; localStorage.setItem('mitrox.eqview', view); render(); }));
  $('[data-new]', el)?.addEventListener('click', async () => {
    const f = await equipmentForm({ customer_id: filters.customer_id ? Number(filters.customer_id) : null });
    const r = await modal({ title: 'Register equipment', wide: true, submitLabel: 'Register', ...f, onSubmit: (d) => api('equipment.save', d) });
    if (r) { toast('Equipment registered'); navigate(`/equipment/${r.id}`); }
  });
  $('[data-export]', el)?.addEventListener('click', () => downloadCsv('equipment.csv', rows.map((e) => ({
    asset_id: e.asset_tag, name: e.name, category: e.category, manufacturer: e.manufacturer, model: e.model, serial_number: e.serial_number,
    customer: e.customer_name, location: e.location_name, status: e.status, install_date: e.install_date, warranty_until: e.warranty_until, next_pm: e.next_pm,
  }))));
  await load();
}

export async function detail(el, { id }, ctx) {
  const u = ctx.user;
  const staff = isStaff();
  const { equipment: e, history, schedules, completions, attachments } = await api('equipment.get', { id });
  if (!ctx.alive()) return;
  ctx.setCrumbs(`Equipment / ${e.asset_tag}`);
  const reload = () => detail(el, { id }, ctx);
  const warrantyActive = e.warranty_until && e.warranty_until >= new Date().toISOString().slice(0, 10);
  const totalHours = history.reduce((s, w) => s + (Number(w.labor_hours) || 0), 0);

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow mono">${e.asset_tag}</div><h1>${e.name}</h1>
        <div class="row" style="margin-top:8px">${eqStatus(e.status)}${e.category ? html`<span class="tag">${e.category}</span>` : ''}</div></div>
      <div class="actions">
        ${u.role !== 'customer' ? html`<div class="row" style="gap:6px">${select('eqstatus', EQ_STATUSES, e.status, { attrs: 'class="input" data-status style="padding:7px 10px;border:1px solid var(--line-2);border-radius:var(--radius)"' })}</div>` : ''}
        <a class="btn signal" href="${href('/work-orders/new?equipment_id=' + e.id)}">${ic('alert')}Report issue</a>
        ${staff ? html`<button class="btn" data-edit>${ic('edit')}Edit</button>` : ''}
        ${u.role === 'admin' ? html`<button class="btn ghost" data-delete>${ic('trash')}</button>` : ''}
      </div>
    </div>

    <div class="grid g-main">
      <div class="stack">
        <div class="card"><div class="card-head"><h3>${ic('camera')} Photos & documents</h3></div><div class="card-body" data-files></div></div>

        <div class="card"><div class="card-head"><h3>${ic('clock')} Maintenance history</h3>
          <div class="actions"><span class="small muted">${history.length} work orders · ${completions.length} PM completions · ${num(totalHours, 1)} h</span></div></div>
          <div class="card-body flush">${history.length || completions.length ? html`<div class="table-wrap"><table class="tbl responsive">
            <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Technician</th><th>Status / outcome</th></tr></thead>
            <tbody>${[
              ...history.map((w) => ({ at: w.completed_at || w.created_at, row: html`<tr class="link" data-href="${href('/work-orders/' + w.id)}">
                <td class="nowrap" data-l="Date">${fmtDate(w.completed_at || w.created_at)}</td><td data-l="Type"><span class="mono small">${woNo(w.id)}</span></td>
                <td class="title-cell"><b>${w.title}</b>${w.resolution ? html`<small>${w.resolution.slice(0, 140)}</small>` : ''}</td>
                <td data-l="Technician">${w.technician_name || '—'}</td><td data-l="Status">${statusChip(w.status)}</td></tr>` })),
              ...completions.map((c) => ({ at: c.completed_at, row: html`<tr class="link" data-href="${href('/maintenance/completions/' + c.id)}">
                <td class="nowrap" data-l="Date">${fmtDate(c.completed_at)}</td><td data-l="Type"><span class="tag">${ic('repeat')}PM</span></td>
                <td class="title-cell"><b>${c.title}</b>${c.notes ? html`<small>${c.notes.slice(0, 140)}</small>` : ''}</td>
                <td data-l="Technician">${c.technician_name || c.completed_by_name || '—'}</td>
                <td data-l="Outcome">${outcomeTag(c.outcome)}</td></tr>` })),
            ].sort((a, b) => new Date(b.at) - new Date(a.at)).map((x) => x.row)}</tbody></table></div>` : empty('No maintenance recorded yet', 'clock')}</div></div>
      </div>

      <div class="stack">
        <div class="card"><div class="card-head"><h3>Registration</h3></div><div class="card-body"><dl class="dl">
          <dt>Asset ID</dt><dd class="mono">${e.asset_tag}</dd>
          <dt>Serial no.</dt><dd class="mono">${e.serial_number || '—'}</dd>
          <dt>Manufacturer</dt><dd>${e.manufacturer || '—'}</dd>
          <dt>Model</dt><dd>${e.model || '—'}</dd>
          <dt>Customer</dt><dd>${staff && e.customer_id ? html`<a href="${href('/customers/' + e.customer_id)}">${e.customer_name}</a>` : (e.customer_name || '—')}</dd>
          <dt>Location</dt><dd>${e.location_name || '—'}${e.location_address ? html`<div class="small muted">${e.location_address}</div>` : ''}</dd>
          <dt>Installed</dt><dd>${fmtDate(e.install_date)}</dd>
          <dt>Warranty</dt><dd>${e.warranty_until ? html`${fmtDate(e.warranty_until)} <span class="small" style="color:${warrantyActive ? 'var(--ok)' : 'var(--ink-3)'}">${warrantyActive ? '· active' : '· expired'}</span>` : '—'}</dd>
          ${e.notes ? html`<dt>Notes</dt><dd style="white-space:pre-wrap">${e.notes}</dd>` : ''}
        </dl></div></div>
        <div class="card"><div class="card-head"><h3>${ic('repeat')} Maintenance plans</h3>
          ${staff ? html`<div class="actions"><a class="btn sm" href="${href('/maintenance?new=1&equipment_id=' + e.id)}">${ic('plus')}Add plan</a></div>` : ''}</div>
          <div class="card-body flush">${schedules.length ? schedules.map((p) => html`<a class="list-row" href="${href('/maintenance/' + p.id)}">
            <div class="lr-main"><b>${p.title}</b><small>${freqLabel(p.frequency, p.interval_count)} · ${p.technician_name || 'Unassigned'}${p.active ? '' : ' · paused'}</small></div>
            ${pmDue(p.due_state, p.next_due)}</a>`) : empty('No preventive maintenance plan', 'repeat')}</div></div>
      </div>
    </div>`);
  wireLinks(el);

  attachmentsPanel($('[data-files]', el), {
    entityType: 'equipment', entityId: e.id, attachments, kinds: ['photo', 'document'], canUpload: u.role !== 'customer', onChange: reload,
  });
  $('[data-status]', el)?.addEventListener('change', async (ev) => {
    try { await api('equipment.setStatus', { id: e.id, status: ev.target.value }); toast('Equipment status updated'); reload(); } catch (ex) { toastError(ex); }
  });
  $('[data-edit]', el)?.addEventListener('click', async () => {
    const f = await equipmentForm(e);
    const r = await modal({ title: `Edit ${e.asset_tag}`, wide: true, ...f, onSubmit: (d) => api('equipment.save', { ...d, id: e.id }) });
    if (r) { toast('Equipment saved'); reload(); }
  });
  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!await confirmDialog('Delete equipment', `Delete ${e.asset_tag} — ${e.name}? Work orders keep their history but lose the equipment link. Maintenance plans for it are deleted.`, 'Delete')) return;
    try { await api('equipment.delete', { id: e.id }); toast('Equipment deleted'); navigate('/equipment', { replace: true }); } catch (ex) { toastError(ex); }
  });
}

export function outcomeTag(o) {
  const map = { ok: ['OK', 'var(--ok)'], issues_found: ['Issues found', 'var(--warn)'], not_completed: ['Not completed', 'var(--bad)'] };
  const [l, c] = map[o] || [o, 'var(--ink-3)'];
  return html`<span class="row nowrap" style="gap:5px;color:${c};font-weight:600;font-size:12.5px">${ic(o === 'ok' ? 'check' : 'alert')}${l}</span>`;
}
