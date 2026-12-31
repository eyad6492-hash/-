// Reusable form sheets. Each returns the API result (truthy) when saved, or undefined when cancelled.
import { html, raw, icon, field, inp, sel, ta, checks, formSheet, sheet, toast, readImageAsDataURL, esc, moneyText, date, logo, confirmBox } from './ui.js';
import { get, post, put, lookups, invalidate } from './api.js';
import { state } from './app.js';
import { GOALS, DEFAULT_KPI, kpiChoices, kpiLabel, goalLabel } from './goals.js';
import { BILLING_MODELS, PLATFORMS, PAY_METHODS, PAY_TYPES, TASK_PRIORITY, TASK_STATUS, RECURRENCE, CAMPAIGN_STATUS, VAULT_TYPES, SUB_TYPES, BILLING_MODES, addMonths, addDays, diffDays, tenure, defaultFirstDue } from './shared.js';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: state.settings.timezone || 'Asia/Riyadh' }).format(new Date());
export { today };

/** Record a payment; if the server sees the same payment entered moments ago, ask before recording it again. */
async function postPayment(clientId, body) {
  try { return await post(`/api/clients/${clientId}/payments`, body); }
  catch (e) {
    if (e.code !== 'possible_duplicate') throw e;
    if (!(await confirmBox(e.message, { ok: 'نعم، سجّلها مرة أخرى', title: 'دفعة مكررة محتملة' }))) return null;
    return post(`/api/clients/${clientId}/payments`, { ...body, confirm_duplicate: true });
  }
}

async function clientOptions(selected, { required = true, allowNone = false } = {}) {
  const list = await lookups.clients();
  return sel('client_id', list.filter((c) => c.status !== 'former' || c.id === selected).map((c) => ({ v: c.id, l: c.name + (c.store_name ? ` — ${c.store_name}` : '') })), selected, { req: required, empty: allowNone ? 'بدون عميل' : 'اختر العميل' });
}
export { clientOptions };

// ---------------- Client ----------------
export async function clientForm(c = {}) {
  const editing = !!c.id;
  const cats = await lookups.categories();
  const links = c.other_links || [];
  const custom = c.custom_fields || [];
  const body = html`
    <div class="row" style="gap:14px">
      <label style="cursor:pointer" title="شعار النشاط"><input type="file" accept="image/*" name="logo_file" hidden>
        <span class="logo lg" data-logo-prev style="background:var(--surface-2);border:1px dashed var(--border-2)">${c.logo ? raw(`<img src="${esc(c.logo)}" style="width:100%;height:100%;object-fit:cover">`) : icon('image')}</span></label>
      <input type="hidden" name="logo" value="${c.logo || ''}">
      <div class="grow form-grid">${field('اسم العميل *', inp('name', c.name, { req: true, ph: 'مثال: متجر العطور الفاخرة' }))}</div>
    </div>
    <div class="form-grid cols-2">
      ${field('اسم المتجر / النشاط التجاري', inp('store_name', c.store_name))}
      ${field('نوع النشاط', inp('business_type', c.business_type, { ph: 'عطور، مطعم، ملابس…' }))}
      ${field('نوع التعامل', sel('billing_model', BILLING_MODELS, c.billing_model || 'subscription'))}
      ${field('الهدف الإعلاني', sel('ad_goal', GOALS, c.ad_goal || '', { empty: 'غير محدد' }))}
      ${field('رقم الجوال', inp('phone', c.phone, { type: 'tel', ph: '05xxxxxxxx' }))}
      ${field('البريد الإلكتروني', inp('email', c.email, { type: 'email' }))}
    </div>
    ${field('التصنيفات', checks('category_ids', cats.map((x) => ({ v: x.id, l: x.name })), c.category_ids))}
    ${field('الوسوم (Tags) — افصل بفاصلة', inp('tags', (c.tags || []).join('، '), { ph: 'VIP، سلة، زد' }))}
    ${field('المنصات التي تتم إدارتها', checks('platforms', PLATFORMS, c.platforms))}
    <div class="form-grid cols-2">
      ${field('رابط المتجر', inp('store_url', c.store_url, { type: 'url', ph: 'https://' }))}
      ${field('رابط حساب TikTok', inp('tiktok_url', c.tiktok_url, { type: 'url', ph: 'https://www.tiktok.com/@' }))}
      ${field('رابط TikTok Ads', inp('tiktok_ads_url', c.tiktok_ads_url, { type: 'url' }))}
      ${field('تاريخ بداية العمل الفعلي مع العميل', inp('start_date', c.start_date || (editing ? '' : today()), { type: 'date' }))}
      <div class="xs muted" data-tenure style="align-self:end;padding-bottom:12px">${tenure(c.start_date, today())?.label ? `مدة التعامل: ${tenure(c.start_date, today()).label}` : ''}</div>
      ${field('ميزانية الإعلانات اليومية', inp('daily_budget', c.daily_budget, { type: 'number', step: 'any', min: 0 }))}
      ${field('المراجعة كل (يوم)', inp('followup_every', c.followup_every || state.settings.followup_default_every || 1, { type: 'number', min: 1 }))}
      ${field('موعد التواصل القادم', inp('next_contact_date', c.next_contact_date, { type: 'date' }))}
    </div>
    <fieldset><legend>روابط منصات أخرى</legend><div class="stack" data-links>${(links.length ? links : [{}]).map((l) => linkRow(l))}</div>
      <button type="button" class="btn sm ghost" data-add-link style="margin-top:8px">${icon('plus', 'sm')} رابط</button></fieldset>
    <fieldset><legend>تنبيه الدفع</legend><div class="form-grid cols-2"><label class="check"><input type="checkbox" name="pay_alert_enabled" ${c.pay_alert_enabled ? raw('checked') : ''}> تفعيل التنبيه قبل موعد الدفع</label>
      ${field('التنبيه قبل الدفع بـ (يوم)', inp('pay_alert_days', c.pay_alert_days || state.settings.default_pay_alert_days || 3, { type: 'number', min: 1, attrs: 'max="90"' }))}</div></fieldset>
    ${!editing ? html`<fieldset><legend>الاشتراك الأول (اختياري)</legend><label class="check" style="margin-bottom:8px"><input type="checkbox" name="with_sub"> إضافة اشتراك الآن</label><div data-subbox class="hidden stack">${subscriptionFields({}, { start: today(), prefix: 'sub_' })}${field('الخدمات', inp('sub_services', 'إدارة حملات إعلانية'))}</div></fieldset>` : ''}
    <fieldset><legend>بيانات إضافية مخصصة</legend><div class="stack" data-custom>${(custom.length ? custom : [{}]).map((x) => customRow(x))}</div>
      <button type="button" class="btn sm ghost" data-add-custom style="margin-top:8px">${icon('plus', 'sm')} حقل</button></fieldset>
    ${field('ملاحظات', ta('notes', c.notes))}`;
  return formSheet({
    title: editing ? 'تعديل بيانات العميل' : 'إضافة عميل جديد', body, submit: editing ? 'حفظ التعديلات' : 'إضافة العميل', wide: true,
    onMount: (el) => {
      if (!editing) { bindSubscriptionFields(el, 'sub_'); el.querySelector('[name=with_sub]').addEventListener('change', (e) => el.querySelector('[data-subbox]').classList.toggle('hidden', !e.target.checked)); }
      el.querySelector('[name=start_date]').addEventListener('change', (e) => { const t = tenure(e.target.value, today()); el.querySelector('[data-tenure]').textContent = t ? `مدة التعامل: ${t.label} (${t.days} يوم)` : ''; });
      el.querySelector('[data-add-link]').addEventListener('click', () => el.querySelector('[data-links]').insertAdjacentHTML('beforeend', String(linkRow({}))));
      el.querySelector('[data-add-custom]').addEventListener('click', () => el.querySelector('[data-custom]').insertAdjacentHTML('beforeend', String(customRow({}))));
      el.querySelector('[name=logo_file]').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { const d = await readImageAsDataURL(f, 256); el.querySelector('[name=logo]').value = d; el.querySelector('[data-logo-prev]').innerHTML = `<img src="${d}" style="width:100%;height:100%;object-fit:cover">`; }
        catch (err) { toast(err.message, 'err'); }
      });
    },
    onSubmit: async (d, el) => {
      const rows = (sel2) => [...el.querySelectorAll(sel2)];
      const body = {
        name: d.name, store_name: d.store_name, business_type: d.business_type, billing_model: d.billing_model, ad_goal: d.ad_goal || null, phone: d.phone, email: d.email,
        category_ids: d.category_ids || [], tags: String(d.tags || '').split(/[,،]/).map((s) => s.trim()).filter(Boolean), platforms: d.platforms || [],
        store_url: d.store_url, tiktok_url: d.tiktok_url, tiktok_ads_url: d.tiktok_ads_url, start_date: d.start_date || null, daily_budget: d.daily_budget,
        followup_every: d.followup_every, next_contact_date: d.next_contact_date || null, notes: d.notes, logo: d.logo || null,
        other_links: rows('[data-link-row]').map((r) => ({ label: r.querySelector('[data-l]').value, url: r.querySelector('[data-u]').value })).filter((l) => l.url),
        custom_fields: rows('[data-custom-row]').map((r) => ({ label: r.querySelector('[data-l]').value, value: r.querySelector('[data-u]').value })).filter((x) => x.label),
      };
      body.pay_alert_enabled = !!d.pay_alert_enabled; body.pay_alert_days = d.pay_alert_days;
      if (!editing && d.with_sub) body.subscription = { ...pickSub(d, 'sub_'), services: d.sub_services, platforms: body.platforms };
      const r = editing ? await put(`/api/clients/${c.id}`, body) : await post('/api/clients', body);
      invalidate('clients'); toast(editing ? 'تم حفظ التعديلات' : 'تمت إضافة العميل');
      return editing ? { id: c.id } : r;
    },
  });
}
const linkRow = (l) => html`<div class="row" data-link-row><input data-l placeholder="المنصة" value="${l.label || ''}" style="flex:0 0 32%"><input data-u type="url" placeholder="https://" value="${l.url || ''}"></div>`;
const customRow = (x) => html`<div class="row" data-custom-row><input data-l placeholder="اسم الحقل" value="${x.label || ''}" style="flex:0 0 40%"><input data-u placeholder="القيمة" value="${x.value || ''}"></div>`;

