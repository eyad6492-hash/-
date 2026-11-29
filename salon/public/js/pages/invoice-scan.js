// Invoice photo step shared by both invoice screens: camera / gallery → preview → upload → AI reading →
// extracted data + possible-duplicate warning. The reading is only a suggestion; the barber confirms.
import { html, icon, n, toast, esc, raw } from '../ui.js';
import { post, del, upload } from '../api.js';
import { compressImage, imageHash } from '../media.js';

export const scanMarkup = () => html`<div class="scan" data-scan>
  <div class="photo-drop" data-drop>${icon('camera', 'xl')}<b>صوّر الفاتورة</b><small class="muted">سنقرأ المبلغ والتفاصيل تلقائياً</small></div>
  <div class="photo-btns">
    <label class="btn">${icon('camera', 'sm')} تصوير الفاتورة<input type="file" accept="image/*" capture="environment" hidden data-cam></label>
    <label class="btn ghost">${icon('image', 'sm')} اختيار صورة<input type="file" accept="image/*" hidden data-gal></label>
  </div>
  <div class="scan-status hidden" data-status></div>
  <div class="scan-result hidden" data-result></div>
  <div class="err-box hidden" data-dups></div>
</div>`;

/**
 * @param root element containing scanMarkup()
 * @param onResult({scan, prefill}) called when the reading finishes (or fails)
 */
