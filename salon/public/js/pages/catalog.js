// Admin: services & products, price, independent commission per item (percent / fixed), per-barber overrides, stock.
import { html, icon, mount, money, n, dateTime, badge, empty, toast, formSheet, sheet, field, inp, sel } from '../ui.js';
import { get, post, put, qs, lookups } from '../api.js';
import { setTitle, go, refresh } from '../app.js';
import { COMMISSION_TYPES, commissionLabel, lineCommission } from '../shared.js';

const KIND = { service: 'خدمات الحلاقة', product: 'المنتجات' };
const MOVE = { sale: 'بيع', sale_edit: 'تعديل فاتورة', return: 'إرجاع (فاتورة مرفوضة)', adjust: 'تعديل يدوي' };

export async function render(view, { query, isCurrent }) {
  setTitle('الخدمات والمنتجات');
  const kind = query.kind === 'product' ? 'product' : 'service';
  const d = await get('/api/catalog?manage=1');
  if (!isCurrent()) return;
  const list = d.items.filter((i) => i.kind === kind);
  const lowCount = d.items.filter((i) => i.kind === 'product' && i.track_stock && i.active && i.low_stock_at !== null && i.stock_qty <= i.low_stock_at).length;
  mount(view, html`
    <div class="page-head"><div><h2>الخدمات والمنتجات والعمولات</h2><p>عمولة مستقلة لكل خدمة ولكل منتج — نسبة مئوية أو مبلغ ثابت</p></div>
      <div class="actions"><button class="btn primary" data-new>${icon('plus', 'sm')} ${kind === 'service' ? 'إضافة خدمة' : 'إضافة منتج'}</button></div></div>
    <div class="chips" style="margin-bottom:12px">
      <a class="chip ${kind === 'service' ? 'active' : ''}" href="#/catalog?kind=service">${icon('scissors', 'sm')} ${KIND.service} (${d.items.filter((i) => i.kind === 'service').length})</a>
      <a class="chip ${kind === 'product' ? 'active' : ''}" href="#/catalog?kind=product">${icon('box', 'sm')} ${KIND.product} (${d.items.filter((i) => i.kind === 'product').length})${lowCount ? html` <span class="badge red" style="height:20px">${lowCount} منخفض</span>` : ''}</a></div>
    <div class="hint" style="margin-bottom:12px">تُثبَّت العمولة على كل فاتورة لحظة إصدارها — تعديل العمولة أو السعر هنا يطبّق على الفواتير الجديدة فقط ولا يغيّر الفواتير أو المستحقات السابقة.</div>
    <div class="list">${list.length ? list.map((i) => html`<div class="row click" data-id="${i.id}" style="${i.active ? '' : 'opacity:.55'}">
      <span class="thumb" style="display:grid;place-items:center;color:var(--gold-2)">${icon(i.kind === 'service' ? 'scissors' : 'box')}</span>
      <div class="main"><div class="t">${i.name} ${i.active ? '' : html`<span class="badge">موقوف</span>`}</div>
        <div class="s"><span>عمولة <b class="gold">${commissionLabel(i.commission_type, i.commission_value)}</b> = <span class="num">${n(lineCommission(i.commission_type, i.commission_value, i.price, 1))}</span> ر.س للوحدة</span>
          ${i.overrides ? html`<span class="badge violet" style="height:20px">${i.overrides} عمولة خاصة</span>` : ''}
          ${i.kind === 'product' ? (i.track_stock ? html`<span class="${i.low_stock_at !== null && i.stock_qty <= i.low_stock_at ? 'bad-t' : ''}">المخزون <b class="num">${i.stock_qty}</b></span>` : html`<span class="muted">بدون تتبع مخزون</span>`) : ''}</div></div>
      <div class="end"><b>${money(i.price)}</b></div></div>`) : empty(kind === 'service' ? 'لا توجد خدمات — أضف خدمات الحلاقة وعمولة كل خدمة' : 'لا توجد منتجات — أضف المنتجات وعمولة كل منتج', kind === 'service' ? 'scissors' : 'box')}</div>`);
  view.querySelector('[data-new]').addEventListener('click', () => itemForm(null, kind));
  view.querySelectorAll('[data-id]').forEach((r) => r.addEventListener('click', () => detail(r.dataset.id)));
}