// ---------------- Payment ----------------
export async function paymentForm({ client_id, payment, remaining, amount_due, next_due, commission } = {}) {
  const editing = !!payment?.id;
  const p = payment || {};
  if (editing) {
    return formSheet({
      title: 'تعديل دفعة',
      body: html`<div class="form-grid cols-2">
        ${field('المبلغ *', inp('amount', p.amount, { type: 'number', step: 'any', min: 0, req: true }))}
        ${field('تاريخ استلام الدفعة', inp('date', p.date, { type: 'date' }))}
        ${field('طريقة الدفع', sel('method', PAY_METHODS, p.method || 'transfer'))}
        ${field('نوع الدفعة', sel('type', PAY_TYPES, p.type || 'subscription'))}
        ${field('الفترة التي تغطيها', inp('period', p.period))}${field('رقم مرجع', inp('reference', p.reference))}</div>
        ${field('ملاحظات', ta('notes', p.notes, '', 2))}
        <p class="xs muted" style="margin:0">لتغيير موعد الدفعة القادمة استخدم «تعديل الموعد» في ملف العميل.</p>`,
      submit: 'حفظ',
      onSubmit: async (d) => { const r = await put(`/api/payments/${p.id}`, d); toast('تم تعديل الدفعة'); return r; },
    });
  }
  const DAY_CHIPS = [7, 15, 30];
  let info = null; // { client, sub, lastDays }
  const loadInfo = async (id) => {
    if (!id) return null;
    const d = await get(`/api/clients/${id}`);
    return { client: d.client, sub: d.client.sub, lastDays: (d.payments || []).find((x) => x.next_due_days)?.next_due_days || null };
  };
  if (client_id) info = await loadInfo(client_id).catch(() => null);
  const nextSection = () => {
    const s = info?.sub, c = info?.client;
    if (!s || c?.billing_model === 'commission') return html`<p class="xs muted" style="margin:0">${c?.billing_model === 'commission' ? 'عميل بنظام نسبة — لا يوجد موعد دفعة ثابت.' : info ? 'لا يوجد اشتراك حالي لهذا العميل — أضف اشتراكًا لتحديد موعد الدفعة القادمة.' : ''}</p>`;
    const manual = !!s.billing?.manual;
    const mode = !s.billing?.monthly && !s.billing?.amount_unset && !manual ? 'days' : 'auto';
    const days = info.lastDays || s.billing?.cycle_days || 30;
    const autoTxt = s.billing?.cycle_days ? `كل ${s.billing.cycle_days} يوم` : s.billing?.pay_day ? `يوم ${s.billing.pay_day} من كل شهر` : 'حسب جدول الاشتراك';
    const at = c.pay_alert_time || state.settings.default_alert_time || '09:00';
    const before = c.pay_alert_enabled ? (c.pay_alert_days ?? 1) : 1;
    return html`<details class="nd-adv" ${mode !== 'auto' ? raw('open') : ''}><summary class="small muted" style="cursor:pointer;padding:4px 0">الاستحقاق القادم: يبقى حسب دورة الاشتراك (${autoTxt}) — خيارات متقدمة</summary><fieldset class="nd"><legend>${icon('calendar', 'sm')} موعد الدفعة القادمة</legend>
      <input type="hidden" name="next_due_mode" value="${mode}">
      <div class="seg" style="display:flex" data-nd-mode>
        ${s.billing?.monthly || s.billing?.amount_unset ? html`<button type="button" class="grow ${mode === 'auto' ? 'active' : ''}" data-m="auto">حسب الدورة</button>` : ''}
        <button type="button" class="grow ${mode === 'days' ? 'active' : ''}" data-m="days">بعد عدد أيام</button>
        <button type="button" class="grow ${mode === 'date' ? 'active' : ''}" data-m="date">تاريخ محدد</button></div>
      <div data-nd="days" class="${mode === 'days' ? '' : 'hidden'}" style="margin-top:10px">
        <div class="chips" style="flex-wrap:wrap" data-day-chips>${DAY_CHIPS.map((n) => html`<button type="button" class="chip ${n === days ? 'active' : ''}" data-days="${n}">${n} يوم</button>`)}
          <label class="row" style="gap:6px;align-items:center"><span class="small muted">أو</span><input type="number" name="next_due_days" min="1" max="365" value="${days}" style="width:90px;min-height:38px;padding:4px 10px"><span class="small muted">يوم</span></label></div></div>
      <div data-nd="date" class="${mode === 'date' ? '' : 'hidden'}" style="margin-top:10px">${inp('next_due_date', '', { type: 'date' })}</div>
      <div data-nd="auto" class="${mode === 'auto' ? '' : 'hidden'}" style="margin-top:10px"><p class="small muted" style="margin:0">يُحسب حسب جدول الاشتراك: ${autoTxt}</p></div>
      <div class="nd-preview" data-nd-preview></div>
      <div class="nd-alert">
        <label class="check"><input type="checkbox" name="alert_enabled" ${c.pay_alert_enabled || !manual ? raw('checked') : ''}> تنبيهي بهذه الدفعة</label>
        <div class="grid-2" style="margin-top:8px">
          <label class="field"><span>التنبيه قبل الموعد</span>${sel('alert_days', [{ v: 0, l: 'يوم الاستحقاق فقط' }, { v: 1, l: 'قبل يوم' }, { v: 2, l: 'قبل يومين' }, { v: 3, l: 'قبل 3 أيام' }, { v: 5, l: 'قبل 5 أيام' }, { v: 7, l: 'قبل 7 أيام' }], before)}</label>
          <label class="field"><span>وقت التنبيه</span>${inp('alert_time', at, { type: 'time' })}</label></div>
        <p class="xs muted" style="margin:6px 0 0">يصلك تنبيه قبل الموعد، ويوم الاستحقاق، وتذكير إذا تأخر العميل حتى تسجّل الدفعة.</p></div>
    </fieldset></details>`;
  };
  return formSheet({
    title: 'تسجيل دفعة جديدة',
    body: html`${client_id ? '' : html`<div class="field"><span>العميل *</span>
        <input type="hidden" name="client_id" value="">
        <div class="cpick" data-cpick><div class="input-icon">${icon('search')}<input type="search" data-cq placeholder="ابحث باسم العميل أو رقم الجوال…" autocomplete="off"></div>
          <div class="cpick-list" data-cl></div></div>
        <div class="cpick-chosen hidden" data-chosen></div></div>`}
      ${remaining ? html`<div class="badge b-gold" style="justify-self:start">المستحق حاليًا: ${moneyText(remaining)}</div>` : ''}
      ${next_due ? html`<div class="badge b-blue" style="justify-self:start">الموعد الحالي ${date(next_due)}${amount_due ? `: ${moneyText(amount_due)}` : ''}</div>` : ''}
      <div class="form-grid cols-2">
        ${field('مبلغ الدفعة (ر.س) *', inp('amount', remaining || amount_due || '', { type: 'number', step: 'any', min: 0, req: true }))}
        ${field('تاريخ التحويل / الاستلام', inp('date', today(), { type: 'date', req: true, attrs: `max="${today()}"` }))}
      </div>
      <div class="field"><span>صورة الحوالة (اختياري)</span>
        <label class="receipt-drop" data-rdrop><input type="file" accept="image/*" data-rfile hidden>
          <span data-rempty>${icon('image')} إرفاق صورة الحوالة — من الجوال أو الكمبيوتر</span>
          <img data-rprev class="hidden" alt="معاينة الحوالة"></label>
        <div class="row hidden" data-ractions style="gap:8px"><span class="xs muted grow" data-rinfo></span><button type="button" class="btn sm ghost" data-rchange>تغيير</button><button type="button" class="btn sm danger" data-rremove>إزالة</button></div></div>
      <div data-next-box>${nextSection()}</div>
      ${field('ملاحظات (اختياري)', ta('notes', '', '', 2))}
      <details class="more"><summary class="small muted" style="cursor:pointer">تفاصيل إضافية (طريقة الدفع، النوع، المرجع)</summary>
        <div class="form-grid cols-2" style="margin-top:10px">
          ${field('طريقة الدفع', sel('method', PAY_METHODS, 'transfer'))}
          ${field('نوع الدفعة', sel('type', PAY_TYPES, commission ? 'commission' : 'subscription'))}
          ${field('الفترة التي تغطيها', inp('period', '', { ph: 'مثال: نوفمبر 2026' }))}
          ${field('رقم مرجع', inp('reference', ''))}</div></details>`,
    submit: 'حفظ الدفعة',
    onMount: (el, _close, form) => {
      const box = el.querySelector('[data-next-box]');
      form.dataset.key = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
      // ---- receipt picker (compressed on the device before upload) ----
      const rfile = el.querySelector('[data-rfile]');
      const setReceipt = (r) => {
        form._receipt = r;
        el.querySelector('[data-rprev]').classList.toggle('hidden', !r); el.querySelector('[data-rempty]').classList.toggle('hidden', !!r);
        el.querySelector('[data-ractions]').classList.toggle('hidden', !r);
        if (r) { el.querySelector('[data-rprev]').src = r.url; el.querySelector('[data-rinfo]').textContent = `${Math.round(r.size / 1024)} KB — تُضغط تلقائيًا`; }
        else rfile.value = '';
      };
      rfile?.addEventListener('change', async () => {
        const f = rfile.files[0]; if (!f) return;
        try { setReceipt(await compressReceipt(f)); } catch (err) { toast(err.message, 'err'); setReceipt(null); }
      });
      el.querySelector('[data-rchange]')?.addEventListener('click', () => rfile.click());
      el.querySelector('[data-rremove]')?.addEventListener('click', () => setReceipt(null));
      // ---- client search by name or phone ----
      const cq = el.querySelector('[data-cq]');
      if (cq) {
        let all = [];
        lookups.clients().then((l) => { all = l.filter((c) => c.status !== 'former'); draw(''); });
        const norm = (x) => String(x || '').replace(/\D/g, '').replace(/^966/, '0').replace(/^5/, '05');
        const draw = (q) => {
          const t = q.trim().toLowerCase(), digits = norm(q);
          const list = all.filter((c) => !t || c.name.toLowerCase().includes(t) || (c.store_name || '').toLowerCase().includes(t) || (digits.length >= 3 && norm(c.phone).includes(digits))).slice(0, 8);
          el.querySelector('[data-cl]').innerHTML = list.length ? list.map((c) => String(html`<button type="button" class="item" data-pick="${c.id}" style="width:100%;text-align:start">${logo(c, 'sm')}<div class="it-body"><div class="it-title">${c.name}</div><div class="it-sub ltr" style="text-align:right">${c.phone || '—'}</div></div></button>`)).join('') : String(html`<p class="muted small" style="margin:6px">لا يوجد عميل مطابق</p>`);
        };
        cq.addEventListener('input', () => draw(cq.value));
        el.querySelector('[data-cl]').addEventListener('click', (e) => {
          const b = e.target.closest('[data-pick]'); if (!b) return;
          const c = all.find((x) => x.id === b.dataset.pick);
          form.client_id.value = c.id; form.client_id.dispatchEvent(new Event('change'));
          el.querySelector('[data-cpick]').classList.add('hidden');
          const ch = el.querySelector('[data-chosen]'); ch.classList.remove('hidden');
          ch.innerHTML = String(html`<div class="item" style="cursor:default">${logo(c, 'sm')}<div class="it-body"><div class="it-title">${c.name}</div><div class="it-sub ltr" style="text-align:right">${c.phone || ''}</div></div><button type="button" class="btn sm ghost" data-unpick>تغيير</button></div>`);
          ch.querySelector('[data-unpick]').addEventListener('click', () => { form.client_id.value = ''; ch.classList.add('hidden'); el.querySelector('[data-cpick]').classList.remove('hidden'); cq.focus(); });
        });
      }
      const preview = () => {
        const pv = el.querySelector('[data-nd-preview]'); if (!pv) return;
        const mode = form.next_due_mode?.value, base = form.date.value || today();
        let d = null, txt = '';
        if (mode === 'days') { const n = Number(form.next_due_days.value); if (n > 0) { d = addDays(base, n); txt = `بعد ${n} يوم من تاريخ الاستلام`; } }
        else if (mode === 'date') { d = form.next_due_date.value || null; if (d) txt = d <= base ? '⚠️ يجب أن يكون بعد تاريخ الاستلام' : `بعد ${diffDays(base, d)} يوم من تاريخ الاستلام`; }
        pv.innerHTML = mode === 'auto' ? '' : d ? String(html`<span class="small muted">الدفعة القادمة</span><b>${date(d)}</b><span class="xs muted">${txt}</span>`) : String(html`<span class="small muted">اختر ${mode === 'date' ? 'التاريخ' : 'عدد الأيام'}</span>`);
      };
      const bind = () => {
        el.querySelector('[data-nd-mode]')?.addEventListener('click', (e) => {
          const b = e.target.closest('[data-m]'); if (!b) return;
          form.next_due_mode.value = b.dataset.m;
          el.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('active', x === b));
          el.querySelectorAll('[data-nd]').forEach((x) => x.classList.toggle('hidden', x.dataset.nd !== b.dataset.m));
          preview();
        });
        el.querySelector('[data-day-chips]')?.addEventListener('click', (e) => {
          const b = e.target.closest('[data-days]'); if (!b) return;
          form.next_due_days.value = b.dataset.days; el.querySelectorAll('[data-days]').forEach((x) => x.classList.toggle('active', x === b)); preview();
        });
        form.next_due_days?.addEventListener('input', () => { el.querySelectorAll('[data-days]').forEach((x) => x.classList.toggle('active', x.dataset.days === form.next_due_days.value)); preview(); });
        form.next_due_date?.addEventListener('input', preview);
        preview();
      };
      form.date.addEventListener('input', preview);
      bind();
      form.client_id?.addEventListener('change', async () => {
        info = await loadInfo(form.client_id.value).catch(() => null);
        box.innerHTML = String(nextSection()); bind();
        if (info?.sub?.amount_due && !form.amount.value) form.amount.value = info.sub.amount_due;
      });
    },
    onSubmit: async (d, el, form) => {
      const cid = d.client_id || client_id;
      if (!cid) throw new Error('اختر العميل أولًا');
      if (!(d.amount > 0)) throw new Error('أدخل مبلغ الدفعة');
      const body = { amount: d.amount, date: d.date, notes: d.notes, method: d.method, type: d.type, period: d.period, reference: d.reference, client_key: form.dataset.key };
      if (form._receipt) body.receipt = { mime: form._receipt.mime, data: form._receipt.data };
      if (d.next_due_mode && d.type === 'subscription') {
        body.next_due_mode = d.next_due_mode;
        if (d.next_due_mode === 'days') body.next_due_days = d.next_due_days;
        if (d.next_due_mode === 'date') body.next_due_date = d.next_due_date;
        body.alert = { enabled: !!d.alert_enabled, days: Number(d.alert_days), time: d.alert_time };
      }
      const r = await postPayment(cid, body);
      if (!r) return false;  // the user chose not to record a duplicate — keep the form open
      invalidate('clients');
      const name = info?.client?.name || '';
      setTimeout(() => paymentSuccess({ ...r, client_id: cid, name, amount: d.amount, date: d.date, receipt: !!form._receipt }), 50);
      return r;
    },
  });
}

