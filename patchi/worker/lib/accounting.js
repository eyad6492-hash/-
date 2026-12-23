// Read-only link to the accounting system. Nothing in this file ever sends data to it: requests are GET only.
// The key is a Worker secret (ACCOUNTING_API_KEY); the database keeps addresses and field names only.
import { PAY_METHODS, addDays, nameKey, parseSheetDate, parseSheetNumber, phoneKey, round2 } from '../../public/js/shared.js';
import { bad, jsonParse, newId, nowISO, str } from './util.js';
import { auditStmt, bulkInsert, nextNumber } from './context.js';
import { rebuildAllocations } from './ledger.js';
import { guessMethod } from './importer.js';

export const ENTITIES = { customers: 'العملاء', products: 'المنتجات', invoices: 'الفواتير', payments: 'المدفوعات' };
/** Which field of the accounting API feeds each of ours; dots walk into objects, e.g. "customer.id". */
export const FIELD_MAP = {
  customers: { id: 'id', name: 'name', phone: 'phone', contact: 'contact_name', city: 'city', district: 'district', address: 'address' },
  products: { id: 'id', sku: 'sku', name: 'name', price: 'price' },
  invoices: { id: 'id', number: 'number', customer_id: 'customer_id', customer_name: 'customer_name', date: 'date', due: 'due_date', total: 'total', tax: 'tax', discount: 'discount', status: 'status', lines: 'items', line_product_id: 'product_id', line_name: 'name', line_qty: 'quantity', line_price: 'unit_price', line_total: 'total' },
  payments: { id: 'id', customer_id: 'customer_id', invoice_id: 'invoice_id', date: 'date', amount: 'amount', method: 'method', reference: 'reference' },
};
export const DEFAULT_CONFIG = {
  base_url: '', auth_header: 'Authorization', auth_prefix: 'Bearer ', page_param: 'page', size_param: 'per_page', page_size: 50,
  endpoints: Object.fromEntries(Object.keys(ENTITIES).map((k) => [k, { path: `/${k}`, list: 'data', map: FIELD_MAP[k] }])), void_statuses: 'void,cancelled,canceled,draft,ملغاة,مسودة',
};
const PAGES_PER_RUN = 8;

