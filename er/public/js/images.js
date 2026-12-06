// Reliable photos everywhere in the app: a soft loading state while a photo arrives, automatic retries
// (with back-off, and again when the connection returns) and a gentle placeholder instead of a broken image.
const IS_FILE = (img) => img.tagName === 'IMG' && /\/api\/files\//.test(img.getAttribute('src') || '');
const DELAYS = [800, 2000, 4500];
const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="48" height="48"><rect width="24" height="24" fill="#EFE7DE"/><g fill="none" stroke="#B9A89B" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" transform="translate(4 4) scale(.67)"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-5-5-9 8.5"/></g></svg>');
const waiting = new Set();

function retry(img) {
  const n = Number(img.dataset.retry || 0);
  const base = img.dataset.src || img.getAttribute('src');
  img.dataset.src = base;
  if (n >= DELAYS.length) {
    if (!navigator.onLine) { waiting.add(img); return; } // try again once we are back online
    img.dataset.failed = '1'; img.classList.add('img-ok'); img.src = PLACEHOLDER; img.title = 'تعذر تحميل الصورة — اضغط لإعادة المحاولة';
    return;
  }
  img.dataset.retry = String(n + 1);
  setTimeout(() => { if (img.isConnected) img.src = `${base}${base.includes('?') ? '&' : '?'}r=${n + 1}`; }, DELAYS[n]);
}
document.addEventListener('error', (e) => { const img = e.target; if (img instanceof HTMLImageElement && (IS_FILE(img) || img.dataset.src) && !img.dataset.failed) retry(img); }, true);
document.addEventListener('load', (e) => { const img = e.target; if (img instanceof HTMLImageElement && IS_FILE(img)) img.classList.add('img-ok'); }, true);
// tap a failed photo to try again
document.addEventListener('click', (e) => {
  const img = e.target.closest?.('img[data-failed]'); if (!img) return;
  e.preventDefault(); e.stopPropagation();
  delete img.dataset.failed; img.dataset.retry = '0'; img.classList.remove('img-ok'); img.removeAttribute('title');
  img.src = `${img.dataset.src}${img.dataset.src.includes('?') ? '&' : '?'}t=${Date.now()}`;
}, true);
window.addEventListener('online', () => { for (const img of waiting) { img.dataset.retry = '0'; if (img.isConnected) img.src = img.dataset.src; } waiting.clear(); });
