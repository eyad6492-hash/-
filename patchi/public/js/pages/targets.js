import { html, mount, $, icon, pageHead, empty, field, inp, sel, toast, formSheet, confirmBox, monthName, avatar } from '../ui.js';
import { get, put, del, lookups } from '../api.js';
import { can, state } from '../app.js';
import { TARGET_METRICS, addMonths } from '../shared.js';
import { targetCard } from './my-day.js';

export async function render(el, { query }) {
  let period = query.period || state.today.slice(0, 7); const manage = can('targets.manage');
  const load = async () => {
    const d = await get(`/api/targets?period=${period}`); const year = period.length === 4; const prev = (t) => d.previous.find((x) => x.metric === t.metric && x.user_id === t.user_id && x.product_id === t.product_id); const card = (t) => html`<div style="position:relative">${targetCard(t, { title: t.product ? `كمية ${t.product}` : TARGET_METRICS[t.metric], prev: prev(t), dark: !t.user_id && t.metric === 'sales' })}${manage ? html`<div class="rowx" style="margin-top:6px"><button class="btn sm ghost" data-edit="${t.id}">${icon('edit', 'sm')} تعديل</button><button class="btn sm ghost" data-del="${t.id}">${icon('trash', 'sm')} حذف</button></div>` : ''}</div>`;
    const company = d.items.filter((t) => !t.user_id), by = {}; d.items.filter((t) => t.user_id).forEach((t) => (by[t.user_id] ||= []).push(t));
    mount(el, html`${pageHead('الأهداف', '', manage ? html`<button class="btn primary" data-new>${icon('plus', 'sm')} هدف جديد</button>` : '')}<div class="rowx wrap"><div class="chips wrap" data-kind><button class="chip ${year ? '' : 'active'}" data-v="m">شهري</button><button class="chip ${year ? 'active' : ''}" data-v="y">سنوي</button></div><div class="rowx"><button class="icon-btn" data-step="-1" aria-label="السابق">${icon('chevR')}</button><b style="min-width:120px;text-align:center">${year ? period : monthName(period)}</b><button class="icon-btn" data-step="1" aria-label="التالي">${icon('chevL')}</button></div></div>
      ${company.length ? html`<div class="sec-t">أهداف الشركة</div><div class="cols3">${company.map(card)}</div>` : ''}${Object.values(by).map((l) => html`<div class="sec-t rowx">${avatar(l[0])} ${l[0].employee}</div><div class="cols3">${l.map(card)}</div>`)}${d.items.length ? '' : html`<div class="card">${empty(manage ? 'لا توجد أهداف لهذه الفترة. أضف هدف المبيعات أولاً.' : 'لم يُحدد لك هدف في هذه الفترة', 'target')}</div>`}`);
    $('[data-kind]', el).addEventListener('click', (e) => { const v = e.target.closest('[data-v]')?.dataset.v; if (!v) return; period = v === 'y' ? state.today.slice(0, 4) : state.today.slice(0, 7); load(); });
    el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { const s = Number(b.dataset.step); period = year ? String(Number(period) + s) : addMonths(period, s); load(); }));
    const form = async (t) => {
      const [staff, products] = await Promise.all([lookups.staff(), lookups.products()]);
      const ok = await formSheet({ title: t ? 'تعديل الهدف' : `هدف جديد: ${year ? period : monthName(period)}`, body: html`${t ? html`<p class="b">${t.employee || 'الشركة'}: ${t.product || TARGET_METRICS[t.metric]}</p>` : html`${field('نوع الهدف', sel('metric', TARGET_METRICS, 'sales'))}<div class="hidden" data-p>${field('المنتج', sel('product_id', products.filter((p) => p.active).map((p) => ({ v: p.id, l: p.name })), '', { empty: 'اختر المنتج' }))}</div>${field('لمن', sel('user_id', staff.filter((u) => u.active).map((u) => ({ v: u.id, l: u.full_name })), '', { empty: 'الشركة كاملة' }))}`}${field('قيمة الهدف', inp('value', t?.value, { type: 'number', step: 'any', min: 0, req: true }))}`, onMount: (s, c, f) => f.metric?.addEventListener('change', () => $('[data-p]', s).classList.toggle('hidden', f.metric.value !== 'units')), onSubmit: (b) => put('/api/targets', { period, ...(t ? { metric: t.metric, user_id: t.user_id, product_id: t.product_id } : {}), ...b }) }); if (ok) { toast('تم حفظ الهدف'); load(); }
    };
    $('[data-new]', el)?.addEventListener('click', () => form(null)); el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => form(d.items.find((t) => t.id === b.dataset.edit)))); el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { if (await confirmBox('حذف هذا الهدف؟', { ok: 'حذف', danger: true })) { await del(`/api/targets/${b.dataset.del}`); load(); } }));
  };
  return load();
}
