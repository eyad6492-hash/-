import FILES from './static.gen.js';
// Answers with a file of public/. Pages have clean addresses: /privacy, not /privacy.html
export function serve(req, path) {
  if (!['GET', 'HEAD'].includes(req.method)) return new Response('Method not allowed', { status: 405 });
  if (path.endsWith('.html')) return new Response(null, { status: 301, headers: { location: path === '/index.html' ? '/' : path.slice(0, -5) } });
  const key = path === '/' ? '/index.html' : path, f = Object.hasOwn(FILES, key) ? FILES[key] : Object.hasOwn(FILES, key + '.html') ? FILES[key + '.html'] : null;
  // While a new version spreads, a page may ask for the script or style of the other one: give it ours, not to be kept
  const v = !f && key.match(/^(.+\.)[0-9a-f]{12}(\.(?:js|css))$/), now = v && Object.keys(FILES).find(k => k.startsWith(v[1]) && k.endsWith(v[2]) && k.length === key.length);
  if (now) return new Response(req.method === 'HEAD' ? null : FILES[now][0], { headers: { 'content-type': FILES[now][1], 'cache-control': 'no-store' } });
  if (!f) return new Response('الصفحة غير موجودة', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const headers = { 'content-type': f[1], etag: f[2], 'cache-control': f[3] };
  if ((req.headers.get('if-none-match') || '').includes(f[2])) return new Response(null, { status: 304, headers });
  return new Response(req.method === 'HEAD' ? null : f[0], { headers });
}
