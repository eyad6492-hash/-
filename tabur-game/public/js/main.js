import { DEFAULTS, BADGES, newRound, position, drop, levelOf } from './rules.js';
import { createScene } from './scene.js';
import { play, wake, rest, setMusic, sound } from './audio.js';
import * as store from './store.js';

const $ = id => document.getElementById(id), num = n => Math.round(n).toLocaleString('en-US'), el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
let cfg = DEFAULTS, scene, s = newRound(), drops = [], ticket = null, t = 0, live = false, screen = 'load', dropping = false, busy = false, roundNo = 0;
sound.fx = store.data.fx; sound.music = store.data.music;

function show(name) {
  screen = name; document.body.dataset.screen = name;
  requestAnimationFrame(() => {
    if (name === 'home') scene.inset($('homeTop').offsetHeight, $('homeBottom').offsetHeight);
    if (name === 'play') scene.inset(150, 0);
    if (name === 'over') scene.inset(20, innerHeight - $('over').firstElementChild.getBoundingClientRect().top);
  });
}
function paint() {
  const m = store.me(), l = levelOf(cfg, m.total), n = cfg.levels[l + 1];
  $('homeTotal').textContent = num(m.total); $('homeBest').textContent = num(m.best); $('playerName').textContent = m.name; $('playerLevel').textContent = cfg.levels[l].name;
  $('levelBar').style.width = (n ? 100 * (m.total - cfg.levels[l].at) / (n.at - cfg.levels[l].at) : 100) + '%';
  $('levelText').textContent = n ? `باقي ${num(n.at - m.total)} نقطة على مستوى «${n.name}»` : 'وصلت أعلى مستوى';
  $('soundBtn').setAttribute('aria-pressed', sound.fx); $('musicBtn').setAttribute('aria-pressed', sound.music);
}
function count(node, to) {
  const from = 0, t0 = performance.now(), id = roundNo;
  (function f(now) { if (id !== roundNo) return; const k = Math.min(1, (now - t0) / 650); node.textContent = num(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); })(t0);
}
function pop(text, small, hot) { const p = $('pop'); p.replaceChildren(text); if (small) p.append(el('small', '', small)); p.className = hot ? 'hot' : ''; void p.offsetWidth; p.classList.add('go'); }

function goHome() { roundNo++; scene.home(); paint(); show('home'); store.prepare(); }

async function start() {
  if (busy) return; busy = true; wake(); play.tap();
  try { ticket = await store.begin(); }
  catch (e) { busy = false; pauseNote(e.message); return; }
  busy = false; roundNo++; if (ticket) cfg = ticket.config;
  s = newRound(); drops = []; dropping = false;
  $('hudBoxes').textContent = $('hudScore').textContent = '0'; $('hudTotal').textContent = num(store.me().total);
  $('hint').style.opacity = 1; $('pop').className = '';
  scene.start(); show('play'); next();
}
function pauseNote(text) { if (screen === 'over') $('overNote').textContent = text; else $('levelText').textContent = text; }
function next() { t = 0; scene.spawn(position(cfg, s.boxes, 0)); live = true; }

function tap() {
  if (screen !== 'play' || !live) return;
  const at = Math.round(t); if (at < 60) return;
  live = false; wake(); drops.push(at);
  const before = { ...s }, e = drop(cfg, s, at), n = s.boxes, id = roundNo;
  scene.move(e.at);
  scene.release(e, { ...s }, () => {
    if (id !== roundNo) return;
    if (e.kind === 'miss') { play.miss(); navigator.vibrate?.([60, 40, 120]); finish(); return; }
    $('hint').style.opacity = 0; $('hudBoxes').textContent = n; $('hudScore').textContent = num(s.score); $('hudTotal').textContent = num(store.me().total + s.score);
    const best = store.me().best, record = best > 0 && before.score <= best && s.score > best;
    if (e.kind === 'perfect') { play.perfect(s.combo); navigator.vibrate?.(12); } else play.cut();
    if (record) { pop('رقم قياسي!', null, true); play.record(); scene.celebrate(); }
    else if (e.stage) { pop(`${n} بوكس!`, `مكافأة \u2066+${cfg.stageBonus * e.stage}\u2069`); play.stage(); scene.celebrate(70); }
    else if (e.kind === 'perfect') pop(s.combo > 1 ? `مضبوط ×${s.combo}` : 'مضبوط!', `\u2066+${e.gain}\u2069` + (e.grew ? ' وكبر البوكس' : ''), s.combo > 2);
    if (e.stage) scene.stage(e.stage);
    next();
  });
}