export async function loadIntegration(ctx) {
  const r = await ctx.db.prepare("SELECT * FROM accounting_integrations WHERE id = 'main'").first();
  return r ? { ...r, config: jsonParse(r.config_json, {}), entities: jsonParse(r.entities_json, []) } : null;
}
export function checkConfig(b, env = {}) {
  let u; try { u = new URL(String(b.base_url || '')); } catch { throw bad('عنوان API غير صحيح'); }
  if ((u.protocol !== 'https:' && env.TEST_MODE !== '1') || u.username || u.password || u.search) throw bad('عنوان API يجب أن يبدأ بـ https:// وبدون أي مفتاح داخله');
  if (env.TEST_MODE !== '1' && (/^[\d.]+$|^\[|localhost$|\.local$|\.internal$/i.test(u.hostname) || !u.hostname.includes('.'))) throw bad('عنوان API غير مسموح');
  if (!/^[A-Za-z0-9-]{1,60}$/.test(b.auth_header || '')) throw bad('اسم ترويسة المفتاح غير صحيح');
  const c = { base_url: u.href.replace(/\/$/, ''), auth_header: b.auth_header, auth_prefix: String(b.auth_prefix ?? '').slice(0, 30), page_param: String(b.page_param || '').slice(0, 40), size_param: String(b.size_param || '').slice(0, 40), page_size: Math.min(200, Math.max(1, Number(b.page_size) || 50)), void_statuses: String(b.void_statuses || '').slice(0, 300), endpoints: {} };
  for (const k of Object.keys(ENTITIES)) {
    const e = b.endpoints?.[k] || {}; const path = String(e.path || '').slice(0, 300); if (path && !path.startsWith('/')) throw bad(`مسار ${ENTITIES[k]} يجب أن يبدأ بـ /`);
    c.endpoints[k] = { path, list: String(e.list ?? '').slice(0, 100), map: Object.fromEntries(Object.keys(FIELD_MAP[k]).map((f) => [f, String(e.map?.[f] ?? '').slice(0, 100)])) };
  }
  return c;
}
const get = (o, path) => (path ? String(path).split('.').reduce((x, k) => (x === null || x === undefined ? undefined : x[k]), o) : undefined);

export async function fetchPage(env, cfg, entity, page) {
  const e = cfg.endpoints[entity]; if (!e?.path) return { rows: [], more: false };
  const u = new URL(cfg.base_url + e.path); if (cfg.page_param) u.searchParams.set(cfg.page_param, page); if (cfg.size_param) u.searchParams.set(cfg.size_param, cfg.page_size);
  // redirects are refused so the key can never be forwarded to another address
  const r = await fetch(u, { headers: { accept: 'application/json', [cfg.auth_header]: cfg.auth_prefix + env.ACCOUNTING_API_KEY }, redirect: 'manual', signal: AbortSignal.timeout(20000) }).catch(() => { throw new Error('تعذر الاتصال بالنظام المحاسبي'); });
  if (r.status === 401 || r.status === 403) throw new Error('النظام المحاسبي رفض المفتاح'); if (!r.ok) throw new Error(`النظام المحاسبي أعاد الخطأ ${r.status} في ${ENTITIES[entity]}`);
  let body; try { body = await r.json(); } catch { throw new Error(`رد ${ENTITIES[entity]} ليس JSON`); } const list = e.list ? get(body, e.list) : body; if (!Array.isArray(list)) throw new Error(`لم أجد قائمة ${ENTITIES[entity]} في الحقل «${e.list || 'الجذر'}»`);
  return { rows: list.map((x) => normalize(entity, x, e.map, cfg)), more: !!cfg.page_param && list.length >= cfg.page_size };
}
function normalize(entity, x, m, cfg) {
  const g = (k) => { const v = get(x, m[k]); return v === null || v === undefined || typeof v === 'object' ? null : v; }, s = (k) => str(g(k), 300), n = (k) => { const v = parseSheetNumber(g(k)); return typeof v === 'number' ? v : null; }, d = (k) => parseSheetDate(g(k)) || null;
  if (entity === 'customers') return { id: s('id'), name: s('name'), phone: s('phone'), contact: s('contact'), city: s('city'), district: s('district'), address: s('address') };
  if (entity === 'products') return { id: s('id'), sku: s('sku'), name: s('name'), price: n('price') };
  if (entity === 'payments') return { id: s('id'), customer_id: s('customer_id'), invoice_id: s('invoice_id'), date: d('date'), amount: n('amount'), method: s('method'), reference: s('reference') };
  const status = s('status'), voids = cfg.void_statuses.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean); const lines = get(x, m.lines); const ln = (l, k) => get(l, m[k]), num = (v) => { const y = parseSheetNumber(v); return typeof y === 'number' ? y : null; };
  return { id: s('id'), number: s('number'), customer_id: s('customer_id'), customer_name: s('customer_name'), date: d('date'), due: d('due'), total: n('total'), tax: n('tax') || 0, discount: n('discount') || 0, status, void: !!status && voids.includes(status.toLowerCase()), lines: (Array.isArray(lines) ? lines : []).map((l) => ({ product_id: str(ln(l, 'line_product_id'), 100), name: str(ln(l, 'line_name'), 200), qty: num(ln(l, 'line_qty')) ?? 1, price: num(ln(l, 'line_price')) ?? 0, total: num(ln(l, 'line_total')) })) };
}

