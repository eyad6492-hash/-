import * as store from './store.js';
import { $, num, el, cityBox } from './ui.js';
// Real rows from the server. A preview without a server shows samples and says so.
const SAMPLE = [['سعد', 'الرياض', 4820, 610], ['نورة', 'جدة', 4310, 745], ['أبو فهد', 'الدمام', 3275, 420], ['ريم', 'أبها', 2140, 390], ['خالد', 'الرياض', 1660, 355], ['لمى', 'جدة', 980, 240]];
let range = 'day', asked = 0, timer, city;
const ranges = () => document.querySelectorAll('#boardBox [data-range]');

async function load(quiet) {
  ranges().forEach(b => b.setAttribute('aria-pressed', b.dataset.range === range));
  const list = $('boardList'), note = $('boardNote'), id = ++asked, m = store.me(); let rows, demo = false;
  if (!quiet) { note.className = ''; note.textContent = 'نحمّل الترتيب'; list.replaceChildren(); }
  if (store.mode === 'down') await store.connect();
  if (store.mode === 'preview') {
    demo = true; const k = { day: .12, week: .45, month: 1, all: 1.6 }[range]; rows = SAMPLE.map(([name, c, total, best]) => ({ name, city: c, total: Math.round(total * k / 5) * 5, best: Math.min(best, Math.round(total * k / 5) * 5) })).filter(r => !city.value || r.city === city.value);
    if (m.total && !city.value) rows.push({ me: true, name: 'أنت', total: m.total, best: m.best }); rows.sort((a, b) => b.total - a.total);
  } else try { const r = await store.call('GET', `leaderboard?range=${range}&city=${encodeURIComponent(city.value)}`); rows = r.rows; if (range === 'cup' && r.competition) note.dataset.about = r.competition.about; }
  catch { if (id === asked && !quiet) note.textContent = 'ما قدرنا نحمّل الترتيب، جرّب بعد شوي'; return; }
  if (id !== asked) return;
  note.className = demo ? 'demo' : ''; note.textContent = demo ? 'أسماء تجريبية للعرض فقط. الترتيب الحقيقي في النسخة الرسمية.' : !rows.length ? 'ما فيه نتائج هنا للحين. كن أول واحد!' : range === 'cup' ? note.dataset.about || '' : '';
  list.replaceChildren(...rows.map((r, i) => { const n = el('div', 'n', r.name + (r.me && r.name !== 'أنت' ? ' (أنت)' : '')); n.append(el('small', '', [r.city, `أفضل نتيجة ${num(r.best)}`].filter(Boolean).join(' · '))); return el('li', r.me ? 'me' : '', el('span', 'r', i + 1), n, el('span', 'p', num(r.total))); }));
}
export function openBoard() {
  const c = store.info?.competition, b = $('cupBtn'); b.hidden = !c; if (c) b.textContent = 'مسابقة: ' + c.title; else if (range === 'cup') range = 'day';
  if (!$('boardBox').open) $('boardBox').showModal(); load(); clearInterval(timer); timer = setInterval(() => { if (!document.hidden && store.mode === 'server') load(true); }, 15000);
}
export function initBoard() {
  city = cityBox($('boardCity'), { any: 'كل المدن', onpick: () => load() }); city.set('');
  ranges().forEach(b => { b.onclick = () => { range = b.dataset.range; load(); }; });
  $('boardBox').addEventListener('close', () => clearInterval(timer));
}
