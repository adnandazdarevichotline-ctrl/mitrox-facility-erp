import { icon } from './icons.js';
import { api, uploadFile, session } from './api.js';

/* ---------- Safe templating ---------- */
export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const val = (v) => (v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v));
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += val(vals[i]); });
  return new Raw(out);
}
export const ic = (name, cls) => raw(icon(name, cls));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function mount(el, view) { el.innerHTML = String(view); return el; }

/* ---------- Navigation ---------- */
export const BASE = '/app';
export function navigate(path, { replace = false } = {}) {
  const url = path.startsWith(BASE) ? path : BASE + path;
  if (replace) history.replaceState({}, '', url); else history.pushState({}, '', url);
  window.dispatchEvent(new Event('route'));
}
export const href = (path) => BASE + path;

/* ---------- Domain constants ---------- */
export const STATUSES = [
  ['new', 'New'], ['pending', 'Pending'], ['assigned', 'Assigned'], ['in_progress', 'In Progress'],
  ['waiting_parts', 'Waiting for Parts'], ['completed', 'Completed'], ['cancelled', 'Cancelled'],
];
export const STATUS_LABEL = Object.fromEntries(STATUSES);
export const STATUS_COLOR = {
  new: 'var(--st-new)', pending: 'var(--st-pending)', assigned: 'var(--st-assigned)', in_progress: 'var(--st-progress)',
  waiting_parts: 'var(--st-parts)', completed: 'var(--st-done)', cancelled: 'var(--st-cancel)',
};
export const PRIORITIES = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['emergency', 'Emergency']];
export const PRIORITY_LABEL = Object.fromEntries(PRIORITIES);
export const AVAILABILITY = [['available', 'Available'], ['busy', 'Busy'], ['off_duty', 'Off duty'], ['on_leave', 'On leave']];
export const AVAIL_LABEL = Object.fromEntries(AVAILABILITY);
export const EQ_STATUSES = [['operational', 'Operational'], ['needs_attention', 'Needs attention'], ['out_of_service', 'Out of service'], ['retired', 'Retired']];
export const EQ_LABEL = Object.fromEntries(EQ_STATUSES);
export const FREQUENCIES = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']];
export const ROLE_LABEL = { admin: 'Administrator', manager: 'Manager', technician: 'Technician', customer: 'Customer' };
export const CATEGORIES = ['HVAC', 'Electrical', 'Plumbing', 'Elevators', 'Refrigeration', 'Fire & Safety', 'Doors', 'Carpentry', 'Painting', 'Cleaning', 'Ventilation', 'General'];

export const statusChip = (s) => html`<span class="chip s-${s}">${STATUS_LABEL[s] || s}</span>`;
export const prioTag = (p) => html`<span class="prio ${p}"><span class="bars"><i></i><i></i><i></i><i></i></span>${PRIORITY_LABEL[p] || p}</span>`;
export const availTag = (a) => html`<span class="avail ${a}">${AVAIL_LABEL[a] || a}</span>`;
export const eqStatus = (s) => html`<span class="eq-status ${s}">${EQ_LABEL[s] || s}</span>`;
export const woNo = (id) => `WO-${String(id).padStart(5, '0')}`;
export const initials = (n) => String(n || '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
export const freqLabel = (f, n) => (n > 1 ? `Every ${n} ${{ daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' }[f]}` : Object.fromEntries(FREQUENCIES)[f]);

/* ---------- Formatting ---------- */
const parseDate = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00') : new Date(d));
export function fmtDate(d) {
  if (!d) return '—';
  return parseDate(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}
export function fmtDateTime(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export function relTime(d) {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  const a = Math.abs(s);
  const f = a < 60 ? 'just now' : a < 3600 ? `${Math.round(a / 60)}m` : a < 86400 ? `${Math.round(a / 3600)}h` : `${Math.round(a / 86400)}d`;
  if (f === 'just now') return f;
  return s >= 0 ? `${f} ago` : `in ${f}`;
}
export function dueLabel(d, closed) {
  if (!d) return html`<span class="muted">—</span>`;
  const t = new Date(d).getTime();
  if (!closed && t < Date.now()) return html`<span class="due-overdue">${fmtDateTime(d)} · overdue</span>`;
  if (!closed && t - Date.now() < 864e5) return html`<span class="due-soon">${fmtDateTime(d)}</span>`;
  return html`<span>${fmtDateTime(d)}</span>`;
}
export function pmDue(state, date) {
  const cls = state === 'overdue' ? 'due-overdue' : state === 'due_soon' ? 'due-soon' : '';
  const txt = state === 'overdue' ? ' · overdue' : state === 'due_soon' ? ' · due soon' : '';
  return html`<span class="${cls}">${fmtDate(date)}${txt}</span>`;
}
export const num = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
export const toLocalInput = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
export const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/* ---------- Toast ---------- */
export function toast(msg, type = 'ok') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.append(box); }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), type === 'error' ? 5000 : 3000);
}
export const toastError = (e) => toast(e?.message || String(e), 'error');

