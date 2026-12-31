// Performance audit: boots a throwaway Worker with demo data + 60 extra clients, then measures each page
// on an emulated phone with a mobile-like network (150 ms latency): load time, API calls, duplicate API
// calls, static requests and bytes. Run: npm run build && node tests/perf.mjs [label]
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const PORT = 8796, PROXY = 8795, BASE = `http://localhost:${PROXY}`, ORIGIN = `http://localhost:${PORT}`, STATE = '.wrangler/perf-state', SETUP = 'perf-setup-token-123456';
const LABEL = process.argv[2] || 'run';
fs.rmSync(STATE, { recursive: true, force: true });
execSync(`npx wrangler d1 migrations apply DB --local --persist-to ${STATE}`, { stdio: 'ignore' });
const dev = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', STATE, '--var', `SETUP_TOKEN:${SETUP}`, '--var', `VAULT_KEY:${Buffer.alloc(32, 3).toString('base64')}`], { stdio: 'ignore', detached: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 60; i++) { try { if ((await fetch(ORIGIN + '/api/auth/status')).ok) break; } catch {} await wait(500); }
// Mobile-like network: a local proxy adds 150 ms to every request and counts what really reaches the
// server (including the service worker's own fetches, which browser throttling does not see).
import http from 'node:http';
const LATENCY = 150; let served = [];
http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => setTimeout(() => {
    const up = http.request(ORIGIN + req.url, { method: req.method, headers: { ...req.headers, host: `localhost:${PORT}` } }, (r) => {
      served.push({ url: req.url, status: r.statusCode, api: req.url.startsWith('/api/') });
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); }); up.end(Buffer.concat(chunks));
  }, LATENCY));
}).listen(PROXY);

let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch(ORIGIN + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'mbcc', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return r.json().catch(() => ({}));
};
await call('POST', '/api/auth/setup', { setup_token: SETUP, display_name: 'Owner', username: 'owner', password: 'owner-password-1' });
await call('POST', '/api/auth/login', { username: 'owner', password: 'owner-password-1' });
await call('POST', '/api/demo/seed', {});
const today = new Date().toISOString().slice(0, 10);
for (let i = 1; i <= 60; i++) {
  const c = await call('POST', '/api/clients', { name: `عميل أداء ${i}`, phone: `05000${String(i).padStart(5, '0')}`, subscription: { sub_type: 'open', monthly_amount: 1000 + i, start_date: '2026-06-01' } });
  if (c.id && i % 2) await call('POST', `/api/clients/${c.id}/payments`, { amount: 1000 + i, date: today });
  if (c.id && i % 3 === 0) await call('POST', '/api/followups', { client_id: c.id, rating: 'good' });
}

const ROUTES = ['', 'clients', 'clients/demo_c1', 'followup', 'tasks', 'subscriptions', 'payments', 'payments/upcoming', 'dues', 'campaigns', 'reports', 'quotes', 'calendar', 'trials', 'activity', 'settings', 'search?q=عميل'];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE }]);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.enable');

let reqs = [], inflight = 0, lastDone = 0;
page.on('request', () => { inflight++; });
page.on('requestfailed', () => { inflight--; lastDone = Date.now(); });
page.on('requestfinished', async (r) => { inflight--; lastDone = Date.now(); const s = await r.sizes().catch(() => ({})); const res = await r.response(); const st = res ? await res.headerValue('server-timing').catch(() => null) : null;
  if (st) { const m = /"(\d+) round trips";dur=(\d+)/.exec(st); if (m) trips[r.url().replace(BASE, '').split('?')[0]] = { trips: +m[1], ms: +m[2] }; }
  reqs.push({ url: r.url().replace(BASE, ''), status: res?.status(), bytes: s.responseBodySize || 0, sw: !!res?.fromServiceWorker() }); });
const trips = {};
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
// done = no request in flight for 400 ms; the time reported is when the last response arrived
const idle = async () => { await wait(50); for (let quiet = 0; quiet < 8;) { await wait(50); quiet = inflight === 0 ? quiet + 1 : 0; } };
const summary = (t0) => {
  const end = Math.max(lastDone, t0);
  const api = reqs.filter((r) => r.url.startsWith('/api/'));
  const counts = {}; for (const r of api) counts[r.url] = (counts[r.url] || 0) + 1;
  return { ms: end - t0, api: api.length, dupApi: Object.values(counts).reduce((a, n) => a + n - 1, 0), dupList: Object.entries(counts).filter(([, n]) => n > 1).map(([u, n]) => `${u}×${n}`), stat: reqs.length - api.length, net: served.filter((r) => !r.api).length, net304: served.filter((r) => !r.api && r.status === 304).length, s304: reqs.filter((r) => r.status === 304).length, kb: Math.round(reqs.reduce((a, r) => a + r.bytes, 0) / 1024) };
};
const out = { label: LABEL, cold: null, warm: null, nav: {} };
// 1) cold first load (empty cache, no service worker yet)
reqs = []; served = []; let t0 = Date.now(); await page.goto(BASE + '/'); await page.waitForSelector('.tiles'); await idle(); out.cold = summary(t0);
await page.evaluate(() => navigator.serviceWorker?.ready); await wait(4000);  // let the service worker install and fill its cache
// 2) warm reload (service worker + caches present)
reqs = []; served = []; t0 = Date.now(); await page.reload(); await page.waitForSelector('.tiles'); await idle(); out.warm = summary(t0);
// 3) in-app navigation to each section
for (const r of ROUTES) {
  reqs = []; served = []; t0 = Date.now();
  await page.evaluate((h) => { location.hash = '#/' + h; }, r); await idle();
  out.nav[r || 'dashboard'] = summary(t0);
}
// 4) second visit to the same sections (repeat navigation)
reqs = []; served = []; t0 = Date.now();
for (const r of ['clients', '', 'clients', '']) { await page.evaluate((h) => { location.hash = '#/' + h; }, r); await idle(); }
out.repeat4 = summary(t0);
out.errors = errors; out.trips = trips;
fs.writeFileSync(`tests/perf-${LABEL}.json`, JSON.stringify(out, null, 1));
const row = (k, v) => console.log(k.padEnd(20), String(v.ms).padStart(6) + 'ms', 'api', String(v.api).padStart(2), 'dup', v.dup ?? v.dupApi, 'static', String(v.stat).padStart(3), 'static-to-server', String(v.net).padStart(3), '(304:', String(v.net304) + ')', '304s', String(v.s304).padStart(3), v.kb + 'KB', v.dupList?.length ? v.dupList.join(' ') : '');
row('cold load', out.cold); row('warm reload', out.warm); for (const [k, v] of Object.entries(out.nav)) row('→ ' + k, v); row('repeat ×4', out.repeat4);
console.log('\nDB round trips per API call:'); for (const [k, v] of Object.entries(trips).sort((a, b) => b[1].trips - a[1].trips)) console.log('  ' + k.padEnd(34), String(v.trips).padStart(3), 'trips', String(v.ms).padStart(4) + 'ms');
console.log('errors:', errors.length ? errors : 'none');
await browser.close(); try { process.kill(-dev.pid); } catch {}
process.exit(0);
