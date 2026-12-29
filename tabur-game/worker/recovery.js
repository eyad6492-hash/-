// Forgotten passwords: one-time links, and requests that the management handles.
import { phone as readPhone, passwordProblem } from '../public/js/forms.js';
import { json, fail, hash, random, seal, same, code, body, limit, clearLimit, note, source, smsReady, hashPassword } from './lib.js';
import { otpOn, sendOtp, verify } from './player.js';
import { sendText } from './sms.js';

const HOUR = 3600e3, OPEN = "('new','review','approved')";
export const event = (env, request, action, admin = null, text = null, when = '') => env.DB.prepare(`INSERT INTO password_request_events (request_id,admin_id,action,note,created_at) SELECT ?,?,?,?,? ${when}`).bind(request, admin, action, text, Date.now());
const account = (env, ph) => env.DB.prepare("SELECT * FROM users WHERE phone=? AND status<>'deleted' AND registered_at IS NOT NULL").bind(ph).first();
const needPhone = v => readPhone(v) || fail(400, 'phone', 'اكتب رقم جوال سعودي صحيح يبدأ بـ 05');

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
// The player hears about every change: by text when a provider is connected, and inside the game always
export const tellChanged = (env, ph) => smsReady(env) && ph ? sendText(env, ph, 'تغيّرت كلمة مرور حسابك في لعبة طابور. إذا ما كنت أنت، تواصل مع إدارة اللعبة فوراً.').catch(() => {}) : Promise.resolve();

