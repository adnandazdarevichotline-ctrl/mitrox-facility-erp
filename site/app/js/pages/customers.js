import { api } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, field, input, textarea, modal, confirmDialog, toast, toastError, empty, wireLinks, role, fmtDate, statusChip,
} from '../ui.js';

const customerForm = (c = {}) => html`<div class="form-grid">
  ${field('Company name', input('name', c.name, 'required maxlength="200"'), { required: true, full: true })}
  ${field('Contact person', input('contact_name', c.contact_name))}
  ${field('Phone', input('phone', c.phone, 'type="tel"'))}
  ${field('Email', input('email', c.email, 'type="email"'), { full: true })}
  ${field('Billing address', input('address', c.address), { full: true })}
  ${field('Notes', textarea('notes', c.notes || '', 'rows="3"'), { full: true })}
</div>`;

const locationForm = (l = {}) => html`<div class="form-grid">
  ${field('Site / location name', input('name', l.name, 'required maxlength="200" placeholder="e.g. Main building, Floor 3"'), { required: true, full: true })}
  ${field('Address', input('address', l.address))}
  ${field('City', input('city', l.city))}
  ${field('On-site contact', input('contact_name', l.contact_name))}
  ${field('Contact phone', input('contact_phone', l.contact_phone, 'type="tel"'))}
  ${field('Access notes', textarea('notes', l.notes || '', 'rows="2" placeholder="Keys, parking, security desk…"'), { full: true })}
</div>`;