function itemForm(it, kind) {
  const isNew = !it;
  return formSheet({
    title: isNew ? (kind === 'service' ? 'إضافة خدمة' : 'إضافة منتج') : `تعديل: ${it.name}`,
    submit: 'حفظ',
    body: html`<div class="form-grid two">
      ${field('الاسم *', inp('name', it?.name, { req: true, ph: kind === 'service' ? 'قص الشعر' : 'واكس' }), 'full')}
      ${field('السعر (ر.س) *', inp('price', it?.price, { type: 'number', step: '0.01', min: 0.01, req: true }))}
      ${field('ترتيب الظهور', inp('sort', it?.sort ?? 0, { type: 'number' }))}
      ${field('نوع العمولة *', sel('commission_type', COMMISSION_TYPES, it?.commission_type || 'percent'))}
      ${field('قيمة العمولة *', inp('commission_value', it?.commission_value ?? '', { type: 'number', step: '0.01', min: 0, req: true }))}
      <div class="hint full" data-prev></div>
      ${kind === 'product' ? html`
        <label class="check full"><input type="checkbox" name="track_stock" ${it?.track_stock ? 'checked' : ''}> تتبع المخزون (خصم تلقائي عند البيع ومنع البيع عند النفاد)</label>
        ${isNew ? field('الكمية الحالية بالمخزون', inp('stock_qty', 0, { type: 'number', min: 0 })) : ''}
        ${field('تنبيه عند انخفاض المخزون إلى', inp('low_stock_at', it?.low_stock_at ?? '', { type: 'number', min: 0, ph: 'اختياري' }))}` : ''}
      ${!isNew ? html`<label class="check full"><input type="checkbox" name="active" ${it.active ? 'checked' : ''}> متاح للحلاقين</label>` : ''}
    </div>`,
    onMount: (el) => {
      const upd = () => {
        const p = Number(el.querySelector('[name=price]').value || 0), t = el.querySelector('[name=commission_type]').value, v = Number(el.querySelector('[name=commission_value]').value || 0);
        el.querySelector('[data-prev]').innerHTML = p > 0 ? `عند بيع وحدة واحدة بسعر <b class="num">${n(p)}</b> ر.س: عمولة الحلاق <b class="gold num">${n(lineCommission(t, v, p, 1))}</b> ر.س وللمحل <b class="num">${n(p - lineCommission(t, v, p, 1))}</b> ر.س` : 'أدخل السعر لمعاينة العمولة';
      };
      el.querySelectorAll('[name=price],[name=commission_type],[name=commission_value]').forEach((x) => x.addEventListener('input', upd)); upd();
    },
    onSubmit: async (b) => {
      if (isNew) await post('/api/catalog', { ...b, kind }); else { delete b.stock_qty; await put(`/api/catalog/${it.id}`, b); }
      toast('تم الحفظ'); refresh();
    },
  });
}

