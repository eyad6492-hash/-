// Small SVG charts: columns for one or two series, and horizontal bars. Time runs right to left like the rest of the page.
import { html, raw, n, $, $$, esc } from './ui.js';

const nice = (v) => { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((k) => k >= v) || 10 * p; };
const short = (v) => (v >= 1e6 ? `${n(v / 1e6)}M` : v >= 1e4 ? `${n(Math.round(v / 1e3))}K` : n(v));
const bar = (x, y, w, h, fill) => { if (h <= 0) return ''; const r = Math.min(4, w / 2, h); return `<path d="M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z" fill="${fill}"/>`; };

/** series: [{name, color, values}] on one shared axis. labels: short text per group; full: text shown in the tooltip. */
export function columns({ series, labels, full = labels, unit = '', height = 210 }) {
  const id = 'c' + Math.random().toString(36).slice(2, 8); STORE.set(id, { series, labels, full, unit, height, cx: [] });
  return html`${series.length > 1 ? html`<div class="legend">${series.map((s) => html`<span><i style="background:${s.color}"></i>${s.name}</span>`)}</div>` : ''}
    <col-chart class="chart" data-chart="${id}"><div data-svg style="height:${height}px"></div><div class="tip hidden"></div></col-chart>
    <details class="tv"><summary>عرض كجدول</summary><div class="tw"><table class="tbl"><thead><tr><th></th>${series.map((s) => html`<th class="n">${s.name}</th>`)}</tr></thead><tbody>${full.map((f, i) => html`<tr><td>${f}</td>${series.map((s) => html`<td class="n"><span class="num">${n(s.values[i] || 0)}</span></td>`)}</tr>`)}</tbody></table></div></details>`;
}
/** Drawn at the real width of its box, so that text keeps its size on a phone and on a wide screen. */
function draw(c, W) {
  const { series, labels, full, height } = c, H = height, L = 44, B = 26, T = 8, k = labels.length; const max = nice(Math.max(...series.flatMap((s) => s.values), 0)); const pw = W - L, ph = H - B - T, gw = pw / k;
  const y = (v) => T + ph - (v / max) * ph; const bw = Math.min(22, (gw * 0.68 - 2 * (series.length - 1)) / series.length); let g = '';
  for (let i = 0; i <= 4; i++) { const v = (max / 4) * i; g += `<line class="${i ? 'gl' : 'bl'}" x1="0" x2="${pw}" y1="${y(v)}" y2="${y(v)}"/><text x="${W}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`; }
  const every = Math.max(1, Math.ceil((k * 46) / pw)); const cx = (i) => pw - gw * (i + 0.5); // first group on the right
  labels.forEach((l, i) => {
    const tw = bw * series.length + 2 * (series.length - 1);
    series.forEach((s, j) => { const v = Math.max(0, s.values[i] || 0); g += bar(cx(i) + tw / 2 - (j + 1) * bw - j * 2, y(v), bw, T + ph - y(v), s.color); });
    if ((k - 1 - i) % every === 0) g += `<text x="${cx(i)}" y="${H - 7}" text-anchor="middle">${esc(l)}</text>`;
    g += `<rect class="hit" data-i="${i}" x="${cx(i) - gw / 2}" y="0" width="${gw}" height="${H - B}" tabindex="0" aria-label="${esc(full[i] + ': ' + series.map((s) => `${s.name} ${n(s.values[i] || 0)}`).join('، '))}"/>`;
  });
  c.cx = labels.map((_, i) => (cx(i) / W) * 100); return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="group">${g}</svg>`;
}
const STORE = new Map();
customElements.define('col-chart', class extends HTMLElement {
  connectedCallback() { let last = 0; this.ro = new ResizeObserver(() => { const w = Math.round(this.clientWidth), c = STORE.get(this.dataset.chart); if (!c || !w || w === last) return; last = w; $('[data-svg]', this).innerHTML = draw(c, w); }); this.ro.observe(this); }
  disconnectedCallback() { this.ro?.disconnect(); STORE.delete(this.dataset.chart); }
});
const show = (e) => {
  const h = e.target.closest?.('.chart .hit'); $$('.chart .tip').forEach((t) => { if (!h || !h.closest('.chart').contains(t)) t.classList.add('hidden'); }); if (!h) return;
  const box = h.closest('.chart'), c = STORE.get(box.dataset.chart), i = Number(h.dataset.i), t = $('.tip', box); if (!c) return;
  t.innerHTML = `<b>${esc(c.full[i])}</b>` + c.series.map((s) => `<div><i style="background:${s.color}"></i>${esc(s.name)}: <span class="num">${n(s.values[i] || 0)}</span> ${esc(c.unit)}</div>`).join(''); t.classList.remove('hidden');
  const w = box.clientWidth, half = t.offsetWidth / 2; t.style.left = `${Math.min(w - half, Math.max(half, (c.cx[i] / 100) * w))}px`; t.style.top = '34px';
};
document.addEventListener('pointerover', show); document.addEventListener('pointerdown', show); document.addEventListener('focusin', show);

/** Ranked horizontal bars. items: [{name, value, text, href}] */
export function hbars(items, color = 'var(--c-sales)') {
  const max = Math.max(...items.map((x) => x.value), 1);
  return html`<div class="hb">${items.map((x) => html`<${raw(x.href ? `a href="${esc(x.href)}"` : 'div')}><div class="h"><span>${x.name}</span><b>${x.text ?? n(x.value)}</b></div><div class="bar"><i style="width:${Math.max(1, (x.value / max) * 100)}%;background:${color}"></i></div></${raw(x.href ? 'a' : 'div')}>`)}</div>`;
}