// ---------------- Task ----------------
export async function taskForm({ task, client_id } = {}) {
  const t = task || {}, editing = !!t.id;
  const users = await lookups.users().catch(() => []);
  return formSheet({
    title: editing ? 'تعديل مهمة' : 'إضافة مهمة',
    body: html`${field('اسم المهمة *', inp('title', t.title, { req: true }))}
      ${field('التفاصيل', ta('details', t.details, '', 2))}
      <div class="form-grid cols-2">
        ${field('العميل', await clientOptions(t.client_id || client_id, { required: false, allowNone: true }))}
        ${field('تاريخ الاستحقاق', inp('due_date', t.due_date || today(), { type: 'date' }))}
        ${field('الأولوية', sel('priority', TASK_PRIORITY, t.priority || state.settings.task_default_priority || 'medium'))}
        ${field('الحالة', sel('status', TASK_STATUS, t.status || 'new'))}
        ${field('التكرار', sel('recurrence', RECURRENCE, t.recurrence || 'none'))}
        ${field('كل (يوم) — للتكرار المخصص', inp('recurrence_days', t.recurrence_days, { type: 'number', min: 1 }))}
        ${users.length > 1 ? field('المسؤول', sel('assignee_id', users.map((u) => ({ v: u.id, l: u.display_name })), t.assignee_id, { empty: '—' })) : ''}
      </div>${field('ملاحظات', ta('notes', t.notes, '', 2))}`,
    onSubmit: async (d) => {
      const r = editing ? await put(`/api/tasks/${t.id}`, d) : await post('/api/tasks', d);
      toast(r.next_due ? `تم — أُنشئ التكرار التالي ${r.next_due}` : 'تم حفظ المهمة'); return r;
    },
  });
}

