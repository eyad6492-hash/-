// Form pieces shared by the sale, payment, visit, order and route pages.
import { html, icon, $, $$, sheet, money, n, field, inp, sel, chips, bindChips, empty, debounce, date } from '../ui.js';
import { lookups } from '../api.js';
import { PAY_METHODS, nameKey, phoneKey, periodRange, priceSale, round2 } from '../shared.js';
import { can, state } from '../app.js';

/** Search sheet over the salons the user can see. multi → array of salons, otherwise one salon. */
export async function chooseSalon({ multi = false, exclude = [], title = 'اختر الصالون' } = {}) {
  const { items, cities } = await lookups.salons(); const list = items.filter((s) => !exclude.includes(s.id)); const chosen = new Set();
  return sheet({
    title, body: html`<div class="stack"><div class="search">${icon('search', 'sm')}<input data-q placeholder="اسم الصالون أو الجوال أو المدينة"></div>${cities.length > 1 ? chips('city', { '': 'كل المدن', ...Object.fromEntries(cities.map((c) => [c, c])) }, '') : ''}<div class="list" data-l></div></div>`,
    foot: multi ? html`<button class="btn primary" data-ok disabled>إضافة المحدد</button><button class="btn ghost" data-close>إلغاء</button>` : '',
    onMount: (el, close) => {
      let city = ''; const draw = () => {
        const q = $('[data-q]', el).value, k = nameKey(q), d = q.replace(/\D/g, '').replace(/^0/, '');
        const hit = list.filter((s) => (!city || s.city === city) && (!q || nameKey(s.name).includes(k) || (s.city || '').includes(q) || (d.length > 2 && (phoneKey(s.phone) || '').includes(d))));
        $('[data-l]', el).innerHTML = hit.slice(0, 80).map((s) => String(html`<button type="button" class="row" data-id="${s.id}">${multi ? html`<input type="checkbox" tabindex="-1" style="width:20px;height:20px;accent-color:var(--btn);pointer-events:none" ${chosen.has(s.id) ? 'checked' : ''}>` : ''}<div class="grow"><div class="t">${s.name}</div><div class="d">${[s.city, s.district].filter(Boolean).join('، ') || 'بدون مدينة'}${multi && s.lat == null ? ' • بدون موقع' : ''}</div></div></button>`)).join('') || String(empty(list.length ? 'لا توجد نتيجة' : 'لا توجد صوالين بعد', 'store'));
      };
      draw(); $('[data-q]', el).addEventListener('input', debounce(draw, 120)); bindChips(el, 'city', (v) => { city = v; draw(); });
      $('[data-l]', el).addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (!b) return; const s = list.find((x) => x.id === b.dataset.id); if (!multi) return close(s); chosen.has(s.id) ? chosen.delete(s.id) : chosen.add(s.id); $('input', b).checked = chosen.has(s.id); const ok = $('[data-ok]', el); ok.disabled = !chosen.size; ok.textContent = chosen.size ? `إضافة المحدد (${chosen.size})` : 'إضافة المحدد'; return undefined; });
      $('[data-ok]', el)?.addEventListener('click', () => close(list.filter((s) => chosen.has(s.id))));
    },
  });
}
/** Button that shows the chosen salon. */
export function salonField(value, onChange, { fixed = false } = {}) {
  let cur = value; const id = 'sp' + Math.random().toString(36).slice(2, 8);
  const inner = () => html`${icon('store')}<div class="grow">${cur ? html`<div class="b">${cur.name}</div>${cur.city ? html`<small class="muted">${cur.city}</small>` : ''}` : html`<span class="muted">اختر الصالون</span>`}</div>${fixed ? '' : icon('chevD', 'sm')}`;
  return { get value() { return cur; }, markup: html`<div class="field"><span>الصالون</span><button type="button" class="pick" id="${id}" ${fixed ? 'disabled' : ''}>${inner()}</button></div>`, bind(root) { const b = root.querySelector('#' + id); b.addEventListener('click', async () => { const s = await chooseSalon(); if (s) { cur = s; b.innerHTML = String(inner()); onChange?.(s); } }); } };
}

