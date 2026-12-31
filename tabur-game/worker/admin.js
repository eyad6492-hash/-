import { DEFAULTS, replay } from '../public/js/rules.js';
import { phone as readPhone, localPhone, city as readCity, text } from '../public/js/forms.js';
import { PERMISSIONS, ROLES, NOT_FOR_MODERATOR } from '../public/js/permissions.js';
import { json, fail, hash, random, same, hashPassword, checkPassword, oldHash, body, cookie, setCookie, limit, clearLimit, note, source, setting, saveSetting, config, platform, since, publicName, board, DAY } from './lib.js';
import { issue, event, setTemporary } from './recovery.js';
import { credit, erase } from './player.js';
import { original } from './policy.js';
import { parse } from '../public/js/policy.js';

const COOKIE = '__Host-tabur-admin', HOURS = 12, ALL = Object.keys(PERMISSIONS);
const log = (env, a, action, type = null, id = null, reason = null, details = {}, when = '') => env.DB.prepare(`INSERT INTO admin_activity_logs (admin_id,action,target_type,target_id,reason,details,created_at) SELECT ?,?,?,?,?,?,? ${when}`).bind(a?.id ?? null, action, type, id, reason, JSON.stringify(details), Date.now());
const IF_CHANGED = 'WHERE changes()=1';
const one = (env, q, ...b) => env.DB.prepare(q).bind(...b).first();
const all = async (env, q, ...b) => (await env.DB.prepare(q).bind(...b).all()).results;
const why = v => text(v, 2, 200) || fail(400, 'reason', 'اكتب السبب');

async function perms(env, a) { return a.role_id === 'super_admin' ? ALL : (await all(env, 'SELECT permission FROM admin_permissions WHERE admin_id=?', a.id)).map(x => x.permission).filter(p => ALL.includes(p)); }
async function current(req, env) {
  const t = cookie(req, COOKIE);
  const a = t && await one(env, "SELECT a.* FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.status='active'", await hash(t), Date.now());
  if (!a) fail(401, 'admin', 'سجّل دخولك');
  a.perms = await perms(env, a); return a;
}
const who = a => ({ id: a.id, username: a.username, name: a.name, role: a.role_id, permissions: a.perms, mustChange: !!a.must_change });
async function open(env, a) {
  const t = random(32), now = Date.now(); a.perms = await perms(env, a);
  await env.DB.batch([env.DB.prepare('INSERT INTO admin_sessions VALUES (?,?,?,?)').bind(await hash(t), a.id, now, now + HOURS * 3600e3), env.DB.prepare('UPDATE admins SET seen_at=? WHERE id=?').bind(now, a.id)]);
  return json({ admin: who(a) }, 200, setCookie(COOKIE, t, HOURS * 3600, true));
}
function password(v) { const s = String(v ?? ''); if (s.length < 10 || s.length > 200 || !/\p{L}/u.test(s) || !/\d/.test(s)) fail(400, 'password', 'كلمة المرور 10 خانات أو أكثر، وفيها حروف وأرقام'); return s; }
const username = v => { const s = String(v ?? '').trim().toLowerCase(); return /^[a-z0-9._-]{3,30}$/.test(s) ? s : fail(400, 'username', 'اسم المستخدم من 3 إلى 30 حرف إنجليزي أو رقم'); };
const player = async (env, id) => await one(env, "SELECT * FROM users WHERE id=? AND status<>'deleted'", String(id)) || fail(404, 'player', 'اللاعب غير موجود');
const showPhone = (a, p) => !p ? '' : a.perms.includes('players.phones') ? localPhone(p) : '05•••••' + p.slice(-3);
const row = (a, p) => ({ id: p.id, name: p.name, nick: p.nick, phone: showPhone(a, p.phone), city: p.city, total: p.total, best: p.best, bestBoxes: p.best_boxes, boxes: p.boxes, rounds: p.rounds, level: p.level, joined: p.registered_at || p.created_at, seen: p.seen_at, status: p.status, hidden: !!p.hidden, guest: !p.registered_at, lastLogin: p.last_login_at, failed: p.failed_logins, hasPassword: !!p.password, temp: p.temp_until, passwordAt: p.password_at });

// Whom an administrator may touch: never the main one, never himself, never someone holding more than he does
async function target(env, me, id) {
  const t = await one(env, "SELECT * FROM admins WHERE id=? AND status<>'deleted'", String(id)) || fail(404, 'admin', 'المشرف غير موجود');
  if (t.id === me.id) fail(403, 'self', 'ما تقدر تعدّل حسابك من هنا');
  t.perms = await perms(env, t);
  if (t.role_id === 'super_admin' || (me.role_id !== 'super_admin' && !t.perms.every(p => me.perms.includes(p)))) fail(403, 'denied', 'ما عندك صلاحية على هذا الحساب');
  return t;
}
function grant(me, role, list, had = []) {
  if (!['admin', 'moderator'].includes(role)) fail(400, 'role', 'نوع الحساب غير صحيح');
  if (!Array.isArray(list) || !list.every(p => ALL.includes(p))) fail(400, 'permissions', 'الصلاحيات غير صحيحة');
  if (list.some(p => !me.perms.includes(p))) fail(403, 'denied', 'ما تقدر تعطي صلاحية ما عندك');
  // Only the main administrator hands out the power to reset players' passwords
  if (me.role_id !== 'super_admin' && list.includes('resets.link') && !had.includes('resets.link')) fail(403, 'denied', 'صلاحية إعادة تعيين كلمات المرور يعطيها المسؤول الرئيسي فقط');
  if (role === 'moderator' && list.some(p => NOT_FOR_MODERATOR.includes(p))) fail(400, 'permissions', 'مشرف المتابعة ما ياخذ إدارة المشرفين أو الإعدادات');
  return [...new Set(list)];
}
const setPerms = (env, id, list) => [env.DB.prepare('DELETE FROM admin_permissions WHERE admin_id=?').bind(id), ...list.map(p => env.DB.prepare('INSERT INTO admin_permissions VALUES (?,?)').bind(id, p))];

