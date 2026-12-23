import { html, mount, icon, money, n, pageHead, empty } from '../ui.js';
import { get } from '../api.js';
import { can } from '../app.js';
export async function render(el, { query }) {
  const { groups } = await get('/api/alerts');
  mount(el, html`${pageHead('التنبيهات', 'تُحسب الآن من بيانات النظام', can('settings.manage') ? html`<a class="btn sm" href="#/settings?tab=alerts">${icon('settings', 'sm')} المدد</a>` : '')}${groups.length ? groups.map((g) => html`<details class="card fold" ${g.type === query.type || groups.length < 4 ? 'open' : ''}><summary><span class="grow">${g.title}</span>${g.amount ? html`<span class="muted" style="font-weight:500">${money(g.amount)}</span>` : ''}<span class="badge gold num">${n(g.count)}</span></summary><div class="list flat">${g.items.map((i) => html`<a class="row" href="${i.link}"><div class="grow"><div class="t">${i.name}</div><div class="d">${i.detail}</div></div>${i.amount ? html`<span class="amt">${money(i.amount)}</span>` : icon('chevL', 'sm')}</a>`)}</div>${g.count > g.items.length ? html`<p class="muted" style="margin-top:8px">يظهر أول ${g.items.length} من ${n(g.count)}</p>` : ''}</details>`) : html`<div class="card">${empty('لا يوجد ما يحتاج متابعة الآن', 'checkCircle')}</div>`}`);
}
