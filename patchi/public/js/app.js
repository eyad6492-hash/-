import { html, icon, $, $$, mount, toast, sheet, setCurrency, avatar } from './ui.js';
import { get, post, setUnauthorizedHandler, clearAll } from './api.js';

export const state = { user: null, perms: new Set(), company: {}, today: null, unread: 0, installEvt: null };
export const can = (p) => state.perms.has(p);
export const canAny = (...p) => p.some((x) => state.perms.has(x));
const isManager = () => can('dashboard.view');
const APP = 'مؤسسة التجارة الراقية';
const root = $('#app');

// ---------------- Pages: path, module, permissions (any of), title ----------------
const SALONS = ['salons.view_all', 'salons.view_own'], VISITS = ['visits.view', 'visits.create'], ROUTES_P = ['routes.view', 'routes.manage'];
const PAGES = [
  ['/home', 'home', null, 'الرئيسية'], ['/my-day', 'my-day', null, 'يومي'],
  ['/salons', 'salons', SALONS, 'الصوالين'], ['/salons/:id', 'salon', SALONS, 'ملف الصالون'],
  ['/invoices', 'invoices', ['sales.view', 'invoices.view'], 'المبيعات والفواتير'], ['/invoices/:id', 'invoice', ['sales.view', 'invoices.view'], 'الفاتورة'], ['/sales/new', 'sale-new', ['sales.create'], 'عملية بيع'],
  ['/payments', 'payments', ['payments.view'], 'التحصيلات'], ['/payments/new', 'payment-new', ['payments.create'], 'تسجيل تحصيل'],
  ['/visits', 'visits', VISITS, 'الزيارات'], ['/visits/new', 'visit-new', ['visits.create'], 'زيارة جديدة'], ['/visits/:id', 'visit', VISITS, 'الزيارة'],
  ['/routes', 'routes', ROUTES_P, 'المسارات'], ['/routes/new', 'route-edit', ROUTES_P, 'مسار جديد'], ['/routes/:id', 'route', ROUTES_P, 'خطة الزيارات'], ['/routes/:id/edit', 'route-edit', ROUTES_P, 'تعديل المسار'],
  ['/targets', 'targets', null, 'الأهداف'], ['/performance', 'performance', null, 'الأداء'], ['/reports', 'reports', ['reports.view'], 'التقارير'], ['/alerts', 'alerts', null, 'التنبيهات'],
  ['/products', 'products', null, 'المنتجات'], ['/employees', 'employees', ['employees.view', 'employees.manage', 'employees.create', 'employees.permissions'], 'الموظفون'], ['/employees/:id', 'employee', null, 'ملف الموظف'], ['/roles', 'roles', ['employees.permissions'], 'الأدوار والصلاحيات'],
  ['/accounting', 'accounting', ['accounting.manage'], 'الربط مع Zoho'], ['/zoho-review', 'zoho-review', ['accounting.manage'], 'مراجعة بيانات Zoho'], ['/customers', 'customers', ['salons.view_all'], 'العملاء والمؤسسات'], ['/customers/:id', 'customer', ['salons.view_all'], 'ملف العميل'], ['/import', 'import', ['import.manage'], 'استيراد البيانات'], ['/audit', 'audit', ['audit.view'], 'سجل النشاطات'], ['/settings', 'settings', ['settings.manage'], 'الإعدادات'],
  ['/notifications', 'notifications', null, 'الإشعارات'], ['/account', 'account', null, 'حسابي'],
].map(([p, mod, perm, title]) => { const names = []; const re = new RegExp('^' + p.replace(/:[a-z]+/g, (m) => { names.push(m.slice(1)); return '([^/]+)'; }) + '$'); return { p, mod, perm, title, re, names }; }).sort((a, b) => a.names.length - b.names.length);

