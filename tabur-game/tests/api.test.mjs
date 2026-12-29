// npm test starts nothing: run `npm run dev:test` first (fresh local database each time).
import assert from 'node:assert/strict';
import http from 'node:http';
import { DEFAULTS as c, position, replay } from '../public/js/rules.js';
import { PERMISSIONS } from '../public/js/permissions.js';
import { phone, CITIES } from '../public/js/forms.js';
const BASE = process.env.BASE || 'http://localhost:8787', ALL = Object.keys(PERMISSIONS);
const ok = t => console.log('ok  ' + t), wait = ms => new Promise(k => setTimeout(k, ms));
class Client {
  jar = {};
  async call(m, p, b, head = {}) {
    const r = await fetch(BASE + '/api/' + p, { method: m, headers: { ...(m !== 'GET' && { origin: BASE, 'content-type': 'application/json' }), cookie: Object.entries(this.jar).map(x => x.join('=')).join('; '), ...head }, body: b && JSON.stringify(b) });
    for (const x of r.headers.getSetCookie()) { const [, k, v] = x.match(/^([^=]+)=([^;]*)/); if (v) this.jar[k] = v; else delete this.jar[k]; this.raw = x; }
    return { s: r.status, ...(await r.json()) };
  }
  get(p) { return this.call('GET', p); } post(p, b = {}) { return this.call('POST', p, b); } put(p, b) { return this.call('PUT', p, b); }
}
const sms = []; http.createServer((q, r) => { let d = ''; q.on('data', x => d += x); q.on('end', () => { sms.push({ auth: q.headers.authorization, ...JSON.parse(d) }); r.end('{}'); }); }).listen(8799).unref();
const aim = (n, x) => { let b = 60; for (let t = 60; t < 3000; t++) if (Math.abs(position(c, n, t) - x) < Math.abs(position(c, n, b) - x)) b = t; return b; };
const good = [aim(0, 0), aim(1, 0), 60], sum = good.reduce((a, b) => a + b), want = replay(c, good).score;
const person = (n, over) => ({ name: 'سارة العتيبي', phone: '05000000' + String(n).padStart(2, '0'), city: 'جدة', consent: true, ...over });
const round = async (p, drops = good, ms) => { const r = await p.post('round/start'); assert.equal(r.s, 200); await wait(ms ?? drops.reduce((a, b) => a + b)); return p.post('round/finish', { round: r.round, drops }); };

// ---- phone rules
for (const x of ['0512345678', '512345678', '+966512345678', '00966512345678', '٠٥١٢٣٤٥٦٧٨', '+966 51 234 5678']) assert.equal(phone(x), '+966512345678');
for (const x of ['0412345678', '05123456', '05123456789', '+971501234567', 'abc', '']) assert.equal(phone(x), null); assert.equal(new Set(CITIES).size, CITIES.length); ok(`Saudi mobile formats, and ${CITIES.length} cities with no repeats`);

// ---- main administrator
const root = new Client(); assert.equal((await root.get('admin/me')).setup, true);
assert.equal((await root.post('admin/setup', { token: 'wrong', username: 'boss', name: 'المدير', password: 'Password123' })).s, 401);
assert.equal((await root.post('admin/setup', { token: 'local-setup-token-123', username: 'boss', name: 'المدير', password: 'short1' })).s, 400);
assert.equal((await root.post('admin/setup', { token: 'local-setup-token-123', username: 'boss', name: 'المدير', password: 'Password123' })).s, 200); assert.match(root.raw, /HttpOnly; Secure; SameSite=Strict/);
assert.equal((await new Client().post('admin/setup', { token: 'local-setup-token-123', username: 'boss2', name: 'ثاني', password: 'Password123' })).s, 409); ok('first set-up works once, only with its secret');

// ---- players
const a = new Client(), b = new Client();
assert.equal((await a.post('round/start')).s, 401); assert.equal((await a.post('guest')).s, 403); ok('no playing before registration');
const bad = await a.post('register', { name: 'سارة', phone: '123', city: 'باريس' }); assert.deepEqual(Object.keys(bad.fields).sort(), ['city', 'consent', 'name', 'phone']); ok('every missing field and the consent are asked for');
assert.equal((await a.call('POST', 'register', person(1), { origin: 'https://evil.example' })).s, 403); ok('requests from other sites are refused');
const ra = await a.post('register', person(1, { nick: 'نجمة' })); assert.equal(ra.s, 200); assert.equal(ra.player.verified, false); assert.match(ra.code, /^(\w{4}-){3}\w{4}$/); assert.ok(!JSON.stringify(ra).includes('0500000001') && !JSON.stringify(ra).includes('+966'));
assert.equal((await b.post('register', person(1, { phone: '+966500000001' }))).s, 409); assert.equal((await b.post('register', person(2, { name: 'محمد القحطاني', city: 'الرياض', invite: ra.player.invite }))).s, 200); assert.equal((await a.get('me')).player.invited, 1); ok('one account per number, however it is written; invitation is counted');

