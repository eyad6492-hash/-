import { html, mount, icon, $, money, n, badge, pageHead, pagedList, empty, chips, bindChips, debounce, formSheet, field, inp, sel, ta, toast, confirmBox, dateShort, sheet } from '../ui.js';
import { get, post, put, qs, lookups } from '../api.js';
import { can, go, state } from '../app.js';
import { SALON_STATUS, mapsPoint } from '../shared.js';
import { pickPoint, resolveLink } from '../map.js';
import { photosField } from '../media.js';
import { staffSelect } from './common.js';

/** Add / edit form. Resolves with the salon id when saved. */
export async function salonForm(s = null) {
  const staff = can('salons.view_all') ? await lookups.staff() : null, { cities } = await lookups.salons(); let pt = s?.lat != null ? { lat: s.lat, lng: s.lng } : null; const photos = photosField({ labels: ['salon'], title: 'صور الصالون', max: 6 }); let photoIds = null;
  return formSheet({
    title: s ? 'تعديل الصالون' : 'صالون جديد', submit: 'حفظ',
    body: html`${field('اسم الصالون', inp('name', s?.name, { req: true }))}<div class="form-2">${field('اسم المؤسسة', inp('company_name', s?.company_name))}${field('اسم المسؤول', inp('contact_name', s?.contact_name))}${field('رقم الجوال', inp('phone', s?.phone, { type: 'tel', attrs: 'dir="ltr" autocomplete="off"' }))}${field('المدينة', html`${inp('city', s?.city, { attrs: 'list="cities"' })}<datalist id="cities">${cities.map((c) => html`<option value="${c}">`)}</datalist>`)}${field('الحي', inp('district', s?.district))}</div>${field('العنوان', inp('address', s?.address))}<div class="form-2">${field('البريد الإلكتروني', inp('email', s?.email, { type: 'email', attrs: 'dir="ltr"' }))}${field('الرقم الضريبي', inp('tax_no', s?.tax_no, { attrs: 'dir="ltr" inputmode="numeric"' }))}</div>
      <div class="field"><span>الموقع</span><button type="button" class="pick" data-loc>${icon('mapPin')}<span class="grow" data-loct></span></button></div>${field('رابط Google Maps', inp('maps_url', s?.maps_url, { attrs: 'dir="ltr" inputmode="url"', ph: 'https://maps.app.goo.gl/...' }))}
      <div class="form-2">${staff ? field('الموظف المسؤول', sel('assigned_to', staff.filter((u) => u.active || u.id === s?.assigned_to).map((u) => ({ v: u.id, l: u.full_name })), s ? s.assigned_to : '', { empty: 'بدون' })) : ''}${field('الحالة', sel('status', SALON_STATUS, s?.status || 'active'))}${field('تاريخ التسجيل', inp('registered_on', s?.registered_on || state.today, { type: 'date' }))}</div>${field('ملاحظات', ta('notes', s?.notes))}${can('photos.upload') ? photos.markup : ''}`,
    onMount: (el, close, form) => {
      if (can('photos.upload')) photos.bind(el); const show = () => { $('[data-loct]', el).innerHTML = pt ? `<span class="num">${pt.lat}, ${pt.lng}</span>` : '<span class="muted">حدد على الخريطة أو بالـ GPS</span>'; }; show();
      $('[data-loc]', el).addEventListener('click', async () => { const p = await pickPoint({ value: pt }); if (p) { pt = p; show(); if (!form.maps_url.value) form.maps_url.value = mapsPoint(p.lat, p.lng); } });
      form.maps_url.addEventListener('change', async () => { const v = form.maps_url.value.trim(); if (!v) return; try { const p = await resolveLink(v); pt = { lat: p.lat, lng: p.lng }; show(); if (p.name && !form.name.value) form.name.value = p.name; toast('تم تحديد الموقع من الرابط'); } catch (e) { toast(e.message, 'err'); } });
    },
    onSubmit: async (b) => {
      Object.assign(b, { lat: pt?.lat ?? null, lng: pt?.lng ?? null }); if (photos.count()) photoIds ||= (await photos.upload()).map((x) => x.file_id); if (photoIds) b.photos = photoIds; const send = (x) => (s ? put(`/api/salons/${s.id}`, x) : post('/api/salons', x));
      try { const r = await send(b); toast('تم حفظ الصالون'); return r.id || s.id; } catch (e) { if (e.code !== 'possible_duplicate' || !(await confirmBox(`${e.message}\nهل هو صالون مختلف وتريد حفظه؟`, { ok: 'نعم، احفظه', title: 'صالون مشابه' }))) { if (e.code === 'possible_duplicate') return false; throw e; } const r = await send({ ...b, allow_duplicate: true }); toast('تم حفظ الصالون'); return r.id || s.id; }
    },
  });
}
const FILTERS = { '': 'الكل', debt: 'عليها مديونية', not_visited: 'لم تتم زيارتها', not_bought: 'لم تشترِ', no_location: 'بدون موقع', zoho: 'مرتبطة بـ Zoho', not_zoho: 'غير مرتبطة بـ Zoho' };
export async function render(el, { query }) {
  const f = { q: query.q || '', filter: query.filter || '', city: query.city || '', user_id: query.user_id || '', status: '', sort: 'name' }; const { cities } = await lookups.salons(); const flt = Object.fromEntries(Object.entries(FILTERS).filter(([k]) => k !== 'debt' || can('debts.view')));
  mount(el, html`${pageHead('الصوالين', html`<span data-count></span>`, can('salons.create') ? html`<button class="btn primary" data-new>${icon('plus', 'sm')} صالون جديد</button>` : '')}
    <div class="rowx"><div class="search">${icon('search', 'sm')}<input data-q value="${f.q}" placeholder="اسم الصالون، الجوال، المدينة، الموظف"></div><button class="icon-btn" style="width:48px;height:48px" data-more aria-label="فلاتر">${icon('filter')}</button></div>${chips('filter', flt, f.filter)}<div data-list></div>`);
  const load = () => pagedList($('[data-list]', el), (page) => get('/api/salons' + qs({ ...f, page })).then((r) => { $('[data-count]', el).textContent = `${n(r.total)} صالون`; return r; }), (s) => html`<a class="row" href="#/salons/${s.id}"><span class="ic-box">${icon('store')}</span><div class="grow"><div class="t">${s.name}</div><div class="d">${[s.city, s.district].filter(Boolean).join('، ') || 'بدون مدينة'}${s.employee ? ` • ${s.employee}` : ''}</div><div class="d">آخر زيارة ${s.last_visit ? dateShort(s.last_visit) : 'لا توجد'} • آخر شراء ${s.last_purchase ? dateShort(s.last_purchase) : 'لا يوجد'}</div></div><div class="end">${s.balance > 0 ? html`<span class="amt bad-t">${money(s.balance)}</span><span class="d">متبقي</span>` : s.balance < 0 ? html`<span class="amt ok-t">${money(-s.balance)}</span><span class="d">رصيد له</span>` : ''}${s.status !== 'active' ? badge(s.status, SALON_STATUS[s.status]) : ''}</div></a>`, html`<div class="card">${empty(f.q || f.filter || f.city || f.user_id ? 'لا توجد صوالين مطابقة' : 'لا توجد صوالين بعد', 'store')}</div>`, 'two');
  $('[data-q]', el).addEventListener('input', debounce((e) => { f.q = $('[data-q]', el).value; load(); }, 300)); bindChips(el, 'filter', (v) => { f.filter = v; load(); });
  $('[data-more]', el).addEventListener('click', async () => {
    const staff = await staffSelect('user_id', f.user_id, { none: true });
    const r = await sheet({ title: 'فلاتر وترتيب', body: html`<form class="form-grid">${field('المدينة', sel('city', cities, f.city, { empty: 'كل المدن' }))}${staff}${field('الحالة', sel('status', SALON_STATUS, f.status, { empty: 'كل الحالات' }))}${field('الترتيب', sel('sort', { name: 'الاسم', recent: 'الأحدث إضافة', ...(can('sales.view') ? { sales: 'الأعلى مبيعات' } : {}), ...(can('debts.view') ? { debt: 'الأعلى مديونية' } : {}) }, f.sort))}</form>`, foot: html`<button class="btn primary" data-ok>تطبيق</button><button class="btn ghost" data-clear>مسح الفلاتر</button>`, onMount: (s, close) => { $('[data-ok]', s).addEventListener('click', () => close(Object.fromEntries(new FormData($('form', s))))); $('[data-clear]', s).addEventListener('click', () => close({ city: '', user_id: '', status: '', sort: 'name' })); } }); if (r) { Object.assign(f, r); load(); }
  });
  const create = async () => { const id = await salonForm(); if (id) go(`#/salons/${id}`); }; $('[data-new]', el)?.addEventListener('click', create); await load(); if (query.new && can('salons.create')) { history.replaceState(null, '', '#/salons'); create(); }
}
