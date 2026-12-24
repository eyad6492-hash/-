import { html, mount, $, icon, avatar, field, inp, toast, formSheet } from '../ui.js';
import { post } from '../api.js';
import { state, menuList, bindMenu } from '../app.js';
const LOOKS = [['light', 'sun', 'فاتح'], ['dark', 'moon', 'ليلي'], ['auto', 'phoneApp', 'حسب الجهاز']];
export async function render(el) {
  const u = state.user; const ios = /iPhone|iPad/.test(navigator.userAgent), app = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  mount(el, html`<div class="card"><div class="rowx">${avatar(u, 'big')}<div class="grow"><h2 style="font-size:20px">${u.full_name}</h2><div class="muted">${u.role_name}</div></div></div><div class="rowx wrap" style="margin-top:14px"><a class="btn sm" href="#/employees/${u.id}">${icon('user', 'sm')} بياناتي وأدائي</a><button class="btn sm" data-pw>${icon('key', 'sm')} تغيير كلمة المرور</button></div></div>
    ${app ? '' : html`<div class="card"><h3>إضافة الموقع كتطبيق</h3><p class="muted" data-hint>${ios ? 'في Safari اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».' : 'من قائمة المتصفح اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».'}</p>${state.installEvt ? html`<button class="btn sm" data-inst style="margin-top:10px">${icon('phoneApp', 'sm')} تثبيت الآن</button>` : ''}</div>`}<div class="card"><h3>المظهر</h3><div class="chips wrap">${LOOKS.map(([v, ic, l]) => html`<button class="chip" data-look="${v}">${icon(ic, 'sm')} ${l}</button>`)}</div></div><div class="card"><h3>الأقسام</h3>${menuList()}</div>`);
  const mark = () => { if (!el.isConnected) return removeEventListener('themechange', mark); el.querySelectorAll('[data-look]').forEach((b) => { const on = b.dataset.look === window.appTheme.choice; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); }); };
  el.querySelectorAll('[data-look]').forEach((b) => b.addEventListener('click', () => window.appTheme.set(b.dataset.look))); addEventListener('themechange', mark); mark();
  bindMenu(el); $('[data-inst]', el)?.addEventListener('click', () => state.installEvt?.prompt());
  $('[data-pw]', el).addEventListener('click', async () => { if (await formSheet({ title: 'تغيير كلمة المرور', body: html`${field('الحالية', inp('current', '', { type: 'password', req: true, attrs: 'dir="ltr" autocomplete="current-password"' }))}${field('الجديدة', inp('next', '', { type: 'password', req: true, attrs: 'dir="ltr" autocomplete="new-password"' }))}<p class="muted">8 أحرف على الأقل، حروف وأرقام. تخرج الأجهزة الأخرى تلقائياً.</p>`, onSubmit: (b) => post('/api/auth/password', b) })) toast('تم تغيير كلمة المرور'); });
}