// ---------------- Campaign ----------------
export async function campaignForm({ campaign, client_id } = {}) {
  const k = campaign || {}, editing = !!k.id;
  return formSheet({
    title: editing ? 'تعديل الحملة' : 'إضافة حملة', wide: true,
    body: html`<div class="form-grid cols-2">
      ${field('اسم الحملة *', inp('name', k.name, { req: true }))}
      ${editing ? '' : field('العميل *', await clientOptions(client_id))}
      ${field('المنصة *', sel('platform', PLATFORMS, k.platform || 'TikTok', { req: true }))}
      ${field('نوع الحملة', inp('type', k.type, { ph: 'Conversions / Traffic / Reach…' }))}
      ${field('الهدف', inp('objective', k.objective, { ph: 'زيادة المبيعات' }))}
      ${field('الحالة', sel('status', CAMPAIGN_STATUS, k.status || 'active'))}
      ${field('تاريخ البداية', inp('start_date', k.start_date || today(), { type: 'date' }))}
      ${field('تاريخ النهاية', inp('end_date', k.end_date, { type: 'date' }))}
      ${field('الميزانية اليومية', inp('daily_budget', k.daily_budget, { type: 'number', step: 'any', min: 0 }))}
      ${field('الميزانية الإجمالية', inp('total_budget', k.total_budget, { type: 'number', step: 'any', min: 0 }))}
    </div>
    <fieldset><legend>الأداء الإجمالي (اختياري — تُحسب المؤشرات تلقائيًا)</legend><div class="grid-2">
      ${field('المصروف', inp('spend', k.spend, { type: 'number', step: 'any', min: 0 }))}
      ${field('المشاهدات', inp('impressions', k.impressions, { type: 'number', min: 0 }))}
      ${field('النقرات', inp('clicks', k.clicks, { type: 'number', min: 0 }))}
      ${field('الطلبات', inp('orders', k.orders, { type: 'number', min: 0 }))}
      ${field('قيمة المبيعات', inp('sales', k.sales, { type: 'number', step: 'any', min: 0 }))}
      ${field('عدد التحويلات', inp('conversions', k.conversions, { type: 'number', min: 0 }))}
    </div></fieldset>
    ${field('روابط الحملة', ta('links', k.links, 'رابط في كل سطر', 2))}${field('ملاحظات', ta('notes', k.notes, '', 2))}`,
    onSubmit: async (d) => {
      const r = editing ? await put(`/api/campaigns/${k.id}`, d) : await post('/api/campaigns', { ...d, client_id: d.client_id || client_id });
      toast(editing ? 'تم تحديث الحملة' : 'تمت إضافة الحملة'); return r;
    },
  });
}

export async function snapshotForm(campaign) {
  return formSheet({
    title: 'تسجيل أداء الفترة',
    body: html`<p class="muted small" style="margin:0">تُضاف الأرقام إلى إجماليات الحملة وتُحفظ في تاريخ أدائها وتظهر في رسوم لوحة التحكم.</p>
      ${field('التاريخ', inp('date', today(), { type: 'date' }))}
      <div class="grid-2">${field('المصروف', inp('spend', '', { type: 'number', step: 'any', min: 0 }))}${field('المبيعات', inp('sales', '', { type: 'number', step: 'any', min: 0 }))}
      ${field('المشاهدات', inp('impressions', '', { type: 'number', min: 0 }))}${field('النقرات', inp('clicks', '', { type: 'number', min: 0 }))}
      ${field('الطلبات', inp('orders', '', { type: 'number', min: 0 }))}${field('التحويلات', inp('conversions', '', { type: 'number', min: 0 }))}</div>
      ${field('ملاحظة', inp('note', ''))}`,
    onSubmit: async (d) => { const r = await post(`/api/campaigns/${campaign.id}/snapshots`, d); toast('تم تسجيل الأداء'); return r; },
  });
}

