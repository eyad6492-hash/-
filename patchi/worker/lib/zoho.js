// Zoho Books, one way: Zoho → Patchi Hair. This is the only file that talks to Zoho.
//  * zohoGet() is the only door to Zoho data. It sends GET without a body, to READ_PATHS and nothing else.
//  * The single POST below goes to the Zoho sign-in server to exchange or renew the OAuth token. It carries no business data.
//  * Only READ scopes are requested, and a token that comes back with any other scope is refused and not stored.
import { bad, jsonParse, nowISO } from './util.js';
import { decryptText, encryptText, randomToken, sha256hex } from './crypto.js';
import { guessMethod } from './importer.js';
import { round2 } from '../../public/js/shared.js';

export const SCOPES = ['ZohoBooks.contacts.READ', 'ZohoBooks.settings.READ', 'ZohoBooks.invoices.READ', 'ZohoBooks.customerpayments.READ'];
export const REGIONS = {
  sa: { name: 'السعودية (zoho.sa)', accounts: 'https://accounts.zoho.sa', api: 'https://www.zohoapis.sa' }, com: { name: 'العالمي (zoho.com)', accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  ae: { name: 'الإمارات (zoho.ae)', accounts: 'https://accounts.zoho.ae', api: 'https://www.zohoapis.ae' }, eu: { name: 'أوروبا (zoho.eu)', accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  in: { name: 'الهند (zoho.in)', accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' }, au: { name: 'أستراليا (zoho.com.au)', accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  ca: { name: 'كندا (zohocloud.ca)', accounts: 'https://accounts.zohocloud.ca', api: 'https://www.zohoapis.ca' }, jp: { name: 'اليابان (zoho.jp)', accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
};
const READ_PATHS = [/^\/organizations$/, /^\/(contacts|items|invoices|customerpayments)$/, /^\/(contacts|items|invoices|customerpayments)\/\d{1,30}$/, /^\/contacts\/\d{1,30}\/address$/, /^\/items\/\d{1,30}\/image$/];
export class ZohoLimit extends Error {}
export class ZohoGone extends Error {}
export class ZohoDown extends Error {}

const host = (env, region, kind) => { const r = REGIONS[region]; if (!r) throw bad('اختر منطقة حساب Zoho'); return env.TEST_MODE === '1' && env.ZOHO_TEST_BASE ? `${env.ZOHO_TEST_BASE}/${kind}` : r[kind]; };
export const keysSet = (env) => !!(env.ZOHO_CLIENT_ID && env.ZOHO_CLIENT_SECRET);
export const redirectUri = (ctx) => `${ctx.url.origin}/api/zoho/callback`;
/** Throws unless every granted scope is one of the READ scopes above. */
export function checkScopes(granted) {
  const list = String(granted || '').split(/[\s,]+/).filter(Boolean); if (!list.length) throw bad('لم يوضح Zoho الصلاحيات الممنوحة، فلم يُحفظ الربط');
  const extra = list.filter((s) => !SCOPES.includes(s)); if (extra.length) throw bad(`رُفض الربط: الصلاحيات تتجاوز القراءة (${extra.join('، ')})`);
  const missing = SCOPES.filter((s) => !list.includes(s)); if (missing.length) throw bad(`ينقص الربط صلاحيات القراءة: ${missing.join('، ')}`); return list;
}

// ---------------- OAuth 2.0 ----------------
const readSecret = (env, id) => env.DB.prepare('SELECT * FROM integration_secrets WHERE id = ?').bind(id).first();
const writeSecret = (env, id, value, meta = {}) => env.DB.prepare('INSERT INTO integration_secrets (id, value, meta_json, updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET value = excluded.value, meta_json = excluded.meta_json, updated_at = excluded.updated_at').bind(id, value, JSON.stringify(meta), nowISO());
async function tokenRequest(env, region, params) {
  const r = await fetch(`${host(env, region, 'accounts')}/oauth/v2/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.ZOHO_CLIENT_ID, client_secret: env.ZOHO_CLIENT_SECRET, ...params }).toString(), redirect: 'manual', signal: AbortSignal.timeout(20000) }).catch(() => { throw bad('تعذر الاتصال بخدمة دخول Zoho'); });
  const d = await r.json().catch(() => ({})); if (!d.access_token) throw bad({ invalid_code: 'انتهت مدة الموافقة أو أُلغي الربط من Zoho. اربط من جديد', invalid_client: 'معرف التطبيق أو سره غير صحيح، أو أن المنطقة المختارة مختلفة' }[d.error] || `رفض Zoho الدخول (${String(d.error || r.status).slice(0, 60)})`); return d;
}
/** Address of the Zoho consent page. The state is random, single use and valid for 10 minutes. */
export async function authUrl(ctx, region) {
  if (!keysSet(ctx.env)) throw bad('أضف ZOHO_CLIENT_ID وZOHO_CLIENT_SECRET في أسرار Cloudflare أولاً'); const state = randomToken(32), u = new URL(`${host(ctx.env, region, 'accounts')}/oauth/v2/auth`);
  await writeSecret(ctx.env, 'zoho_state', await sha256hex(state), { region, user_id: ctx.user.id, user_name: ctx.user.full_name, until: ctx.nowMs + 600e3 }).run();
  for (const [k, v] of Object.entries({ scope: SCOPES.join(','), client_id: ctx.env.ZOHO_CLIENT_ID, response_type: 'code', access_type: 'offline', prompt: 'consent', redirect_uri: redirectUri(ctx), state })) u.searchParams.set(k, v); return u.href;
}
export async function finishAuth(ctx, code, state) {
  const row = await readSecret(ctx.env, 'zoho_state'), meta = jsonParse(row?.meta_json, {}); if (!row || !state || row.value !== (await sha256hex(state)) || meta.until < ctx.nowMs) throw bad('انتهت صلاحية طلب الربط، ابدأ من جديد');
  const used = await ctx.db.prepare("DELETE FROM integration_secrets WHERE id = 'zoho_state' AND value = ?").bind(row.value).run(); if (!used.meta.changes) throw bad('استُخدم طلب الربط من قبل'); if (!code) throw bad('لم تكتمل الموافقة في Zoho');
  const d = await tokenRequest(ctx.env, meta.region, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(ctx) }); const scopes = checkScopes(d.scope); if (!d.refresh_token) throw bad('لم يرسل Zoho رمز التجديد، أعد الربط');
  await writeSecret(ctx.env, 'zoho', await encryptText(JSON.stringify({ refresh: d.refresh_token, access: d.access_token }), ctx.env.ZOHO_CLIENT_SECRET), { region: meta.region, scopes, expires: ctx.nowMs + (Number(d.expires_in) || 3600) * 1000 }).run(); return meta;
}
export async function connection(env) { const r = await readSecret(env, 'zoho'); if (!r) return null; const m = jsonParse(r.meta_json, {}); return { region: m.region, scopes: m.scopes || [] }; }
export const disconnect = (env) => env.DB.prepare("DELETE FROM integration_secrets WHERE id IN ('zoho','zoho_state')").run();

/** A signed-in reader for one run. budget = how many requests it may send. */
export async function openReader(ctx, org, budget = 40) {
  if (!keysSet(ctx.env)) throw bad('أضف ZOHO_CLIENT_ID وZOHO_CLIENT_SECRET في أسرار Cloudflare أولاً'); const row = await readSecret(ctx.env, 'zoho'); if (!row) throw bad('اربط حساب Zoho أولاً'); const meta = jsonParse(row.meta_json, {}); checkScopes((meta.scopes || []).join(' '));
  let tok; try { tok = JSON.parse(await decryptText(row.value, ctx.env.ZOHO_CLIENT_SECRET)); } catch { throw bad('تغيّر سر تطبيق Zoho، اربط الحساب من جديد'); }
  if (!(meta.expires > ctx.nowMs + 120e3)) { const d = await tokenRequest(ctx.env, meta.region, { grant_type: 'refresh_token', refresh_token: tok.refresh }); if (d.scope) meta.scopes = checkScopes(d.scope); tok.access = d.access_token; meta.expires = ctx.nowMs + (Number(d.expires_in) || 3600) * 1000; await writeSecret(ctx.env, 'zoho', await encryptText(JSON.stringify(tok), ctx.env.ZOHO_CLIENT_SECRET), meta).run(); }
  const base = `${host(ctx.env, meta.region, 'api')}/books/v3`; const reader = { left: budget, used: 0 };
  /** The only request that ever reaches Zoho data: GET, no body, fixed host, listed paths. */
  const zohoGet = async (path, query = {}) => {
    if (!READ_PATHS.some((p) => p.test(path))) throw new Error('مسار غير مسموح في Zoho');
    const u = new URL(base + path); if (org) u.searchParams.set('organization_id', org); for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
    for (let attempt = 1; ; attempt++) {
      if (reader.left <= 0) throw new ZohoLimit('budget'); reader.left--; reader.used++;
      const r = await fetch(u, { method: 'GET', headers: { authorization: `Zoho-oauthtoken ${tok.access}` }, redirect: 'manual', signal: AbortSignal.timeout(20000) }).catch(() => null);
      if (!r || r.status >= 500) { if (attempt < 2 && reader.left > 0) { await new Promise((ok) => { setTimeout(ok, 600); }); continue; } throw new ZohoDown(r ? `خدمة Zoho غير متاحة الآن (${r.status})` : 'تعذر الاتصال بـ Zoho'); }
      if (r.status === 429) throw new ZohoLimit('rate'); if (r.status === 401) throw new ZohoDown('رفض Zoho الدخول، اربط الحساب من جديد'); return r;
    }
  };
  reader.get = async (path, query) => {
    const r = await zohoGet(path, query); if (r.status === 404) throw new ZohoGone('غير موجود في Zoho');
    // ids are longer than what a JavaScript number can hold, so they are read as text
    const d = jsonParse((await r.text()).replace(/("\w*_id"\s*:\s*)(\d+)/g, '$1"$2"'), null); if (Number(d?.code) === 1002) throw new ZohoGone('غير موجود في Zoho');
    if (!r.ok || !d || (d.code !== undefined && Number(d.code) !== 0)) throw new Error(`أعاد Zoho خطأ ${d?.code ?? r.status}${d?.message ? `: ${String(d.message).slice(0, 150)}` : ''}`); return d;
  };
  reader.image = async (id) => { const r = await zohoGet(`/items/${id}/image`); if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null; const b = new Uint8Array(await r.arrayBuffer()); return b.length && b.length < 5e6 ? b : null; };
  return reader;
}
export async function organizations(reader) { return ((await reader.get('/organizations')).organizations || []).map((o) => ({ id: String(o.organization_id), name: o.name, currency: o.currency_code })); }

// ---------------- Reading, in our own shape ----------------
const S = (v, n = 300) => (v === null || v === undefined || typeof v === 'object' ? null : String(v).trim().slice(0, n) || null), N = (v) => { const x = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(x) ? null : x; };
const any = (...v) => v.find((x) => x !== null && x !== undefined && x !== '') ?? null;
const LISTS = { customers: ['/contacts', 'contacts', 'contact'], products: ['/items', 'items', 'item'], invoices: ['/invoices', 'invoices', 'invoice'], payments: ['/customerpayments', 'customerpayments', 'payment'] };
const PER_PAGE = 200;
const PAY = { cash: 'نقداً', check: 'شيك', creditcard: 'مدى / شبكة', banktransfer: 'تحويل بنكي', bankremittance: 'تحويل بنكي' };

const product = (x) => ({ id: S(x.item_id, 40), sku: S(x.sku, 60), name: S(x.name, 120), description: S(x.description, 1000), price: N(x.rate), tax_name: S(x.tax_name, 60), tax_percent: N(x.tax_percentage), inactive: x.status === 'inactive', image: S(x.image_document_id, 60) });
const ROW = {
  customers: (x) => ({ id: S(x.contact_id, 40), sig: [x.last_modified_time, x.status].join('|') }), invoices: (x) => ({ id: S(x.invoice_id, 40), customer_id: S(x.customer_id, 40), sig: [x.last_modified_time, ['void', 'draft'].includes(x.status) ? x.status : 'live', x.total, x.balance].join('|') }),
  payments: (x) => ({ id: S(x.payment_id, 40), customer_id: S(x.customer_id, 40), sig: [x.last_modified_time, x.date, x.amount, x.payment_mode, x.reference_number, x.invoice_numbers ?? x.invoice_number, x.unused_amount].map((v) => v ?? '').join('|') }),
  // items come complete in the list, so they need no second request
  products: (x) => { const d = product(x); return { id: d.id, sig: JSON.stringify(Object.values(d)), data: d }; },
};
/** One page of a list as {id, sig, …}. since: only what changed after that moment (invoices). */
export async function listPage(reader, entity, page, since = null) {
  const [path, key] = LISTS[entity], q = { page, per_page: PER_PAGE };
  if (entity === 'customers') Object.assign(q, { contact_type: 'customer', filter_by: 'Status.All' }); if (entity === 'products') q.filter_by = 'Status.All'; if (entity === 'invoices' && since) q.last_modified_time = `${since.slice(0, 19)}+0000`;
  const d = await reader.get(path, q), list = d[key] || (entity === 'payments' && d.customer_payments); if (!Array.isArray(list)) throw new Error('رد Zoho غير متوقع'); const pc = Array.isArray(d.page_context) ? d.page_context[0] : d.page_context;
  return { rows: list.map((x) => ({ customer_id: null, data: null, ...ROW[entity](x) })).filter((r) => /^\d+$/.test(r.id || '')), more: !!pc?.has_more_page, raw: list };
}
const addr = (a) => (a && (S(a.address) || S(a.city)) ? { name: S(a.attention, 120), city: S(a.city, 60), district: S(a.district, 60), address: S([a.address, a.street2, a.zip].map((v) => S(v)).filter(Boolean).join('، ')), phone: S(a.phone, 30) } : null);
/** The full record: a customer with its addresses, an invoice with its lines, a payment with how it was spread. */
export async function detail(reader, entity, id) {
  const [path, , key] = LISTS[entity]; const x = (await reader.get(`${path}/${id}`))[key]; if (!x || typeof x !== 'object') throw new Error('رد Zoho غير متوقع'); return entity === 'customers' ? customer(reader, id, x) : entity === 'products' ? product({ item_id: id, ...x }) : entity === 'payments' ? payment(id, x) : invoice(id, x);
}
async function customer(reader, id, x) {
  let extra = Array.isArray(x.addresses) ? x.addresses : null; if (!extra) { try { extra = (await reader.get(`/contacts/${id}/address`)).addresses || []; } catch (e) { if (e instanceof ZohoLimit || e instanceof ZohoDown) throw e; extra = []; } }
  const all = [addr(x.billing_address), addr(x.shipping_address), ...extra.map(addr)].filter(Boolean), main = all[0] || {}; const seen = new Set([`${main.city}|${main.address}`]); const branches = all.slice(1).filter((a) => { const k = `${a.city}|${a.address}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const people = (x.contact_persons || []).map((p) => ({ name: S([p.salutation, p.first_name, p.last_name].map((v) => S(v)).filter(Boolean).join(' '), 80), phone: S(any(p.mobile, p.phone), 30), email: S(p.email, 120), primary: !!p.is_primary_contact })); const p1 = people.find((p) => p.primary) || people[0] || {};
  const company = S(x.company_name, 200), name = S(any(x.contact_name, company), 120); if (!name) throw new Error('العميل بدون اسم في Zoho');
  return { id, name, company_name: company, type: x.customer_sub_type === 'individual' || (!x.customer_sub_type && !company) ? 'individual' : 'business', contact_name: any(p1.name, main.name), phone: S(any(x.mobile, x.phone, p1.phone, main.phone), 30), email: S(any(x.email, p1.email), 120), tax_no: S(any(x.tax_reg_no, x.vat_reg_no, x.tax_registration_number, x.gst_no), 40), city: main.city || null, district: main.district || null, address: main.address || null, category: S(x.contact_category, 60), status: x.status === 'inactive' ? 'inactive' : 'active', notes: S(x.notes, 1000), receivable: N(x.outstanding_receivable_amount), branches };
}
function payment(id, x) {
  const split = (x.invoices || []).map((i) => [S(i.invoice_id, 40), round2(N(i.amount_applied) || 0)]).filter((i) => i[0] && i[1] > 0); const dead = ['failure', 'void', 'failed'].includes(x.status);
  return { id, customer_id: S(x.customer_id, 40), number: S(x.payment_number, 60), date: S(x.date, 10), amount: dead ? 0 : round2((N(x.amount) || 0) - (N(x.amount_refunded) || 0)), method: PAY[String(x.payment_mode || '').toLowerCase().replace(/[\s_]/g, '')] || guessMethod(x.payment_mode || ''), reference: S(x.reference_number, 100), notes: S(x.description, 1000), split };
}
function invoice(id, x) {
  const total = round2(N(x.total) || 0), tax = round2(N(x.tax_total) || 0), discount = round2(any(N(x.discount_total), N(x.discount_amount), 0)), extra = round2((N(x.shipping_charge) || 0) + (N(x.adjustment) || 0)), status = S(x.status, 40), off = ['void', 'draft'].includes(status), balance = N(x.balance); const place = addr(x.shipping_address);
  return { id, number: S(x.invoice_number, 100), customer_id: S(x.customer_id, 40), customer_name: S(x.customer_name, 200), date: S(x.date, 10), due: S(x.due_date, 10), total, tax, discount, subtotal: round2(total - tax + discount - extra), status, balance: off ? null : balance, currency: S(x.currency_code, 10), notes: S(x.notes, 1000), hint: S([x.reference_number, x.location_name, x.branch_name, place?.name, place?.district, place?.city, place?.address].map((v) => S(v)).filter(Boolean).join(' | '), 600),
    lines: (x.line_items || []).map((l) => ({ product_id: S(l.item_id, 40), name: S(any(l.name, l.description), 200) || 'صنف', qty: N(l.quantity) ?? 1, price: round2(N(l.rate) ?? 0), total: round2(N(l.item_total) ?? (N(l.quantity) ?? 1) * (N(l.rate) ?? 0)) })),
    // whatever closed part of the invoice without being a payment: credit notes, write-offs, withheld tax
    credits: off || balance === null ? 0 : Math.max(0, round2(total - balance - (N(x.payment_made) || 0))) };
}
