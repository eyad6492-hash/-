import { html, mount, $, icon, money, n, kpi, delta, pageHead, empty, table, monthName, avatar, badge, dayLabel, chips, bindChips, dateShort } from '../ui.js';
import { get, qs } from '../api.js';
import { can, state } from '../app.js';
import { columns, hbars } from '../charts.js';
import { VISIT_TYPES, VISIT_STATUS, addMonths } from '../shared.js';
import { targetCard } from './my-day.js';

const M = [['sales', 'المبيعات', 1, 'sales.view'], ['collections', 'التحصيلات', 1, 'payments.view'], ['visits', 'الزيارات'], ['salons_visited', 'صوالين تمت زيارتها'], ['new_salons', 'صوالين جديدة'], ['units', 'منتجات مباعة', 0, 'sales.view'], ['debts', 'مديونيات صوالينه', 1, 'debts.view']];
const show = (m) => !m[3] || can(m[3]); const val = (x, m) => (m[2] ? money(x[m[0]]) : html`<span class="num">${n(x[m[0]])}</span>`);
/** Numbers of one employee; also used inside the employee page. */
export function personView(d, x) {
  const days = d.days || []; const f = (k) => days.map((q) => q[k] || 0);
  return html`<div class="grid g4">${M.filter(show).map((m) => kpi(m[1], val(x, m), { sub: x.prev && m[0] !== 'debts' ? delta(x[m[0]], x.prev[m[0]], 'عن الفترة السابقة') : '' }))}${kpi('آخر زيارة', x.last_visit ? dateShort(x.last_visit) : 'لا توجد')}</div>
    ${x.targets.length ? html`<div class="cols3">${x.targets.map((t) => targetCard(t))}</div>` : ''}${days.length && (can('sales.view') || can('payments.view')) ? html`<div class="card"><h3>المبيعات والتحصيل حسب اليوم</h3>${columns({ labels: days.map((q) => q.d.slice(8)), full: days.map((q) => dayLabel(q.d)), unit: 'ر.س', series: [can('sales.view') && { name: 'المبيعات', color: 'var(--c-sales)', values: f('sales') }, can('payments.view') && { name: 'التحصيل', color: 'var(--c-pay)', values: f('collections') }].filter(Boolean) })}</div>` : ''}
    <div class="card"><h3>آخر الزيارات</h3>${d.visits?.length ? html`<div class="list flat">${d.visits.map((v) => html`<a class="row" href="#/visits/${v.id}"><div class="grow"><div class="t">${v.salon_name}</div><div class="d">${dayLabel(v.visit_on)} • ${VISIT_TYPES[v.type]}</div></div>${badge(v.status, VISIT_STATUS[v.status])}</a>`)}</div>` : empty('لا توجد زيارات')}</div>`;
}
export async function render(el, { query }) {
  let month = query.month || state.today.slice(0, 7), metric = 'sales';
  const load = async () => {
    const d = await get('/api/performance' + qs({ month })); const team = d.team; const head = html`<div class="rowx"><button class="icon-btn" data-step="-1" aria-label="السابق">${icon('chevR')}</button><b style="min-width:120px;text-align:center">${monthName(month)}</b><button class="icon-btn" data-step="1" aria-label="التالي" ${month >= state.today.slice(0, 7) ? 'disabled' : ''}>${icon('chevL')}</button></div>`;
    if (!team) mount(el, html`${pageHead('أدائي', '', head)}${personView(d, d.items[0])}`);
    else { const ms = M.filter(show); if (!ms.some((m) => m[0] === metric)) metric = ms[0][0]; const draw = () => { const m = ms.find((q) => q[0] === metric); const l = [...d.items].filter((x) => x[metric] > 0).sort((a, b) => b[metric] - a[metric]); mount($('[data-cmp]', el), l.length ? hbars(l.map((x) => ({ name: x.full_name, value: x[metric], text: val(x, m), href: `#/employees/${x.id}` })), metric === 'collections' ? 'var(--c-pay)' : metric === 'sales' ? 'var(--c-sales)' : 'var(--c-third)') : empty('لا توجد أرقام لهذا الشهر', 'chart')); };
      mount(el, html`${pageHead('أداء الموظفين', '', head)}<div class="card"><h3>مقارنة</h3>${chips('m', Object.fromEntries(ms.map((m) => [m[0], m[1]])), metric)}<div data-cmp style="margin-top:14px"></div></div><div class="list two">${d.items.map((x) => { const t = x.targets.find((q) => q.metric === 'sales') || x.targets[0]; return html`<a class="row" href="#/employees/${x.id}">${avatar(x)}<div class="grow"><div class="t">${x.full_name}${x.active ? '' : html` ${badge('', 'موقوف')}`}</div><div class="d">زيارات ${n(x.visits)}${can('payments.view') ? html` • تحصيل <span class="num">${n(x.collections)}</span>` : ''}</div>${t ? html`<div class="d">الهدف ${n(t.percent)}%</div>` : ''}</div>${can('sales.view') ? html`<span class="amt">${money(x.sales)}</span>` : ''}</a>`; })}</div>
        <div class="card"><h3>جدول المقارنة</h3>${table(['الموظف', ...ms.map((m) => ({ l: m[1], n: 1 }))], d.items.map((x) => [x.full_name, ...ms.map((m) => html`<span class="num">${n(x[m[0]])}</span>`)]))}</div>`); draw(); bindChips(el, 'm', (v) => { metric = v; draw(); }); }
    el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { month = addMonths(month, Number(b.dataset.step)); load(); }));
  };
  return load();
}
