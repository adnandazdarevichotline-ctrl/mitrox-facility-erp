import { api, session } from '../api.js';
import { html, ic, $, mount, field, input, formData, toast, toastError, confirmDialog, ROLE_LABEL, fmtDateTime, navigate } from '../ui.js';

export async function account(el, _p, ctx) {
  const u = ctx.user;
  mount(el, html`
    <div class="page-head"><div><div class="eyebrow">${ROLE_LABEL[u.role]}</div><h1>My account</h1><div class="muted">${u.email}</div></div></div>
    <div class="grid g-2">
      <form class="card" data-profile><div class="card-head"><h3>${ic('user')} Profile</h3></div><div class="card-body">
        <div class="form-grid">
          ${field('Full name', input('name', u.name, 'required maxlength="120"'), { required: true, full: true })}
          ${field('Phone', input('phone', u.phone, 'type="tel"'), { full: true })}
          ${field('Email', input('email', u.email, 'disabled'), { full: true, hint: 'Ask an administrator to change your login email.' })}
        </div>
        <div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn primary">Save profile</button></div></div></form>

      <form class="card" data-password><div class="card-head"><h3>${ic('key')} Change password</h3></div><div class="card-body">
        <div class="form-grid">
          ${field('Current password', input('current', '', 'type="password" required autocomplete="current-password"'), { required: true, full: true })}
          ${field('New password', input('password', '', 'type="password" required minlength="8" autocomplete="new-password"'), { required: true, full: true, hint: 'At least 8 characters with letters and numbers.' })}
          ${field('Repeat new password', input('password2', '', 'type="password" required autocomplete="new-password"'), { required: true, full: true })}
        </div>
        <div class="form-error" data-pw-error></div>
        <div class="row" style="margin-top:14px"><span class="small muted">Other devices are signed out.</span><span class="spacer"></span><button class="btn primary">Update password</button></div></div></form>

      <div class="card"><div class="card-head"><h3>${ic('shield')} Security</h3></div><div class="card-body">
        <p class="muted" style="margin-top:0">Lost a device or shared your password? Signing out everywhere invalidates every active session, including this one.</p>
        ${u.last_login_at ? html`<p class="small muted">Last sign-in: ${fmtDateTime(u.last_login_at)}</p>` : ''}
        <button class="btn danger" data-logout-all>${ic('logout')}Sign out everywhere</button></div></div>

      ${u.role === 'admin' ? html`<div class="card"><div class="card-head"><h3>${ic('package')} Demo data</h3></div><div class="card-body">
        <p class="muted" style="margin-top:0">Loads sample customers, locations, technicians, equipment, maintenance plans and work orders so you can explore every module. Only works on an empty system.</p>
        <button class="btn" data-seed>${ic('play')}Load demo data</button></div></div>` : ''}
    </div>`);

  $('[data-profile]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const { user } = await api('auth.updateProfile', formData(e.target));
      session.set(session.token, user);
      ctx.user = user;
      toast('Profile saved');
    } catch (ex) { toastError(ex); }
  });
  $('[data-password]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const err = $('[data-pw-error]', el);
    err.textContent = '';
    if (d.password !== d.password2) { err.textContent = 'The new passwords do not match'; return; }
    try {
      const { token } = await api('auth.changePassword', { current: d.current, password: d.password });
      session.set(token, session.user);
      e.target.reset();
      toast('Password updated');
    } catch (ex) { err.textContent = ex.message; }
  });
  $('[data-logout-all]', el).addEventListener('click', async () => {
    if (!await confirmDialog('Sign out everywhere', 'All sessions on all devices will end, including this one.', 'Sign out')) return;
    try { await api('auth.logoutAll'); } catch (ex) { return toastError(ex); }
    session.clear();
    location.href = '/app/';
  });
  $('[data-seed]', el)?.addEventListener('click', async () => {
    if (!await confirmDialog('Load demo data', 'Add sample records to this system?', 'Load', false)) return;
    try { await api('admin.seedDemo'); toast('Demo data loaded'); navigate('/'); } catch (ex) { toastError(ex); }
  });
}