async function detail(id) {
  const d = await get(`/api/catalog/${id}`);
  const it = d.item;
  sheet({
    title: it.name, wide: true,
    body: html`<div class="grid g3" style="gap:8px">
        <div class="kpi"><div class="lbl">السعر</div><div class="val">${money(it.price)}</div></div>
        <div class="kpi"><div class="lbl">العمولة الافتراضية</div><div class="val gold" style="font-size:18px">${commissionLabel(it.commission_type, it.commission_value)}</div></div>
        <div class="kpi"><div class="lbl">${it.kind === 'product' ? 'المخزون' : 'الحالة'}</div><div class="val" style="font-size:18px">${it.kind === 'product' ? (it.track_stock ? html`<span class="num">${it.stock_qty}</span>` : 'بدون تتبع') : (it.active ? 'متاحة' : 'موقوفة')}</div></div></div>
      <div class="grid g3" style="gap:8px;margin-top:8px">
        <div class="kpi"><div class="lbl">مبيعات (غير المرفوضة)</div><div class="val" style="font-size:18px">${money(d.sales.sales)}</div><div class="sub"><span class="num">${d.sales.qty}</span> وحدة • ${d.sales.invoices} فاتورة</div></div>
        <div class="kpi"><div class="lbl">عمولات مدفوعة عليها</div><div class="val" style="font-size:18px">${money(d.sales.commission)}</div></div></div>
      <h4 style="margin:16px 0 8px">عمولات خاصة لحلاقين محددين</h4>
      <div class="list">${d.overrides.length ? d.overrides.map((o) => html`<div class="row"><div class="main"><div class="t">${o.full_name}</div><div class="s"><span class="gold">${commissionLabel(o.commission_type, o.commission_value)}</span></div></div>
        <button class="btn sm ghost" type="button" data-rm="${o.user_id}">${icon('trash', 'sm')}</button></div>`) : html`<div class="muted" style="font-size:13px">جميع الحلاقين يأخذون العمولة الافتراضية.</div>`}</div>
      <button class="btn sm" type="button" data-ov style="margin-top:8px">${icon('plus', 'sm')} عمولة خاصة لحلاق</button>
      ${it.kind === 'product' && it.track_stock ? html`<h4 style="margin:16px 0 8px">حركة المخزون</h4>
        <button class="btn sm" type="button" data-stock>${icon('box', 'sm')} إضافة / خصم مخزون</button>
        <div class="list" style="margin-top:8px">${d.movements.map((m) => html`<div class="row" style="padding:8px 10px"><div class="main"><div class="t" style="font-size:13.5px">${MOVE[m.reason] || m.reason} <b class="num ${m.change < 0 ? 'bad-t' : 'ok-t'}">${m.change > 0 ? '+' : ''}${m.change}</b></div>
          <div class="s"><span>${dateTime(m.created_at)}</span><span>${m.by_name || ''}</span>${m.note ? html`<span>${m.note}</span>` : ''}<span>الرصيد <span class="num">${m.balance_after}</span></span></div></div></div>`)}</div>` : ''}`,
    foot: html`<button class="btn primary" type="button" data-edit>${icon('edit', 'sm')} تعديل السعر والعمولة</button>`,
    onMount: (el, close) => {
      el.querySelector('[data-edit]').addEventListener('click', () => { close(); itemForm(it, it.kind); });
      el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', async () => { await put(`/api/catalog/${it.id}/overrides`, { user_id: b.dataset.rm, remove: true }); toast('تم الحذف'); close(); detail(id); }));
      el.querySelector('[data-ov]').addEventListener('click', async () => {
        const staff = (await lookups.staff()).filter((s) => s.works_shifts && s.active);
        close();
        formSheet({
          title: `عمولة خاصة — ${it.name}`, submit: 'حفظ',
          body: html`${field('الحلاق', sel('user_id', staff.map((s) => ({ v: s.id, l: s.full_name })), '', { req: true, empty: 'اختر' }))}
            <div class="form-grid two">${field('نوع العمولة', sel('commission_type', COMMISSION_TYPES, it.commission_type))}${field('القيمة', inp('commission_value', '', { type: 'number', step: '0.01', min: 0, req: true }))}</div>
            <div class="hint">تطبق على فواتير هذا الحلاق الجديدة لهذا العنصر فقط بدلاً من العمولة الافتراضية.</div>`,
          onSubmit: async (b) => { await put(`/api/catalog/${it.id}/overrides`, b); toast('تم الحفظ'); detail(id); refresh(); },
        });
      });
      el.querySelector('[data-stock]')?.addEventListener('click', () => { close(); formSheet({
        title: `المخزون — ${it.name} (الحالي ${it.stock_qty})`, submit: 'حفظ',
        body: html`${field('الكمية (+ للإضافة، − للخصم)', inp('change', '', { type: 'number', req: true, ph: 'مثال: 10 أو -2' }))}${field('السبب *', inp('note', '', { req: true, ph: 'استلام بضاعة / تالف / جرد' }))}`,
        onSubmit: async (b) => { const r = await post(`/api/catalog/${it.id}/stock`, b); toast(`المخزون الآن ${r.stock_qty}`); refresh(); detail(id); },
      }); });
    },
  });
}
