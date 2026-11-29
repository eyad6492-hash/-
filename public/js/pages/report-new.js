import { html, raw, icon, mount, logo, toast, date, n, sel, esc, sheet, formSheet, field, inp } from '../ui.js';
import { get, post, put, lookups } from '../api.js';
import { setTitle, go } from '../app.js';
import { PLATFORMS, addDays } from '../shared.js';
import { today } from '../forms.js';
import { reportPaper } from './report.js';
import { GOALS, REPORT_TYPES, UNITS, templateFor, resolveMetrics, usedMetrics, fmtMetric, analyze, analysisText, calcNeeds, goalLabel, kpiLabel } from '../goals.js';

const DRAFT = 'mbcc_review_draft_v2';
const loadDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch { return null; } };
const saveDraft = (d) => { try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch {} };
const clearDraft = () => { try { localStorage.removeItem(DRAFT); } catch {} };
const ASECT = [['highlights', 'أبرز النتائج', '📊'], ['strengths', 'نقاط القوة', '💪'], ['improvements', 'فرص التحسين', '🔧'], ['recommendations', 'توصيات الفترة القادمة', '💡']];

/** Legacy report (no metrics) → sales-style metric list, so it can be edited with the new form. */
function legacyMetrics(r) {
  const l = templateFor('sales');
  for (const m of l) if (r[m.key] != null) m.value = r[m.key];
  return l;
}