async function finish() {
  const r = { ...s }, was = store.me(), id = roundNo, level = levelOf(cfg, was.total), record = r.score > was.best && r.score > 0, mine = ticket, list = drops; ticket = null;
  scene.end();
  const wait = new Promise(k => setTimeout(k, 850)), saving = store.finish(mine, list, r, cfg); saving.then(() => store.prepare());
  await wait; if (id !== roundNo) { return; }
  $('overTitle').textContent = record ? 'رقم قياسي جديد!' : r.boxes ? 'انتهت الجولة' : 'قرّبت! جرّب مرة ثانية'; document.querySelector('.big').classList.toggle('record', record);
  $('overBoxes').textContent = num(r.boxes); $('overBest').textContent = num(Math.max(was.best, r.score)); $('overTotal').textContent = num(was.total + r.score); $('overNote').textContent = store.online ? 'نحفظ نتيجتك' : '';
  count($('overScore'), r.score); show('over'); $('againBtn').focus({ preventScroll: true });
  if (record && was.best > 0) scene.celebrate();
  const out = await saving; if (id !== roundNo) return;
  const now = store.me(), after = levelOf(cfg, now.total); $('overTotal').textContent = num(now.total); $('overBest').textContent = num(now.best);
  const got = (out.badges || []).map(b => BADGES.find(x => x.id === b)?.name).filter(Boolean);
  $('overNote').textContent = out.status === 'review' ? 'نتيجتك تحت المراجعة قبل ما تنحسب' : out.status === 'rejected' ? 'ما انحسبت الجولة: ' + out.reason
    : after > level ? `صرت «${cfg.levels[after].name}»! مكافأة \u2066+${num(out.bonus)}\u2069` : got.length ? 'شارة جديدة: ' + got.join('، ') : store.online && !out.saved ? 'انقطع الاتصال، حفظناها على جهازك فقط' : '';
  if (after > level) { play.record(); scene.celebrate(); }
}

async function share() {
  const text = `كدّست ${num(s.boxes)} بوكس وجبت ${num(s.score)} نقطة في لعبة طابور! تقدر تكسر رقمي؟`, url = self === top ? location.origin + location.pathname : ''; // framed previews have no address worth sharing
  try { if (navigator.share) { await navigator.share({ title: 'لعبة طابور', text, ...(url && { url }) }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText((text + '\n' + url).trim()); $('overNote').textContent = 'انسخت النتيجة، الصقها لأصحابك'; } catch { $('overNote').textContent = 'المتصفح منع النسخ'; }
}

// Leaderboard: real rows from the server, or clearly marked samples when there is none
const SAMPLE = [['سعد', 4820, 610], ['نورة', 4310, 745], ['أبو فهد', 3275, 420], ['ريم', 2140, 390], ['خالد', 1660, 355], ['لمى', 980, 240]];
let asked = 0;
async function loadBoard(range) {
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.range === range));
  const list = $('boardList'), note = $('boardNote'), id = ++asked, m = store.me(); let rows, demo = false; note.className = ''; note.textContent = 'نحمّل الترتيب'; list.replaceChildren();
  if (!store.online) await store.connect();
  if (store.online) { try { rows = await store.board(range); } catch { if (id === asked) note.textContent = 'ما قدرنا نحمّل الترتيب، جرّب بعد شوي'; return; } }
  else { demo = true; const k = { day: .12, week: .45, month: 1 }[range]; rows = SAMPLE.map(([name, total, best]) => ({ name, total: Math.round(total * k / 5) * 5, best: Math.min(best, Math.round(total * k / 5) * 5) })); if (m.total) rows.push({ me: true, name: m.name + ' (أنت)', total: m.total, best: m.best }); rows.sort((a, b) => b.total - a.total); }
  if (id !== asked) return;
  note.className = demo ? 'demo' : ''; note.textContent = demo ? 'أسماء تجريبية للعرض فقط. الترتيب الحقيقي يظهر عند الاتصال بالخادم.' : rows.length ? '' : 'ما فيه نتائج لهذه الفترة. كن أول واحد!';
  list.replaceChildren(...rows.map((r, i) => { const li = el('li', r.me || r.id === m.id && m.id ? 'me' : ''), n = el('div', 'n', r.name); n.append(el('small', '', `أفضل نتيجة ${num(r.best)}`)); li.append(el('span', 'r', i + 1), n, el('span', 'p', num(r.total))); return li; }));
}
function how() {
  const m = store.me(), l = levelOf(cfg, m.total); $('howGrow').textContent = cfg.growEvery > 1 ? `كل ${cfg.growEvery} مضبوطة ورا بعض` : 'كل مرة تنزّله مضبوط'; $('howStage').textContent = cfg.stageEvery;
  $('levels').replaceChildren(...cfg.levels.map((x, i) => { const li = el('li', i === l ? 'now' : ''); li.append(el('span', '', x.name + (i === l ? ' (مستواك)' : '')), el('span', '', num(x.at) + ' نقطة')); return li; }));
  $('badges').replaceChildren(...BADGES.map(b => { const li = el('li', m.badges.includes(b.id) ? 'got' : ''); li.append(el('b', '', b.name), b.text); return li; }));
}
const say = x => { $('playerNote').textContent = x; };
const attempt = (f, ok) => async ev => { ev.preventDefault(); say('لحظة'); if (!store.online) await store.connect(); if (!store.online) return say('هذه الميزة تحتاج اتصال بالخادم'); try { await f(); paint(); say(ok); } catch (e) { say(e.message); } };

