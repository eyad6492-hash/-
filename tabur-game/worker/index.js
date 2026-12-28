import { DEFAULTS, BADGES, replay, addToTotal } from '../public/js/rules.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
class Fail extends Error { constructor(status, code, text) { super(text); this.status = status; this.code = code; } }
const fail = (status, code, text) => { throw new Fail(status, code, text); };
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const hash = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const OPEN_MS = 3 * 3600e3, KSA = 3 * 3600e3, DAY = 864e5;

const setting = async (env, key) => JSON.parse((await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first('value')) || '{}');
const config = async env => ({ ...DEFAULTS, ...(await setting(env, 'config')) });

function cleanName(v) {
  const s = String(v ?? '').normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}<>]/gu, '').replace(/\s+/g, ' ').trim();
  if ([...s].length < 2 || [...s].length > 16) fail(400, 'name', 'اللقب من حرفين إلى 16 حرف');
  return s;
}
async function body(req) {
  const t = await req.text();
  if (t.length > 20000) fail(413, 'size', 'الطلب كبير');
  try { const v = JSON.parse(t || '{}'); return v && typeof v === 'object' ? v : {}; } catch { fail(400, 'json', 'طلب غير صحيح'); }
}
async function player(req, env) {
  const t = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  const p = t && await env.DB.prepare('SELECT p.* FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.token_hash=?').bind(await hash(t)).first();
  return p || fail(401, 'auth', 'ابدأ من جديد');
}
const view = p => ({ id: p.id, name: p.name, total: p.total, best: p.best, bestBoxes: p.best_boxes, rounds: p.rounds, level: p.level, badges: JSON.parse(p.badges), saved: !!p.code_hash });

async function session(env, id) {
  const token = random(32);
  await env.DB.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await hash(token), id, Date.now()).run();
  return token;
}