/** Lines of a sale: product, quantity and price, with a running total. items(): [{product_id, quantity, unit_price}] */
export function linesField(products, { value = [], discount = 0, priced = true, onChange } = {}) {
  const lines = value.map((l) => ({ ...l })); let disc = discount || 0; const id = 'ln' + Math.random().toString(36).slice(2, 8); const active = products.filter((p) => p.active || lines.some((l) => l.product_id === p.id));
  const calc = () => priceSale(lines, disc);
  const drawSum = (el) => { const t = calc(); $('[data-sum]', el).innerHTML = lines.length && priced ? String(html`<div class="sum"><div><span class="muted">المجموع</span><span>${money(t.subtotal)}</span></div><div class="tot"><span>الإجمالي</span><span data-total>${money(t.total)}</span></div></div>`) : ''; $('[data-disc]', el)?.classList.toggle('hidden', !lines.length); onChange?.(t); };
  const draw = (el) => {
    $('[data-lines]', el).innerHTML = lines.map((l, i) => { const p = products.find((x) => x.id === l.product_id); return String(html`<div class="line" data-i="${i}"><div class="top"><b class="grow">${p?.name || l.name}</b><button type="button" class="icon-btn" data-rm aria-label="حذف">${icon('trash', 'sm')}</button></div><div class="field"><span>الكمية</span><div class="stepper"><button type="button" data-step="1" aria-label="زيادة">+</button><input data-f="quantity" type="number" inputmode="decimal" min="0" step="any" value="${l.quantity}"><button type="button" data-step="-1" aria-label="إنقاص">−</button></div></div>${priced ? html`<label class="field"><span>السعر</span><input data-f="unit_price" type="number" inputmode="decimal" min="0" step="any" value="${l.unit_price}"></label>` : ''}</div>`); }).join(''); drawSum(el);
  };
  return {
    markup: html`<div class="stack" id="${id}"><div class="stack" data-lines style="gap:10px"></div><button type="button" class="btn block gold" data-add>${icon('plus', 'sm')} إضافة منتج</button>${priced ? html`<label class="field hidden" data-disc><span>الخصم (اختياري)</span><input type="number" inputmode="decimal" min="0" step="any" value="${disc || ''}" placeholder="0" data-d></label>` : ''}<div data-sum></div></div>`,
    bind(root) {
      const el = root.querySelector('#' + id); draw(el);
      $('[data-add]', el).addEventListener('click', async () => {
        const p = await sheet({ title: 'اختر المنتج', body: html`<div class="stack"><div class="search">${icon('search', 'sm')}<input data-q placeholder="اسم المنتج أو الرمز"></div><div class="list" data-l></div></div>`, onMount: (s, close) => { const list = () => { const q = $('[data-q]', s).value, k = nameKey(q); $('[data-l]', s).innerHTML = active.filter((x) => x.active && (!q || nameKey(x.name).includes(k) || (x.sku || '').toLowerCase().includes(q.toLowerCase()))).map((x) => String(html`<button type="button" class="row" data-id="${x.id}">${x.image_file_id ? html`<span class="av sq"><img src="/api/files/${x.image_file_id}" alt=""></span>` : html`<span class="ic-box">${icon('box')}</span>`}<div class="t grow">${x.name}</div><span class="amt">${money(x.price)}</span></button>`)).join('') || String(empty(active.length ? 'لا توجد نتيجة' : 'لا توجد منتجات بعد. أضفها من صفحة المنتجات', 'box')); }; list(); $('[data-q]', s).addEventListener('input', list); $('[data-l]', s).addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) close(active.find((x) => x.id === b.dataset.id)); }); } });
        if (!p) return; const l = lines.find((x) => x.product_id === p.id); if (l) l.quantity = round2(Number(l.quantity) + 1); else lines.push({ product_id: p.id, name: p.name, quantity: 1, unit_price: p.price }); draw(el);
      });
      el.addEventListener('click', (e) => { const box = e.target.closest('[data-i]'); if (!box) return; const l = lines[box.dataset.i]; if (e.target.closest('[data-rm]')) { lines.splice(Number(box.dataset.i), 1); draw(el); } const st = e.target.closest('[data-step]'); if (st) { l.quantity = Math.max(1, round2(Number(l.quantity || 0) + Number(st.dataset.step))); $('[data-f=quantity]', box).value = l.quantity; drawSum(el); } });
      el.addEventListener('input', (e) => { const box = e.target.closest('[data-i]'); if (box && e.target.dataset.f) { lines[box.dataset.i][e.target.dataset.f] = e.target.value === '' ? 0 : Number(e.target.value); drawSum(el); } if (e.target.matches('[data-d]')) { disc = Number(e.target.value) || 0; drawSum(el); } });
    },
    items: () => lines.map(({ product_id, quantity, unit_price }) => ({ product_id, quantity, unit_price })), get discount() { return disc; }, get total() { return calc().total; },
  };
}
export const paymentInputs = (prefix = '', { amount = '' } = {}) => html`<div class="form-2">${field('المبلغ', inp(prefix + 'amount', amount, { type: 'number', step: 'any', min: 0, ph: '0' }))}${field('طريقة الدفع', sel(prefix + 'method', PAY_METHODS, PAY_METHODS[0]))}<div class="full">${field('رقم المرجع (اختياري)', inp(prefix + 'reference', '', { attrs: 'dir="ltr"' }))}</div></div>`;