export function parseHash() { const [path, q] = (location.hash.replace(/^#/, '') || '/').split('?'); return { path: path || '/', query: Object.fromEntries(new URLSearchParams(q || '')) }; }
export function go(hash, { replace = false } = {}) { if (location.hash === hash) render(); else if (replace) location.replace(hash); else location.hash = hash; }
export const refresh = () => render();

// ---------------- Menus: built from what the user may open ----------------
export function menu() {
  const m = [['/home', 'home', 'الرئيسية'], ...(isManager() && canAny('visits.create', ...ROUTES_P) ? [['/my-day', 'calendarCheck', 'يومي']] : []), ['/salons', 'store'], ['/customers', 'users'], ['/invoices', 'receipt'], ['/payments', 'banknote'], ['/visits', 'mapPin'], ['/routes', 'route'], ['/targets', 'target'], ['/performance', 'trending', isManager() || can('employees.view') ? 'أداء الموظفين' : 'أدائي'], ['/reports', 'chart'], ['/alerts', 'clock'], ['/products', 'box'], ['/employees', 'users'], ['/accounting', 'cloud'], ['/import', 'upload'], ['/audit', 'history'], ['/settings', 'settings'], ['/account', 'user']];
  return m.map(([p, ic, label]) => { const r = PAGES.find((x) => x.p === p); return { href: '#' + p, ic, label: label || r.title, ok: !r.perm || canAny(...r.perm) }; }).filter((x) => x.ok);
}
function bottomItems() {
  const all = menu(), pick = (...p) => p.map((x) => all.find((m) => m.href === '#' + x)).filter(Boolean);
  if (!isManager()) return [...pick('/home', '/salons', '/visits', '/routes'), { href: '#/account', ic: 'user', label: 'حسابي' }];
  return [...pick('/home', '/salons', '/invoices', '/visits').map((m) => (m.href === '#/invoices' ? { ...m, label: 'المبيعات' } : m)), { href: '#more', ic: 'menu', label: 'المزيد' }];
}
export function quickActions(salonId = '') {
  const q = salonId ? `?salon=${salonId}` : '';
  return [can('visits.create') && ['#/visits/new' + q, 'mapPin', 'زيارة جديدة'], can('sales.create') && ['#/sales/new' + q, 'receipt', 'عملية بيع'], can('payments.create') && ['#/payments/new' + q, 'banknote', 'تحصيل'], !salonId && can('salons.create') && ['#/salons?new=1', 'store', 'صالون جديد'], !salonId && canAny(...ROUTES_P) && ['#/routes/new', 'route', 'مسار جديد']].filter(Boolean);
}
export const quickGrid = (salonId) => html`<div class="quick">${quickActions(salonId).map(([h, ic, l]) => html`<a href="${h}">${icon(ic)}<span>${l}</span></a>`)}</div>`;

/** The button shows what a press switches to. */
function drawThemeBtn() { const b = $('[data-theme-btn]'); if (!b) return; const dark = window.appTheme.isDark(), l = dark ? 'الوضع الفاتح' : 'الوضع الليلي'; b.innerHTML = String(icon(dark ? 'sun' : 'moon')); b.setAttribute('aria-label', l); b.title = l; }
addEventListener('themechange', drawThemeBtn);

function shell() {
  const u = state.user, link = (m) => html`<a href="${m.href}" data-nav>${icon(m.ic)}<span>${m.label}</span></a>`;
  mount(root, html`<div class="shell">
      <aside class="side"><div class="brand"><img src="/img/logo.jpg" alt=""><div><b>${APP}</b><small>إدارة المبيعات والزيارات</small></div></div>
        <nav>${menu().map(link)}</nav>
        <div class="me">${avatar(u)}<div class="grow"><div class="b">${u.full_name}</div><small class="muted">${u.role_name}</small></div><button class="icon-btn" data-logout aria-label="تسجيل الخروج" title="تسجيل الخروج">${icon('logout')}</button></div></aside>
      <header class="topbar"><img src="/icons/icon-96.png?v=2" alt=""><b id="page-title">${APP}</b><button class="icon-btn" data-theme-btn></button><a class="icon-btn" href="#/notifications" aria-label="الإشعارات">${icon('bell')}<span class="dot hidden" id="unread"></span></a></header>
      <main class="content" id="view"></main>
      ${quickActions().length ? html`<button class="fab" aria-label="إضافة سريعة">${icon('plus', 'lg')}</button>` : ''}
      <nav class="bottom-nav">${bottomItems().map(link)}</nav></div>`);
  $('[data-logout]').addEventListener('click', logout); $('[data-theme-btn]').addEventListener('click', () => window.appTheme.set(window.appTheme.isDark() ? 'light' : 'dark')); drawThemeBtn();
  $('.fab')?.addEventListener('click', () => sheet({ title: 'إضافة سريعة', body: html`<div class="list">${quickActions().map(([h, ic, l]) => html`<a class="row" href="${h}" data-close><span class="ic-box">${icon(ic)}</span><div class="t grow">${l}</div>${icon('chevL', 'sm')}</a>`)}</div>` }));
  $('.bottom-nav a[href="#more"]')?.addEventListener('click', (e) => { e.preventDefault(); sheet({ title: 'كل الأقسام', body: menuList(), onMount: bindMenu }); });
}
export const menuList = () => html`<div class="list flat">${menu().filter((m) => m.href !== '#/home').map((m) => html`<a class="row" href="${m.href}" data-close>${icon(m.ic)}<div class="t grow">${m.label}</div>${icon('chevL', 'sm')}</a>`)}<button class="row bad-t" data-out>${icon('logout')}<div class="t grow">تسجيل الخروج</div></button></div>`;
export const bindMenu = (el) => el.querySelector('[data-out]').addEventListener('click', logout);
export function setTitle(t) { const el = $('#page-title'); if (el) el.textContent = t; document.title = `${t} | ${APP}`; }

let renderSeq = 0;
async function render() {
  if (!state.user || state.user.must_change_password) return; const { path, query } = parseHash(); if (path === '/') { location.replace('#/home'); return; }
  const view = $('#view'); if (!view) return; const route = PAGES.find((r) => r.re.test(path)); const seq = ++renderSeq;
  $$('[data-nav]').forEach((a) => { const h = a.getAttribute('href').slice(1); a.classList.toggle('active', h === path || path.startsWith(h + '/') || (h === '/invoices' && path === '/sales/new')); });
  const fresh = document.createElement('div'); // page listeners die with the element
  const msg = (ic, text, retry) => { mount(fresh, html`<div class="empty">${icon(ic)}<div>${text}</div>${retry ? html`<button class="btn sm" data-reload style="margin-top:12px">${icon('refresh', 'sm')} إعادة المحاولة</button>` : ''}</div>`); view.replaceChildren(fresh); fresh.querySelector('[data-reload]')?.addEventListener('click', render); };
  document.body.classList.toggle('no-fab', !!route && /new|\/edit|settings|roles|import|accounting|zoho|customers|audit|account|reports|performance/.test(path)); window.scrollTo(0, 0);
  if (!route) return msg('alert', 'الصفحة غير موجودة'); setTitle(route.title); if (route.perm && !canAny(...route.perm)) return msg('lock', 'ليست لديك صلاحية لهذه الصفحة');
  const m = path.match(route.re), params = Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
  fresh.className = 'stack'; fresh.innerHTML = '<div class="skel" style="height:110px"></div><div class="skel"></div><div class="skel"></div>'; view.replaceChildren(fresh);
  try { const mod = await import(`./pages/${route.mod}.js`); if (seq !== renderSeq) return undefined; await mod.render(fresh, { params, query, isCurrent: () => seq === renderSeq }); }
  catch (e) { if (seq !== renderSeq || e?.status === 401) return undefined; if (!e.status) console.error(e); msg('alert', e.message || 'تعذر تحميل الصفحة', true); }
  return undefined;
}

// ---------------- Notifications badge ----------------
export function setUnread(n) {
  state.unread = n;
  const d = $('#unread'); if (!d) return;
  d.textContent = n > 99 ? '99+' : String(n); d.classList.toggle('hidden', !n);
  if ('setAppBadge' in navigator) { (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); }
}
let pollTimer = null;
async function pollUnread() {
  if (!state.user || document.hidden) return;
  try { setUnread((await get('/api/notifications/unread')).unread); } catch { /* offline */ }
}

// ---------------- Sign in ----------------
const authFrame = (inner) => html`<div class="auth"><div class="auth-card"><img class="auth-logo" src="/img/logo.jpg" alt=""><h1>${APP}</h1><p class="tag">إدارة المبيعات والزيارات والتحصيل</p><div class="panel">${inner}</div></div></div>`;
const showErr = (m) => { const e = $('#err'); e.textContent = m; e.classList.remove('hidden'); };
const PW_HINT = '8 أحرف على الأقل، حروف وأرقام';

function loginScreen(status) {
  if (status.setup_required) return setupScreen(status);
  mount(root, authFrame(html`<form class="form-grid" id="login">
      <label class="field"><span>اسم المستخدم</span><input name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required dir="ltr"></label>
      <label class="field"><span>كلمة المرور</span><input name="password" type="password" autocomplete="current-password" required dir="ltr"></label>
      <label class="check"><input type="checkbox" name="remember" checked> تذكرني على هذا الجهاز</label><div class="err-box hidden" id="err"></div>
      <button class="btn primary lg block">تسجيل الدخول</button><p class="muted" style="text-align:center"><small>نسيت كلمة المرور؟ اطلب من المدير إعادة تعيينها.</small></p></form>`));
  $('#login').addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target, b = $('.btn', f); b.disabled = true; $('#err').classList.add('hidden'); try { await afterLogin((await post('/api/auth/login', { login: f.login.value, password: f.password.value, remember: f.remember.checked })).user); } catch (x) { showErr(x.message); } finally { b.disabled = false; } });
  return undefined;
}
function setupScreen(status) {
  mount(root, authFrame(html`<h3>إنشاء حساب المدير</h3><p class="muted" style="margin:4px 0 14px">تظهر هذه الصفحة مرة واحدة عند أول تشغيل. رمز الإعداد هو قيمة SETUP_TOKEN التي حفظتها في إعدادات Cloudflare.</p>
    ${status.setup_enabled ? html`<form class="form-grid" id="setup"><label class="field"><span>رمز الإعداد</span><input name="setup_token" type="password" required dir="ltr" autocomplete="off"></label><label class="field"><span>الاسم الكامل</span><input name="full_name" required></label>
      <label class="field"><span>اسم المستخدم</span><input name="username" required dir="ltr" autocapitalize="none" autocomplete="username" pattern="[A-Za-z0-9._\\-]{3,30}"><small>حروف إنجليزية وأرقام</small></label><label class="field"><span>كلمة المرور</span><input name="password" type="password" required dir="ltr" autocomplete="new-password"><small>${PW_HINT}</small></label><div class="err-box hidden" id="err"></div><button class="btn primary lg block">إنشاء الحساب</button></form>` : html`<div class="err-box">لم يُضف رمز الإعداد SETUP_TOKEN في إعدادات Cloudflare بعد.</div>`}`));
  $('#setup')?.addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; try { await afterLogin((await post('/api/auth/setup', { setup_token: f.setup_token.value, full_name: f.full_name.value, username: f.username.value, password: f.password.value })).user); } catch (x) { showErr(x.message); } });
}
function mustChangeScreen() {
  mount(root, authFrame(html`<h3>اختر كلمة مرور جديدة</h3><p class="muted" style="margin:4px 0 14px">مرحباً ${state.user.full_name}، غيّر كلمة المرور المؤقتة قبل المتابعة.</p><form class="form-grid" id="pw"><label class="field"><span>كلمة المرور المؤقتة</span><input name="current" type="password" required dir="ltr" autocomplete="current-password"></label><label class="field"><span>كلمة المرور الجديدة</span><input name="next" type="password" required dir="ltr" autocomplete="new-password"><small>${PW_HINT}</small></label><div class="err-box hidden" id="err"></div><button class="btn primary lg block">حفظ والمتابعة</button><button class="btn ghost block" type="button" data-out>تسجيل الخروج</button></form>`));
  $('[data-out]').addEventListener('click', logout);
  $('#pw').addEventListener('submit', async (e) => { e.preventDefault(); try { await post('/api/auth/password', { current: e.target.current.value, next: e.target.next.value }); await afterLogin((await get('/api/auth/me')).user); toast('تم تحديث كلمة المرور'); } catch (x) { showErr(x.message); } });
}

