import qrcode from '../vendor/qrcode.js';
import * as store from './store.js';
import { phone as readPhone } from './forms.js';
import { $, num, el, date, copy, cityBox } from './ui.js';
let changed = () => {}, after = null, joinCity, myCity, step = null, token = null, seen = null;

const own = () => store.mode === 'server' && store.info?.origin;
export function invite() { const m = store.me(); if (own()) return store.info.origin + (m.invite ? '/?i=' + m.invite : ''); return self === top ? location.origin + location.pathname : ''; }
export const JOIN_PATHS = { register: '/register', login: '/login', forgot: '/forgot-password', reset: '/reset-password', help: '/request-help', status: '/request-status' };
const steps = ['joinForm', 'loginForm', 'newForm', 'helpForm', 'statusForm', 'msgStep'];
const TITLES = { joinForm: 'أنشئ حسابك وابدأ تحدي طابور', loginForm: 'مرحباً بعودتك إلى لعبة طابور', newForm: 'كلمة مرور جديدة', helpForm: 'نسيت كلمة المرور؟', statusForm: 'متابعة طلبك' };
const PHONES = { loginForm: 'loginPhone', joinForm: 'joinPhone', helpForm: 'helpPhone', statusForm: 'statusPhone' };
let typed = '';
function view(id, path, title) {
  for (const k of Object.values(PHONES)) if ($(k).value) typed = $(k).value;
  steps.forEach(x => { $(x).hidden = x !== id; }); $('joinNote').textContent = ''; $('joinTitle').textContent = title || TITLES[id]; if (path) $('joinBox').dataset.path = JOIN_PATHS[path];
  if (PHONES[id]) $(PHONES[id]).value = typed; if (!$('joinBox').open) $('joinBox').showModal(); $('joinBox').scrollTop = 0;
}
const go = {
  register: () => { view('joinForm', 'register'); },
  login: () => { $('loginPass').value = ''; view('loginForm', 'login'); },
  forgot: () => view('helpForm', 'forgot'),
  help: () => go.forgot(),
  status: () => { view('statusForm', 'status'); $('statusOut').hidden = true; if (!$('statusRef').value) $('statusRef').value = store.data.ref2 || ''; },
};
function message(title, text, buttons, code) {
  view('msgStep', null, title); $('msgText').textContent = text; $('msgCode').hidden = !code; $('msgCode').textContent = code || '';
  $('msgButtons').replaceChildren(...buttons.map(([t, f], i) => { const b = el('button', 'second' + (i ? '' : ' dark'), t); b.type = 'button'; b.onclick = f; return b; }));
}
const close = () => $('joinBox').close();
// kind: reset (from a link), temp (after a temporary password) or first (an account made before passwords)
function choose(kind) { step = kind; $('newForm').reset(); errors($('newForm'), {}); view('newForm', kind === 'reset' ? 'reset' : null); if (kind !== 'reset') $('joinBox').dataset.path = '/'; $('newText').textContent = kind === 'temp' ? 'دخلت بكلمة مرور مؤقتة من إدارة اللعبة. اختر كلمة مرور خاصة فيك عشان تكمل. نقاطك كما هي.' : kind === 'first' ? 'صار الدخول برقم الجوال وكلمة مرور. اختر كلمة مرور لحسابك عشان ترجع له من أي جهاز. نقاطك كما هي.' : 'اختر كلمة مرور ما تستخدمها في مواقع ثانية. نقاطك وبياناتك تبقى كما هي.'; }
async function reset() {
  token = location.hash.slice(1); history.replaceState(null, '', '/reset-password');
  if (!token) { go.forgot(); return; } $('joinBox').dataset.path = JOIN_PATHS.reset;
  try { await store.post('reset/check', { token }); choose('reset'); } catch (e) { token = null; message('الرابط ما يشتغل', e.message, [['استعادة كلمة المرور', () => go.forgot()], ['تسجيل الدخول', go.login]]); }
}
function notice(at) {
  const read = () => store.post('notice').then(() => { store.take({ ...store.data.cache, notice: null }); }).catch(() => {});
  $('joinBox').dataset.path = '/'; message('تغيّرت كلمة المرور', `تغيّرت كلمة مرور حسابك في ${date(at, true)}. إذا كنت أنت، ما يحتاج تسوي شيء. إذا ما كنت أنت، غيّرها الآن وبلّغ إدارة اللعبة.`, [['أنا غيّرتها', async () => { await read(); leave(); }], ['مو أنا', async () => { await read(); go.forgot(); }]]);
}
export function greet() { const m = store.me(); if (!m.registered) return; if (m.mustChange) choose('temp'); else if (m.notice) notice(m.notice); else if (m.hasPassword === false) choose('first'); }
export function enterBy(k) { after = null; if (k === 'reset') return reset(); if (store.me().registered && k !== 'status') return k === 'forgot' || k === 'help' ? go[k]() : openAccount(); go[k](); }
export function join(then) { after = then || null; store.data.known ? go.login() : go.register(); }
function done() { store.forget(); store.prepare(); changed(); }
function leave() { const f = after; after = null; close(); f?.(); }
const busy = (form, f) => async e => { e.preventDefault(); const b = form.querySelector('button:not([type=button])'), n = form.closest('dialog').querySelector('.say'); if (b.disabled) return; b.disabled = true; n.textContent = 'لحظة'; errors(form, {}); try { await f(n); if (n.textContent === 'لحظة') n.textContent = ''; } catch (x) { n.textContent = x.fields ? 'راجع البيانات المعلّمة' : x.message; if (x.fields) errors(form, x.fields); } b.disabled = false; };
function errors(form, f) { let first; form.querySelectorAll('[data-f]').forEach(i => { const t = f[i.dataset.f] || ''; $(i.id + 'Err').textContent = t; i.setAttribute('aria-invalid', !!t); if (t) first ??= i; }); first?.focus(); }

