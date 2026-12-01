// Real PDF files rendered from the on-screen (Arabic, RTL) layout using html2canvas + jsPDF (vendored).
import { downloadBlob, toast } from './ui.js';
import { post } from './api.js';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('تعذر تحميل مكتبة PDF'));
    document.head.appendChild(s);
  });
}

export async function elementToPdf(el, filename, { onePage = false } = {}) {
  await Promise.all([loadScript('/vendor/html2canvas.min.js'), loadScript('/vendor/jspdf.umd.min.js')]);
  await document.fonts?.ready;
  const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: Math.max(el.scrollWidth, 720) });
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
  const pageW = 210, pageH = 297, margin = 8;
  const imgW = pageW - margin * 2;
  const pxPerMm = canvas.width / imgW;
  const pageHpx = Math.floor((pageH - margin * 2) * pxPerMm);
  if (onePage) {  // receipts: one A4 page, scaled down to fit and centered
    const maxH = pageH - margin * 2; let w = imgW, h = canvas.height / pxPerMm;
    if (h > maxH) { w = w * maxH / h; h = maxH; }
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pageW - w) / 2, margin, w, h);
  }
  let y = onePage ? canvas.height : 0, first = true;
  while (y < canvas.height) {
    const h = Math.min(pageHpx, canvas.height - y);
    const part = document.createElement('canvas'); part.width = canvas.width; part.height = h;
    const ctx = part.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, part.width, h); ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (!first) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', margin, margin, imgW, h / pxPerMm);
    first = false; y += h;
  }
  pdf.setProperties({ title: filename.replace(/\.pdf$/, ''), creator: 'Media Buyer Control Center' });
  return new File([pdf.output('blob')], filename, { type: 'application/pdf' });
}

const toB64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
export async function fingerprint(obj) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(obj)));
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
/** Keeps a permanent copy of an issued PDF in the client's archive («التقارير والإيصالات الصادرة»). */
export async function archivePdf(file, meta) {
  if (!meta?.client_id) return null;
  try {
    const { client_id, ...m } = meta;
    const r = await post(`/api/clients/${client_id}/files`, { ...m, filename: file.name, data: await toB64(file) });
    if (!r.existing) toast('✓ حُفظت نسخة في ملف العميل — التقارير والإيصالات الصادرة');
    return r.file;
  } catch (e) { toast('لم تُحفظ نسخة في الأرشيف: ' + e.message, 'err'); return null; }
}

/** Creates the PDF, archives a copy for the client (if `archive` meta given), then shares or downloads it. */
export async function exportPdf(el, filename, { share = false, archive = null } = {}) {
  const file = await elementToPdf(el, filename);
  if (archive) archivePdf(file, archive);  // in the background: sharing must stay within the tap's user activation
  if (share && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  downloadBlob(file, filename);
  toast('تم إنشاء ملف PDF');
}