async function afterLogin(user) {
  state.user = user; state.perms = new Set(user.permissions);
  if (user.must_change_password) return mustChangeScreen();
  shell();
  if (!location.hash || location.hash === '#/' || location.hash === '#/login') history.replaceState(null, '', '#/home');
  render();
  pollUnread();
  clearInterval(pollTimer); pollTimer = setInterval(pollUnread, 60000);
}

export async function logout() {
  try { await post('/api/auth/logout'); } catch { /* ignore */ }
  clearAll();
  // Make sure nothing from the previous user stays in memory / DOM
  try { sessionStorage.clear(); } catch { /* ignore */ }
  location.replace('/#/');
  location.reload();
}

setUnauthorizedHandler(() => { if (state.user) { state.user = null; clearAll(); boot(); } });
window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollUnread(); });

// ---------------- PWA ----------------
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installEvt = e; document.dispatchEvent(new Event('installable')); });
window.addEventListener('appinstalled', () => { state.installEvt = null; toast('تم تثبيت التطبيق'); });
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          const t = document.createElement('div'); t.className = 'toasts';
          t.innerHTML = '<div class="toast" style="pointer-events:auto">يتوفر تحديث جديد للتطبيق <button class="btn sm primary" id="upd">تحديث</button></div>';
          document.body.appendChild(t);
          t.querySelector('#upd').addEventListener('click', () => { w.postMessage('skipWaiting'); location.reload(); });
        }
      });
    });
    setInterval(() => reg.update().catch(() => {}), 30 * 60e3);
  }).catch(() => {});
}

async function boot() {
  try {
    const st = await get('/api/auth/status');
    state.company = st.company; state.today = st.today; setCurrency(st.company?.currency);
    if (st.user) await afterLogin(st.user); else loginScreen(st);
  } catch (e) {
    mount(root, authFrame(html`<div class="err-box">${e.message}</div><button class="btn block" style="margin-top:12px" data-reload>إعادة المحاولة</button>`));
    $('[data-reload]')?.addEventListener('click', () => location.reload());
  } finally {
    const sp = $('#splash'); if (sp) { sp.classList.add('out'); setTimeout(() => sp.remove(), 450); }
  }
}
boot();
