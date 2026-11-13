import { api, session } from './api.js';
import {
  html, raw, ic, $, $$, mount, navigate, href, BASE, ROLE_LABEL, initials, toast, toastError, relTime, fmtDate, formData,
} from './ui.js';

const ALL = ['admin', 'manager', 'technician', 'customer'];
const STAFF = ['admin', 'manager'];
const FIELD = ['admin', 'manager', 'technician'];

// [pattern, module, export, roles, nav key]
const ROUTES = [
  ['/', 'dashboard', 'dashboard', ALL, 'dashboard'],
  ['/work-orders', 'workorders', 'list', ALL, 'work-orders'],
  ['/work-orders/new', 'workorders', 'create', ALL, 'work-orders'],
  ['/work-orders/:id', 'workorder', 'detail', ALL, 'work-orders'],
  ['/work-orders/:id/report', 'workorder', 'report', ALL, 'work-orders'],
  ['/board', 'board', 'board', FIELD, 'board'],
  ['/technicians', 'technicians', 'list', FIELD, 'technicians'],
  ['/technicians/:id', 'technicians', 'detail', FIELD, 'technicians'],
  ['/schedule', 'schedule', 'schedule', FIELD, 'schedule'],
  ['/equipment', 'equipment', 'list', ALL, 'equipment'],
  ['/equipment/:id', 'equipment', 'detail', ALL, 'equipment'],
  ['/maintenance', 'maintenance', 'list', ALL, 'maintenance'],
  ['/maintenance/:id', 'maintenance', 'detail', ALL, 'maintenance'],
  ['/maintenance/completions/:id', 'maintenance', 'completionReport', ALL, 'maintenance'],
  ['/photos', 'photos', 'photos', ALL, 'photos'],
  ['/customers', 'customers', 'list', STAFF, 'customers'],
  ['/customers/:id', 'customers', 'detail', STAFF, 'customers'],
  ['/reports', 'reports', 'reports', ['admin', 'manager', 'customer'], 'reports'],
  ['/users', 'users', 'users', STAFF, 'users'],
  ['/account', 'account', 'account', ALL, 'account'],
];

const NAV = [
  ['Operations'],
  ['dashboard', 'Dashboard', 'dashboard', '/', ALL],
  ['work-orders', 'Work Orders', 'clipboard', '/work-orders', ALL],
  ['board', 'Live Board', 'kanban', '/board', FIELD],
  ['schedule', 'Schedule', 'calendar', '/schedule', FIELD],
  ['Assets'],
  ['equipment', 'Equipment', 'cpu', '/equipment', ALL],
  ['maintenance', 'Preventive Maint.', 'repeat', '/maintenance', ALL],
  ['photos', 'Photos & Docs', 'camera', '/photos', ALL],
  ['Organisation'],
  ['technicians', 'Technicians', 'wrench', '/technicians', FIELD],
  ['customers', 'Customers', 'building', '/customers', STAFF],
  ['reports', 'Reports', 'chart', '/reports', ['admin', 'manager', 'customer']],
  ['users', 'Users & Roles', 'shield', '/users', STAFF],
];

const app = document.getElementById('app');
let cleanup = null;
let shellBuilt = false;