const fast = await a.post('round/start'); assert.equal((await a.post('round/finish', { round: fast.round, drops: good })).status, 'rejected'); ok('a result faster than real time is refused');
const r2 = await a.post('round/start'), r3 = await a.post('round/start'); await wait(sum);
assert.equal((await b.post('round/finish', { round: r2.round, drops: good })).s, 404); assert.equal((await a.post('round/finish', { round: r3.round, drops: good.slice(0, 2), score: 1e6, total: 1e6 })).status, 'rejected');
const trio = await Promise.all([1, 2, 3].map(() => a.post('round/finish', { round: r2.round, drops: good }))); assert.ok(trio.every(x => x.status === 'done' && x.score === want)); assert.equal(trio.filter(x => !x.repeat).length, 1);
assert.equal((await a.post('profile', { nick: 'نجمة', city: 'جدة', total: 999999, best: 9 })).player.total, want); ok("someone else's round, a claimed score, a repeat and an edited total all add nothing");
assert.equal((await round(b, [good[0], 60])).status, 'done');
for (const k of ['day', 'week', 'month', 'all']) { const x = await b.get('leaderboard?range=' + k); assert.deepEqual(x.rows.map(r => r.name), ['نجمة', 'محمد']); assert.ok(x.rows[1].me && !/966|0500|القحطاني|"id"/.test(JSON.stringify(x))); }
assert.deepEqual((await b.get('leaderboard?range=all&city=' + encodeURIComponent('الرياض'))).rows.map(r => r.name), ['محمد']); assert.equal((await b.get('me')).player.rank, 2); ok('ranking by day, week, month, all and city, with no phone or full name');

const a2 = new Client(); assert.equal((await a2.post('login', { phone: '0500000001' })).error, 'need_code'); assert.equal((await a2.post('login', { phone: '0500000001', code: 'AAAA-AAAA-AAAA-AAAA' })).s, 401); assert.equal((await a2.post('login', { phone: '0500000002', code: ra.code })).s, 401);
assert.equal((await a2.post('login', { phone: '0500000001', code: ra.code.toLowerCase() })).player.total, want); ok('another device needs the number and its own code');
assert.equal((await a.post('profile', { phone: '0599999999' })).s, 400); assert.equal((await a.post('profile/phone', { phone: '0599999999' })).error, 'otp_off'); ok('the phone cannot be changed without a check');

// ---- management: permissions
for (const p of ['stats', 'players', 'logs', 'settings', 'admins', 'reports']) assert.equal((await a.get('admin/' + p)).s, 401); ok('a player cannot reach management');
const mk = async (u, role, permissions, by = root) => by.post('admin/admins', { username: u, name: 'مشرف ' + u, role, permissions, password: 'Temporary1' });
assert.equal((await mk('mod1', 'moderator', ['admins.manage'])).s, 400); assert.equal((await mk('x1', 'super_admin', [])).s, 400);
const modId = (await mk('mod1', 'moderator', ['players.view', 'board.view'])).id, admId = (await mk('adm1', 'admin', ['players.view', 'admins.manage'])).id; assert.equal((await mk('mod1', 'moderator', [])).s, 409);
const sign = async u => { const k = new Client(); assert.equal((await k.post('admin/login', { username: u, password: 'Temporary1' })).admin.mustChange, true); assert.equal((await k.get('admin/players')).error, 'must_change'); assert.equal((await k.post('admin/password', { old: 'Temporary1', password: 'Changed12345' })).s, 200); return k; };
const mod = await sign('mod1'), adm = await sign('adm1'); ok('a new administrator must replace the temporary password first');
const uid = (await root.get('admin/players')).rows.find(x => x.nick === 'نجمة').id;
const gates = [['GET', 'player?id=' + uid, 'players.details'], ['PUT', 'player', 'players.manage'], ['POST', 'player/ban', 'players.ban'], ['POST', 'player/points', 'points.manage'], ['POST', 'player/code', 'players.manage'], ['POST', 'player/delete', 'players.manage'], ['POST', 'players/export', 'players.export'], ['GET', 'rounds', 'points.manage'], ['POST', 'rounds', 'points.manage'], ['GET', 'reports', 'reports.view'],
  ['GET', 'competitions', 'competitions.manage'], ['POST', 'competitions', 'competitions.manage'], ['POST', 'season', 'competitions.manage'], ['GET', 'settings', 'settings.manage'], ['PUT', 'settings', 'settings.manage'], ['GET', 'admins', 'admins.manage'], ['POST', 'admins', 'admins.manage'], ['PUT', 'admins', 'admins.manage'], ['POST', 'admins/status', 'admins.manage'], ['POST', 'admins/password', 'admins.manage'], ['GET', 'logs', 'admins.manage'], ['GET', 'security', 'admins.manage']];
