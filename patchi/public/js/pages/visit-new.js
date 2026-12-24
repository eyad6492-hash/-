// The field form: visit, photos, sale and payment on one page, saved together.
import { html, mount, $, field, inp, sel, ta, toast, formData, newKey, busy, icon, chips, bindChips } from '../ui.js';
import { get, post, lookups } from '../api.js';
import { state, can, go } from '../app.js';
import { VISIT_TYPES } from '../shared.js';
import { photosField, gpsFix } from '../media.js';
import { salonField, linesField, paymentInputs, staffSelect } from './common.js';
import { saveWithCredit } from './sale-new.js';

export async function render(el, { query }) {
  const products = await lookups.products(); const salon = query.salon ? (await get(`/api/salons/${query.salon}`)).salon : null; const key = newKey(); let type = 'sale', when = 'done', sent = null, pos = null;
  const pick = salonField(salon, null, { fixed: !!query.stop }), sale = linesField(products), deliv = linesField(products, { priced: false }), photos = photosField({ title: 'صور الزيارة والمنتجات' });
  mount(el, html`<form class="stack" style="max-width:680px;margin-inline:auto;width:100%" novalidate>
    <div class="card form-grid">${pick.markup}${query.stop ? '' : chips('when', { done: 'زيارة تمت الآن', planned: 'جدولة زيارة قادمة' }, 'done')}<div class="field"><span>نوع الزيارة</span><div class="chips wrap" data-chips="type">${Object.entries(VISIT_TYPES).map(([k, l]) => html`<button type="button" class="chip ${k === type ? 'active' : ''}" data-v="${k}">${l}</button>`)}</div></div></div>
    ${can('photos.upload') ? html`<div class="card" data-done>${photos.markup}</div>` : ''}
    ${can('sales.create') ? html`<div class="card" data-done data-sale><h3>المنتجات المباعة</h3>${sale.markup}<div class="form-grid" style="margin-top:12px">${field('نوع العملية', sel('stage', { invoice: 'بيع وتسليم الآن', order: 'طلب يُسلّم لاحقاً' }, 'invoice'))}</div></div>` : ''}
    <div class="card hidden" data-done data-deliv><h3>المنتجات المسلمة</h3><p class="muted" style="margin-bottom:10px">من طلب أو بيع سابق، ولا تُضاف على الحساب مرة أخرى.</p>${deliv.markup}</div>
    ${can('payments.create') ? html`<div class="card form-grid" data-done><h3 style="margin:0">التحصيل</h3>${paymentInputs('pay_')}<small class="muted">اتركه فارغاً إذا لم تحصّل شيئاً.</small></div>` : ''}
    <div class="card form-grid">${field('ملاحظات', ta('notes'))}<div class="form-2"><div>${field('التاريخ', inp('visit_on', state.today, { type: 'date', attrs: `max="${state.today}"` }))}</div><div>${field('الوقت', inp('visit_time', '', { type: 'time' }))}</div></div>${await staffSelect('user_id', state.user.id, { empty: 'أنا' })}</div>
    <div class="sticky-save"><button class="btn primary lg block">${icon('check')} <span data-btn>حفظ الزيارة</span></button></div></form>`);
  const f = $('form', el); pick.bind(el); sale.bind(el); deliv.bind(el); if (can('photos.upload')) photos.bind(el); gpsFix({ timeout: 12000 }).then((g) => { if (!g.geo_error) pos = g; });
  const sync = () => { el.querySelectorAll('[data-done]').forEach((x) => x.classList.toggle('hidden', when !== 'done')); $('[data-deliv]', el).classList.toggle('hidden', when !== 'done' || type !== 'delivery'); $('[data-sale]', el)?.classList.toggle('hidden', when !== 'done' || type === 'delivery'); $('[data-btn]', el).textContent = when === 'done' ? 'حفظ الزيارة' : 'حفظ الموعد'; if (when === 'done') { f.visit_on.max = state.today; if (f.visit_on.value > state.today) f.visit_on.value = state.today; } else f.visit_on.removeAttribute('max'); };
  bindChips(el, 'when', (v) => { when = v; sync(); }); bindChips(el, 'type', (v) => { type = v; sync(); });
  f.addEventListener('submit', (e) => { e.preventDefault(); busy($('.sticky-save .btn', el), async () => {
    const b = formData(f); if (!pick.value) return toast('اختر الصالون', 'err'); const done = when === 'done'; if (done) sent ||= await photos.upload();
    const body = { salon_id: pick.value.id, type, status: when, visit_on: b.visit_on, visit_time: b.visit_time || null, notes: b.notes, user_id: b.user_id || undefined, client_key: key, stop_id: query.stop, ...(done ? { photos: sent, lat: pos?.lat, lng: pos?.lng } : {}) };
    if (done && type !== 'delivery' && sale.items().length) body.sale = { items: sale.items(), discount: sale.discount, stage: b.stage }; if (done && type === 'delivery' && deliv.items().length) body.items = deliv.items(); const pay = done && b.pay_amount > 0 ? { amount: b.pay_amount, method: b.pay_method, reference: b.pay_reference } : null;
    const r = await saveWithCredit((x) => post('/api/visits', { ...body, ...(pay ? { payment: { ...pay, ...x } } : {}) })); if (r) { toast(done ? 'تم حفظ الزيارة' : 'تم حفظ الموعد'); go(query.plan ? `#/routes/${query.plan}` : `#/visits/${r.id}`, { replace: true }); } return undefined;
  }); });
}
