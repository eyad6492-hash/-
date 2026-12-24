import { html, mount, icon, $, money, n, badge, pageHead, empty, formSheet, field, inp, ta, toast, debounce } from '../ui.js';
import { get, post, put } from '../api.js';
import { can } from '../app.js';
import { nameKey } from '../shared.js';
import { pickOne } from '../media.js';

export async function render(el) {
  const { items } = await get('/api/products'); const edit = can('products.manage'); const reload = () => render(el);
  mount(el, html`${pageHead('المنتجات', `${items.filter((p) => p.active).length} منتج نشط`, edit ? html`<button class="btn primary" data-new>${icon('plus', 'sm')} منتج جديد</button>` : '')}<div class="search">${icon('search', 'sm')}<input data-q placeholder="اسم المنتج أو الرمز"></div><div data-l></div>`);
  const draw = () => { const q = $('[data-q]', el).value, k = nameKey(q); const l = items.filter((p) => !q || nameKey(p.name).includes(k) || (p.sku || '').toLowerCase().includes(q.toLowerCase())); mount($('[data-l]', el), l.length ? html`<div class="list two">${l.map((p) => html`<button type="button" class="row" data-id="${p.id}">${p.image_file_id ? html`<span class="av sq big"><img src="/api/files/${p.image_file_id}" alt="" loading="lazy"></span>` : html`<span class="ic-box">${icon('box')}</span>`}<div class="grow"><div class="t">${p.name}</div><div class="d">${p.sku ? html`<span class="ltr">${p.sku}</span>` : ''}${p.description ? html` ${p.description}` : ''}</div>${edit ? html`<div class="d">بيع منه <span class="num">${n(p.sold)}</span> قطعة</div>` : ''}</div><div class="end"><span class="amt">${money(p.price)}</span>${p.active ? '' : badge('', 'موقوف')}</div></button>`)}</div>` : html`<div class="card">${empty(items.length ? 'لا توجد نتيجة' : 'لا توجد منتجات بعد', 'box')}</div>`); };
  draw(); $('[data-q]', el).addEventListener('input', debounce(draw, 120));
  const form = async (p) => {
    let img = null; const ok = await formSheet({
      title: p ? 'تعديل المنتج' : 'منتج جديد', body: html`${p?.external_id ? html`<p class="note blue">الاسم والسعر والرمز والوصف والحالة من Zoho وتُعدّل هناك.${p.tax_name ? ` الضريبة: ${p.tax_name}${p.tax_percent !== null ? ` ${p.tax_percent}%` : ''}.` : ''}</p>` : ''}<div class="rowx"><span data-img>${p?.image_file_id ? html`<span class="av sq big"><img src="/api/files/${p.image_file_id}" alt=""></span>` : html`<span class="ic-box" style="width:72px;height:72px">${icon('image', 'lg')}</span>`}</span><button type="button" class="btn sm" data-pick>${icon('camera', 'sm')} صورة المنتج</button></div>${field('اسم المنتج', inp('name', p?.name, { req: true }))}<div class="form-2">${field('سعر البيع', inp('price', p?.price, { type: 'number', step: 'any', min: 0, req: true }))}${field('الرمز SKU', inp('sku', p?.sku, { attrs: 'dir="ltr"' }))}</div>${field('الوصف', ta('description', p?.description, '', 2))}${field('معلومات إضافية', ta('details', p?.details, '', 2))}<label class="check"><input type="checkbox" name="active" ${!p || p.active ? 'checked' : ''}> متاح للبيع</label>`,
      onMount: (s) => { if (p?.external_id) ['name', 'price', 'sku', 'description', 'active'].forEach((k) => { $(`[name=${k}]`, s).disabled = true; }); $('[data-pick]', s).addEventListener('click', async () => { const f = await pickOne('product', 900); if (f) { img = f; $('[data-img]', s).innerHTML = `<span class="av sq big"><img src="/api/files/${f}" alt=""></span>`; } }); },
      onSubmit: (b) => { if (img) b.image_file_id = img; return p ? put(`/api/products/${p.id}`, b) : post('/api/products', b); },
    }); if (ok) { toast('تم حفظ المنتج'); reload(); }
  };
  $('[data-new]', el)?.addEventListener('click', () => form(null)); $('[data-l]', el).addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b && edit) form(items.find((p) => p.id === b.dataset.id)); });
}
