import { html, mount, $, icon, money, n, badge, pageHead, pagedList, empty, chips, bindChips, debounce } from '../ui.js';
import { get, qs } from '../api.js';
import { can } from '../app.js';

export const CTYPE = { business: 'مؤسسة', individual: 'فرد' };
const F = { '': 'الكل', business: 'مؤسسات وشركات', individual: 'أفراد', branches: 'لها عدة فروع', unlinked: 'بدون صالون' };
export async function render(el, { query }) {
  const f = { q: '', type: query.type in F ? query.type : '' };
  mount(el, html`${pageHead('العملاء والمؤسسات', html`<span data-count></span>`, can('accounting.manage') ? html`<a class="btn" href="#/accounting">${icon('cloud', 'sm')} الربط مع Zoho</a>` : '')}<div class="search">${icon('search', 'sm')}<input data-q placeholder="الاسم، المؤسسة، الجوال، الرقم الضريبي"></div>${chips('type', F, f.type)}<div data-list></div>`);
  const load = () => pagedList($('[data-list]', el), (page) => get('/api/customers' + qs({ ...f, page })).then((r) => { $('[data-count]', el).textContent = `${n(r.total)} عميل من Zoho`; return r; }), (c) => html`<a class="row" href="#/customers/${c.id}"><span class="ic-box">${icon(c.type === 'individual' ? 'user' : 'store')}</span><div class="grow"><div class="t">${c.name}</div><div class="d">${[c.company_name !== c.name && c.company_name, c.city, c.contact_name].filter(Boolean).join(' • ') || CTYPE[c.type]}</div><div class="d">${c.salons.length > 1 ? `${n(c.salons.length)} صوالين` : c.salons[0] ? c.salons[0].name === c.name ? 'مرتبط بصالون واحد' : `مرتبط بـ «${c.salons[0].name}»` : 'غير مرتبط بصالون'}</div></div><div class="end">${c.open > 0 ? html`<span class="amt bad-t">${money(c.open)}</span><span class="d">متبقي</span>` : ''}${c.status === 'inactive' ? badge('', 'غير نشط') : ''}</div></a>`, html`<div class="card">${empty(f.q || f.type ? 'لا توجد نتيجة' : 'لم يُستورد أي عميل من Zoho بعد', 'users')}</div>`, 'two');
  $('[data-q]', el).addEventListener('input', debounce(() => { f.q = $('[data-q]', el).value; load(); }, 300)); bindChips(el, 'type', (v) => { f.type = v; load(); }); return load();
}