const BY_DAY = "date((%+10800000)/1000,'unixepoch')", day = c => BY_DAY.replace('%', c);
function filters(a, url) {
  const q = text(url.searchParams.get('q'), 1, 60), c = readCity(url.searchParams.get('city')), st = url.searchParams.get('status'), w = ["status<>'deleted'"], v = [];
  if (q) { const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', num = q.replace(/\D/g, '').replace(/^(00966|966|0)/, '');
    const seePhone = a.perms.includes('players.phones') && num.length >= 3; w.push(`(name LIKE ? ESCAPE '\\' OR nick LIKE ? ESCAPE '\\' OR city LIKE ? ESCAPE '\\'${seePhone ? ' OR phone LIKE ?' : ''})`); v.push(like, like, like); if (seePhone) v.push('%' + num + '%'); }
  if (c) { w.push('city=?'); v.push(c); } if (st === 'active' || st === 'banned') { w.push('status=?'); v.push(st); }
  return { w: w.join(' AND '), v };
}
const SORT = { joined: 'created_at DESC', total: 'total DESC', best: 'best DESC', rounds: 'rounds DESC', name: 'name' };

// [permission, handler]. null: any signed-in administrator. 'open': before sign-in.
export const routes = {
  'GET /api/admin/me': ['open', async (req, env) => {
    if (!await one(env, 'SELECT 1 FROM admins LIMIT 1')) return json({ setup: true, ready: !!env.SETUP_TOKEN });
    return json({ admin: who(await current(req, env)) });
  }],
  'POST /api/admin/setup': ['open', async (req, env) => {
    const b = await body(req); await limit(req, env, 'setup:' + await source(req, env), 8, 3600e3);
    if (!env.SETUP_TOKEN || env.SETUP_TOKEN.length < 16 || !same(await hash(String(b.token || '')), await hash(env.SETUP_TOKEN))) { await note(req, env, 'setup_wrong'); fail(401, 'setup', 'رمز التجهيز غير صحيح'); }
    const id = crypto.randomUUID(), u = username(b.username), n = text(b.name, 2, 60) || fail(400, 'name', 'اكتب اسمك');
    const r = await env.DB.prepare("INSERT INTO admins (id,username,name,role_id,password,must_change,created_at) SELECT ?,?,?,'super_admin',?,0,? WHERE NOT EXISTS (SELECT 1 FROM admins)").bind(id, u, n, await hashPassword(env, password(b.password)), Date.now()).run();
    if (!r.meta.changes) fail(409, 'setup', 'تم التجهيز من قبل');
    await log(env, { id }, 'admin.setup', 'admin', id).run(); return open(env, await one(env, 'SELECT * FROM admins WHERE id=?', id));
  }],
  'POST /api/admin/login': ['open', async (req, env) => {
    const b = await body(req), u = String(b.username ?? '').trim().toLowerCase().slice(0, 40), src = await source(req, env), k = `admin:${src}:${u}`;
    await limit(req, env, 'admin-ip:' + src, 40, 3600e3); await limit(req, env, k, 6, 15 * 6e4); await limit(req, env, 'admin-name:' + u, 60, 3600e3);
    const a = await one(env, 'SELECT * FROM admins WHERE username=?', u), good = await checkPassword(env, String(b.password ?? '').slice(0, 200), a?.password);
    if (!a || !good || a.status !== 'active') { await note(req, env, 'admin_login_wrong', a ? a.username : 'اسم غير معروف'); fail(401, 'login', 'اسم المستخدم أو كلمة المرور غير صحيحة'); }
    await clearLimit(env, k); if (oldHash(a.password)) await env.DB.prepare('UPDATE admins SET password=? WHERE id=?').bind(await hashPassword(env, String(b.password)), a.id).run();
    await log(env, a, 'admin.login').run(); return open(env, a);
  }],
  'POST /api/admin/logout': [null, async (req, env) => { await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash=?').bind(await hash(cookie(req, COOKIE))).run(); return json({ ok: true }, 200, setCookie(COOKIE, '', 0, true)); }],
  'POST /api/admin/password': [null, async (req, env, url, me) => {
    const b = await body(req); await limit(req, env, 'admin-pass:' + me.id, 8, 3600e3);
    if (!await checkPassword(env, String(b.old ?? ''), me.password)) fail(401, 'old', 'كلمة المرور الحالية غير صحيحة');
    if (b.old === b.password) fail(400, 'password', 'اختر كلمة مرور جديدة');
    await env.DB.batch([env.DB.prepare('UPDATE admins SET password=?, must_change=0 WHERE id=?').bind(await hashPassword(env, password(b.password)), me.id), env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id=?').bind(me.id), log(env, me, 'admin.password')]);
    return open(env, await one(env, 'SELECT * FROM admins WHERE id=?', me.id));
  }],

  'GET /api/admin/stats': [null, async (req, env, url, me) => {
    const d = since('day'), w = since('week'), m = since('month'), played = t => one(env, "SELECT COUNT(DISTINCT user_id) n FROM game_sessions WHERE status='done' AND finished_at>=?", t);
    const [u, g, pd, pw, pm, act, cities, top, p, review] = await Promise.all([
      one(env, "SELECT COUNT(*) players, SUM(registered_at>=?1) newDay, SUM(registered_at>=?2) newWeek, SUM(registered_at>=?3) newMonth, SUM(status='banned') banned FROM users WHERE registered_at IS NOT NULL AND status<>'deleted'", d, w, m),
      one(env, "SELECT (SELECT COUNT(*) FROM game_sessions WHERE status='done') rounds, (SELECT COALESCE(SUM(points),0) FROM scores) points"), played(d), played(w), played(m), played(Date.now() - 7 * DAY),
      all(env, "SELECT city, COUNT(*) n FROM users WHERE city IS NOT NULL AND status<>'deleted' GROUP BY city ORDER BY n DESC, city LIMIT 8"),
      me.perms.includes('board.view') ? board(env, { limit: 10 }) : [], platform(env), one(env, "SELECT COUNT(*) n FROM game_sessions WHERE status='review'")]);
    const todo = []; if (!p.contactName || !(p.contactEmail || p.contactPhone)) todo.push('أكمل اسم الجهة ووسيلة التواصل في الإعدادات، لأنها تظهر في سياسة الخصوصية.'); if (p.guests) todo.push('اللعب كضيف مفتوح، فيقدر الشخص يلعب بدون تسجيل.');
    return json({ ...u, ...g, playedDay: pd.n, playedWeek: pw.n, playedMonth: pm.n, active: act.n, cities, top: top.map(r => ({ id: r.id, name: r.name, city: r.city, total: r.total, best: r.best })), review: review.n, todo, requests: me.perms.includes('resets.view') ? (await one(env, "SELECT COUNT(*) n FROM password_requests WHERE status='new'")).n : null });
  }],

  'GET /api/admin/players': ['players.view', async (req, env, url, me) => {
    const f = filters(me, url), page = Math.max(0, parseInt(url.searchParams.get('page')) || 0), order = SORT[url.searchParams.get('sort')] || SORT.joined;
    const [n, rows] = await Promise.all([one(env, `SELECT COUNT(*) n FROM users WHERE ${f.w}`, ...f.v), all(env, `SELECT * FROM users WHERE ${f.w} ORDER BY ${order}, id LIMIT 25 OFFSET ${page * 25}`, ...f.v)]);
    return json({ count: n.n, page, rows: rows.map(p => row(me, p)) });
  }],
  'GET /api/admin/player': ['players.details', async (req, env, url, me) => {
    const p = await player(env, url.searchParams.get('id'));
    const [rounds, moves, inv, asks] = await Promise.all([
      all(env, "SELECT id, status, finished_at, boxes, best_combo combo, score, bonus, reason FROM game_sessions WHERE user_id=? AND status<>'open' ORDER BY finished_at DESC LIMIT 100", p.id),
      all(env, "SELECT s.points, s.reason, s.created_at, a.name admin FROM scores s LEFT JOIN admins a ON a.id=s.admin_id WHERE s.user_id=? AND s.kind='adjust' ORDER BY s.id DESC LIMIT 50", p.id),
      one(env, 'SELECT COUNT(*) n FROM users WHERE invited_by=?', p.id), me.perms.includes('resets.view') ? all(env, 'SELECT r.id, r.ref, r.status, r.created_at, r.closed_at, a.name admin FROM password_requests r LEFT JOIN admins a ON a.id=r.admin_id WHERE r.user_id=? ORDER BY r.id DESC LIMIT 50', p.id) : null]);
    if (me.perms.includes('players.phones')) await log(env, me, 'player.view', 'user', p.id).run();
    return json({ player: { ...row(me, p), invited: inv.n, consentAt: p.consent_at, consent: p.consent_version }, rounds, moves, asks });
  }],
  'PUT /api/admin/player': ['players.manage', async (req, env, url, me) => {
    const b = await body(req), p = await player(env, b.id), n = { name: p.name, nick: p.nick, city: p.city, phone: p.phone, hidden: p.hidden };
    if ('name' in b) n.name = text(b.name, 2, 60) || fail(400, 'name', 'الاسم غير صحيح'); if ('nick' in b) n.nick = b.nick ? text(b.nick, 2, 16) || fail(400, 'nick', 'اللقب من حرفين إلى 16 حرف') : null;
    if ('city' in b) n.city = readCity(b.city) || fail(400, 'city', 'اختر المدينة من القائمة'); if ('hidden' in b) n.hidden = b.hidden ? 1 : 0;
    if ('phone' in b) { if (!me.perms.includes('players.phones')) fail(403, 'denied', 'ما عندك صلاحية على أرقام الجوال'); n.phone = readPhone(b.phone) || fail(400, 'phone', 'رقم الجوال غير صحيح');
      // Whoever holds the number can recover the account, so moving it needs the same permission as a link
      if (n.phone !== p.phone && !me.perms.includes('resets.link')) fail(403, 'denied', 'تغيير الجوال يحتاج صلاحية إعادة تعيين كلمة المرور'); }
    const changed = Object.keys(n).filter(k => n[k] !== p[k]); if (!changed.length) return json({ ok: true });
    try { await env.DB.batch([env.DB.prepare('UPDATE users SET name=?, nick=?, city=?, phone=?, hidden=?, phone_verified=CASE WHEN phone IS ? THEN phone_verified ELSE 0 END WHERE id=?').bind(n.name, n.nick, n.city, n.phone, n.hidden, n.phone, p.id), log(env, me, 'player.edit', 'user', p.id, null, { fields: changed })]); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'exists', 'الرقم مسجل لحساب ثاني'); throw e; }
    return json({ ok: true });
  }],
  'POST /api/admin/player/ban': ['players.ban', async (req, env, url, me) => {
    const b = await body(req), p = await player(env, b.id), to = b.banned ? 'banned' : 'active';
    await env.DB.batch([env.DB.prepare('UPDATE users SET status=? WHERE id=? AND status<>?').bind(to, p.id, to), log(env, me, b.banned ? 'player.ban' : 'player.unban', 'user', p.id, why(b.reason), {}, IF_CHANGED)]); return json({ ok: true });
  }],
  'POST /api/admin/player/points': ['points.manage', async (req, env, url, me) => {
    const b = await body(req), p = await player(env, b.id), n = b.points, reason = why(b.reason);
    if (!Number.isInteger(n) || !n || Math.abs(n) > 1e6) fail(400, 'points', 'اكتب عدد نقاط صحيح'); if (p.total + n < 0) fail(400, 'points', 'ما يصير المجموع أقل من صفر');
    const r = await env.DB.batch([
      env.DB.prepare('UPDATE users SET total=total+?1 WHERE id=?2 AND total+?1>=0').bind(n, p.id),
      env.DB.prepare("INSERT INTO scores (user_id,kind,points,season,admin_id,reason,created_at) SELECT ?,'adjust',?,?,?,?,? WHERE changes()=1").bind(p.id, n, (await setting(env, 'season')).id, me.id, reason, Date.now()),
      log(env, me, 'points.adjust', 'user', p.id, reason, { points: n }, IF_CHANGED)]);
    if (!r[0].meta.changes) fail(409, 'busy', 'حاول مرة ثانية'); return json({ total: p.total + n });
  }],
  'POST /api/admin/player/delete': ['players.manage', async (req, env, url, me) => { const b = await body(req), p = await player(env, b.id), reason = why(b.reason); await env.DB.batch([...await erase(env, p), log(env, me, 'player.delete', 'user', p.id, reason)]); return json({ ok: true }); }],
  'POST /api/admin/players/export': ['players.export', async (req, env, url, me) => {
    const f = filters(me, url), page = Math.max(0, parseInt(url.searchParams.get('page')) || 0), rows = await all(env, `SELECT * FROM users WHERE ${f.w} ORDER BY created_at, id LIMIT 1000 OFFSET ${page * 1000}`, ...f.v);
    await log(env, me, 'players.export', null, null, null, { rows: rows.length, page, phones: me.perms.includes('players.phones') }).run(); return json({ rows: rows.map(p => row(me, p)), more: rows.length === 1000 });
  }],

  // ---- password recovery. Nobody here ever sees or sets a player's password: the player chooses it through a one-time link.
  'GET /api/admin/requests': ['resets.view', async (req, env, url, me) => {
    const q = text(url.searchParams.get('q'), 1, 60), st = url.searchParams.get('status'), page = Math.max(0, parseInt(url.searchParams.get('page')) || 0), w = ['1'], v = [];
    if (STATES.includes(st)) { w.push('r.status=?'); v.push(st); } else if (st === 'open') w.push("r.status IN ('new','review','approved')");
    if (q) { const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', num = /[a-z]/i.test(q) ? '' : q.replace(/\D/g, '').replace(/^(00966|966|0)/, ''), seen = me.perms.includes('players.phones') && num.length >= 3; w.push(`(u.name LIKE ? ESCAPE '\\' OR r.player_name LIKE ? ESCAPE '\\' OR r.ref LIKE ? ESCAPE '\\'${seen ? ' OR r.phone LIKE ?' : ''})`); v.push(like, like, like); if (seen) v.push('%' + num + '%'); }
    const from = `FROM password_requests r LEFT JOIN users u ON u.id=r.user_id LEFT JOIN admins a ON a.id=r.admin_id WHERE ${w.join(' AND ')}`;
    const [n, rows] = await Promise.all([one(env, 'SELECT COUNT(*) n ' + from, ...v), all(env, `SELECT r.*, u.name, u.city, a.name admin ${from} ORDER BY r.status IN ('new','review','approved') DESC, r.id DESC LIMIT 25 OFFSET ${page * 25}`, ...v)]);
    return json({ count: n.n, page, rows: rows.map(r => ask(me, r)) });
  }],
  'GET /api/admin/request': ['resets.view', async (req, env, url, me) => {
    const r = await request(env, url.searchParams.get('id')), p = r.user_id && await one(env, 'SELECT * FROM users WHERE id=?', r.user_id);
    const [events, links] = await Promise.all([all(env, 'SELECT e.action, e.note, e.created_at, a.name admin FROM password_request_events e LEFT JOIN admins a ON a.id=e.admin_id WHERE e.request_id=? ORDER BY e.id DESC', r.id), all(env, 'SELECT created_at, expires_at, used_at, revoked_at FROM password_resets WHERE request_id=? ORDER BY created_at DESC', r.id)]);
    return json({ request: ask(me, r), events, links, team: me.role_id === 'super_admin' ? await team(env) : null, player: p && row(me, p) });
  }],
  'POST /api/admin/request/take': ['resets.review', async (req, env, url, me) => { const r = await request(env, (await body(req)).id); await step(env, me, r, ['new', 'review'], "status='review', admin_id=?", [me.id], 'take'); return json({ ok: true }); }],
  'POST /api/admin/request/approve': ['resets.accept', async (req, env, url, me) => { // The note says how the owner was checked against the account
    const b = await body(req), r = await request(env, b.id), n = why(b.reason); if (!r.user_id) fail(400, 'none', 'ما فيه حساب بهذا الرقم'); await step(env, me, r, ['new', 'review'], "status='approved', admin_id=COALESCE(admin_id,?), verified_at=?", [me.id, Date.now()], 'approve', n); return json({ ok: true }); }],
  'POST /api/admin/request/reject': ['resets.reject', async (req, env, url, me) => { const b = await body(req), r = await request(env, b.id), n = why(b.reason); await step(env, me, r, ['new', 'review', 'approved'], "status='rejected', admin_id=COALESCE(admin_id,?), reason=?, closed_at=?", [me.id, n, Date.now()], 'reject', n, [env.DB.prepare('UPDATE password_resets SET revoked_at=? WHERE request_id=? AND used_at IS NULL AND revoked_at IS NULL').bind(Date.now(), r.id)]); return json({ ok: true }); }],
  'POST /api/admin/request/status': ['resets.review', async (req, env, url, me) => {
    const b = await body(req), r = await request(env, b.id), n = why(b.reason);
    if (b.status === 'solved') await step(env, me, r, ['approved', 'review'], "status='solved', admin_id=COALESCE(admin_id,?), closed_at=?", [me.id, Date.now()], 'close', n);
    // Opening again starts the identity check again
    else if (b.status === 'review') { try { await step(env, me, r, ['approved', 'rejected', 'solved'], "status='review', admin_id=COALESCE(admin_id,?), closed_at=NULL, reason=NULL, verified_at=NULL", [me.id], 'reopen', n, [env.DB.prepare('UPDATE password_resets SET revoked_at=? WHERE request_id=? AND used_at IS NULL AND revoked_at IS NULL').bind(Date.now(), r.id)]); } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'open', 'فيه طلب مفتوح ثاني لنفس الحساب'); throw e; } }
    else fail(400, 'status', 'الحالة غير صحيحة'); return json({ ok: true });
  }],
  'POST /api/admin/request/link': ['resets.link', async (req, env, url, me) => {
    const b = await body(req), r = await request(env, b.id); if (r.status !== 'approved') fail(409, 'state', 'لازم تتم الموافقة على الطلب أول'); const p = await player(env, r.user_id);
    return link(env, me, p, { request: r.id, extra: [event(env, r.id, 'link', me.id), log(env, me, 'request.link', 'request', String(r.id))] });
  }],
  // A temporary password: the player signs in with it once and must choose his own
  'POST /api/admin/request/temporary': ['resets.link', async (req, env, url, me) => {
    const b = await body(req), r = await request(env, b.id); if (r.status !== 'approved') fail(409, 'state', 'لازم تتم الموافقة على الطلب أول'); const p = await player(env, r.user_id);
    return json({ expires: await setTemporary(env, p, String(b.password ?? ''), [event(env, r.id, 'temporary', me.id), log(env, me, 'request.temporary', 'request', String(r.id))]) });
  }],
  'POST /api/admin/player/temporary': ['resets.link', async (req, env, url, me) => { const b = await body(req), p = await player(env, b.id), n = why(b.reason); if (!p.registered_at) fail(400, 'guest', 'هذا ضيف بدون حساب'); return json({ expires: await setTemporary(env, p, String(b.password ?? ''), [log(env, me, 'player.temporary', 'user', p.id, n)]) }); }],
  'POST /api/admin/request/assign': ['resets.view', async (req, env, url, me) => {
    if (me.role_id !== 'super_admin') fail(403, 'denied', 'التعيين للمسؤول الرئيسي فقط'); const b = await body(req), r = await request(env, b.id), a = (await team(env)).find(x => x.id === b.admin) || fail(400, 'admin', 'اختر مشرفاً عنده صلاحية على الطلبات');
    await step(env, me, r, ['new', 'review', 'approved'], "status=CASE status WHEN 'new' THEN 'review' ELSE status END, admin_id=?", [a.id], 'assign', a.name); return json({ ok: true });
  }],
  'POST /api/admin/player/link': ['resets.link', async (req, env, url, me) => { const b = await body(req), p = await player(env, b.id), n = why(b.reason); if (!p.registered_at) fail(400, 'guest', 'هذا ضيف بدون حساب'); return link(env, me, p, { extra: [log(env, me, 'player.link', 'user', p.id, n)] }); }],

  'GET /api/admin/board': ['board.view', async (req, env, url) => {
    const r = url.searchParams.get('range'), rows = await board(env, { from: since(r), city: readCity(url.searchParams.get('city')), season: (await setting(env, 'season')).id, limit: 100 });
    return json({ rows: rows.map(x => ({ id: x.id, name: x.name, shown: publicName(x), city: x.city, total: x.total, best: x.best })) });
  }],
  'GET /api/admin/rounds': ['points.manage', async (req, env) => json({ rows: await all(env, "SELECT g.id, g.status, g.reason, g.score, g.boxes, g.finished_at, u.id user, u.name FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.status IN ('review','rejected') ORDER BY g.status='review' DESC, g.finished_at DESC LIMIT 100") })],
  'POST /api/admin/rounds': ['points.manage', async (req, env, url, me) => {
    const b = await body(req), reason = why(b.reason), r = await one(env, "SELECT * FROM game_sessions WHERE id=? AND status='review'", String(b.id)) || fail(404, 'round', 'الجولة غير موجودة');
    if (!b.approve) { await env.DB.batch([env.DB.prepare("UPDATE game_sessions SET status='rejected' WHERE id=? AND status='review'").bind(r.id), log(env, me, 'round.reject', 'round', r.id, reason, { score: r.score }, IF_CHANGED)]); return json({ ok: true }); }
    const drops = JSON.parse(r.drops), p = await player(env, r.user_id);
    if (!await credit(env, r, p, replay(JSON.parse(r.config), drops), drops, Date.now(), 'review', [log(env, me, 'round.approve', 'round', r.id, reason, { score: r.score }, IF_CHANGED)])) fail(409, 'busy', 'حاول مرة ثانية');
    return json({ ok: true });
  }],

  'GET /api/admin/reports': ['reports.view', async (req, env, url) => {
    const days = Math.min(365, Math.max(7, parseInt(url.searchParams.get('days')) || 30)), from = since('day') - (days - 1) * DAY, live = "registered_at IS NOT NULL AND status<>'deleted'";
    const [joined, before, cities, active, top, avg, mix] = await Promise.all([
      all(env, `SELECT ${day('registered_at')} day, COUNT(*) n FROM users WHERE ${live} AND registered_at>=? GROUP BY day`, from), one(env, `SELECT COUNT(*) n FROM users WHERE ${live} AND registered_at<?`, from),
      all(env, `SELECT city, COUNT(*) n, SUM(total) points FROM users WHERE ${live} AND city IS NOT NULL GROUP BY city ORDER BY n DESC, city`),
      all(env, "SELECT u.name, u.city, COUNT(*) n FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.status='done' AND g.finished_at>=? AND u.status<>'deleted' GROUP BY u.id ORDER BY n DESC LIMIT 20", from),
      board(env, { from, limit: 20 }), one(env, `SELECT AVG(rounds) n FROM users WHERE ${live}`),
      all(env, `SELECT ${day('g.finished_at')} day, COUNT(DISTINCT CASE WHEN ${day('g.finished_at')}=${day('COALESCE(u.registered_at,u.created_at)')} THEN u.id END) fresh, COUNT(DISTINCT u.id) alls, COUNT(*) rounds FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.status='done' AND g.finished_at>=? GROUP BY day`, from)]);
    const J = Object.fromEntries(joined.map(x => [x.day, x.n])), M = Object.fromEntries(mix.map(x => [x.day, x])); let sum = before.n; const daily = [];
    for (let i = 0; i < days; i++) { const d = new Date(from + i * DAY + 3 * 3600e3).toISOString().slice(0, 10), m = M[d] || { fresh: 0, alls: 0, rounds: 0 }; sum += J[d] || 0; daily.push({ day: d, joined: J[d] || 0, players: sum, fresh: m.fresh, back: m.alls - m.fresh, rounds: m.rounds }); }
    return json({ days, daily, cities, active, top: top.map(r => ({ name: r.name, city: r.city, total: r.total, best: r.best })), average: avg.n || 0 });
  }],

  'GET /api/admin/competitions': ['competitions.manage', async (req, env) => json({ season: await setting(env, 'season'), rows: await all(env, 'SELECT id,title,about,starts_at,ends_at,active FROM competitions ORDER BY starts_at DESC') })],
  'POST /api/admin/competitions': ['competitions.manage', async (req, env, url, me) => {
    const b = await body(req), t = text(b.title, 3, 60) || fail(400, 'title', 'اكتب اسم المسابقة'), about = b.about ? text(b.about, 1, 300) || fail(400, 'about', 'الوصف طويل') : '';
    if (!Number.isInteger(b.starts_at) || !Number.isInteger(b.ends_at) || b.ends_at <= b.starts_at) fail(400, 'dates', 'وقت النهاية لازم يكون بعد البداية');
    if (b.id) { if (!await one(env, 'SELECT 1 FROM competitions WHERE id=?', b.id)) fail(404, 'competition', 'المسابقة غير موجودة'); await env.DB.batch([env.DB.prepare('UPDATE competitions SET title=?, about=?, starts_at=?, ends_at=?, active=? WHERE id=?').bind(t, about, b.starts_at, b.ends_at, b.active === false ? 0 : 1, b.id), log(env, me, 'competition.edit', 'competition', String(b.id), null, { title: t, active: b.active !== false })]); }
    else await env.DB.batch([env.DB.prepare('INSERT INTO competitions (title,about,starts_at,ends_at,created_by,created_at) VALUES (?,?,?,?,?,?)').bind(t, about, b.starts_at, b.ends_at, me.id, Date.now()), log(env, me, 'competition.create', 'competition', null, null, { title: t })]);
    return json({ ok: true });
  }],
  // A new season starts every ranking again. Players keep their totals.
  'POST /api/admin/season': ['competitions.manage', async (req, env, url, me) => { const s = { id: (await setting(env, 'season')).id + 1, name: text((await body(req)).name, 2, 40) || fail(400, 'name', 'اكتب اسم الموسم') }; await env.DB.batch([saveSetting(env, 'season', s), log(env, me, 'season.start', null, null, null, s)]); return json({ season: s }); }],

  'GET /api/admin/settings': ['settings.manage', async (req, env) => json({ config: await config(env), platform: await platform(env), origin: env.APP_ORIGIN })],
  'PUT /api/admin/settings': ['settings.manage', async (req, env, url, me) => {
    const b = await body(req), c = await config(env), p = await platform(env), changed = [];
    for (const [k, v] of Object.entries(b.config || {})) {
      if (!Object.hasOwn(DEFAULTS, k)) fail(400, 'config', 'إعداد غير معروف');
      const good = k === 'enabled' ? typeof v === 'boolean'
        : k === 'levels' ? Array.isArray(v) && v.length && v.length <= 12 && v[0]?.at === 0 && v.every((l, i) => l && text(l.name, 1, 30) && Number.isInteger(l.at) && Number.isInteger(l.bonus) && l.bonus >= 0 && (!i || l.at > v[i - 1].at))
        : Number.isFinite(v) && v >= 0 && v <= 1e5 && !(['growEvery', 'stageEvery'].includes(k) && (!Number.isInteger(v) || v < 1)) && !(['points', 'perfectBonus', 'comboStep', 'comboMax', 'stageBonus'].includes(k) && !Number.isInteger(v)) && !(['speedStart', 'speedMax', 'travel'].includes(k) && v < .1);
      if (!good) fail(400, 'config', 'فيه قيمة غير صحيحة', { field: k });
      if (JSON.stringify(c[k]) !== JSON.stringify(v)) { changed.push(k); c[k] = k === 'levels' ? v.map(({ name, at, bonus }) => ({ name: text(name, 1, 30), at, bonus })) : v; }
    }
    for (const [k, v] of Object.entries(b.platform || {})) {
      if (k === 'guests') { if (typeof v !== 'boolean') fail(400, 'platform', 'قيمة غير صحيحة'); }
      else if (!['contactName', 'contactEmail', 'contactPhone'].includes(k) || (v !== '' && !text(v, 3, 80))) fail(400, 'platform', 'قيمة غير صحيحة', { field: k });
      if (p[k] !== v) { changed.push(k); p[k] = v; }
    }
    if (changed.length) await env.DB.batch([saveSetting(env, 'config', c), saveSetting(env, 'platform', p), log(env, me, 'settings.edit', null, null, null, { fields: changed })]);
    return json({ config: c, platform: p });
  }],

  // Every saved text is kept under its number, because players agreed to a certain one
  'GET /api/admin/privacy': ['settings.manage', async (req, env) => {
    const own = await setting(env, 'privacy'), p = await platform(env), old = await all(env, "SELECT value FROM settings WHERE key LIKE 'privacy:%'");
    return json({ version: own.version || 0, text: own.text || await original(), original: await original(), contact: [p.contactName, p.contactEmail, p.contactPhone].filter(Boolean).join(' – '), versions: old.map(x => JSON.parse(x.value)).sort((a, b) => b.version - a.version) });
  }],
  'PUT /api/admin/privacy': ['settings.manage', async (req, env, url, me) => {
    const b = await body(req), own = await setting(env, 'privacy'), t = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t\u200c-\u200f]/gu, '').trim() : '';
    if (t.length < 200 || !parse(t).some(x => x.kind === 'h2')) fail(400, 'text', 'السياسة قصيرة أو بدون عناوين. اكتب 200 حرف على الأقل، وابدأ كل عنوان بعلامة #');
    if (t.length > 15000) fail(400, 'text', 'السياسة طويلة. الحد الأعلى 15,000 حرف');
    if (b.version !== (own.version || 0)) fail(409, 'changed', 'مشرف ثاني عدّل السياسة قبلك. انسخ تعديلك وحدّث الصفحة');
    if (t === (own.text || await original())) fail(400, 'same', 'ما فيه تغيير عشان ينحفظ');
    const v = { version: (own.version || 0) + 1, text: t, at: Date.now(), by: me.name };
    // The number is a key: when two save together, only the first one gets it
    try { await env.DB.batch([env.DB.prepare('INSERT INTO settings VALUES (?,?)').bind('privacy:' + v.version, JSON.stringify(v)), saveSetting(env, 'privacy', v), log(env, me, 'privacy.edit', null, null, null, { version: v.version })]); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'changed', 'مشرف ثاني عدّل السياسة قبلك. انسخ تعديلك وحدّث الصفحة'); throw e; }
    return json({ version: v.version });
  }],

  'GET /api/admin/admins': ['admins.manage', async (req, env) => {
    const list = await all(env, "SELECT * FROM admins WHERE status<>'deleted' ORDER BY created_at"), roles = await all(env, 'SELECT * FROM roles');
    return json({ roles: roles.map(r => ({ id: r.id, name: r.name, permissions: JSON.parse(r.permissions) })), rows: await Promise.all(list.map(async a => ({ id: a.id, username: a.username, name: a.name, role: a.role_id, status: a.status, seen: a.seen_at, created: a.created_at, permissions: await perms(env, a) }))) });
  }],
  'POST /api/admin/admins': ['admins.manage', async (req, env, url, me) => {
    const b = await body(req), id = crypto.randomUUID(), u = username(b.username), n = text(b.name, 2, 60) || fail(400, 'name', 'اكتب اسم المشرف'), list = grant(me, b.role, b.permissions), pass = await hashPassword(env, password(b.password));
    try { await env.DB.batch([env.DB.prepare('INSERT INTO admins (id,username,name,role_id,password,created_by,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, u, n, b.role, pass, me.id, Date.now()), ...setPerms(env, id, list), log(env, me, 'admin.create', 'admin', id, null, { role: b.role, permissions: list })]); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'username', 'اسم المستخدم مأخوذ'); throw e; }
    return json({ id });
  }],
  'PUT /api/admin/admins': ['admins.manage', async (req, env, url, me) => {
    const b = await body(req), t = await target(env, me, b.id), n = text(b.name, 2, 60) || fail(400, 'name', 'اكتب اسم المشرف'), list = grant(me, b.role, b.permissions, t.perms);
    await env.DB.batch([env.DB.prepare('UPDATE admins SET name=?, role_id=? WHERE id=?').bind(n, b.role, t.id), ...setPerms(env, t.id, list), log(env, me, 'admin.edit', 'admin', t.id, null, { role: b.role, added: list.filter(p => !t.perms.includes(p)), removed: t.perms.filter(p => !list.includes(p)) })]); return json({ ok: true });
  }],
  'POST /api/admin/admins/status': ['admins.manage', async (req, env, url, me) => {
    const b = await body(req), t = await target(env, me, b.id); if (!['active', 'suspended', 'deleted'].includes(b.status)) fail(400, 'status', 'الحالة غير صحيحة');
    await env.DB.batch([b.status === 'deleted' ? env.DB.prepare("UPDATE admins SET status='deleted', username='deleted-'||id, password='' WHERE id=?").bind(t.id) : env.DB.prepare('UPDATE admins SET status=? WHERE id=?').bind(b.status, t.id),
      ...(b.status === 'active' ? [] : [env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id=?').bind(t.id)]), ...(b.status === 'deleted' ? [env.DB.prepare('DELETE FROM admin_permissions WHERE admin_id=?').bind(t.id)] : []), log(env, me, 'admin.' + b.status, 'admin', t.id)]);
    return json({ ok: true });
  }],
  'POST /api/admin/admins/password': ['admins.manage', async (req, env, url, me) => { const b = await body(req), t = await target(env, me, b.id); await env.DB.batch([env.DB.prepare('UPDATE admins SET password=?, must_change=1 WHERE id=?').bind(await hashPassword(env, password(b.password)), t.id), env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id=?').bind(t.id), log(env, me, 'admin.reset', 'admin', t.id)]); return json({ ok: true }); }],
  'GET /api/admin/logs': ['admins.manage', async (req, env, url) => {
    const a = url.searchParams.get('admin') || null, page = Math.max(0, parseInt(url.searchParams.get('page')) || 0);
    const rows = await all(env, `SELECT l.id, l.action, l.target_type type, l.target_id target, l.reason, l.details, l.created_at, a.name admin, CASE l.target_type WHEN 'user' THEN (SELECT name FROM users WHERE id=l.target_id) WHEN 'admin' THEN (SELECT name FROM admins WHERE id=l.target_id) WHEN 'request' THEN (SELECT q.ref||COALESCE(' – '||u.name,'') FROM password_requests q LEFT JOIN users u ON u.id=q.user_id WHERE q.id=l.target_id) WHEN 'round' THEN (SELECT u.name FROM game_sessions g JOIN users u ON u.id=g.user_id WHERE g.id=l.target_id) END who
      FROM admin_activity_logs l LEFT JOIN admins a ON a.id=l.admin_id WHERE (?1 IS NULL OR l.admin_id=?1) ORDER BY l.id DESC LIMIT 51 OFFSET ${page * 50}`, a);
    return json({ rows: rows.slice(0, 50).map(r => ({ ...r, details: JSON.parse(r.details) })), more: rows.length > 50, page });
  }],
  'GET /api/admin/security': ['admins.manage', async (req, env) => json({ rows: await all(env, "SELECT e.kind, e.source, CASE WHEN e.kind LIKE 'round%' OR e.kind LIKE 'password%' THEN (SELECT name FROM users WHERE id=e.subject) ELSE e.subject END subject, e.created_at FROM security_events e ORDER BY e.id DESC LIMIT 200") })],
};

const STATES = ['new', 'review', 'approved', 'solved', 'rejected'], LINK_MS = 2 * 3600e3;
const request = async (env, id) => await one(env, 'SELECT r.*, u.name, u.city, a.name admin FROM password_requests r LEFT JOIN users u ON u.id=r.user_id LEFT JOIN admins a ON a.id=r.admin_id WHERE r.id=?', Number(id) || 0) || fail(404, 'request', 'الطلب غير موجود');
const ask = (me, r) => ({ id: r.id, ref: r.ref, user: r.user_id, name: r.name, city: r.city, phone: showPhone(me, r.phone), status: r.status, admin: r.admin, reason: r.reason, created: r.created_at, updated: r.updated_at, closed: r.closed_at, verified: r.verified_at, writtenName: r.player_name, details: r.details });
// Those who may be given a request to handle
const team = env => all(env, "SELECT id, name FROM admins a WHERE status='active' AND (role_id='super_admin' OR EXISTS (SELECT 1 FROM admin_permissions WHERE admin_id=a.id AND permission='resets.view')) ORDER BY name");
// Moves a request on, only from a state it is still in, and writes it in both logs
async function step(env, me, r, from, set, values, action, reason = null, extra = []) {
  const x = await env.DB.batch([env.DB.prepare(`UPDATE password_requests SET ${set}, updated_at=? WHERE id=? AND status IN (${from.map(() => '?')})`).bind(...values, Date.now(), r.id, ...from), event(env, r.id, action, me.id, reason, IF_CHANGED), log(env, me, 'request.' + action, 'request', String(r.id), reason, {}, IF_CHANGED), ...extra]);
  if (!x[0].meta.changes) fail(409, 'state', 'تغيّرت حالة الطلب، حدّث الصفحة');
}
async function link(env, me, p, o) {
  const l = await issue(env, p.id, 'admin', LINK_MS, { admin: me.id, ...o }), url = `${env.APP_ORIGIN}/reset-password#${l.token}`;
  return json({ url, expires: l.expires });
}

export async function handle(req, env, url) {
  const r = routes[`${req.method} ${url.pathname}`]; if (!r) fail(404, 'path', 'غير موجود');
  if (r[0] === 'open') return r[1](req, env, url);
  const me = await current(req, env);
  if (me.must_change && !['/api/admin/password', '/api/admin/logout'].includes(url.pathname)) fail(403, 'must_change', 'غيّر كلمة المرور أول');
  if (r[0] && !me.perms.includes(r[0])) { await note(req, env, 'admin_denied', me.username); fail(403, 'denied', 'ما عندك صلاحية لهذا الإجراء'); }
  return r[1](req, env, url, me);
}
