// Payment receipt (إيصال دفع): preview, download as PDF, share the PDF file (WhatsApp etc.).
import { html, icon, mount, n, date, dateTime, toast, downloadBlob } from '../ui.js';
import { get } from '../api.js';
import { setTitle, state } from '../app.js';
import { PAY_METHODS, PAY_TYPES } from '../shared.js';
import { elementToPdf, archivePdf, fingerprint } from '../pdf.js';

const sar = (v) => `${n(v)} ر.س`;

function paper(d) {
  const { receipt: r, client: c, sub } = d;
  const S = state.settings;
  const brand = S.provider_name || S.app_name || 'Media Buyer Control Center';
  const contact = [S.provider_phone, S.provider_email, S.provider_website].filter(Boolean).join(' • ');
  const row = (k, v) => (v ? html`<div class="r-row"><span>${k}</span><b>${v}</b></div>` : '');
  return html`<div class="rcpt" data-paper dir="rtl">
    <div class="r-top">
      <div class="r-brand"><img src="/img/avatar.jpg" alt=""><div><b>${brand}</b><span>${S.provider_title || 'Media Buyer'}</span></div></div>
      <div class="r-title"><h2>إيصال دفع</h2><span>Payment Receipt</span></div>
    </div>
    <div class="r-meta">
      <div><span>رقم الإيصال</span><b class="ltr">${r.receipt_no}</b></div>
      <div><span>تاريخ الإصدار</span><b>${date((r.issued_at || '').slice(0, 10))}</b></div>
      <div><span>الحالة</span><b class="${r.voided ? 'r-void' : 'r-paid'}">${r.voided ? 'ملغى' : 'مدفوع ✓'}</b></div>
    </div>
    <div class="r-amount"><span>المبلغ المدفوع</span><b>${sar(r.amount)}</b><small>${r.partial ? 'دفعة جزئية' : PAY_TYPES[r.type] || ''}</small></div>
    <div class="r-sec"><h4>بيانات العميل</h4>
      ${row('اسم العميل', c.name)}${row('المتجر / النشاط', c.store_name)}${row('رقم الجوال', c.phone ? html`<span class="ltr">${c.phone}</span>` : '')}</div>
    <div class="r-sec"><h4>تفاصيل الدفع</h4>
      ${row('تاريخ الدفع (التحويل)', date(r.date))}${row('طريقة الدفع', PAY_METHODS[r.method])}${row('رقم المرجع', r.reference)}
      ${row('موعد الاستحقاق المسدَّد', r.cover_from ? date(r.cover_from) : r.prev_due ? date(r.prev_due) : '')}
      ${row('الفترة المغطاة', r.cover_from && r.cover_to ? `من ${date(r.cover_from)} إلى ${date(r.cover_to)}` : r.period)}</div>
    ${sub ? html`<div class="r-sec"><h4>تفاصيل الاشتراك</h4>
      ${row('نوع الخدمة', sub.services || 'إدارة الحملات الإعلانية')}${row('نوع الاشتراك', sub.type)}
      ${row('قيمة الاشتراك', sub.monthly ? sar(sub.monthly) : '')}${row('دورة الدفع', sub.cycle)}
      ${row('بداية الاشتراك', date(sub.start_date))}${row('نهاية الاشتراك', sub.end_date ? date(sub.end_date) : '')}</div>` : ''}
    ${r.next_due && !r.voided ? html`<div class="r-next"><span>${icon('calendar', 'sm')} الاستحقاق القادم</span><b>${date(r.next_due)}</b><small>حسب دورة الاشتراك المعتمدة</small></div>` : ''}
    ${r.notes ? html`<div class="r-sec"><h4>ملاحظات</h4><p>${r.notes}</p></div>` : ''}
    <div class="r-foot"><div>${S.report_footer || 'شكرًا لثقتكم.'}</div>${contact ? html`<div class="ltr">${contact}</div>` : ''}
      <div class="r-small">إيصال إلكتروني صادر من ${brand} — ${r.receipt_no}</div></div>
  </div>`;
}

export default async function receiptPage(main, p, _q, stale) {
  setTitle('إيصال دفع');
  const d = await get(`/api/payments/${p.id}/receipt-doc`);
  if (stale()) return;
  const r = d.receipt;
  const fname = `إيصال-${r.receipt_no}-${d.client.name}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ');
  mount(main, html`
    <div class="row" style="gap:8px;margin-bottom:12px"><a class="btn ghost sm" href="#/clients/${d.client.id}?tab=payments" data-back>${icon('arrowR', 'sm')} رجوع</a><div class="grow"></div><span class="badge b-purple ltr">${r.receipt_no}</span></div>
    <div class="rcpt-wrap">${paper(d)}</div>
    <div class="grid-2 receipt-actions">
      <button class="btn success lg" data-share>${icon('whatsapp')} مشاركة / واتساب</button>
      <button class="btn primary lg" data-dl>${icon('download')} تحميل PDF</button>
    </div>
    <button class="btn ghost block" style="margin-top:8px" data-print>${icon('printer', 'sm')} طباعة</button>
    <p class="xs muted" style="margin-top:10px">${icon('info', 'sm')} رقم الإيصال ثابت لهذه الدفعة، ويمكن إعادة تحميله في أي وقت من سجل مدفوعات العميل. أُصدر أول مرة ${dateTime(r.issued_at)}. عند التحميل أو المشاركة تُحفظ نسخة في <a class="link" href="#/clients/${d.client.id}?tab=files">ملف العميل — التقارير والإيصالات الصادرة</a>.</p>`);
  main.querySelector('[data-back]').addEventListener('click', (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } });
  let file = null;
  const { issued_at: _i, ...content } = r;
  const fp = await fingerprint({ content, client: d.client, sub: d.sub });
  const make = async () => {
    if (file) return file;
    file = await elementToPdf(main.querySelector('[data-paper]'), fname, { onePage: true });
    archivePdf(file, { client_id: d.client.id, category: 'receipt', title: `إيصال دفع ${r.receipt_no}`, source_type: 'payment', source_id: r.id,
      fingerprint: fp, amount: r.amount, pay_date: r.date, next_due: r.voided ? null : r.next_due,
      period_from: r.cover_from, period_to: r.cover_to, ref_no: r.receipt_no });
    return file;
  };
  const busy = async (btn, fn) => { btn.disabled = true; const t = btn.innerHTML; btn.textContent = 'جاري إنشاء PDF…'; try { await fn(); } catch (e) { toast(e.message, 'err'); } finally { btn.disabled = false; btn.innerHTML = t; } };
  main.querySelector('[data-dl]').addEventListener('click', (e) => busy(e.currentTarget, async () => { downloadBlob(await make(), fname); toast('تم تحميل الإيصال'); }));
  main.querySelector('[data-share]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const f = await make();
    if (navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f], title: `إيصال دفع ${r.receipt_no}`, text: `إيصال دفع — ${d.client.name} — ${n(r.amount)} ر.س` }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    // no file sharing on this device (e.g. desktop): save the PDF and open WhatsApp to attach it
    downloadBlob(f, fname);
    const phone = String(d.client.phone || '').replace(/\D/g, '').replace(/^0(5\d{8})$/, '966$1');
    const text = `مرحبًا ${d.client.name}، مرفق إيصال الدفع رقم ${r.receipt_no} بمبلغ ${n(r.amount)} ر.س بتاريخ ${r.date}.${r.next_due ? ` الاستحقاق القادم: ${r.next_due}.` : ''}`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    toast('تم حفظ ملف PDF — أرفقه في محادثة واتساب');
  }));
  main.querySelector('[data-print]').addEventListener('click', () => window.print());
}
