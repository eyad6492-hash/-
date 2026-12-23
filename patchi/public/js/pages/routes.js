import { html, mount, $, $$, icon, pageHead, empty, chips, bindChips, dayLabel, avatar, progress, n } from '../ui.js';
import { get, qs } from '../api.js';
import { can, state } from '../app.js';
import { addDays } from '../shared.js';
import { routeMap } from '../map.js';
import { staffSelect } from './common.js';

export const km = (m) => (m ? `${n(Math.round(m / 100) / 10)} كم` : '');
export const mins = (s) => (s == null ? '' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} دقيقة` : `${Math.floor(s / 3600)} س ${Math.round((s % 3600) / 60)} د`);
export async function render(el) {
  const team = can('routes.manage'); let when = 'today', user = ''; const staff = team ? await staffSelect('user_id', '') : '';
  mount(el, html`${pageHead(team ? 'خطط الزيارات والمسارات' : 'مساراتي', '', html`<a class="btn primary" href="#/routes/new">${icon('plus', 'sm')} مسار جديد</a>`)}${chips('when', { today: 'اليوم', next: 'القادمة', past: 'السابقة' }, when)}${staff}<div data-list class="stack"></div>`);
  const load = async () => {
    const t = state.today, r = { today: { from: t, to: t }, next: { from: addDays(t, 1) }, past: { from: addDays(t, -60), to: addDays(t, -1) } }[when]; const { items } = await get('/api/plans' + qs({ ...r, user_id: user })); if (when === 'next') items.reverse(); const box = $('[data-list]', el);
    mount(box, items.length ? items.map((p, i) => html`<div class="card"><div class="rowx">${avatar(p)}<div class="grow"><a class="b" href="#/routes/${p.id}">${p.name}</a><div class="muted"><small>${p.employee || 'غير مسندة'} • ${dayLabel(p.plan_date)}${p.distance_m ? ` • ${p.metric === 'straight' ? 'تقريباً ' : ''}${km(p.distance_m)}` : ''}${p.duration_s ? ` • ${mins(p.duration_s)}` : ''}</small></div></div><a class="btn sm" href="#/routes/${p.id}">فتح</a></div><div class="rowx between" style="margin:12px 0 6px"><small>تمت زيارة <b class="num">${p.done}</b> من <b class="num">${p.stops}</b></small><small class="muted">المتبقي ${p.remaining}</small></div>${progress(p.stops ? (p.done / p.stops) * 100 : 0)}${when === 'today' && p.stop_list.some((s) => s.lat != null) ? html`<details class="tv" data-map="${i}"><summary>المسار على الخريطة</summary><div class="map" style="margin-top:8px"></div></details>` : ''}</div>`) : html`<div class="card">${empty(when === 'today' ? 'لا توجد خطة زيارات لليوم' : 'لا توجد خطط', 'route')}</div>`);
    $$('[data-map]', box).forEach((d) => d.addEventListener('toggle', async () => { if (!d.open || d.dataset.on) return; d.dataset.on = 1; const p = items[d.dataset.map]; try { (await routeMap($('.map', d)))(null, p.stop_list); } catch (e) { $('.map', d).textContent = e.message; } }));
  };
  bindChips(el, 'when', (v) => { when = v; load(); }); $('[name=user_id]', el)?.addEventListener('change', (e) => { user = e.target.value; load(); }); return load();
}