export const routes = {
  // The answer is the same whether or not the number has an account
  'POST /api/forgot': async (req, env, url, ctx) => {
    const ph = needPhone((await body(req)).phone), src = await source(req, env);
    if (!await otpOn(env)) return json({ otp: false });
    await limit(req, env, 'forgot-ip:' + src, 10, HOUR);
    const p = await account(env, ph), text = await sendOtp(req, env, ph, 'reset', {}, !!p); ctx.waitUntil(text().catch(e => console.error('reset code', e.message)));
    return json({ otp: true });
  },
  'POST /api/forgot/verify': async (req, env) => {
    const b = await body(req), ph = needPhone(b.phone); await limit(req, env, 'forgot-try:' + await source(req, env), 30, HOUR);
    await verify(req, env, ph, 'reset', b.code); const p = await account(env, ph) || fail(400, 'otp', 'الرمز غير صحيح أو انتهت صلاحيته');
    return json({ token: (await issue(env, p.id, 'otp', 15 * 6e4)).token });
  },
  // The private recovery code from the player's own profile
  'POST /api/forgot/code': async (req, env) => {
    const b = await body(req), ph = needPhone(b.phone); await limit(req, env, 'login-ip:' + await source(req, env), 30, HOUR); await limit(req, env, 'code-try:' + ph, 8, HOUR);
    const p = await account(env, ph), c = String(b.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!same(p?.code_hash || '0'.repeat(64), await seal(env, 'code:' + c))) { await note(req, env, 'code_wrong', ph.slice(-3)); fail(401, 'code', 'الرقم أو رمز الاسترجاع غير صحيح'); }
    return json({ token: (await issue(env, p.id, 'code', 15 * 6e4)).token });
  },
  'POST /api/reset/check': async (req, env) => { const b = await body(req); await limit(req, env, 'reset-ip:' + await source(req, env), 40, HOUR); const r = await open(env, b.token); return json({ ok: true, phoneEnd: (r.phone || '').slice(-3), expires: r.expires_at }); },
  'POST /api/reset': async (req, env, url, ctx) => {
    const b = await body(req); await limit(req, env, 'reset-ip:' + await source(req, env), 40, HOUR);
    const r = await open(env, b.token), pass = await hashPassword(env, needPasswords(b, r.phone)), now = Date.now(), nonce = random(8), mine = 'EXISTS (SELECT 1 FROM password_resets WHERE token_hash=? AND used_nonce=?)', q = (s, ...v) => env.DB.prepare(`${s} AND ${mine}`).bind(...v, r.token_hash, nonce);
    const [won] = await env.DB.batch([
      env.DB.prepare('UPDATE password_resets SET used_at=?, used_nonce=? WHERE token_hash=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?').bind(now, nonce, r.token_hash, now),
      q(`UPDATE users SET password=?, password_at=?, failed_logins=0, notice_at=?${r.via === 'code' ? ', code_hash=NULL' : ''}${r.via === 'otp' ? ', phone_verified=1' : ''} WHERE id=?`, pass, now, now, r.user_id),
      q('DELETE FROM user_sessions WHERE user_id=?', r.user_id),
      q(`INSERT INTO password_request_events (request_id,action,created_at) SELECT id,'reset',? FROM password_requests WHERE user_id=? AND status IN ${OPEN}`, now, r.user_id),
      q(`UPDATE password_requests SET status='solved', updated_at=?, closed_at=? WHERE user_id=? AND status IN ${OPEN}`, now, now, r.user_id),
    ]);
    if (!won.meta.changes) fail(410, 'link_used', 'هذا الرابط استُخدم من قبل. اطلب رابطاً جديداً إذا احتجت.');
    await note(req, env, 'password_reset', r.user_id); await clearLimit(env, 'login:' + r.phone); ctx.waitUntil(tellChanged(env, r.phone)); return json({ ok: true });
  },

  // ---- help from the management
  'POST /api/help': async (req, env) => {
    const ph = needPhone((await body(req)).phone); await limit(req, env, 'help-ip:' + await source(req, env), 6, HOUR, 'أرسلت طلبات كثيرة، جرّب بعد ساعة');
    const p = await account(env, ph), now = Date.now(), ref = 'TB-' + code(8);
    // A number without an account gets the same answer; the management sees that nothing matches it
    const r = await env.DB.prepare(`INSERT INTO password_requests (ref,user_id,phone,created_at,updated_at) SELECT ?1,?2,?3,?4,?4 WHERE NOT EXISTS (SELECT 1 FROM password_requests WHERE status IN ${OPEN} AND (phone=?3 OR user_id=?2)) ON CONFLICT DO NOTHING RETURNING id`).bind(ref, p?.id ?? null, ph, now).first();
    if (!r) fail(409, 'open', 'فيه طلب مفتوح لهذا الرقم من قبل. تابعه برقمه المرجعي.');
    await event(env, r.id, 'created').run(); return json({ ref });
  },
  'POST /api/help/status': async (req, env) => { const r = await find(req, env, await body(req)); return json({ ref: r.ref, status: r.status, created: r.created_at, updated: r.updated_at, reason: r.status === 'rejected' ? r.reason : null, verified: !!r.verified_at, needCode: !r.verified_at && ['new', 'review'].includes(r.status) && r.check_expires > Date.now() }); },
  // Proof that the person asking holds the registered phone: the code the management sent to that number
  'POST /api/help/code': async (req, env) => {
    const b = await body(req), r = await find(req, env, b), now = Date.now();
    const t = await env.DB.prepare("UPDATE password_requests SET check_tries=check_tries+1 WHERE id=? AND check_hash IS NOT NULL AND check_expires>? AND check_tries<5 AND verified_at IS NULL AND status IN ('new','review') RETURNING check_hash").bind(r.id, now).first();
    if (!t || !same(t.check_hash, await seal(env, `check:${r.id}:${String(b.code ?? '').replace(/\D/g, '')}`))) { await note(req, env, 'otp_wrong', (r.phone || '').slice(-3)); fail(400, 'otp', 'الرمز غير صحيح أو انتهت صلاحيته'); }
    await env.DB.batch([env.DB.prepare("UPDATE password_requests SET verified_at=?, verified_how='code', check_hash=NULL, updated_at=? WHERE id=? AND verified_at IS NULL").bind(now, now, r.id), event(env, r.id, 'code_ok', null, null, 'WHERE changes()=1')]);
    return json({ ok: true });
  },
};
async function find(req, env, b) {
  await limit(req, env, 'help-look:' + await source(req, env), 40, HOUR); const ph = readPhone(b.phone), c = String(b.ref ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^TB(?=.{8}$)/, '');
  return ph && c.length === 8 && await env.DB.prepare('SELECT * FROM password_requests WHERE ref=? AND phone=?').bind('TB-' + c, ph).first() || fail(404, 'none', 'ما لقينا طلباً بهذا الرقم المرجعي والجوال');
}
export { needPasswords };
