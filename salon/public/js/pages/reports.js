// General reports for any period: services vs products, revenue, commissions, attendance & performance per employee.
import { html, icon, mount, money, n, avatar, empty, sel } from '../ui.js';
import { get, qs, lookups } from '../api.js';
import { setTitle, go } from '../app.js';
import { periodChips, bindPeriod, periodFromQuery, periodLabel, barChart, downloadCsv, typeBreakdown } from './common.js';
import { minutesLabel, INVOICE_TYPES } from '../shared.js';

export async function render(view, { query, isCurrent }) {
  setTitle('التقارير العامة');
  const p = periodFromQuery(query, 'month');
  const type = query.itype === 'service' || query.itype === 'product' ? query.itype : '';
  const [d, staff] = await Promise.all([get('/api/reports/summary' + qs({ from: p.from, to: p.to, type, user_id: query.user_id })), lookups.staff()]);
  if (!isCurrent()) return;
  const T = d.totals;
  const nav = (o) => go('#/reports' + qs({ type: o.type ?? p.type, from: (o.type ?? p.type) === 'custom' ? (o.from ?? p.from) : '', to: (o.type ?? p.type) === 'custom' ? (o.to ?? p.to) : '', itype: o.itype ?? type, user_id: o.user_id ?? query.user_id }));
  const typeLabel = type ? INVOICE_TYPES[type] : 'كل الفواتير';
  mount(view, html`
    <div class="page-head"><div><h2>التقارير العامة</h2><p>${periodLabel(p)} • ${typeLabel}${d.user_id ? ' • ' + (staff.find((s) => s.id === d.user_id)?.full_name || '') : ''}</p></div>
      <div class="actions"><button class="btn sm" data-csv>${icon('download', 'sm')} تصدير CSV</button><button class="btn sm" data-print>${icon('printer', 'sm')} طباعة</button></div></div>
    ${periodChips(p)}
    <div class="toolbar" style="margin-top:10px">
      <div class="chips"><button class="chip ${!type ? 'active' : ''}" data-it="">كل الفواتير</button><button class="chip ${type === 'service' ? 'active' : ''}" data-it="service">${icon('scissors', 'sm')} خدمات الحلاقة فقط</button><button class="chip ${type === 'product' ? 'active' : ''}" data-it="product">${icon('box', 'sm')} مبيعات المنتجات فقط</button></div>
      ${sel('u', staff.filter((s) => s.works_shifts).map((s) => ({ v: s.id, l: s.full_name })), query.user_id || '', { empty: 'كل الحلاقين' })}</div>

    <h3 class="section-title">الخدمات والمنتجات</h3>
    ${typeBreakdown(d.by_type)}

    <h3 class="section-title">${typeLabel}</h3>
    <div class="grid g4">
      <div class="kpi hl" data-main-sales><div class="lbl">المبيعات</div><div class="val">${money(T.sales)}</div><div class="sub"><span class="num">${T.count}</span> فاتورة</div></div>
      <div class="kpi"><div class="lbl">عمولات الحلاقين</div><div class="val">${money(T.barber)}</div><div class="sub">مدفوع في الفترة ${n(T.paid)}</div></div>
      <div class="kpi"><div class="lbl">صافي المحل</div><div class="val gold">${money(T.shop)}</div></div>
      <div class="kpi"><div class="lbl">الحضور</div><div class="val" style="font-size:17px">${minutesLabel(T.worked_minutes)}</div><div class="sub">تأخير ${T.late_count} مرة • غياب ${T.absent_days} يوم</div></div>
    </div>
    ${d.series.length > 1 ? html`<div class="card" style="margin:14px 0"><h3>المبيعات اليومية — ${typeLabel}</h3>${barChart(d.series.map((s) => ({ label: s.date, short: s.date.slice(8), value: s.sales })))}</div>` : ''}

    <h3 class="section-title">تفاصيل كل حلاق</h3>
    <div class="only-desk"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الحلاق</th><th>فواتير خدمات</th><th>مبيعات الخدمات</th><th>عمولة الخدمات</th><th>فواتير منتجات</th><th>مبيعات المنتجات</th><th>عمولة المنتجات</th><th>إجمالي العمولات</th><th>المدفوع</th><th>حضور / غياب</th><th>تأخير</th><th>ساعات العمل</th></tr></thead><tbody>
      ${d.rows.map((r) => html`<tr class="click" data-href="#/employees/${r.user.id}"><td><div style="display:flex;align-items:center;gap:10px">${avatar(r.user)}<b>${r.user.full_name}</b></div></td>
        <td class="num">${r.by_type.service.count}</td><td>${money(r.by_type.service.sales)}</td><td>${money(r.by_type.service.commission)}</td>
        <td class="num">${r.by_type.product.count}</td><td>${money(r.by_type.product.sales)}</td><td>${money(r.by_type.product.commission)}</td>
        <td><b class="gold">${money(r.by_type.service.commission + r.by_type.product.commission)}</b></td><td>${money(r.paid)}</td>
        <td class="num">${r.attendance.present_days} / <span class="${r.attendance.absent_days ? 'bad-t' : ''}">${r.attendance.absent_days}</span></td>
        <td class="${r.attendance.late_count ? 'warn-t' : ''}">${r.attendance.late_count} (${minutesLabel(r.attendance.late_minutes)})</td><td>${minutesLabel(r.attendance.worked_minutes)}</td></tr>`)}</tbody></table></div></div>
    <div class="only-mob list">${d.rows.length ? d.rows.map((r) => html`<a class="card" href="#/employees/${r.user.id}" style="display:block">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">${avatar(r.user)}<b style="flex:1">${r.user.full_name}</b><b class="gold">${money(r.by_type.service.commission + r.by_type.product.commission)}</b></div>
      <div class="grid g2" style="gap:8px;font-size:12.5px">
        <div><span class="muted">${icon('scissors', 'sm')} الخدمات</span><br><b>${money(r.by_type.service.sales)}</b> • <span class="num">${r.by_type.service.count}</span> فاتورة<br><span class="muted">العمولة</span> <b>${n(r.by_type.service.commission)}</b></div>
        <div><span class="muted">${icon('box', 'sm')} المنتجات</span><br><b>${money(r.by_type.product.sales)}</b> • <span class="num">${r.by_type.product.count}</span> فاتورة<br><span class="muted">العمولة</span> <b>${n(r.by_type.product.commission)}</b></div>
        <div><span class="muted">حضور/غياب</span><br><b class="num">${r.attendance.present_days}/${r.attendance.absent_days}</b></div><div><span class="muted">ساعات</span><br><b>${minutesLabel(r.attendance.worked_minutes)}</b></div></div></a>`) : empty('لا توجد بيانات')}</div>`);
  bindPeriod(view, p, (o) => nav({ ...o }));
  view.querySelectorAll('[data-it]').forEach((b) => b.addEventListener('click', () => nav({ itype: b.dataset.it })));
  view.querySelector('[name=u]').addEventListener('change', (e) => nav({ user_id: e.target.value }));
  view.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
  view.querySelector('[data-print]').addEventListener('click', () => print());
  view.querySelector('[data-csv]').addEventListener('click', () => downloadCsv([['الحلاق', 'فواتير خدمات', 'مبيعات الخدمات', 'عمولة الخدمات', 'فواتير منتجات', 'قطع منتجات', 'مبيعات المنتجات', 'عمولة المنتجات', 'إجمالي العمولات', 'المدفوع', 'أيام الحضور', 'الغياب', 'الإجازة', 'مرات التأخير', 'دقائق التأخير', 'الخروج المبكر', 'دقائق العمل'],
    ...d.rows.map((r) => [r.user.full_name, r.by_type.service.count, r.by_type.service.sales, r.by_type.service.commission, r.by_type.product.count, r.by_type.product.units, r.by_type.product.sales, r.by_type.product.commission,
      r.by_type.service.commission + r.by_type.product.commission, r.paid, r.attendance.present_days, r.attendance.absent_days, r.attendance.leave_days, r.attendance.late_count, r.attendance.late_minutes, r.attendance.early_count, r.attendance.worked_minutes])], `report-${p.from}-${p.to}.csv`));
}
