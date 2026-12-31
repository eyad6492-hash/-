import { json, Fail, fail, DAY } from './lib.js';
import { routes as playing } from './player.js';
import { routes as recovery } from './recovery.js';
import { handle } from './admin.js';
import { serve } from './files.js';
import { policyPage } from './policy.js';

export { Vault } from './vault.js';
const routes = { ...playing, ...recovery };
const PAGES = { '/register': '/', '/login': '/', '/forgot-password': '/', '/reset-password': '/', '/request-help': '/', '/request-status': '/', '/admin/password-requests': '/admin', '/leaderboard': '/', '/profile': '/' };
const SAFE = {
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

// Drops what is no longer needed, now and then, after an answer has been sent
async function clean(env) {
  const now = Date.now(), q = (s, ...b) => env.DB.prepare(s).bind(...b);
  await env.DB.batch([
    q('DELETE FROM user_sessions WHERE expires_at<?', now), q('DELETE FROM admin_sessions WHERE expires_at<?', now), q('DELETE FROM rate_limits WHERE reset_at<?', now),
    q("DELETE FROM game_sessions WHERE status='open' AND started_at<?", now - 2 * DAY), q('DELETE FROM security_events WHERE created_at<?', now - 180 * DAY),
    q("DELETE FROM password_resets WHERE created_at<?", now - 180 * DAY), q('UPDATE password_requests SET phone=NULL, player_name=NULL, details=NULL WHERE user_id IS NULL AND closed_at<?', now - 30 * DAY),
  ]);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), home = new URL(env.APP_ORIGIN), local = ['localhost', '127.0.0.1'].includes(url.hostname);
    // One official address: www and plain http go to https://taburbox.com
    if (!local && (url.hostname === 'www.' + home.hostname || url.protocol === 'http:')) return Response.redirect(home.origin + url.pathname + url.search, 301);
    if (/^\/(register|login|forgot-password|reset-password|request-help|request-status|leaderboard|profile|admin|admin\/password-requests|privacy|terms)\/$/.test(url.pathname)) return Response.redirect(url.origin + url.pathname.slice(0, -1) + url.search, 301);
    if (url.pathname.startsWith('/api/')) {
      if (Math.random() < .01) ctx.waitUntil(clean(env).catch(e => console.error(e.message)));
      try {
        // Changes are accepted from our own pages only
        if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) fail(403, 'origin', 'طلب غير مسموح');
        if (url.pathname.startsWith('/api/admin/')) return await handle(req, env, url);
        const f = Object.hasOwn(routes, `${req.method} ${url.pathname}`) ? routes[`${req.method} ${url.pathname}`] : fail(404, 'path', 'غير موجود');
        return await f(req, env, url, ctx);
      } catch (e) {
        if (e instanceof Fail) return json({ error: e.code, message: e.message, ...e.extra }, e.status);
        console.error(e.stack || e); return json({ error: 'server', message: 'صار خطأ، حاول مرة ثانية' }, 500);
      }
    }
    // Never an older policy in place of the current one: if it cannot be read, say so
    const res = url.pathname === '/privacy' && ['GET', 'HEAD'].includes(req.method) ? await policyPage(req, env).catch(e => { console.error(e.message); return new Response('صار خطأ، حدّث الصفحة بعد لحظات', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }) : serve(req, PAGES[url.pathname] || url.pathname), h = new Headers(res.headers);
    for (const k in SAFE) h.set(k, SAFE[k]);
    if (!local) h.set('strict-transport-security', 'max-age=31536000');
    if (url.pathname.startsWith('/admin')) { h.set('x-robots-tag', 'noindex'); h.set('cache-control', 'no-store'); }
    return new Response(res.body, { status: res.status, headers: h });
  },
};
