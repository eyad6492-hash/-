import qrcode from '../vendor/qrcode.js';
import * as store from './store.js';
import { phone as readPhone } from './forms.js';
import { $, num, el, date, copy, cityBox } from './ui.js';
let changed = () => {}, after = null, joinCity, myCity, step = null;

const own = () => store.mode === 'server' && store.info?.origin;
export function invite() { const m = store.me(); if (own()) return store.info.origin + (m.invite ? '/?i=' + m.invite : ''); return self === top ? location.origin + location.pathname : ''; }
const steps = ['joinForm', 'loginForm', 'otpForm', 'codeStep'];
function view(id) { steps.forEach(x => { $(x).hidden = x !== id; }); $('joinNote').textContent = ''; $('joinTitle').textContent = id === 'loginForm' ? 'ارجع لحسابك' : id === 'otpForm' ? 'تأكيد رقمك' : id === 'codeStep' ? 'تم تسجيلك' : 'أهلاً بك في لعبة طابور'; $('joinBox').scrollTop = 0; }
function login(byCode) {
  const otp = store.info?.otp && !byCode; view('loginForm'); $('loginCodeRow').hidden = otp; $('withCode').hidden = !otp; $('loginForm').dataset.otp = otp ? 1 : '';
  $('loginText').textContent = otp ? 'اكتب رقم جوالك ونرسل لك رمز تحقق.' : 'اكتب رقم جوالك ورمز الاسترجاع اللي أخذته وقت التسجيل. إذا ضاع الرمز، تواصل مع إدارة اللعبة.'; $('loginBtn').textContent = otp ? 'أرسل الرمز' : 'دخول';
}
export function join(then) { after = then || null; view('joinForm'); $('otpOff').hidden = !!store.info?.otp; if (!$('joinBox').open) $('joinBox').showModal(); }
function done() { store.forget(); store.prepare(); changed(); }
const busy = (form, f) => async e => { e.preventDefault(); const b = form.querySelector('button:not([type=button])'), n = form.closest('dialog').querySelector('.say'); if (b.disabled) return; b.disabled = true; n.textContent = 'لحظة'; try { await f(n); } catch (x) { n.textContent = x.fields ? 'راجع البيانات المعلّمة' : x.message; if (x.fields) errors(x.fields); } b.disabled = false; };
const FIELDS = { name: 'joinName', phone: 'joinPhone', city: 'joinCity', nick: 'joinNick', consent: 'joinConsent' };
function errors(f) { let first; for (const [k, id] of Object.entries(FIELDS)) { $(id + 'Err').textContent = f[k] || ''; $(id).setAttribute('aria-invalid', !!f[k]); if (f[k]) first ??= $(id); } first?.focus({ preventScroll: false }); }

