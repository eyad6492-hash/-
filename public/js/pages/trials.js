import { html, raw, icon, mount, money, logo, date, dateShort, dateTime, empty, toast, confirmBox, formSheet, field, inp, ta, checks, relDays, n } from '../ui.js';
import { get, post, put, del, invalidate } from '../api.js';
import { can, setTitle, go, refresh, state } from '../app.js';
import { TRIAL_STATUS, PLATFORMS, addDays } from '../shared.js';
import { today, subscriptionFields, bindSubscriptionFields, pickSub, goalFields, bindGoalFields, pickGoal } from '../forms.js';
import { templateFor, resolveMetrics, fmtMetric, UNITS, goalLabel, kpiLabel } from '../goals.js';
import { waLink } from './client.js';

export const TRIAL_BADGE = { active: 'b-cyan', ending: 'b-gold', ended: 'b-red', converted: 'b-green', no_deal: 'b-gray', stopped: 'b-gray', converting: 'b-gray' };

export async function trialForm(t = {}) {
  const editing = !!t.id;
  const presets = [3, 5, 7, 14];
  const days = t.days || 3;
  return formSheet({
    title: editing ? 'تعديل عميل التجربة' : 'إضافة عميل تجربة', wide: true, submit: editing ? 'حفظ' : 'إضافة التجربة',
    body: html`<div class="form-grid cols-2">
      ${field('اسم العميل *', inp('name', t.name, { req: true }))}${field('اسم المتجر أو النشاط', inp('store_name', t.store_name))}
      ${field('رقم الجوال', inp('phone', t.phone, { type: 'tel' }))}${field('نوع النشاط', inp('business_type', t.business_type))}</div>
      ${field('المنصة الإعلانية', checks('platforms', PLATFORMS, t.platforms || ['TikTok']))}
      <fieldset><legend>مدة التجربة</legend>
        <div class="chips" style="flex-wrap:wrap" data-presets>${presets.map((d) => html`<button type="button" class="chip ${d === days ? 'active' : ''}" data-days="${d}">${d} أيام</button>`)}<span class="muted small" style="align-self:center">أو مخصص ↓</span></div>
        <div class="grid-3" style="margin-top:8px">${field('تاريخ البداية', inp('start_date', t.start_date || today(), { type: 'date', req: true }))}${field('عدد الأيام', inp('days', days, { type: 'number', min: 1, req: true }))}${field('تاريخ الانتهاء', inp('end_date_view', t.end_date || addDays(today(), days - 1), { type: 'date', attrs: 'readonly' }))}</div></fieldset>
      <fieldset><legend>ميزانية التجربة</legend><div class="grid-3">
        ${field('الميزانية اليومية', inp('daily_budget', t.daily_budget, { type: 'number', step: 'any', min: 0 }))}
        <div class="field"><span>الإجمالية المتوقعة</span><div class="bold" style="padding-top:12px" data-total>${t.daily_budget ? money(t.daily_budget * days) : '—'}</div></div>
        ${field('المصروف الفعلي', inp('actual_spend', t.actual_spend, { type: 'number', step: 'any', min: 0 }))}</div></fieldset>
      <div class="form-grid cols-2">
        ${field('رابط المتجر', inp('store_url', t.store_url, { type: 'url', ph: 'https://' }))}${field('رابط الحساب', inp('account_url', t.account_url, { type: 'url', ph: 'https://' }))}
        ${field('رابط الحساب الإعلاني', inp('ads_url', t.ads_url, { type: 'url', ph: 'https://' }))}
        ${field('تنبيه قبل انتهاء التجربة (يوم)', inp('alert_days', t.alert_days ?? 1, { type: 'number', min: 0, attrs: 'max="30"' }))}</div>
      <fieldset><legend>الهدف الإعلاني للتجربة</legend>${goalFields(t)}</fieldset>
      ${field('ملاحظات', ta('notes', t.notes, '', 3))}`,
    onMount: (el, _c, form) => {
      const upd = () => {
        const d = Number(form.days.value) || 1;
        if (form.start_date.value) form.end_date_view.value = addDays(form.start_date.value, d - 1);
        const b = Number(form.daily_budget.value);
        el.querySelector('[data-total]').innerHTML = b ? String(money(b * d)) + ` <span class="xs muted">(${b} × ${d})</span>` : '—';
        el.querySelectorAll('[data-days]').forEach((x) => x.classList.toggle('active', Number(x.dataset.days) === d));
      };
      el.querySelector('[data-presets]').addEventListener('click', (e) => { const b = e.target.closest('[data-days]'); if (b) { form.days.value = b.dataset.days; upd(); } });
      ['days', 'start_date', 'daily_budget'].forEach((k) => form[k].addEventListener('input', upd));
      bindGoalFields(el);
    },
    onSubmit: async (d) => {
      delete d.end_date_view;
      Object.assign(d, pickGoal(d)); delete d.ad_kpi_pick; delete d.ad_kpi_custom;
      const r = editing ? await put(`/api/trials/${t.id}`, d) : await post('/api/trials', d);
      toast(editing ? 'تم الحفظ' : 'تمت إضافة عميل التجربة'); return editing ? { id: t.id } : r;
    },
  });
}

