import { html, icon, mount, money, logo, date, dateShort, empty } from '../ui.js';
import { get } from '../api.js';
import { can, setTitle, refresh } from '../app.js';
import { DUE_STATUS } from '../shared.js';
import { quickPay } from '../forms.js';

const BADGE = { paid: 'b-green', partial: 'b-gold', late: 'b-red', due: 'b-pink', upcoming: 'b-gray', frozen: 'b-blue' };
const FILTERS = [['unpaid', 'لم يدفعوا'], ['today', 'مستحقات اليوم'], ['late', 'المتأخرة'], ['month', 'هذا الشهر'], ['paid', 'دفعوا'], ['all', 'الكل']];
let filter = 'unpaid';

export default async function duesPage(main, _p, q, stale) {
  setTitle('المستحقات');
  const { items, today: t } = await get('/api/dues');
  if (stale()) return;
  if (q.f) filter = q.f;
  const month = t.slice(0, 7);
  const match = {
    unpaid: (r) => ['late', 'due', 'partial'].includes(r.status),
    today: (r) => r.due_date === t && r.status !== 'paid',
    late: (r) => r.status === 'late' || (r.status === 'partial' && r.due_date < t),
    month: (r) => r.due_date.startsWith(month),
    paid: (r) => r.status === 'paid',
    all: (r) => r.status !== 'upcoming' || r.payable,
  };
  const sum = (l) => l.reduce((s, r) => s + (r.remaining || 0), 0);
  const unpaid = items.filter(match.unpaid), late = items.filter(match.late), monthL = items.filter(match.month);
  const monthPaid = monthL.filter((r) => r.status === 'paid').length;
  mount(main, html`
    <div class="tiles" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="tile t-red" data-f="unpaid"><div class="t-body"><div class="t-label">لم يدفعوا</div><div class="t-value num">${unpaid.length}</div><div class="xs">${money(sum(unpaid), 0)}</div></div></div>
      <div class="tile t-orange" data-f="late"><div class="t-body"><div class="t-label">متأخرة</div><div class="t-value num">${late.length}</div></div></div>
      <div class="tile t-green" data-f="month"><div class="t-body"><div class="t-label">هذا الشهر</div><div class="t-value num">${monthPaid}/${monthL.length}</div><div class="xs">مدفوع</div></div></div>
    </div>
    <div class="chips" style="margin-top:12px">${FILTERS.map(([k, l]) => html`<button class="chip ${filter === k ? 'active' : ''}" data-f="${k}">${l} <span class="cnt">${items.filter(match[k]).length}</span></button>`)}</div>
    <div class="stack" data-list style="margin-top:12px;gap:8px"></div>
    <p class="xs muted" style="margin-top:12px">${icon('info', 'sm')} الاستحقاقات تُنشأ تلقائيًا من تاريخ بداية كل عميل. تسجيل الدفع لا يغيّر موعد الاستحقاق القادم.</p>`);
  const draw = () => {
    const r = items.filter(match[filter]);
    mount(main.querySelector('[data-list]'), r.length ? r.map((x, i) => html`<div class="due-row st-${x.status}">
      <a class="row" href="#/clients/${x.client_id}?tab=dues" style="color:inherit;gap:10px;min-width:0">${logo(x, 'sm')}
        <div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${x.name}</b><span class="xs muted">استحقاق ${date(x.due_date)}${x.status === 'late' ? ` • متأخر ${x.days_late} يوم` : ''}</span></div>
        <div style="text-align:left"><b class="num">${x.amount != null ? money(x.status === 'partial' ? x.remaining : x.amount, 0) : '—'}</b><div><span class="badge ${BADGE[x.status]}">${DUE_STATUS[x.status]}</span></div></div></a>
      ${x.status === 'paid' ? html`<div class="xs" style="color:#4ade80;margin-top:6px">✓ دُفع بتاريخ ${date(x.paid_date)}${x.paid_late_days > 0 ? ` (بعد الاستحقاق بـ ${x.paid_late_days} يوم)` : x.paid_late_days < 0 ? ' (مبكرًا)' : ''}</div>`
        : x.payable && can('payments.create') ? html`<button class="btn success block" style="margin-top:8px;height:42px" data-pay="${i}">${icon('check', 'sm')} تم الدفع</button>`
        : x.status === 'frozen' ? html`<div class="xs muted" style="margin-top:6px">الاشتراك مجمد — لا يُطالب بهذا الاستحقاق</div>`
        : html`<div class="xs muted" style="margin-top:6px">يُسجَّل بعد سداد الاستحقاق الأقدم</div>`}</div>`) : empty('لا توجد مستحقات في هذا التصنيف', 'checkCircle'));
    main.querySelector('[data-list]').__rows = r;
  };
  draw();
  main.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-f]');
    if (f) { filter = f.dataset.f; main.querySelectorAll('.chip[data-f]').forEach((b) => b.classList.toggle('active', b.dataset.f === filter)); draw(); return; }
    const p = e.target.closest('[data-pay]');
    if (p) { const row = main.querySelector('[data-list]').__rows[+p.dataset.pay]; if (await quickPay(row)) refresh(); }
  });
  void dateShort;
}