// ---------------- Subscription (add / renew / edit) ----------------
/** Fields shared by the subscription form, the client form and trial conversion. */
export function subscriptionFields(s = {}, { start, prefix = '' } = {}) {
  const type = s.sub_type || 'fixed';
  const months = s.duration_months || state.settings.default_sub_months || 1;
  const n = (k) => prefix + k;
  return html`
    <div class="seg" style="display:flex" data-subtype>${Object.entries(SUB_TYPES).map(([k, l]) => html`<button type="button" class="grow ${type === k ? 'active' : ''}" data-type="${k}">${l}</button>`)}</div>
    <input type="hidden" name="${n('sub_type')}" value="${type}">
    <div class="form-grid cols-2">
      ${field('تاريخ بداية الاشتراك', inp(n('start_date'), start, { type: 'date', req: true }))}
      <div data-fixed-only class="${type === 'open' ? 'hidden' : ''}">${field('مدة الاشتراك (أشهر)', inp(n('duration_months'), months, { type: 'number', step: 'any', min: 0.25 }))}</div>
      <div data-fixed-only class="${type === 'open' ? 'hidden' : ''}">${field('تاريخ النهاية (يُحسب تلقائيًا)', inp(n('end_date'), s.end_date && s.end_date !== '9999-12-31' ? s.end_date : addDays(addMonths(start, months), -1), { type: 'date' }))}</div>
      <div data-fixed-only class="${type === 'open' ? 'hidden' : ''}">${field('قيمة الاشتراك الإجمالية', inp(n('amount'), type === 'open' ? '' : s.amount ?? '', { type: 'number', step: 'any', min: 0 }))}</div>
      ${field(html`قيمة الاشتراك الشهرية <span data-open-req class="${type === 'open' ? '' : 'hidden'}">*</span>`, inp(n('monthly_amount'), s.monthly_amount ?? '', { type: 'number', step: 'any', min: 0, ph: type === 'open' ? 'مطلوب' : 'اتركه فارغًا لدفعة واحدة' }))}
      ${field('يوم الدفع الشهري (1–31)', inp(n('pay_day'), s.pay_day ?? '', { type: 'number', min: 1, attrs: 'max="31"', ph: 'مثال: 25' }))}
      ${field('دورة التحصيل كل (يوم) — اتركه فارغًا للشهري', inp(n('cycle_days'), s.cycle_days ?? '', { type: 'number', min: 1, attrs: 'max="365"', ph: 'شهري' }))}
      ${field('تاريخ أول استحقاق (اختياري)', inp(n('first_due_date'), s.first_due_date || '', { type: 'date' }))}
      ${field('طريقة الدفع الشهري', sel(n('billing_mode'), BILLING_MODES, s.billing_mode || 'advance'))}
    </div>
    <p class="xs muted" style="margin:0" data-sub-hint>${type === 'open' ? 'اشتراك مستمر بلا تاريخ انتهاء — يُنشأ موعد دفع كل شهر تلقائيًا.' : 'إذا أدخلت قيمة شهرية سيُقسَّم الدفع على الأشهر، وإلا تُعتبر دفعة واحدة في بداية الاشتراك.'}</p>`;
}
/** Wires the fixed/open switch and end-date auto-calculation inside `root`. */
export function bindSubscriptionFields(root, prefix = '') {
  const q = (k) => root.querySelector(`[name="${prefix + k}"]`);
  const upd = () => { const st = q('start_date'), m = q('duration_months'), e = q('end_date'); if (st?.value && m?.value && e) e.value = addDays(addMonths(st.value, Number(m.value)), -1); };
  q('start_date')?.addEventListener('change', upd); q('duration_months')?.addEventListener('input', upd);
  root.querySelector('[data-subtype]')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]'); if (!b) return;
    const t = b.dataset.type; q('sub_type').value = t;
    root.querySelectorAll('[data-type]').forEach((x) => x.classList.toggle('active', x === b));
    root.querySelectorAll('[data-fixed-only]').forEach((x) => x.classList.toggle('hidden', t === 'open'));
    root.querySelector('[data-open-req]')?.classList.toggle('hidden', t !== 'open');
    const h = root.querySelector('[data-sub-hint]'); if (h) h.textContent = t === 'open' ? 'اشتراك مستمر بلا تاريخ انتهاء — يُنشأ موعد دفع كل شهر تلقائيًا.' : 'إذا أدخلت قيمة شهرية سيُقسَّم الدفع على الأشهر، وإلا تُعتبر دفعة واحدة في بداية الاشتراك.';
  });
}
/** Extracts subscription fields (with prefix) from form data. */
export function pickSub(d, prefix = '') {
  const g = (k) => d[prefix + k];
  const out = { sub_type: g('sub_type') || 'fixed', start_date: g('start_date'), monthly_amount: g('monthly_amount'), pay_day: g('pay_day'), cycle_days: g('cycle_days'), first_due_date: g('first_due_date') || null, billing_mode: g('billing_mode') };
  if (out.sub_type !== 'open') Object.assign(out, { duration_months: g('duration_months'), end_date: g('end_date'), amount: g('amount') ?? (out.monthly_amount ? out.monthly_amount * (g('duration_months') || 1) : null) });
  return out;
}

export async function subscriptionForm({ client, sub, renew } = {}) {
  const editing = !!sub && !renew;
  const s = sub || {};
  const start = editing ? s.start_date : renew && s.end_date && s.end_date >= today() ? addDays(s.end_date, 1) : today();
  const base = renew ? { ...s, first_due_date: null, end_date: null } : s;
  return formSheet({
    title: editing ? 'تعديل الاشتراك' : renew ? 'تجديد الاشتراك' : 'إضافة اشتراك', wide: true,
    body: html`${renew && s.end_date ? html`<div class="badge b-blue" style="justify-self:start">الاشتراك الحالي ينتهي ${date(s.end_date)}</div>` : ''}
      ${subscriptionFields(base, { start })}
      <div class="form-grid cols-2">
        ${field('ميزانية الإعلانات', inp('ad_budget', s.ad_budget ?? client?.daily_budget ?? '', { type: 'number', step: 'any', min: 0 }))}
        ${editing ? field('الحالة', sel('status', { active: 'نشط', pending_renewal: 'ينتظر التجديد', stopped: 'متوقف', ended: 'منتهي' }, s.status === 'frozen' ? 'active' : s.status)) : ''}
      </div>
      ${field('الخدمات المقدمة', ta('services', s.services || 'إدارة حملات إعلانية', '', 2))}
      ${field('المنصات', checks('platforms', PLATFORMS, s.platforms?.length ? s.platforms : client?.platforms || []))}
      ${!editing ? html`<label class="check"><input type="checkbox" name="update_budget"> تحديث الميزانية اليومية للعميل بهذه القيمة</label>` : ''}
      ${field('ملاحظات', ta('notes', s.notes, '', 2))}`,
    submit: editing ? 'حفظ' : renew ? 'تجديد' : 'إضافة',
    onMount: (el) => bindSubscriptionFields(el),
    onSubmit: async (d) => {
      const body = { ...pickSub(d), ad_budget: d.ad_budget, services: d.services, platforms: d.platforms || [], notes: d.notes, update_budget: d.update_budget };
      if (editing && s.status !== 'frozen') body.status = d.status;
      const r = editing ? await put(`/api/subscriptions/${s.id}`, body) : await post(`/api/clients/${client.id}/subscriptions`, body);
      toast(editing ? 'تم تعديل الاشتراك' : renew ? 'تم تجديد الاشتراك' : 'تمت إضافة الاشتراك'); return r;
    },
  });
}

async function compressReceipt(file) {
  if (!/^image\//.test(file.type)) throw new Error('اختر صورة (JPG أو PNG)');
  let q = 0.85, max = 1600, url = await readImageAsDataURL(file, max);
  while (url.length * 0.75 > 1.2 * 1024 * 1024 && q > 0.4) { q -= 0.15; max = Math.round(max * 0.85); url = await readImageAsDataURLq(file, max, q); }
  const data = url.split(',')[1];
  return { mime: 'image/jpeg', data, url, size: Math.floor(data.length * 0.75) };
}
function readImageAsDataURLq(file, max, q) {
  return new Promise((resolve, reject) => {
    const img = new Image(); const u = URL.createObjectURL(file);
    img.onload = () => { const s = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); resolve(c.toDataURL('image/jpeg', q)); };
    img.onerror = () => reject(new Error('صورة غير صالحة')); img.src = u;
  });
}