export async function convertTrial(t) {
  const start = addDays(t.end_date, 1) <= today() ? today() : addDays(t.end_date, 1);
  const r = await formSheet({
    title: `تحويل ${t.name} إلى عميل`, wide: true, submit: 'تحويل إلى عميل',
    body: html`<p class="small muted" style="margin:0">سيُنقل العميل إلى قسم العملاء مع بياناته وروابطه وملاحظاته، ويُحتفظ بتاريخ التجربة (${date(t.start_date)} ← ${date(t.end_date)}) وميزانيتها في ملفه. لا يتم إنشاء عميل مكرر.</p>
      ${field('تاريخ بداية العمل الفعلي', inp('work_start_date', t.start_date, { type: 'date', req: true }))}
      <b class="small">الاشتراك الرسمي</b>${subscriptionFields({ sub_type: 'open' }, { start })}
      <label class="check"><input type="checkbox" name="pay_alert_enabled" checked> تفعيل تنبيه قبل موعد الدفع بـ <input type="number" name="pay_alert_days" value="${state.settings.default_pay_alert_days || 3}" min="1" style="width:70px;min-height:36px;padding:4px 8px"> أيام</label>`,
    onMount: (el) => bindSubscriptionFields(el),
    onSubmit: async (d) => post(`/api/trials/${t.id}/convert`, { work_start_date: d.work_start_date, subscription: { ...pickSub(d), services: 'إدارة حملات إعلانية', platforms: t.platforms }, pay_alert_enabled: d.pay_alert_enabled, pay_alert_days: d.pay_alert_days }),
  });
  if (r?.client_id) { invalidate('clients'); toast('تم تحويل التجربة إلى عميل رسمي 🎉'); go(`#/clients/${r.client_id}`); }
}

export default async function trialsPage(main, params, q, stale) {
  if (params.id) return trialDetail(main, params.id, stale);
  setTitle('عملاء التجارب');
  const { items } = await get('/api/trials');
  if (stale()) return;
  let f = q.f || 'current';
  const F = [['current', 'الجارية'], ['ending', 'تنتهي قريبًا'], ['ended', 'انتهت'], ['converted', 'تحولت لعملاء'], ['no_deal', 'لم يتم الاتفاق'], ['stopped', 'متوقفة'], ['all', 'الكل']];
  const match = (t, k) => k === 'all' || t.state === k || (k === 'current' && ['active', 'ending', 'ended'].includes(t.state));
  mount(main, html`
    <div class="row" style="margin-bottom:12px"><div class="grow"><div class="bold" style="font-size:18px">عملاء التجارب</div><div class="muted small">${items.filter((t) => match(t, 'current')).length} تجربة جارية</div></div>
      ${can('clients.create') ? html`<button class="btn primary" data-add>${icon('plus')} تجربة</button>` : ''}</div>
    <div class="chips">${F.map(([k, l]) => html`<button class="chip ${f === k ? 'active' : ''}" data-f="${k}">${l} <span class="cnt">${items.filter((t) => match(t, k)).length}</span></button>`)}</div>
    <div class="list grid-auto" data-list style="margin-top:12px"></div>`);
  const draw = () => {
    const r = items.filter((t) => match(t, f));
    mount(main.querySelector('[data-list]'), r.length ? r.map((t) => html`<a class="card flat" style="padding:12px;display:block" href="#/trials/${t.id}">
      <div class="row">${logo(t)}<div class="grow" style="min-width:0"><div class="bold ellipsis">${t.name}</div><div class="xs muted ellipsis">${[t.store_name, t.platforms.join(' / ')].filter(Boolean).join(' • ')}</div></div><span class="badge ${TRIAL_BADGE[t.state]}">${TRIAL_STATUS[t.state] || t.state}</span></div>
      ${['active', 'ending', 'ended'].includes(t.state) ? html`<div class="row" style="margin-top:10px"><div class="progress grow"><i style="width:${Math.min(100, (t.day_no / t.days) * 100)}%"></i></div><span class="xs num">يوم ${t.day_no}/${t.days}</span></div>` : ''}
      <div class="grid-3 xs" style="margin-top:8px;text-align:center"><div><div class="muted">النهاية</div><b>${date(t.end_date)}</b></div><div><div class="muted">يومي</div><b>${t.daily_budget != null ? money(t.daily_budget, 0) : '—'}</b></div><div><div class="muted">الإجمالي</div><b>${t.total_budget != null ? money(t.total_budget, 0) : '—'}</b></div></div></a>`) : empty('لا توجد تجارب في هذا التصنيف', 'sparkles'));
  };
  draw();
  main.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-f]'); if (b) { f = b.dataset.f; main.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('active', x === b)); draw(); return; }
    if (e.target.closest('[data-add]')) { const r = await trialForm(); if (r?.id) go(`#/trials/${r.id}`); }
  });
}

