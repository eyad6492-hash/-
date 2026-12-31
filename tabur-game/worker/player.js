import { BADGES, replay, addToTotal } from '../public/js/rules.js';
import { phone as readPhone, city as readCity, text, fullName, CITIES } from '../public/js/forms.js';
import { json, fail, hash, random, seal, same, code, body, cookie, setCookie, limit, clearLimit, note, source, setting, config, platform, since, publicName, board, hashPassword, checkPassword, DAY } from './lib.js';
import { readPasswords, needPasswords, solve } from './recovery.js';

const COOKIE = '__Host-tabur', STAY = 30 * 86400, OPEN_MS = DAY, CONSENT = '2026-12';

async function player(req, env, any) {
  const t = cookie(req, COOKIE), now = Date.now();
  const p = t && await env.DB.prepare("SELECT u.* FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status<>'deleted'").bind(await hash(t), now).first();
  if (!p) return any ? null : fail(401, 'auth', 'سجّل دخولك أول');
  return p;
}
const allowed = p => { if (p.status === 'banned') fail(403, 'banned', 'حسابك موقوف. تواصل مع إدارة اللعبة.'); if (p.temp_until) fail(403, 'must_change', 'اختر كلمة مرور جديدة أول'); return p; };
const view = p => ({ registered: !!p.registered_at, status: p.status, name: publicName(p), fullName: p.registered_at ? p.name : '', nick: p.nick || '', city: p.city, phoneEnd: p.phone ? p.phone.slice(-3) : '', 
  total: p.total, best: p.best, bestBoxes: p.best_boxes, boxes: p.boxes, rounds: p.rounds, level: p.level, badges: JSON.parse(p.badges), invite: p.invite, joined: p.registered_at || p.created_at, hasPassword: !!p.password, mustChange: !!p.temp_until, passwordAt: p.password_at, notice: p.notice_at });
const fresh = (env, id) => env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();

async function login(env, id, data = {}) {
  const t = random(32), now = Date.now();
  await env.DB.prepare('INSERT INTO user_sessions VALUES (?,?,?,?)').bind(await hash(t), id, now, now + STAY * 1000).run();
  return json({ player: view(await fresh(env, id)), ...data }, 200, setCookie(COOKIE, t, STAY));
}

