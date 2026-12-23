// Starts a throwaway copy of the real Worker (own empty database and bucket) for the tests.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = new URL('..', import.meta.url).pathname;
export const wrangler = (args, opts = {}) => execFileSync('npx', ['wrangler', ...args], { cwd: ROOT, stdio: 'pipe', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, ...opts }).toString();
export async function startWorker({ port, vars = {} }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'patchi-test-'));
  wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir]);
  const args = ['wrangler', 'dev', '--local', '--port', String(port), '--persist-to', dir, '--show-interactive-dev-session=false', '--log-level', 'error'];
  for (const [k, v] of Object.entries({ SETUP_TOKEN: 'test-setup-token', TEST_MODE: '1', ...vars })) args.push('--var', `${k}:${v}`);
  const p = spawn('npx', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) { try { if ((await fetch(base + '/api/auth/status')).ok) break; } catch { /* starting */ } if (i > 120) { stop(); throw new Error('Worker did not start:\n' + log); } await new Promise((r) => setTimeout(r, 500)); }
  function stop() { try { process.kill(-p.pid); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); }
  return { base, dir, stop, log: () => log };
}
/** A signed-in (or anonymous) API client. now(): the clock the Worker should use. */
export function client(base, now) {
  let cookie = '';
  const call = async (method, url, body, { raw = false, headers = {} } = {}) => {
    const isBytes = body instanceof Uint8Array;
    const r = await fetch(base + url, { method, headers: { 'x-requested-with': 'patchi', ...(now ? { 'x-test-now': String(now()) } : {}), ...(cookie ? { cookie } : {}), ...(body !== undefined && !isBytes ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : isBytes ? body : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    if (raw) return r; return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { get: (u, o) => call('GET', u, undefined, o), post: (u, b = {}, o) => call('POST', u, b, o), put: (u, b, o) => call('PUT', u, b, o), del: (u) => call('DELETE', u) };
}
export function mockServer(handler) {
  const seen = []; const s = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { seen.push({ method: q.method, url: q.url, headers: q.headers }); const x = handler(q, b ? JSON.parse(b) : null) || { status: 404, body: {} }; r.writeHead(x.status || 200, { 'content-type': 'application/json', ...(x.headers || {}) }); r.end(typeof x.body === 'string' ? x.body : JSON.stringify(x.body ?? {})); }); });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, seen, close: () => s.close() })));
}
// 1×1 pixel images
export const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
