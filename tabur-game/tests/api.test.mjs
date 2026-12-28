// Run against a local server: npm run db:local && npx wrangler dev --local, then npm test
import assert from 'node:assert/strict';
import { DEFAULTS as c, position, replay } from '../public/js/rules.js';
const BASE = process.env.BASE || 'http://localhost:8787', KEY = process.env.ADMIN_KEY || 'local-test-admin-key';
const api = async (m, p, b, t) => { const r = await fetch(BASE + '/api/' + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: 'Bearer ' + t }) }, body: b && JSON.stringify(b) }); return { s: r.status, ...(await r.json()) }; };
const wait = ms => new Promise(k => setTimeout(k, ms)), ok = t => console.log('ok  ' + t);
const aim = (n, x) => { let b = 60; for (let t = 60; t < 3000; t++) if (Math.abs(position(c, n, t) - x) < Math.abs(position(c, n, b) - x)) b = t; return b; };
const good = [aim(0, 0), aim(1, 0), 60], sum = good.reduce((a, b) => a + b);

const a = await api('POST', 'player'), b = await api('POST', 'player'); assert.ok(a.token && b.token); ok('guests get their own id with no sign-up');
assert.equal((await api('POST', 'round/start')).s, 401); ok('a round needs a player');
const n = 'لاعب' + Date.now() % 1e6; assert.equal((await api('POST', 'name', { name: n }, a.token)).player.name, n); assert.equal((await api('POST', 'name', { name: 'x' }, a.token)).s, 400); ok('nickname');

const r1 = await api('POST', 'round/start', {}, a.token), fast = await api('POST', 'round/finish', { round: r1.round, drops: good }, a.token);
assert.equal(fast.status, 'rejected'); assert.equal(fast.player.total, 0); ok('a result faster than real time is refused');
const r2 = await api('POST', 'round/start', {}, a.token), r3 = await api('POST', 'round/start', {}, a.token), rb = await api('POST', 'round/start', {}, b.token); await wait(sum);
assert.equal((await api('POST', 'round/finish', { round: r2.round, drops: good }, b.token)).s, 404); ok("another player's round is refused");
assert.equal((await api('POST', 'round/finish', { round: r3.round, drops: good.slice(0, 2), score: 99999 }, a.token)).status, 'rejected'); ok('an unfinished round, or a claimed score, is refused');
const want = replay(c, good), both = await Promise.all([1, 2, 3].map(() => api('POST', 'round/finish', { round: r2.round, drops: good }, a.token)));
assert.ok(both.every(x => x.status === 'done' && x.score === want.score)); assert.equal((await api('GET', 'me', null, a.token)).player.total, want.score); assert.equal(both.filter(x => !x.repeat).length, 1); ok('a round sent three times at once counts once: ' + want.score);
await api('POST', 'round/finish', { round: rb.round, drops: [good[0], 60] }, b.token);
for (const k of ['day', 'week', 'month']) { const { rows } = await api('GET', 'leaderboard?range=' + k); const i = rows.findIndex(x => x.id === a.player.id), j = rows.findIndex(x => x.id === b.player.id); assert.ok(i >= 0 && j > i); } ok('both players share one board, in order, by day, week and month');

const code = (await api('POST', 'account/code', {}, a.token)).code, other = await api('POST', 'account/restore', { code: code.toLowerCase() }); assert.equal(other.player.total, want.score); assert.equal((await api('POST', 'account/restore', { code: 'AAAA-AAAA-AAAA-AAAA' })).s, 404); ok('the code brings progress to another device');
assert.equal((await api('GET', 'admin/stats')).s, 401); assert.equal((await api('PUT', 'admin/config', { speedStart: 0 }, KEY)).s, 400);
assert.equal((await api('PUT', 'admin/config', { enabled: false }, KEY)).config.enabled, false); assert.equal((await api('POST', 'round/start', {}, a.token)).s, 503); await api('PUT', 'admin/config', { enabled: true }, KEY); ok('management is locked, and can stop the game');

// Thirty exact drops: held for review, then approved once
const r4 = await api('POST', 'round/start', {}, b.token), pro = []; for (let i = 0; i < 31; i++) pro.push(aim(i, 0)); pro.push(60); await wait(pro.reduce((x, y) => x + y));
const held = await api('POST', 'round/finish', { round: r4.round, drops: pro }, b.token); assert.equal(held.status, 'review');
const [x, y] = await Promise.all([1, 2].map(() => api('POST', 'admin/approve', { id: r4.round }, KEY))); assert.equal([x, y].filter(v => v.status === 'done').length, 1);
const me = (await api('GET', 'me', null, b.token)).player; assert.equal(me.best, held.score); assert.equal(me.level, 0 + (me.total >= 1500)); ok(`robot-like accuracy waits for approval (${held.score}), and the level bonus is paid once: ${me.total}`);
await api('POST', 'admin/season', { name: 'موسم تجربة' }, KEY); assert.equal((await api('GET', 'leaderboard?range=day')).rows.length, 0); assert.equal((await api('GET', 'me', null, b.token)).player.total, me.total); ok('a new season clears the board and keeps totals');