function form(b) {
  const f = { name: fullName(b.name), phone: readPhone(b.phone), city: readCity(b.city), nick: b.nick ? text(b.nick, 2, 16) : null }, bad = {};
  if (!f.name) bad.name = 'اكتب اسمك الأول والأخير'; if (!f.phone) bad.phone = 'اكتب رقم جوال سعودي صحيح يبدأ بـ 05'; if (!f.city) bad.city = 'اختر مدينتك من القائمة';
  if (b.nick && !f.nick) bad.nick = 'من حرفين إلى 16 حرف'; if (b.consent !== true) bad.consent = 'لازم توافق على السياسة والشروط';
  const p = readPasswords(b, f.phone); Object.assign(bad, p.bad);
  if (Object.keys(bad).length) fail(400, 'form', Object.values(bad)[0], { fields: bad }); return [f, p.password];
}
// Says no more than it must about whose number it is
const TAKEN = 'ما نقدر نستخدم هذا الرقم لحساب جديد. إذا هو رقمك، سجّل دخولك أو اختر «نسيت كلمة المرور؟».';
async function taken(env, phone) {
  if (await env.DB.prepare('SELECT 1 FROM blocked_phones WHERE phone_hash=?').bind(await seal(env, 'phone:' + phone)).first()) fail(409, 'exists', TAKEN);
  if (await env.DB.prepare('SELECT 1 FROM users WHERE phone=?').bind(phone).first()) fail(409, 'exists', TAKEN);
}
async function create(req, env, f) {
  const policy = (await setting(env, 'privacy')).version, agreed = policy ? 'v' + policy : CONSENT;   // which text was agreed to
  const now = Date.now(), old = await player(req, env, true), up = old && !old.registered_at && old.status === 'active', id = up ? old.id : crypto.randomUUID();
  const by = f.invite ? await env.DB.prepare("SELECT id FROM users WHERE invite=? AND id<>? AND status='active'").bind(String(f.invite).slice(0, 12), id).first('id') : null;
  try {
    // A guest who registers keeps the points already earned
    if (up) await env.DB.prepare('UPDATE users SET name=?, nick=COALESCE(?,nick), phone=?, city=?, invited_by=?, consent_version=?, consent_at=?, registered_at=?, seen_at=?, password=?, password_at=?, last_login_at=? WHERE id=?').bind(f.name, f.nick, f.phone, f.city, by, agreed, now, now, now, f.hash, now, now, id).run();
    else await env.DB.prepare('INSERT INTO users (id,name,nick,phone,city,invite,invited_by,consent_version,consent_at,registered_at,created_at,seen_at,password,password_at,last_login_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, f.name, f.nick, f.phone, f.city, code(7), by, agreed, now, now, now, now, f.hash, now, now).run();
  } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'exists', TAKEN); throw e; }
  return login(env, id);
}
function check(c, r, drops, now) {
  if (!Array.isArray(drops) || !drops.length || drops.length > 2000 || !drops.every(t => Number.isInteger(t) && t >= 60 && t < 6e5)) return { reason: 'بيانات الجولة غير صحيحة' };
  const s = replay(c, drops);
  if (!s || !s.over) return { reason: 'الجولة غير مكتملة' };
  if (drops.reduce((a, b) => a + b, 0) > now - r.started_at + 1500) return { reason: 'وقت الجولة غير منطقي' };
  if (now - r.started_at > OPEN_MS) return { reason: 'انتهت صلاحية الجولة' };
  return { s, review: s.boxes >= 30 && s.perfects / s.boxes > .92 ? 'دقة غير معتادة' : null };
}
async function finish(req, env) {
  const me = allowed(await player(req, env)), b = await body(req), now = Date.now();
  for (let tries = 0; tries < 4; tries++) {
    const r = await env.DB.prepare('SELECT * FROM game_sessions WHERE id=? AND user_id=?').bind(String(b.round), me.id).first();
    if (!r) fail(404, 'round', 'الجولة غير موجودة');
    const p = await fresh(env, me.id);
    // The same round sent twice gets its first answer again and adds nothing.
    if (r.status !== 'open') return json({ status: r.status, score: r.score, boxes: r.boxes, bonus: r.bonus, reason: r.reason, repeat: true, player: view(p) });
    const c = JSON.parse(r.config), v = check(c, r, b.drops, now);
    if (!v.s || v.review) {
      const st = v.s ? 'review' : 'rejected';
      const w = await env.DB.prepare("UPDATE game_sessions SET status=?, finished_at=?, drops=?, boxes=?, best_combo=?, score=?, bonus=0, reason=? WHERE id=? AND status='open'")
        .bind(st, now, JSON.stringify(b.drops ?? null).slice(0, 16000), v.s?.boxes ?? 0, v.s?.bestCombo ?? 0, v.s?.score ?? 0, v.reason || v.review, r.id).run();
      if (w.meta.changes) await note(req, env, 'round_' + st, me.id);
      return json({ status: st, score: v.s?.score ?? 0, boxes: v.s?.boxes ?? 0, bonus: 0, reason: v.reason || v.review, player: view(p) });
    }
    const out = await credit(env, r, p, v.s, b.drops, now, 'open');
    if (out) return json(out);
  }
  fail(409, 'busy', 'حاول مرة ثانية');
}
// All writes succeed together or not at all, and only while the round is uncounted.
export async function credit(env, r, p, s, drops, now, from, extra = []) {
  const add = addToTotal(await config(env), p.total, p.level, s.score), at = r.finished_at || now;
  const have = JSON.parse(p.badges), got = BADGES.filter(x => !have.includes(x.id) && x.ok(s)).map(x => x.id), DB = env.DB;
  const done = `EXISTS(SELECT 1 FROM game_sessions WHERE id=?1 AND status='done')`;
  try {
    const [a] = await DB.batch([
      DB.prepare('UPDATE users SET total=?, level=?, best=MAX(best,?), best_boxes=MAX(best_boxes,?), boxes=boxes+?, rounds=rounds+1, badges=?, seen_at=? WHERE id=? AND rounds=? AND total=? AND EXISTS(SELECT 1 FROM game_sessions WHERE id=? AND status=?)')
        .bind(add.total, add.level, s.score, s.boxes, s.boxes, JSON.stringify([...have, ...got]), now, p.id, p.rounds, p.total, r.id, from),
      DB.prepare("UPDATE game_sessions SET status='done', finished_at=?, drops=?, boxes=?, best_combo=?, score=?, bonus=? WHERE id=? AND status=? AND changes()=1").bind(at, JSON.stringify(drops), s.boxes, s.bestCombo, s.score, add.bonus, r.id, from),
      DB.prepare(`INSERT INTO scores (session_id,user_id,kind,points,season,created_at) SELECT ?1,?2,'round',?3,?4,?5 WHERE changes()=1`).bind(r.id, p.id, s.score, r.season, at),
      ...(add.bonus ? [DB.prepare(`INSERT INTO scores (session_id,user_id,kind,points,season,created_at) SELECT ?1,?2,'bonus',?3,?4,?5 WHERE changes()=1 AND ${done}`).bind(r.id, p.id, add.bonus, r.season, at)] : []),
      ...extra,
    ]);
    if (!a.meta.changes) return null;
  } catch (e) { if (/UNIQUE|retry/.test(e.message)) return null; throw e; }
  return { status: 'done', score: s.score, boxes: s.boxes, bonus: add.bonus, badges: got, record: s.score > p.best, player: view(await fresh(env, p.id)) };
}

