import { html, mount, $, icon, n, pageHead, avatar, badge, field, inp, sel, ta, toast, formSheet, dateTime } from '../ui.js';
import { get, post } from '../api.js';
import { can, go } from '../app.js';

export async function render(el) {
  const { items } = await get('/api/employees');
  mount(el, html`${pageHead('الموظفون', `${n(items.filter((u) => u.active).length)} حساب نشط`, html`${can('employees.permissions') ? html`<a class="btn" href="#/roles">${icon('shield', 'sm')} الأدوار والصلاحيات</a>` : ''}${can('employees.create') ? html`<button class="btn primary" data-new>${icon('plus', 'sm')} موظف جديد</button>` : ''}`)}
    <div class="list two">${items.map((u) => html`<a class="row" href="#/employees/${u.id}">${avatar(u)}<div class="grow"><div class="t">${u.full_name}</div><div class="d">${u.role_name}${u.full_access && !u.is_full ? ' • صلاحية كاملة' : ''} • ${n(u.salons)} صالون</div><div class="d">${u.last_login_at ? `آخر دخول ${dateTime(u.last_login_at)}` : 'لم يدخل بعد'}</div></div>${u.active ? '' : badge('red', 'موقوف')}</a>`)}</div>`);
  $('[data-new]', el)?.addEventListener('click', async () => {
    const { items: roles } = await get('/api/roles'); const id = await formSheet({ title: 'موظف جديد', submit: 'إنشاء الحساب', body: html`${field('الاسم الكامل', inp('full_name', '', { req: true }))}<div class="form-2">${field('اسم المستخدم', inp('username', '', { req: true, ph: 'sara', attrs: 'dir="ltr" autocapitalize="none" autocomplete="off"' }))}${field('الجوال', inp('phone', '', { type: 'tel', attrs: 'dir="ltr"' }))}</div>${field('الدور الوظيفي', sel('role_id', roles.map((r) => ({ v: r.id, l: r.name })), 'role_sales', { req: true }))}<label class="field"><span>كلمة مرور مؤقتة</span>${inp('password', '', { type: 'password', req: true, attrs: 'dir="ltr" autocomplete="new-password" minlength="8"' })}<small>8 أحرف على الأقل، حروف وأرقام. سيُطلب منه تغييرها عند أول دخول.</small></label>${field('ملاحظات', ta('notes', '', '', 2))}`, onSubmit: async (b) => (await post('/api/employees', b)).id });
    if (id) { toast('تم إنشاء الحساب'); go(`#/employees/${id}`); }
  });
}
