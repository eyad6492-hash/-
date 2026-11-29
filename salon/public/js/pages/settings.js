// Salon settings: identity, financial rules, attendance rules, salon GPS location(s) and radius.
import { html, icon, mount, toast, formSheet, field, inp, sel, badge } from '../ui.js';
import { get, put, post } from '../api.js';
import { setTitle, refresh } from '../app.js';
import { gpsFix } from '../media.js';
import { mapsLink } from './common.js';
import { editorMarkup, mountEditor, previewMap } from '../geofence.js';
import { polygonArea, polygonError } from '../shared.js';

export async function render(view, { isCurrent }) {
  setTitle('الإعدادات');
  const d = await get('/api/settings');
  if (!isCurrent()) return;
  const s = d.settings;
  mount(view, html`
    <div class="page-head"><div><h2>الإعدادات</h2><p>الصالون، الحسابات المالية، الحضور والموقع</p></div></div>
    <h3 class="section-title">موقع الصالون ونطاق الحضور</h3>
    ${d.locations.length ? d.locations.map((l) => html`<div class="card gold-edge"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center">
      <div><b style="font-size:16px">${l.name}</b> ${l.active ? badge('present', 'فعّال') : badge('off', 'معطل')}<div class="muted" style="font-size:13px">${l.shape === 'polygon' ? html`${icon('layers', 'sm')} نطاق مرسوم على الخريطة • مساحة <span class="num">${Math.round(polygonArea(JSON.parse(l.polygon_json))).toLocaleString('en-US')}</span> م²` : html`دائرة: <span class="num">${l.lat.toFixed(6)}, ${l.lng.toFixed(6)}</span> • نصف قطر <span class="num">${l.radius_m}</span>م`}</div></div>
      <div style="display:flex;gap:6px">${mapsLink(l.lat, l.lng)}<button class="btn sm" data-loc="${l.id}">${icon('edit', 'sm')} تعديل</button></div></div>
      <div class="gf-preview" style="margin-top:10px" data-preview="${l.id}" dir="ltr"></div></div>`) : html`<div class="err-box">لم يُحدد موقع الصالون بعد — لن يتمكن الموظفون من تسجيل الحضور حتى تضيفه.</div>`}
    <button class="btn ${d.locations.length ? '' : 'primary'}" style="margin-top:10px" data-new-loc>${icon('mapPin', 'sm')} إضافة موقع/فرع</button>

    <h3 class="section-title">قراءة الفواتير آلياً (AI)</h3>
    <div class="card">${d.ocr?.provider === 'anthropic' ? html`
        <div><span class="badge green">${icon('checkCircle', 'sm')} مفعّلة</span> <span class="muted" style="font-size:13px">عبر Claude — المفتاح محفوظ كسرّ في Cloudflare ولا يظهر في التطبيق</span></div>
        ${d.ocr.health ? html`<div class="muted" style="font-size:13px;margin-top:8px">آخر فحص: ${d.ocr.health.ok ? html`<b class="ok-t">ناجح</b> (قرأ ${d.ocr.health.total} ر.س في ${Math.round((d.ocr.health.duration_ms || 0) / 100) / 10} ث)` : html`<b class="bad-t">فشل</b> ${d.ocr.health.error || d.ocr.health.status}`} • ${new Date(d.ocr.health.at).toLocaleString('ar-SA-u-nu-latn')}</div>` : ''}
        <button class="btn sm" type="button" data-ocr-test style="margin-top:10px">${icon('refresh', 'sm')} اختبار القراءة الآن</button>`
      : html`<div><span class="badge amber">غير مفعّلة</span></div>
        <p class="muted" style="font-size:13px;line-height:1.9;margin:8px 0 0">يسجّل الحلاقون الفواتير بإدخال المبلغ يدوياً حتى يتم التفعيل. للتفعيل أضف مفتاح Anthropic كسرّ باسم <b class="ltr">ANTHROPIC_API_KEY</b> في Cloudflare: Workers &amp; Pages ← mr-vibe-salon ← Settings ← Variables and Secrets.</p>`}</div>

    <form id="st">
    <h3 class="section-title">بيانات الصالون</h3>
    <div class="card form-grid two">
      ${field('اسم الصالون', inp('salon_name', s.salon_name, { req: true }))}${field('الاسم العربي', inp('salon_name_ar', s.salon_name_ar, { req: true }))}
      ${field('الجوال', inp('salon_phone', s.salon_phone, { attrs: 'dir="ltr"' }))}${field('العنوان', inp('salon_address', s.salon_address))}
      ${field('الرقم الضريبي', inp('salon_tax_no', s.salon_tax_no, { attrs: 'dir="ltr"' }))}${field('تذييل تقارير PDF', inp('report_footer', s.report_footer))}</div>
    <h3 class="section-title">الفواتير والحسابات</h3>
    <div class="card form-grid two">
      ${field('متى تدخل الفاتورة في الحساب المالي؟', sel('invoice_count_mode', { on_create: 'عند التسجيل (إلا المرفوضة)', on_approve: 'بعد الاعتماد فقط' }, s.invoice_count_mode))}
      ${field('حالة الفاتورة عند التسجيل', sel('invoice_initial_status', { registered: 'مسجلة', under_review: 'قيد المراجعة' }, s.invoice_initial_status))}
      ${field('النسبة الافتراضية للحلاق الجديد %', inp('default_barber_rate', s.default_barber_rate, { type: 'number', min: 0 }))}</div>
    <h3 class="section-title">الحضور والدوام</h3>
    <div class="card form-grid two">
      ${field('فترة السماح الافتراضية (دقائق)', inp('default_grace_minutes', s.default_grace_minutes, { type: 'number', min: 0 }))}
      ${field('السماح بالحضور قبل الدوام بـ (دقائق)', inp('early_checkin_minutes', s.early_checkin_minutes, { type: 'number', min: 0 }))}
      ${field('أقصى دقة GPS مقبولة (متر)', inp('max_gps_accuracy_m', s.max_gps_accuracy_m, { type: 'number', min: 10 }))}
      ${field('أقصى عمر للموقع (ثانية)', inp('max_location_age_sec', s.max_location_age_sec, { type: 'number', min: 10 }))}
      ${field('تنبيه إذا كان موقع الشبكة أبعد من (كم)', inp('ip_distance_flag_km', s.ip_distance_flag_km, { type: 'number', min: 10 }))}
      ${field('بداية يوم العمل (ساعة)', inp('day_start_hour', s.day_start_hour, { type: 'number', min: 0 }))}
      <div class="hint full">بداية يوم العمل: أي عملية قبل هذه الساعة (مثلاً 2 صباحاً) تُحسب لليوم السابق — مناسب للدوامات الممتدة بعد منتصف الليل.</div></div>
    <h3 class="section-title">الجلسات</h3>
    <div class="card form-grid two">${field('مدة الجلسة (ساعات)', inp('session_hours', s.session_hours, { type: 'number', min: 1 }))}${field('مدة «تذكرني» (أيام)', inp('remember_days', s.remember_days, { type: 'number', min: 1 }))}</div>
    <button class="btn primary lg" style="margin-top:14px" type="submit">${icon('save')} حفظ الإعدادات</button>
    </form>
    <div class="hint" style="margin-top:14px">تخزين الصور والملفات: <b>${d.storage === 'r2' ? 'Cloudflare R2 (خاص)' : 'قاعدة البيانات D1 (خاص)'}</b> — الملفات لا تُعرض إلا لأصحاب الصلاحية عبر الخادم.
      <div data-storage style="margin-top:6px"></div></div>`);
  get('/api/storage/status').then((st) => {
    const box = view.querySelector('[data-storage]'); if (!box) return;
    const sum = (k) => st.items.filter((x) => x.storage === k).reduce((a, x) => ({ n: a.n + x.n, b: a.b + x.bytes }), { n: 0, b: 0 });
    const r2 = sum('r2'), d1 = sum('d1'), mb = (b) => (b / 1048576).toFixed(1);
    box.innerHTML = `R2: <b class="num">${r2.n}</b> ملف (<span class="num">${mb(r2.b)}</span> MB)` + (d1.n ? ` • داخل قاعدة البيانات: <b class="num">${d1.n}</b> ملف (<span class="num">${mb(d1.b)}</span> MB)` : '');
    if (d1.n && st.backend === 'r2') {
      const btn = document.createElement('button'); btn.className = 'btn sm'; btn.style.marginTop = '8px'; btn.textContent = 'نقل الملفات القديمة إلى R2';
      btn.onclick = async () => { btn.disabled = true; try { let r; do { r = await post('/api/storage/migrate', {}); btn.textContent = `تم نقل… المتبقي ${r.remaining}`; } while (r.moved && r.remaining); toast('اكتمل النقل إلى R2'); refresh(); } catch (e) { toast(e.message, 'err'); btn.disabled = false; } };
      box.appendChild(document.createElement('br')); box.appendChild(btn);
    }
  }).catch(() => {});

  view.querySelector('[data-ocr-test]')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true; e.currentTarget.textContent = 'جارٍ الاختبار…';
    try { const r = await post('/api/ocr/selftest'); toast(r.health?.ok ? `نجح الاختبار — قرأ ${r.health.total} ر.س` : `فشل الاختبار: ${r.health?.error || r.health?.status}`, r.health?.ok ? 'ok' : 'err'); refresh(); }
    catch (err) { toast(err.message, 'err'); refresh(); }
  });
  view.querySelector('#st').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target); const b = {};
    for (const [k, v] of f.entries()) b[k] = v;
    try { await put('/api/settings', b); toast('تم حفظ الإعدادات'); } catch (err) { toast(err.message, 'err'); }
  });
  let editor = null;
  const locForm = (l) => formSheet({
    title: l ? 'تعديل نطاق الصالون' : 'إضافة موقع الصالون', submit: 'حفظ النطاق', wide: true,
    body: html`${field('الاسم', inp('name', l?.name || 'الفرع الرئيسي', { req: true }))}
      <div class="field"><span>طريقة تحديد النطاق</span><div class="chips" data-shape>
        <button type="button" class="chip" data-v="polygon">${icon('layers', 'sm')} منطقة مرسومة على الخريطة (مستطيل)</button>
        <button type="button" class="chip" data-v="circle">${icon('mapPin', 'sm')} دائرة حول نقطة</button></div></div>
      <div data-poly>${editorMarkup()}
        <div class="hint" style="margin-top:8px">يُسمح للحلاق بتسجيل الحضور والانصراف فقط إذا كان موقعه داخل هذه المنطقة. ارسمها لتغطي الصالون مع هامش بسيط (5–10 م) لأن دقة GPS داخل المباني قد تكون 10–30 م.</div></div>
      <div data-circle>
        <div class="form-grid two">${field('خط العرض (Latitude)', inp('lat', l?.lat, { type: 'number', step: 'any', attrs: 'dir="ltr"' }))}${field('خط الطول (Longitude)', inp('lng', l?.lng, { type: 'number', step: 'any', attrs: 'dir="ltr"' }))}</div>
        <button class="btn block" type="button" data-here style="margin-top:8px">${icon('navigation', 'sm')} استخدم موقعي الحالي (وأنا داخل الصالون)</button>
        ${field('أو الصق رابط Google Maps', inp('gm', '', { ph: 'https://maps.google.com/...@24.71,46.67', attrs: 'dir="ltr"' }))}
        ${field('نطاق السماح بالمتر', inp('radius_m', l?.radius_m ?? 100, { type: 'number', min: 10 }))}
        <div class="hint">نطاق 50–100 متر مناسب لمعظم الصالونات. دقة GPS داخل المباني قد تكون 20–50 متراً.</div></div>
      ${l ? html`<label class="check"><input type="checkbox" name="active" ${l.active ? 'checked' : ''}> فعّال</label>` : ''}`,
    onMount: (el) => {
      let shape = l ? (l.shape === 'polygon' ? 'polygon' : 'circle') : 'polygon';
      const setShape = (v) => {
        shape = v;
        el.querySelectorAll('[data-shape] .chip').forEach((c) => c.classList.toggle('active', c.dataset.v === v));
        el.querySelector('[data-poly]').classList.toggle('hidden', v !== 'polygon');
        el.querySelector('[data-circle]').classList.toggle('hidden', v !== 'circle');
        el.querySelectorAll('[data-circle] input').forEach((i) => { i.disabled = v !== 'circle'; });
        el.dataset.shape = v;
        if (v === 'polygon') setTimeout(() => editor?.refresh(), 50);
      };
      el.querySelectorAll('[data-shape] .chip').forEach((c) => c.addEventListener('click', () => setShape(c.dataset.v)));
      setShape(shape);
      const poly = l?.shape === 'polygon' ? JSON.parse(l.polygon_json) : null;
      mountEditor(el, { polygon: poly, center: l ? [l.lat, l.lng] : null }).then((ed) => { editor = ed; }).catch((e) => toast(e.message, 'err'));
      el.querySelector('[data-here]').addEventListener('click', async (ev) => {
        ev.currentTarget.disabled = true;
        const f = await gpsFix(); ev.currentTarget.disabled = false;
        if (f.geo_error) return toast(f.geo_error, 'err');
        el.querySelector('[name=lat]').value = f.lat.toFixed(7); el.querySelector('[name=lng]').value = f.lng.toFixed(7);
        toast(`تم تحديد الموقع (دقة ${Math.round(f.accuracy)}م)`);
      });
      el.querySelector('[name=gm]').addEventListener('input', (ev) => {
        const m = ev.target.value.match(/@?(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) || ev.target.value.match(/q=(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
        if (m) { el.querySelector('[name=lat]').value = m[1]; el.querySelector('[name=lng]').value = m[2]; }
      });
    },
    onSubmit: async (b, el) => {
      delete b.gm;
      if (el.dataset.shape === 'polygon') {
        const poly = editor?.getPolygon();
        if (!poly) throw new Error('ارسم نطاق الصالون على الخريطة أولاً');
        const err = polygonError(poly); if (err) throw new Error(err);
        Object.assign(b, { shape: 'polygon', polygon: poly });
      } else {
        if (!(b.lat !== '' && b.lng !== '' && b.radius_m)) throw new Error('أدخل الإحداثيات ونطاق السماح');
        b.shape = 'circle';
      }
      if (l) await put(`/api/locations/${l.id}`, b); else await post('/api/locations', b);
      toast('تم حفظ نطاق الصالون — يُطبق فوراً على حضور وانصراف جميع الحلاقين'); refresh();
    },
  }).finally(() => { editor?.destroy(); editor = null; });
  // read-only maps of the saved zones
  d.locations.forEach((l) => { const elp = view.querySelector(`[data-preview="${l.id}"]`); if (elp) previewMap(elp, l).catch(() => { elp.textContent = 'تعذر تحميل الخريطة'; }); });
  view.querySelector('[data-new-loc]').addEventListener('click', () => locForm(null));
  view.querySelectorAll('[data-loc]').forEach((b) => b.addEventListener('click', () => locForm(d.locations.find((l) => l.id === b.dataset.loc))));
}
