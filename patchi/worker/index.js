// Patchi Hair CRM: Cloudflare Worker entry point.
// Serves the PWA and the JSON API. Every permission check happens here on the server.
import { HttpError, json } from './lib/util.js';
import { createContext, loadSession, requireUser } from './lib/context.js';
import { authRoutes } from './routes/auth.js';
import { staffRoutes } from './routes/staff.js';
import { salonRoutes } from './routes/salons.js';
import { salesRoutes } from './routes/sales.js';
import { planRoutes } from './routes/plans.js';
import { statsRoutes } from './routes/stats.js';
import { adminRoutes, runScheduled } from './routes/admin.js';
import { serveStatic } from './static.js';

const PUBLIC = new Set(['GET /api/auth/status', 'POST /api/auth/setup', 'POST /api/auth/login', 'POST /api/auth/logout', 'GET /api/zoho/callback', 'POST /api/zoho/hook/:token']);
const ALLOW_MUST_CHANGE = new Set(['GET /api/auth/me', 'POST /api/auth/password', 'GET /api/notifications/unread']);

const table = [];
for (const group of [authRoutes, staffRoutes, salonRoutes, salesRoutes, planRoutes, statsRoutes, adminRoutes]) {
  for (const [key, handler] of Object.entries(group)) {
    const [method, path] = key.split(' ');
    const names = [];
    const re = new RegExp('^' + path.replace(/:[A-Za-z_]+/g, (m) => { names.push(m.slice(1)); return '([^/]+)'; }) + '$');
    table.push({ key, method, re, names, handler, static: !names.length });
  }
}
table.sort((a, b) => Number(b.static) - Number(a.static));

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(self)',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; font-src 'self'; connect-src 'self' https://nominatim.openstreetmap.org; frame-src 'none'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
};
function withHeaders(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!r.headers.has(k)) r.headers.set(k, v);
  return r;
}

async function handleApi(req, env, ectx) {
  const url = new URL(req.url);
  if (!env.DB) return json({ error: 'قاعدة البيانات غير مربوطة (D1 binding DB)' }, 500);
  // CSRF: state-changing requests must come from our own JS (custom header + same origin)
  // Zoho's notices come from outside; the secret in their address is checked by the route itself.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !/^\/api\/zoho\/hook\/[\w-]+$/.test(url.pathname)) {
    if (req.headers.get('x-requested-with') !== 'patchi') return json({ error: 'طلب غير مسموح' }, 403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return json({ error: 'مصدر غير مسموح' }, 403);
  }
  if (env.TEST_MODE === '1' && url.pathname === '/api/test/cron') return json({ sent: await runScheduled(env, Number(req.headers.get('x-test-now')) || Date.now()) });
  const route = table.find((r) => r.method === req.method && r.re.test(url.pathname));
  if (!route) return json({ error: 'غير موجود' }, 404);
  // Test-only clock override (never enabled in production: requires the TEST_MODE var)
  const testNow = env.TEST_MODE === '1' ? Number(req.headers.get('x-test-now')) : NaN;
  const ctx = await createContext(req, env, Number.isFinite(testNow) && testNow > 0 ? testNow : Date.now());
  ctx.wait = (p) => ectx.waitUntil(p);
  const m = url.pathname.match(route.re);
  route.names.forEach((n, i) => { ctx.params[n] = decodeURIComponent(m[i + 1]); });
  await loadSession(ctx);
  if (!PUBLIC.has(route.key)) { ctx.allowMustChange = ALLOW_MUST_CHANGE.has(route.key); requireUser(ctx); }
  return route.handler(ctx);
}

// Background jobs. The account has no free cron trigger left, so a small Durable Object keeps an alarm that rings every
// 5 minutes, whether or not anyone has the site open. The first visitor after a deployment makes sure it is running.
const EVERY = 5 * 60e3;
export class Ticker {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch() { const at = await this.state.storage.getAlarm(); if (at === null || at < Date.now() - EVERY) await this.state.storage.setAlarm(Date.now() + 5000); return new Response('ok'); }
  async alarm() { await this.state.storage.setAlarm(Date.now() + EVERY); try { await runScheduled(this.env); } catch (e) { console.error('jobs', e.message); } }
}
let checked = 0;
async function keepTicking(env, now) { if (!env.TICKER || now - checked < EVERY) return; checked = now; await env.TICKER.get(env.TICKER.idFromName('main')).fetch('https://ticker/'); }

export default {
  async scheduled(_event, env, ectx) {
    ectx.waitUntil(runScheduled(env).then((n) => console.log('scheduled:', n.join(', ') || 'nothing due')));
  },
  async fetch(req, env, ectx) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        const res = await handleApi(req, env, ectx);
        if (url.pathname === '/api/notifications/unread' && res.ok && (env.TEST_MODE !== '1' || req.headers.get('x-test-jobs'))) ectx.waitUntil(keepTicking(env, Date.now()).catch((e) => console.error('ticker', e.message)));
        return withHeaders(res);
      }
      return withHeaders(serveStatic(req));
    } catch (e) {
      if (e instanceof HttpError) return withHeaders(json({ error: e.message, code: e.code, ...(e.extra || {}) }, e.status));
      const msg = String(e?.message || e);
      // the same form sent twice at the same moment: the first one was saved
      if (/UNIQUE constraint failed: (attachments\.file_id|\w+\.client_key)/.test(msg)) return withHeaders(json({ error: 'تم حفظ هذه العملية مسبقاً', code: 'duplicate' }, 409));
      console.error('Unhandled error:', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : msg);
      return withHeaders(json({ error: 'حدث خطأ غير متوقع في الخادم' }, 500));
    }
  },
};