const rank = async (env, p) => p.status !== 'active' || p.hidden || !p.total ? null : 1 + await env.DB.prepare("SELECT COUNT(*) n FROM users WHERE status='active' AND hidden=0 AND (total>?1 OR total=?1 AND (best>?2 OR best=?2 AND created_at<?3))").bind(p.total, p.best, p.created_at).first('n');
const now = () => Date.now();
const competition = env => env.DB.prepare('SELECT id,title,about,starts_at,ends_at FROM competitions WHERE active=1 AND starts_at<=?1 AND ends_at>?1 ORDER BY starts_at DESC LIMIT 1').bind(now()).first();

export const routes = {
  'GET /api/config': async (req, env) => { const p = await platform(env); return json({ config: await config(env), season: await setting(env, 'season'), competition: await competition(env), guests: p.guests, origin: env.APP_ORIGIN, contact: { name: p.contactName, email: p.contactEmail, phone: p.contactPhone } }); },
  'GET /api/me': async (req, env) => {
    const p = await player(req, env), t = cookie(req, COOKIE), at = Date.now() + STAY * 1000;
    // Someone who keeps playing stays signed in
    const kept = await env.DB.prepare('UPDATE user_sessions SET expires_at=?1 WHERE token_hash=?2 AND expires_at<?3').bind(at, await hash(t), at - 5 * DAY).run();
    return json({ player: { ...view(p), rank: await rank(env, p), invited: await env.DB.prepare('SELECT COUNT(*) n FROM users WHERE invited_by=?').bind(p.id).first('n') } }, 200, kept.meta.changes ? setCookie(COOKIE, t, STAY) : {});
  },
  'POST /api/notice': async (req, env) => { const p = await player(req, env); await env.DB.prepare('UPDATE users SET notice_at=NULL WHERE id=?').bind(p.id).run(); return json({ ok: true }); },

  'POST /api/register': async (req, env) => {
    const b = await body(req), [x, pass] = form(b), f = { ...x, invite: b.invite };
    await limit(req, env, 'register:' + await source(req, env), 10, 3600e3);
    const me = await player(req, env, true); if (me?.registered_at) fail(409, 'in', 'أنت مسجل من قبل');
    await taken(env, f.phone); return create(req, env, { ...f, hash: await hashPassword(env, pass) });
  },
  'POST /api/guest': async (req, env) => {
    if (!(await platform(env)).guests) fail(403, 'register', 'سجّل بياناتك عشان تلعب');
    await limit(req, env, 'guest:' + await source(req, env), 20, 3600e3);
    const id = crypto.randomUUID(), t = now();
    await env.DB.prepare('INSERT INTO users (id,name,nick,invite,created_at,seen_at) VALUES (?,?,?,?,?,?)').bind(id, 'ضيف', 'ضيف ' + (1000 + crypto.getRandomValues(new Uint16Array(1))[0] % 9000), code(7), t, t).run();
    return login(env, id);
  },
  'POST /api/login': async (req, env) => {
    const b = await body(req), ph = readPhone(b.phone) || fail(400, 'phone', 'اكتب رقم جوال سعودي صحيح يبدأ بـ 05'), pass = String(b.password ?? '').slice(0, 200); if (!pass) fail(400, 'password', 'اكتب كلمة المرور');
    await limit(req, env, 'login-ip:' + await source(req, env), 30, 15 * 6e4); await limit(req, env, 'login:' + ph, 8, 15 * 6e4, 'محاولات كثيرة. انتظر ربع ساعة أو استعد كلمة المرور.');
    const p = await env.DB.prepare("SELECT * FROM users WHERE phone=? AND status<>'deleted'").bind(ph).first();
    // A temporary password stops at its time, with the same answer as a wrong one
    if (!await checkPassword(env, pass, p?.password) || (p.temp_until && p.temp_until <= now())) {
      if (p) await env.DB.prepare('UPDATE users SET failed_logins=failed_logins+1 WHERE id=?').bind(p.id).run();
      await note(req, env, 'login_wrong', ph.slice(-3)); fail(401, 'login', 'رقم الجوال أو كلمة المرور غير صحيحة');
    }
    await clearLimit(env, 'login:' + ph); await env.DB.prepare('UPDATE users SET failed_logins=0, last_login_at=? WHERE id=?').bind(now(), p.id).run(); return login(env, p.id);
  },
  // Changing it, or choosing the first one for an account made before passwords
  'POST /api/password': async (req, env) => {
    const p = await player(req, env), b = await body(req); if (!p.registered_at) fail(400, 'register', 'سجّل بياناتك أول'); await limit(req, env, 'password:' + p.id, 8, 3600e3);
    const pass = needPasswords(b, p.phone); // Right after signing in with a temporary password it is not asked for again
    if (p.password && !p.temp_until && !await checkPassword(env, String(b.old ?? '').slice(0, 200), p.password)) { await note(req, env, 'login_wrong', p.phone.slice(-3)); fail(401, 'old', 'كلمة المرور الحالية غير صحيحة', { fields: { old: 'كلمة المرور الحالية غير صحيحة' } }); }
    if (p.temp_until && await checkPassword(env, pass, p.password)) fail(400, 'form', 'اختر كلمة مختلفة عن المؤقتة', { fields: { password: 'اختر كلمة مختلفة عن المؤقتة' } });
    const t = now(); await env.DB.batch([...(p.temp_until ? solve(env, p.id) : []), env.DB.prepare('UPDATE users SET password=?, password_at=?, temp_until=NULL, failed_logins=0 WHERE id=?').bind(await hashPassword(env, pass), t, p.id), env.DB.prepare('DELETE FROM user_sessions WHERE user_id=? AND token_hash<>?').bind(p.id, await hash(cookie(req, COOKIE))), env.DB.prepare('UPDATE password_resets SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL').bind(t, p.id)]);
    await note(req, env, p.password ? 'password_changed' : 'password_set', p.id); return json({ player: view(await fresh(env, p.id)) });
  },
  'POST /api/logout': async (req, env) => { await env.DB.prepare('DELETE FROM user_sessions WHERE token_hash=?').bind(await hash(cookie(req, COOKIE))).run(); return json({ ok: true }, 200, setCookie(COOKIE, '', 0)); },

  'POST /api/profile': async (req, env) => {
    const p = allowed(await player(req, env)), b = await body(req); await limit(req, env, 'profile:' + p.id, 20, DAY);
    if ('phone' in b) fail(400, 'phone', 'تغيير الجوال من إدارة اللعبة فقط');
    const nick = b.nick ? text(b.nick, 2, 16) || fail(400, 'nick', 'اللقب من حرفين إلى 16 حرف') : null;
    const city = p.registered_at && 'city' in b ? readCity(b.city) || fail(400, 'city', 'اختر مدينتك من القائمة') : p.city;
    await env.DB.prepare('UPDATE users SET nick=?, city=? WHERE id=?').bind(nick || (p.registered_at ? null : p.nick), city, p.id).run();
    return json({ player: view(await fresh(env, p.id)) });
  },
  'POST /api/profile/delete': async (req, env) => { const p = await player(req, env); if ((await body(req)).confirm !== true) fail(400, 'confirm', 'أكّد الحذف'); await env.DB.batch(await erase(env, p)); return json({ ok: true }, 200, setCookie(COOKIE, '', 0)); },

  'POST /api/round/start': async (req, env) => {
    const p = allowed(await player(req, env)), c = await config(env), t = now();
    if (!p.registered_at && !(await platform(env)).guests) fail(403, 'register', 'سجّل بياناتك عشان تلعب');
    if (!c.enabled) fail(503, 'closed', 'اللعبة متوقفة مؤقتاً');
    await limit(req, env, 'round:' + p.id, 30, 6e4, 'هدّ شوي وجرّب بعد دقيقة');
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM game_sessions WHERE user_id=?1 AND status='open' AND id NOT IN (SELECT id FROM game_sessions WHERE user_id=?1 AND status='open' ORDER BY started_at DESC LIMIT 5)").bind(p.id),
      env.DB.prepare('INSERT INTO game_sessions (id,user_id,season,started_at,config) VALUES (?,?,?,?,?)').bind(id, p.id, (await setting(env, 'season')).id, t, JSON.stringify(c)),
    ]);
    return json({ round: id, config: c });
  },
  'POST /api/round/finish': finish,

  'GET /api/leaderboard': async (req, env, url) => {
    const q = url.searchParams.get('range'), range = ['day', 'week', 'month', 'cup'].includes(q) ? q : 'all', me = await player(req, env, true), cup = range === 'cup' ? await competition(env) : null;
    const f = { city: readCity(url.searchParams.get('city')), season: (await setting(env, 'season')).id, from: since(range) }; if (range === 'cup') Object.assign(f, cup ? { from: cup.starts_at, to: cup.ends_at, season: null } : { from: 9e15 });
    const rows = await board(env, f);
    return json({ competition: cup, rows: rows.map(r => ({ name: publicName(r), city: r.city, total: r.total, best: r.best, me: r.id === me?.id })) });
  },
};

