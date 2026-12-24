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
  const args = ['wrangler', 'dev', '--local', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', dir, '--show-interactive-dev-session=false', '--log-level', 'error'];
  for (const [k, v] of Object.entries({ SETUP_TOKEN: 'test-setup-token', TEST_MODE: '1', ...vars })) args.push('--var', `${k}:${v}`);
  const p = spawn('npx', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) { try { if ((await fetch(base + '/api/auth/status')).ok) break; } catch { /* starting */ } if (i > 120 || p.exitCode !== null) { stop(); throw new Error('Worker did not start:\n' + log); } await new Promise((r) => setTimeout(r, 500)); }
  function stop() { try { process.kill(-p.pid); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); }
  /** Reads the worker's own database file. */
  const sql = (q) => JSON.parse(wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', dir, '--json', '--command', q]))[0].results;
  return { base, dir, stop, sql, log: () => log };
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
  const seen = []; const s = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { seen.push({ method: q.method, url: q.url, headers: q.headers, body: b }); let p = null; try { p = b ? JSON.parse(b) : null; } catch { p = Object.fromEntries(new URLSearchParams(b)); } const x = handler(q, p) || { status: 404, body: {} }; r.writeHead(x.status || 200, { 'content-type': 'application/json', ...(x.headers || {}) }); r.end(typeof x.body === 'string' || x.body instanceof Uint8Array ? x.body : JSON.stringify(x.body ?? {})); }); });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, seen, close: () => s.close() })));
}
// 1×1 pixel images
export const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));

