import { json, Fail, fail, DAY } from './lib.js';
import { routes } from './player.js';
import { handle } from './admin.js';

const PAGES = { '/register': '/', '/leaderboard': '/', '/profile': '/' };
const SAFE = {
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url), home = new URL(env.APP_ORIGIN), local = ['localhost', '127.0.0.1'].includes(url.hostname);
    // One official address: www and plain http go to https://taburbox.com
    if (!local && (url.hostname === 'www.' + home.hostname || url.protocol === 'http:')) return Response.redirect(home.origin + url.pathname + url.search, 301);
    if (/^\/(register|leaderboard|profile|admin|privacy|terms)\/$/.test(url.pathname)) return Response.redirect(url.origin + url.pathname.slice(0, -1) + url.search, 301);
    if (url.pathname.startsWith('/api/')) {
      try {
        // Changes are accepted from our own pages only
        if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) fail(403, 'origin', 'طلب غير مسموح');
        if (url.pathname.startsWith('/api/admin/')) return await handle(req, env, url);
        const f = Object.hasOwn(routes, `${req.method} ${url.pathname}`) ? routes[`${req.method} ${url.pathname}`] : fail(404, 'path', 'غير موجود');
        return await f(req, env, url);
      } catch (e) {
        if (e instanceof Fail) return json({ error: e.code, message: e.message, ...e.extra }, e.status);
        console.error(e.stack || e); return json({ error: 'server', message: 'صار خطأ، حاول مرة ثانية' }, 500);
      }
    }
    const page = PAGES[url.pathname], res = await env.ASSETS.fetch(page ? new Request(new URL(page, url), req) : req), h = new Headers(res.headers);
    for (const k in SAFE) h.set(k, SAFE[k]);
    if (!local) h.set('strict-transport-security', 'max-age=31536000');
    if (url.pathname.startsWith('/admin')) { h.set('x-robots-tag', 'noindex'); h.set('cache-control', 'no-store'); }
    return new Response(res.body, { status: res.status, headers: h });
  },
  // Every night: drop what is no longer needed
  async scheduled(event, env) {
    const now = Date.now(), q = (s, ...b) => env.DB.prepare(s).bind(...b);
    await env.DB.batch([
      q('DELETE FROM user_sessions WHERE expires_at<?', now), q('DELETE FROM admin_sessions WHERE expires_at<?', now), q('DELETE FROM otp_codes WHERE expires_at<?', now), q('DELETE FROM rate_limits WHERE reset_at<?', now),
      q("DELETE FROM game_sessions WHERE status='open' AND started_at<?", now - 2 * DAY), q('DELETE FROM security_events WHERE created_at<?', now - 180 * DAY),
    ]);
  },
};
