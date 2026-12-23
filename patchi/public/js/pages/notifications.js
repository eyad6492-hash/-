import { html, mount, $, icon, pageHead, empty, dateTime } from '../ui.js';
import { get, post } from '../api.js';
import { setUnread } from '../app.js';
export async function render(el) {
  const { items } = await get('/api/notifications'); const un = items.filter((x) => !x.read_at).length;
  mount(el, html`${pageHead('الإشعارات', '', un ? html`<button class="btn sm" data-all>${icon('check', 'sm')} تعليم الكل كمقروء</button>` : '')}${items.length ? html`<div class="list">${items.map((x) => html`<a class="row" href="${x.link || '#/notifications'}" data-id="${x.id}"><span class="ic-box">${icon('bell', 'sm')}</span><div class="grow"><div class="t" style="${x.read_at ? 'font-weight:400' : ''}">${x.title}</div>${x.body ? html`<div class="d">${x.body}</div>` : ''}<div class="d">${dateTime(x.created_at)}</div></div>${x.read_at ? '' : html`<span class="badge gold">جديد</span>`}</a>`)}</div>` : html`<div class="card">${empty('لا توجد إشعارات', 'bell')}</div>`}`);
  setUnread(un); $('[data-all]', el)?.addEventListener('click', async () => { await post('/api/notifications/read'); render(el); }); el.querySelectorAll('[data-id]').forEach((a) => a.addEventListener('click', () => { post('/api/notifications/read', { id: a.dataset.id }).catch(() => {}); }));
}
