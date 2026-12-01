// «التقارير والإيصالات الصادرة» — the client's archive of issued PDFs (stored on the server, not in the browser).
import { html, icon, mount, n, date, dateTime, empty, toast, sheet, confirmBox, copyText, debounce } from '../ui.js';
import { get, post, del } from '../api.js';
import { state } from '../app.js';
import { FILE_KINDS } from '../shared.js';
import { REPORT_TYPES } from '../goals.js';

const KIND_STYLE = { performance: ['bars', 'qc-blue'], views: ['eye', 'qc-purple'], clicks: ['target', 'qc-cyan'], sales: ['trending', 'qc-green'], conversions: ['send', 'qc-orange'], receipt: ['receipt', 'qc-green'], subscription: ['subs', 'qc-pink'], quote: ['file', 'qc-orange'], other: ['file', 'qc-gray'] };
const kb = (s) => (s >= 1048576 ? `${(s / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(s / 1024))} KB`);
let pref = { q: '', kind: 'all', sort: 'new' };

export function mountFiles(panel, d, c) {
  let files = d.files || [];
  const draw = () => {
    const kinds = Object.keys(FILE_KINDS).filter((k) => files.some((f) => f.category === k));
    const q = pref.q.trim().toLowerCase();
    let list = files.filter((f) => (pref.kind === 'all' || f.category === pref.kind) && (!q || `${f.title} ${f.ref_no || ''} ${f.filename}`.toLowerCase().includes(q)));
    list = [...list].sort((a, b) => (pref.sort === 'new' ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at)));
    const archived = new Set(files.map((f) => `${f.source_type}:${f.source_id}`));
    const oldReports = (d.reports || []).filter((r) => !archived.has(`report:${r.id}`));
    const oldReceipts = (d.payments || []).filter((p) => p.receipt_issued_at && !p.voided_at && !archived.has(`payment:${p.id}`));
    mount(panel, html`
      <div class="card files-head"><div class="row between"><b>${icon('archive', 'sm')} التقارير والإيصالات الصادرة</b><span class="badge b-purple">${files.length} ملف</span></div>
        <p class="xs muted" style="margin:6px 0 0">كل PDF تصدره لهذا العميل (تقرير، إيصال، عرض سعر) يُحفظ هنا تلقائيًا كنسخة مستقلة — لا يُستبدل ولا يُحذف عند إصدار ملف جديد.</p></div>
      ${files.length ? html`
        <div class="search-row" style="margin-top:10px"><input type="search" data-fq placeholder="ابحث باسم التقرير أو رقم الإيصال…" value="${pref.q}"></div>
        <div class="row" style="gap:8px;margin-top:8px;align-items:center">
          <div class="chips grow" style="margin:0">${[['all', 'الكل'], ...kinds.map((k) => [k, FILE_KINDS[k]])].map(([k, l]) => html`<button class="chip ${pref.kind === k ? 'active' : ''}" data-fk="${k}">${l} <span class="cnt">${k === 'all' ? files.length : files.filter((f) => f.category === k).length}</span></button>`)}</div>
          <button class="btn sm ghost" data-fsort title="الترتيب">${icon('clock', 'sm')} ${pref.sort === 'new' ? 'الأحدث أولًا' : 'الأقدم أولًا'}</button></div>
        <div class="stack" style="gap:8px;margin-top:10px">${list.length ? list.map((f) => fileRow(f)) : empty('لا توجد ملفات مطابقة', 'search')}</div>`
      : html`<div style="margin-top:10px">${empty('لم يُصدر أي ملف PDF لهذا العميل بعد', 'archive', html`<span class="xs muted">أصدر تقريرًا أو إيصال دفع وسيُحفظ هنا تلقائيًا.</span>`)}</div>`}
      ${oldReports.length || oldReceipts.length ? html`<div class="card" style="margin-top:12px"><div class="section-head"><h3 style="font-size:14px">${icon('history', 'sm')} صدرت قبل تفعيل الأرشيف</h3></div>
        <p class="xs muted" style="margin:0 0 8px">افتح أيًّا منها واضغط «تحميل PDF» لتُحفظ نسخته هنا.</p>
        <div class="list">${oldReceipts.map((p) => html`<a class="item" href="#/receipt/${p.id}"><span class="logo sm qc-green">${icon('receipt', 'sm')}</span><div class="it-body"><div class="it-title">إيصال دفع ${p.receipt_no || ''}</div><div class="it-sub">${n(p.amount)} ر.س • ${date(p.date)}</div></div>${icon('chevL', 'sm')}</a>`)}
          ${oldReports.map((r) => html`<a class="item" href="#/reports/${r.id}"><span class="logo sm qc-blue">${icon('bars', 'sm')}</span><div class="it-body"><div class="it-title">${r.goal ? REPORT_TYPES[r.goal] : 'تقرير أداء'}${r.campaign_name ? ` — ${r.campaign_name}` : ''}</div><div class="it-sub">${date(r.period_from)} ← ${date(r.period_to)}</div></div>${icon('chevL', 'sm')}</a>`)}</div></div>` : ''}`);
    const qi = panel.querySelector('[data-fq]');
    if (qi) { qi.addEventListener('input', debounce(() => { pref.q = qi.value; const pos = qi.selectionStart; draw(); const n2 = panel.querySelector('[data-fq]'); n2.focus(); n2.setSelectionRange(pos, pos); }, 250)); }
  };
  const fileRow = (f) => {
    const [ic, col] = KIND_STYLE[f.category] || KIND_STYLE.other;
    const meta = [
      f.period_from && f.period_to ? `الفترة ${date(f.period_from)} ← ${date(f.period_to)}` : null,
      f.amount != null ? `المبلغ ${n(f.amount)} ر.س` : null,
      f.pay_date ? `تاريخ الدفع ${date(f.pay_date)}` : null,
      f.next_due ? `الاستحقاق القادم ${date(f.next_due)}` : null,
    ].filter(Boolean);
    return html`<div class="file-row">
      <div class="row" style="gap:10px;align-items:flex-start"><span class="logo sm ${col}" style="flex:none">${icon(ic, 'sm')}</span>
        <div class="grow" style="min-width:0"><b class="ellipsis" style="display:block">${f.title}</b>
          <div class="row wrap" style="gap:6px;margin-top:3px"><span class="badge b-purple">${FILE_KINDS[f.category]}</span>${f.ref_no ? html`<span class="badge b-gray ltr">${f.ref_no}</span>` : ''}${f.share_active ? html`<span class="badge b-cyan">${icon('link', 'sm')} رابط فعّال حتى ${date(f.share_expires_at.slice(0, 10))}</span>` : ''}</div>
          <div class="xs muted" style="margin-top:4px">صدر ${dateTime(f.created_at)}${f.created_by_name ? ` • ${f.created_by_name}` : ''} • ${kb(f.size)}</div>
          ${meta.length ? html`<div class="xs" style="margin-top:2px">${meta.join(' • ')}</div>` : ''}</div></div>
      <div class="file-actions">
        <a class="btn sm ghost" href="/api/files/${f.id}/pdf" target="_blank" rel="noopener">${icon('eye', 'sm')} معاينة</a>
        <a class="btn sm ghost" href="/api/files/${f.id}/pdf?dl=1" download="${f.filename}">${icon('download', 'sm')} تحميل</a>
        <button class="btn sm success" data-fshare="${f.id}">${icon('share', 'sm')} مشاركة</button>
        <button class="btn sm ghost" data-flink="${f.id}">${icon('link', 'sm')} رابط</button>
        ${state.user?.role === 'owner' ? html`<button class="btn sm ghost" data-fdel="${f.id}" title="حذف (المالك فقط)">${icon('trash', 'sm')}</button>` : ''}
      </div></div>`;
  };
  const reload = async () => { files = (await get(`/api/clients/${c.id}/files`)).items; d.files = files; draw(); };

  panel.onclick = async (e) => {
    const k = e.target.closest('[data-fk]'); if (k) { pref.kind = k.dataset.fk; return draw(); }
    if (e.target.closest('[data-fsort]')) { pref.sort = pref.sort === 'new' ? 'old' : 'new'; return draw(); }
    const sh = e.target.closest('[data-fshare]');
    if (sh) {
      const f = files.find((x) => x.id === sh.dataset.fshare);
      sh.disabled = true;
      try {
        const res = await fetch(`/api/files/${f.id}/pdf`, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('تعذر تحميل الملف');
        const file = new File([await res.blob()], f.filename, { type: 'application/pdf' });
        if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: f.title }); } catch (err) { if (err.name !== 'AbortError') throw err; } }
        else { toast('المشاركة المباشرة غير مدعومة هنا — استخدم «رابط» أو «تحميل»'); }
      } catch (err) { toast(err.message, 'err'); } finally { sh.disabled = false; }
      return;
    }
    const lk = e.target.closest('[data-flink]');
    if (lk) { const f = files.find((x) => x.id === lk.dataset.flink); await linkSheet(f, c); return reload(); }
    const dl = e.target.closest('[data-fdel]');
    if (dl) {
      const f = files.find((x) => x.id === dl.dataset.fdel);
      if (await confirmBox(`حذف «${f.title}» من الأرشيف نهائيًا؟ لا يؤثر على التقرير أو الدفعة نفسها.`, { danger: true, ok: 'حذف الملف' })) { await del(`/api/files/${f.id}`); toast('تم حذف الملف من الأرشيف'); reload(); }
    }
  };
  draw();
}