export function bindScan(root, { onResult } = {}) {
  const box = root.querySelector('[data-scan]');
  const drop = box.querySelector('[data-drop]'), status = box.querySelector('[data-status]'), result = box.querySelector('[data-result]'), dupBox = box.querySelector('[data-dups]');
  let st = { fileId: null, scan: null, busy: false, saved: false, previewUrl: null, seq: 0 };
  const setStatus = (text, cls = '') => { status.className = `scan-status ${cls}`; status.innerHTML = text; status.classList.toggle('hidden', !text); };

  const render = (s) => {
    const x = s.extracted || {};
    if (s.status === 'unavailable' && !s.enabled) {
      setStatus(`${icon('info', 'sm')} القراءة التلقائية غير مفعّلة حالياً — أدخل المبلغ يدوياً.`, 'muted');
    } else if (s.status === 'ok') {
      setStatus(`${icon('checkCircle', 'sm')} تمت قراءة الفاتورة — راجع البيانات قبل التأكيد`, 'ok-t');
    } else if (s.status === 'unreadable') {
      setStatus(`${icon('alert', 'sm')} لم نتمكن من قراءة المبلغ بوضوح — أدخله يدوياً`, 'warn-t');
    } else {
      setStatus(`${icon('alert', 'sm')} تعذرت القراءة الآن — أدخل المبلغ يدوياً`, 'warn-t');
    }
    const rows = [];
    if (x.total) rows.push(`<div class="scan-total"><small>المبلغ المقروء</small><b class="num">${n(x.total)}</b> <small>${esc(x.currency || 'ر.س')}</small>
      <span class="badge ${x.total_confidence === 'high' ? 'green' : 'amber'}">${x.total_confidence === 'high' ? 'قراءة واضحة' : 'قراءة غير مؤكدة'}</span></div>`);
    const meta = [x.receipt_date && `التاريخ ${x.receipt_date}`, x.receipt_time && `الوقت ${x.receipt_time}`, x.receipt_number && `رقم ${x.receipt_number}`, x.merchant].filter(Boolean);
    if (meta.length) rows.push(`<div class="s">${meta.map((m) => `<span class="num">${esc(m)}</span>`).join('')}</div>`);
    if (x.items?.length) rows.push(`<div class="scan-items">${x.items.map((i) => `<div><span>${esc(i.name)}${i.quantity && i.quantity !== 1 ? ` ×${i.quantity}` : ''}</span><b class="num">${i.amount ? n(i.amount) : ''}</b></div>`).join('')}</div>`);
    if (x.receipt_date || x.receipt_time) rows.push('<small class="muted">التاريخ والوقت المطبوعان للمراجعة فقط — تُسجل الفاتورة بوقت تسجيلها الفعلي.</small>');
    result.innerHTML = rows.join(''); result.classList.toggle('hidden', !rows.length);
    if (s.duplicates?.length) {
      dupBox.innerHTML = `<b>${icon('alert', 'sm')} قد تكون هذه الفاتورة مسجلة مسبقاً</b><ul style="margin:6px 0 0;padding-inline-start:18px">${s.duplicates.map((d) => `<li>${esc(d.reason)}${d.number ? ` — فاتورة #${d.number}` : ''}</li>`).join('')}</ul>`;
      dupBox.classList.remove('hidden');
    } else dupBox.classList.add('hidden');
  };

  const handle = async (file) => {
    const seq = ++st.seq;
    if (st.fileId && !st.saved) del(`/api/files/${st.fileId}`).catch(() => {}); // replaced photo: drop the unused upload
    st.fileId = null; st.scan = null;
    result.classList.add('hidden'); dupBox.classList.add('hidden');
    try {
      setStatus('<span class="spin"></span> جارٍ تجهيز الصورة…');
      const blob = await compressImage(file);
      if (st.previewUrl) URL.revokeObjectURL(st.previewUrl);
      st.previewUrl = URL.createObjectURL(blob);
      drop.classList.add('has'); drop.innerHTML = `<img src="${st.previewUrl}" alt="صورة الفاتورة" data-zoom>`;
      st.busy = true;
      setStatus('<span class="spin"></span> جارٍ رفع الصورة…');
      const hash = await imageHash(blob);
      const f = await upload('invoice', blob, hash ? `&phash=${hash}` : '');
      if (seq !== st.seq) return;
      st.fileId = f.id;
      setStatus('<span class="spin"></span> جارٍ قراءة الفاتورة…');
      const s = await post('/api/invoices/scan', { file_id: f.id });
      if (seq !== st.seq) return;
      st.scan = s;
      render(s);
      onResult?.({ scan: s, prefill: s.prefill_amount });
    } catch (e) {
      if (seq !== st.seq) return;
      setStatus(`${icon('alert', 'sm')} ${esc(e.message)}`, 'bad-t');
      onResult?.({ scan: null, prefill: null, error: e });
    } finally { if (seq === st.seq) st.busy = false; }
  };
  drop.addEventListener('click', () => box.querySelector('[data-cam]').click());
  for (const inp of box.querySelectorAll('input[type=file]')) inp.addEventListener('change', () => { const f = inp.files?.[0]; inp.value = ''; if (f) handle(f); });

  return {
    state: () => st,
    markSaved: () => { st.saved = true; },
    discard: () => { if (st.fileId && !st.saved) del(`/api/files/${st.fileId}`).catch(() => {}); },
    reset: () => {
      st = { fileId: null, scan: null, busy: false, saved: false, previewUrl: null, seq: st.seq + 1 };
      drop.classList.remove('has'); drop.innerHTML = String(html`${icon('camera', 'xl')}<b>صوّر الفاتورة</b><small class="muted">سنقرأ المبلغ والتفاصيل تلقائياً</small>`);
      setStatus(''); result.classList.add('hidden'); dupBox.classList.add('hidden');
    },
  };
}

/** Saves with the duplicate confirmation round-trip: "قد تكون هذه الفاتورة مسجلة مسبقاً، هل تريد المتابعة؟" */
export async function saveWithDuplicateCheck(send, confirmFn) {
  try { return await send(false); } catch (e) {
    if (e.code !== 'possible_duplicate') throw e;
    const list = (e.data?.duplicates || []).map((d) => `• ${d.reason}${d.number ? ` (#${d.number})` : ''}`).join('\n');
    if (!(await confirmFn(`قد تكون هذه الفاتورة مسجلة مسبقاً، هل تريد المتابعة؟${list ? '\n\n' + list : ''}`))) return null;
    return send(true);
  }
}
