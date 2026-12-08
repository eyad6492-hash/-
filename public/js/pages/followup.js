import { html, raw, icon, mount, logo, date, dateTime, empty, toast, esc, n, confirmBox, sheet } from '../ui.js';
import { get, post, put } from '../api.js';
import { can, setTitle, go, state, refresh } from '../app.js';
import { RATINGS, CAMPAIGN_STATUS } from '../shared.js';
import { RATE_BADGE } from './client.js';
import { goalLabel } from '../goals.js';

export default async function followupPage(main, _p, q, stale) {
  setTitle('المتابعة اليومية');
  const [queue, hist, ck, rd] = await Promise.all([get('/api/followups/queue'), get('/api/followups'), get('/api/checklist').catch(() => ({ trials: [] })), get('/api/review/round')]);
  if (stale()) return;
  const R = rd.round;
  if (q.client) return runWizard(main, queue, queue.items.filter((c) => c.id === q.client).length ? queue.items.filter((c) => c.id === q.client) : [{ id: q.client, name: '' }], true);
  if (q.start) {
    if (R?.status !== 'active') { toast('لا توجد دورة مراجعة قيد التنفيذ — اضغط «بدء مراجعة جديدة»'); return go('#/followup'); }
    // continue from the saved stop point, then any earlier clients that were skipped
    const at = R.stop ? R.stop.number - 1 : 0;
    const order = [...R.items.slice(at), ...R.items.slice(0, at)].filter((x) => x.status === 'pending').map((x) => ({ id: x.client_id, name: x.name, number: x.number }));
    return runWizard(main, queue, order, false, R);
  }

  const active = R?.status === 'active';
  const items = R?.items || [];
  const pending = items.filter((x) => x.status === 'pending'), done = items.filter((x) => x.status === 'reviewed');
  const stat = (v, l, col) => html`<div class="rv-stat"><b class="num" style="color:${col}">${v}</b><span>${l}</span></div>`;
  const startBtn = html`<button class="btn primary lg block" data-new-round>${icon('rotate')} بدء مراجعة جديدة</button>
    <p class="xs muted" style="margin:6px 2px 0">تبدأ دورة جديدة لجميع العملاء (${rd.clients_now} عميل) من العميل الأول ويعود العداد إلى 0 من ${rd.clients_now}. الدورات السابقة تبقى محفوظة في السجل.</p>`;
  mount(main, html`
    ${!R ? html`<div class="card rv-card done"><div class="row between"><b style="font-size:16px">${icon('calendarCheck', 'sm')} مهمة المراجعة</b><span class="badge b-gray">لم تبدأ</span></div>
      <p class="small muted" style="margin:8px 0 12px">لا توجد دورة مراجعة بعد.</p>${startBtn}</div>` : html`
    <div class="card rv-card ${active ? '' : 'done'}">
      <div class="row between"><b style="font-size:16px">${icon('calendarCheck', 'sm')} مهمة المراجعة — الدورة ${R.number}</b>
        <span class="badge ${active ? 'b-gold' : 'b-green'}" style="font-size:13px">${active ? 'قيد التنفيذ' : 'مكتملة ✓'}</span></div>
      <div class="xs muted" style="margin-top:4px">بدأت ${date(R.start_date)}${active && R.days_open ? ` — مستمرة منذ ${R.days_open === 1 ? 'يوم' : `${R.days_open} أيام`} (يُحفظ تقدمك حتى تكتمل)` : ''}${!active && R.completed_at ? ` • اكتملت ${dateTime(R.completed_at)}` : ''}</div>
      ${!active ? html`<div class="rv-complete">${icon('checkCircle')} <div><b>مهمة المراجعة مكتملة</b><div class="small">تمت مراجعة <span class="num">${R.reviewed}</span> من <span class="num">${R.total}</span></div></div></div>` : ''}
      <div class="rv-grid">${stat(R.total, 'إجمالي العملاء', 'var(--text)')}${stat(R.reviewed, 'تمت مراجعتهم', '#4ade80')}${stat(active ? R.remaining : R.total - R.reviewed, 'المتبقون', '#fb7185')}${stat(`${R.percent}%`, 'نسبة الإنجاز', 'var(--cyan)')}</div>
      <div class="progress" style="margin-top:10px"><i style="width:${R.percent}%"></i></div>
      <div class="kvlist" style="margin-top:12px">
        ${active ? html`<div><span>آخر عميل وصلت إليه</span><span>${R.stop ? html`<b>${R.stop.name}</b> <span class="muted">(#${R.stop.number})</span>` : 'تمت مراجعة الجميع'}</span></div>` : ''}
        <div><span>آخر مراجعة</span><span>${R.last_reviewed ? html`${R.last_reviewed.name} — ${dateTime(R.last_reviewed.at)}` : '—'}</span></div>
        <div><span>آخر نشاط</span><span>${R.last_activity_at ? dateTime(R.last_activity_at) : '—'}</span></div></div>
      ${active ? html`<div class="stack" style="gap:8px;margin-top:14px">
          ${pending.length ? html`<button class="btn primary lg block" data-start>${icon('play')} ${R.reviewed ? `استكمال المراجعة${R.stop ? ` — من ${R.stop.name}` : ''}` : 'ابدأ المراجعة'}</button>` : ''}
          <button class="btn success lg block" data-finish>${icon('checkCircle')} إنهاء مهمة المراجعة اليومية</button></div>
        <p class="xs muted" style="margin:8px 2px 0">لا تُصفَّر المراجعة بدخول يوم جديد. تكتمل الدورة عند مراجعة جميع العملاء أو بالضغط على «إنهاء مهمة المراجعة اليومية»، ولا تبدأ دورة جديدة إلا بالضغط على «بدء مراجعة جديدة».</p>`
      : html`<div style="margin-top:14px">${startBtn}</div>
        ${rd.can_reopen ? html`<button class="btn ghost block" style="margin-top:8px" data-reopen>${icon('rotate', 'sm')} إعادة فتح المهمة (إذا أنهيتها بالخطأ)</button>` : ''}`}
    </div>`}
    ${ck.trials?.length ? html`<div class="section"><div class="section-head"><h3>${icon('sparkles', 'sm')} عملاء التجارب — مراجعة اليوم (${ck.trials.filter((x) => x.checked).length}/${ck.trials.length})</h3></div>
      <div class="list grid-auto">${ck.trials.map((t) => html`<a class="item trial-row ${t.checked ? 'checked' : ''}" href="#/trials/${t.id}">${logo(t)}<div class="it-body"><div class="it-title">${t.name} – تجربة إعلانية</div>
        <div class="it-sub">اليوم ${t.day_no} من ${t.days} • ${t.days_left === 0 ? 'تنتهي اليوم' : t.days_left === 1 ? 'متبقي يوم واحد' : t.days_left === 2 ? 'متبقي يومان' : `متبقي ${t.days_left} أيام`} • تنتهي ${date(t.end_date)}</div>
        <div class="xs muted">${t.ad_goal ? `🎯 ${goalLabel(t.ad_goal, t.ad_goal_label)}` : 'بدون هدف محدد'}${t.notes ? ` • 📝 ${t.notes}` : ''}</div></div>
        <span class="badge ${t.checked ? 'b-green' : 'b-cyan'}">${t.checked ? '✓ تمت' : 'راجِع'}</span></a>`)}</div></div>` : ''}
    ${active ? html`<div class="section"><div class="section-head"><h3>المتبقون في هذه الدورة (${pending.length})</h3></div>
      <div class="list grid-auto">${pending.length ? pending.map((c) => html`<a class="item ${R.stop?.client_id === c.client_id ? 'rv-here' : ''}" href="#/followup?client=${c.client_id}">${logo(c)}<div class="it-body"><div class="it-title"><span class="muted num">#${c.number}</span> ${c.name}</div><div class="it-sub">${c.platforms.join(' / ') || '—'}</div></div>${R.stop?.client_id === c.client_id ? html`<span class="badge b-gold">توقفت هنا</span>` : html`<span class="badge b-pink">مراجعة</span>`}</a>`) : empty('لا يوجد عملاء متبقون في هذه الدورة', 'checkCircle')}</div></div>` : ''}
    ${done.length ? html`<div class="section"><div class="section-head"><h3>تمت مراجعتهم في هذه الدورة (${done.length})</h3></div><div class="list grid-auto">${done.map((c) => html`<a class="item" href="#/clients/${c.client_id}?tab=followups">${logo(c)}<div class="it-body"><div class="it-title"><span class="muted num">#${c.number}</span> ${c.name}</div><div class="it-sub">${dateTime(c.reviewed_at)}</div></div><span class="badge b-green">${icon('check', 'sm')} تم</span></a>`)}</div></div>` : ''}
    <div class="section"><div class="section-head"><h3>${icon('history', 'sm')} سجل دورات المراجعة</h3></div>
      <div class="list">${rd.history.length ? rd.history.map((h) => html`<button type="button" class="item" data-round="${h.id}" style="width:100%;text-align:start"><span class="logo sm ${h.status === 'active' ? 'qc-gold' : 'qc-green'}">${icon(h.status === 'active' ? 'clock' : 'checkCircle', 'sm')}</span><div class="it-body"><div class="it-title">الدورة ${h.number} — ${date(h.start_date)}${h.completed_date && h.completed_date !== h.start_date ? ` ← ${date(h.completed_date)}` : ''}</div><div class="it-sub">تمت مراجعة ${h.reviewed} من ${h.total}${h.completed_at ? ` • اكتملت ${dateTime(h.completed_at)}` : ' • قيد التنفيذ'}</div></div><span class="badge ${h.status === 'active' ? 'b-gold' : 'b-green'}">${h.status === 'active' ? 'قيد التنفيذ' : 'مكتملة'}</span></button>`) : empty('لا توجد دورات بعد', 'history')}</div></div>
    <div class="section"><div class="section-head"><h3>السجل التاريخي</h3></div>
      <div class="list">${hist.items.length ? hist.items.slice(0, 60).map((f) => html`<a class="item" href="#/clients/${f.client_id}?tab=followups">${logo({ name: f.client_name, logo: f.logo }, 'sm')}<div class="it-body"><div class="it-title">${f.client_name}</div><div class="it-sub">${date(f.date)} • ${f.user_name || ''}${f.notes ? ' • ' + f.notes : ''}</div></div>${f.rating ? html`<span class="badge ${RATE_BADGE[f.rating]}">${RATINGS[f.rating]}</span>` : ''}</a>`) : empty('لا يوجد سجل بعد', 'history')}</div></div>`);
  main.addEventListener('click', async (e) => {
    if (e.target.closest('[data-start]')) return go('#/followup?start=1');
    if (e.target.closest('[data-finish]')) {
      const msg = R.remaining ? `ما زال ${R.remaining} عميل لم تتم مراجعتهم. إنهاء المهمة يسجلها مكتملة (${R.reviewed} من ${R.total}). بعدها يمكنك بدء مراجعة جديدة متى شئت. متأكد؟` : `إنهاء مهمة المراجعة اليومية؟ (${R.reviewed} من ${R.total})`;
      if (!(await confirmBox(msg, { ok: 'إنهاء المهمة', title: 'إنهاء مهمة المراجعة اليومية' }))) return;
      try { const r = await post('/api/review/round/finish', {}); toast(`✅ تم إنهاء مهمة المراجعة — ${r.reviewed} من ${r.total}`); refresh(); } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const nb = e.target.closest('[data-new-round]');
    if (nb) {
      if (!(await confirmBox(`بدء دورة مراجعة جديدة لجميع العملاء (${rd.clients_now} عميل)؟ يعود العداد إلى 0 وتبدأ من العميل الأول. الدورات السابقة تبقى محفوظة.`, { ok: 'بدء مراجعة جديدة', title: 'بدء مراجعة جديدة' }))) return;
      nb.disabled = true;
      try { const r = await post('/api/review/round/start', {}); toast(`✅ بدأت الدورة ${r.round.number} — 0 من ${r.round.total}`); refresh(); } catch (err) { toast(err.message, 'err'); nb.disabled = false; }
      return;
    }
    const hr = e.target.closest('[data-round]'); if (hr) return roundSheet(hr.dataset.round);
    if (e.target.closest('[data-reopen]')) { try { await post('/api/review/round/reopen', {}); toast('أُعيد فتح مهمة المراجعة'); refresh(); } catch (err) { toast(err.message, 'err'); } }
  });
}

/** Details of one round (current or past): dates, counts and every client's status. */
async function roundSheet(id) {
  const { round: r } = await get(`/api/review/rounds/${id}`);
  return sheet({
    title: `الدورة ${r.number} — ${r.status === 'active' ? 'قيد التنفيذ' : 'مكتملة'}`,
    body: html`<div class="kvlist"><div><span>البداية</span><span>${dateTime(r.started_at)}</span></div>${r.completed_at ? html`<div><span>الاكتمال</span><span>${dateTime(r.completed_at)}</span></div>` : ''}
        <div><span>تمت مراجعتهم</span><span class="num">${r.reviewed} من ${r.total} (${r.percent}%)</span></div></div>
      <div class="stack" style="gap:6px;margin-top:12px">${r.items.map((c) => html`<div class="row" style="gap:8px;padding:6px 0;border-bottom:1px dashed var(--border)"><span class="muted num xs">#${c.number}</span><span class="grow small">${c.name}</span>${c.status === 'reviewed' ? html`<span class="badge b-green">✓ ${dateTime(c.reviewed_at)}</span>` : html`<span class="badge b-gray">لم تتم</span>`}</div>`)}</div>`,
  });
}

async function runWizard(main, queue, list, single, round = null) {
  if (!list.length) { toast('لا يوجد عملاء بانتظار المراجعة'); return go('#/followup'); }
  let i = 0, reviewedNow = 0;
  const checklist = (queue.checklist || []).map((l) => (typeof l === 'string' ? l : l.label));
  const step = async () => {
    const c0 = list[i];
    if (round) put('/api/review/round/position', { client_id: c0.id }).catch(() => {});  // remember the stop point (server-side)
    const d = await get(`/api/clients/${c0.id}`);
    const c = d.client;
    const camps = (d.campaigns || []).filter((k) => !['ended'].includes(k.status));
    const st = { items: checklist.map((label) => ({ label, value: 'na' })), rating: null };
    const doneBefore = round ? round.reviewed + reviewedNow : 0;
    setTitle(single ? `متابعة ${c.name}` : round ? `المراجعة — العميل #${c0.number} من ${round.total}` : `مراجعة اليوم ${i + 1}/${list.length}`);
    mount(main, html`
      ${!single ? html`<div class="row" style="margin-bottom:6px"><div class="progress grow"><i style="width:${round ? (doneBefore / round.total) * 100 : (i / list.length) * 100}%"></i></div><span class="small muted num">${round ? `${doneBefore}/${round.total}` : `${i + 1}/${list.length}`}</span></div>
        ${round ? html`<div class="row between xs muted" style="margin-bottom:10px"><span>العميل #${c0.number} • تمت ${doneBefore} • متبقي ${round.total - doneBefore}</span><a class="link" href="#/followup">${icon('pause', 'sm')} توقف مؤقت</a></div>` : ''}` : ''}
      <div class="card"><div class="row">${logo(c)}<div class="grow"><div class="bold" style="font-size:17px">${c.name}</div><div class="muted small">${c.platforms.join(' / ')} • ميزانية يومية ${c.daily_budget ? n(c.daily_budget) : '—'} • آخر متابعة ${c.last_followup ? date(c.last_followup) : 'لا يوجد'}</div></div><a class="btn sm ghost" href="#/clients/${c.id}">${icon('user', 'sm')}</a></div></div>
      ${camps.length ? html`<div class="section card"><div class="section-head"><h3>الحملات التي تمت مراجعتها</h3></div><div class="stack" style="gap:6px">${camps.map((k) => html`<label class="check" style="justify-content:space-between;padding:6px 2px"><span><input type="checkbox" data-camp value="${k.id}" checked> ${k.name} <span class="muted xs">(${k.platform})</span></span><span class="badge b-gray">${CAMPAIGN_STATUS[k.status]}</span></label>`)}</div></div>` : ''}
      <div class="section"><div class="section-head"><h3>قائمة المتابعة</h3><button class="link" data-all-yes>الكل ✓</button></div>
        <div class="stack" style="gap:6px" data-cl>${st.items.map((x, j) => clRow(x, j))}</div>
        <div class="row" style="margin-top:8px"><input data-new-item placeholder="إضافة بند آخر لهذه المتابعة…"><button class="btn sm" data-add-item>${icon('plus', 'sm')}</button></div></div>
      <div class="section"><div class="section-head"><h3>تقييم الأداء</h3></div>
        <div class="rating">${Object.entries(RATINGS).map(([k, l]) => html`<button class="r-${k}" data-rate="${k}">${l}</button>`)}</div></div>
      <div class="section form-grid">
        <label class="field"><span>ملاحظات</span><textarea data-notes rows="2" placeholder="ما الذي لاحظته؟"></textarea></label>
        <label class="field"><span>الإجراءات التي تم اتخاذها</span><textarea data-actions rows="2" placeholder="مثال: رفع الميزانية 20%، إيقاف إعلان ضعيف"></textarea></label>
        ${can('tasks.manage') ? html`<label class="field"><span>مهام ناتجة عن المراجعة (سطر لكل مهمة)</span><textarea data-tasks rows="2" placeholder="مثال: تجهيز محتوى جديد"></textarea></label>` : ''}
      </div>
      <div class="row" style="margin-top:16px;position:sticky;bottom:calc(var(--nav-h) + 10px + var(--safe-b));z-index:5">
        ${!single ? html`<button class="btn ghost" data-skip>تخطي</button>` : ''}
        <button class="btn primary lg grow" data-save>${single || i === list.length - 1 ? 'حفظ المتابعة' : 'حفظ والتالي'} ${icon('arrowL')}</button></div>`);

    const cl = main.querySelector('[data-cl]');
    const redraw = () => mount(cl, st.items.map((x, j) => clRow(x, j)));
    const onClick = async (e) => {
      const yn = e.target.closest('[data-yn]');
      if (yn) { st.items[+yn.dataset.j].value = yn.dataset.yn; redraw(); return; }
      if (e.target.closest('[data-all-yes]')) { st.items.forEach((x) => (x.value = 'yes')); redraw(); return; }
      if (e.target.closest('[data-add-item]')) { const inpEl = main.querySelector('[data-new-item]'); if (inpEl.value.trim()) { st.items.push({ label: inpEl.value.trim(), value: 'yes' }); inpEl.value = ''; redraw(); } return; }
      const r = e.target.closest('[data-rate]');
      if (r) { st.rating = r.dataset.rate; main.querySelectorAll('[data-rate]').forEach((b) => b.classList.toggle('on', b === r)); return; }
      if (e.target.closest('[data-skip]')) { main.removeEventListener('click', onClick); next(); return; }
      const sv = e.target.closest('[data-save]');
      if (sv) {
        sv.disabled = true;
        try {
          await post('/api/followups', {
            client_id: c.id, rating: st.rating, checklist: st.items,
            campaign_ids: [...main.querySelectorAll('[data-camp]:checked')].map((x) => x.value),
            notes: main.querySelector('[data-notes]').value, actions: main.querySelector('[data-actions]').value,
            tasks: (main.querySelector('[data-tasks]')?.value || '').split('\n').map((t) => t.trim()).filter(Boolean).map((title) => ({ title, priority: st.rating === 'urgent' ? 'urgent' : 'medium' })),
          });
          toast(`تم حفظ متابعة ${c.name}`); reviewedNow++;
          main.removeEventListener('click', onClick); next();
        } catch (err) { toast(err.message, 'err'); sv.disabled = false; }
      }
    };
    main.addEventListener('click', onClick);
  };
  const next = () => {
    i++;
    if (single) return go(`#/clients/${list[0].id}?tab=followups`);
    if (i >= list.length) { toast(round ? '🎉 وصلت لنهاية القائمة' : '🎉 أنهيت مراجعة اليوم'); return go('#/followup'); }
    window.scrollTo(0, 0); step();
  };
  await step();
}

function clRow(x, j) {
  return html`<div class="cl-item"><span class="q">${x.label}</span><span class="yn">
    <button data-yn="yes" data-j="${j}" class="${x.value === 'yes' ? 'on-yes' : ''}">نعم</button>
    <button data-yn="no" data-j="${j}" class="${x.value === 'no' ? 'on-no' : ''}">لا</button>
    <button data-yn="na" data-j="${j}" class="${x.value === 'na' ? 'on-na' : ''}">—</button></span></div>`;
}
export { raw, esc, state };