/** Clear confirmation after saving a payment, with shortcuts. */
export function paymentSuccess(r) {
  return sheet({
    title: r.duplicate ? 'الدفعة مسجلة مسبقًا' : 'تم تسجيل الدفعة ✅',
    body: html`<div class="success-banner" style="margin-bottom:12px">${icon('checkCircle')} ${moneyText(r.amount)}${r.name ? ` — ${r.name}` : ''}</div>
      <div class="kvlist"><div><span>تاريخ التحويل</span><span>${date(r.date)}</span></div>
        <div><span>الدفعة القادمة</span><span>${r.next_due ? date(r.next_due) : '—'}</span></div>
        <div><span>صورة الحوالة</span><span>${r.receipt ? 'مرفقة ✓' : '—'}</span></div></div>
      ${r.duplicate ? html`<p class="small muted">تم تجاهل الضغطة المكررة — لم تُسجَّل الدفعة مرتين.</p>` : ''}`,
    foot: html`${r.id && !r.duplicate ? html`<a class="btn success block" href="#/receipt/${r.id}" data-close style="grid-column:1/-1">${icon('file', 'sm')} إصدار إيصال PDF${r.receipt_no ? ` — ${r.receipt_no}` : ''}</a>` : ''}<button class="btn ghost" data-x="new">${icon('plus', 'sm')} دفعة أخرى</button><a class="btn primary" href="#/clients/${r.client_id}?tab=payments" data-close>${icon('user', 'sm')} فتح ملف العميل</a>`,
    onMount: (el, close) => el.querySelector('[data-x="new"]').addEventListener('click', () => { close(); paymentForm({}).then((x) => { if (x) window.dispatchEvent(new HashChangeEvent('hashchange')); }); }),
  });
}

/** Goal editor used by the client file and the trial file: goal, custom name, description, main KPI. */
export function goalFields(x = {}) {
  const g = x.ad_goal || '';
  const choices = g ? kpiChoices(g) : [];
  const kpi = x.ad_kpi || (g ? DEFAULT_KPI[g] : '') || '';
  const isCustomKpi = kpi && !choices.some((c) => c.key === kpi);
  return html`<div class="field"><span>الهدف الإعلاني</span><input type="hidden" name="ad_goal" value="${g}">
      <div class="chips" style="flex-wrap:wrap" data-goal-chips>${Object.entries(GOALS).map(([k, l]) => html`<button type="button" class="chip ${g === k ? 'active' : ''}" data-g="${k}">${l}</button>`)}</div></div>
    <div data-goal-custom class="${g === 'other' ? '' : 'hidden'}">${field('اسم الهدف المخصص', inp('ad_goal_label', x.ad_goal_label, { ph: 'مثال: حجوزات المطعم' }))}</div>
    <div class="field" data-kpi-box><span>المؤشر الرئيسي KPI لقياس النجاح</span>
      <select name="ad_kpi_pick">${[...choices.map((c) => html`<option value="${c.key}" ${c.key === kpi ? raw('selected') : ''}>${c.label}</option>`), html`<option value="__custom" ${isCustomKpi || g === 'other' ? raw('selected') : ''}>مؤشر آخر (أكتبه)</option>`]}</select>
      <input name="ad_kpi_custom" class="${isCustomKpi || g === 'other' ? '' : 'hidden'}" value="${isCustomKpi ? kpi : ''}" placeholder="اسم المؤشر وطريقة قياسه" style="margin-top:6px"></div>
    ${field('وصف الهدف (اختياري)', ta('ad_goal_desc', x.ad_goal_desc, 'ما الذي يريده العميل تحديدًا من الحملة؟', 2))}`;
}
export function bindGoalFields(root) {
  const q = (n) => root.querySelector(`[name="${n}"]`);
  const syncKpi = () => { const c = q('ad_kpi_pick').value === '__custom'; q('ad_kpi_custom').classList.toggle('hidden', !c); };
  root.querySelector('[data-goal-chips]')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]'); if (!b) return;
    const g = b.dataset.g; q('ad_goal').value = g;
    root.querySelectorAll('[data-g]').forEach((x) => x.classList.toggle('active', x === b));
    root.querySelector('[data-goal-custom]').classList.toggle('hidden', g !== 'other');
    q('ad_kpi_pick').innerHTML = [...kpiChoices(g).map((c) => `<option value="${esc(c.key)}" ${c.key === DEFAULT_KPI[g] ? 'selected' : ''}>${esc(c.label)}</option>`), `<option value="__custom" ${g === 'other' ? 'selected' : ''}>مؤشر آخر (أكتبه)</option>`].join('');
    syncKpi();
  });
  q('ad_kpi_pick')?.addEventListener('change', syncKpi);
}
export const pickGoal = (d) => ({ ad_goal: d.ad_goal || null, ad_goal_label: d.ad_goal === 'other' ? d.ad_goal_label || null : null, ad_kpi: d.ad_kpi_pick === '__custom' ? d.ad_kpi_custom || null : d.ad_kpi_pick || null, ad_goal_desc: d.ad_goal_desc || null });

export function goalForm(client) {
  return formSheet({
    title: 'الهدف الإعلاني للعميل', submit: 'حفظ الهدف',
    body: html`${goalFields(client)}<p class="xs muted" style="margin:0">يُستخدم الهدف تلقائيًا عند إنشاء التقارير القادمة، ولا يغيّر التقارير المحفوظة سابقًا.</p>`,
    onMount: (el) => bindGoalFields(el),
    onSubmit: async (d) => {
      const g = pickGoal(d);
      if (!g.ad_goal) throw new Error('اختر الهدف الإعلاني');
      if (g.ad_goal === 'other' && !g.ad_goal_label) throw new Error('اكتب اسم الهدف المخصص');
      await put(`/api/clients/${client.id}`, g);
      toast(`تم حفظ الهدف: ${goalLabel(g.ad_goal, g.ad_goal_label)}`); return true;
    },
  });
}
export { kpiLabel };

export async function nextDueForm(client, sub) {
  const cur = sub?.next_due || '';
  return formSheet({
    title: 'تعديل موعد الدفعة القادمة', submit: 'حفظ الموعد',
    body: html`<p class="small muted" style="margin:0">يتغير موعد الاستحقاق والتنبيه المرتبط به فقط — لا تتأثر الدفعات المسجلة.</p>
      ${cur ? html`<div class="badge b-blue" style="justify-self:start">الموعد الحالي: ${date(cur)}</div>` : ''}
      ${field('الموعد الجديد', inp('date', cur && cur >= today() ? cur : addDays(today(), 7), { type: 'date', req: true }))}
      <div class="chips" data-q>${[3, 7, 15, 30].map((n) => html`<button type="button" class="chip" data-n="${n}">بعد ${n} يوم من اليوم</button>`)}</div>
      ${sub?.billing?.manual && (sub.billing.monthly || sub.billing.amount_unset) ? html`<label class="check"><input type="checkbox" name="reset"> الرجوع للجدول التلقائي للاشتراك</label>` : ''}`,
    onMount: (el, _c, form) => el.querySelector('[data-q]').addEventListener('click', (e) => { const b = e.target.closest('[data-n]'); if (b) form.date.value = addDays(today(), Number(b.dataset.n)); }),
    onSubmit: async (d) => { const r = await put(`/api/subscriptions/${sub.id}/next-due`, { date: d.reset ? null : d.date }); toast(r.next_due ? `الموعد الجديد ${date(r.next_due)}` : 'تم'); return r; },
  });
}