function match(path) {
  const parts = path.split('/').filter(Boolean);
  for (const r of ROUTES) {
    const pp = r[0].split('/').filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) {
        if (!/^\d+$/.test(parts[i])) { ok = false; break; }
        params[pp[i].slice(1)] = Number(parts[i]);
      } else if (pp[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

/* ---------- Auth screens ---------- */
function authArt() {
  return html`<div class="auth-art">
    <div class="brand-mark"><div class="brand-logo">M</div><div><div class="brand-name">MITROX</div><div class="brand-sub">FACILITY ERP</div></div></div>
    <h1>Every asset.<br>Every job.<br><em>On schedule.</em></h1>
    <p>Work orders, technicians, equipment and preventive maintenance in one control room — for your team and your customers.</p>
    <div class="modules">${['Work orders', 'Live board', 'Technicians', 'Equipment', 'Preventive maint.', 'Photo docs', 'Reports', 'Role access'].map((m) => html`<span>${m}</span>`)}</div>
  </div>`;
}

async function renderAuth() {
  shellBuilt = false;
  document.title = 'Sign in · MITROX Facility ERP';
  mount(app, html`<div class="auth">${authArt()}<div class="auth-form"><div class="loading"><div><div class="spinner"></div></div></div></div></div>`);
  let needsSetup = false;
  try { needsSetup = (await api('auth.status')).needsSetup; } catch (e) { toastError(e); }
  const box = $('.auth-form', app);
  if (needsSetup) {
    mount(box, html`<form novalidate>
      <div><div class="crumbs">First-time setup</div><h2>Create administrator</h2>
        <p class="muted" style="margin:6px 0 0">This account will have full access. You can add managers, technicians and customers afterwards.</p></div>
      <div class="form-error hidden"></div>
      <label class="field"><span>Full name</span><input name="name" required autocomplete="name"></label>
      <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email"></label>
      <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="new-password" minlength="8">
        <small class="hint">At least 8 characters with letters and numbers.</small></label>
      <button class="btn primary" type="submit" style="justify-content:center;padding:11px">Create account ${ic('arrowRight')}</button>
    </form>`);
  } else {
    mount(box, html`<form novalidate>
      <div><div class="crumbs">Secure access</div><h2>Sign in</h2></div>
      <div class="form-error hidden"></div>
      <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="username"></label>
      <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn primary" type="submit" style="justify-content:center;padding:11px">Sign in ${ic('arrowRight')}</button>
      <p class="small muted" style="margin:0">Accounts are created by your administrator. Forgot your password? Ask an administrator or manager to reset it.</p>
    </form>`);
  }
  const form = $('form', box);
  $('input', form).focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-error', form);
    err.classList.add('hidden');
    const btn = $('[type=submit]', form);
    btn.disabled = true;
    try {
      const r = await api(needsSetup ? 'auth.setup' : 'auth.login', formData(form));
      session.set(r.token, r.user);
      route();
    } catch (ex) {
      err.textContent = ex.message; err.classList.remove('hidden'); btn.disabled = false;
    }
  });
}

/* ---------- Shell ---------- */
function buildShell() {
  const u = session.user;
  mount(app, html`<div class="shell">
    <aside class="sidebar">
      <div class="brand"><a class="brand-mark" href="${href('/')}" data-nav><div class="brand-logo">M</div>
        <div><div class="brand-name">MITROX</div><div class="brand-sub">FACILITY ERP</div></div></a></div>
      <div class="hazard"></div>
      <nav class="nav">
        ${(() => {
          const out = [];
          let pendingLabel = null;
          for (const n of NAV) {
            if (n.length === 1) { pendingLabel = n[0]; continue; }
            if (!n[4].includes(u.role)) continue;
            if (pendingLabel) { out.push(html`<div class="nav-label">${pendingLabel}</div>`); pendingLabel = null; }
            out.push(html`<a href="${href(n[3])}" data-nav data-key="${n[0]}">${ic(n[2])}<span>${n[1]}</span><span class="count hidden"></span></a>`);
          }
          return out;
        })()}
      </nav>
      <div class="sidebar-foot">
        <a href="${href('/account')}" data-nav class="avatar" style="text-decoration:none" title="My account">${initials(u.name)}</a>
        <div class="who"><b>${u.name}</b><span class="role-tag">${ROLE_LABEL[u.role]}${u.customer_name ? ' · ' + u.customer_name : ''}</span></div>
        <button class="icon-btn" data-logout title="Sign out" aria-label="Sign out">${ic('logout')}</button>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn menu-toggle" aria-label="Menu">${ic('menu')}</button>
        <div class="crumbs" data-crumbs></div>
        <form class="top-search" role="search">${ic('search')}<input name="q" placeholder="Search work orders…" aria-label="Search work orders"></form>
        <div style="position:relative">
          <button class="icon-btn" data-bell aria-label="Notifications">${ic('bell')}<span class="bell-dot hidden"></span></button>
          <div class="dropdown hidden" data-notes></div>
        </div>
        <a class="btn signal sm" href="${href('/work-orders/new')}" data-nav>${ic('plus')}<span class="hide-sm">New request</span></a>
      </header>
      <main class="content" id="page"></main>
    </div>
  </div>`);
  shellBuilt = true;

  $('[data-logout]').addEventListener('click', () => { session.clear(); navigate('/', { replace: true }); });
  $('.menu-toggle').addEventListener('click', () => $('.sidebar').classList.toggle('open'));
  $('.top-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    navigate(`/work-orders${q ? '?search=' + encodeURIComponent(q) : ''}`);
  });
  const notes = $('[data-notes]');
  $('[data-bell]').addEventListener('click', (e) => {
    e.stopPropagation();
    notes.classList.toggle('hidden');
    if (!notes.classList.contains('hidden')) loadNotifications(true);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('[data-notes]')) notes.classList.add('hidden'); });
  loadNotifications(false);
}

