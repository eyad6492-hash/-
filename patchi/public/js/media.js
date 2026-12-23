// Camera / gallery capture with compression, previews and labels, and one GPS fix.
import { html, icon, $, toast } from './ui.js';
import { upload } from './api.js';
import { PHOTO_LABELS } from './shared.js';

/** Downscale and re-encode an image to JPEG: stays readable, uploads fast on mobile data. */
export function compressImage(file, { max = 1600, quality = 0.8 } = {}) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error('اختر صورة صالحة'));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('تعذر تجهيز الصورة'))), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذر قراءة الصورة، جرّب صورة أخرى')); };
    img.src = url;
  });
}
/**
 * Several photos with a label each. labels: keys of PHOTO_LABELS; docs: also accept PDF.
 * Files upload when the form is saved: await upload() → [{file_id, label}]
 */
export function photosField({ labels = ['visit', 'delivery', 'shelf'], docs = false, max = 10, title = 'الصور' } = {}) {
  const id = 'ph' + Math.random().toString(36).slice(2, 8); const list = [];
  const draw = (root) => {
    $('.photos', root).innerHTML = list.map((p, i) => String(html`<figure>${p.url ? html`<img src="${p.url}" data-zoom="${p.url}" alt="">` : html`<span class="doc">${icon('file', 'xl')}</span>`}<button type="button" class="rm" data-rm="${i}" aria-label="حذف">${icon('x', 'sm')}</button>${labels.length > 1 ? html`<select data-lb="${i}" aria-label="نوع الصورة">${labels.map((l) => html`<option value="${l}" ${l === p.label ? 'selected' : ''}>${PHOTO_LABELS[l]}</option>`)}</select>` : ''}</figure>`)).join('');
  };
  return {
    markup: html`<div class="field" id="${id}"><span>${title}</span><div class="photos"></div><div class="photo-btns"><label class="btn">${icon('camera', 'sm')} تصوير<input type="file" accept="image/*" capture="environment" hidden></label><label class="btn">${icon(docs ? 'file' : 'image', 'sm')} ${docs ? 'صورة أو ملف' : 'من المعرض'}<input type="file" accept="image/*${docs ? ',application/pdf' : ''}" multiple hidden></label></div></div>`,
    bind(root) {
      const box = root.querySelector('#' + id);
      box.addEventListener('change', async (e) => {
        if (e.target.dataset.lb) { list[e.target.dataset.lb].label = e.target.value; return; } if (e.target.type !== 'file') return; const files = [...e.target.files]; e.target.value = '';
        for (const f of files) { if (list.length >= max) { toast(`أقصى عدد ${max} صور`, 'err'); break; } try { if (docs && f.type === 'application/pdf') list.push({ blob: f, kind: 'document', label: labels[0] }); else { const b = await compressImage(f); list.push({ blob: b, kind: 'photo', url: URL.createObjectURL(b), label: labels[Math.min(list.length, labels.length - 1)] }); } } catch (err) { toast(err.message, 'err'); } }
        draw(box);
      });
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { list.splice(Number(b.dataset.rm), 1); draw(box); } });
    },
    count: () => list.length,
    // an upload that already succeeded is not repeated when the user presses save again
    upload: async () => { for (const p of list) if (!p.file_id) p.file_id = (await upload(p.kind, p.blob)).id; return list.map((p) => ({ file_id: p.file_id, label: p.label })); },
  };
}
/** One image (employee photo, product picture). pick() opens the chooser, → file id */
export function pickOne(kind, max = 700) {
  return new Promise((ok) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.addEventListener('change', async () => { try { ok(i.files[0] ? (await upload(kind, await compressImage(i.files[0], { max, quality: 0.85 }))).id : null); } catch (e) { toast(e.message, 'err'); ok(null); } }); i.click(); });
}
/** One high-accuracy GPS fix. Never throws: {lat, lng, accuracy} or {geo_error}. */
export function gpsFix({ timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve({ geo_error: 'المتصفح لا يدعم تحديد الموقع' });
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), (e) => resolve({ geo_error: e.code === 1 ? 'لم يُسمح بالوصول إلى الموقع، فعّله من إعدادات المتصفح' : 'تعذر تحديد الموقع، تأكد من تشغيل GPS' }), { enableHighAccuracy: true, timeout, maximumAge: 30000 });
  });
}
