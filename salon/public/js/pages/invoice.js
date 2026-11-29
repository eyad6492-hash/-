// Invoice detail — barber (own) or reviewer. Review actions, edit requests, corrections, audit trail.
import { html, icon, mount, money, n, date, dateTime, badge, toast, formSheet, field, inp, ta, sel, confirmBox } from '../ui.js';
import { get, post, put, upload } from '../api.js';
import { state, can, setTitle, refresh } from '../app.js';
import { withClosureReason, typeBadge } from './common.js';
import { INVOICE_TYPES, INVOICE_PAY_METHODS, commissionLabel, lineCommission, round2 } from '../shared.js';
import { photoPicker } from '../media.js';

export async function render(view, { params, isCurrent }) {
  setTitle('تفاصيل الفاتورة');
  const { invoice: i, history, counted } = await get(`/api/invoices/${params.id}`);
  if (!isCurrent()) return;
  const mine = i.user_id === state.user.id;
  const reviewer = can('invoices.review');
  mount(view, html`
    <a class="back" href="${mine && !reviewer ? '#/me/invoices' : '#/invoices'}">${icon('arrowR', 'sm')} رجوع</a>
    <div class="page-head"><div><h2>فاتورة #<span class="num">${i.number}</span></h2><p>${i.full_name} • ${dateTime(i.created_at)}</p></div><div class="actions">${i.commission_mode === 'per_item' ? html`<span class="badge ${i.invoice_type === 'product' ? 'violet' : 'gold'}">${icon(i.invoice_type === 'product' ? 'box' : 'scissors', 'sm')} ${INVOICE_TYPES[i.invoice_type]}</span>` : ''}${badge(i.status)}</div></div>
    <div class="split">
      <div>
        <div class="card gold-edge">
          <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:10px">
            <div><div class="muted" style="font-size:13px">قيمة الفاتورة</div><div style="font-size:30px;font-weight:800">${money(i.amount)}</div></div>
            <span class="badge ${counted ? 'green' : ''}">${counted ? 'محتسبة مالياً' : 'غير محتسبة'}</span></div>
          <div class="split-bar" style="margin:14px 0 8px"><span style="width:${i.barber_rate}%"></span><span style="width:${i.shop_rate}%"></span></div>
          <div class="grid g2">
            <div><div class="muted" style="font-size:12.5px">${i.commission_mode === 'per_item' ? 'عمولة الحلاق' : html`حصة الحلاق (<span class="num">${n(i.barber_rate)}%</span>)`}</div><b class="gold" style="font-size:18px">${money(i.barber_share)}</b></div>
            <div><div class="muted" style="font-size:12.5px">${i.commission_mode === 'per_item' ? 'صافي المحل' : html`حصة المحل (<span class="num">${n(i.shop_rate)}%</span>)`}</div><b style="font-size:18px">${money(i.shop_share)}</b></div>
          </div>
          ${i.lines?.length ? html`<div class="sep"></div>
          <div class="tbl-wrap"><table class="tbl lines-tbl"><thead><tr><th>${i.invoice_type === 'product' ? 'المنتج' : 'الخدمة'}</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th>العمولة</th></tr></thead><tbody>
            ${i.lines.map((l) => html`<tr><td>${l.name}</td><td class="num">${l.quantity}</td><td class="num">${n(l.unit_price)}</td><td class="num">${n(l.line_total)}</td><td><b class="gold num">${n(l.commission_amount)}</b> <small class="muted">(${commissionLabel(l.commission_type, l.commission_value)})</small></td></tr>`)}</tbody>
            <tfoot><tr><td>الإجمالي</td><td class="num">${i.items_count}</td><td></td><td class="num">${n(i.amount)}</td><td class="num">${n(i.barber_share)}</td></tr></tfoot></table></div>
          <small class="muted">الأسعار والعمولات مثبتة وقت إصدار الفاتورة ولا تتأثر بتغييرها لاحقاً.</small>` : ''}
          <div class="sep"></div>
          <dl class="kv">
            <dt>رقم الفاتورة</dt><dd class="num">#${i.number}</dd><dt>الحلاق</dt><dd>${i.full_name}</dd>
            <dt>نوع الفاتورة</dt><dd>${i.commission_mode === 'per_item' ? INVOICE_TYPES[i.invoice_type] : 'خدمات (فاتورة بالمبلغ — النظام السابق)'}</dd>
            <dt>طريقة الدفع</dt><dd>${i.payment_method || '—'}</dd>
            <dt>التاريخ والوقت</dt><dd>${dateTime(i.created_at)}</dd>
            <dt>يوم العمل</dt><dd>${date(i.work_date)}</dd>
            ${i.commission_mode === 'per_item' ? '' : html`<dt>نوع الخدمة</dt><dd>${i.service_type || '—'}</dd><dt>عدد الخدمات</dt><dd class="num">${i.service_count ?? '—'}</dd>`}
            <dt>ملاحظات</dt><dd style="white-space:pre-wrap">${i.notes || '—'}</dd>
            ${i.review_note ? html`<dt>ملاحظة المراجعة</dt><dd class="warn-t">${i.review_note}</dd>` : ''}
            <dt>وقت التسجيل</dt><dd>${dateTime(i.created_at)}</dd>
            ${i.approved_at ? html`<dt>وقت الاعتماد</dt><dd>${dateTime(i.approved_at)}</dd>` : ''}
            ${i.reviewer_name ? html`<dt>راجعها</dt><dd>${i.reviewer_name} • ${dateTime(i.reviewed_at)}</dd>` : ''}
          </dl>
        </div>
        ${i.duplicates?.length ? html`<div class="card" style="border-color:rgba(248,113,113,.4)"><h3 class="bad-t">${icon('alert', 'sm')} احتمال تكرار — أكّد الحلاق المتابعة</h3>
          <ul style="margin:0;padding-inline-start:18px">${i.duplicates.map((d) => html`<li>${d.reason}${d.invoice_id ? html` — <a class="gold" href="#/invoices/${d.invoice_id}">فاتورة #${d.number}</a>` : ''}</li>`)}</ul></div>` : ''}
        ${i.scan ? html`<div class="card"><h3>${icon('sparkles', 'sm')} القراءة الآلية للفاتورة</h3>
          <dl class="kv">
            <dt>مصدر المبلغ</dt><dd>${{ ocr: html`<span class="badge green">مقروء آلياً وأكده الحلاق</span>`, ocr_edited: html`<span class="badge amber">عدّله الحلاق بعد القراءة</span>`, manual: html`<span class="badge">إدخال يدوي</span>` }[i.amount_source] || '—'}</dd>
            <dt>حالة القراءة</dt><dd>${{ ok: 'تمت', unreadable: 'لم يُقرأ المبلغ بوضوح', failed: 'تعذرت', unavailable: 'غير مفعّلة' }[i.scan.status] || i.scan.status}</dd>
            ${i.scan.total !== null ? html`<dt>المبلغ المقروء</dt><dd><b class="num">${n(i.scan.total)}</b> ${i.scan.currency || ''} <small class="muted">(${i.scan.total_confidence === 'high' ? 'واضح' : 'غير مؤكد'})</small>${i.scan.total !== null && Math.abs(i.scan.total - i.amount) >= 0.01 ? html` <span class="badge amber">يختلف عن المسجل</span>` : ''}</dd>` : ''}
            ${i.scan.receipt_number ? html`<dt>رقم الفاتورة المطبوع</dt><dd class="num">${i.scan.receipt_number}</dd>` : ''}
            ${i.scan.receipt_date || i.scan.receipt_time ? html`<dt>التاريخ/الوقت المطبوع</dt><dd class="num">${i.scan.receipt_date || ''} ${i.scan.receipt_time || ''}</dd>` : ''}
            ${i.scan.items?.length ? html`<dt>البنود المقروءة</dt><dd style="white-space:normal">${i.scan.items.map((x) => `${x.name}${x.amount ? ' ' + n(x.amount) : ''}`).join('، ')}</dd>` : ''}
            <dt>وقت القراءة</dt><dd>${dateTime(i.scan.created_at)} <small class="muted">${i.scan.model || ''}</small></dd>
          </dl>
          ${i.scan.raw_json ? html`<details style="margin-top:8px"><summary class="muted" style="cursor:pointer">البيانات الأصلية المستخرجة</summary><pre class="ltr" style="white-space:pre-wrap;font-size:11.5px;background:#000;padding:10px;border-radius:10px;text-align:left;max-height:240px;overflow:auto">${JSON.stringify(JSON.parse(i.scan.raw_json), null, 2)}</pre></details>` : ''}</div>` : ''}
        ${i.edit_request ? html`<div class="card" style="border-color:rgba(251,191,36,.35)"><h3 class="warn-t">${icon('alert', 'sm')} طلب تعديل من الحلاق</h3><p style="margin:0">${i.edit_request}</p><small class="muted">${dateTime(i.edit_requested_at)}</small></div>` : ''}
        <div class="card"><h3>صورة الفاتورة</h3><div class="gallery">${i.images.map((f) => html`<img src="/api/files/${f}" data-zoom alt="صورة الفاتورة">`)}</div></div>
        <div class="card" style="margin-top:12px"><div style="display:flex;gap:8px;flex-wrap:wrap" id="acts"></div></div>
      </div>
      <div>
        <h3 class="section-title">سجل الفاتورة</h3>
        <div class="list">${history.map((h) => html`<div class="row"><div class="main"><div class="t">${h.action}</div><div class="s"><span>${h.user_name}</span><span>${dateTime(h.created_at)}</span>${h.reason ? html`<span class="warn-t">${h.reason}</span>` : ''}</div></div></div>`)}</div>
      </div>
    </div>`);
  const acts = view.querySelector('#acts');
  const btn = (label, cls, fn, ic) => { const b = document.createElement('button'); b.className = `btn ${cls}`; b.innerHTML = String(html`${icon(ic, 'sm')} ${label}`); b.onclick = fn; acts.appendChild(b); };

  const review = (status, title, needNote) => formSheet({
    title, submit: 'تأكيد',
    body: html`${field(needNote ? 'ملاحظة للحلاق *' : 'ملاحظة (اختياري)', ta('note', '', '', 3))}`,
    onSubmit: async (d) => {
      if (needNote && !d.note?.trim()) throw new Error('اكتب ملاحظة توضح السبب');
      const r = await withClosureReason((reason) => post(`/api/invoices/${i.id}/review`, { status, note: d.note, reason }));
      if (r) { toast('تم الحفظ'); refresh(); }
    },
  });

  if (reviewer) {
    if (i.status !== 'approved') btn('اعتماد', 'ok', () => review('approved', 'اعتماد الفاتورة', false), 'check');
    if (i.status !== 'needs_edit') btn('طلب تعديل', '', () => review('needs_edit', 'طلب تعديل من الحلاق', true), 'edit');
    if (i.status !== 'rejected') btn('رفض', 'danger', () => review('rejected', 'رفض الفاتورة', true), 'x');
    if (i.status === 'registered') btn('تحويل للمراجعة', 'ghost', () => review('under_review', 'تحويل للمراجعة', false), 'clock');
    btn('تصحيح البيانات', 'ghost', () => (i.commission_mode === 'per_item' ? correctItems(i, true) : correct(i, true)), 'edit');
  }
  if (mine && !reviewer) {
    if (i.status === 'needs_edit') btn('تعديل الفاتورة', 'primary', () => (i.commission_mode === 'per_item' ? correctItems(i, false) : correct(i, false)), 'edit');
    else btn('طلب تعديل', '', () => formSheet({
      title: 'طلب تعديل الفاتورة', submit: 'إرسال الطلب',
      body: html`<div class="hint">لا يمكن تعديل الفاتورة مباشرة بعد تسجيلها. اكتب التعديل المطلوب وسيصل للإدارة.</div>${field('التعديل المطلوب وسببه *', ta('text', '', 'مثال: المبلغ الصحيح 120 بدلاً من 100', 3))}`,
      onSubmit: async (d) => { await post(`/api/invoices/${i.id}/edit-request`, { text: d.text }); toast('تم إرسال طلب التعديل'); refresh(); },
    }), 'send');
  }
  if (!acts.children.length) acts.parentElement.remove();
}

function correct(i, asReviewer) {
  const pp = photoPicker({ label: 'إضافة صورة جديدة (اختياري)', required: false });
  return formSheet({
    title: 'تعديل الفاتورة', submit: 'حفظ التعديل',
    body: html`
      ${field('المبلغ', inp('amount', i.amount, { type: 'number', step: '0.01', req: true }))}
      <div class="form-grid two">${field('نوع الخدمة', inp('service_type', i.service_type))}${field('عدد الخدمات', inp('service_count', i.service_count, { type: 'number', min: 1 }))}</div>
      ${field('ملاحظات', ta('notes', i.notes, '', 2))}
      ${pp.markup}
      ${asReviewer ? field('سبب التصحيح', ta('reason', '', 'يُحفظ في سجل العمليات', 2)) : ''}
      <div class="hint">تبقى نسبة الحلاق كما كانت وقت تسجيل الفاتورة (${n(i.barber_rate)}%).</div>`,
    onMount: (el) => pp.bind(el),
    onSubmit: async (d) => {
      const add = [];
      if (pp.getBlob()) add.push((await upload('invoice', pp.getBlob(), asReviewer ? `&user_id=${i.user_id}` : '')).id);
      const body = { amount: d.amount, service_type: d.service_type, service_count: d.service_count, notes: d.notes, add_image_file_ids: add };
      const r = await withClosureReason((reason) => put(`/api/invoices/${i.id}`, { ...body, reason: reason || d.reason }));
      if (r) { toast(asReviewer ? 'تم التصحيح' : 'تم التعديل وإرساله للمراجعة'); refresh(); }
    },
  });
}

/** Correct an itemised invoice: quantities / remove / add lines. Existing lines keep their frozen price & commission. */
async function correctItems(i, asReviewer) {
  const cat = (await get(`/api/catalog?kind=${i.invoice_type}`)).items; // preview only — the server prices new lines with the barber's own commission
  const qty = new Map(i.lines.map((l) => [l.item_id, l.quantity]));
  const frozen = Object.fromEntries(i.lines.map((l) => [l.item_id, l]));
  const rows = [...i.lines.map((l) => ({ id: l.item_id, name: l.name, price: l.unit_price, ct: l.commission_type, cv: l.commission_value, frozen: true })),
    ...cat.filter((c) => !frozen[c.id]).map((c) => ({ id: c.id, name: c.name, price: c.price, ct: c.commission?.type ?? c.commission_type, cv: c.commission?.value ?? c.commission_value, frozen: false }))];
  return formSheet({
    title: `تعديل بنود الفاتورة #${i.number}`, submit: 'حفظ التعديل',
    body: html`<div class="list">${rows.map((r) => html`<div class="row pick" data-id="${r.id}"><div class="main"><div class="t">${r.name}</div>
        <div class="s"><span class="num">${n(r.price)} ر.س</span><span class="gold">${commissionLabel(r.ct, r.cv)}</span>${r.frozen ? html`<span class="muted">مثبت من الفاتورة</span>` : ''}</div></div>
        <div class="stepper"><button type="button" data-minus>−</button><b class="num" data-q>${qty.get(r.id) || 0}</b><button type="button" data-plus>+</button></div></div>`)}</div>
      <div class="hint" data-tot style="margin-top:10px"></div>
      ${field('طريقة الدفع', sel('payment_method', INVOICE_PAY_METHODS, i.payment_method || INVOICE_PAY_METHODS[0]))}
      ${asReviewer ? field('سبب التعديل', ta('reason', '', 'يُحفظ في سجل العمليات', 2)) : ''}`,
    onMount: (el) => {
      const upd = () => {
        let t = 0, c = 0;
        for (const r of rows) { const q = qty.get(r.id) || 0; t += r.price * q; c += lineCommission(r.ct, r.cv, r.price, q); el.querySelector(`[data-id="${r.id}"] [data-q]`).textContent = q; el.querySelector(`[data-id="${r.id}"]`).classList.toggle('on', q > 0); }
        el.querySelector('[data-tot]').innerHTML = `الإجمالي الجديد <b class="num">${n(round2(t))}</b> ر.س • العمولة <b class="gold num">${n(round2(c))}</b> ر.س`;
      };
      el.querySelectorAll('[data-id]').forEach((row) => {
        const id = row.dataset.id;
        row.querySelector('[data-plus]').addEventListener('click', () => { qty.set(id, Math.min(100, (qty.get(id) || 0) + 1)); upd(); });
        row.querySelector('[data-minus]').addEventListener('click', () => { qty.set(id, Math.max(0, (qty.get(id) || 0) - 1)); upd(); });
      });
      upd();
    },
    onSubmit: async (d) => {
      const items = [...qty].filter(([, q]) => q > 0).map(([item_id, q]) => ({ item_id, qty: q }));
      if (!items.length) throw new Error('يجب أن تبقى خدمة أو منتج واحد على الأقل — لإلغاء الفاتورة استخدم «رفض»');
      const r = await withClosureReason((reason) => put(`/api/invoices/${i.id}`, { items, payment_method: d.payment_method, reason: reason || d.reason }));
      if (r) { toast(asReviewer ? 'تم التصحيح' : 'تم التعديل وإرساله للمراجعة'); refresh(); }
    },
  });
}