async function trialDetail(main, id, stale) {
  const todayStr = today();
  const { trial: t, history, check_days: cdays = [], checked_count: ccount = 0 } = await get(`/api/trials/${id}`);
  if (stale()) return;
  setTitle('ملف التجربة');
  const live = ['active', 'ending', 'ended'].includes(t.state);
  const running = t.status === 'active' && todayStr >= t.start_date && todayStr <= t.end_date;
  const todayRec = cdays.find((x) => x.date === todayStr);
  const goal = t.ad_goal || 'other';
  // today's review form: goal metrics (values from today's saved review, if any)
  const saved = Object.fromEntries((todayRec?.metrics || []).filter((m) => !m.auto).map((m) => [m.key, m.value]));  // calculated values are recomputed, not frozen
  let rv = templateFor(goal).map((m) => ({ ...m, value: saved[m.key] ?? null }));
  for (const m of todayRec?.metrics || []) if (!m.auto && !rv.some((x) => x.key === m.key)) rv.push({ ...m, custom: true });
  if (t.ad_kpi) rv.sort((a, b) => (b.key === t.ad_kpi) - (a.key === t.ad_kpi));
  const mrow = (m) => html`<label class="mrow ${m.auto ? 'auto' : ''}" data-key="${m.key}"><span class="mrow-l">${m.key === t.ad_kpi ? '★ ' : ''}${m.label} <span class="xs muted">(${UNITS[m.unit]})</span></span>
    <input type="number" inputmode="decimal" step="any" data-tv value="${m.auto ? '' : m.value ?? ''}" placeholder="${m.auto ? `تلقائي: ${fmtMetric(m)}` : '—'}" ${running ? '' : 'disabled'}></label>`;
  const lastSpend = [...cdays].reverse().find((x) => x.metrics?.some((m) => m.key === 'spend'))?.metrics.find((m) => m.key === 'spend')?.value;

  mount(main, html`
    <div class="card trial-card"><div class="row">${logo(t, 'lg')}<div class="grow"><h2 style="margin:0;font-size:20px">${t.name} <span class="badge b-cyan" style="vertical-align:middle">تجربة</span></h2><div class="muted small">${[t.store_name, t.business_type].filter(Boolean).join(' • ')}</div>
      <div class="row wrap" style="gap:6px;margin-top:6px"><span class="badge ${TRIAL_BADGE[t.state]}">${TRIAL_STATUS[t.state] || t.state}</span>${t.ad_goal ? html`<span class="badge b-pink">🎯 ${goalLabel(t.ad_goal, t.ad_goal_label)}</span>` : ''}${t.ad_kpi ? html`<span class="badge b-purple">KPI: ${kpiLabel(t.ad_goal, t.ad_kpi)}</span>` : ''}</div></div></div>
      <div class="grid-4 trial-facts" style="margin-top:12px">
        <div><span>البداية</span><b>${dateShort(t.start_date)}</b></div><div><span>المدة</span><b>${t.days} أيام</b></div>
        <div><span>النهاية</span><b>${dateShort(t.end_date)}</b></div><div><span>${t.days_left >= 0 ? 'المتبقي' : 'انتهت منذ'}</span><b style="color:${t.days_left < 0 ? '#fb7185' : t.days_left <= 2 ? 'var(--gold)' : 'inherit'}">${t.days_left >= 0 ? `${t.days_left} يوم` : `${-t.days_left} يوم`}</b></div></div>
      ${live && t.days_left >= 0 ? html`<div class="row" style="margin-top:12px"><div class="progress grow"><i style="width:${Math.min(100, (t.day_no / t.days) * 100)}%"></i></div><span class="small num">اليوم ${t.day_no} من ${t.days}</span></div>` : ''}
      ${t.state === 'converted' ? html`<a class="btn success block" style="margin-top:12px" href="#/clients/${t.converted_client_id}">${icon('user')} فتح ملف العميل الرسمي</a>` : ''}</div>

    ${running && can('followups.manage') ? html`<div class="section card ${todayRec ? 'review-done' : ''}" data-review>
      <div class="section-head"><h3>${icon('calendarCheck', 'sm')} مراجعة اليوم — اليوم ${t.day_no} من ${t.days}</h3>${todayRec ? html`<span class="badge b-green">✓ مكتملة</span>` : html`<span class="badge b-gold">لم تكتمل</span>`}</div>
      <p class="xs muted" style="margin:0 0 8px">${t.ad_goal ? `مؤشرات هدف «${goalLabel(t.ad_goal, t.ad_goal_label)}» — كلها اختيارية.` : 'لم يُحدَّد هدف لهذه التجربة — حدّده من «تعديل» لتظهر مؤشراته.'}${lastSpend != null && !saved.spend ? ` آخر إنفاق مسجل: ${n(lastSpend)} ر.س.` : ''}</p>
      <div class="mgrid">${resolveMetrics(rv).map(mrow)}</div>
      <label class="field" style="margin-top:10px"><span>ملاحظات اليوم</span><textarea data-tnote rows="2" placeholder="أداء الحملة، المشاكل، الإجراء المطلوب…">${todayRec?.note || ''}</textarea></label>
      <button class="btn ${todayRec ? 'ghost' : 'success'} block lg" style="margin-top:10px" data-complete>${icon('check')} ${todayRec ? 'تحديث مراجعة اليوم' : 'تمت مراجعة اليوم'}</button>
      ${todayRec ? html`<button class="link" style="margin-top:8px" data-uncomplete>إلغاء إتمام مراجعة اليوم</button>` : ''}
      <p class="xs muted" style="margin:6px 0 0">إتمام المراجعة لا ينهي التجربة ولا يغيّر حالتها — يظهر العميل مجددًا غدًا حتى نهاية التجربة.</p></div>` : ''}

    ${t.state === 'ended' && can('clients.edit') ? html`<div class="section card decision-card"><div class="section-head"><h3>${icon('flag', 'sm')} انتهت التجربة — ما القرار؟</h3></div>
      <div class="grid-2">
        ${can('clients.create') ? html`<button class="btn success" data-convert>${icon('user_plus')} تحويل لاشتراك مدفوع</button>` : ''}
        <button class="btn primary" data-extend>${icon('clock')} تمديد التجربة</button>
        <button class="btn ghost" data-decide="stopped">${icon('pause')} إيقاف التجربة</button>
        <button class="btn ghost" data-decide="no_deal">${icon('x')} عدم متابعة العميل</button></div>
      <p class="xs muted" style="margin:8px 0 0">لا يتم التحويل لاشتراك تلقائيًا — القرار لك.</p></div>`
    : live && t.state !== 'ended' ? html`<div class="grid-3" style="margin-top:12px">
      ${can('clients.create') ? html`<button class="btn sm success" data-convert>${icon('user_plus', 'sm')} تحويل</button>` : ''}
      ${can('clients.edit') ? html`<button class="btn sm ghost" data-extend>${icon('clock', 'sm')} تمديد</button><button class="btn sm ghost" data-decide="stopped">إيقاف</button>` : ''}</div>` : ''}
    ${t.decision_note ? html`<div class="section card"><b class="small">📝 ملاحظة القرار</b><p class="small" style="margin:6px 0 0;white-space:pre-wrap">${t.decision_note}</p></div>` : ''}

    <div class="grid-3" style="margin-top:12px">
      ${t.phone ? html`<a class="btn ghost" href="tel:${t.phone}">${icon('phone')}</a><a class="btn ghost" target="_blank" rel="noopener" href="${waLink(t.phone)}">${icon('whatsapp')}</a>` : html`<span></span><span></span>`}
      ${can('clients.edit') ? html`<button class="btn ghost" data-edit>${icon('edit')} تعديل</button>` : ''}</div>
    <div class="section card"><div class="kvlist">
      <div><span>الميزانية اليومية</span><span>${money(t.daily_budget)}</span></div><div><span>الميزانية الإجمالية المتوقعة</span><span>${money(t.total_budget)}${t.daily_budget ? html` <span class="xs muted">(${n(t.daily_budget)} × ${t.days})</span>` : ''}</span></div>
      <div><span>المصروف الفعلي</span><span>${money(t.actual_spend)}</span></div><div><span>المنصات</span><span>${t.platforms.join('، ') || '—'}</span></div>
      <div><span>الجوال</span><span class="num">${t.phone || '—'}</span></div><div><span>تنبيه قبل الانتهاء</span><span>${t.alert_days} يوم</span></div>
      ${[['رابط المتجر', t.store_url], ['رابط الحساب', t.account_url], ['الحساب الإعلاني', t.ads_url]].filter((x) => x[1]).map(([k, v]) => html`<div><span>${k}</span><span><a class="link ltr" target="_blank" rel="noopener noreferrer" href="${v}">فتح</a></span></div>`)}
      ${t.notes ? html`<div><span>ملاحظات العميل</span><span style="white-space:pre-wrap">${t.notes}</span></div>` : ''}</div>
      ${can('clients.delete') ? html`<button class="btn sm danger" style="margin-top:10px" data-del>${icon('trash', 'sm')} حذف التجربة</button>` : ''}
      ${!live && t.state !== 'converted' && can('clients.edit') ? html`<button class="btn ghost block" style="margin-top:10px" data-st="active">${icon('rotate')} إعادة تفعيل التجربة</button>` : ''}</div>

    <div class="section card"><div class="section-head"><h3>${icon('calendarCheck', 'sm')} سجل المتابعة اليومية</h3><span class="small muted">${ccount} من ${cdays.length} يوم</span></div>
      ${cdays.length ? html`<div class="tday-grid">${cdays.map((x, i) => html`<div class="tday ${x.checked ? 'ok' : x.date === todayStr ? 'today' : 'miss'}" title="${x.checked ? `تمت المراجعة${x.user_name ? ' — ' + x.user_name : ''}` : 'لم تتم المراجعة'}"><span class="xs">يوم ${i + 1}</span><b>${x.checked ? '✓' : x.date === todayStr ? '•' : '✗'}</b><span class="xs muted">${dateShort(x.date)}</span></div>`)}</div>
        <div class="stack" style="margin-top:10px">${cdays.filter((x) => x.metrics?.length || x.note).reverse().map((x) => html`<div class="day-log"><b class="small">${date(x.date)}</b>
          ${x.metrics?.length ? html`<div class="row wrap" style="gap:6px;margin-top:4px">${x.metrics.map((m) => html`<span class="badge b-gray">${m.label}: ${fmtMetric(m)}</span>`)}</div>` : ''}${x.note ? html`<div class="xs muted" style="margin-top:4px;white-space:pre-wrap">📝 ${x.note}</div>` : ''}</div>`)}</div>` : html`<p class="muted small" style="margin:0">تبدأ المتابعة من أول يوم في التجربة.</p>`}</div>
    <div class="section card"><div class="section-head"><h3>السجل</h3></div><div class="stack">${history.length ? history.map((h) => html`<div class="small" style="border-bottom:1px solid var(--border);padding:6px 0"><b>${h.action}</b> <span class="muted xs">• ${dateTime(h.created_at)} • ${h.user_name}</span>${h.details ? html`<div class="xs muted">${h.details}</div>` : ''}</div>`) : html`<p class="muted small" style="margin:0">—</p>`}</div></div>`);

  main.addEventListener('input', (e) => {
    if (!e.target.matches('[data-tv]')) return;
    const m = rv.find((x) => x.key === e.target.closest('[data-key]').dataset.key);
    m.value = e.target.value === '' ? null : Number(e.target.value); m.auto = false;
    for (const r of resolveMetrics(rv)) { const row = main.querySelector(`[data-review] [data-key="${r.key}"]`); if (!row || row.contains(e.target)) continue; row.classList.toggle('auto', r.auto); row.querySelector('input').placeholder = r.auto ? `تلقائي: ${fmtMetric(r)}` : '—'; }
  });
  main.addEventListener('click', async (e) => {
    const x = e.target;
    try {
      if (x.closest('[data-complete]')) {
        const b = x.closest('[data-complete]'); b.disabled = true;
        await put(`/api/trials/${t.id}/check`, { checked: true, metrics: resolveMetrics(rv).filter((m) => m.value !== null), note: main.querySelector('[data-tnote]').value });
        toast(todayRec ? 'تم تحديث مراجعة اليوم' : '✓ تمت مراجعة اليوم — يظهر العميل غدًا تلقائيًا'); return refresh();
      }
      if (x.closest('[data-uncomplete]') && await confirmBox('إلغاء إتمام مراجعة اليوم؟ سيتم حذف أرقام وملاحظة هذا اليوم.', { danger: true, ok: 'إلغاء الإتمام' })) { await put(`/api/trials/${t.id}/check`, { checked: false }); toast('أُلغي الإتمام'); return refresh(); }
      if (x.closest('[data-convert]')) return convertTrial(t);
      if (x.closest('[data-edit]')) { if (await trialForm(t)) refresh(); return; }
      if (x.closest('[data-extend]')) {
        const r = await formSheet({ title: `تمديد تجربة ${t.name}`, submit: 'تمديد',
          body: html`<div class="chips" data-ext>${[1, 2, 3, 5, 7].map((d) => html`<button type="button" class="chip" data-d="${d}">+${d} ${d === 1 ? 'يوم' : 'أيام'}</button>`)}</div>
            ${field('عدد أيام التمديد', inp('add', 3, { type: 'number', min: 1, req: true }))}${field('ملاحظة (اختياري)', ta('note', '', 'سبب التمديد', 2))}`,
          onMount: (el) => el.querySelector('[data-ext]').addEventListener('click', (ev) => { const b = ev.target.closest('[data-d]'); if (b) el.querySelector('[name=add]').value = b.dataset.d; }),
          onSubmit: (d) => put(`/api/trials/${t.id}`, { days: t.days + Number(d.add), status: 'active', decision_note: d.note ? [t.decision_note, `تمديد ${d.add} يوم: ${d.note}`].filter(Boolean).join('\n') : t.decision_note }) });
        if (r) { toast('تم تمديد التجربة'); refresh(); }
        return;
      }
      const dc = x.closest('[data-decide]');
      if (dc) {
        const lbl = dc.dataset.decide === 'stopped' ? 'إيقاف التجربة' : 'عدم متابعة العميل';
        const r = await formSheet({ title: lbl, submit: 'تأكيد', body: field('ملاحظة على القرار (اختياري)', ta('note', '', 'مثال: الميزانية غير مناسبة للعميل', 3)),
          onSubmit: (d) => put(`/api/trials/${t.id}`, { status: dc.dataset.decide, decision_note: [t.decision_note, d.note ? `${lbl}: ${d.note}` : null].filter(Boolean).join('\n') || null }) });
        if (r) { toast('تم حفظ القرار'); refresh(); }
        return;
      }
      const st = x.closest('[data-st]'); if (st) { await put(`/api/trials/${t.id}`, { status: st.dataset.st }); toast('تم تحديث الحالة'); return refresh(); }
      if (x.closest('[data-del]') && await confirmBox(`حذف تجربة ${t.name}؟`, { danger: true, ok: 'حذف' })) { await del(`/api/trials/${t.id}`); toast('تم الحذف'); go('#/trials'); }
    } catch (err) { toast(err.message, 'err'); }
  });
  void raw;
}
