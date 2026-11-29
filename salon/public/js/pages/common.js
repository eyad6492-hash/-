// Building blocks shared by several pages.
import { html, raw, icon, money, n, date, dateShort, dateTime, clock, dayLabel, badge, toast, formSheet, field, inp, ta, sheet, empty, esc, confirmBox } from '../ui.js';
import { get, post, del, upload, qs } from '../api.js';
import { photoPicker, gpsFix } from '../media.js';
import { periodRange, minutesLabel, INVOICE_STATUS, round2 } from '../shared.js';
import { state } from '../app.js';

export const today = () => state.today;

/** Period selector chips (today / week / month / custom). Calls onChange({type, from, to}). */
export function periodChips(cur, { allowAll = false } = {}) {
  const opts = [['day', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['custom', 'فترة مخصصة']];
  if (allowAll) opts.push(['all', 'الكل']);
  return html`<div class="chips" data-period>${opts.map(([k, l]) => html`<button class="chip ${cur.type === k ? 'active' : ''}" data-p="${k}" type="button">${l}</button>`)}</div>
    <div class="toolbar ${cur.type === 'custom' ? '' : 'hidden'}" data-custom style="margin-top:10px">
      <input type="date" data-from value="${cur.from || ''}"> <span class="muted">إلى</span> <input type="date" data-to value="${cur.to || ''}">
      <button class="btn sm primary" type="button" data-apply>عرض</button></div>`;
}
export function bindPeriod(root, cur, onChange) {
  root.querySelectorAll('[data-period] [data-p]').forEach((b) => b.addEventListener('click', () => {
    const type = b.dataset.p;
    if (type === 'custom') { root.querySelector('[data-custom]').classList.remove('hidden'); root.querySelectorAll('[data-period] .chip').forEach((c) => c.classList.toggle('active', c === b)); return; }
    onChange(type === 'all' ? { type, from: '', to: '' } : { type, ...periodRange(type, today()) });
  }));
  root.querySelector('[data-apply]')?.addEventListener('click', () => {
    const from = root.querySelector('[data-from]').value, to = root.querySelector('[data-to]').value;
    if (!from || !to || to < from) return toast('حدد فترة صحيحة', 'err');
    onChange({ type: 'custom', from, to });
  });
}
export const periodFromQuery = (q, def = 'month') => {
  if (q.from && q.to) return { type: q.type || 'custom', from: q.from, to: q.to };
  if (q.type === 'all') return { type: 'all', from: '', to: '' };
  const t = q.type || def; return { type: t, ...periodRange(t, today()) };
};
export const periodLabel = (p) => (p.type === 'all' ? 'كل الفترات' : p.from === p.to ? date(p.from) : `${dateShort(p.from)} – ${date(p.to)}`);

export const typeBadge = (i) => (i.commission_mode === 'per_item' || i.invoice_type === 'product'
  ? html`<span class="badge ${i.invoice_type === 'product' ? 'violet' : 'gold'}" style="height:20px;font-size:11px">${i.invoice_type === 'product' ? 'منتجات' : 'خدمات'}</span>` : '');
export function invoiceRow(i, { showName = false } = {}) {
  return html`<a class="row" href="#/invoices/${i.id}">
    ${i.images?.[0] ? html`<img class="thumb" src="/api/files/${i.images[0]}" alt="" loading="lazy">` : html`<span class="thumb" style="display:grid;place-items:center">${icon('receipt')}</span>`}
    <div class="main"><div class="t">${showName ? i.full_name + ' • ' : ''}فاتورة #<span class="num">${i.number}</span> ${typeBadge(i)}</div>
      <div class="s"><span>${dateShort(i.work_date)} ${clock(i.created_at)}</span>${i.service_type ? html`<span>${i.service_type}</span>` : ''}${i.edit_request ? html`<span class="warn-t">طلب تعديل</span>` : ''}${i.duplicate_flags ? html`<span class="bad-t">⚠ احتمال تكرار</span>` : ''}${i.amount_source === 'ocr_edited' ? html`<span class="warn-t">عُدّل بعد القراءة</span>` : ''}</div></div>
    <div class="end"><b>${money(i.amount)}</b><div style="margin-top:4px">${badge(i.status)}</div></div></a>`;
}

/**
 * New invoice (barber). With a services/products catalogue → itemised invoice (type cards, items, automatic
 * prices & commission). Without any catalogue yet → the original amount-only form (unchanged behaviour).
 */
export async function newInvoiceSheet(onDone) {
  let catalog = [];
  try { catalog = (await get('/api/catalog')).items; } catch (e) { toast(e.message, 'err'); return; }
  if (catalog.length) { const { itemisedInvoiceSheet } = await import('./invoice-new.js'); return itemisedInvoiceSheet(onDone, { catalog }); }
  return legacyInvoiceSheet(onDone);
}

/**
 * Amount invoice (barber's rate) with automatic photo reading: photo → AI reads the total → barber reviews/edits →
 * confirm. "حفظ وتسجيل فاتورة أخرى" keeps the sheet open for the next customer (no limit on invoices per day).
 */
async function legacyInvoiceSheet(onDone) {
  const { scanMarkup, bindScan, saveWithDuplicateCheck } = await import('./invoice-scan.js');
  let savedCount = 0, sc = null;
  return sheet({
    title: 'تسجيل فاتورة',
    body: html`${scanMarkup()}
      <label class="field" style="margin-top:14px"><span>مبلغ الفاتورة (ر.س) *</span>
        <input data-amount type="number" inputmode="decimal" step="0.01" min="0.01" class="input-lg" placeholder="0.00"></label>
      <small class="muted" data-amount-hint></small>
      <details style="margin-top:10px"><summary class="muted" style="cursor:pointer">تفاصيل إضافية (اختياري)</summary>
        <div class="form-grid two" style="margin-top:8px">
          ${field('نوع الخدمة', inp('service_type', '', { ph: 'قص، حلاقة ذقن…', attrs: 'list="svc-list"' }))}
          ${field('عدد الخدمات', inp('service_count', '', { type: 'number', min: 1, step: 1 }))}
        </div>
        <datalist id="svc-list"><option value="قص شعر"><option value="حلاقة ذقن"><option value="قص + ذقن"><option value="صبغة"><option value="تنظيف بشرة"><option value="استشوار"></datalist>
        ${field('ملاحظات', ta('notes', '', 'اختياري', 2))}
      </details>
      <div class="session-count hidden" data-count></div>`,
    foot: html`<button class="btn ghost" type="button" data-again>${icon('plus', 'sm')} حفظ وفاتورة أخرى</button><button class="btn primary" type="button" data-save>${icon('check', 'sm')} تأكيد وحفظ</button>`,
    onMount: (el, close) => {
      const amountEl = el.querySelector('[data-amount]'), hint = el.querySelector('[data-amount-hint]');
      sc = bindScan(el, {
        onResult: ({ scan, prefill }) => {
          if (prefill && !amountEl.value) { amountEl.value = prefill; hint.innerHTML = 'تم إدخال المبلغ المقروء — تأكد منه وعدّله إذا لزم.'; }
          else if (scan?.extracted?.total && !prefill) hint.innerHTML = `القراءة غير مؤكدة (${n(scan.extracted.total)} ر.س) — <button type="button" class="btn sm" data-use>استخدم هذا المبلغ</button> أو اكتب المبلغ الصحيح.`;
          else if (!amountEl.value) { hint.textContent = 'أدخل مبلغ الفاتورة يدوياً.'; setTimeout(() => amountEl.focus(), 50); }
          hint.querySelector('[data-use]')?.addEventListener('click', () => { amountEl.value = scan.extracted.total; hint.textContent = 'تأكد من المبلغ قبل الحفظ.'; });
        },
      });
      const save = async (again, btn) => {
        const st = sc.state();
        const amount = Number(amountEl.value);
        if (st.busy) return toast('انتظر حتى ينتهي رفع وقراءة الصورة', 'err');
        if (!st.fileId) return toast('صورة الفاتورة إلزامية — صوّر الفاتورة أولاً', 'err');
        if (!(amount > 0)) { amountEl.focus(); return toast('أدخل مبلغ الفاتورة', 'err'); }
        const btns = el.querySelectorAll('[data-save],[data-again]'); btns.forEach((b) => { b.disabled = true; });
        try {
          const f = el.querySelector.bind(el);
          const body = { amount, image_file_id: st.fileId, scan_id: st.scan?.scan_id, service_type: f('[name=service_type]').value, service_count: f('[name=service_count]').value || null, notes: f('[name=notes]').value };
          const r = await saveWithDuplicateCheck((ok) => post('/api/invoices', { ...body, confirm_duplicate: ok }), (m) => confirmBox(m, { ok: 'متابعة التسجيل', title: 'تنبيه تكرار' }));
          if (!r) return;
          sc.markSaved(); savedCount++;
          toast(`تم حفظ الفاتورة #${r.invoice.number} — ${n(r.invoice.amount)} ر.س • حصتك ${n(r.invoice.barber_share)} ر.س`);
          onDone?.(r.invoice);
          if (again) {
            sc.reset(); amountEl.value = ''; hint.textContent = '';
            el.querySelectorAll('[name=service_type],[name=service_count],[name=notes]').forEach((x) => { x.value = ''; });
            const c = el.querySelector('[data-count]'); c.textContent = `تم تسجيل ${savedCount} ${savedCount === 1 ? 'فاتورة' : 'فواتير'} — صوّر الفاتورة التالية`; c.classList.remove('hidden');
          } else close(r.invoice);
        } catch (e) { toast(e.message, 'err'); }
        finally { btns.forEach((b) => { b.disabled = false; }); }
      };
      el.querySelector('[data-save]').addEventListener('click', (e) => save(false, e.currentTarget));
      el.querySelector('[data-again]').addEventListener('click', (e) => save(true, e.currentTarget));
    },
  }).finally(() => sc?.discard());
}

/** Check-in / check-out with GPS. */
export async function doAttendance(kind, btn) {
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.querySelector('b') && (btn.querySelector('b').textContent = 'جارٍ تحديد موقعك…'); }
  try {
    const fix = await gpsFix();
    if (fix.denied) {
      await sheet({ title: 'صلاحية الموقع مطلوبة', body: html`<p style="line-height:1.9">لتسجيل ${kind === 'in' ? 'الحضور' : 'الانصراف'} يجب السماح للتطبيق بالوصول إلى موقعك.<br>
        <b>Android/Chrome:</b> اضغط على رمز القفل بجانب الرابط ← الأذونات ← الموقع ← سماح.<br><b>iPhone:</b> الإعدادات ← Safari ← الموقع ← السماح.</p>` });
    }
    const r = await post(`/api/attendance/check-${kind === 'in' ? 'in' : 'out'}`, fix);
    const a = r.attendance;
    if (kind === 'in') toast(a.late_minutes ? `تم تسجيل حضورك — متأخر ${minutesLabel(a.late_minutes)}` : 'تم تسجيل حضورك ✓ يوم موفق');
    else toast(`تم تسجيل انصرافك ✓ ساعات العمل ${minutesLabel(a.worked_minutes)}`);
    return true;
  } catch (e) {
    toast(e.message, 'err');
    return false;
  } finally { if (btn) { btn.disabled = false; btn.innerHTML = label; } }
}