// Removes everything that identifies the person. Points stay as numbers with no owner.
export async function erase(env, p) {
  return [
    env.DB.prepare("UPDATE users SET name='لاعب محذوف', nick=NULL, phone=NULL, phone_verified=0, city=NULL, code_hash=NULL, password=NULL, temp_until=NULL, invited_by=NULL, status='deleted' WHERE id=?").bind(p.id),
    env.DB.prepare('DELETE FROM password_resets WHERE user_id=?').bind(p.id), env.DB.prepare("UPDATE password_requests SET phone=NULL, player_name=NULL, details=NULL, closed_at=COALESCE(closed_at,?1), updated_at=?1, reason=CASE WHEN status IN ('new','review','approved') THEN 'انحذف الحساب' ELSE reason END, status=CASE WHEN status IN ('new','review','approved') THEN 'rejected' ELSE status END WHERE user_id=?2").bind(Date.now(), p.id),
    env.DB.prepare('DELETE FROM user_sessions WHERE user_id=?').bind(p.id),
    ...(p.phone && p.status === 'banned' ? [env.DB.prepare('INSERT OR IGNORE INTO blocked_phones VALUES (?,?)').bind(await seal(env, 'phone:' + p.phone), Date.now())] : []),
  ];
}
export { view, fresh, rank, taken, CITIES };