/** Secure share link: one file only, expires automatically, can be stopped any time. */
function linkSheet(f, c) {
  return sheet({
    title: 'رابط مشاركة آمن',
    body: html`<p class="small" style="margin:0 0 10px">ينشئ رابطًا يفتح <b>هذا الملف فقط</b> بدون تسجيل دخول، وينتهي تلقائيًا. لا يكشف أي بيانات أخرى. إنشاء رابط جديد يلغي الرابط السابق.</p>
      ${f.share_active ? html`<div class="card flat" style="padding:10px;margin-bottom:10px">${icon('link', 'sm')} يوجد رابط فعّال حتى ${dateTime(f.share_expires_at)}<button class="btn sm danger block" style="margin-top:8px" data-stop>${icon('x', 'sm')} إيقاف الرابط الحالي</button></div>` : ''}
      <div class="field"><span>مدة صلاحية الرابط</span><div class="chips" data-days>${[[1, 'يوم'], [7, '7 أيام'], [30, '30 يوم']].map(([v, l]) => html`<button type="button" class="chip ${v === 7 ? 'active' : ''}" data-v="${v}">${l}</button>`)}</div></div>
      <button class="btn primary block" data-make>${icon('link')} إنشاء الرابط</button>
      <div data-out></div>`,
    onMount: (el, close) => {
      let days = 7;
      el.querySelector('[data-days]').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; days = +b.dataset.v; el.querySelectorAll('[data-days] .chip').forEach((x) => x.classList.toggle('active', x === b)); });
      el.querySelector('[data-stop]')?.addEventListener('click', async () => { await del(`/api/files/${f.id}/share`); toast('تم إيقاف الرابط'); close(true); });
      el.querySelector('[data-make]').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try {
          const r = await post(`/api/files/${f.id}/share`, { days });
          const msg = `مرحبًا ${c.name}، ${f.title}:\n${r.url}`;
          const phone = String(c.phone || '').replace(/\D/g, '').replace(/^0(5\d{8})$/, '966$1');
          mount(el.querySelector('[data-out]'), html`<div class="card flat" style="padding:10px;margin-top:10px"><div class="xs muted">صالح حتى ${dateTime(r.expires_at)}</div>
            <div class="ltr small" style="word-break:break-all;margin:6px 0">${r.url}</div>
            <div class="grid-2"><button class="btn sm ghost" data-copy>${icon('copy', 'sm')} نسخ الرابط</button>${phone ? html`<a class="btn sm success" target="_blank" rel="noopener" href="https://wa.me/${phone}?text=${encodeURIComponent(msg)}">${icon('whatsapp', 'sm')} إرسال واتساب</a>` : html`<span></span>`}</div></div>`);
          el.querySelector('[data-copy]').addEventListener('click', () => copyText(r.url, 'تم نسخ الرابط'));
          copyText(r.url, 'تم إنشاء الرابط ونسخه');
        } catch (err) { toast(err.message, 'err'); e.currentTarget.disabled = false; }
      });
    },
  });
}