let notesAt = 0;
async function loadNotifications(render) {
  try {
    const { items } = await api('notifications.list');
    notesAt = Date.now();
    const dot = $('.bell-dot');
    if (!dot) return;
    dot.textContent = items.length > 9 ? '9+' : items.length;
    dot.classList.toggle('hidden', !items.length);
    if (!render) return;
    const iconFor = { pm_overdue: 'repeat', pm_due: 'repeat', wo_overdue: 'clock', wo_emergency: 'alert', wo_new: 'clipboard' };
    const colorFor = { pm_overdue: 'var(--bad)', wo_overdue: 'var(--bad)', wo_emergency: 'var(--bad)', pm_due: 'var(--warn)', wo_new: 'var(--st-new)' };
    mount($('[data-notes]'), html`<div class="dd-head">Reminders & alerts</div>
      ${items.length ? items.map((n) => html`<a href="${href(n.ref === 'pm' ? `/maintenance/${n.id}` : `/work-orders/${n.id}`)}" data-nav>
        <span style="color:${raw(colorFor[n.type] || 'var(--ink-3)')}">${ic(iconFor[n.type] || 'bell')}</span>
        <span style="flex:1"><span style="display:block">${n.text}</span>${n.date ? html`<span class="small muted">${n.ref === 'pm' ? 'Due ' + fmtDate(n.date) : 'Deadline ' + relTime(n.date)}</span>` : ''}</span>
      </a>`) : html`<div class="empty small" style="padding:26px">${ic('check')}<div>All clear — nothing needs attention.</div></div>`}`);
  } catch { /* non-critical */ }
}

function setActiveNav(key) {
  $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.key === key));
  $('.sidebar')?.classList.remove('open');
}

/* ---------- Router ---------- */
async function route() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  if (!session.token || !session.user) return renderAuth();
  let path = location.pathname.replace(/\/+$/, '');
  if (!path.startsWith(BASE)) { history.replaceState({}, '', BASE + '/'); path = BASE; }
  const sub = path.slice(BASE.length) || '/';
  const u = session.user;
  if (!shellBuilt) buildShell();
  if (Date.now() - notesAt > 60000) loadNotifications(false);
  const page = $('#page');
  const m = match(sub);
  if (!m) {
    setActiveNav('');
    mount(page, html`<div class="empty" style="padding:80px 0">${ic('alert')}<div><b>Page not found</b></div><a class="btn" href="${href('/')}" data-nav>Back to dashboard</a></div>`);
    return;
  }
  const [, mod, fn, roles, key] = m.route;
  setActiveNav(key);
  if (!roles.includes(u.role)) {
    mount(page, html`<div class="empty" style="padding:80px 0">${ic('shield')}<div><b>No access</b><br>Your role (${ROLE_LABEL[u.role]}) cannot open this page.</div></div>`);
    return;
  }
  mount(page, html`<div class="loading"><div><div class="spinner"></div>Loading</div></div>`);
  window.scrollTo(0, 0);
  const token = Symbol('nav');
  route.current = token;
  try {
    const module = await import(`./pages/${mod}.js`);
    if (route.current !== token) return;
    const query = Object.fromEntries(new URLSearchParams(location.search));
    const ctx = {
      user: u, query,
      setCrumbs: (t) => { const c = $('[data-crumbs]'); if (c) c.textContent = t; document.title = `${t.split(' / ').pop()} · MITROX`; },
      alive: () => route.current === token,
      refreshNotifications: () => loadNotifications(false),
    };
    ctx.setCrumbs(NAV.find((n) => n[0] === key)?.[1] || 'MITROX');
    const c = await module[fn](page, m.params, ctx);
    if (typeof c === 'function') { if (route.current === token) cleanup = c; else c(); }
  } catch (e) {
    if (route.current !== token) return;
    if (e.status === 401) return;
    console.error(e);
    mount(page, html`<div class="empty" style="padding:80px 0">${ic('alert')}<div><b>${e.status === 404 ? 'Not found' : e.status === 403 ? 'No access' : 'Something went wrong'}</b><br>${e.message}</div>
      <button class="btn" onclick="history.back()">Go back</button></div>`);
  }
}

// Client-side navigation for in-app links.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  e.preventDefault();
  if (url.pathname + url.search === location.pathname + location.search) return route();
  history.pushState({}, '', url.pathname + url.search);
  route();
});
window.addEventListener('popstate', route);
window.addEventListener('route', route);
window.addEventListener('auth:expired', () => { toast('Your session has expired. Please sign in again.', 'error'); shellBuilt = false; route(); });

// Refresh the cached user (role / name may have changed since last visit).
if (session.token) {
  api('auth.me').then((r) => {
    const before = JSON.stringify(session.user);
    session.set(null, r.user);
    if (before !== JSON.stringify(r.user)) { shellBuilt = false; route(); }
  }).catch(() => {});
}
route();

export { route };
