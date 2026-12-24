import { html, mount, money, n, kpi, delta, invBadge, badge, dateShort, date, dateTime, monthName, empty } from '../ui.js';
import { get } from '../api.js';
import { columns, hbars } from '../charts.js';
import { state, quickGrid } from '../app.js';
import { VISIT_TYPES, PHOTO_LABELS, addMonths } from '../shared.js';
import { targetCard, alertsCard } from './my-day.js';

const latest = (title, href, rows, none) => html`<div class="card"><div class="card-h"><span>${title}</span>${href ? html`<a href="${href}">الكل</a>` : ''}</div>${rows.length ? html`<div class="list flat">${rows}</div>` : empty(none)}</div>`;
export async function render(el) {
  const [d, a] = await Promise.all([get('/api/dashboard'), get('/api/alerts')]); const s = d.sales, c = d.collections, v = d.visits, sr = d.series, L = d.latest;
  const short = d.months.map((m) => dateShort(m + '-01').replace(/^\d+\s*/, '')), full = d.months.map(monthName); const has = (x) => x && x.some((q) => q > 0); const bars = (list) => list.map((x) => ({ name: x.full_name, value: x.v, text: money(x.v), href: `#/employees/${x.id}` }));
  mount(el, html`
    <div class="rowx between wrap"><div><h2 style="font-size:21px">أهلاً ${state.user.full_name.split(' ')[0]}</h2><p class="muted">${date(d.today)}</p></div></div>
    <div class="grid g4">
      ${s ? kpi('مبيعات هذا الشهر', money(s.month), { dark: true, href: '#/invoices', sub: delta(s.month, s.prev_same, 'عن نفس الفترة من الشهر السابق') || `الشهر السابق ${n(s.prev)}`, id: 'sales' }) : ''}
      ${c ? kpi('تحصيل هذا الشهر', money(c.month), { dark: true, href: '#/payments', sub: `الشهر السابق ${n(c.prev)}`, id: 'collections' }) : ''}
      ${d.debts ? kpi('المديونيات', money(d.debts.total), { href: '#/salons?filter=debt', sub: d.debts.overdue ? html`<span class="down">متأخر ${n(d.debts.overdue)}</span>` : 'لا يوجد متأخر', id: 'debt' }) : ''}
      ${kpi('زيارات هذا الشهر', n(v.month), { href: '#/visits', sub: `اليوم ${n(v.today)}، القادمة ${n(v.upcoming)}` })}
      ${s ? kpi('مبيعات السنة', money(s.year), { sub: `عدد الفواتير ${n(s.count)}` }) : ''}${c ? kpi('تحصيل السنة', money(c.year)) : ''}
      ${kpi('الصوالين', n(d.salons.n), { href: '#/salons', sub: `النشطة ${n(d.salons.active)}، الجديدة هذا الشهر ${n(d.salons.fresh)}` })}
      ${d.orders ? kpi('طلبات بانتظار التأكيد', n(d.orders.n), { href: '#/invoices?status=order', sub: d.orders.n ? money(d.orders.total) : '' }) : ''}
    </div>
    ${quickGrid()}
    ${d.targets.length ? html`<div class="sec-t">أهداف ${monthName(d.month)}</div><div class="cols3">${d.targets.map((t) => targetCard(t, { title: { sales: 'هدف المبيعات', collections: 'هدف التحصيل', visits: 'هدف الزيارات', new_salons: 'هدف الصوالين الجديدة' }[t.metric] }))}</div>` : ''}
    <div class="split"><div class="stack">
      ${sr.sales || sr.collections ? html`<div class="card"><h3>المبيعات والتحصيلات خلال 12 شهراً</h3>${has(sr.sales) || has(sr.collections) ? columns({ labels: short, full, unit: 'ر.س', series: [sr.sales && { name: 'المبيعات', color: 'var(--c-sales)', values: sr.sales }, sr.collections && { name: 'التحصيلات', color: 'var(--c-pay)', values: sr.collections }].filter(Boolean) }) : empty('ستظهر الأرقام هنا بعد تسجيل أول عملية بيع', 'chart')}</div>` : ''}
      ${s && (s.month || s.prev) ? html`<div class="card"><h3>هذا الشهر مقارنة بالسابق</h3><div class="cols"><div>${hbars([{ name: `مبيعات ${monthName(d.month)}`, value: s.month, text: money(s.month) }, { name: `مبيعات ${monthName(addMonths(d.month, -1))}`, value: s.prev, text: money(s.prev) }])}</div>${c ? html`<div>${hbars([{ name: `تحصيل ${monthName(d.month)}`, value: c.month, text: money(c.month) }, { name: `تحصيل ${monthName(addMonths(d.month, -1))}`, value: c.prev, text: money(c.prev) }], 'var(--c-pay)')}</div>` : ''}</div></div>` : ''}
      <div class="cols"><div class="card"><h3>الزيارات</h3>${has(sr.visits) ? columns({ labels: short, full, series: [{ name: 'الزيارات', color: 'var(--c-third)', values: sr.visits }], height: 240 }) : empty('لا توجد زيارات بعد', 'mapPin')}</div><div class="card"><h3>نمو عدد الصوالين</h3>${has(sr.salons) ? columns({ labels: short, full, series: [{ name: 'الصوالين', color: 'var(--c-sales)', values: sr.salons }], height: 240 }) : empty('لا توجد صوالين بعد', 'store')}</div></div>
      <div class="cols">${d.staff_sales ? html`<div class="card"><div class="card-h"><span>أعلى الموظفين مبيعات</span><a href="#/performance">المقارنة</a></div>${d.staff_sales.length ? hbars(bars(d.staff_sales)) : empty('لا توجد مبيعات هذا الشهر')}</div>` : ''}${d.staff_collections ? html`<div class="card"><h3>أعلى الموظفين تحصيلاً</h3>${d.staff_collections.length ? hbars(bars(d.staff_collections), 'var(--c-pay)') : empty('لا توجد تحصيلات هذا الشهر')}</div>` : ''}
        ${d.products ? html`<div class="card"><h3>الأكثر مبيعاً هذا الشهر</h3>${d.products.length ? hbars(d.products.map((p) => ({ name: p.name, value: p.quantity, text: html`<span class="num">${n(p.quantity)}</span> قطعة` })), 'var(--c-third)') : empty('لا توجد مبيعات هذا الشهر')}</div>` : ''}${d.top_salons ? html`<div class="card"><h3>أعلى الصوالين شراءً هذه السنة</h3>${d.top_salons.length ? hbars(d.top_salons.map((x) => ({ name: x.name, value: x.v, text: money(x.v), href: `#/salons/${x.id}` }))) : empty('لا توجد مبيعات بعد')}</div>` : ''}</div>
    </div><div class="stack">
      ${alertsCard(a.groups)}
      ${s ? latest('أحدث المبيعات والفواتير', '#/invoices', L.invoices.map((i) => html`<a class="row" href="#/invoices/${i.id}"><div class="grow"><div class="t">${i.salon_name}</div><div class="d">#${i.number} • ${dateShort(i.issued_on)}</div></div><div class="end"><span class="amt">${money(i.total)}</span>${invBadge(i, d.today)}</div></a>`), 'لا توجد فواتير بعد') : ''}
      ${c ? latest('أحدث المدفوعات', '#/payments', L.payments.map((p) => html`<a class="row" href="#/payments?open=${p.id}"><div class="grow"><div class="t">${p.salon_name}</div><div class="d">${dateShort(p.paid_on)} • ${p.method}</div></div><span class="amt">${money(p.amount)}</span></a>`), 'لا توجد تحصيلات بعد') : ''}
      ${latest('أحدث الزيارات', '#/visits', L.visits.map((x) => html`<a class="row" href="#/visits/${x.id}"><div class="grow"><div class="t">${x.salon_name}</div><div class="d">${x.employee} • ${dateShort(x.visit_on)}</div></div>${badge('gold', VISIT_TYPES[x.type])}</a>`), 'لا توجد زيارات بعد')}
      ${L.photos.length ? html`<div class="card"><h3>أحدث الصور</h3><div class="photos">${L.photos.map((p) => html`<figure><img src="/api/files/${p.file_id}" data-zoom="/api/files/${p.file_id}" alt="${PHOTO_LABELS[p.label]}" loading="lazy"><figcaption>${p.salon_name}</figcaption></figure>`)}</div></div>` : ''}
      ${L.activity.length ? latest('أحدث النشاطات', '#/audit', L.activity.map((x) => html`<div class="row"><div class="grow"><div class="t" style="font-weight:500">${x.action}${x.label ? `: ${x.label}` : ''}</div><div class="d">${x.user_name} • ${dateTime(x.created_at)}</div></div></div>`)) : ''}
    </div></div>`);
}
