import { api } from '../api.js';
import { html, ic, $, $$, mount, href, woNo, fmtDate, empty, lightbox, docRow } from '../ui.js';

const KINDS = [['', 'All'], ['before', 'Before'], ['after', 'After'], ['photo', 'Other photos'], ['document', 'Documents'], ['report', 'Service reports']];

export async function photos(el, _p, ctx) {
  let kind = ctx.query.kind || '';
  mount(el, html`
    <div class="page-head">
      <div><div class="eyebrow">Module 06</div><h1>Photos & documentation</h1><div class="muted">Before-and-after photos, attachments and service reports from work orders</div></div>
    </div>
    <div class="tabs" data-tabs>${KINDS.map(([v, l]) => html`<button data-tab="${v}" class="${kind === v ? 'active' : ''}">${l}</button>`)}</div>
    <div data-results></div>`);

  const load = async () => {
    const box = $('[data-results]', el);
    mount(box, html`<div class="loading"><div><div class="spinner"></div>Loading</div></div>`);
    const { attachments } = await api('files.gallery', { kind: kind || undefined });
    if (!ctx.alive()) return;
    if (!attachments.length) return mount(box, html`<div class="card">${empty('No files yet — upload them from a work order', 'camera')}</div>`);
    const imgs = attachments.filter((a) => /^image\//.test(a.mime || ''));
    const docs = attachments.filter((a) => !/^image\//.test(a.mime || ''));
    // Group by work order so before/after pairs read together.
    const groups = new Map();
    for (const a of imgs) {
      if (!groups.has(a.entity_id)) groups.set(a.entity_id, { id: a.entity_id, title: a.work_order_title, customer: a.customer_name, items: [] });
      groups.get(a.entity_id).items.push(a);
    }
    mount(box, html`
      ${[...groups.values()].map((g) => html`<div class="card" style="margin-bottom:14px">
        <div class="card-head"><h3><a href="${href('/work-orders/' + g.id)}"><span class="mono small">${woNo(g.id)}</span> ${g.title}</a></h3>
          <div class="actions"><span class="small muted">${g.customer || ''}</span>
          <a class="btn sm" href="${href(`/work-orders/${g.id}/report`)}">${ic('printer')}Report</a></div></div>
        <div class="card-body"><div class="gallery">${g.items.map((a) => html`<div class="thumb" data-lb="${a.url}" data-cap="${a.caption || a.file_name} · ${fmtDate(a.created_at)}">
          <img src="${a.url}" alt="${a.file_name}" loading="lazy">
          ${['before', 'after'].includes(a.kind) ? html`<span class="kind ${a.kind}">${a.kind}</span>` : ''}
          <span class="cap">${a.caption || a.file_name}</span></div>`)}</div></div></div>`)}
      ${docs.length ? html`<div class="card"><div class="card-head"><h3>${ic('file')} Documents</h3></div><div class="card-body"><div class="doc-list">
        ${docs.map((a) => html`<div>${docRow(a, false)}<div class="small" style="margin:-4px 0 6px 42px"><a href="${href('/work-orders/' + a.entity_id)}">${woNo(a.entity_id)} · ${a.work_order_title}</a></div></div>`)}</div></div></div>` : ''}`);
    $$('[data-lb]', box).forEach((t) => t.addEventListener('click', () => lightbox(t.dataset.lb, t.dataset.cap)));
  };
  $$('[data-tab]', el).forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]', el).forEach((x) => x.classList.toggle('active', x === b));
    kind = b.dataset.tab;
    history.replaceState({}, '', kind ? `/app/photos?kind=${kind}` : '/app/photos');
    load();
  }));
  await load();
}
