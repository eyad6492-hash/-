// غلاف نشر: يقدّم الملفات الثابتة من داخل الـ Worker بدل رفعها كـ Assets منفصلة.
// worker.js الأصلي لم يُعدّل؛ هذا الملف يوفّر له env.ASSETS بنفس الواجهة.
import worker from './worker.js';
import indexHtml from '../public/index.html';
import logo from '../public/logo.png';
import logoLight from '../public/logo-light.png';

const FILES = {
  '/': [indexHtml, 'text/html; charset=utf-8'],
  '/index.html': [indexHtml, 'text/html; charset=utf-8'],
  '/logo.png': [logo, 'image/png'],
  '/logo-light.png': [logoLight, 'image/png'],
};

const ASSETS = {
  async fetch(input) {
    const req = input instanceof Request ? input : new Request(input);
    const f = FILES[new URL(req.url).pathname];
    if (!f) return new Response('Not found', { status: 404 });
    const [body, type] = f;
    const cache = type.startsWith('text/html') ? 'no-cache' : 'public, max-age=86400';
    return new Response(req.method === 'HEAD' ? null : body, { headers: { 'content-type': type, 'cache-control': cache } });
  },
};

export default {
  fetch(req, env, ctx) { return worker.fetch(req, { ...env, ASSETS }, ctx); },
  scheduled(event, env, ctx) { return worker.scheduled(event, { ...env, ASSETS }, ctx); },
};