export async function alertForm(client) {
  const days = [0, 1, 3, 5, 7, 10, 15];
  const cur = client.pay_alert_days ?? state.settings.default_pay_alert_days ?? 3;
  return formSheet({
    title: `تنبيه الدفع — ${client.name}`, submit: 'حفظ',
    body: html`<label class="check" style="font-size:16px"><input type="checkbox" name="pay_alert_enabled" ${client.pay_alert_enabled ? raw('checked') : ''}> تفعيل تنبيه قبل موعد الدفع</label>
      ${field('التنبيه قبل موعد الدفع بـ', html`<div class="chips" style="flex-wrap:wrap" data-days>${days.map((x) => html`<button type="button" class="chip ${x === cur ? 'active' : ''}" data-d="${x}">${x === 0 ? 'يوم الاستحقاق فقط' : x === 1 ? 'يوم' : `${x} أيام`}</button>`)}</div>`)}
      <div class="grid-2">${field('أو عدد أيام مخصص', inp('pay_alert_days', cur, { type: 'number', min: 0, attrs: 'max="90"' }))}${field('وقت التنبيه', inp('pay_alert_time', client.pay_alert_time || state.settings.default_alert_time || '09:00', { type: 'time' }))}</div>
      <p class="xs muted" style="margin:0">يظهر التنبيه في الرئيسية وصفحة الدفعات القادمة من بداية الفترة، ويبقى ظاهرًا حتى تسجيل الدفعة. وإذا فعّلت إشعارات الجوال من الإعدادات يصلك ملخص يومي.</p>`,
    onMount: (el) => el.querySelector('[data-days]').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (!b) return; el.querySelector('[name=pay_alert_days]').value = b.dataset.d; el.querySelectorAll('[data-d]').forEach((x) => x.classList.toggle('active', x === b)); }),
    onSubmit: async (d) => { await put(`/api/clients/${client.id}`, { pay_alert_enabled: d.pay_alert_enabled, pay_alert_days: d.pay_alert_days, pay_alert_time: d.pay_alert_time }); toast('تم حفظ إعداد التنبيه'); return true; },
  });
}

export async function freezeForm(client) {
  const extendTxt = state.settings.freeze_extend ? 'تتوقف مدة الاشتراك عن الاحتساب أثناء التجميد، وعند فك التجميد تُضاف أيام التجميد الفعلية لنهاية الاشتراك (ومواعيد الدفع الشهرية) تلقائيًا.' : 'لن يتم تمديد الاشتراك بأيام التجميد (حسب الإعدادات).';
  return formSheet({
    title: `تجميد اشتراك ${client.name}`,
    body: html`<div class="form-grid cols-2">${field('تاريخ بداية التجميد', inp('start_date', today(), { type: 'date', req: true, attrs: `max="${today()}"` }))}
      ${field('التاريخ المتوقع لفك التجميد — اختياري', inp('expected_end_date', '', { type: 'date', attrs: `min="${addDays(today(), 1)}"` }))}</div>
      <label class="check" data-auto-wrap style="opacity:.5"><input type="checkbox" name="auto_unfreeze" disabled> فك التجميد تلقائيًا في التاريخ المتوقع</label>
      <p class="xs muted" style="margin:0">بدون تاريخ أو بدون التفعيل التلقائي: يبقى الاشتراك مجمدًا حتى تضغط «فك التجميد الآن» — ويمكنك فكه في أي وقت حتى قبل التاريخ المتوقع.</p>
      ${field('السبب', inp('reason', '', { ph: 'سفر، توقف المتجر مؤقتًا…' }))}
      ${field('ملاحظات', ta('notes', '', '', 2))}
      <label class="check"><input type="checkbox" name="pause_work" ${state.settings.freeze_pause_work ? raw('checked') : ''}> إيقاف المتابعة اليومية والمهام خلال التجميد</label>
      <p class="muted small" style="margin:0">${extendTxt}</p>`,
    submit: 'تجميد الاشتراك',
    onMount: (el) => {
      const ex = el.querySelector('[name=expected_end_date]'), au = el.querySelector('[name=auto_unfreeze]'), w = el.querySelector('[data-auto-wrap]');
      const sync = () => { au.disabled = !ex.value; if (!ex.value) au.checked = false; w.style.opacity = ex.value ? '' : '.5'; };
      ex.addEventListener('input', sync); ex.addEventListener('change', sync);
    },
    onSubmit: async (d) => {
      const r = await post(`/api/clients/${client.id}/freeze`, { ...d, expected_end_date: d.expected_end_date || null, auto_unfreeze: !!d.auto_unfreeze });
      toast(r.expected_end_date ? `تم تجميد الاشتراك — متوقع حتى ${date(r.expected_end_date)}${r.auto_unfreeze ? ' (فك تلقائي)' : ''}` : 'تم تجميد الاشتراك — حتى تفك التجميد يدويًا'); return r;
    },
  });
}
/** Edit or clear the expected unfreeze date / automatic unfreeze of the open freeze. */
export async function freezeEditForm(client, fz) {
  return formSheet({
    title: `تعديل تجميد ${client.name}`,
    body: html`${field('التاريخ المتوقع لفك التجميد — اختياري', inp('expected_end_date', fz.expected_end_date || '', { type: 'date', attrs: `min="${addDays(fz.since, 1)}"` }))}
      <label class="check"><input type="checkbox" name="auto_unfreeze" ${fz.auto_unfreeze ? raw('checked') : ''}> فك التجميد تلقائيًا في التاريخ المتوقع</label>
      <p class="xs muted" style="margin:0">اترك التاريخ فارغًا ليبقى التجميد مفتوحًا بلا مدة حتى تفكه يدويًا.</p>`,
    submit: 'حفظ',
    onSubmit: async (d) => { await put(`/api/clients/${client.id}/freeze`, { expected_end_date: d.expected_end_date || null, auto_unfreeze: !!d.auto_unfreeze }); toast('تم حفظ إعدادات التجميد'); return true; },
  });
}
const unfrozenToast = (r) => toast(`✅ تم فك التجميد — عاد الاشتراك نشطًا. مدة التجميد ${r.days} يوم${r.end_after !== r.end_before ? ` — النهاية الجديدة ${date(r.end_after)}` : ''}`);
/** «فك التجميد الآن» — one tap + confirmation, any time (the expected date never blocks it). */
export async function unfreezeNow(client, fz) {
  const days = fz?.days ?? 0;
  const msg = `فك تجميد اشتراك ${client.name} الآن؟${fz ? ` مدة التجميد ${days} يوم (من ${date(fz.since)} حتى اليوم)` : ''}${fz?.projected_end ? ` — نهاية الاشتراك ستصبح ${date(fz.projected_end)}` : ''}${fz?.expected_end_date && fz.expected_end_date > today() ? ` — قبل التاريخ المتوقع ${date(fz.expected_end_date)}` : ''}. تعود الحالة إلى «نشط» مباشرة.`;
  if (!(await confirmBox(msg, { ok: 'فك التجميد الآن', title: 'فك التجميد الآن' }))) return;
  const r = await post(`/api/clients/${client.id}/unfreeze`, {}).catch((e) => { toast(e.message, 'err'); return null; });
  if (r) unfrozenToast(r);
  return r;
}
export async function unfreezeForm(client, fz) {
  return formSheet({
    title: `فك تجميد ${client.name} بتاريخ محدد`,
    body: html`${field('تاريخ فك التجميد (اليوم أو تاريخ سابق)', inp('end_date', today(), { type: 'date', req: true, attrs: `max="${today()}"${fz ? ` min="${fz.since}"` : ''}` }))}
      <label class="check"><input type="checkbox" name="extend" ${state.settings.freeze_extend ? raw('checked') : ''}> تمديد نهاية الاشتراك بمدة التجميد</label>`,
    submit: 'فك التجميد',
    onSubmit: async (d) => { const r = await post(`/api/clients/${client.id}/unfreeze`, d); unfrozenToast(r); return r; },
  });
}

export async function noteForm(client) {
  return formSheet({
    title: 'ملاحظات العميل',
    body: field('الملاحظات', ta('notes', client.notes, 'اكتب ملاحظاتك…', 8)),
    onSubmit: async (d) => { await put(`/api/clients/${client.id}`, { notes: d.notes }); toast('تم حفظ الملاحظات'); return true; },
  });
}

