import { api } from '../api.js';
import { html, ic, $, mount, href, woNo, availTag, isStaff, select, STATUS_LABEL, empty } from '../ui.js';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const startOfWeek = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export async function schedule(el, _p, ctx) {
  const staff = isStaff();
  let week = startOfWeek(ctx.query.week ? new Date(ctx.query.week + 'T00:00:00') : new Date());
  let techFilter = '';
  const options = staff ? (await api('technicians.options')).technicians : [];
  if (!ctx.alive()) return;

  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 02 · Technicians</div><h1>Schedule</h1><div class="muted" data-range></div></div>
      <div class="actions">
        ${staff ? select('tech', options.map((t) => [t.id, t.name]), '', { empty: 'All technicians', attrs: 'class="input" data-tech style="padding:7px 10px;border:1px solid var(--line-2);border-radius:var(--radius)"' }) : ''}
        <button class="btn" data-prev aria-label="Previous week">${ic('chevLeft')}</button>
        <button class="btn" data-today>This week</button>
        <button class="btn" data-next aria-label="Next week">${ic('chevRight')}</button>
      </div>
    </div>
    <div class="row small muted" style="margin-bottom:10px;gap:16px">
      <span class="row" style="gap:6px"><span class="ev" style="width:14px;height:12px;padding:0"></span>Scheduled job</span>
      <span class="row" style="gap:6px"><span class="ev due" style="width:14px;height:12px;padding:0"></span>Job deadline</span>
      <span class="row" style="gap:6px"><span class="ev pm" style="width:14px;height:12px;padding:0"></span>Preventive maintenance due</span>
      <span class="row" style="gap:6px"><span style="width:14px;height:12px;border:1px solid var(--line-2);background:repeating-linear-gradient(-45deg, transparent 0 3px, rgba(0,0,0,.12) 3px 5px)"></span>Day off</span>
    </div>
    <div data-grid></div>`);

  const load = async () => {
    const days = [...Array(7)].map((_, i) => addDays(week, i));
    const from = iso(days[0]);
    const to = iso(days[6]);
    $('[data-range]', el).textContent = `${days[0].toLocaleDateString(undefined, { day: 'numeric', month: 'long' })} – ${days[6].toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`;
    const box = $('[data-grid]', el);
    mount(box, html`<div class="loading"><div><div class="spinner"></div>Loading</div></div>`);
    const d = await api('technicians.schedule', { from, to, technician_id: techFilter || undefined });
    if (!ctx.alive()) return;
    const today = iso(new Date());
    // Unassigned work shows as its own row so dispatchers see what still needs a technician.
    const rows = [...d.technicians];
    const unassigned = d.workOrders.filter((w) => !w.technician_id).length + d.pm.filter((p) => !p.technician_id).length;
    if (staff && !techFilter && unassigned) rows.push({ id: null, name: 'Unassigned', work_days: [0, 1, 2, 3, 4, 5, 6] });
    if (!rows.length) return mount(box, empty('No technicians to show', 'calendar'));

    const eventsFor = (tid, day) => {
      const out = [];
      for (const w of d.workOrders) {
        if ((w.technician_id ?? null) !== tid) continue;
        const s = w.scheduled_start && iso(new Date(w.scheduled_start)) === day;
        const due = w.due_date && iso(new Date(w.due_date)) === day;
        if (s) out.push(html`<a class="ev s-${w.status}" href="${href('/work-orders/' + w.id)}" title="${w.title} — ${STATUS_LABEL[w.status]}">
          <b>${new Date(w.scheduled_start).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · ${woNo(w.id)}</b><br>${w.title}</a>`);
        if (due && !s) out.push(html`<a class="ev due ${w.status === 'completed' ? 's-completed' : ''}" href="${href('/work-orders/' + w.id)}" title="Deadline: ${w.title}">
          <b>DUE ${new Date(w.due_date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · ${woNo(w.id)}</b><br>${w.title}</a>`);
      }
      for (const p of d.pm) {
        if ((p.technician_id ?? null) !== tid || p.next_due !== day) continue;
        out.push(html`<a class="ev pm" href="${href('/maintenance/' + p.id)}" title="Preventive maintenance"><b>PM</b><br>${p.title}</a>`);
      }
      return out;
    };

    mount(box, html`<div class="sched" style="grid-template-columns:180px repeat(7, minmax(130px, 1fr))">
      <div class="sh" style="left:0;z-index:2">Technician</div>
      ${days.map((x) => html`<div class="sh ${iso(x) === today ? 'today' : ''}">${x.toLocaleDateString(undefined, { weekday: 'short' })} ${x.getDate()}</div>`)}
      ${rows.map((t) => html`
        <div class="tname">${t.id ? html`<a href="${href('/technicians/' + t.id)}"><b>${t.name}</b></a>` : html`<b style="color:var(--bad)">${t.name}</b>`}
          ${t.id ? html`<div class="small muted">${t.shift_start}–${t.shift_end}</div><div style="margin-top:4px">${availTag(t.availability)}</div>` : html`<div class="small muted">Needs a technician</div>`}</div>
        ${days.map((x) => {
          const day = iso(x);
          const off = !(t.work_days || []).includes(x.getDay());
          return html`<div class="cell ${off ? 'off' : ''} ${day === today ? 'today' : ''}">${eventsFor(t.id, day)}</div>`;
        })}`)}
    </div>`);
  };

  const go = (w) => { week = w; history.replaceState({}, '', `/app/schedule?week=${iso(week)}`); load(); };
  $('[data-prev]', el).addEventListener('click', () => go(addDays(week, -7)));
  $('[data-next]', el).addEventListener('click', () => go(addDays(week, 7)));
  $('[data-today]', el).addEventListener('click', () => go(startOfWeek(new Date())));
  $('[data-tech]', el)?.addEventListener('change', (e) => { techFilter = e.target.value; load(); });
  await load();
}
