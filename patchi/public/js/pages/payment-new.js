import { html, mount, $, field, inp, sel, ta, toast, formData, newKey, busy, icon, money, date, n } from '../ui.js';
import { get, post, qs } from '../api.js';
import { state, can, go } from '../app.js';
import { round2 } from '../shared.js';
import { photosField } from '../media.js';
import { salonField, paymentInputs, staffSelect } from './common.js';
import { saveWithCredit } from './sale-new.js';

export async function render(el, { query }) {
  const salon = query.salon ? (await get(`/api/salons/${query.salon}`)).salon : null; const key = newKey(); let sent = null; const files = photosField({ labels: ['proof'], docs: true, title: 'صورة إثبات الدفع (اختياري)', max: 4 });
  const pick = salonField(salon, () => info());
  mount(el, html`<form class="stack" style="max-width:680px;margin-inline:auto;width:100%" novalidate><div class="card form-grid">${pick.markup}<div data-info></div></div><div class="card form-grid">${paymentInputs()}<div class="form-2">${field('تاريخ التحصيل', inp('paid_on', state.today, { type: 'date', attrs: `max="${state.today}"` }))}<div data-inv></div></div></div>
    <div class="card form-grid">${can('photos.upload') ? files.markup : ''}${field('ملاحظات', ta('notes', '', '', 2))}${await staffSelect('user_id', state.user.id, { empty: 'أنا', label: 'الموظف الذي حصّل' })}</div><div class="sticky-save"><button class="btn primary lg block">${icon('check')} حفظ التحصيل</button></div></form>`);
  const f = $('form', el); pick.bind(el); if (can('photos.upload')) files.bind(el);
  async function info() {
    if (!pick.value) return; const [d, open] = await Promise.all([get(`/api/salons/${pick.value.id}`), can('invoices.view') || can('sales.view') ? get('/api/invoices' + qs({ salon_id: pick.value.id, status: 'open', size: 100 })) : { items: [] }]); const b = d.summary.balance;
    mount($('[data-info]', el), b === null ? '' : html`<div class="kpi dark"><div class="lbl">${b < 0 ? 'رصيد للصالون' : 'المتبقي على الصالون'}</div><div class="val">${money(Math.abs(b))}</div></div>`);
    mount($('[data-inv]', el), open.items.length ? field('على فاتورة محددة', sel('invoice_id', open.items.map((i) => ({ v: i.id, l: `#${i.number} بتاريخ ${date(i.issued_on)}، المتبقي ${n(round2(i.total - i.paid))}` })), query.invoice, { empty: 'تلقائي (الأقدم أولاً)' })) : '');
    const setAmt = () => { const i = open.items.find((x) => x.id === f.invoice_id?.value); if (i) f.amount.value = round2(i.total - i.paid); }; f.invoice_id?.addEventListener('change', setAmt); if (query.invoice) setAmt();
  }
  await info();
  f.addEventListener('submit', (e) => { e.preventDefault(); busy($('.sticky-save .btn', el), async () => {
    const b = formData(f); if (!pick.value) return toast('اختر الصالون', 'err'); if (!(b.amount > 0)) return toast('أدخل المبلغ', 'err'); sent ||= await files.upload();
    const r = await saveWithCredit((x) => post('/api/payments', { ...b, user_id: b.user_id || undefined, invoice_id: b.invoice_id || null, salon_id: pick.value.id, files: sent, client_key: key, ...x })); if (r) { toast('تم تسجيل التحصيل'); go(`#/salons/${pick.value.id}?tab=payments`, { replace: true }); } return undefined;
  }); });
}
