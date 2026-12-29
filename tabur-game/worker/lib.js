import { DEFAULTS } from '../public/js/rules.js';
export const DAY = 864e5, KSA = 3 * 3600e3;
export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
export class Fail extends Error { constructor(status, code, text, extra) { super(text); Object.assign(this, { status, code, extra }); } }
export const fail = (status, code, text, extra) => { throw new Fail(status, code, text, extra); };

const enc = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const hash = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
// Keyed hash: useless to anyone who has the database but not APP_SECRET
export async function seal(env, s) {
  if (!env.APP_SECRET || env.APP_SECRET.length < 32) throw new Error('APP_SECRET is missing or shorter than 32 characters');
  const k = await crypto.subtle.importKey('raw', enc.encode(env.APP_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(s)));
}
export function same(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
export function code(n) { const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', r = []; while (r.length < n) for (const x of crypto.getRandomValues(new Uint8Array(32))) if (x < 248 && r.length < n) r.push(abc[x % 31]); return r.join(''); }

// Passwords: salted PBKDF2 at the most rounds Workers allows, over a value keyed with APP_SECRET
async function derive(env, pass, salt, n) {
  const k = await crypto.subtle.importKey('raw', enc.encode(await seal(env, 'password:' + pass)), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: n }, k, 256));
}
export async function hashPassword(env, pass) { const salt = random(16); return `pbkdf2$100000$${salt}$${await derive(env, pass, salt, 100000)}`; }
export async function checkPassword(env, pass, stored) { const [, n, salt, h] = stored.split('$'); return same(await derive(env, pass, salt, +n), h); }
export const NOBODY = 'pbkdf2$100000$00000000000000000000000000000000$' + '0'.repeat(64);   // same work for an unknown username

export async function body(req) {
  if (!(req.headers.get('content-type') || '').includes('application/json')) fail(415, 'type', 'طلب غير صحيح');
  const t = await req.text(); if (t.length > 20000) fail(413, 'size', 'الطلب كبير');
  try { const v = JSON.parse(t || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* below */ }
  fail(400, 'json', 'طلب غير صحيح');
}
export const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find(x => x.startsWith(name + '='))?.slice(name.length + 1) || '';
export const setCookie = (name, v, maxAge, strict) => ({ 'set-cookie': `${name}=${v}; Path=/; HttpOnly; Secure; SameSite=${strict ? 'Strict' : 'Lax'}; Max-Age=${maxAge}` });

export const ip = req => req.headers.get('cf-connecting-ip') || 'local';
export const source = async (req, env) => (await seal(env, 'ip:' + ip(req))).slice(0, 16);
export async function note(req, env, kind, subject = null) { await env.DB.prepare('INSERT INTO security_events (kind,source,subject,created_at) VALUES (?,?,?,?)').bind(kind, await source(req, env), subject, Date.now()).run(); }
// Counts one use of key and refuses past max uses in the window
export async function limit(req, env, key, max, ms, text = 'محاولات كثيرة، انتظر شوي وجرّب مرة ثانية') {
  const now = Date.now();
  const n = await env.DB.prepare('INSERT INTO rate_limits VALUES (?1,1,?2) ON CONFLICT(key) DO UPDATE SET n=CASE WHEN reset_at<=?3 THEN 1 ELSE n+1 END, reset_at=CASE WHEN reset_at<=?3 THEN ?2 ELSE reset_at END RETURNING n').bind(key, now + ms, now).first('n');
  if (n === max + 1) await note(req, env, 'rate_limit', key.split(':')[0]);
  if (n > max) fail(429, 'slow', text);
}
export const clearLimit = (env, key) => env.DB.prepare('DELETE FROM rate_limits WHERE key=?').bind(key).run();

export const setting = async (env, key) => JSON.parse((await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first('value')) || '{}');
export const saveSetting = (env, key, v) => env.DB.prepare('INSERT INTO settings VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2').bind(key, JSON.stringify(v));
export const config = async env => ({ ...DEFAULTS, ...(await setting(env, 'config')) });
export const PLATFORM = { otp: false, guests: false, contactName: '', contactEmail: '', contactPhone: '' };
export const platform = async env => ({ ...PLATFORM, ...(await setting(env, 'platform')) });
export const smsReady = env => !!(env.SMS_TOKEN && env.SMS_SENDER);

// Start of the current day, week (from Sunday) or month in Riyadh
export function since(range, now = Date.now()) {
  const d = new Date(now + KSA), day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (range === 'day') return day - KSA;
  if (range === 'week') return day - d.getUTCDay() * DAY - KSA;
  if (range === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - KSA;
  return 0;
}
// What the public may see: the chosen nickname, or the first name alone
export const publicName = u => u.nick || u.name.split(' ')[0];

export async function board(env, { from = 0, to = 9e15, city = null, season = null, limit: n = 50 }) {
  const { results } = await env.DB.prepare(`SELECT u.id, u.name, u.nick, u.city, SUM(s.points) total, MAX(CASE WHEN s.kind='round' THEN s.points ELSE 0 END) best
    FROM scores s JOIN users u ON u.id=s.user_id WHERE s.created_at>=?1 AND s.created_at<?2 AND (?3 IS NULL OR s.season=?3) AND (?4 IS NULL OR u.city=?4) AND u.status='active' AND u.hidden=0
    GROUP BY u.id HAVING SUM(s.points)>0 ORDER BY total DESC, best DESC, u.created_at LIMIT ?5`).bind(from, to, season, city, n).all();
  return results;
}
