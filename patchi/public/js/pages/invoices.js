import { html, mount, $, icon, money, n, invBadge, pageHead, pagedList, empty, chips, bindChips, debounce, sheet, field, sel, inp } from '../ui.js';
import { get, qs, lookups } from '../api.js';
import { can, state } from '../app.js';
import { periodBar, invoiceRow, staffSelect } from './common.js';

const ST = { '': 'الكل', open: 'غير مكتملة السداد', overdue: 'متأخرة', partial: 'مدفوعة جزئياً', unpaid: 'غير مدفوعة', paid: 'مدفوعة', order: 'طلبات ومسودات', void: 'ملغاة' };
export async function render(el, { query }) {
  const bar = periodBar(query.status ? 'all' : 'month', { all: true }); const f = { status: query.status || '', q: '', user_id: '', city: '', product_id: '', min: '', max: '' }; let range = bar.initial;
  mount(el, html`${pageHead('المبيعات والفواتير', '', can('sales.create') ? html`<a class="btn primary" href="#/sales/new">${icon('plus', 'sm')} عملية بيع</a>` : '')}
    <div class="rowx"><div class="search">${icon('search', 'sm')}<input data-q placeholder="رقم الفاتورة أو اسم الصالون"></div><button class="icon-btn" style="width:48px;height:48px" data-more aria-label="فلاتر">${icon('filter')}</button></div>${bar.markup}${chips('st', ST, f.status)}<div class="grid g3" data-sum></div><div data-list></div>`);
  const load = () => pagedList($('[data-list]', el), (page) => get('/api/invoices' + qs({ ...f, ...range, page })).then((r) => { mount($('[data-sum]', el), html`<div class="kpi"><div class="lbl">${f.status === 'order' ? 'إجمالي الطلبات' : 'إجمالي المبيعات'}</div><div class="val">${money(r.sum.total)}</div><div class="sub">${n(r.total)} عملية</div></div><div class="kpi"><div class="lbl">المدفوع</div><div class="val">${money(r.sum.paid)}</div></div><div class="kpi"><div class="lbl">المتبقي</div><div class="val">${money(r.sum.rest)}</div></div>`); return r; }), (i) => invoiceRow(i, invBadge(i, state.today)), html`<div class="card">${empty('لا توجد عمليات في هذه الفترة', 'receipt')}</div>`, 'two');
  bar.bind(el, (r) => { range = r; load(); }); bindChips(el, 'st', (v) => { f.status = v; load(); }); $('[data-q]', el).addEventListener('input', debounce(() => { f.q = $('[data-q]', el).value; load(); }, 300));
  $('[data-more]', el).addEventListener('click', async () => {
    const [{ cities }, products, staff] = await Promise.all([lookups.salons(), lookups.products(), staffSelect('user_id', f.user_id)]); const zero = { user_id: '', city: '', product_id: '', min: '', max: '' };
    const r = await sheet({ title: 'فلاتر', body: html`<form class="form-grid">${staff}${field('المدينة', sel('city', cities, f.city, { empty: 'كل المدن' }))}${field('المنتج', sel('product_id', products.map((p) => ({ v: p.id, l: p.name })), f.product_id, { empty: 'كل المنتجات' }))}<div class="form-2">${field('المبلغ من', inp('min', f.min, { type: 'number' }))}${field('إلى', inp('max', f.max, { type: 'number' }))}</div></form>`, foot: html`<button class="btn primary" data-ok>تطبيق</button><button class="btn ghost" data-clear>مسح الفلاتر</button>`, onMount: (s, close) => { $('[data-ok]', s).addEventListener('click', () => close(Object.fromEntries(new FormData($('form', s))))); $('[data-clear]', s).addEventListener('click', () => close(zero)); } }); if (r) { Object.assign(f, r); load(); }
  });
  return load();
}