for (const [m, p] of gates) assert.equal((await mod.call(m, 'admin/' + p, m === 'GET' ? null : { id: uid, reason: 'تجربة', points: 5 })).error, 'denied', p); assert.equal((await mod.get('admin/players')).s, 200); ok(`a moderator is refused at all ${gates.length} doors not opened for him`);
await root.put('admin/admins', { id: modId, name: 'مشرف', role: 'moderator', permissions: ['players.details'] }); assert.equal((await mod.get('admin/players')).s, 403); assert.equal((await mod.get('admin/player?id=' + uid)).s, 200); ok('a changed permission takes effect at once');
const seen = await mod.get('admin/player?id=' + uid); assert.match(seen.player.phone, /•/); assert.match((await root.get('admin/players')).rows[0].phone, /^05\d{8}$/); assert.equal((await adm.get('admin/players?q=0500000001')).count, 0); assert.equal((await root.get('admin/players?q=0500000001')).count, 1); ok('phone numbers are masked, and cannot be searched, without the permission');
const bossId = (await root.get('admin/admins')).rows.find(x => x.role === 'super_admin').id;
assert.equal((await mk('evil', 'admin', ['points.manage'], adm)).s, 403); for (const id of [bossId, admId, modId]) { assert.equal((await adm.post('admin/admins/password', { id, password: 'Hacked123456' })).s, 403); assert.equal((await adm.put('admin/admins', { id, name: 'اسم', role: 'admin', permissions: ['admins.manage'] })).s, 403); assert.equal((await adm.post('admin/admins/status', { id, status: 'deleted' })).s, 403); }
assert.equal((await mk('kid', 'moderator', ['players.view'], adm)).s, 200); ok('an administrator cannot give more than he has, or touch the main one, himself, or someone with more');

// ---- management: players and points
assert.equal((await root.post('admin/player/points', { id: uid, points: 100, reason: '' })).s, 400); assert.equal((await root.post('admin/player/points', { id: uid, points: -999999, reason: 'خصم' })).s, 400); assert.equal((await root.post('admin/player/points', { id: uid, points: 100, reason: 'تعويض عن عطل' })).total, want + 100);
const logs = (await root.get('admin/logs')).rows, l = logs.find(x => x.action === 'points.adjust'); assert.equal(l.reason, 'تعويض عن عطل'); assert.equal(l.admin, 'المدير'); assert.equal(l.details.points, 100); assert.equal(logs.filter(x => x.action === 'points.adjust').length, 1); assert.ok(!/0500000|966/.test(JSON.stringify(logs))); ok('points change only with a reason, and the log keeps who, why and when');
assert.equal((await root.post('admin/player/ban', { id: uid, banned: true, reason: 'غش' })).s, 200); assert.equal((await a.post('round/start')).error, 'banned'); assert.ok(!(await b.get('leaderboard')).rows.some(x => x.name === 'نجمة')); await root.post('admin/player/ban', { id: uid, banned: false, reason: 'مراجعة' }); assert.equal((await a.post('round/start')).s, 200); ok('ban and unban');
assert.equal((await root.put('admin/player', { id: uid, phone: '0500000002' })).s, 409); assert.equal((await root.put('admin/player', { id: uid, city: 'أبها' })).s, 200); const ex = await root.post('admin/players/export'); assert.equal(ex.rows.length, 2); assert.equal((await root.get('admin/player?id=' + uid)).rounds.length, 3); ok('edit, history and export');

const pro = []; for (let i = 0; i < 31; i++) pro.push(aim(i, 0)); pro.push(60);
const held = await round(b, pro); assert.equal(held.status, 'review'); const rev = (await root.get('admin/rounds')).rows.find(x => x.status === 'review');
const two = await Promise.all([1, 2].map(() => root.post('admin/rounds', { id: rev.id, approve: true, reason: 'لعب سليم' }))); assert.equal(two.filter(x => x.s === 200).length, 1); const bm = (await b.get('me')).player; assert.equal(bm.best, held.score); assert.equal((await root.get('admin/logs')).rows.filter(x => x.action === 'round.approve').length, 1); ok('robot-like accuracy waits for a decision, counted once: ' + bm.total);
const st = await root.get('admin/stats'); assert.equal(st.players, 2); assert.equal(st.points, bm.total + want + 100); assert.equal(st.rounds, 3); assert.equal(st.playedDay, 2); assert.equal(st.top[0].total, bm.total); const rep = await root.get('admin/reports?days=7'); assert.equal(rep.daily.length, 7); assert.equal(rep.daily[6].joined, 2); assert.equal(rep.daily[6].fresh, 2); assert.equal(rep.average, 1.5); ok('dashboard and reports match what was played');