/* ---------- Modal ---------- */
// body: Raw html (form fields). onSubmit(data, form) returns truthy/void to close, throws to show error.
export function modal({ title, body, submitLabel = 'Save', onSubmit, wide = false, danger = false, noFooter = false, onOpen }) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = String(html`
      <form class="modal ${wide ? 'wide' : ''}" novalidate>
        <div class="modal-head"><h3>${title}</h3><button type="button" class="icon-btn" data-close aria-label="Close">${ic('x')}</button></div>
        <div class="modal-body"><div class="form-error hidden"></div>${body}</div>
        ${noFooter ? '' : html`<div class="modal-foot">
          <button type="button" class="btn ghost" data-close>Cancel</button>
          <button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${submitLabel}</button>
        </div>`}
      </form>`);
    document.body.append(ov);
    const form = $('form', ov);
    const close = (v) => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    $$('[data-close]', ov).forEach((b) => b.addEventListener('click', () => close(null)));
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(null); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form);
      err.classList.add('hidden');
      const missing = $$('[required]', form).find((x) => !String(x.value).trim());
      if (missing) { err.textContent = `${missing.closest('.field')?.querySelector('span')?.textContent?.replace('*', '').trim() || 'A field'} is required`; err.classList.remove('hidden'); missing.focus(); return; }
      const btn = $('[type=submit]', form);
      btn.disabled = true;
      try {
        const out = onSubmit ? await onSubmit(formData(form), form) : true;
        close(out ?? true);
      } catch (ex) {
        err.textContent = ex.message; err.classList.remove('hidden');
        btn.disabled = false;
      }
    });
    onOpen?.(form, close);
    setTimeout(() => $('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea', form)?.focus(), 30);
  });
}

export function confirmDialog(title, message, label = 'Confirm', danger = true) {
  return modal({ title, body: html`<p style="margin:0">${message}</p>`, submitLabel: label, danger });
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi) { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); }
      else out[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.type === 'file') continue;
    else out[el.name] = el.value;
  }
  return out;
}

/* ---------- Form field helpers ---------- */
export const field = (label, control, { full = false, required = false, hint } = {}) => html`
  <label class="field ${full ? 'full' : ''}"><span>${label}${required ? raw(' <b class="req">*</b>') : ''}</span>${control}${hint ? html`<small class="hint">${hint}</small>` : ''}</label>`;