/** Period chips with a custom range. onChange({from, to, key}) */
export const PERIODS = { today: 'اليوم', week: 'هذا الأسبوع', month: 'هذا الشهر', last_month: 'الشهر السابق', year: 'هذه السنة' };
export function periodBar(value = 'month', { all = false } = {}) {
  const opts = { ...(all ? { all: 'كل الفترات' } : {}), ...PERIODS, custom: 'فترة محددة' };
  return { markup: html`<div class="stack" data-period>${chips('period', opts, value)}<div class="form-2 hidden" data-custom>${field('من', inp('from', '', { type: 'date' }))}${field('إلى', inp('to', '', { type: 'date' }))}</div></div>`, initial: value === 'all' ? {} : periodRange(value, state.today), bind(root, onChange) { const box = root.querySelector('[data-period]'), c = $('[data-custom]', box); bindChips(box, 'period', (v) => { c.classList.toggle('hidden', v !== 'custom'); if (v === 'custom') { const [f, t] = $$('input', c); if (f.value && t.value) onChange({ from: f.value, to: t.value }); } else onChange(v === 'all' ? {} : periodRange(v, state.today)); }); c.addEventListener('change', () => { const [f, t] = $$('input', c); if (f.value && t.value && f.value <= t.value) onChange({ from: f.value, to: t.value }); }); } };
}
export async function staffSelect(name, value, { empty: e = 'كل الموظفين', label = 'الموظف', none = false } = {}) {
  if (!can('salons.view_all') && !can('employees.view')) return ''; const l = await lookups.staff(); return field(label, sel(name, [...l.filter((u) => u.active || u.id === value).map((u) => ({ v: u.id, l: u.full_name })), ...(none ? [{ v: 'none', l: 'بدون موظف' }] : [])], value, { empty: e }));
}
/** A Zoho invoice goes by its Zoho number. */
export const invNo = (i) => (i.source === 'accounting' && i.external_number ? i.external_number : `#${i.number}`);
export const invoiceRow = (i, badge) => html`<a class="row" href="#/invoices/${i.id}"><div class="grow"><div class="t">${i.salon_name || `فاتورة ${invNo(i)}`}</div><div class="d"><bdi>${invNo(i)}</bdi>${i.external_number && i.source !== 'accounting' ? ` • ${i.external_number}` : ''} • ${date(i.issued_on)}</div>${i.items_text ? html`<div class="d">${i.items_text}</div>` : ''}${i.employee ? html`<div class="d">${i.employee}</div>` : ''}</div><div class="end"><span class="amt">${money(i.total)}</span>${badge}${i.stage === 'invoice' && i.paid > 0 && i.total - i.paid > 0.004 ? html`<span class="d">المتبقي <span class="num">${n(round2(i.total - i.paid))}</span></span>` : ''}</div></a>`;
export const paymentRow = (p) => html`<button type="button" class="row" data-pay="${p.id}"><div class="grow"><div class="t">${p.salon_name || p.method}</div><div class="d">#${p.number} • ${date(p.paid_on)}${p.salon_name ? ` • ${p.method}` : ''}</div>${p.employee ? html`<div class="d">${p.employee}</div>` : ''}</div><div class="end"><span class="amt">${money(p.amount)}</span>${p.voided ? html`<span class="badge">ملغى</span>` : p.proof ? icon('image', 'sm') : ''}</div></button>`;
