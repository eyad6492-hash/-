// Personal page of every employee: today, route, targets and quick actions.
import { html, mount, icon, money, n, kpi, progress, date, empty } from '../ui.js';
import { get } from '../api.js';
import { state, can, quickGrid } from '../app.js';
import { TARGET_METRICS, mapsNavigate } from '../shared.js';

export const targetText = (t) => (['sales', 'collections'].includes(t.metric) ? money(t.actual) : html`<span class="num">${n(t.actual)}</span>`);
export function targetCard(t, { title, dark = false, prev } = {}) {
  const isMoney = ['sales', 'collections'].includes(t.metric), f = (v) => (isMoney ? money(v) : html`<span class="num">${n(v)}</span>`);
  return html`<div class="kpi ${dark ? 'dark' : ''}"><div class="rowx between"><span class="lbl">${title || t.product || TARGET_METRICS[t.metric]}</span><b class="num">${n(t.percent)}%</b></div><div class="val">${f(t.actual)}</div><div class="sub" style="margin-bottom:8px">من ${f(t.value)}</div>${progress(t.percent)}<div class="sub" style="margin-top:8px">${t.remaining ? html`المتبقي ${f(t.remaining)}${t.days_left ? html`، المطلوب يومياً ${f(t.daily_needed)} لمدة ${t.days_left} يوم` : '، انتهت الفترة'}` : html`<span class="up">تم تحقيق الهدف</span>`}</div>${prev ? html`<div class="sub">الفترة السابقة: ${f(prev.actual)} من ${f(prev.value)} (${n(prev.percent)}%)</div>` : ''}</div>`;
}
export async function render(el) {
  const [d, a] = await Promise.all([get('/api/me/home'), get('/api/alerts')]); const m = d.month || {}; const plan = d.plans[0], next = plan?.next;
  mount(el, html`
    <div><h2 style="font-size:21px">أهلاً ${state.user.full_name.split(' ')[0]}</h2><p class="muted">${date(state.today)}</p></div>
    ${plan ? html`<div class="kpi dark"><div class="rowx between"><span class="lbl">مسار اليوم</span><span class="num">${plan.done}/${plan.stops}</span></div><div class="val" style="font-size:19px">${next ? `التالي: ${next.name}` : 'اكتملت كل المحطات'}</div><div style="margin:8px 0 12px">${progress(plan.stops ? (plan.done / plan.stops) * 100 : 0)}</div><div class="rowx wrap">${next?.lat != null ? html`<a class="btn gold grow" href="${mapsNavigate(next.lat, next.lng)}" target="_blank" rel="noopener">${icon('navigation', 'sm')} ابدأ التوجيه</a>` : ''}<a class="btn grow" href="#/routes/${plan.id}">فتح المسار</a></div></div>` : ''}
    ${quickGrid()}
    <div class="grid g3">${kpi('زيارات اليوم', html`<span class="num">${n(d.day.visits)}</span>`)}${can('sales.view') ? kpi('مبيعات اليوم', money(d.day.sales)) : ''}${can('payments.view') ? kpi('تحصيل اليوم', money(d.day.collections)) : ''}</div>
    <div class="sec-t">أهدافي هذا الشهر</div>
    ${d.targets.length ? html`<div class="cols">${d.targets.map((t) => targetCard(t))}</div>` : html`<div class="card">${empty('لم يُحدد لك هدف لهذا الشهر بعد', 'target')}</div>`}
    <div class="card"><div class="card-h"><span>هذا الشهر</span><a href="#/performance">التفاصيل</a></div><div class="grid g3">${kpi('الزيارات', n(m.visits || 0))}${can('sales.view') ? kpi('المبيعات', money(m.sales || 0)) : ''}${can('payments.view') ? kpi('التحصيل', money(m.collections || 0)) : ''}</div></div>
    ${alertsCard(a.groups)}`);
}
export const alertsCard = (groups) => (groups.length ? html`<div class="card"><div class="card-h"><span>تحتاج متابعة</span><a href="#/alerts">الكل</a></div><div class="list flat">${groups.slice(0, 6).map((g) => html`<a class="row" href="#/alerts?type=${g.type}"><span class="ic-box">${icon('alert')}</span><div class="grow"><div class="t">${g.title}</div>${g.amount ? html`<div class="d">${money(g.amount)}</div>` : ''}</div><span class="badge gold num">${g.count}</span></a>`)}</div></div>` : '');