function qr(node, url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', `-1 -1 ${n + 2} ${n + 2}`); s.setAttribute('shape-rendering', 'crispEdges'); p.setAttribute('d', d); p.setAttribute('fill', '#4a301e'); s.append(p); node.replaceChildren(s); }

function paint() {
  const m = store.me(), real = store.mode !== 'preview';
  $('playerTitle').textContent = m.registered ? m.name : 'تقدمك'; $('playerSub').textContent = [m.city, m.registered && 'انضم ' + date(m.joined)].filter(Boolean).join(' · ');
  $('pTotal').textContent = num(m.total); $('pBest').textContent = num(m.best); $('pRounds').textContent = num(m.rounds); $('pBoxes').textContent = num(m.boxes); $('pRank').textContent = m.rank ? num(m.rank) : '–'; $('pInvited').textContent = num(m.invited);
  $('previewNote').hidden = real; $('account').hidden = !m.registered; if (!m.registered) return;
  $('pNick').value = m.nick; myCity.set(m.city); $('pPhone').textContent = '•••' + m.phoneEnd; $('pVerified').textContent = m.verified ? '(مؤكد)' : '(غير مؤكد)';
  const u = invite(); $('inviteUrl').textContent = u.replace('https://', ''); qr($('qr'), u);
  $('phoneFields').hidden = !store.info?.otp; $('phoneCodeRow').hidden = true; $('phoneText').textContent = store.info?.otp ? 'نرسل رمز تحقق للرقم الجديد.' : 'تغيير الرقم يحتاج تحقق برسالة، وهو غير مفعّل حالياً. تواصل مع إدارة اللعبة.';
}
export async function openAccount() {
  if (store.mode === 'server' && !store.me().registered) { join(); return; }
  $('playerNote').textContent = ''; $('codeOut').hidden = true; $('deleteSure').checked = false; document.querySelectorAll('#playerBox details').forEach(d => { d.open = false; }); paint(); if (!$('playerBox').open) $('playerBox').showModal();
  if (store.mode === 'server') try { await store.refresh(); store.me().registered ? paint() : ($('playerBox').close(), join()); changed(); } catch { /* the saved numbers stay on screen */ }
}

export function initAccount(f) {
  changed = f; joinCity = cityBox($('joinCity')); myCity = cityBox($('pCity'));
  const ref = new URLSearchParams(location.search).get('i'); if (ref) { if (/^\w{5,12}$/.test(ref)) { store.data.ref = ref; store.save(); } history.replaceState(null, '', location.pathname); }
  document.querySelectorAll('.phone input').forEach(i => i.addEventListener('blur', () => { const p = readPhone(i.value); if (p) i.value = p.slice(4); }));
  for (const id of Object.values(FIELDS)) for (const ev of ['input', 'change']) $(id).addEventListener(ev, () => { $(id + 'Err').textContent = ''; $(id).setAttribute('aria-invalid', false); });
  $('toLogin').onclick = () => login(); $('withCode').onclick = () => login(true); $('toJoin').onclick = () => view('joinForm'); $('otpBack').onclick = () => step === 'login' ? login() : view('joinForm');

  $('joinForm').onsubmit = busy($('joinForm'), async n => {
    errors({}); const r = await store.post('register', { name: $('joinName').value, phone: $('joinPhone').value, city: joinCity.value, nick: $('joinNick').value.trim(), consent: $('joinConsent').checked, invite: store.data.ref });
    if (r.otp) { ask('register', $('joinPhone').value); return; } enter(r, n);
  });
  $('loginForm').onsubmit = busy($('loginForm'), async n => {
    const p = $('loginPhone').value, r = await store.post('login', { phone: p, ...(!$('loginForm').dataset.otp && { code: $('loginCode').value }) }).catch(e => { throw e.code === 'need_code' ? new Error('اكتب رمز الاسترجاع') : e; });
    if (r.otp) { ask('login', p); return; } enter(r, n);
  });
  function ask(kind, p) { step = kind; view('otpForm'); $('otpForm').dataset.phone = p; $('otpText').textContent = 'أرسلنا رمزاً من 6 أرقام إلى جوالك. صالح لمدة 5 دقائق.'; $('otpCode').value = ''; $('otpCode').focus(); }
  $('otpForm').onsubmit = busy($('otpForm'), async n => enter(await store.post(step + '/verify', { phone: $('otpForm').dataset.phone, code: $('otpCode').value }), n));
  function enter(r, n) { store.take(r.player); n.textContent = ''; done(); if (r.code) { view('codeStep'); $('newCode').textContent = r.code; } else go(); }
  function go() { const f2 = after; after = null; $('joinBox').close(); f2?.(); }
  $('copyCode').onclick = async () => { $('joinNote').textContent = await copy($('newCode').textContent) ? 'تم النسخ، احفظه في مكان آمن' : 'اضغط على الرمز مطولاً وانسخه'; }; $('codeDone').onclick = () => { $('newCode').textContent = ''; after ??= () => $('startBtn').click(); go(); };

  const n = $('playerNote'), act = f2 => async () => { n.textContent = 'لحظة'; try { await f2(); } catch (e) { n.textContent = e.message; } };
  $('profileForm').onsubmit = busy($('profileForm'), async () => { store.take({ ...store.data.cache, ...(await store.post('profile', { nick: $('pNick').value.trim(), city: myCity.value || store.me().city })).player }); paint(); changed(); n.textContent = 'انحفظت بياناتك'; });
  $('phoneForm').onsubmit = busy($('phoneForm'), async () => { const r = await store.post('profile/phone', { phone: $('newPhone').value, ...(!$('phoneCodeRow').hidden && { code: $('phoneCode').value }) }); if (r.otp) { $('phoneCodeRow').hidden = false; $('phoneCode').focus(); n.textContent = 'أرسلنا الرمز للرقم الجديد'; } else { store.take({ ...store.data.cache, ...r.player }); paint(); n.textContent = 'تغيّر رقمك'; } });
  $('codeBtn').onclick = act(async () => { $('codeOut').textContent = (await store.post('code')).code; $('codeOut').hidden = false; n.textContent = 'احفظ الرمز، ما نعرضه مرة ثانية'; });
  const out = async path => { await store.post(path, path.includes('delete') ? { confirm: true } : {}); store.take(null); store.forget(); changed(); $('playerBox').close(); };
  $('logoutBtn').onclick = act(() => out('logout')); $('deleteBtn').onclick = act(async () => { if (!$('deleteSure').checked) { n.textContent = 'علّم على مربع التأكيد أول'; return; } await out('profile/delete'); });
  $('inviteBtn').onclick = async () => { const url = invite(), text = 'العب معي لعبة طابور! كدّس البوكسات ونافسني على الصدارة'; try { if (navigator.share) { await navigator.share({ title: 'لعبة طابور', text, url }); return; } } catch (e) { if (e.name === 'AbortError') return; } n.textContent = await copy(text + '\n' + url) ? 'انسخت الدعوة، الصقها لأصحابك' : 'المتصفح منع النسخ'; };
}
