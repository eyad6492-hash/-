// v2.4 — «فيديوهات إعلانية»: create and watch Runway product ad videos inside a campaign page.
import { html, icon, mount, dateTime, empty, toast, confirmBox, formSheet, field, inp, sel, ta, n } from './ui.js';
import { get, post, del } from './api.js';
import { AD_RATIOS, AD_MAX_IMAGES, AD_MIN_SECONDS, AD_MAX_SECONDS, adCredits } from './shared.js';

const PENDING = ['submitting', 'running', 'saving'];
const POLL_MS = 8000;
const secs = (s) => `${s} ${s > 10 ? 'ثانية' : 'ثوانٍ'}`;
const cost = (credits) => `${n(credits, 0)} نقطة ($${(credits / 100).toFixed(2)})`;

/** Resize on the device; transparent PNGs get a white background instead of black. */
function productImage(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('صورة غير صالحة')); };
    img.src = url;
  });
}

function adForm(campaign) {
  const images = [];
  const request_id = crypto.randomUUID(); // one id per opened form: a repeated tap cannot bill twice
  const seconds = Object.fromEntries(Array.from({ length: AD_MAX_SECONDS - AD_MIN_SECONDS + 1 }, (_, i) => [i + AD_MIN_SECONDS, secs(i + AD_MIN_SECONDS)]));
  return formSheet({
    title: 'فيديو إعلاني جديد',
    submit: 'إنشاء الفيديو',
    body: html`<div class="field"><span>صور المنتج (حتى ${AD_MAX_IMAGES})</span><div class="row" style="flex-wrap:wrap" data-thumbs></div>
        <span class="muted xs">الأفضل صور واضحة للمنتج نفسه من عدة زوايا. الصورة الأولى هي الأساسية.</span></div>
      ${field('معلومات المنتج', ta('product_info', '', 'مثال: عطر رجالي 100 مل، زجاجة سوداء بغطاء ذهبي', 2))}
      ${field('فكرة الإعلان', ta('concept', '', 'مثال: إضاءة ليلية فاخرة وحركة كاميرا بطيئة حول الزجاجة', 3))}
      ${field('المقاس', sel('ratio', AD_RATIOS, '720:1280'))}
      ${field('المدة', sel('duration', seconds, AD_MIN_SECONDS))}
      <label class="row" style="cursor:pointer">${inp('audio', '1', { type: 'checkbox' })}<span>إضافة صوت</span></label>
      <p class="small" style="margin:0">التكلفة التقديرية: <b data-cost></b><br><span class="muted xs">تُخصم من رصيدك في Runway. تُرسل الصور والنصوص إلى Runway.</span></p>`,
    onMount: (el, _close, form) => {
      const box = el.querySelector('[data-thumbs]');
      const draw = () => mount(box, html`${images.map((src, i) => html`<div class="thumb"><img src="${src}" alt=""><button type="button" class="icon-btn" data-rm="${i}" aria-label="حذف الصورة">${icon('x', 'sm')}</button></div>`)}
        ${images.length < AD_MAX_IMAGES ? html`<label class="thumb add">${icon('plus')}<input type="file" accept="image/*" multiple hidden data-add></label>` : ''}`);
      const price = () => {
        const c = adCredits(Number(form.elements.duration.value));
        el.querySelector('[data-cost]').textContent = cost(c);
        el.querySelector('[data-submit]').textContent = `إنشاء الفيديو — $${(c / 100).toFixed(2)}`; // always visible on phones
      };
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { images.splice(Number(b.dataset.rm), 1); draw(); } });
      box.addEventListener('change', async (e) => {
        if (!e.target.matches('[data-add]')) return;
        const files = [...e.target.files], room = AD_MAX_IMAGES - images.length;
        if (files.length > room) toast(`الحد الأقصى ${AD_MAX_IMAGES} صور`, 'err');
        for (const f of files.slice(0, room)) { try { images.push(await productImage(f)); } catch (err) { toast(err.message, 'err'); } }
        draw();
      });
      form.elements.duration.addEventListener('change', price);
      draw(); price();
    },
    onSubmit: async (d) => {
      if (!images.length) throw new Error('أضف صورة واحدة على الأقل للمنتج');
      return post(`/api/campaigns/${campaign.id}/ads`, { request_id, images, product_info: d.product_info, concept: d.concept, ratio: d.ratio, duration: Number(d.duration), audio: d.audio });
    },
  });
}