export async function list(el, _p, ctx) {
  const { customers } = await api('customers.list');
  if (!ctx.alive()) return;
  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Organisation</div><h1>Customers</h1><div class="muted">${customers.length} customer accounts and their sites</div></div>
      <div class="actions"><button class="btn primary" data-new>${ic('plus')}New customer</button></div>
    </div>
    <div class="toolbar"><input class="input grow" data-search placeholder="Search customers"></div>
    <div class="card"><div data-results></div></div>`);
  const render = (s = '') => {
    const rows = customers.filter((c) => !s || `${c.name} ${c.contact_name || ''} ${c.email || ''}`.toLowerCase().includes(s));
    const box = $('[data-results]', el);
    if (!rows.length) return mount(box, empty('No customers yet', 'building'));
    mount(box, html`<div class="table-wrap"><table class="tbl responsive">
      <thead><tr><th>Customer</th><th>Contact</th><th class="num">Locations</th><th class="num">Equipment</th><th class="num">Open jobs</th></tr></thead>
      <tbody>${rows.map((c) => html`<tr class="link" data-href="${href('/customers/' + c.id)}">
        <td class="title-cell"><b>${c.name}</b><small>${c.address || ''}</small></td>
        <td data-l="Contact">${c.contact_name || '—'}<div class="small muted">${[c.phone, c.email].filter(Boolean).join(' · ')}</div></td>
        <td class="num" data-l="Locations">${c.location_count}</td><td class="num" data-l="Equipment">${c.equipment_count}</td>
        <td class="num" data-l="Open jobs">${c.open_wo_count ? html`<b style="color:var(--signal-ink)">${c.open_wo_count}</b>` : 0}</td></tr>`)}</tbody></table></div>`);
    wireLinks(box);
  };
  $('[data-search]', el).addEventListener('input', (e) => render(e.target.value.trim().toLowerCase()));
  $('[data-new]', el).addEventListener('click', async () => {
    const r = await modal({ title: 'New customer', wide: true, body: customerForm(), submitLabel: 'Create', onSubmit: (d) => api('customers.save', d) });
    if (r) { toast('Customer created — now add its locations'); navigate(`/customers/${r.id}`); }
  });
  render();
}

export async function detail(el, { id }, ctx) {
  const [{ customer: c, locations, users }, { equipment }, { workOrders }] = await Promise.all([
    api('customers.get', { id }),
    api('equipment.list', { customer_id: id }),
    api('workorders.list', { customer_id: id, status: 'open', limit: 50 }),
  ]);
  if (!ctx.alive()) return;
  ctx.setCrumbs(`Customers / ${c.name}`);
  const reload = () => detail(el, { id }, ctx);

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Customer</div><h1>${c.name}</h1><div class="muted">${[c.contact_name, c.phone, c.email].filter(Boolean).join(' · ')}</div></div>
      <div class="actions">
        <a class="btn" href="${href('/work-orders?customer_id=' + c.id)}">${ic('clipboard')}Work orders</a>
        <button class="btn" data-edit>${ic('edit')}Edit</button>
        ${role() === 'admin' ? html`<button class="btn ghost" data-delete>${ic('trash')}</button>` : ''}
      </div>
    </div>
    <div class="grid g-main">
      <div class="stack">
        <div class="card"><div class="card-head"><h3>${ic('pin')} Locations</h3><div class="actions"><button class="btn sm" data-add-loc>${ic('plus')}Add location</button></div></div>
          <div class="card-body flush">${locations.length ? html`<div class="table-wrap"><table class="tbl responsive">
            <thead><tr><th>Location</th><th>Address</th><th>On-site contact</th><th></th></tr></thead>
            <tbody>${locations.map((l) => html`<tr>
              <td class="title-cell"><b>${l.name}</b>${l.notes ? html`<small>${l.notes}</small>` : ''}</td>
              <td data-l="Address">${[l.address, l.city].filter(Boolean).join(', ') || '—'}</td>
              <td data-l="Contact">${l.contact_name || '—'}<div class="small muted">${l.contact_phone || ''}</div></td>
              <td class="nowrap" style="text-align:right"><button class="icon-btn" data-edit-loc="${l.id}" title="Edit">${ic('edit')}</button>
                <button class="icon-btn" data-del-loc="${l.id}" title="Delete">${ic('trash')}</button></td></tr>`)}</tbody></table></div>`
            : empty('No locations yet — add the sites you service for this customer', 'pin')}</div></div>
        <div class="card"><div class="card-head"><h3>${ic('clipboard')} Open work orders</h3></div>
          <div class="card-body flush">${workOrders.length ? workOrders.map((w) => html`<a class="list-row" href="${href('/work-orders/' + w.id)}">
            <div class="lr-main"><b>${w.title}</b><small>${w.location_name || ''} · ${w.technician_name || 'Unassigned'}</small></div>
            ${statusChip(w.status)}</a>`) : empty('No open work orders', 'check')}</div></div>
        <div class="card"><div class="card-head"><h3>${ic('cpu')} Equipment</h3><div class="actions"><a class="btn sm" href="${href('/equipment?customer_id=' + c.id)}">View all</a></div></div>
          <div class="card-body flush">${equipment.length ? equipment.slice(0, 12).map((e) => html`<a class="list-row" href="${href('/equipment/' + e.id)}">
            <div class="lr-main"><b>${e.name}</b><small><span class="mono">${e.asset_tag}</span> · ${e.location_name || '—'}</small></div>
            <span class="small muted">${e.next_pm ? 'PM ' + fmtDate(e.next_pm) : ''}</span></a>`) : empty('No equipment registered', 'cpu')}</div></div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-head"><h3>Account</h3></div><div class="card-body"><dl class="dl">
          <dt>Contact</dt><dd>${c.contact_name || '—'}</dd><dt>Phone</dt><dd>${c.phone || '—'}</dd>
          <dt>Email</dt><dd>${c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : '—'}</dd>
          <dt>Address</dt><dd>${c.address || '—'}</dd>${c.notes ? html`<dt>Notes</dt><dd style="white-space:pre-wrap">${c.notes}</dd>` : ''}
          <dt>Since</dt><dd>${fmtDate(c.created_at)}</dd></dl></div></div>
        <div class="card"><div class="card-head"><h3>${ic('user')} Portal users</h3><div class="actions"><a class="btn sm" href="${href('/users?new=customer&customer_id=' + c.id)}">${ic('plus')}Invite</a></div></div>
          <div class="card-body flush">${users.length ? users.map((x) => html`<div class="list-row"><div class="lr-main"><b>${x.name}</b><small>${x.email}</small></div>
            ${x.active ? '' : html`<span class="tag">Inactive</span>`}</div>`) : empty('No portal logins. Customers with a login can submit and track their own requests.', 'user')}</div></div>
      </div>
    </div>`);
  wireLinks(el);

  $('[data-edit]', el).addEventListener('click', async () => {
    const r = await modal({ title: 'Edit customer', wide: true, body: customerForm(c), onSubmit: (d) => api('customers.save', { ...d, id: c.id }) });
    if (r) { toast('Customer saved'); reload(); }
  });
  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!await confirmDialog('Delete customer', `Delete ${c.name} with all its locations? Work orders and equipment stay but lose the customer link.`, 'Delete')) return;
    try { await api('customers.delete', { id: c.id }); toast('Customer deleted'); navigate('/customers', { replace: true }); } catch (e) { toastError(e); }
  });
  const editLoc = async (l = {}) => {
    const r = await modal({ title: l.id ? 'Edit location' : 'Add location', wide: true, body: locationForm(l), onSubmit: (d) => api('locations.save', { ...d, id: l.id, customer_id: c.id }) });
    if (r) { toast('Location saved'); reload(); }
  };
  $('[data-add-loc]', el).addEventListener('click', () => editLoc());
  $$('[data-edit-loc]', el).forEach((b) => b.addEventListener('click', () => editLoc(locations.find((l) => l.id === Number(b.dataset.editLoc)))));
  $$('[data-del-loc]', el).forEach((b) => b.addEventListener('click', async () => {
    const l = locations.find((x) => x.id === Number(b.dataset.delLoc));
    if (!await confirmDialog('Delete location', `Delete “${l.name}”?`, 'Delete')) return;
    try { await api('locations.delete', { id: l.id }); toast('Location deleted'); reload(); } catch (e) { toastError(e); }
  }));
}