export function attendanceRow(r) {
  const flags = JSON.parse(r.flags || '[]');
  return html`<div class="row">
    <div class="main"><div class="t">${dayLabel(r.date)}</div>
      <div class="s">${r.shift ? html`<span>الدوام <span class="num">${r.shift}</span></span>` : ''}
        ${r.check_in_at ? html`<span>حضور ${clock(r.check_in_at)}</span>` : ''}${r.check_out_at ? html`<span>انصراف ${clock(r.check_out_at)}</span>` : ''}
        ${r.late_minutes ? html`<span class="warn-t">تأخير ${minutesLabel(r.late_minutes)}</span>` : ''}${r.early_leave_minutes ? html`<span class="warn-t">خروج مبكر ${minutesLabel(r.early_leave_minutes)}</span>` : ''}
        ${r.worked_minutes ? html`<span>عمل ${minutesLabel(r.worked_minutes)}</span>` : ''}</div>
      ${flags.length ? html`<div class="flag">${icon('alert', 'sm')} ${flags.join('، ')}</div>` : ''}</div>
    <div class="end">${badge(r.status)}</div></div>`;
}

export function attendanceSummaryCards(s) {
  return html`<div class="grid g4">
    <div class="kpi"><div class="lbl">أيام الحضور</div><div class="val num">${s.present_days}</div><div class="sub">من ${s.scheduled_days} يوم دوام</div></div>
    <div class="kpi"><div class="lbl">الغياب</div><div class="val num ${s.absent_days ? 'bad-t' : ''}">${s.absent_days}</div><div class="sub">إجازات: ${s.leave_days}</div></div>
    <div class="kpi"><div class="lbl">مرات التأخير</div><div class="val num ${s.late_count ? 'warn-t' : ''}">${s.late_count}</div><div class="sub">المجموع ${minutesLabel(s.late_minutes)}</div></div>
    <div class="kpi"><div class="lbl">ساعات العمل</div><div class="val">${minutesLabel(s.worked_minutes)}</div><div class="sub">خروج مبكر ${s.early_count} • متوسط ${minutesLabel(s.avg_worked_minutes)}</div></div>
  </div>`;
}

