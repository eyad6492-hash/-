import { ICONS } from './icons.js';
import { INVOICE_STATUS, PHOTO_LABELS, invoiceStatus } from './shared.js';

// ---------- Safe HTML templating (all interpolations escaped unless raw()) ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function val(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(val).join('');
  return esc(v);
}
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += val(vals[i]); });
  return new Raw(out);
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function mount(el, content) { el.innerHTML = Array.isArray(content) ? content.map(String).join('') : String(content); return el; }

export function icon(name, cls = '') {
  return raw(`<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.info}</svg>`);
}

// ---------- Formatting ----------
let currency = 'ر.س';
export function setCurrency(sym) { currency = sym || 'ر.س'; }
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const n = (v, d) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? '—' : (d === 0 ? nf0 : nf).format(Number(v)));
export const money = (v, d) => (v === null || v === undefined ? '—' : raw(`<span class="num">${esc(n(v, d))}</span> <small>${esc(currency)}</small>`));
export const moneyText = (v) => (v === null || v === undefined ? '—' : `${n(v)} ${currency}`);
export const fixed = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : Number(v).toFixed(d));
const dfLong = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dfShort = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dfMonth = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dfTime = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' });
const dfClock = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' });
const dfWd = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const toD = (s) => new Date(String(s).length <= 10 ? s + 'T00:00:00Z' : s);
export const date = (s) => (s ? dfLong.format(toD(s)) : '—');
export const dateShort = (s) => (s ? dfShort.format(toD(s)) : '—');
export const monthName = (s) => (s ? dfMonth.format(toD(s.length === 7 ? s + '-01' : s)) : '—');
export const dateTime = (s) => (s ? dfTime.format(new Date(s)) : '—');
export const clock = (s) => (s ? dfClock.format(new Date(s)) : '—');
export const dayLabel = (s) => (s ? dfWd.format(toD(s)) : '—');
export function relDays(d) {
  if (d === null || d === undefined) return '';
  if (d === 0) return 'اليوم'; if (d === 1) return 'غداً'; if (d === -1) return 'أمس';
  return d > 0 ? `بعد ${d} يوم` : `منذ ${-d} يوم`;
}

// ---------- Toasts ----------
export function toast(msg, type = 'ok') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = String(html`${icon(type === 'ok' ? 'checkCircle' : 'alert')}<span>${msg}</span>`);
  while (box.children.length > 1) box.firstChild.remove();
  box.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, type === 'err' ? 4200 : 2600);
}

// ---------- Bottom sheet / dialog ----------
/**
 * Opens a sheet. `body` is html; `onMount(el, close)` binds events.
 * Resolves with whatever is passed to close().
 */
export function sheet({ title, body, foot, onMount, wide }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = String(html`<div class="sheet" role="dialog" aria-modal="true" style="${wide ? 'max-width:860px' : ''}">
      <div class="grab"></div>
      <div class="sh-head"><h3>${title}</h3><button class="icon-btn" data-close aria-label="إغلاق">${icon('x')}</button></div>
      <div class="sh-body">${body}</div>${foot ? html`<div class="sh-foot">${foot}</div>` : ''}</div>`);
    document.body.appendChild(wrap);
    document.body.style.overflow = 'hidden';
    let done = false;
    const close = (v) => {
      if (done) return; done = true;
      document.removeEventListener('keydown', onKey);
      wrap.remove(); if (!$('.sheet-wrap')) document.body.style.overflow = '';
      window.removeEventListener('popstate', onPop);
      resolve(v);
    };
    const onPop = () => close(undefined);
    window.addEventListener('popstate', onPop);
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(undefined); });
    const onKey = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('.sheet-wrap')].pop() === wrap) close(undefined); };
    document.addEventListener('keydown', onKey);
    onMount?.(wrap.querySelector('.sheet'), close);
    const first = wrap.querySelector('input:not([type=hidden]):not([readonly]), select, textarea');
    if (first && window.innerWidth > 720) setTimeout(() => first.focus(), 50);
  });
}

export function confirmBox(message, { ok = 'تأكيد', danger = false, title = 'تأكيد الإجراء' } = {}) {
  return sheet({
    title, body: html`<p style="margin:4px 0 8px;line-height:1.8;white-space:pre-line">${message}</p>`,
    foot: html`<button class="btn ghost" data-close>إلغاء</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ok}</button>`,
    onMount: (el, close) => el.querySelector('[data-ok]').addEventListener('click', () => close(true)),
  }).then((v) => !!v);
}