// ---- competitions, settings, seasons
const t = Date.now(); assert.equal((await root.post('admin/competitions', { title: 'تحدي', starts_at: t, ends_at: t - 1 })).s, 400); await root.post('admin/competitions', { title: 'تحدي الأسبوع', starts_at: t, ends_at: t + 1e7 }); await round(a, [good[0], 60]); const cup = await a.get('leaderboard?range=cup'); assert.equal(cup.competition.title, 'تحدي الأسبوع'); assert.deepEqual(cup.rows.map(x => x.name), ['نجمة']); ok('a competition ranks only what was played inside its dates');
assert.equal((await root.put('admin/settings', { config: { speedStart: 0 } })).s, 400); await root.put('admin/settings', { config: { enabled: false } }); assert.equal((await a.post('round/start')).error, 'closed'); await root.put('admin/settings', { config: { enabled: true } }); const before = (await a.get('me')).player.total; await root.post('admin/season', { name: 'الموسم الثاني' }); assert.equal((await a.get('leaderboard')).rows.length, 0); assert.equal((await a.get('me')).player.total, before); ok('settings, pause, and a new season that keeps totals');

// ---- text-message codes, against a stand-in for the message service
await root.put('admin/settings', { platform: { otp: true } }); const d = new Client(), form = person(5, { name: 'خالد الحربي' }); assert.equal((await d.post('register', form)).otp, true); assert.equal(sms[0].recipients[0], '966500000005'); assert.equal((await d.get('me')).s, 401);
const code = sms[0].body.match(/\d{6}/)[0], wrong = code === '000000' ? '111111' : '000000'; assert.equal((await d.post('register/verify', { phone: form.phone, code: wrong })).s, 400); assert.equal((await d.post('register', form)).s, 429); const reg = await d.post('register/verify', { phone: form.phone, code }); assert.equal(reg.player.verified, true); assert.equal((await new Client().post('register/verify', { phone: form.phone, code })).s, 400);
const d2 = new Client(); assert.equal((await d2.post('profile/phone', { phone: '0500000006' })).s, 401); await d.post('profile/phone', { phone: '0500000006' }); for (let i = 0; i < 5; i++) await d.post('profile/phone', { phone: '0500000006', code: wrong }); assert.equal((await d.post('profile/phone', { phone: '0500000006', code: sms[1].body.match(/\d{6}/)[0] })).s, 400); ok('codes work once, stop after five wrong tries, and cannot be re-sent within a minute');

// ---- deletion, lock-out
assert.equal((await d.post('profile/delete', {})).s, 400); assert.equal((await d.post('profile/delete', { confirm: true })).s, 200); assert.equal((await d.get('me')).s, 401); assert.equal((await root.get('admin/players?q=' + encodeURIComponent('خالد'))).count, 0); ok('a player can delete his account and details');
await root.post('admin/admins/status', { id: modId, status: 'suspended' }); assert.equal((await mod.get('admin/stats')).s, 401); assert.equal((await new Client().post('admin/login', { username: 'mod1', password: 'Changed12345' })).s, 401); ok('a suspended administrator is out immediately');
const z = new Client(); let last; for (let i = 0; i < 7; i++) last = await z.post('admin/login', { username: 'boss', password: 'nope' + i }); assert.equal(last.s, 429); const sec = (await root.get('admin/security')).rows; assert.ok(sec.some(x => x.kind === 'admin_login_wrong') && sec.some(x => x.kind === 'admin_denied') && sec.some(x => x.kind === 'round_rejected')); ok('password guessing is stopped and written down');
const pg = await fetch(BASE + '/admin'); assert.match(pg.headers.get('content-security-policy'), /script-src 'self'/); assert.equal(pg.headers.get('x-frame-options'), 'DENY'); for (const p of ['register', 'leaderboard', 'profile', 'privacy', 'terms']) assert.equal((await fetch(BASE + '/' + p)).status, 200, p); assert.equal((await fetch(BASE + '/nothing-here')).status, 404); ok('every page address answers, with its protections');