export async function vaultForm(entry = {}, client_id) {
  const editing = !!entry.id;
  return formSheet({
    title: editing ? 'تعديل حساب' : 'إضافة حساب إلى الخزنة',
    body: html`<div class="form-grid cols-2">
      ${field('نوع الحساب / المنصة', sel('platform', VAULT_TYPES, entry.platform || 'TikTok Ads Manager'))}
      ${field('العميل المرتبط', await clientOptions(entry.client_id || client_id, { required: false, allowNone: true }))}
      ${field('اسم الحساب', inp('account_name', entry.account_name))}
      ${field('رقم الحساب الإعلاني', inp('ad_account_id', entry.ad_account_id, { attrs: 'dir="ltr"' }))}
      ${field('رابط تسجيل الدخول', inp('login_url', entry.login_url, { type: 'url', ph: 'https://' }))}
      ${field('اسم المستخدم', inp('username', entry.secret?.username, { attrs: 'dir="ltr" autocomplete="off"' }))}
      ${field('البريد الإلكتروني', inp('email', entry.secret?.email, { type: 'email', attrs: 'autocomplete="off"' }))}
      ${field(editing ? 'كلمة المرور (اتركها فارغة لعدم التغيير)' : 'كلمة المرور', inp('password', '', { type: 'password', attrs: 'dir="ltr" autocomplete="new-password"' }))}
      </div>${field('ملاحظات (مشفرة)', ta('notes', entry.secret?.notes, '', 2))}
      <p class="muted xs" style="margin:0">${icon('lock', 'sm')} تُشفّر بيانات الدخول بـ AES-256-GCM على الخادم ولا تظهر في التقارير أو السجلات.</p>`,
    onSubmit: async (d) => { const r = editing ? await put(`/api/vault/${entry.id}`, d) : await post('/api/vault', d); toast('تم الحفظ في الخزنة'); return r; },
  });
}

// ======================= v1.9: quick add client + one-tap «تم الدفع» =======================
/** Minimal «إضافة عميل»: the monthly cycle is created automatically from the start date. */
export function quickClientForm() {
  return formSheet({
    title: 'إضافة عميل', submit: 'إضافة العميل',
    body: html`<div class="form-grid cols-2">
      ${field('اسم العميل *', inp('name', '', { req: true }))}${field('رقم الجوال', inp('phone', '', { type: 'tel', ph: '05xxxxxxxx' }))}
      ${field('اسم النشاط أو المتجر', inp('store_name', ''))}${field('قيمة الاشتراك الشهري (ر.س)', inp('monthly', '', { type: 'number', step: 'any', min: 0, ph: 'مثال: 2500' }))}
      ${field('تاريخ بداية العمل', inp('start', today(), { type: 'date', req: true }))}</div>
      <div class="field"><span>هدف الاشتراك</span><input type="hidden" name="ad_goal" value="">
        <div class="chips" style="flex-wrap:wrap" data-qgoal>${['views', 'traffic', 'whatsapp', 'sales', 'clicks', 'other'].map((k) => html`<button type="button" class="chip" data-g="${k}">${GOALS[k]}</button>`)}</div></div>
      <p class="xs muted" style="margin:0" data-cycle-hint>تُنشأ دورة الاشتراك الشهرية تلقائيًا: أول استحقاق يوم البداية ثم في نفس اليوم من كل شهر.</p>
      <label class="check"><input type="checkbox" name="more"> فتح باقي التفاصيل بعد الإضافة (روابط، تصنيفات، ملاحظات…)</label>`,
    onMount: (el, _c, form) => {
      el.querySelector('[data-qgoal]').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (!b) return; const on = form.ad_goal.value !== b.dataset.g; form.ad_goal.value = on ? b.dataset.g : ''; el.querySelectorAll('[data-g]').forEach((x) => x.classList.toggle('active', on && x === b)); });
      const hint = () => { const d = form.start.value; if (!d) return; const day = Number(d.slice(8)); el.querySelector('[data-cycle-hint]').textContent = `الاستحقاقات: ${date(d)} ثم يوم ${day} من كل شهر — تلقائيًا بدون إدخال يدوي.`; };
      form.start.addEventListener('input', hint); hint();
    },
    onSubmit: async (d) => {
      const m = Number(d.monthly) > 0 ? Number(d.monthly) : null;
      const r = await post('/api/clients', { name: d.name, phone: d.phone, store_name: d.store_name, start_date: d.start, ad_goal: d.ad_goal || null,
        subscription: { sub_type: 'open', monthly_amount: m, start_date: d.start, first_due_date: d.start, pay_day: Number(d.start.slice(8)), billing_mode: 'advance' } });
      invalidate('clients'); toast('تمت إضافة العميل وإنشاء دورة الاشتراك');
      return { ...r, more: !!d.more };
    },
  });
}

/** «تم الدفع» for one due period: amount + actual payment date, one confirm. The cycle never changes. */
export async function quickPay(row, opts = {}) {
  const r = await quickPaySheet(row, opts);
  if (r?.id && !r.duplicate) setTimeout(() => receiptOffer({ ...r, name: opts.clientName || row.name }), 350);
  return r;
}
/** After «تم الدفع»: one tap to issue the PDF receipt for that payment. */
function receiptOffer(r) {
  return sheet({
    title: 'تم تسجيل الدفع ✅',
    body: html`<div class="success-banner" style="margin-bottom:12px">${icon('checkCircle')} ${moneyText(r.amount)}${r.name ? ` — ${r.name}` : ''}</div>
      <div class="kvlist"><div><span>تاريخ الدفع</span><span>${date(r.date)}</span></div><div><span>الاستحقاق القادم</span><span>${r.next_due ? date(r.next_due) : '—'}</span></div><div><span>رقم الإيصال</span><span class="ltr">${r.receipt_no || '—'}</span></div></div>`,
    foot: html`<button type="button" class="btn ghost" data-close>إغلاق</button><a class="btn success" href="#/receipt/${r.id}" data-close>${icon('file', 'sm')} إصدار إيصال PDF</a>`,
  });
}
function quickPaySheet(row, { clientName } = {}) {
  const t = today();
  const amount = row.remaining ?? row.amount ?? '';
  return formSheet({
    title: 'تسجيل الدفع', submit: 'تأكيد الدفع',
    body: html`<div class="card flat" style="padding:10px 12px"><b>${clientName || row.name}</b>
        <div class="small muted">استحقاق ${date(row.due_date)}${row.period_end ? ` (الفترة حتى ${date(row.period_end)})` : ''}${row.paid ? ` • مدفوع سابقًا ${moneyText(row.paid)}` : ''}</div></div>
      ${field('المبلغ (ر.س)', inp('amount', amount, { type: 'number', step: 'any', min: 0, req: true }))}
      <div class="field"><span>تاريخ الدفع الفعلي</span>
        <div class="chips" data-pd>${[['اليوم', t], ['أمس', addDays(t, -1)], ...(row.due_date <= t && row.due_date !== t && row.due_date !== addDays(t, -1) ? [['يوم الاستحقاق', row.due_date]] : [])].map(([l, v], i) => html`<button type="button" class="chip ${i === 0 ? 'active' : ''}" data-v="${v}">${l}</button>`)}</div>
        ${inp('date', t, { type: 'date', req: true, attrs: `max="${t}"` })}</div>
      ${field('ملاحظة (اختياري)', inp('notes', '', { ph: 'مثال: تحويل بنكي' }))}
      <p class="xs muted" style="margin:0">لا يتغير موعد الاستحقاق القادم بتاريخ الدفع — يبقى حسب دورة الاشتراك.</p>`,
    onMount: (el, _c, form) => {
      form.dataset.key = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
      el.querySelector('[data-pd]').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; form.date.value = b.dataset.v; el.querySelectorAll('[data-pd] [data-v]').forEach((x) => x.classList.toggle('active', x === b)); });
      form.date.addEventListener('input', () => el.querySelectorAll('[data-pd] [data-v]').forEach((x) => x.classList.toggle('active', x.dataset.v === form.date.value)));
    },
    onSubmit: async (d, _el, form) => {
      if (!(Number(d.amount) > 0)) throw new Error('أدخل المبلغ');
      const r = await postPayment(row.client_id, { amount: d.amount, date: d.date, notes: d.notes, type: 'subscription', next_due_mode: 'auto', client_key: form.dataset.key });
      if (!r) return false;
      invalidate('clients');
      return { ...r, amount: Number(d.amount), date: d.date };
    },
  });
}
