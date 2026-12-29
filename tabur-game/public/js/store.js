// Talks to the game server. A copy opened without one is a preview: progress stays on this device.
import { addToTotal, BADGES } from './rules.js';
const KEY = 'tabur-game-v1', fresh = () => ({ fx: true, music: false, server: false, ref: null, pending: [], local: { total: 0, best: 0, bestBoxes: 0, rounds: 0, level: 0, badges: [] }, cache: null });
export const data = (() => { try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return fresh(); } })();
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode: play goes on unsaved */ } };
export let mode = 'preview', info = null;      // server, down (server unreachable) or preview

export async function call(method, path, body, ms = 9000) {
  const r = await fetch('api/' + path, { method, signal: AbortSignal.timeout(ms), headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  if (!(r.headers.get('content-type') || '').includes('json')) throw Object.assign(new Error('الخادم غير متصل'), { code: 'offline' });
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.message || 'صار خطأ'), { code: j.error, fields: j.fields }); return j;
}
export const post = (path, body = {}) => call('POST', path, body);
export const take = p => { data.cache = p; if (p?.registered) data.known = true; save(); };

export async function connect() {
  try {
    info = await call('GET', 'config'); mode = 'server'; data.server = true;
    await refresh(); flush(); return info;
  } catch { mode = data.server || /(^|\.)taburbox\.com$/.test(location.hostname) ? 'down' : 'preview'; return null; }
}
export async function refresh() { try { take((await call('GET', 'me')).player); } catch (e) { if (e.code !== 'auth') throw e; take(null); } }

const NEW = { name: 'لاعب جديد', registered: false, total: 0, best: 0, bestBoxes: 0, rounds: 0, level: 0, badges: [] };
export const me = () => mode === 'preview' ? { ...NEW, name: 'ضيف', ...data.local } : data.cache || NEW;
export const mustRegister = () => mode !== 'preview' && !me().registered && !info?.guests;

let ready = null;
const ticket = () => call('POST', 'round/start', {}).then(r => ({ ...r, at: Date.now() }));
export function prepare() { if (mode === 'server' && data.cache && !ready) { const p = ticket(); ready = p; p.catch(() => { if (ready === p) ready = null; }); } }
export function forget() { ready = null; }
export async function begin() {
  if (mode === 'down') await connect();
  if (mode === 'preview') return null;
  if (mode === 'down') throw new Error('ما فيه اتصال بالخادم. تأكد من الإنترنت وجرّب.');
  if (!data.cache && info.guests) take((await post('guest')).player);
  const p = ready; ready = null;
  try { const r = p && await p; if (r && Date.now() - r.at < 12 * 3600e3) return r; } catch (e) { if (typeof e.code === 'string' && e.code !== 'offline') throw e; }
  try { return await ticket(); } catch (e) { throw typeof e.code === 'string' && e.code !== 'offline' ? e : new Error('ما فيه اتصال بالخادم. تأكد من الإنترنت وجرّب.'); }
}

// A finished round is written down first, so a lost connection never loses it.
async function deliver(x, tries) {
  for (let i = 0; i < tries; i++) {
    try { const r = await call('POST', 'round/finish', { round: x.round, drops: x.drops }); data.pending = data.pending.filter(y => y.round !== x.round); take(r.player); return { ...r, saved: true }; }
    catch (e) {
      if (['round', 'banned', 'auth'].includes(e.code)) { data.pending = data.pending.filter(y => y.round !== x.round); save(); return { status: 'rejected', reason: e.message, bonus: 0, badges: [] }; }
      if (i < tries - 1) await new Promise(k => setTimeout(k, 700 * 2 ** i));
    }
  }
  return null;
}
let flushing = false;
export async function flush() { if (flushing) return; flushing = true; for (const x of [...data.pending]) await deliver(x, 1); flushing = false; }
export async function finish(round, drops, s, c) {
  if (round) { const x = { round: round.round, drops }; data.pending.push(x); save(); return await deliver(x, 4) || { status: 'waiting', bonus: 0, badges: [] }; }
  const l = data.local, a = addToTotal(c, l.total, l.level, s.score), badges = BADGES.filter(b => !l.badges.includes(b.id) && b.ok(s)).map(b => b.id);
  Object.assign(l, { total: a.total, level: a.level, best: Math.max(l.best, s.score), bestBoxes: Math.max(l.bestBoxes, s.boxes), boxes: (l.boxes || 0) + s.boxes, rounds: l.rounds + 1, badges: [...l.badges, ...badges] }); save();
  return { status: 'done', saved: false, score: s.score, boxes: s.boxes, bonus: a.bonus, badges };
}
