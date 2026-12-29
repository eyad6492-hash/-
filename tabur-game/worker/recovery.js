// Forgotten passwords: one-time links, and requests that the management handles.
import { phone as readPhone, passwordProblem, text } from '../public/js/forms.js';
import { json, fail, hash, random, code, body, limit, clearLimit, note, source, hashPassword } from './lib.js';

const HOUR = 3600e3, OPEN = "('new','review','approved')";
export const event = (env, request, action, admin = null, text = null, when = '') => env.DB.prepare(`INSERT INTO password_request_events (request_id,admin_id,action,note,created_at) SELECT ?,?,?,?,? ${when}`).bind(request, admin, action, text, Date.now());
const account = (env, ph) => env.DB.prepare("SELECT * FROM users WHERE phone=? AND status<>'deleted' AND registered_at IS NOT NULL").bind(ph).first();

// A new link stops every earlier one of the same player
export async function issue(env, user, via, ms, { admin = null, request = null, extra = [] } = {}) {
  const t = random(32), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('UPDATE password_resets SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL').bind(now, user),
    env.DB.prepare('INSERT INTO password_resets (token_hash,user_id,request_id,via,admin_id,created_at,expires_at) VALUES (?,?,?,?,?,?,?)').bind(await hash(t), user, request, via, admin, now, now + ms), ...extra]);
  return { token: t, expires: now + ms };
}
async function open(env, token) {
  const r = await env.DB.prepare("SELECT r.*, u.phone, u.status FROM password_resets r JOIN users u ON u.id=r.user_id WHERE r.token_hash=?").bind(await hash(String(token || '').slice(0, 100))).first();
  if (!r || r.revoked_at || r.status === 'deleted') fail(410, 'link', 'هذا الرابط غير صالح. اطلب رابطاً جديداً.');
  if (r.used_at) fail(410, 'link_used', 'هذا الرابط استُخدم من قبل. اطلب رابطاً جديداً إذا احتجت.');
  if (r.expires_at <= Date.now()) fail(410, 'link_expired', 'انتهت صلاحية هذا الرابط. اطلب رابطاً جديداً.');
  return r;
}
export function readPasswords(b, ph) {
  const bad = {}, p = String(b.password ?? ''), e = passwordProblem(p, ph); if (e) bad.password = e; if (!e && p !== String(b.confirm ?? '')) bad.confirm = 'كلمتا المرور غير متطابقتين'; return { password: p, bad };
}
const needPasswords = (b, ph) => { const { password, bad } = readPasswords(b, ph); if (Object.keys(bad).length) fail(400, 'form', Object.values(bad)[0], { fields: bad }); return password; };
// Closes the open request of a player who has just chosen a new password
export const solve = (env, user, when = '', ...v) => { const now = Date.now(); return [
  env.DB.prepare(`INSERT INTO password_request_events (request_id,action,created_at) SELECT id,'reset',? FROM password_requests WHERE user_id=? AND status IN ${OPEN} ${when}`).bind(now, user, ...v),
  env.DB.prepare(`UPDATE password_requests SET status='solved', updated_at=?, closed_at=? WHERE user_id=? AND status IN ${OPEN} ${when}`).bind(now, now, user, ...v)]; };
// A password from the management: works for a day, and only to choose another. Signs out every device.
export const TEMP_MS = 24 * HOUR;
export async function setTemporary(env, p, password, extra) {
  const e = passwordProblem(password, p.phone); if (e) fail(400, 'password', e); const now = Date.now(), h = await hashPassword(env, password);
  await env.DB.batch([env.DB.prepare('UPDATE users SET password=?, password_at=?, temp_until=?, failed_logins=0, notice_at=NULL WHERE id=?').bind(h, now, now + TEMP_MS, p.id), env.DB.prepare('DELETE FROM user_sessions WHERE user_id=?').bind(p.id), env.DB.prepare('UPDATE password_resets SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL').bind(now, p.id), ...extra]);
  await clearLimit(env, 'login:' + p.phone); return now + TEMP_MS;
}

