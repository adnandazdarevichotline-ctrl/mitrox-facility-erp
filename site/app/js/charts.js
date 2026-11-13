// Small SVG chart kit. Follows the dataviz rules: fixed series order, one y-axis,
// thin 2px lines, recessive grid, legend for 2+ series, hover tooltip on every chart.
import { esc } from './ui.js';

const SERIES = ['var(--series-1)', 'var(--series-2)'];

// Max for a 4-step axis with whole-number ticks.
function niceMax(v) {
  const raw = Math.max(1, v / 4);
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return Math.max(1, Math.round(m * p)) * 4;
  return Math.ceil(raw) * 4;
}

// Draw at the container's real width so text and marks keep their pixel size.
const widthOf = (el) => Math.max(320, Math.round(el.clientWidth || 640));

function legend(series) {
  if (series.length < 2) return '';
  return `<div class="legend">${series.map((s, i) => `<span><i style="background:${SERIES[i]}"></i>${esc(s.name)}</span>`).join('')}</div>`;
}

function tipHtml(title, series, idx) {
  return `<div style="font-weight:600;margin-bottom:3px">${esc(title)}</div>` +
    series.map((s, i) => `<div><i style="background:${SERIES[i]}"></i>${esc(s.name)}: <b>${s.values[idx] ?? 0}</b></div>`).join('');
}

/**
 * Line chart. labels: string[]; series: [{name, values:number[]}]; tipLabels optional (long labels for tooltips).
 */
export function lineChart(el, { labels, series, tipLabels, height = 220 }) {
  const W = widthOf(el), H = height, L = 34, R = 12, T = 10, B = 26;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const n = labels.length;
  const x = (i) => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const every = Math.ceil(n / 7);

  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`).join('');
  const yLabels = ticks.map((t) => `<text x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${Math.round(t)}</text>`).join('');
  // Every k-th label plus the last one, skipping a k-th label that would collide with the last.
  const xLabels = labels.map((l, i) => (i === n - 1 || (i % every === 0 && n - 1 - i >= every / 2))
    ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>` : '').join('');
  const lines = series.map((s, si) => {
    const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    return `<path d="${d}" fill="none" stroke="${SERIES[si]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');
  const dots = series.map((s, si) => `<circle data-dot="${si}" r="4" fill="${SERIES[si]}" stroke="var(--card)" stroke-width="2" style="display:none"/>`).join('');

  el.innerHTML = `${legend(series)}<div class="chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((s) => s.name).join(' and '))} over time">
      <g class="grid">${grid}</g>
      <g class="axis">${yLabels}${xLabels}</g>
      <line data-cross x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--ink-3)" stroke-width="1" stroke-dasharray="3 3" style="display:none"/>
      ${lines}${dots}
      <rect x="${L}" y="0" width="${W - L - R}" height="${H - B}" fill="transparent" data-hit/>
    </svg><div class="tip"></div></div>`;

  const svg = el.querySelector('svg');
  const tip = el.querySelector('.tip');
  const cross = el.querySelector('[data-cross]');
  const hit = el.querySelector('[data-hit]');
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1))));
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.style.display = '';
    series.forEach((s, si) => {
      const d = svg.querySelector(`[data-dot="${si}"]`);
      d.setAttribute('cx', x(i)); d.setAttribute('cy', y(s.values[i] ?? 0)); d.style.display = '';
    });
    tip.innerHTML = tipHtml((tipLabels || labels)[i], series, i);
    const top = Math.min(...series.map((s) => y(s.values[i] ?? 0)));
    tip.style.left = `${(x(i) / W) * r.width}px`;
    tip.style.top = `${(top / H) * r.height}px`;
    tip.classList.add('on');
  };
  const leave = () => {
    tip.classList.remove('on'); cross.style.display = 'none';
    svg.querySelectorAll('[data-dot]').forEach((d) => (d.style.display = 'none'));
  };
  hit.addEventListener('mousemove', move);
  hit.addEventListener('mouseleave', leave);
  hit.addEventListener('touchstart', (e) => move(e.touches[0]), { passive: true });
}

/**
 * Vertical grouped bars (1–2 series) on one shared axis.
 */
export function barChart(el, { labels, series, tipLabels, height = 240 }) {
  const W = widthOf(el), H = height, L = 34, R = 8, T = 10, B = 26;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const n = labels.length;
  const slot = (W - L - R) / n;
  const gap = 2;
  const bw = Math.min(28, (slot * 0.7 - gap * (series.length - 1)) / series.length);
  const groupW = bw * series.length + gap * (series.length - 1);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const base = y(0);
  // Bars with 4px rounded data-end, square at the baseline.
  const bar = (x0, v, color) => {
    const top = y(v); const h = base - top;
    if (h <= 0) return '';
    const r = Math.min(4, h, bw / 2);
    return `<path d="M${x0},${base}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${base}Z" fill="${color}"/>`;
  };
  const bars = labels.map((_, i) => {
    const gx = L + slot * i + (slot - groupW) / 2;
    return series.map((s, si) => bar(gx + si * (bw + gap), s.values[i] || 0, SERIES[si])).join('');
  }).join('');

  el.innerHTML = `${legend(series)}<div class="chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map((s) => s.name).join(' and '))} by period">
      <g class="grid">${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>`).join('')}</g>
      <g class="axis">${ticks.map((t) => `<text x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${Math.round(t)}</text>`).join('')}
        ${labels.map((l, i) => `<text x="${L + slot * i + slot / 2}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`).join('')}</g>
      <rect data-hl x="0" y="${T}" width="${slot}" height="${H - T - B}" fill="var(--ink)" opacity="0" />
      ${bars}
      ${labels.map((_, i) => `<rect data-i="${i}" x="${L + slot * i}" y="0" width="${slot}" height="${H - B}" fill="transparent"/>`).join('')}
    </svg><div class="tip"></div></div>`;

  const svg = el.querySelector('svg');
  const tip = el.querySelector('.tip');
  const hl = el.querySelector('[data-hl]');
  svg.querySelectorAll('[data-i]').forEach((r) => {
    const show = () => {
      const i = Number(r.dataset.i);
      const box = svg.getBoundingClientRect();
      hl.setAttribute('x', L + slot * i); hl.setAttribute('opacity', '0.04');
      tip.innerHTML = tipHtml((tipLabels || labels)[i], series, i);
      const top = Math.min(...series.map((s) => y(s.values[i] || 0)));
      tip.style.left = `${((L + slot * i + slot / 2) / W) * box.width}px`;
      tip.style.top = `${(top / H) * box.height}px`;
      tip.classList.add('on');
    };
    r.addEventListener('mouseenter', show);
    r.addEventListener('touchstart', show, { passive: true });
    r.addEventListener('mouseleave', () => { tip.classList.remove('on'); hl.setAttribute('opacity', '0'); });
  });
}

/**
 * Horizontal single-series bars rendered as HTML rows (one colour; value text in ink).
 * rows: [{label, value, display?, href?, title?}]
 */
export function hbars(el, rows, { max } = {}) {
  const m = max || Math.max(1, ...rows.map((r) => r.value));
  el.innerHTML = rows.map((r) => `
    <div class="hbar" title="${esc(r.title || `${r.label}: ${r.display ?? r.value}`)}">
      <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.href ? `<a href="${esc(r.href)}" data-nav>${esc(r.label)}</a>` : esc(r.label)}</span>
      <span class="track"><span class="fill" style="width:${(100 * r.value) / m}%"></span></span>
      <span class="v">${esc(r.display ?? r.value)}</span>
    </div>`).join('');
}