function qr(node, url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', `-1 -1 ${n + 2} ${n + 2}`); s.setAttribute('shape-rendering', 'crispEdges'); p.setAttribute('d', d); p.setAttribute('fill', '#000000'); s.append(p); node.replaceChildren(s); }

function paint() {
  const m = store.me(), real = store.mode !== 'preview';
  $('playerTitle').textContent = m.registered ? m.name : 'تقدمك'; $('playerSub').textContent = [m.city, m.registered && 'انضم ' + date(m.joined)].filter(Boolean).join(' · ');
  $('pTotal').textContent = num(m.total); $('pBest').textContent = num(m.best); $('pRounds').textContent = num(m.rounds); $('pBoxes').textContent = num(m.boxes); $('pRank').textContent = m.rank ? num(m.rank) : '–'; $('pInvited').textContent = num(m.invited);
  $('previewNote').hidden = real; $('account').hidden = !m.registered; if (!m.registered) return;
  $('pNick').value = m.nick; myCity.set(m.city); $('pPhone').textContent = '•••' + m.phoneEnd;
  const u = invite(); $('inviteUrl').textContent = u.replace('https://', ''); qr($('qr'), u);
  $('oldRow').hidden = m.hasPassword === false; $('passForm').reset();
}
export async function openAccount() {
  if (store.mode === 'server' && !store.me().registered) { join(); return; }
  $('playerNote').textContent = ''; $('deleteSure').checked = false; document.querySelectorAll('#playerBox details').forEach(d => { d.open = false; }); paint(); if (!$('playerBox').open) $('playerBox').showModal();
  if (store.mode === 'server') try { await store.refresh(); store.me().registered ? paint() : ($('playerBox').close(), join()); changed(); } catch { /* the saved numbers stay on screen */ }
}

export function initAccount(f) {
  changed = f; joinCity = cityBox($('joinCity')); myCity = cityBox($('pCity'));
  const ref = new URLSearchParams(location.search).get('i'); if (ref) { if (/^\w{5,12}$/.test(ref)) { store.data.ref = ref; store.save(); } history.replaceState(null, '', location.pathname); }
  document.querySelectorAll('.phone input').forEach(i => i.addEventListener('blur', () => { const p = readPhone(i.value); if (p) i.value = p.slice(4); }));
  document.querySelectorAll('[data-f]').forEach(i => { for (const ev of ['input', 'change']) i.addEventListener(ev, () => { $(i.id + 'Err').textContent = ''; i.setAttribute('aria-invalid', false); }); });
  document.querySelectorAll('.pass button').forEach(b => { b.onclick = () => { const i = b.previousElementSibling, on = i.type === 'password'; i.type = on ? 'text' : 'password'; b.textContent = on ? 'إخفاء' : 'إظهار'; i.focus(); }; });
  for (const [a, b] of [['joinPass', 'joinPass2'], ['newPass', 'newPass2'], ['passNew', 'passNew2']]) $(b).addEventListener('blur', () => { if ($(b).value && $(a).value !== $(b).value) { $(b + 'Err').textContent = 'كلمتا المرور غير متطابقتين'; $(b).setAttribute('aria-invalid', true); } });
  document.querySelectorAll('#joinBox [data-go]').forEach(b => { b.onclick = () => go[b.dataset.go](); });
  // Nothing typed as a password stays in the page after the panel closes
  $('joinBox').addEventListener('close', () => { document.querySelectorAll('#joinBox .pass input').forEach(i => { i.value = ''; i.type = 'password'; i.nextElementSibling.textContent = 'إظهار'; }); token = null; });

  $('joinForm').onsubmit = busy($('joinForm'), async () => {
    const r = await store.post('register', { name: $('joinName').value, phone: $('joinPhone').value, city: joinCity.value, password: $('joinPass').value, confirm: $('joinPass2').value, consent: true, invite: store.data.ref });
    enter(r, true);
  });
  $('loginForm').onsubmit = busy($('loginForm'), async () => { enter(await store.post('login', { phone: $('loginPhone').value, password: $('loginPass').value })); });
  $('newForm').onsubmit = busy($('newForm'), async () => {
    const b = { password: $('newPass').value, confirm: $('newPass2').value };
    if (step !== 'reset') { store.take({ ...store.data.cache, ...(await store.post('password', b)).player }); message('انحفظت كلمة المرور', 'من الآن تدخل حسابك برقم جوالك وكلمة المرور.', [['ابدأ اللعب', leave]]); return; }
    try { await store.post('reset', { token, ...b }); } catch (e) { if (e.fields || !e.code?.startsWith('link')) throw e; token = null; message('الرابط ما يشتغل', e.message, [['استعادة كلمة المرور', () => go.forgot()], ['تسجيل الدخول', go.login]]); return; }
    token = null; store.data.changed = true; store.take(null); store.forget(); store.data.known = true; store.save(); changed();
    message('تغيّرت كلمة المرور', 'تم حفظ كلمة المرور الجديدة، وخرج حسابك من كل الأجهزة. سجّل دخولك بها الآن.', [['تسجيل الدخول', go.login]]);
  });
  async function help(p) {
    let r; try { r = await store.post('help', { phone: p, name: $('helpName').value, details: $('helpText').value }); } catch (e) { if (e.code !== 'open') throw e; go.status(); $('joinNote').textContent = e.message; return; }
    store.data.ref2 = r.ref; store.save(); $('helpText').value = ''; typed = p; message('تم استلام طلبك', 'تم استلام طلبك، وسيتم مراجعته من إدارة لعبة طابور.\nاحفظ الرقم المرجعي عشان تتابع طلبك:', [['متابعة الطلب', () => { $('statusRef').value = r.ref; go.status(); }], ['نسخ الرقم', async () => { $('joinNote').textContent = await copy(r.ref) ? 'تم نسخ الرقم المرجعي' : 'اضغط على الرقم مطولاً وانسخه'; }]], r.ref);
  }
  $('helpForm').onsubmit = busy($('helpForm'), () => help($('helpPhone').value));
  const S = { new: ['طلب جديد', 'وصل طلبك وينتظر المراجعة.'], review: ['قيد المراجعة', 'إدارة اللعبة تراجع طلبك.'], approved: ['تمت الموافقة', 'تتواصل معك الإدارة على جوالك المسجل وتعطيك طريقة اختيار كلمة مرور جديدة.'], solved: ['تم حل المشكلة', 'تقدر تدخل بكلمة المرور الجديدة.'], rejected: ['مرفوض', ''] };
  const look = async () => {
    const r = await store.post('help/status', seen), [t, x] = S[r.status]; $('statusOut').hidden = false; $('statusOut').replaceChildren(el('b', '', t), el('p', '', r.reason ? 'السبب: ' + r.reason : x), el('p', 'note', `أُرسل ${date(r.created, true)} · آخر تحديث ${date(r.updated, true)}`));
  };
  $('statusForm').onsubmit = busy($('statusForm'), async () => { seen = { ref: $('statusRef').value, phone: $('statusPhone').value }; $('statusOut').hidden = true; await look(); });
  function enter(r, isNew) {
    store.take(r.player); done(); if (r.player.mustChange) { choose('temp'); return; } if (store.data.changed) { delete store.data.changed; store.save(); store.post('notice').catch(() => {}); } else if (r.player.notice) { notice(r.player.notice); return; }
    if (isNew) after ??= () => $('startBtn').click(); leave();
  }

  const n = $('playerNote'), act = f2 => async () => { n.textContent = 'لحظة'; try { await f2(); } catch (e) { n.textContent = e.message; } };
  $('profileForm').onsubmit = busy($('profileForm'), async () => { store.take({ ...store.data.cache, ...(await store.post('profile', { nick: $('pNick').value.trim(), city: myCity.value || store.me().city })).player }); paint(); changed(); n.textContent = 'انحفظت بياناتك'; });
  $('passForm').onsubmit = busy($('passForm'), async () => { store.take({ ...store.data.cache, ...(await store.post('password', { old: $('passOld').value, password: $('passNew').value, confirm: $('passNew2').value })).player }); paint(); $('passBox').open = false; n.textContent = 'تغيّرت كلمة المرور، وخرج حسابك من الأجهزة الثانية'; });
  const out = async path => { await store.post(path, path.includes('delete') ? { confirm: true } : {}); store.take(null); store.forget(); changed(); $('playerBox').close(); };
  $('logoutBtn').onclick = act(() => out('logout')); $('deleteBtn').onclick = act(async () => { if (!$('deleteSure').checked) { n.textContent = 'علّم على مربع التأكيد أول'; return; } await out('profile/delete'); });
  $('inviteBtn').onclick = async () => { const url = invite(), text = 'العب معي لعبة طابور! اجمع البوكسات ونافسني على الصدارة'; try { if (navigator.share) { await navigator.share({ title: 'لعبة طابور', text, url }); return; } } catch (e) { if (e.name === 'AbortError') return; } n.textContent = await copy(text + '\n' + url) ? 'انسخت الدعوة، الصقها لأصحابك' : 'المتصفح منع النسخ'; };
}
