import { api, uploadFile } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, statusChip, prioTag, dueLabel, woNo, fmtDate, STATUSES, PRIORITIES, CATEGORIES,
  field, input, textarea, select, formData, toast, toastError, empty, isStaff, downloadCsv, wireLinks, fromLocalInput, fmtSize,
} from '../ui.js';

export async function list(el, _p, ctx) {
  const q = ctx.query;
  const staff = isStaff();
  const filters = { status: q.status ?? 'open', priority: q.priority || '', customer_id: q.customer_id || '', technician_id: q.technician_id || '', search: q.search || '', overdue: q.overdue || '' };
  const [customers, techs] = await Promise.all([
    staff ? api('customers.list').then((r) => r.customers) : [],
    staff ? api('technicians.options').then((r) => r.technicians) : [],
  ]);
  if (!ctx.alive()) return;

  const tabs = [['open', 'Open'], ['', 'All'], ...STATUSES];
  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 01</div><h1>Work orders</h1><div class="muted">Service requests, repairs and scheduled jobs</div></div>
      <div class="actions">
        ${staff ? html`<button class="btn" data-export>${ic('download')}Export CSV</button>` : ''}
        <a class="btn primary" href="${href('/work-orders/new')}">${ic('plus')}New work order</a>
      </div>
    </div>
    <div class="tabs">${tabs.map(([v, l]) => html`<button data-tab="${v}" class="${filters.status === v && !filters.overdue ? 'active' : ''}">${l}</button>`)}
      <button data-tab="__overdue" class="${filters.overdue ? 'active' : ''}" style="color:var(--bad)">Overdue</button></div>
    <form class="toolbar" data-filters>
      <input class="input grow" name="search" placeholder="Search title, description, customer, site or #number" value="${filters.search}">
      ${select('priority', PRIORITIES, filters.priority, { empty: 'Any priority', attrs: 'class="input"' })}
      ${staff ? select('customer_id', customers.map((c) => [c.id, c.name]), filters.customer_id, { empty: 'All customers', attrs: 'class="input"' }) : ''}
      ${staff ? select('technician_id', techs.map((t) => [t.id, t.name]), filters.technician_id, { empty: 'All technicians', attrs: 'class="input"' }) : ''}
    </form>
    <div class="card"><div data-results><div class="loading"><div><div class="spinner"></div>Loading</div></div></div></div>`);

  let rows = [];
  const load = async () => {
    const params = { ...filters };
    Object.keys(params).forEach((k) => params[k] === '' && delete params[k]);
    const qs = new URLSearchParams(params).toString();
    history.replaceState({}, '', `/app/work-orders${qs ? '?' + qs : ''}`);
    if (filters.status === '') params.status = undefined;
    try {
      rows = (await api('workorders.list', params)).workOrders;
    } catch (e) { return toastError(e); }
    if (!ctx.alive()) return;
    const box = $('[data-results]', el);
    if (!rows.length) return mount(box, empty('No work orders match these filters'));
    const closed = (w) => ['completed', 'cancelled'].includes(w.status);
    mount(box, html`<div class="table-wrap"><table class="tbl responsive">
      <thead><tr><th>No.</th><th>Work order</th><th>Priority</th><th>Status</th><th>Customer / site</th><th>Technician</th><th>Deadline</th></tr></thead>
      <tbody>${rows.map((w) => html`<tr class="link" data-href="${href('/work-orders/' + w.id)}">
        <td class="mono nowrap" data-l="No.">${woNo(w.id)}</td>
        <td class="title-cell"><b>${w.title}</b><small>${w.category || 'General'}${w.equipment_name ? ' · ' + w.equipment_name : ''} · ${fmtDate(w.created_at)}${w.attachment_count ? html` · ${ic('image')} ${w.attachment_count}` : ''}</small></td>
        <td data-l="Priority">${prioTag(w.priority)}</td>
        <td data-l="Status">${statusChip(w.status)}</td>
        <td data-l="Customer"><div>${w.customer_name || '—'}</div><div class="small muted">${w.location_name || ''}</div></td>
        <td data-l="Technician">${w.technician_name || html`<span class="muted">Unassigned</span>`}</td>
        <td data-l="Deadline" class="nowrap">${dueLabel(w.due_date, closed(w))}</td>
      </tr>`)}</tbody></table></div>
      <div class="small muted" style="padding:10px 16px;border-top:1px solid var(--line)">${rows.length} work order${rows.length === 1 ? '' : 's'}</div>`);
    wireLinks(box);
  };

  $$('[data-tab]', el).forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]', el).forEach((x) => x.classList.toggle('active', x === b));
    if (b.dataset.tab === '__overdue') { filters.overdue = '1'; filters.status = ''; } else { filters.overdue = ''; filters.status = b.dataset.tab; }
    load();
  }));
  const form = $('[data-filters]', el);
  let t;
  form.addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => { Object.assign(filters, formData(form)); load(); }, e.target.name === 'search' ? 300 : 0);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  $('[data-export]', el)?.addEventListener('click', () => downloadCsv(`work-orders-${new Date().toISOString().slice(0, 10)}.csv`, rows.map((w) => ({
    number: woNo(w.id), title: w.title, category: w.category, priority: w.priority, status: w.status, customer: w.customer_name,
    location: w.location_name, equipment: w.equipment_name, technician: w.technician_name, created: w.created_at,
    due: w.due_date, completed: w.completed_at, labor_hours: w.labor_hours,
  }))));
  await load();
}

export async function create(el, _p, ctx) {
  ctx.setCrumbs('Work orders / New');
  const u = ctx.user;
  const staff = isStaff();
  const isCustomer = u.role === 'customer';
  const q = ctx.query;
  const [customers, techs] = await Promise.all([
    isCustomer ? [] : api('customers.list').then((r) => r.customers),
    staff ? api('technicians.options').then((r) => r.technicians) : [],
  ]);
  if (!ctx.alive()) return;
  const pending = [];

  mount(el, html`
    <div class="page-head"><div><div class="eyebrow">Work orders</div><h1>New work order</h1>
      <div class="muted">${isCustomer ? 'Describe the problem and our team will respond based on priority.' : 'Log a service request, repair or job.'}</div></div></div>
    <form class="grid g-main" novalidate data-form>
      <div class="stack">
        <div class="card"><div class="card-head"><h3>Issue</h3></div><div class="card-body form-grid">
          ${field('Title', input('title', q.title || '', 'required maxlength="200" placeholder="e.g. Rooftop AC unit not cooling"'), { full: true, required: true })}
          ${field('Category', select('category', CATEGORIES.map((c) => [c, c]), q.category || '', { empty: 'Select category' }))}
          <div class="field"><span>Priority <b class="req">*</b></span><div class="seg">
            ${PRIORITIES.map(([v, l]) => html`<label><input type="radio" name="priority" value="${v}" ${v === 'medium' ? 'checked' : ''}><span class="p-${v}">${l}</span></label>`)}
          </div></div>
          ${field('Description', textarea('description', '', 'rows="6" maxlength="8000" placeholder="What is happening, since when, any error codes, access instructions…"'), { full: true })}
        </div></div>

        <div class="card"><div class="card-head"><h3>Customer & location</h3></div><div class="card-body form-grid">
          ${isCustomer ? field('Customer', html`<input value="${u.customer_name || ''}" disabled>`)
            : field('Customer', select('customer_id', customers.map((c) => [c.id, c.name]), q.customer_id, { empty: 'Select customer' }), { required: true })}
          ${field('Location / site', select('location_id', [], '', { empty: 'Select location' }))}
          ${field('Equipment', select('equipment_id', [], '', { empty: 'Not equipment-specific' }), { full: true, hint: 'Linking equipment adds this job to its maintenance history.' })}
          ${field('On-site contact', input('contact_name', isCustomer ? u.name : '', 'maxlength="120"'))}
          ${field('Contact phone', input('contact_phone', isCustomer ? (u.phone || '') : '', 'maxlength="50" type="tel"'))}
        </div></div>

        <div class="card"><div class="card-head"><h3>Photos & documents</h3></div><div class="card-body">
          <div class="toolbar" style="margin:0">
            <select class="input" data-kind><option value="before">Before photos</option><option value="photo">Other photos</option><option value="document">Documents</option></select>
            <label class="dropzone grow" data-drop>${ic('upload')} <span>Drop files or click to add (photos, PDF, Office · max 25 MB)</span>
              <input type="file" multiple hidden accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"></label>
          </div>
          <div class="doc-list" data-pending style="margin-top:10px"></div>
        </div></div>
      </div>

      <div class="stack">
        ${staff ? html`<div class="card"><div class="card-head"><h3>Assignment</h3></div><div class="card-body form-grid" style="grid-template-columns:1fr">
          ${field('Technician', select('technician_id', techs.map((t) => [t.id, `${t.name} — ${t.trade || 'General'} (${t.availability.replace('_', ' ')})`]), '', { empty: 'Assign later' }))}
          ${field('Scheduled start', input('scheduled_start', '', 'type="datetime-local"'))}
          ${field('Deadline', input('due_date', '', 'type="datetime-local"'))}
        </div></div>` : ''}
        <div class="card"><div class="card-body">
          <div class="form-error hidden"></div>
          <button class="btn primary" type="submit" style="width:100%;justify-content:center;padding:11px">${ic('check')}Submit work order</button>
          <a class="btn ghost" href="${href('/work-orders')}" style="width:100%;justify-content:center;margin-top:8px">Cancel</a>
          ${u.role === 'technician' ? html`<p class="small muted" style="margin:10px 0 0">Work orders you create are assigned to you.</p>` : ''}
        </div></div>
      </div>
    </form>`);

  const form = $('[data-form]', el);
  const custSel = form.customer_id;
  const locSel = form.location_id;
  const eqSel = form.equipment_id;
  let locations = [];
  let equipment = [];
  const fill = (sel, opts, emptyLabel, value) => {
    sel.innerHTML = String(html`<option value="">${emptyLabel}</option>${opts.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${l}</option>`)}`);
  };
  const refreshEquipment = (keep) => {
    const cid = isCustomer ? u.customer_id : Number(custSel.value);
    const lid = Number(locSel.value);
    const list = equipment.filter((e) => (!cid || e.customer_id === cid) && (!lid || e.location_id === lid));
    fill(eqSel, list.map((e) => [e.id, `${e.asset_tag} · ${e.name}`]), 'Not equipment-specific', keep);
  };
  const refreshLocations = async (keepLoc, keepEq) => {
    const cid = isCustomer ? u.customer_id : custSel.value;
    if (!cid) { fill(locSel, [], 'Select customer first'); fill(eqSel, [], 'Not equipment-specific'); return; }
    [locations, equipment] = await Promise.all([
      api('locations.list', { customer_id: cid }).then((r) => r.locations),
      api('equipment.list', { customer_id: cid }).then((r) => r.equipment),
    ]);
    fill(locSel, locations.map((l) => [l.id, l.name + (l.city ? ` (${l.city})` : '')]), 'Select location', keepLoc);
    refreshEquipment(keepEq);
  };
  custSel?.addEventListener('change', () => refreshLocations());
  locSel.addEventListener('change', () => refreshEquipment(eqSel.value));
  eqSel.addEventListener('change', () => {
    const e = equipment.find((x) => x.id === Number(eqSel.value));
    if (e?.location_id && !locSel.value) { locSel.value = e.location_id; }
  });

  // Prefill from ?equipment_id=… (e.g. "Report issue" on an equipment page).
  if (q.equipment_id) {
    try {
      const { equipment: eq } = await api('equipment.get', { id: Number(q.equipment_id) });
      if (custSel && eq.customer_id) custSel.value = eq.customer_id;
      await refreshLocations(eq.location_id, eq.id);
    } catch { await refreshLocations(); }
  } else await refreshLocations();

  const pendBox = $('[data-pending]', el);
  const renderPending = () => mount(pendBox, html`${pending.map((p, i) => html`<div class="doc"><span class="doc-ic">${ic(p.file.type.startsWith('image/') ? 'image' : 'file')}</span>
    <div style="flex:1;min-width:0"><b>${p.file.name}</b><div class="small muted">${p.kind === 'before' ? 'Before photo' : p.kind === 'photo' ? 'Photo' : 'Document'} · ${fmtSize(p.file.size)}</div></div>
    <button type="button" class="icon-btn" data-rm="${i}">${ic('x')}</button></div>`)}`);
  pendBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (b) { pending.splice(Number(b.dataset.rm), 1); renderPending(); }
  });
  const drop = $('[data-drop]', el);
  const fileInput = $('input[type=file]', drop);
  const add = (files) => {
    const kind = $('[data-kind]', el).value;
    for (const f of files) {
      if (f.size > 25 * 1048576) { toast(`${f.name} is larger than 25 MB`, 'error'); continue; }
      pending.push({ file: f, kind: kind === 'document' || f.type.startsWith('image/') ? kind : 'document' });
    }
    renderPending();
  };
  fileInput.addEventListener('change', () => { add([...fileInput.files]); fileInput.value = ''; });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); add([...e.dataTransfer.files]); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-error', form);
    err.classList.add('hidden');
    const d = formData(form);
    const problem = !d.title?.trim() ? 'Title is required' : (!isCustomer && !d.customer_id) ? 'Select a customer' : null;
    if (problem) { err.textContent = problem; err.classList.remove('hidden'); return; }
    if (d.scheduled_start) d.scheduled_start = fromLocalInput(d.scheduled_start);
    if (d.due_date) d.due_date = fromLocalInput(d.due_date);
    const btn = $('[type=submit]', form);
    btn.disabled = true;
    try {
      const { id } = await api('workorders.create', d);
      let failed = 0;
      for (let i = 0; i < pending.length; i++) {
        btn.textContent = `Uploading files ${i + 1}/${pending.length}…`;
        try { await uploadFile('work_order', id, pending[i].file, pending[i].kind); } catch { failed++; }
      }
      toast(failed ? `Work order created, but ${failed} file(s) failed to upload` : `Work order ${woNo(id)} created`, failed ? 'error' : 'ok');
      ctx.refreshNotifications();
      navigate(`/work-orders/${id}`, { replace: true });
    } catch (ex) {
      err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false;
      btn.innerHTML = `${ic('check')}Submit work order`;
    }
  });
}