export async function mountAdVideos(box, campaign) {
  let state;
  const card = (a) => html`<div class="card" data-ad="${a.id}" style="padding:12px">
      ${a.status === 'done' ? html`<video controls playsinline preload="metadata" src="/api/ads/${a.id}/video" style="width:100%;max-height:420px;border-radius:12px;background:#000"></video>` : ''}
      ${PENDING.includes(a.status) ? html`<p class="small" style="margin:0" role="status">${icon('clock', 'sm')} جارٍ إنشاء الفيديو… قد يستغرق عدة دقائق، ويمكنك إغلاق الصفحة والعودة لاحقًا.</p>` : ''}
      ${a.status === 'failed' ? html`<p class="small" style="margin:0;color:var(--red, #ef4444)" role="alert">${icon('alert', 'sm')} ${a.error || 'تعذر إنشاء الفيديو'}</p>` : ''}
      <div class="row" style="margin-top:8px"><div class="grow muted xs">${dateTime(a.created_at)} • ${secs(a.duration)}${a.credits !== null ? ` • ${cost(a.credits)}` : ''}${a.concept ? html`<br>${a.concept}` : ''}</div>
        ${a.status === 'done' ? html`<a class="icon-btn" href="/api/ads/${a.id}/video?dl=1" download aria-label="تنزيل الفيديو">${icon('download', 'sm')}</a>` : ''}
        ${state.can_create && !PENDING.includes(a.status) ? html`<button class="icon-btn" data-del-ad="${a.id}" aria-label="حذف الفيديو">${icon('trash', 'sm')}</button>` : ''}</div></div>`;
  const draw = () => mount(box, html`<div class="section-head"><h3>فيديوهات إعلانية</h3>${state.can_create && state.configured ? html`<button class="btn sm primary" data-new-ad>${icon('plus', 'sm')} فيديو جديد</button>` : ''}</div>
    ${state.can_create && !state.configured ? html`<p class="muted small" style="margin:0 0 8px">لتفعيل إنشاء الفيديوهات أضف مفتاح Runway إلى الخادم باسم <span class="ltr">RUNWAYML_API_SECRET</span>.</p>` : ''}
    <div class="stack">${state.items.length ? state.items.map(card) : empty('لا توجد فيديوهات لهذه الحملة', 'play')}</div>`);

  const poll = async () => {
    if (!box.isConnected) return;
    let changed = false;
    for (const a of state.items.filter((x) => PENDING.includes(x.status))) {
      try {
        const { ad } = await get(`/api/ads/${a.id}`);
        if (!PENDING.includes(ad.status)) { Object.assign(a, ad); changed = true; toast(ad.status === 'done' ? 'الفيديو جاهز' : 'تعذر إنشاء الفيديو', ad.status === 'done' ? 'ok' : 'err'); }
      } catch { /* offline for a moment: the next round tries again */ }
    }
    if (changed && box.isConnected) draw();
    schedule();
  };
  let timer;
  const schedule = () => { clearTimeout(timer); if (box.isConnected && state.items.some((x) => PENDING.includes(x.status))) timer = setTimeout(poll, POLL_MS); };

  box.addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-new-ad]')) {
        const r = await adForm(campaign);
        if (!r?.ad) return;
        state.items = [r.ad, ...state.items.filter((x) => x.id !== r.ad.id)];
        draw(); schedule();
      }
      const d = e.target.closest('[data-del-ad]');
      if (d && await confirmBox('حذف هذا الفيديو نهائيًا؟', { danger: true, ok: 'حذف' })) {
        await del(`/api/ads/${d.dataset.delAd}`); state.items = state.items.filter((x) => x.id !== d.dataset.delAd); draw();
      }
    } catch (err) { toast(err.message, 'err'); }
  });
  try { state = await get(`/api/campaigns/${campaign.id}/ads`); draw(); schedule(); } catch (err) { mount(box, empty(err.message, 'alert')); }
}