// Start of the current day, week (from Sunday) or month in Riyadh time.
function since(range, now) {
  const d = new Date(now + KSA), day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (range === 'day') return day - KSA;
  if (range === 'week') return day - d.getUTCDay() * DAY - KSA;
  if (range === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - KSA;
  return 0;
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
  const me = await player(req, env), b = await body(req), now = Date.now();
  for (let tries = 0; tries < 4; tries++) {
    const r = await env.DB.prepare('SELECT * FROM rounds WHERE id=? AND player_id=?').bind(String(b.round), me.id).first();
    if (!r) fail(404, 'round', 'الجولة غير موجودة');
    const p = await env.DB.prepare('SELECT * FROM players WHERE id=?').bind(me.id).first();
    // The same round sent twice gets its first answer again and adds nothing.
    if (r.status !== 'open') return json({ status: r.status, score: r.score, boxes: r.boxes, bonus: r.bonus, reason: r.reason, repeat: true, player: view(p) });
    const c = JSON.parse(r.config), v = check(c, r, b.drops, now);
    if (!v.s || v.review) {
      const st = v.s ? 'review' : 'rejected';
      await env.DB.prepare("UPDATE rounds SET status=?, finished_at=?, drops=?, boxes=?, best_combo=?, score=?, bonus=0, reason=? WHERE id=? AND status='open'")
        .bind(st, now, JSON.stringify(b.drops ?? null).slice(0, 16000), v.s?.boxes ?? 0, v.s?.bestCombo ?? 0, v.s?.score ?? 0, v.reason || v.review, r.id).run();
      return json({ status: st, score: v.s?.score ?? 0, boxes: v.s?.boxes ?? 0, bonus: 0, reason: v.reason || v.review, player: view(p) });
    }
    const out = await credit(env, r, p, v.s, b.drops, now, 'open');
    if (out) return json(out);
  }
  fail(409, 'busy', 'حاول مرة ثانية');
}

// Both writes succeed together or not at all, and only while the round is uncounted.
async function credit(env, r, p, s, drops, now, from) {
  const add = addToTotal(await config(env), p.total, p.level, s.score);
  const have = JSON.parse(p.badges), fresh = BADGES.filter(x => !have.includes(x.id) && x.ok(s)).map(x => x.id);
  const [a] = await env.DB.batch([
    env.DB.prepare('UPDATE players SET total=?, level=?, best=MAX(best,?), best_boxes=MAX(best_boxes,?), rounds=rounds+1, badges=?, seen_at=? WHERE id=? AND rounds=? AND total=? AND EXISTS(SELECT 1 FROM rounds WHERE id=? AND status=?)')
      .bind(add.total, add.level, s.score, s.boxes, JSON.stringify([...have, ...fresh]), now, p.id, p.rounds, p.total, r.id, from),
    env.DB.prepare("UPDATE rounds SET status='done', finished_at=?, drops=?, boxes=?, best_combo=?, score=?, bonus=? WHERE id=? AND status=? AND changes()=1")
      .bind(r.finished_at || now, JSON.stringify(drops), s.boxes, s.bestCombo, s.score, add.bonus, r.id, from),
  ]);
  if (!a.meta.changes) return null;
  const q = await env.DB.prepare('SELECT * FROM players WHERE id=?').bind(p.id).first();
  return { status: 'done', score: s.score, boxes: s.boxes, bonus: add.bonus, badges: fresh, record: s.score > p.best, player: view(q) };
}

async function board(env, range) {
  const season = (await setting(env, 'season')).id;
  const { results } = await env.DB.prepare(`SELECT p.id, p.name, p.level, SUM(r.score + r.bonus) total, MAX(r.score) best, COUNT(*) rounds
    FROM rounds r JOIN players p ON p.id=r.player_id WHERE r.status='done' AND r.season=? AND r.finished_at>=? AND p.hidden=0
    GROUP BY p.id ORDER BY total DESC, best DESC LIMIT 50`).bind(season, since(range, Date.now())).all();
  return results;
}

const routes = {
  'GET /api/config': async (req, env) => json({ config: await config(env), season: await setting(env, 'season') }),

  'POST /api/player': async (req, env) => {
    const id = crypto.randomUUID(), now = Date.now(), name = 'ضيف ' + (1000 + crypto.getRandomValues(new Uint16Array(1))[0] % 9000);
    await env.DB.prepare('INSERT INTO players (id,name,created_at,seen_at) VALUES (?,?,?,?)').bind(id, name, now, now).run();
    return json({ token: await session(env, id), player: view(await env.DB.prepare('SELECT * FROM players WHERE id=?').bind(id).first()) });
  },
  'GET /api/me': async (req, env) => json({ player: view(await player(req, env)) }),
  'POST /api/name': async (req, env) => {
    const p = await player(req, env), name = cleanName((await body(req)).name);
    await env.DB.prepare('UPDATE players SET name=? WHERE id=?').bind(name, p.id).run();
    return json({ player: view({ ...p, name }) });
  },
  // Optional account: one private code moves the progress to another device. No email, no phone.
  'POST /api/account/code': async (req, env) => {
    const p = await player(req, env), abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', r = [];
    while (r.length < 16) for (const x of crypto.getRandomValues(new Uint8Array(32))) if (x < 248 && r.length < 16) r.push(abc[x % 31]);
    await env.DB.prepare('UPDATE players SET code_hash=? WHERE id=?').bind(await hash(r.join('')), p.id).run();
    return json({ code: r.join('').replace(/(.{4})(?=.)/g, '$1-') });
  },
  'POST /api/account/restore': async (req, env) => {
    const code = String((await body(req)).code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const p = code.length === 16 && await env.DB.prepare('SELECT * FROM players WHERE code_hash=?').bind(await hash(code)).first();
    if (!p) fail(404, 'code', 'الرمز غير صحيح');
    return json({ token: await session(env, p.id), player: view(p) });
  },

  'POST /api/round/start': async (req, env) => {
    const p = await player(req, env), c = await config(env), now = Date.now();
    if (!c.enabled) fail(503, 'closed', 'اللعبة متوقفة مؤقتاً');
    const n = await env.DB.prepare('SELECT COUNT(*) n FROM rounds WHERE player_id=? AND started_at>?').bind(p.id, now - 6e4).first('n');
    if (n >= 30) fail(429, 'slow', 'هدّ شوي وجرّب بعد دقيقة');
    const id = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM rounds WHERE player_id=? AND status='open' AND id NOT IN (SELECT id FROM rounds WHERE player_id=? AND status='open' ORDER BY started_at DESC LIMIT 2)").bind(p.id, p.id),
      env.DB.prepare('INSERT INTO rounds (id,player_id,season,started_at,config) VALUES (?,?,?,?,?)').bind(id, p.id, (await setting(env, 'season')).id, now, JSON.stringify(c)),
    ]);
    return json({ round: id, config: c });
  },
  'POST /api/round/finish': finish,
  'GET /api/leaderboard': async (req, env, url) => {
    const range = url.searchParams.get('range');
    return json({ rows: await board(env, ['day', 'week', 'month'].includes(range) ? range : 'season') });
  },

  // Management. Every path below needs the ADMIN_KEY secret.
  'GET /api/admin/stats': async (req, env) => {
    const one = q => env.DB.prepare(q).first();
    const [players, rounds, active, checks] = await Promise.all([
      one('SELECT COUNT(*) players, COALESCE(SUM(total),0) points FROM players'),
      one("SELECT COUNT(*) rounds FROM rounds WHERE status='done'"),
      env.DB.prepare('SELECT id, name, rounds, total, best, hidden FROM players ORDER BY rounds DESC LIMIT 20').all(),
      env.DB.prepare("SELECT r.id, r.status, r.reason, r.score, r.boxes, r.finished_at, p.name FROM rounds r JOIN players p ON p.id=r.player_id WHERE r.status IN ('review','rejected') ORDER BY r.finished_at DESC LIMIT 50").all(),
    ]);
    return json({ ...players, ...rounds, active: active.results, checks: checks.results, config: await config(env), season: await setting(env, 'season') });
  },
  'PUT /api/admin/config': async (req, env) => {
    const b = await body(req), c = await config(env);
    for (const [k, v] of Object.entries(b)) {
      if (!(k in DEFAULTS)) fail(400, 'config', 'إعداد غير معروف: ' + k);
      const good = k === 'enabled' ? typeof v === 'boolean'
        : k === 'levels' ? Array.isArray(v) && v.length && v[0].at === 0 && v.every((l, i) => typeof l.name === 'string' && l.name && Number.isFinite(l.at) && Number.isFinite(l.bonus) && l.bonus >= 0 && (!i || l.at > v[i - 1].at))
        : Number.isFinite(v) && v >= 0 && !(['growEvery', 'stageEvery'].includes(k) && (!Number.isInteger(v) || v < 1)) && !(['speedStart', 'speedMax', 'travel'].includes(k) && v <= 0);
      if (!good) fail(400, 'config', 'قيمة غير صحيحة: ' + k);
      c[k] = v;
    }
    await env.DB.prepare("UPDATE settings SET value=? WHERE key='config'").bind(JSON.stringify(c)).run();
    return json({ config: c });
  },
  // Starts a new competition. Players keep their totals; only the boards start again.
  'POST /api/admin/season': async (req, env) => {
    const s = { id: (await setting(env, 'season')).id + 1, name: cleanName((await body(req)).name) };
    await env.DB.prepare("UPDATE settings SET value=? WHERE key='season'").bind(JSON.stringify(s)).run();
    return json({ season: s });
  },
  'POST /api/admin/hide': async (req, env) => {
    const b = await body(req);
    await env.DB.prepare('UPDATE players SET hidden=? WHERE id=?').bind(b.hidden ? 1 : 0, String(b.id)).run();
    return json({ ok: true });
  },
  'POST /api/admin/approve': async (req, env) => {
    const r = await env.DB.prepare("SELECT * FROM rounds WHERE id=? AND status='review'").bind(String((await body(req)).id)).first();
    if (!r) fail(404, 'round', 'الجولة غير موجودة');
    const drops = JSON.parse(r.drops), p = await env.DB.prepare('SELECT * FROM players WHERE id=?').bind(r.player_id).first();
    return json(await credit(env, r, p, replay(JSON.parse(r.config), drops), drops, Date.now(), 'review') || fail(409, 'busy', 'حاول مرة ثانية'));
  },
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      const f = routes[`${req.method} ${url.pathname}`] || fail(404, 'path', 'غير موجود');
      if (url.pathname.startsWith('/api/admin/')) {
        const k = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
        if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16 || await hash(k) !== await hash(env.ADMIN_KEY)) fail(401, 'admin', 'مفتاح الإدارة غير صحيح');
      }
      return await f(req, env, url);
    } catch (e) {
      if (e instanceof Fail) return json({ error: e.code, message: e.message }, e.status);
      console.error(e); return json({ error: 'server', message: 'صار خطأ، حاول مرة ثانية' }, 500);
    }
  },
};