export const routes = {
  'POST /api/reset/check': async (req, env) => { const b = await body(req); await limit(req, env, 'reset-ip:' + await source(req, env), 40, HOUR); const r = await open(env, b.token); return json({ ok: true, phoneEnd: (r.phone || '').slice(-3), expires: r.expires_at }); },
  'POST /api/reset': async (req, env) => {
    const b = await body(req); await limit(req, env, 'reset-ip:' + await source(req, env), 40, HOUR);
    const r = await open(env, b.token), pass = await hashPassword(env, needPasswords(b, r.phone)), now = Date.now(), nonce = random(8), mine = 'EXISTS (SELECT 1 FROM password_resets WHERE token_hash=? AND used_nonce=?)', q = (s, ...v) => env.DB.prepare(`${s} AND ${mine}`).bind(...v, r.token_hash, nonce);
    const [won] = await env.DB.batch([
      env.DB.prepare('UPDATE password_resets SET used_at=?, used_nonce=? WHERE token_hash=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?').bind(now, nonce, r.token_hash, now),
      q(`UPDATE users SET password=?, password_at=?, temp_until=NULL, failed_logins=0, notice_at=? WHERE id=?`, pass, now, now, r.user_id),
      q('DELETE FROM user_sessions WHERE user_id=?', r.user_id),
      ...solve(env, r.user_id, 'AND ' + mine, r.token_hash, nonce),
    ]);
    if (!won.meta.changes) fail(410, 'link_used', 'هذا الرابط استُخدم من قبل. اطلب رابطاً جديداً إذا احتجت.');
    await note(req, env, 'password_reset', r.user_id); await clearLimit(env, 'login:' + r.phone); return json({ ok: true });
  },

  // ---- help from the management
  'POST /api/help': async (req, env) => {
    const b = await body(req), ph = readPhone(b.phone), name = text(b.name, 2, 60), details = text(b.details, 5, 500), bad = {};
    if (!ph) bad.phone = 'اكتب رقم جوال سعودي صحيح يبدأ بـ 05'; if (!name) bad.name = 'اكتب اسمك'; if (!details) bad.details = 'اكتب وصفاً قصيراً للمشكلة'; if (Object.keys(bad).length) fail(400, 'form', Object.values(bad)[0], { fields: bad });
    await limit(req, env, 'help-ip:' + await source(req, env), 6, HOUR, 'أرسلت طلبات كثيرة، جرّب بعد ساعة');
    const p = await account(env, ph), now = Date.now(), ref = 'TB-' + code(8);
    // A number without an account gets the same answer; the management sees that nothing matches it
    const r = await env.DB.prepare(`INSERT INTO password_requests (ref,user_id,phone,created_at,updated_at,player_name,details) SELECT ?1,?2,?3,?4,?4,?5,?6 WHERE NOT EXISTS (SELECT 1 FROM password_requests WHERE status IN ${OPEN} AND (phone=?3 OR user_id=?2)) ON CONFLICT DO NOTHING RETURNING id`).bind(ref, p?.id ?? null, ph, now, name, details).first();
    if (!r) fail(409, 'open', 'فيه طلب مفتوح لهذا الرقم من قبل. تابعه برقمه المرجعي.');
    await event(env, r.id, 'created').run(); return json({ ref });
  },
  'POST /api/help/status': async (req, env) => { const r = await find(req, env, await body(req)); return json({ ref: r.ref, status: r.status, created: r.created_at, updated: r.updated_at, reason: r.status === 'rejected' ? r.reason : null }); },
};
async function find(req, env, b) {
  await limit(req, env, 'help-look:' + await source(req, env), 40, HOUR); const ph = readPhone(b.phone), c = String(b.ref ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^TB(?=.{8}$)/, '');
  return ph && c.length === 8 && await env.DB.prepare('SELECT * FROM password_requests WHERE ref=? AND phone=?').bind('TB-' + c, ph).first() || fail(404, 'none', 'ما لقينا طلباً بهذا الرقم المرجعي والجوال');
}
export { needPasswords };