$('startBtn').onclick = $('againBtn').onclick = start; $('homeBtn').onclick = goHome; $('shareBtn').onclick = share;
$('boardBtn').onclick = () => { $('boardBox').showModal(); loadBoard('day'); };
document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => loadBoard(b.dataset.range); });
$('howBtn').onclick = () => { how(); $('howBox').showModal(); };
$('playerBtn').onclick = () => { const m = store.me(); $('nameInput').value = m.name.startsWith('ضيف') ? '' : m.name; $('codeOut').hidden = true; say(''); $('playerBox').showModal(); };
$('nameForm').onsubmit = attempt(() => store.rename($('nameInput').value), 'انحفظ لقبك');
$('codeBtn').onclick = attempt(async () => { $('codeOut').textContent = await store.makeCode(); $('codeOut').hidden = false; }, 'احفظ الرمز عندك، ما نعرضه مرة ثانية. ولو طلبت رمزاً جديداً يبطل القديم.');
$('restoreForm').onsubmit = attempt(async () => { await store.restore($('codeInput').value); $('codeInput').value = ''; }, 'رجعت نقاطك');
document.querySelectorAll('dialog').forEach(d => { d.addEventListener('click', e => { if (e.target === d || e.target.closest('.close')) d.close(); }); });
$('soundBtn').onclick = () => { sound.fx = store.data.fx = !sound.fx; store.save(); wake(); play.tap(); paint(); };
$('musicBtn').onclick = () => { store.data.music = !sound.music; store.save(); sound.music = store.data.music; wake(); setMusic(sound.music); paint(); };
addEventListener('pointerdown', e => { if (screen === 'play' && e.isPrimary && e.button === 0) { e.preventDefault(); tap(); } });
addEventListener('keydown', e => { if (screen === 'play' && !e.repeat && ['Space', 'Enter', 'ArrowDown'].includes(e.code)) { e.preventDefault(); tap(); } });
addEventListener('resize', () => { scene?.resize(); if (screen !== 'load') show(screen); });
addEventListener('contextmenu', e => { if (screen === 'play') e.preventDefault(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) rest(); else if (screen !== 'load' && (sound.fx || sound.music)) wake(); });
addEventListener('online', async () => { await store.connect(); store.prepare(); paint(); });

// One clock drives both the box you see and the time sent to the server. A hidden tab pauses it.
let prev = 0, slow = 0, seen = 0;
function loop(now) {
  const raw = now - prev, ms = Math.min(50, raw); prev = now;
  if (live) { t += ms; scene.move(position(cfg, s.boxes, t)); }
  scene.frame(ms / 1000);
  if (raw < 200 && ++seen > 60) { slow = slow * .97 + raw * .03; if (slow > 27) { scene.lower(); slow = 0; seen = 0; } }
  requestAnimationFrame(loop);
}
try {
  const net = store.connect(); scene = await createScene($('view'), k => { $('loadBar').style.width = k * 100 + '%'; });
  requestAnimationFrame(now => { prev = now; loop(now); }); paint(); show('home');
  const c = await net; if (c) { cfg = c.config; if (screen === 'home') paint(); store.prepare(); }
  window.__game = { state: () => ({ screen, t, live, s, ms: slow, ...scene.info() }), cfg: () => cfg };
} catch (e) { console.error(e); $('loadText').textContent = 'جهازك ما قدر يشغّل الرسوم ثلاثية الأبعاد. جرّب متصفح ثاني.'; }