export function mapEmbed(lat, lng) {
  if (lat == null || lng == null) return '';
  const d = 0.004;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${lng - d},${lat - d},${lng + d},${lat + d}&layer=mapnik&marker=${lat},${lng}`;
  return html`<iframe class="map-frame" src="${src}" loading="lazy" referrerpolicy="no-referrer"></iframe>`;
}
export const mapsLink = (lat, lng) => (lat == null ? '' : html`<a class="gold" href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener">${icon('mapPin', 'sm')} فتح في الخرائط</a>`);

export function downloadCsv(rows, filename) {
  const csv = '﻿' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = filename;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/** Ask for a reason when a closed period must be edited (users with closures.override). */
export async function withClosureReason(fn) {
  try { return await fn(undefined); } catch (e) {
    if (e.code !== 'closed_reason_required') throw e;
    const reason = await formSheet({
      title: 'الفترة مغلقة', submit: 'متابعة مع التوثيق',
      body: html`<div class="hint">${e.message}</div>${field('سبب التعديل بعد الإغلاق *', ta('reason', '', 'سيتم حفظه في سجل العمليات', 2))}`,
      onSubmit: (d) => { if (!d.reason || d.reason.trim().length < 3) throw new Error('اكتب السبب'); return d.reason; },
    });
    if (!reason) return null;
    return fn(reason);
  }
}

/** Simple SVG bar chart. points: [{label, value}] */
export function barChart(points, { height = 190 } = {}) {
  const w = 600, h = height, pad = 22, max = Math.max(1, ...points.map((p) => p.value));
  const bw = (w - pad) / Math.max(points.length, 1);
  const bars = points.map((p, i) => {
    const bh = Math.max(p.value ? 2 : 0, ((h - pad - 8) * p.value) / max);
    const x = pad + i * bw + bw * 0.18, y = h - pad - bh;
    return `<rect class="bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${bh.toFixed(1)}" rx="3"><title>${esc(p.label)}: ${n(p.value)}</title></rect>` +
      (points.length <= 16 || i % Math.ceil(points.length / 10) === 0 ? `<text x="${(x + bw * 0.32).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(p.short ?? p.label)}</text>` : '');
  }).join('');
  const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line class="gridline" x1="${pad}" x2="${w}" y1="${(h - pad - (h - pad - 8) * f).toFixed(1)}" y2="${(h - pad - (h - pad - 8) * f).toFixed(1)}"/><text x="0" y="${(h - pad - (h - pad - 8) * f + 3).toFixed(1)}">${n(max * f, 0)}</text>`).join('');
  return raw(`<svg class="chart" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="gbar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2bd78"/><stop offset="1" stop-color="#8a6630"/></linearGradient></defs>${grid}${bars}</svg>`);
}

export { round2 };

/** Services vs products breakdown cards. t = {service:{count,sales,commission,shop,units}, product:{…}, all:{…}} */
export function typeBreakdown(t) {
  const pct = t.all.sales ? Math.round((t.service.sales / t.all.sales) * 100) : 0;
  return html`<div class="grid g3">
    <div class="kpi"><span class="ic">${icon('scissors', 'lg')}</span><div class="lbl">خدمات الحلاقة</div><div class="val">${money(t.service.sales)}</div>
      <div class="sub"><span class="num">${t.service.count}</span> فاتورة • عمولات الحلاقين <b class="num">${n(t.service.commission)}</b> • صافي المحل <b class="num gold">${n(t.service.shop)}</b></div></div>
    <div class="kpi"><span class="ic">${icon('box', 'lg')}</span><div class="lbl">مبيعات المنتجات</div><div class="val">${money(t.product.sales)}</div>
      <div class="sub"><span class="num">${t.product.count}</span> فاتورة • <span class="num">${t.product.units}</span> قطعة • عمولات <b class="num">${n(t.product.commission)}</b> • صافي المحل <b class="num gold">${n(t.product.shop)}</b></div></div>
    <div class="kpi hl"><span class="ic">${icon('coins', 'lg')}</span><div class="lbl">إجمالي مبيعات الصالون</div><div class="val">${money(t.all.sales)}</div>
      <div class="sub">عمولات <b class="num">${n(t.all.commission)}</b> • صافي المحل <b class="num">${n(t.all.shop)}</b></div>
      <div class="split-bar" style="margin-top:8px" title="خدمات ${pct}% / منتجات ${100 - pct}%"><span style="width:${pct}%"></span><span style="width:${100 - pct}%"></span></div>
      <div class="sub" style="display:flex;justify-content:space-between"><span>خدمات ${pct}%</span><span>منتجات ${100 - pct}%</span></div></div>
  </div>`;
}