/** Saves one page of records. Safe to repeat: everything is matched by its original id first. */
export async function applyRows(ctx, entity, rows) {
  const db = ctx.db, now = nowISO(), c = { created: 0, updated: 0, unchanged: 0, errors: [] }; const ids = JSON.stringify(rows.map((r) => r.id).filter(Boolean)); const fail = (r, m) => c.errors.push(`${ENTITIES[entity]} ${r.number || r.name || r.id || ''}: ${m}`);
  const J = '(SELECT value FROM json_each(?))'; const good = rows.filter((r) => r.id || (fail(r, 'بدون معرف أصلي'), false)); if (!good.length) return c; const stmts = [], touched = new Set();
  if (entity === 'customers') {
    const { results } = await db.prepare('SELECT id, name, name_key, phone, phone_key, contact_name, city, district, address, external_id FROM salons WHERE deleted_at IS NULL').all(); const ins = [];
    for (const r of good) {
      if (!r.name) { fail(r, 'بدون اسم'); continue; } const pk = phoneKey(r.phone), nk = nameKey(r.name); let s = results.find((x) => x.external_id === r.id);
      if (!s) { const free = results.filter((x) => !x.external_id); s = (pk && free.find((x) => x.phone_key === pk)) || null; if (!s) { const same = free.filter((x) => x.name_key === nk); if (same.length === 1) [s] = same; } }
      if (s) { // fill in what is missing here; what the team wrote is never overwritten
        const p = {}; if (s.external_id !== r.id) p.external_id = r.id; for (const [a, b] of [['phone', r.phone], ['contact_name', r.contact], ['city', r.city], ['district', r.district], ['address', r.address]]) if (!s[a] && b) p[a] = b; if (p.phone) p.phone_key = pk;
        if (!Object.keys(p).length) { c.unchanged++; continue; } Object.assign(s, p); stmts.push(db.prepare(`UPDATE salons SET ${Object.keys(p).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(p), now, s.id)); c.updated++; continue;
      }
      const row = { id: newId('s_'), number: 0, name: r.name.slice(0, 120), name_key: nk, contact_name: r.contact, phone: r.phone, phone_key: pk, city: r.city, district: r.district, address: r.address, registered_on: ctx.today, status: 'active', external_id: r.id, created_at: now, updated_at: now }; ins.push(row); results.push(row); c.created++;
    }
    if (ins.length) { let n = await nextNumber(ctx, 'salon', ins.length); for (const x of ins) x.number = n++; stmts.push(...bulkInsert(db, 'salons', ins)); }
  } else if (entity === 'products') {
    const { results } = await db.prepare('SELECT * FROM products').all(); const ins = [];
    for (const r of good) {
      if (!r.name) { fail(r, 'بدون اسم'); continue; } const nk = nameKey(r.name); let p = results.find((x) => x.external_id === r.id) || results.find((x) => !x.external_id && ((r.sku && x.sku === r.sku) || x.name_key === nk)); const price = r.price === null ? null : round2(r.price);
      if (p) { const u = {}; if (p.external_id !== r.id) u.external_id = r.id; if (price !== null && price >= 0 && p.price !== price) u.price = price; if (r.sku && !p.sku && !results.some((x) => x.sku === r.sku)) u.sku = r.sku; if (!Object.keys(u).length) { c.unchanged++; continue; } Object.assign(p, u); stmts.push(db.prepare(`UPDATE products SET ${Object.keys(u).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(u), now, p.id)); c.updated++; continue; }
      p = { id: newId('pr_'), sku: r.sku && !results.some((x) => x.sku === r.sku) ? r.sku : null, name: r.name.slice(0, 120), name_key: nk, price: Math.max(0, price || 0), active: 1, external_id: r.id, created_at: now, updated_at: now }; ins.push(p); results.push(p); c.created++;
    }
    stmts.push(...bulkInsert(db, 'products', ins));
  } else if (entity === 'invoices') {
    const [ex, sal, pro] = await db.batch([
      db.prepare(`SELECT i.*, (SELECT json_group_array(json_array(name, quantity, unit_price, line_total)) FROM (SELECT * FROM invoice_items WHERE invoice_id = i.id ORDER BY rowid)) AS sig FROM invoices i WHERE i.external_id IN ${J} OR (i.stage != 'void' AND i.external_number IN ${J})`).bind(ids, JSON.stringify(good.map((r) => r.number).filter(Boolean))),
      db.prepare('SELECT id, name_key, external_id FROM salons WHERE deleted_at IS NULL'), db.prepare('SELECT id, name, external_id FROM products WHERE external_id IS NOT NULL'),
    ]); const ins = [], items = [];
    for (const r of good) {
      const s = (r.customer_id && sal.results.find((x) => x.external_id === r.customer_id)) || (!r.customer_id && r.customer_name && sal.results.find((x) => x.name_key === nameKey(r.customer_name))); const e = ex.results.find((x) => x.external_id === r.id) || (r.number && ex.results.find((x) => !x.external_id && x.external_number === r.number));
      if (r.void && !e) { c.unchanged++; continue; } if (!s) { fail(r, 'العميل غير موجود، زامن العملاء أولاً'); continue; } if (!r.date || r.total === null || r.total < 0) { fail(r, 'التاريخ أو الإجمالي مفقود'); continue; }
      const lines = r.lines.map((l) => { const p = l.product_id && pro.results.find((x) => x.external_id === l.product_id); return { product_id: p?.id || null, name: l.name || p?.name || 'صنف', quantity: l.qty, unit_price: round2(l.price), line_total: round2(l.total ?? l.qty * l.price) }; }); const sum = round2(lines.reduce((n, l) => n + l.line_total, 0));
      const f = { stage: r.void ? 'void' : 'invoice', salon_id: s.id, issued_on: r.date, due_on: r.due || e?.due_on || addDays(r.date, Number(ctx.settings.default_due_days) || 0), subtotal: lines.length ? sum : round2(r.total - r.tax + r.discount), discount: round2(r.discount), tax: round2(r.tax), total: round2(r.total), source: 'accounting', external_id: r.id, external_number: r.number, external_status: r.status };
      if (e) {
        const same = Object.entries(f).every(([k, v]) => (e[k] ?? null) === (v ?? null)), sameLines = !lines.length || JSON.stringify(jsonParse(e.sig, [])) === JSON.stringify(lines.map((l) => [l.name, l.quantity, l.unit_price, l.line_total])); if (same && sameLines) { c.unchanged++; continue; } touched.add(e.salon_id); touched.add(s.id); c.updated++;
        stmts.push(db.prepare(`UPDATE invoices SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(f).map((v) => v ?? null), now, e.id)); if (f.stage === 'void') stmts.push(db.prepare('UPDATE payments SET invoice_id = NULL WHERE invoice_id = ?').bind(e.id), db.prepare('UPDATE invoices SET paid = 0 WHERE id = ?').bind(e.id));
        if (!sameLines) { stmts.push(db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').bind(e.id)); items.push(...lines.map((l) => ({ id: newId('ii_'), invoice_id: e.id, ...l }))); }
      } else { const id = newId('i_'); ins.push({ id, number: 0, ...f, paid: 0, created_at: now, updated_at: now }); items.push(...lines.map((l) => ({ id: newId('ii_'), invoice_id: id, ...l }))); touched.add(s.id); c.created++; }
    }
    if (ins.length) { let n = await nextNumber(ctx, 'invoice', ins.length); for (const x of ins) x.number = n++; } stmts.push(...bulkInsert(db, 'invoices', ins), ...bulkInsert(db, 'invoice_items', items));
  } else {
    const [ex, sal, inv] = await db.batch([db.prepare(`SELECT * FROM payments WHERE external_id IN ${J}`).bind(ids), db.prepare('SELECT id, external_id FROM salons WHERE external_id IS NOT NULL AND deleted_at IS NULL'), db.prepare(`SELECT id, salon_id, external_id FROM invoices WHERE stage = 'invoice' AND external_id IN ${J}`).bind(JSON.stringify(good.map((r) => r.invoice_id).filter(Boolean)))]); const ins = [];
    for (const r of good) {
      const i = r.invoice_id && inv.results.find((x) => x.external_id === r.invoice_id), salon_id = i?.salon_id || sal.results.find((x) => x.external_id === r.customer_id)?.id; if (!salon_id) { fail(r, 'العميل غير موجود، زامن العملاء والفواتير أولاً'); continue; } if (!r.date || !(r.amount > 0)) { fail(r, 'التاريخ أو المبلغ غير صحيح'); continue; }
      const f = { salon_id, invoice_id: i?.id || null, paid_on: r.date, amount: round2(r.amount), method: PAY_METHODS.includes(r.method) ? r.method : guessMethod(r.method || ''), reference: r.reference, source: 'accounting' }; const e = ex.results.find((x) => x.external_id === r.id);
      if (e) { if (Object.entries(f).every(([k, v]) => (e[k] ?? null) === (v ?? null))) { c.unchanged++; continue; } touched.add(e.salon_id); touched.add(salon_id); c.updated++; stmts.push(db.prepare(`UPDATE payments SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(f), now, e.id)); continue; }
      ins.push({ id: newId('p_'), number: 0, ...f, external_id: r.id, created_at: now, updated_at: now }); touched.add(salon_id); c.created++;
    }
    if (ins.length) { let n = await nextNumber(ctx, 'payment', ins.length); for (const x of ins) x.number = n++; stmts.push(...bulkInsert(db, 'payments', ins)); }
  }
  if (stmts.length) await db.batch(stmts); if (touched.size) await rebuildAllocations(ctx, [...touched]); return c;
}

/** One synchronisation. Long lists continue where they stopped on the next run (config_json.cursor = {entity, page}). */
export async function runSync(ctx, trigger) {
  const it = await loadIntegration(ctx); if (!it) throw bad('أكمل إعدادات الربط أولاً'); if (!ctx.env.ACCOUNTING_API_KEY) throw bad('المفتاح ACCOUNTING_API_KEY غير مضاف في أسرار Cloudflare');
  const stale = new Date(Date.now() - 10 * 60e3).toISOString(); const id = newId('sy_');
  const lock = await ctx.db.prepare("INSERT INTO sync_logs (id, trigger, status, started_by, started_at) SELECT ?,?,'running',?,? WHERE NOT EXISTS (SELECT 1 FROM sync_logs WHERE status = 'running' AND started_at > ?)").bind(id, trigger, ctx.user?.full_name || 'تلقائي', nowISO(), stale).run(); if (!lock.meta.changes) throw bad('توجد مزامنة تعمل الآن');
  const counts = {}, errors = [], order = Object.keys(ENTITIES).filter((e) => it.entities.includes(e)); let cursor = it.config.cursor || null, pages = 0, stopped = false, failed = false;
  if (cursor && !order.includes(cursor.entity)) cursor = null;
  // lists finished in an earlier part of the same round are skipped, so a long list never starves the ones after it
  for (const entity of order.slice(cursor ? order.indexOf(cursor.entity) : 0)) {
    const t = (counts[entity] = { created: 0, updated: 0, unchanged: 0 }); let page = cursor?.entity === entity ? cursor.page : 1;
    try {
      for (;; page++) {
        if (pages >= PAGES_PER_RUN) { stopped = true; break; }
        const { rows, more } = await fetchPage(ctx.env, it.config, entity, page); pages++;
        const r = await applyRows(ctx, entity, rows); for (const k of Object.keys(t)) t[k] += r[k]; errors.push(...r.errors);
        if (!more) break;
      }
    } catch (e) { errors.push(e.message); stopped = failed = true; }
    if (stopped) { cursor = { entity, page }; break; }
  }
  if (!stopped) cursor = null;
  const fatal = errors.length && !Object.values(counts).some((c) => c.created + c.updated + c.unchanged); const status = fatal ? 'error' : errors.length || stopped ? 'partial' : 'ok'; const { cursor: _, ...config } = it.config; const next = { ...config, ...(cursor ? { cursor } : {}) };
  await ctx.db.batch([
    ctx.db.prepare('UPDATE sync_logs SET status = ?, counts_json = ?, errors_json = ?, finished_at = ? WHERE id = ?').bind(status, JSON.stringify(counts), JSON.stringify(errors.slice(0, 50)), nowISO(), id),
    ctx.db.prepare("UPDATE accounting_integrations SET status = ?, last_error = ?, last_sync_at = ?, config_json = ?, updated_at = ? WHERE id = 'main'").bind(fatal ? 'error' : 'connected', fatal ? errors[0] : null, nowISO(), JSON.stringify(next), nowISO()), auditStmt(ctx, 'مزامنة النظام المحاسبي', { entity: 'sync', entity_id: id, after: { status, counts, errors: errors.length } }),
  ]); return { status, counts, errors: errors.slice(0, 50), more: stopped && !failed };
}

/** Pairs that look like the same deal entered both here and in the accounting system. */
export async function duplicatePairs(ctx) {
  const [i, p] = await ctx.db.batch([
    ctx.db.prepare("SELECT a.id AS app_id, a.number AS app_number, a.issued_on AS app_on, b.id AS acc_id, b.external_number AS acc_number, b.issued_on AS acc_on, a.total AS amount, s.name AS salon_name FROM invoices a JOIN invoices b ON b.salon_id = a.salon_id AND b.total = a.total AND b.source = 'accounting' AND b.stage = 'invoice' AND ABS(julianday(b.issued_on) - julianday(a.issued_on)) <= 3 JOIN salons s ON s.id = a.salon_id WHERE a.source != 'accounting' AND a.external_id IS NULL AND a.stage = 'invoice' ORDER BY a.issued_on DESC LIMIT 100"),
    ctx.db.prepare("SELECT a.id AS app_id, a.number AS app_number, a.paid_on AS app_on, b.id AS acc_id, b.external_id AS acc_number, b.paid_on AS acc_on, a.amount, s.name AS salon_name FROM payments a JOIN payments b ON b.salon_id = a.salon_id AND b.amount = a.amount AND b.source = 'accounting' AND b.voided = 0 AND ABS(julianday(b.paid_on) - julianday(a.paid_on)) <= 3 JOIN salons s ON s.id = a.salon_id WHERE a.source != 'accounting' AND a.external_id IS NULL AND a.voided = 0 ORDER BY a.paid_on DESC LIMIT 100"),
  ]); return { invoices: i.results, payments: p.results };
}
/** Joins such a pair: the record made here stays (employee, visit, photos) and takes the original accounting identity. */
export async function mergePair(ctx, kind, appId, accId) {
  const pairs = (await duplicatePairs(ctx))[kind === 'invoice' ? 'invoices' : 'payments']; const pair = pairs.find((x) => x.app_id === appId && x.acc_id === accId); if (!pair) throw bad('السجلان غير متطابقين'); const db = ctx.db, now = nowISO(), note = 'دُمج مع السجل المسجل من الموقع';
  if (kind === 'invoice') {
    const b = await db.prepare('SELECT * FROM invoices WHERE id = ?').bind(accId).first();
    await db.batch([
      db.prepare("UPDATE invoices SET stage = 'void', paid = 0, void_reason = ?, external_id = NULL, external_number = NULL, source = 'import', updated_at = ? WHERE id = ?").bind(note, now, accId), db.prepare('UPDATE payments SET invoice_id = ? WHERE invoice_id = ?').bind(appId, accId), db.prepare("UPDATE invoices SET external_id = ?, external_number = ?, external_status = ?, source = 'accounting', issued_on = ?, due_on = ?, updated_at = ? WHERE id = ?").bind(b.external_id, b.external_number, b.external_status, b.issued_on, b.due_on, now, appId),
      auditStmt(ctx, 'دمج فاتورة مكررة', { entity: 'invoice', entity_id: appId, label: `#${pair.app_number} ${pair.salon_name}`, after: { external_number: b.external_number } }),
    ]); await rebuildAllocations(ctx, [b.salon_id]);
  } else {
    const b = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(accId).first();
    await db.batch([db.prepare("UPDATE payments SET voided = 1, void_reason = ?, external_id = NULL, source = 'import', updated_at = ? WHERE id = ?").bind(note, now, accId), db.prepare("UPDATE payments SET external_id = ?, source = 'accounting', paid_on = ?, invoice_id = COALESCE(?, invoice_id), updated_at = ? WHERE id = ?").bind(b.external_id, b.paid_on, b.invoice_id, now, appId), auditStmt(ctx, 'دمج تحصيل مكرر', { entity: 'payment', entity_id: appId, label: `#${pair.app_number} ${pair.salon_name}` })]); await rebuildAllocations(ctx, [b.salon_id]);
  }
}