/** A sheet containing a <form>. `onSubmit(data, el)` may throw to keep it open. */
export function formSheet({ title, body, submit = 'حفظ', onSubmit, onMount, wide, extraFoot }) {
  return sheet({
    title, wide,
    body: html`<form class="form-grid" novalidate>${body}<button type="submit" hidden></button></form>`,
    foot: html`${extraFoot || ''}<button class="btn ghost" data-close type="button">إلغاء</button><button class="btn primary" data-submit type="button">${submit}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-submit]');
      const go = async (e) => {
        e?.preventDefault();
        if (!form.reportValidity()) return;
        btn.disabled = true;
        try { const r = await onSubmit(formData(form), el, form); if (r !== false) close(r ?? true); }
        catch (err) { toast(err.message || 'حدث خطأ', 'err'); }
        finally { btn.disabled = false; }
      };
      form.addEventListener('submit', go); btn.addEventListener('click', go);
      onMount?.(el, close, form);
    },
  });
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi !== undefined) { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); }
      else out[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.type === 'number') out[el.name] = el.value === '' ? null : Number(el.value);
    else out[el.name] = el.value;
  }
  return out;
}

// ---------- form field builders ----------
export const field = (label, input, cls = '') => html`<label class="field ${cls}"><span>${label}</span>${input}</label>`;
export function inp(name, value, { type = 'text', ph = '', req = false, step, min, attrs = '' } = {}) {
  return html`<input type="${type}" name="${name}" value="${value ?? ''}" placeholder="${ph}" ${req ? raw('required') : ''} ${step !== undefined ? raw(`step="${esc(step)}"`) : ''} ${min !== undefined ? raw(`min="${esc(min)}"`) : ''} ${raw(attrs)} ${type === 'number' ? raw('inputmode="decimal"') : ''}>`;
}
export function sel(name, options, value, { req = false, empty } = {}) {
  const opts = Array.isArray(options) ? options.map((o) => (typeof o === 'object' ? o : { v: o, l: o })) : Object.entries(options).map(([v, l]) => ({ v, l }));
  return html`<select name="${name}" ${req ? raw('required') : ''}>${empty !== undefined ? html`<option value="">${empty}</option>` : ''}${opts.map((o) => html`<option value="${o.v}" ${String(o.v) === String(value ?? '') ? raw('selected') : ''}>${o.l}</option>`)}</select>`;
}
export const ta = (name, value, ph = '', rows = 3) => html`<textarea name="${name}" placeholder="${ph}" rows="${rows}">${value ?? ''}</textarea>`;
export function checks(name, options, selected = []) {
  const set = new Set(selected || []);
  return html`<div class="chips" style="flex-wrap:wrap">${options.map((o) => {
    const v = typeof o === 'object' ? o.v : o, l = typeof o === 'object' ? o.l : o;
    return html`<label class="chip ${set.has(v) ? 'active' : ''}" style="cursor:pointer"><input type="checkbox" data-multi name="${name}" value="${v}" ${set.has(v) ? raw('checked') : ''} hidden>${l}</label>`;
  })}</div>`;
}

document.addEventListener('change', (e) => { const t = e.target; if (t.matches?.('input[data-multi]')) t.parentElement.classList.toggle('active', t.checked); });

export function empty(text, ic = 'inbox', action = '') { return html`<div class="empty">${icon(ic)}<div>${text}</div>${action ? html`<div style="margin-top:12px">${action}</div>` : ''}</div>`; }

export async function copyText(text, msg = 'تم النسخ') {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch {
    const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); toast(msg); } catch { toast('تعذر النسخ', 'err'); } t.remove();
  }
}

export function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

export function downloadBlob(blob, filename) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------- Shared pieces ----------
export function avatar(u, cls = '') {
  const name = (u?.full_name || u?.employee || '?').trim();
  if (u?.photo_file_id) return html`<span class="av ${cls}"><img src="/api/files/${u.photo_file_id}" alt="" loading="lazy"></span>`;
  return html`<span class="av ${cls}">${[...name][0] || '?'}</span>`;
}
export function lightbox(src) {
  const w = document.createElement('div'); w.className = 'lightbox'; w.innerHTML = `<img src="${esc(src)}" alt="">`;
  w.addEventListener('click', () => w.remove()); document.body.appendChild(w);
}
document.addEventListener('click', (e) => { const im = e.target.closest?.('img[data-zoom]'); if (im) lightbox(im.dataset.zoom || im.src); });

const TONE = { paid: 'green', partial: 'amber', unpaid: '', overdue: 'red', order: 'blue', draft: 'blue', void: '', done: 'green', planned: 'blue', missed: 'red', postponed: 'amber', unreachable: 'red', active: 'green', inactive: '', prospect: 'gold', ok: 'green', error: 'red', running: 'blue' };
export const badge = (key, text) => html`<span class="badge ${TONE[key] ?? key}">${text}</span>`;
export const invBadge = (inv, today) => { const k = invoiceStatus(inv, today); return badge(k, INVOICE_STATUS[k]); };
export const kpi = (label, value, { sub = '', href, dark, id } = {}) => { const inner = html`<div class="lbl">${label}</div><div class="val" ${id ? raw(`data-k="${id}"`) : ''}>${value}</div>${sub ? html`<div class="sub">${sub}</div>` : ''}`; return href ? html`<a class="kpi ${dark ? 'dark' : ''}" href="${href}">${inner}</a>` : html`<div class="kpi ${dark ? 'dark' : ''}">${inner}</div>`; };
/** Change against a previous value; empty when there is nothing to compare with. */
export function delta(now, prev, label = '') { if (!prev) return ''; const p = Math.round(((now - prev) / prev) * 100); return html`<span class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</span> ${label}`; }
export const progress = (pct) => html`<div class="bar" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i class="${pct >= 100 ? 'done' : ''}" style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;
export const kv = (rows) => html`<div class="kv">${rows.filter((r) => r && r[1] !== null && r[1] !== undefined && r[1] !== false && r[1] !== '').map(([k, v]) => html`<div><span>${k}</span><b>${v}</b></div>`)}</div>`;
export const pageHead = (title, sub, actions = '') => html`<div class="page-head"><div><h2>${title}</h2>${sub ? html`<p>${sub}</p>` : ''}</div>${actions ? html`<div class="actions">${actions}</div>` : ''}</div>`;
export const back = (href, label) => html`<a class="back" href="${href}">${icon('arrowR', 'sm')} ${label}</a>`;
export const table = (heads, rows) => html`<div class="tw"><table class="tbl"><thead><tr>${heads.map((h) => html`<th class="${h.n ? 'n' : ''}">${h.l ?? h}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c, i) => html`<td class="${heads[i].n ? 'n' : ''}">${c}</td>`)}</tr>`)}</tbody></table></div>`;
export const photoGrid = (list) => html`<div class="photos">${list.map((p) => html`<figure>${p.mime === 'application/pdf' ? html`<a class="doc" href="/api/files/${p.file_id}" target="_blank" rel="noopener">${icon('file', 'xl')}</a>` : html`<img src="/api/files/${p.file_id}" data-zoom="/api/files/${p.file_id}" alt="${PHOTO_LABELS[p.label] || ''}" loading="lazy">`}<figcaption>${PHOTO_LABELS[p.label] || ''}<br>${p.employee || ''}${p.created_at ? html`، ${dateTime(p.created_at)}` : ''}</figcaption></figure>`)}</div>`;
/** Chips that change one value. onPick(value) */
export const chips = (name, options, value) => html`<div class="chips" data-chips="${name}">${Object.entries(options).map(([v, l]) => html`<button type="button" class="chip ${String(value ?? '') === v ? 'active' : ''}" data-v="${v}">${l}</button>`)}</div>`;
export function bindChips(rootEl, name, onPick) {
  const box = rootEl.querySelector(`[data-chips="${name}"]`);
  box?.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; $$('.chip', box).forEach((c) => c.classList.toggle('active', c === b)); onPick(b.dataset.v); });
}
/** Loads page after page into a list: load(page) → {items, total, size}; row(item) → html */
export async function pagedList(el, load, row, emptyHtml, cls = '') {
  let page = 1, shown = 0; el.innerHTML = String(skeleton(3));
  const more = async () => {
    const r = await load(page); if (page === 1) el.innerHTML = r.items.length ? `<div class="list ${cls}"></div><div data-more style="margin-top:12px"></div>` : String(emptyHtml);
    if (!r.items.length) return r; $('.list', el).insertAdjacentHTML('beforeend', r.items.map((x) => String(row(x))).join('')); shown += r.items.length;
    const m = $('[data-more]', el); m.innerHTML = shown < r.total ? `<button class="btn block">عرض المزيد (${shown} من ${r.total})</button>` : '';
    m.firstElementChild?.addEventListener('click', async (e) => { e.target.disabled = true; page++; try { await more(); } catch (err) { page--; e.target.disabled = false; toast(err.message, 'err'); } }); return r;
  };
  return more();
}
export const newKey = () => crypto.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
/** Runs a save once at a time and shows errors as a toast. */
export async function busy(btn, fn) { if (btn.disabled) return undefined; btn.disabled = true; try { return await fn(); } catch (e) { toast(e.message || 'حدث خطأ', 'err'); return undefined; } finally { btn.disabled = false; } }
export function skeleton(n = 4) { return raw('<div class="skel"></div>'.repeat(n)); }