export default async function reviewForm(main, params, q, stale) {
  const editing = !!params.id;
  const clients = await lookups.clients();
  if (stale()) return;
  let r, clientGoal = null, clientGoalLabel = null, clientKpi = null, campaigns = [], prevReview = null;
  if (editing) {
    const d = await get(`/api/reports/${params.id}`);
    r = d.report;
    r.goal = r.goal || 'sales';
    r.metrics = r.metrics || legacyMetrics(r);
    r.analysis = r.analysis || { highlights: r.summary || '', strengths: '', improvements: '', recommendations: r.recommendations || '' };
    clientGoal = r.client_goal; clientGoalLabel = r.client_goal_label; clientKpi = r.client_kpi;
  } else if (q.from) {
    // «إنشاء تقرير مشابه»: same client, type, platform, campaign and metric names — new period, empty numbers
    const src = (await get(`/api/reports/${q.from}`)).report;
    const len = Math.max(1, (Date.parse(src.period_to) - Date.parse(src.period_from)) / 864e5 + 1);
    const from = addDays(src.period_to, 1) <= today() ? addDays(src.period_to, 1) : addDays(today(), -(len - 1));
    r = { client_id: src.client_id, platform: src.platform, campaign_name: src.campaign_name || '', period_from: from, period_to: addDays(from, len - 1) > today() ? today() : addDays(from, len - 1), goal: src.goal || 'sales',
      metrics: (src.metrics || legacyMetrics(src)).map((m) => ({ ...m, value: null, auto: false })), hidden: [], analysis: null, notes: '' };
    clientGoal = src.client_goal; clientGoalLabel = src.client_goal_label; clientKpi = src.client_kpi;
    toast('تم تجهيز تقرير مشابه — أدخل أرقام الفترة الجديدة');
  } else {
    const draft = loadDraft();
    r = draft && (!q.client || draft.client_id === q.client) ? draft : { client_id: q.client || '', platform: 'TikTok', period_from: addDays(today(), -6), period_to: today(), goal: null, metrics: null, hidden: [], analysis: null, notes: '' };
    if (draft && r === draft) toast('تمت استعادة المسودة المحفوظة تلقائيًا');
  }
  r.hidden ||= [];
  setTitle(editing ? 'تعديل المراجعة' : 'مراجعة العميل');
  let stepN = 1;
  const keep = () => { if (!editing) saveDraft(r); };

  const applyClient = async (id, keepGoal = false) => {
    const d = await get(`/api/clients/${id}`).catch(() => null);
    const c = d?.client;
    clientGoal = c?.ad_goal || null; clientGoalLabel = c?.ad_goal_label || null; clientKpi = c?.ad_kpi || null;
    campaigns = (d?.campaigns || []).map((k) => k.name);
    if (!keepGoal || !r.goal) setGoal(clientGoal || 'sales', true);
    if (c?.platforms?.[0] && !editing) r.platform = c.platforms[0];
    const budget = r.metrics.find((m) => m.key === 'budget');
    if (budget && budget.value == null && c?.daily_budget) { /* not assumed: daily budget ≠ period budget */ }
    prevReview = (await get(`/api/clients/${id}/last-review?goal=${r.goal}`).catch(() => ({}))).report?.metrics || null;
  };
  const setGoal = (g, fresh) => {
    const old = new Map((r.metrics || []).map((m) => [m.key, m]));
    const custom = (r.metrics || []).filter((m) => m.custom);
    r.goal = g;
    const base = templateFor(g);
    if (clientKpi && g === clientGoal) base.sort((a, b) => (b.key === clientKpi) - (a.key === clientKpi));
    r.metrics = [...base.map((m) => (old.has(m.key) && !fresh ? { ...m, value: old.get(m.key).auto ? null : old.get(m.key).value, label: old.get(m.key).label, unit: old.get(m.key).unit } : m)), ...custom];
    r.hidden = [];
    r.analysis = null;
  };
  if (!editing && r.client_id && !r.metrics) await applyClient(r.client_id);
  else if (!editing && r.client_id && !campaigns.length) { const d = await get(`/api/clients/${r.client_id}`).catch(() => null); campaigns = (d?.campaigns || []).map((k) => k.name); clientGoal ||= d?.client?.ad_goal || null; clientGoalLabel ||= d?.client?.ad_goal_label || null; clientKpi ||= d?.client?.ad_kpi || null; }
  if (!r.metrics) setGoal('sales', true);

  const header = () => html`<div class="stepper">${[['1', 'البيانات'], ['2', 'التحليل'], ['3', 'النتيجة']].map(([k, l]) => html`<div class="step ${+k === stepN ? 'on' : +k < stepN ? 'done' : ''}"><span class="sn">${+k < stepN ? icon('check', 'sm') : k}</span>${l}</div>`)}</div>`;
  const clientCard = () => { const c = clients.find((x) => x.id === r.client_id); return c ? html`<div class="item" data-pick-client>${logo(c)}<div class="it-body"><div class="it-title">${c.name}</div><div class="it-sub">هدف العميل: ${clientGoal ? goalLabel(clientGoal, clientGoalLabel) : 'غير محدد'}${clientKpi ? ` • KPI: ${kpiLabel(clientGoal, clientKpi)}` : ''}</div></div>${icon('chevD', 'sm')}</div>` : html`<div class="item" data-pick-client><span class="logo" style="background:var(--surface-2)">${icon('user')}</span><div class="it-body"><div class="it-title">اختر العميل</div></div>${icon('chevD', 'sm')}</div>`; };
  const visible = () => resolveMetrics(r.metrics.filter((m) => !r.hidden.includes(m.key)));
  const metricRow = (m) => {
    const needs = calcNeeds(m.key);
    return html`<div class="mrow ${m.auto ? 'auto' : ''}" data-key="${m.key}">
      <div class="mrow-h"><span class="mrow-l">${m.key === clientKpi && r.goal === clientGoal ? '★ ' : ''}${m.label} <span class="xs muted">(${UNITS[m.unit]})</span></span>
        <button type="button" class="icon-btn" data-medit title="تعديل الاسم والوحدة">${icon('edit', 'sm')}</button><button type="button" class="icon-btn" data-mhide title="إخفاء">${icon('x', 'sm')}</button></div>
      <input type="number" inputmode="decimal" step="any" data-mval value="${m.auto ? '' : m.value ?? ''}" placeholder="${m.auto ? `تلقائي: ${fmtMetric(m)}` : needs ? 'يُحسب تلقائيًا أو أدخله' : '—'}">
      ${m.auto ? html`<span class="xs" style="color:var(--cyan)">= ${fmtMetric(m)} (محسوب من بياناتك)</span>` : ''}</div>`;
  };
  const metricsBox = () => html`<div class="mgrid" data-metrics>${visible().map(metricRow)}</div>
    <div class="row wrap" style="gap:8px;margin-top:10px"><button type="button" class="btn sm ghost" data-madd>${icon('plus', 'sm')} إضافة مؤشر</button>
      ${r.hidden.length ? html`<button type="button" class="btn sm ghost" data-mshow>${icon('eye', 'sm')} المؤشرات المخفية (${r.hidden.length})</button>` : ''}</div>`;

  const step1 = () => html`${header()}
    <div class="stack">
      ${clientCard()}
      <div class="field"><span class="small muted">نوع التقرير ${r.goal !== clientGoal && clientGoal ? html`<span class="badge b-gold">غير المقترح — لا يغيّر هدف العميل</span>` : ''}</span>
        <div class="chips" style="flex-wrap:wrap;margin-top:6px" data-goals>${Object.entries(REPORT_TYPES).map(([k, l]) => html`<button type="button" class="chip ${r.goal === k ? 'active' : ''}" data-goal="${k}">${l}${k === clientGoal ? ' ★ مقترح' : ''}</button>`)}</div></div>
      <div class="grid-2"><label class="field"><span>المنصة</span>${sel('platform', PLATFORMS, r.platform)}</label>
        <label class="field"><span>اسم الحملة (اختياري)</span><input name="campaign_name" list="camp-list" value="${r.campaign_name || ''}" placeholder="اختر أو اكتب"><datalist id="camp-list">${campaigns.map((k) => html`<option value="${k}">`)}</datalist></label></div>
      <div class="field"><span class="small muted">فترة المراجعة</span>
        <div class="chips" style="margin:6px 0">${[['7', 'آخر 7 أيام'], ['14', 'آخر 14 يوم'], ['month', 'هذا الشهر'], ['prev', 'الشهر الماضي'], ['30', 'آخر 30 يوم']].map(([k, l]) => html`<button type="button" class="chip" data-period="${k}">${l}</button>`)}</div>
        <div class="grid-2"><input type="date" name="period_from" value="${r.period_from}"><input type="date" name="period_to" value="${r.period_to}"></div></div>
      <div class="section-head" style="margin:6px 2px 0"><h3 style="font-size:15px">مؤشرات ${REPORT_TYPES[r.goal]}</h3><span class="xs muted">كلها اختيارية • ✕ للإخفاء</span></div>
      <div data-mbox>${metricsBox()}</div>
      <button class="btn primary lg block" data-next style="margin-top:6px">التالي ${icon('arrowL')}</button>
    </div>`;

  const ensureAnalysis = () => { if (!r.analysis) r.analysis = analysisText(analyze(r.goal, visible(), prevReview)); };
  const step2 = () => {
    ensureAnalysis();
    const used = usedMetrics(r.metrics.filter((m) => !r.hidden.includes(m.key)));
    return html`${header()}<div class="stack lg">
      <div class="card flat" style="padding:10px 12px"><div class="xs muted">التحليل مبني فقط على ${used.length} مؤشر أدخلته${prevReview ? ' ومقارنته بمراجعتك السابقة لنفس العميل' : ''} — عدّله كما تريد.</div>
        <button type="button" class="link" data-regen style="margin-top:4px">${icon('sparkles', 'sm')} إعادة توليد التحليل من البيانات</button></div>
      ${ASECT.map(([k, l, e]) => html`<label class="field"><span>${e} ${l}</span><textarea name="an_${k}" rows="3" placeholder="${r.analysis[k] ? '' : 'لا توجد بيانات كافية لاستنتاج — اكتب ما تراه مناسبًا أو اتركه فارغًا'}">${r.analysis[k] || ''}</textarea></label>`)}
      <label class="field"><span>📝 ملاحظات الأداء</span><textarea name="notes" rows="3" placeholder="ملاحظة في كل سطر">${r.notes || ''}</textarea></label>
      <div class="row"><button class="btn ghost" data-back>${icon('arrowR')} السابق</button><button class="btn primary lg grow" data-next>التالي ${icon('arrowL')}</button></div></div>`;
  };
  const payload = () => {
    const c = clients.find((x) => x.id === r.client_id) || {};
    const metrics = usedMetrics(r.metrics.filter((m) => !r.hidden.includes(m.key)));
    return { client_id: r.client_id, platform: r.platform, campaign_name: r.campaign_name || null, period_from: r.period_from, period_to: r.period_to, goal: r.goal, metrics, analysis: r.analysis, notes: r.notes, _c: c, kpi: r.goal === clientGoal ? clientKpi : null };
  };
  const step3 = () => {
    const p = payload();
    return html`${header()}<p class="small muted" style="margin:0 2px 8px">${icon('eye', 'sm')} معاينة التقرير قبل الحفظ</p>${reportPaper({ ...p, client_name: p._c.name, store_name: p._c.store_name, logo: p._c.logo, client_kpi: p.kpi }, null)}
      <div class="row" style="margin-top:14px"><button class="btn ghost" data-back>${icon('arrowR')} تعديل</button><button class="btn primary lg grow" data-save>${icon('save')} حفظ المراجعة</button></div>`;
  };

  const draw = () => { mount(main, [step1, step2, step3][stepN - 1]()); window.scrollTo(0, 0); };
  const redrawMetrics = () => { const box = main.querySelector('[data-mbox]'); if (box) mount(box, metricsBox()); };
  draw();

  main.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-mval]')) {
      const key = t.closest('[data-key]').dataset.key, m = r.metrics.find((x) => x.key === key);
      m.value = t.value === '' ? null : Number(t.value); m.auto = false; r.analysis = null; keep();
      // refresh only the calculated hints (keep focus in the field being typed)
      for (const v of visible()) { const row = main.querySelector(`[data-key="${v.key}"]`); if (!row || row.contains(t)) continue; const inpEl = row.querySelector('[data-mval]'); row.classList.toggle('auto', v.auto); if (v.auto) inpEl.placeholder = `تلقائي: ${fmtMetric(v)}`; const hint = row.querySelector('.xs[style]'); if (hint) hint.textContent = v.auto ? `= ${fmtMetric(v)} (محسوب من بياناتك)` : ''; else if (v.auto) row.insertAdjacentHTML('beforeend', `<span class="xs" style="color:var(--cyan)">= ${esc(fmtMetric(v))} (محسوب من بياناتك)</span>`); }
      return;
    }
    if (t.name?.startsWith('an_')) { r.analysis[t.name.slice(3)] = t.value; keep(); return; }
    if (t.name) { r[t.name] = t.value; keep(); }
  });
  main.addEventListener('change', (e) => { const t = e.target; if (t.name && !t.matches('[data-mval]') && !t.name.startsWith('an_')) { r[t.name] = t.value; keep(); } });
  main.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-pick-client]')) {
      const id = await sheet({ title: 'اختر العميل', body: html`<input type="search" data-cs placeholder="بحث…" style="margin-bottom:10px"><div class="list">${clients.filter((c) => c.status !== 'former').map((c) => html`<button class="item" data-cid="${c.id}" data-name="${c.name}" style="width:100%;text-align:start">${logo(c, 'sm')}<span class="grow">${c.name}</span></button>`)}</div>`,
        onMount: (el, close) => { el.addEventListener('click', (ev) => { const b = ev.target.closest('[data-cid]'); if (b) close(b.dataset.cid); }); el.querySelector('[data-cs]').addEventListener('input', (ev) => el.querySelectorAll('[data-cid]').forEach((b) => { b.style.display = b.dataset.name.includes(ev.target.value) ? '' : 'none'; })); } });
      if (id) { r.client_id = id; await applyClient(id); keep(); draw(); }
      return;
    }
    const g = t.closest('[data-goal]');
    if (g) { setGoal(g.dataset.goal, false); prevReview = r.client_id ? (await get(`/api/clients/${r.client_id}/last-review?goal=${r.goal}`).catch(() => ({}))).report?.metrics || null : null; keep(); draw(); return; }
    const hide = t.closest('[data-mhide]');
    if (hide) { r.hidden.push(hide.closest('[data-key]').dataset.key); r.analysis = null; keep(); redrawMetrics(); return; }
    if (t.closest('[data-mshow]')) {
      const key = await sheet({ title: 'المؤشرات المخفية', body: html`<div class="list">${r.metrics.filter((m) => r.hidden.includes(m.key)).map((m) => html`<button class="item" data-k="${m.key}" style="width:100%;text-align:start">${icon('eye', 'sm')}<span class="grow">${m.label}</span></button>`)}</div>`,
        onMount: (el, close) => el.addEventListener('click', (ev) => { const b = ev.target.closest('[data-k]'); if (b) close(b.dataset.k); }) });
      if (key) { r.hidden = r.hidden.filter((k) => k !== key); keep(); redrawMetrics(); }
      return;
    }
    const ed = t.closest('[data-medit]');
    if (ed || t.closest('[data-madd]')) {
      const m = ed ? r.metrics.find((x) => x.key === ed.closest('[data-key]').dataset.key) : null;
      const res = await formSheet({ title: m ? 'تعديل المؤشر' : 'إضافة مؤشر', submit: m ? 'حفظ' : 'إضافة',
        body: html`${field('اسم المؤشر', inp('label', m?.label || '', { req: true, ph: 'مثال: عدد الزيارات للمتجر' }))}
          ${field('الوحدة', sel('unit', UNITS, m?.unit || 'num'))}${m ? '' : field('القيمة (اختياري)', inp('value', '', { type: 'number', step: 'any' }))}`,
        onSubmit: (d) => d });
      if (!res) return;
      if (m) { m.label = res.label; m.unit = res.unit; }
      else r.metrics.push({ key: 'c' + Date.now().toString(36), label: res.label, unit: res.unit, value: res.value ?? null, custom: true });
      r.analysis = null; keep(); redrawMetrics(); return;
    }
    const p = t.closest('[data-period]');
    if (p) {
      const td = today(), k = p.dataset.period;
      if (k === 'month') { r.period_from = td.slice(0, 8) + '01'; r.period_to = td; }
      else if (k === 'prev') { const first = td.slice(0, 8) + '01'; const lastPrev = addDays(first, -1); r.period_from = lastPrev.slice(0, 8) + '01'; r.period_to = lastPrev; }
      else { r.period_from = addDays(td, -(Number(k) - 1)); r.period_to = td; }
      main.querySelector('[name=period_from]').value = r.period_from; main.querySelector('[name=period_to]').value = r.period_to; keep(); return;
    }
    if (t.closest('[data-regen]')) { r.analysis = analysisText(analyze(r.goal, visible(), prevReview)); keep(); draw(); return; }
    if (t.closest('[data-back]')) { stepN--; draw(); return; }
    if (t.closest('[data-next]')) {
      if (stepN === 1) {
        if (!r.client_id) return toast('اختر العميل أولًا', 'err');
        if (!r.period_from || !r.period_to || r.period_to < r.period_from) return toast('تحقق من فترة المراجعة', 'err');
        if (!usedMetrics(r.metrics.filter((m) => !r.hidden.includes(m.key))).length) return toast('أدخل رقمًا واحدًا على الأقل', 'err');
      }
      stepN++; draw(); return;
    }
    const sv = t.closest('[data-save]');
    if (sv) {
      sv.disabled = true;
      try {
        const { _c, kpi: _k, ...body } = payload();
        const res = editing ? await put(`/api/reports/${params.id}`, body) : await post('/api/reports', body);
        clearDraft();
        go(`#/reports/${editing ? params.id : res.id}?saved=1`);
      } catch (err) { toast(err.message, 'err'); sv.disabled = false; }
    }
  });
}
export { raw, n, date };
