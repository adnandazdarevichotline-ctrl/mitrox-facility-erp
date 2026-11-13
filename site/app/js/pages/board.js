import { api } from '../api.js';
import {
  html, ic, $, $$, mount, href, navigate, woNo, STATUSES, STATUS_COLOR, STATUS_LABEL, PRIORITIES, PRIORITY_LABEL, select, formData,
  toast, toastError, fmtDateTime, isStaff, modal, field, textarea, input,
} from '../ui.js';

const TECH_TARGETS = ['assigned', 'in_progress', 'waiting_parts', 'completed'];

export async function board(el, _p, ctx) {
  const staff = isStaff();
  const u = ctx.user;
  const filters = { priority: '', technician_id: '', customer_id: '', search: '' };
  const [techs, customers] = await Promise.all([
    staff ? api('technicians.options').then((r) => r.technicians) : [],
    staff ? api('customers.list').then((r) => r.customers) : [],
  ]);
  if (!ctx.alive()) return;

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 03</div><h1>Live status board</h1>
        <div class="row" style="gap:14px"><span class="live-dot">Live</span><span class="small muted" data-updated></span></div></div>
      <div class="actions"><button class="btn" data-refresh>${ic('refresh')}Refresh</button>
        <a class="btn primary" href="${href('/work-orders/new')}">${ic('plus')}New work order</a></div>
    </div>
    <form class="toolbar" data-filters>
      <input class="input grow" name="search" placeholder="Filter by title, customer or #number">
      ${select('priority', PRIORITIES, '', { empty: 'Any priority', attrs: 'class="input"' })}
      ${staff ? select('technician_id', techs.map((t) => [t.id, t.name]), '', { empty: 'All technicians', attrs: 'class="input"' }) : ''}
      ${staff ? select('customer_id', customers.map((c) => [c.id, c.name]), '', { empty: 'All customers', attrs: 'class="input"' }) : ''}
      <span class="small muted">${u.role === 'technician' ? 'Drag your jobs between columns to update their status.' : 'Drag cards between columns to change status.'}</span>
    </form>
    <div class="board" data-board></div>`);

  let all = [];
  const render = () => {
    const s = filters.search.trim().toLowerCase();
    const list = all.filter((w) => (!filters.priority || w.priority === filters.priority)
      && (!filters.technician_id || String(w.technician_id) === filters.technician_id)
      && (!filters.customer_id || String(w.customer_id) === filters.customer_id)
      && (!s || `${w.title} ${w.customer_name || ''} ${w.location_name || ''} ${w.id} ${woNo(w.id)}`.toLowerCase().includes(s)));
    const by = Object.fromEntries(STATUSES.map(([k]) => [k, []]));
    list.forEach((w) => by[w.status]?.push(w));
    mount($('[data-board]', el), html`${STATUSES.map(([k, label]) => html`<section class="col" data-col="${k}">
      <div class="col-head"><span class="stripe" style="background:${STATUS_COLOR[k]}"></span><h4>${label}</h4><span class="n">${by[k].length}</span></div>
      <div class="col-body" data-drop="${k}">
        ${by[k].map((w) => {
          const overdue = w.due_date && new Date(w.due_date) < new Date() && !['completed', 'cancelled'].includes(w.status);
          return html`<a class="wo-card p-${w.priority}" href="${href('/work-orders/' + w.id)}" draggable="true" data-id="${w.id}" data-status="${w.status}">
            <div class="wo-no"><span>${woNo(w.id)}</span><span style="color:${w.priority === 'emergency' ? 'var(--bad)' : 'inherit'}">${PRIORITY_LABEL[w.priority]}</span></div>
            <div class="wo-title">${w.title}</div>
            <div class="wo-meta">
              ${w.customer_name ? html`<span>${ic('building')}${w.customer_name}${w.location_name ? ' · ' + w.location_name : ''}</span>` : ''}
              <span>${ic('user')}${w.technician_name || 'Unassigned'}</span>
              ${w.due_date ? html`<span class="${overdue ? 'due-overdue' : ''}">${ic('clock')}${overdue ? 'Overdue · ' : 'Due '}${fmtDateTime(w.due_date)}</span>` : ''}
              ${w.attachment_count ? html`<span>${ic('image')}${w.attachment_count} file${w.attachment_count > 1 ? 's' : ''}</span>` : ''}
            </div></a>`;
        })}
      </div></section>`)}`);
    wireDnD();
  };

  const load = async () => {
    try {
      all = (await api('workorders.list', { board: 1, limit: 600 })).workOrders;
      if (!ctx.alive()) return;
      $('[data-updated]', el).textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · auto-refresh 30s`;
      if (!dragging) render();
    } catch (e) { toastError(e); }
  };

  let dragging = null;
  const allowed = (from, to) => {
    if (from === to) return false;
    if (staff) return true;
    if (u.role === 'technician') return TECH_TARGETS.includes(to) && !['completed', 'cancelled'].includes(from);
    return false;
  };
  function wireDnD() {
    $$('.wo-card', el).forEach((c) => {
      c.addEventListener('dragstart', (e) => {
        dragging = { id: Number(c.dataset.id), from: c.dataset.status };
        c.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', c.dataset.id);
      });
      c.addEventListener('dragend', () => { c.classList.remove('dragging'); dragging = null; $$('.col-body', el).forEach((b) => b.classList.remove('drop')); });
    });
    $$('[data-drop]', el).forEach((zone) => {
      zone.addEventListener('dragover', (e) => {
        if (!dragging || !allowed(dragging.from, zone.dataset.drop)) return;
        e.preventDefault(); zone.classList.add('drop');
      });
      zone.addEventListener('dragleave', () => zone.classList.remove('drop'));
      zone.addEventListener('drop', async (e) => {
        e.preventDefault();
        zone.classList.remove('drop');
        if (!dragging) return;
        const { id, from } = dragging;
        const to = zone.dataset.drop;
        dragging = null;
        if (!allowed(from, to)) return;
        await move(id, from, to);
      });
    });
  }

  async function move(id, from, to) {
    const w = all.find((x) => x.id === id);
    let extra = {};
    if (to === 'completed') {
      const r = await modal({
        title: `Complete ${woNo(id)}`, submitLabel: 'Mark completed', wide: true,
        body: html`<div class="form-grid">
          ${field('Resolution / work performed', textarea('resolution', w.resolution || '', 'rows="4" required'), { full: true, required: true })}
          ${field('Labor hours', input('labor_hours', w.labor_hours ?? '', 'type="number" step="0.25" min="0"'))}
          ${field('Parts used', textarea('parts_used', w.parts_used || '', 'rows="2"'))}</div>`,
        onSubmit: (d) => d,
      });
      if (!r) return;
      extra = r;
    }
    if (to === 'assigned' && !w.technician_id) {
      toast('Assign a technician first — open the work order to assign', 'error');
      return navigate(`/work-orders/${id}`);
    }
    // Optimistic move, rolled back on failure.
    w.status = to;
    render();
    try {
      await api('workorders.setStatus', { id, status: to, ...extra });
      toast(`${woNo(id)} → ${STATUS_LABEL[to]}`);
    } catch (e) {
      w.status = from; render(); toastError(e);
    }
    load();
  }

  const form = $('[data-filters]', el);
  form.addEventListener('input', () => { Object.assign(filters, formData(form)); render(); });
  form.addEventListener('submit', (e) => e.preventDefault());
  $('[data-refresh]', el).addEventListener('click', load);
  await load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 30000);
  return () => clearInterval(timer);
}

