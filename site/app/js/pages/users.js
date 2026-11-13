import { api } from '../api.js';
import {
  html, ic, $, $$, mount, field, input, select, modal, toast, empty, ROLE_LABEL, fmtDateTime, role, initials,
} from '../ui.js';

export async function users(el, _p, ctx) {
  const me = ctx.user;
  const [{ users: all }, { customers }, { technicians }] = await Promise.all([
    api('users.list'), api('customers.list'), api('technicians.list'),
  ]);
  if (!ctx.alive()) return;
  const isAdmin = role() === 'admin';
  const roles = Object.entries(ROLE_LABEL).filter(([r]) => isAdmin || ['technician', 'customer'].includes(r));
  const canManage = (x) => isAdmin || ['technician', 'customer'].includes(x.role);
  const unlinkedTechs = technicians.filter((t) => !t.user_id);
  let filter = '';

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Organisation</div><h1>Users & roles</h1><div class="muted">Logins and what each role can do</div></div>
      <div class="actions"><button class="btn primary" data-new>${ic('plus')}New user</button></div>
    </div>
    <div class="tabs">${[['', 'All'], ...Object.entries(ROLE_LABEL)].map(([v, l]) => html`<button data-tab="${v}" class="${v === '' ? 'active' : ''}">${l}${v ? html` <span class="muted">${all.filter((x) => x.role === v).length}</span>` : ''}</button>`)}</div>
    <div class="card"><div data-results></div></div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h3>${ic('shield')} Role permissions</h3></div><div class="card-body flush"><div class="table-wrap"><table class="tbl">
      <thead><tr><th>Capability</th><th>Administrator</th><th>Manager</th><th>Technician</th><th>Customer</th></tr></thead>
      <tbody>${[
        ['Submit work order requests', 1, 1, 1, 1],
        ['See work orders', 'All', 'All', 'Assigned to them', 'Own company'],
        ['Assign technicians, set deadlines', 1, 1, 0, 0],
        ['Update status, log work, upload photos', 1, 1, 'Own jobs', 'Comment & upload'],
        ['Live status board & schedule', 1, 1, 'Own jobs', 0],
        ['Equipment register', 'Manage', 'Manage', 'View, set status', 'View own'],
        ['Preventive maintenance plans', 'Manage', 'Manage', 'Complete own', 'View own'],
        ['Customers & locations', 'Manage', 'Manage', 0, 0],
        ['Reports', 'All', 'All', 0, 'Own company'],
        ['User accounts', 'All roles', 'Technicians & customers', 0, 0],
        ['Delete records, load demo data', 1, 0, 0, 0],
      ].map(([cap, ...cells]) => html`<tr><td>${cap}</td>${cells.map((v) => html`<td>${v === 1 ? html`<span style="color:var(--ok)">${ic('check')}</span>` : v === 0 ? html`<span class="muted">—</span>` : html`<span class="small">${v}</span>`}</td>`)}</tr>`)}</tbody></table></div></div></div>`);

  const render = () => {
    const rows = all.filter((x) => !filter || x.role === filter);
    const box = $('[data-results]', el);
    if (!rows.length) return mount(box, empty('No users', 'users'));
    mount(box, html`<div class="table-wrap"><table class="tbl responsive">
      <thead><tr><th>User</th><th>Role</th><th>Linked to</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows.map((x) => html`<tr style="${x.active ? '' : 'opacity:.55'}">
        <td class="title-cell"><div class="row" style="gap:10px"><span class="avatar">${initials(x.name)}</span><div><b>${x.name}</b><small>${x.email}</small></div></div></td>
        <td data-l="Role"><span class="tag">${ROLE_LABEL[x.role]}</span></td>
        <td data-l="Linked to">${x.role === 'customer' ? (x.customer_name || '—') : x.role === 'technician' ? 'Technician profile' : '—'}</td>
        <td data-l="Last sign-in" class="nowrap small">${x.last_login_at ? fmtDateTime(x.last_login_at) : 'Never'}</td>
        <td data-l="Status">${x.active ? html`<span style="color:var(--ok);font-weight:600">Active</span>` : 'Inactive'}</td>
        <td class="nowrap" style="text-align:right">${canManage(x) ? html`
          <button class="btn sm" data-edit="${x.id}">${ic('edit')}Edit</button>
          <button class="btn sm" data-reset="${x.id}">${ic('key')}Password</button>` : ''}</td></tr>`)}</tbody></table></div>`);
    $$('[data-edit]', box).forEach((b) => b.addEventListener('click', () => edit(all.find((x) => x.id === Number(b.dataset.edit)))));
    $$('[data-reset]', box).forEach((b) => b.addEventListener('click', () => reset(all.find((x) => x.id === Number(b.dataset.reset)))));
  };

  const reload = async () => { const r = await api('users.list'); all.splice(0, all.length, ...r.users); render(); };
  const roleFields = (form) => {
    const sync = () => {
      const r = form.role.value;
      $('[data-for=customer]', form).hidden = r !== 'customer';
      const tf = $('[data-for=technician]', form);
      if (tf) tf.hidden = r !== 'technician';
      form.customer_id.required = r === 'customer';
    };
    form.role.addEventListener('change', sync);
    sync();
  };

  const create = async (pre = {}) => {
    const r = await modal({
      title: 'New user', wide: true, submitLabel: 'Create user',
      body: html`<div class="form-grid">
        ${field('Full name', input('name', '', 'required maxlength="120"'), { required: true })}
        ${field('Email (login)', input('email', '', 'type="email" required'), { required: true })}
        ${field('Role', select('role', roles, pre.role || 'technician', { attrs: 'required' }), { required: true })}
        ${field('Phone', input('phone', '', 'type="tel"'))}
        <div class="full" data-for="customer">${field('Customer company', select('customer_id', customers.map((c) => [c.id, c.name]), pre.customer_id, { empty: 'Select…' }), { required: true, hint: 'The user will only see this customer’s data.' })}</div>
        <div class="full" data-for="technician">${field('Technician profile', select('technician_id', unlinkedTechs.map((t) => [t.id, t.name]), '', { empty: 'Create a new technician profile' }), { hint: 'Link an existing profile without a login, or create a new one.' })}</div>
        ${field('Initial password', input('password', '', 'type="text" required minlength="8" autocomplete="off"'), { required: true, full: true, hint: 'At least 8 characters with letters and numbers. Share it securely; the user can change it under My account.' })}
      </div>`,
      onOpen: roleFields,
      onSubmit: (d) => api('users.create', d),
    });
    if (r) { toast('User created'); reload(); }
  };

  const edit = async (x) => {
    const r = await modal({
      title: `Edit ${x.name}`, wide: true,
      body: html`<div class="form-grid">
        ${field('Full name', input('name', x.name, 'required maxlength="120"'), { required: true })}
        ${field('Email (login)', input('email', x.email, 'type="email" required'), { required: true })}
        ${field('Role', select('role', roles, x.role, { attrs: x.id === me.id ? 'disabled' : '' }), { hint: 'Changing role or deactivating signs the user out.' })}
        ${field('Phone', input('phone', x.phone))}
        <div class="full" data-for="customer">${field('Customer company', select('customer_id', customers.map((c) => [c.id, c.name]), x.customer_id, { empty: 'Select…' }), { required: true })}</div>
        <label class="check full"><input type="checkbox" name="active" ${x.active ? 'checked' : ''} ${x.id === me.id ? 'disabled' : ''}> Account active (can sign in)</label>
      </div>`,
      onOpen: roleFields,
      onSubmit: (d) => api('users.update', { ...d, id: x.id, role: d.role || x.role, active: x.id === me.id ? true : d.active }),
    });
    if (r) { toast('User saved'); reload(); }
  };

  const reset = async (x) => {
    const r = await modal({
      title: `Reset password — ${x.name}`, submitLabel: 'Set password',
      body: html`<div class="form-grid">${field('New password', input('password', '', 'type="text" required minlength="8" autocomplete="off"'), { required: true, full: true, hint: 'The user is signed out of all devices.' })}</div>`,
      onSubmit: (d) => api('users.resetPassword', { id: x.id, password: d.password }),
    });
    if (r) toast('Password reset');
  };

  $$('[data-tab]', el).forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]', el).forEach((t) => t.classList.toggle('active', t === b));
    filter = b.dataset.tab; render();
  }));
  $('[data-new]', el).addEventListener('click', () => create());
  render();
  if (ctx.query.new) {
    history.replaceState({}, '', '/app/users');
    create({ role: ctx.query.new, customer_id: ctx.query.customer_id ? Number(ctx.query.customer_id) : null });
  }
}
