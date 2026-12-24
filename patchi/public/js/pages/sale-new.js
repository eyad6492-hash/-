import { html, mount, $, field, inp, sel, ta, toast, confirmBox, formData, newKey, busy, icon } from '../ui.js';
import { get, post, lookups } from '../api.js';
import { state, can, go } from '../app.js';
import { photosField } from '../media.js';
import { salonField, linesField, paymentInputs, staffSelect } from './common.js';

/** Saves and, when the money is more than what is due, asks once whether the rest becomes credit. */
export async function saveWithCredit(send) { try { return await send({}); } catch (e) { if (e.code !== 'over_balance' || !(await confirmBox(`${e.message}\nتُسجل الزيادة كرصيد للصالون.`, { ok: 'نعم، سجّلها رصيداً', title: 'المبلغ أكبر من المتبقي' }))) { if (e.code === 'over_balance') return null; throw e; } return send({ allow_credit: true }); } }

export async function render(el, { query }) {
  const products = await lookups.products(); const salon = query.salon ? (await get(`/api/salons/${query.salon}`)).salon : null; const key = newKey(); let sent = null;
  const pick = salonField(salon, null), lines = linesField(products, { onChange: (t) => { const p = $('[data-paybtn]', el); if (p) p.dataset.total = t.total; } }), files = photosField({ labels: ['document'], docs: true, title: 'مرفقات (اختياري)', max: 5 });
  mount(el, html`<form class="stack" style="max-width:680px;margin-inline:auto;width:100%" novalidate>
    <div class="card form-grid">${pick.markup}</div><div class="card"><h3>المنتجات</h3>${lines.markup}</div>
    <div class="card form-grid"><div class="form-2">${field('التاريخ', inp('issued_on', state.today, { type: 'date', attrs: `max="${state.today}"` }))}${field('نوع العملية', sel('stage', { invoice: 'بيع', order: 'طلب (لم يُسلّم بعد)' }, 'invoice'))}</div></div>
    ${can('payments.create') ? html`<div class="card form-grid" data-pay><div class="card-h" style="margin:0"><span>المبلغ المدفوع الآن</span><button type="button" class="btn sm" data-paybtn>كامل المبلغ</button></div>${paymentInputs('pay_')}<small class="muted">اتركه فارغاً إذا لم يدفع الآن، ويُسجل المتبقي على الصالون.</small></div>` : ''}
    <div class="card"><details class="fold"><summary>خيارات إضافية</summary><div class="form-grid"><div class="form-2">${field('تاريخ الاستحقاق', inp('due_on', '', { type: 'date' }))}${field('رقم الفاتورة المحاسبية', inp('external_number', '', { attrs: 'dir="ltr"' }))}</div>${await staffSelect('user_id', state.user.id, { empty: 'أنا' })}${field('ملاحظات', ta('notes'))}${can('photos.upload') ? files.markup : ''}</div></details></div>
    <div class="sticky-save"><button class="btn primary lg block">${icon('check')} حفظ العملية</button></div></form>`);
  const f = $('form', el); pick.bind(el); lines.bind(el); if (can('photos.upload')) files.bind(el);
  $('[data-paybtn]', el)?.addEventListener('click', () => { f.pay_amount.value = lines.total || ''; }); f.stage.addEventListener('change', () => $('[data-pay]', el)?.classList.toggle('hidden', f.stage.value === 'order'));
  f.addEventListener('submit', (e) => {
    e.preventDefault(); busy($('.sticky-save .btn', el), async () => {
      const b = formData(f); if (!pick.value) return toast('اختر الصالون', 'err'); if (!lines.items().length) return toast('أضف منتجاً واحداً على الأقل', 'err'); sent ||= await files.upload();
      const body = { salon_id: pick.value.id, items: lines.items(), discount: lines.discount, issued_on: b.issued_on, due_on: b.due_on || null, stage: b.stage, external_number: b.external_number, notes: b.notes, user_id: b.user_id || undefined, files: sent, client_key: key, ...(query.visit ? { visit_id: query.visit } : {}) }; const pay = b.stage === 'invoice' && b.pay_amount ? { amount: b.pay_amount, method: b.pay_method, reference: b.pay_reference } : null;
      const r = await saveWithCredit((x) => post('/api/sales', { ...body, ...(pay ? { payment: { ...pay, ...x } } : {}) })); if (!r) return undefined; toast('تم حفظ العملية'); go(`#/invoices/${r.id}`, { replace: true }); return undefined;
    });
  });
}