export const input = (name, value = '', attrs = '') => html`<input name="${name}" value="${value ?? ''}" ${raw(attrs)}>`;
export const textarea = (name, value = '', attrs = '') => html`<textarea name="${name}" ${raw(attrs)}>${value ?? ''}</textarea>`;
export function select(name, options, value, { empty, attrs = '' } = {}) {
  return html`<select name="${name}" ${raw(attrs)}>
    ${empty !== undefined ? html`<option value="">${empty}</option>` : ''}
    ${options.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value ?? '') ? raw('selected') : ''}>${l}</option>`)}
  </select>`;
}

/* ---------- Lightbox ---------- */
export function lightbox(url, caption) {
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.innerHTML = String(html`<div><img src="${url}" alt=""><div class="lb-cap">${caption || ''}</div></div>`);
  lb.addEventListener('click', () => lb.remove());
  document.body.append(lb);
}

/* ---------- Attachments ---------- */
const isImage = (a) => /^image\//.test(a.mime || '');
export function thumb(a, canDelete) {
  return html`<div class="thumb" data-lb="${a.url}" data-cap="${a.file_name}">
    <img src="${a.url}" alt="${a.file_name}" loading="lazy">
    ${['before', 'after'].includes(a.kind) ? html`<span class="kind ${a.kind}">${a.kind}</span>` : ''}
    <span class="cap">${a.caption || a.file_name}</span>
    ${canDelete ? html`<button type="button" class="del" data-del="${a.id}" title="Delete">${ic('trash')}</button>` : ''}
  </div>`;
}
export function docRow(a, canDelete) {
  return html`<div class="doc"><span class="doc-ic">${ic('file')}</span>
    <div style="flex:1;min-width:0"><a href="${a.url}" target="_blank" rel="noopener">${a.file_name}</a>
      <div class="small muted">${a.kind === 'report' ? 'Service report · ' : ''}${a.size ? fmtSize(a.size) + ' · ' : ''}${a.uploaded_by_name || ''} · ${fmtDate(a.created_at)}</div></div>
    ${canDelete ? html`<button type="button" class="icon-btn" data-del="${a.id}" title="Delete">${ic('trash')}</button>` : ''}
  </div>`;
}

// Renders an attachment panel with upload controls into `el`. kinds: which upload buttons to show.
export function attachmentsPanel(el, { entityType, entityId, attachments, kinds = ['photo', 'document'], canUpload = true, onChange, layout = 'tabs' }) {
  const me = session.user;
  const canDel = (a) => me && (['admin', 'manager'].includes(me.role) || a.uploaded_by === me.id);
  const photos = attachments.filter(isImage);
  const docs = attachments.filter((a) => !isImage(a));
  const labelFor = { before: 'Before photos', after: 'After photos', photo: 'Photos', document: 'Documents', report: 'Service report' };

  const uploader = canUpload ? html`
    <div class="toolbar" style="margin:14px 0 0">
      <select class="input" data-kind style="min-width:160px">${kinds.map((k) => html`<option value="${k}">${labelFor[k]}</option>`)}</select>
      <label class="dropzone grow" data-drop>${ic('upload')} <span>Drop files or click to upload (photos, PDF, Office · max 25 MB)</span>
        <input type="file" multiple hidden accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip">
      </label>
    </div>` : '';

  let body;
  if (layout === 'ba') {
    const before = photos.filter((a) => a.kind === 'before');
    const after = photos.filter((a) => a.kind === 'after');
    const other = photos.filter((a) => !['before', 'after'].includes(a.kind));
    body = html`
      <div class="ba">
        <div><h4><span class="chip s-waiting_parts" style="background:var(--signal-soft);color:var(--signal-ink)">Before</span><span class="muted small">${before.length}</span></h4>
          ${before.length ? html`<div class="gallery">${before.map((a) => thumb(a, canDel(a)))}</div>` : html`<div class="empty small">No before photos</div>`}</div>
        <div><h4><span class="chip s-completed">After</span><span class="muted small">${after.length}</span></h4>
          ${after.length ? html`<div class="gallery">${after.map((a) => thumb(a, canDel(a)))}</div>` : html`<div class="empty small">No after photos</div>`}</div>
      </div>
      ${other.length ? html`<h4 style="margin:16px 0 8px;font-size:14px;text-transform:uppercase">Other photos</h4><div class="gallery">${other.map((a) => thumb(a, canDel(a)))}</div>` : ''}
      <h4 style="margin:18px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:.06em">Documents & reports</h4>
      ${docs.length ? html`<div class="doc-list">${docs.map((a) => docRow(a, canDel(a)))}</div>` : html`<div class="muted small" style="padding:6px 0">No documents attached</div>`}`;
  } else {
    body = html`
      ${photos.length ? html`<div class="gallery">${photos.map((a) => thumb(a, canDel(a)))}</div>` : html`<div class="muted small">No photos yet</div>`}
      ${docs.length ? html`<div class="doc-list" style="margin-top:12px">${docs.map((a) => docRow(a, canDel(a)))}</div>` : ''}`;
  }
  mount(el, html`${body}${uploader}<div class="upload-status small muted" style="margin-top:6px"></div>`);

  $$('[data-lb]', el).forEach((t) => t.addEventListener('click', (e) => {
    if (e.target.closest('[data-del]')) return;
    lightbox(t.dataset.lb, t.dataset.cap);
  }));
  $$('[data-del]', el).forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!await confirmDialog('Delete file', 'This file will be permanently removed.', 'Delete')) return;
    try { await api('files.delete', { id: Number(b.dataset.del) }); toast('File deleted'); onChange?.(); } catch (ex) { toastError(ex); }
  }));
  const drop = $('[data-drop]', el);
  if (drop) {
    const fileInput = $('input[type=file]', drop);
    const status = $('.upload-status', el);
    const go = async (files) => {
      if (!files.length) return;
      const kind = $('[data-kind]', el).value;
      let done = 0;
      for (const f of files) {
        status.textContent = `Uploading ${f.name} (${done + 1}/${files.length})…`;
        try { await uploadFile(entityType, entityId, f, kind); done++; } catch (ex) { toastError(ex); }
      }
      status.textContent = '';
      if (done) { toast(`${done} file${done > 1 ? 's' : ''} uploaded`); onChange?.(); }
    };
    fileInput.addEventListener('change', () => go([...fileInput.files]));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); go([...e.dataTransfer.files]); });
  }
}

/* ---------- Misc ---------- */
export function downloadCsv(filename, rows) {
  if (!rows.length) return toast('Nothing to export', 'error');
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const loading = () => html`<div class="loading"><div><div class="spinner"></div>Loading</div></div>`;
export const empty = (msg, iconName = 'clipboard') => html`<div class="empty">${ic(iconName)}<div>${msg}</div></div>`;
export const isStaff = () => ['admin', 'manager'].includes(session.user?.role);
export const role = () => session.user?.role;

// Wires every <a href="/app/..."> and [data-href] in a container to client-side navigation.
export function wireLinks(root) {
  $$('[data-href]', root).forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('a,button,input,select,label')) return;
    if (e.metaKey || e.ctrlKey) return window.open(el.dataset.href, '_blank');
    navigate(el.dataset.href);
  }));
}
