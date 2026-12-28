// Talks to the game server. When there is none, progress stays on this device.
import { addToTotal, BADGES } from './rules.js';
const KEY = 'tabur-game-v1', fresh = () => ({ token: null, fx: true, music: false, seen: false, local: { total: 0, best: 0, bestBoxes: 0, rounds: 0, level: 0, badges: [] }, cache: null });
export const data = (() => { try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return fresh(); } })();
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode: play goes on unsaved */ } };
export let online = false;

export async function call(method, path, body, ms = 8000) {
  const r = await fetch('api/' + path, { method, signal: AbortSignal.timeout(ms), headers: { 'content-type': 'application/json', ...(data.token ? { authorization: 'Bearer ' + data.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!(r.headers.get('content-type') || '').includes('json')) throw Object.assign(new Error('الخادم غير متصل'), { code: 'offline' });
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.message || 'صار خطأ'), { code: j.error }); return j;
}
const take = p => { data.cache = p; save(); };

export async function connect() {
  try {
    const c = await call('GET', 'config'); online = true;
    if (data.token) { try { take((await call('GET', 'me')).player); } catch (e) { if (e.code !== 'auth') throw e; data.token = null; data.cache = null; save(); } }
    return c;
  } catch { online = false; return null; }
}
async function ensure() { if (!data.token) { const r = await call('POST', 'player'); data.token = r.token; take(r.player); } }

// What the player sees: the server's numbers plus rounds played on this device without a connection.
export function me() {
  const s = data.cache, l = data.local; if (!s) return { name: 'ضيف', ...l };
  return { ...s, total: s.total + l.total, best: Math.max(s.best, l.best), bestBoxes: Math.max(s.bestBoxes, l.bestBoxes), rounds: s.rounds + l.rounds, level: Math.max(s.level, l.level), badges: [...new Set([...s.badges, ...l.badges])] };
}

let ready = null;
export function prepare() { if (online && !ready) { const p = ensure().then(() => call('POST', 'round/start')).then(r => ({ ...r, at: Date.now() })); ready = p; p.catch(() => { if (ready === p) ready = null; }); } }
export async function begin() {
  prepare(); const p = ready; ready = null; if (!p) return null;
  try { const r = await Promise.race([p, new Promise(ok => setTimeout(ok, 1800))]); if (r && Date.now() - r.at < 2 * 3600e3) return r; if (r) { prepare(); const q = ready; ready = null; return await q; } }
  catch (e) { if (e.code === 'closed' || e.code === 'slow') throw e; }
  return null;
}
export async function finish(round, drops, s, c) {
  if (round) for (let i = 0; i < 4; i++) {
    try { const r = await call('POST', 'round/finish', { round: round.round, drops }); take(r.player); return { ...r, saved: true }; }
    catch (e) { if (typeof e.code === 'string' && e.code !== 'server' && e.code !== 'busy' && e.code !== 'offline') break; await new Promise(k => setTimeout(k, 700 * 2 ** i)); }
  }
  const l = data.local, a = addToTotal(c, l.total, l.level, s.score), badges = BADGES.filter(b => !l.badges.includes(b.id) && b.ok(s)).map(b => b.id);
  Object.assign(l, { total: a.total, level: a.level, best: Math.max(l.best, s.score), bestBoxes: Math.max(l.bestBoxes, s.boxes), rounds: l.rounds + 1, badges: [...l.badges, ...badges] }); save();
  return { status: 'done', saved: false, score: s.score, boxes: s.boxes, bonus: a.bonus, badges };
}
export async function rename(name) { await ensure(); take((await call('POST', 'name', { name })).player); }
export async function makeCode() { await ensure(); const r = await call('POST', 'account/code'); take({ ...data.cache, saved: true }); return r.code; }
export async function restore(code) { const r = await call('POST', 'account/restore', { code }); data.token = r.token; ready = null; take(r.player); }
export const board = range => call('GET', 'leaderboard?range=' + range).then(r => r.rows);