/** A stand-in for Zoho Books with the same paths, field names and paging. It accepts nothing but GET for business data. */
export function zohoMock() {
  const z = { fail: 0, down: false, rate: false, scope: null, token: 'tok-1', refused: [], contacts: [], items: [], invoices: [], payments: [], perPage: 200 }; let clock = Date.parse('2026-12-01T00:00:00Z');
  const touch = (x) => { clock += 60e3; x.last_modified_time = new Date(clock).toISOString().slice(0, 19) + '+0300'; return x; };
  // ids are sent as bare numbers above 2^53, the hardest form they can take
  const out = (o) => JSON.stringify(o).replace(/("\w*_id":)"(\d+)"/g, '$1$2');
  const money = (i) => { const paid = z.payments.flatMap((p) => p.invoices).filter((x) => x.invoice_id === i.invoice_id).reduce((n, x) => n + x.amount_applied, 0); i.payment_made = paid; i.balance = ['void'].includes(i.status) ? 0 : Math.round((i.total - paid - (i.credits_applied || 0)) * 100) / 100; if (!['void', 'draft'].includes(i.status)) i.status = i.balance <= 0 ? 'paid' : paid ? 'partially_paid' : 'sent'; return i; };
  const api = {
    contact: (x) => { z.contacts.push(touch({ contact_type: 'customer', status: 'active', company_name: '', phone: '', mobile: '', ...x })); return x; }, item: (x) => { z.items.push(touch({ status: 'active', sku: '', ...x })); return x; },
    invoice: (x) => { const c = z.contacts.find((y) => y.contact_id === x.customer_id); const lines = x.line_items.map((l) => ({ ...l, item_total: l.quantity * l.rate })); const sub = lines.reduce((n, l) => n + l.item_total, 0); const i = { customer_name: c?.contact_name, status: 'sent', currency_code: 'SAR', due_date: x.date, tax_total: 0, discount_total: 0, ...x, line_items: lines }; i.total = x.total ?? sub - i.discount_total + i.tax_total; z.invoices.push(touch(money(i))); return i; },
    payment: (x) => { z.payments.push(touch({ payment_mode: 'cash', amount: x.invoices.reduce((n, i) => n + i.amount_applied, 0), ...x })); for (const l of x.invoices) { const i = z.invoices.find((y) => y.invoice_id === l.invoice_id); if (i) touch(money(i)); } return x; },
    edit: (x, p) => { Object.assign(x, p); if (x.line_items && p.line_items) { x.line_items = x.line_items.map((l) => ({ ...l, item_total: l.quantity * l.rate })); x.total = x.line_items.reduce((n, l) => n + l.item_total, 0); } if (x.invoice_id && x.total !== undefined) money(x); return touch(x); },
  };
  const handler = (q, body) => {
    const u = new URL(q.url, 'http://x'), p = u.pathname; if (p === '/accounts/oauth/v2/token') { if (body?.client_secret !== 'z-client-secret') return { body: { error: 'invalid_client' } }; if (body.grant_type === 'authorization_code' && body.code !== 'good-code') return { body: { error: 'invalid_code' } }; return { body: { access_token: z.token, ...(body.grant_type === 'authorization_code' ? { refresh_token: 'refresh-very-secret' } : {}), scope: z.scope ?? 'ZohoBooks.contacts.READ ZohoBooks.settings.READ ZohoBooks.invoices.READ ZohoBooks.customerpayments.READ', expires_in: 3600, api_domain: 'https://www.zohoapis.com' } }; }
    if (!p.startsWith('/api/books/v3/')) return null; if (q.method !== 'GET') { z.refused.push(q.method + p); return { status: 403, body: { code: 57, message: 'You are not authorized to perform this operation' } }; }
    if (z.down) return { status: 503 }; if (z.rate) return { status: 429, body: { code: 44, message: 'blocked' } }; if (q.headers.authorization !== `Zoho-oauthtoken ${z.token}`) return { status: 401, body: { code: 14 } }; if (z.fail > 0 && /\/\d+$/.test(p)) { z.fail--; return { status: 400, body: { code: 9999, message: 'temporary problem' } }; }
    const [res, id, sub] = p.slice('/api/books/v3/'.length).split('/'); if (res === 'organizations') return { body: out({ code: 0, organizations: [{ organization_id: '10234567890123456789', name: 'مؤسسة تجريبية', currency_code: 'SAR' }] }) }; if (u.searchParams.get('organization_id') !== '10234567890123456789') return { status: 400, body: { code: 6041, message: 'no organization' } };
    const [key, one, idk, list] = { contacts: ['contacts', 'contact', 'contact_id', z.contacts], items: ['items', 'item', 'item_id', z.items], invoices: ['invoices', 'invoice', 'invoice_id', z.invoices], customerpayments: ['customerpayments', 'payment', 'payment_id', z.payments] }[res] || []; if (!key) return { status: 404 };
    if (id) { const x = list.find((y) => y[idk] === id); if (sub === 'image') return x?.image_document_id ? { headers: { 'content-type': 'image/png' }, body: PNG } : { status: 404 }; if (!x) return { status: 404, body: { code: 1002, message: 'does not exist' } }; if (sub === 'address') return { body: out({ code: 0, addresses: x.extra_addresses || [] }) }; const { extra_addresses, ...y } = x; return { body: out({ code: 0, [one]: y }) }; }
    let rows = list; const since = u.searchParams.get('last_modified_time'); if (since) rows = rows.filter((x) => Date.parse(x.last_modified_time) >= Date.parse(since.replace('+0000', 'Z'))); const page = Number(u.searchParams.get('page')) || 1, per = Math.min(z.perPage, Number(u.searchParams.get('per_page')) || 200); const cut = rows.slice((page - 1) * per, page * per).map(({ line_items, extra_addresses, billing_address, invoices, payment_made, contact_persons, ...x }) => ({ ...x, ...(invoices ? { invoice_numbers: invoices.map((i) => i.invoice_id).join(',') } : {}) })); return { body: out({ code: 0, [key]: cut, page_context: { page, per_page: per, has_more_page: page * per < rows.length } }) };
  };
  return { z, handler, ...api };
}

/** Runs in the browser: texts on the page whose contrast with what is behind them is under 4.5 (3 for large text). */
export function lowContrast() {
  const rgb = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m[3] ?? 1 }; }, lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const behind = (el) => { const over = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e), b = rgb(s.backgroundColor); if (b.a) { over.push(b); if (b.a === 1) break; } } return over.reverse().reduce((base, b) => base.map((v, i) => v * (1 - b.a) + b.c[i] * b.a), [255, 255, 255]); };
  const bad = new Set(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const el = w.currentNode.parentElement, t = w.currentNode.textContent.trim(); if (!t || !el.checkVisibility?.({ opacityProperty: true }) || el.closest('script, style, option, :disabled, .leaflet-container, .toasts')) continue;
    const s = getComputedStyle(el), svg = el.closest('svg'), f = rgb(svg ? s.fill : s.color), bg = behind(svg ? svg.parentElement : el), a = lum(f.c), b = lum(bg), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), px = parseFloat(s.fontSize);
    if (k < (px >= 24 || (px >= 18.6 && s.fontWeight >= 600) ? 3 : 4.5)) bad.add(`${t.slice(0, 25)} (${el.className || el.tagName}) ${k.toFixed(2)}`);
  }
  return [...bad];
}
