// Thin fetch wrapper for the E&R API (cookie session + CSRF header).
export class ApiError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, credentials: 'same-origin', headers: { 'x-requested-with': 'er', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError(0, 'لا يوجد اتصال بالإنترنت', 'offline'); }
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && data?.code === 'auth') onUnauthorized();
    throw new ApiError(res.status, data?.error || 'حدث خطأ', data?.code);
  }
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
export const put = (p, b) => api('PUT', p, b);

/** Upload a photo/receipt/attachment and return its id — only after confirming it can be read back intact.
 *  Images are converted to JPEG in the browser (also iPhone HEIC photos) and resized so they fit the 2 MB row limit. */
const OK_TYPES = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
export async function uploadFile(file, { max = 1600, quality = 0.82, isPrivate = false } = {}) {
  if (!file || !file.size) throw new ApiError(400, 'الملف فارغ أو لم يُقرأ — اختر الصورة مرة أخرى');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  let blob = file;
  if (!isPdf) {
    try { blob = await resize(file, max, quality); } catch { blob = null; }
    // if the browser cannot decode it, it would only ever show as an empty image — refuse it with a clear reason
    if (!blob) throw new ApiError(415, /heic|heif/i.test(file.type + (file.name || '')) ? 'صيغة صور آيفون هذه لا يدعمها المتصفح — اختر الصورة من «الصور» مرة أخرى أو اضبط الكاميرا على «الأكثر توافقًا»' : 'تعذر قراءة هذه الصورة — جرّب صورة أخرى من الاستوديو');
    if (blob.size > 1900 * 1024) blob = await resize(file, 1100, 0.7).catch(() => blob);
  }
  if (blob.size > 1900 * 1024) throw new ApiError(413, 'الملف كبير جدًا (الحد 1.9 ميجابايت)');
  const type = isPdf ? 'application/pdf' : blob.type || 'image/jpeg';
  let res, data;
  for (let attempt = 1; attempt <= 3; attempt++) { // brief automatic retry on network hiccups
    try { res = await fetch('/api/files' + (isPrivate ? '?private=1' : ''), { method: 'POST', credentials: 'same-origin', headers: { 'x-requested-with': 'er', 'content-type': type }, body: blob }); break; }
    catch { if (attempt === 3) throw new ApiError(0, 'تعذر رفع الصورة — تحقق من الاتصال بالإنترنت وحاول مرة أخرى', 'offline'); await new Promise((r) => setTimeout(r, 700 * attempt)); }
  }
  data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'تعذر رفع الصورة — حاول مرة أخرى');
  if (!data.id) throw new ApiError(500, 'لم يتم حفظ الصورة — حاول مرة أخرى');
  // verify: the saved file must come back with exactly the uploaded size (also warms the browser cache)
  try {
    const chk = await fetch(fileUrl(data.id), { credentials: 'same-origin' });
    const got = chk.ok ? (await chk.arrayBuffer()).byteLength : -1;
    if (got !== blob.size) throw new Error('mismatch');
  } catch { throw new ApiError(500, 'رُفعت الصورة لكن تعذر التحقق من حفظها — حاول مرة أخرى'); }
  return data.id;
}
async function resize(file, max, quality) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(file);
    try { const im = new Image(); im.src = url; await im.decode(); bmp = im; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
  if (!w || !h) throw new Error('decode');
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // transparent PNGs would otherwise turn black as JPEG
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b && b.size ? ok(b) : no(new Error('encode'))), 'image/jpeg', quality));
}
// "?v=2": responses before the fix were cached by browsers as broken for a year — a new URL fetches fresh, correct bytes.
export const fileUrl = (id) => (id ? `/api/files/${encodeURIComponent(id)}?v=2` : '');
