// Salons (CRM), contacts, follow-ups, and products.
import { HttpError, bad, json, newId, notFound, nowISO, readJson, reqStr, str, numOrNull, dateOrNull, oneOf, url } from '../lib/util.js';
import { auditStmt, bulkInsert, changed, loadSalon, need, needAny, nextNumber, notifyStmts, recordScope, resolveUser, salonScope } from '../lib/context.js';
import { attachStmts, claimFiles } from '../lib/files.js';
import { balances } from '../lib/ledger.js';
import { dropFile } from './staff.js';
import { SALON_STATUS, CHANNELS, addDays, isMapsUrl, mapsPlaceName, nameKey, parseMapsUrl, phoneKey, round2, validPoint } from '../../public/js/shared.js';

function salonFields(b) {
  const p = {};
  if ('name' in b) { p.name = reqStr(b.name, 'اسم الصالون', 120); p.name_key = nameKey(p.name); }
  for (const [k, n] of [['contact_name', 80], ['company_name', 200], ['email', 120], ['tax_no', 40], ['city', 60], ['district', 60], ['address', 300], ['notes', 2000]]) if (k in b) p[k] = str(b[k], n);
  if ('phone' in b) { p.phone = str(b.phone, 30); p.phone_key = phoneKey(p.phone); if (p.phone && !p.phone_key) throw bad('رقم الجوال غير صحيح'); }
  if ('maps_url' in b) p.maps_url = url(b.maps_url);
  if ('lat' in b || 'lng' in b) {
    const lat = numOrNull(b.lat), lng = numOrNull(b.lng);
    if ((lat === null) !== (lng === null) || (lat !== null && !validPoint(lat, lng))) throw bad('إحداثيات الموقع غير صحيحة');
    p.lat = lat; p.lng = lng;
  }
  if (p.maps_url && p.lat == null) { const pt = parseMapsUrl(p.maps_url); if (pt) { p.lat = pt.lat; p.lng = pt.lng; } }
  if ('registered_on' in b) p.registered_on = dateOrNull(b.registered_on) || undefined;
  if ('status' in b) p.status = oneOf(b.status, Object.keys(SALON_STATUS), 'active');
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
}
async function assertUnique(ctx, p, b, id = '') {
  if (b.allow_duplicate) return;
  const d = await ctx.db.prepare('SELECT id, name, phone FROM salons WHERE deleted_at IS NULL AND id != ? AND ((phone_key IS NOT NULL AND phone_key = ?) OR (name_key = ? AND COALESCE(city,\'\') = ?)) LIMIT 1').bind(id, p.phone_key ?? null, p.name_key ?? '', p.city ?? '').first();
  if (d) throw new HttpError(409, `يوجد صالون مشابه: ${d.name}${d.phone ? ` (${d.phone})` : ''}`, 'possible_duplicate');
}

const LAST_VISIT = "(SELECT MAX(visit_on) FROM visits v WHERE v.salon_id = s.id AND v.status = 'done')";
const LAST_BUY = "(SELECT MAX(issued_on) FROM invoices i WHERE i.salon_id = s.id AND i.stage = 'invoice')";
const SALES = "(SELECT COALESCE(SUM(total),0) FROM invoices i WHERE i.salon_id = s.id AND i.stage = 'invoice')";
const PAID = "((SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.salon_id = s.id AND p.voided = 0) + (SELECT COALESCE(SUM(credits),0) FROM invoices i WHERE i.salon_id = s.id AND i.stage = 'invoice'))"; // with what Zoho settled by credit notes

export function salonFilter(ctx, q) {
  const sc = salonScope(ctx, 's'); const where = [sc.sql], args = [...sc.args];
  const add = (sql, ...a) => { where.push(sql); args.push(...a); };
  const text = str(q.get('q'), 80);
  if (text) {
    const key = nameKey(text), digits = (phoneKey(text) || text.replace(/\D/g, '')).replace(/^0/, '');
    const l = `%${text.replace(/[%_]/g, '')}%`;
    const or = ['s.name LIKE ?', 's.company_name LIKE ?', 's.contact_name LIKE ?', 's.city LIKE ?', 's.district LIKE ?', 's.assigned_to IN (SELECT id FROM users WHERE full_name LIKE ?)']; const a = [l, l, l, l, l, l];
    if (key) { or.push('s.name_key LIKE ?'); a.push(`%${key}%`); }
    if (digits.length >= 3) { or.push('s.phone_key LIKE ?'); a.push(`%${digits}%`); }
    add(`(${or.join(' OR ')})`, ...a);
  }
  if (q.get('city')) add('s.city = ?', q.get('city'));
  if (q.get('user_id')) q.get('user_id') === 'none' ? add('s.assigned_to IS NULL') : add('s.assigned_to = ?', q.get('user_id'));
  if (q.get('status') in SALON_STATUS) add('s.status = ?', q.get('status'));
  const days = Math.min(3650, Math.max(1, Number(q.get('days')) || 0));
  switch (q.get('filter')) {
    case 'debt': need(ctx, 'debts.view'); add(`${SALES} - ${PAID} > 0.004`); break;
    case 'not_visited': add(`COALESCE(${LAST_VISIT}, '0') < ?`, addDays(ctx.today, -(q.get('days') ? days : ctx.settings.alert_no_visit_days))); break;
    case 'never_visited': add(`${LAST_VISIT} IS NULL`); break;
    case 'not_bought': add(`COALESCE(${LAST_BUY}, '0') < ?`, addDays(ctx.today, -(q.get('days') ? days : ctx.settings.alert_no_purchase_1))); break;
    case 'zoho': add('s.customer_id IS NOT NULL'); break;
    case 'not_zoho': add('s.customer_id IS NULL'); break;
    case 'no_location': add('s.lat IS NULL'); break;
    default:
  }
  return { sql: where.join(' AND '), args };
}

export const salonRoutes = {
  'GET /api/salons': async (ctx) => {
    needAny(ctx, 'salons.view_all', 'salons.view_own');
    const q = ctx.url.searchParams, f = salonFilter(ctx, q);
    const page = Math.max(1, Number(q.get('page')) || 1), size = Math.min(100, Number(q.get('size')) || 40);
    const order = { sales: `${SALES} DESC`, debt: `${SALES} - ${PAID} DESC`, name: 's.name_key', recent: 's.created_at DESC' }[q.get('sort')] || 's.name_key';
    if (q.get('sort') === 'debt') need(ctx, 'debts.view'); if (q.get('sort') === 'sales') need(ctx, 'sales.view');
    const [rows, total] = await ctx.db.batch([
      ctx.db.prepare(`SELECT s.*, u.full_name AS employee, ${LAST_VISIT} AS last_visit, ${LAST_BUY} AS last_purchase, ${SALES} AS sales, ${PAID} AS paid
        FROM (SELECT s.id, s.number, s.name, s.contact_name, s.phone, s.city, s.district, s.status, s.assigned_to, s.lat, s.lng, s.maps_url, s.name_key, s.created_at, s.company_name, s.customer_id FROM salons s WHERE ${f.sql} ORDER BY ${order} LIMIT ? OFFSET ?) s
        LEFT JOIN users u ON u.id = s.assigned_to ORDER BY ${order}`).bind(...f.args, size, (page - 1) * size),
      ctx.db.prepare(`SELECT COUNT(*) AS n FROM salons s WHERE ${f.sql}`).bind(...f.args),
    ]);
    const items = rows.results.map(({ name_key, paid, ...s }) => ({ ...s, sales: ctx.perms.has('sales.view') ? s.sales : null, balance: ctx.perms.has('debts.view') ? round2(s.sales - paid) : null }));
    return json({ items, total: total.results[0].n, page, size });
  },
  // Compact list for pickers and maps
  'GET /api/salons/lite': async (ctx) => {
    needAny(ctx, 'salons.view_all', 'salons.view_own');
    const sc = salonScope(ctx, 's');
    const { results } = await ctx.db.prepare(`SELECT s.id, s.name, s.phone, s.city, s.district, s.lat, s.lng, s.maps_url, s.assigned_to, s.status FROM salons s WHERE ${sc.sql} ORDER BY s.name_key LIMIT 5000`).bind(...sc.args).all();
    return json({ items: results, cities: [...new Set(results.map((r) => r.city).filter(Boolean))].sort() });
  },
  'POST /api/salons': async (ctx) => {
    need(ctx, 'salons.create');
    const b = await readJson(ctx.req); const p = salonFields({ ...b, name: b.name ?? '' });
    await assertUnique(ctx, p, b);
    const assigned = b.assigned_to === null || b.assigned_to === '' ? (ctx.perms.has('salons.view_all') ? null : ctx.user.id) : await resolveUser(ctx, b.assigned_to);
    const id = newId('s_'), now = nowISO();
    const photos = (await claimFiles(ctx, b.photos, ['photo'])).map((f) => ({ file_id: f.id, label: 'salon' }));
    const row = { id, number: await nextNumber(ctx, 'salon'), status: 'active', registered_on: ctx.today, ...p, assigned_to: assigned, created_by: ctx.user.id, created_at: now, updated_at: now };
    await ctx.db.batch([...bulkInsert(ctx.db, 'salons', [row]), ...attachStmts(ctx, photos, { entity: 'salon', entityId: id, salonId: id }),
      auditStmt(ctx, 'إضافة صالون', { entity: 'salon', entity_id: id, label: p.name, after: { ...p, name_key: undefined, phone_key: undefined, assigned_to: assigned } }),
      ...notifyStmts(ctx, assigned === ctx.user.id ? [] : [assigned], { type: 'salon', title: 'صالون جديد ضمن مسؤوليتك', body: p.name, link: `#/salons/${id}` })]);
    return json({ id });
  },
  // Everything about one salon, limited to what the user may see
  'GET /api/salons/:id': async (ctx) => {
    const s = await loadSalon(ctx, ctx.params.id); const db = ctx.db, can = (p) => ctx.perms.has(p);
    const empty = db.prepare('SELECT 1 WHERE 0'); const rs = recordScope(ctx, 't');
    const photoMine = can('photos.view_others') ? { sql: '1', args: [] } : { sql: 'a.created_by = ?', args: [ctx.user.id] };
    const proofs = can('payments.view') ? '1' : "a.entity != 'payment'";
    const r = await db.batch([
      db.prepare('SELECT id, full_name, photo_file_id FROM users WHERE id = ?').bind(s.assigned_to),
      db.prepare('SELECT * FROM salon_contacts WHERE salon_id = ? ORDER BY created_at').bind(s.id),
      can('invoices.view') || can('sales.view') ? db.prepare(`SELECT t.*, u.full_name AS employee, (SELECT GROUP_CONCAT(name || ' × ' || printf('%g', quantity), '، ') FROM invoice_items WHERE invoice_id = t.id) AS items_text FROM invoices t LEFT JOIN users u ON u.id = t.user_id WHERE t.salon_id = ? AND ${rs.sql} ORDER BY t.issued_on DESC, t.number DESC LIMIT 200`).bind(s.id, ...rs.args) : empty,
      can('payments.view') ? db.prepare(`SELECT t.*, u.full_name AS employee, i.number AS invoice_number FROM payments t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN invoices i ON i.id = t.invoice_id WHERE t.salon_id = ? AND ${rs.sql} ORDER BY t.paid_on DESC, t.number DESC LIMIT 200`).bind(s.id, ...rs.args) : empty,
      can('visits.view') || can('visits.create') ? db.prepare(`SELECT t.*, u.full_name AS employee, (SELECT COUNT(*) FROM attachments WHERE entity = 'visit' AND entity_id = t.id) AS photos FROM visits t JOIN users u ON u.id = t.user_id WHERE t.salon_id = ? AND ${rs.sql} ORDER BY t.visit_on DESC, t.visit_time DESC LIMIT 200`).bind(s.id, ...rs.args) : empty,
      can('sales.view') ? db.prepare(`SELECT ii.name, ii.product_id, SUM(ii.quantity) AS quantity, ROUND(SUM(ii.line_total),2) AS amount, MAX(t.issued_on) AS last_on FROM invoice_items ii JOIN invoices t ON t.id = ii.invoice_id WHERE t.salon_id = ? AND t.stage = 'invoice' AND ${rs.sql} GROUP BY COALESCE(ii.product_id, ii.name) ORDER BY amount DESC`).bind(s.id, ...rs.args) : empty,
      db.prepare(`SELECT a.id, a.file_id, a.label, a.entity, a.entity_id, a.created_at, u.full_name AS employee, f.mime FROM attachments a JOIN files f ON f.id = a.file_id JOIN users u ON u.id = a.created_by WHERE a.salon_id = ? AND ${photoMine.sql} AND ${proofs} ORDER BY a.created_at DESC LIMIT 120`).bind(s.id, ...photoMine.args),
      db.prepare('SELECT f.*, u.full_name AS employee FROM salon_followups f JOIN users u ON u.id = f.user_id WHERE f.salon_id = ? ORDER BY f.created_at DESC LIMIT 200').bind(s.id),
      db.prepare("SELECT (SELECT COALESCE(ROUND(SUM(total),2),0) FROM invoices WHERE salon_id = ?1 AND stage = 'invoice') AS sales, (SELECT COUNT(*) FROM invoices WHERE salon_id = ?1 AND stage = 'invoice') AS invoices, (SELECT COALESCE(ROUND(SUM(amount),2),0) FROM payments WHERE salon_id = ?1 AND voided = 0) AS collected, (SELECT MAX(paid_on) FROM payments WHERE salon_id = ?1 AND voided = 0) AS last_payment, (SELECT MAX(visit_on) FROM visits WHERE salon_id = ?1 AND status = 'done') AS last_visit, (SELECT MAX(issued_on) FROM invoices WHERE salon_id = ?1 AND stage = 'invoice') AS last_purchase, (SELECT COALESCE(ROUND(SUM(total-paid),2),0) FROM invoices WHERE salon_id = ?1 AND stage = 'invoice' AND due_on < ?2) AS overdue, (SELECT COALESCE(ROUND(SUM(credits),2),0) FROM invoices WHERE salon_id = ?1 AND stage = 'invoice') AS credits, (SELECT COALESCE(ROUND(SUM(amount),2),0) FROM payments WHERE salon_id = ?1 AND voided = 0 AND source != 'accounting') AS field_paid").bind(s.id, ctx.today),
    ]);
    const t = r[8].results[0];
    const summary = { invoices: t.invoices, last_visit: t.last_visit, last_purchase: t.last_purchase, sales: can('sales.view') || can('invoices.view') ? t.sales : null, collected: can('payments.view') ? t.collected : null, last_payment: can('payments.view') ? t.last_payment : null, balance: can('debts.view') ? round2(t.sales - t.collected - t.credits) : null, not_in_zoho: s.customer_id && can('payments.view') ? t.field_paid : 0, overdue: can('debts.view') ? t.overdue : null };
    const { name_key, phone_key, ...salon } = s; const cust = s.customer_id ? (await db.batch([db.prepare('SELECT id, name, company_name, type, status FROM customers WHERE id = ?').bind(s.customer_id), db.prepare('SELECT id, name, city FROM salons WHERE customer_id = ? AND id != ? AND deleted_at IS NULL').bind(s.customer_id, s.id)])) : null;
    return json({ salon, customer: cust?.[0].results[0] ? { ...cust[0].results[0], branches: can('salons.view_all') ? cust[1].results : [] } : null, employee: r[0].results[0] || null, contacts: r[1].results, invoices: r[2].results, payments: r[3].results, visits: r[4].results, products: r[5].results, photos: r[6].results, followups: r[7].results, summary });
  },
  'PUT /api/salons/:id': async (ctx) => {
    need(ctx, 'salons.edit');
    const before = await loadSalon(ctx, ctx.params.id); const b = await readJson(ctx.req); const p = salonFields(b);
    if (('name' in p && p.name_key !== before.name_key) || ('phone' in p && p.phone_key !== before.phone_key)) await assertUnique(ctx, { name_key: before.name_key, phone_key: before.phone_key, city: before.city, ...p }, b, before.id);
    if ('assigned_to' in b && (b.assigned_to || null) !== before.assigned_to) { need(ctx, 'salons.view_all'); p.assigned_to = b.assigned_to ? await resolveUser(ctx, b.assigned_to) : null; }
    const photos = (await claimFiles(ctx, b.photos, ['photo'])).map((f) => ({ file_id: f.id, label: 'salon' }));
    const d = changed(before, p); if (!d.any && !photos.length) return json({ ok: true });
    delete d.before.name_key; delete d.after.name_key; delete d.before.phone_key; delete d.after.phone_key;
    const keys = Object.keys(p);
    await ctx.db.batch([
      ...(keys.length ? [ctx.db.prepare(`UPDATE salons SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => p[k]), nowISO(), before.id)] : []),
      ...attachStmts(ctx, photos, { entity: 'salon', entityId: before.id, salonId: before.id }),
      auditStmt(ctx, 'تعديل صالون', { entity: 'salon', entity_id: before.id, label: before.name, before: d.before, after: { ...d.after, ...(photos.length ? { photos: `${photos.length} صور جديدة` } : {}) } }),
      ...notifyStmts(ctx, p.assigned_to && p.assigned_to !== ctx.user.id ? [p.assigned_to] : [], { type: 'salon', title: 'صالون جديد ضمن مسؤوليتك', body: before.name, link: `#/salons/${before.id}` }),
    ]);
    return json({ ok: true });
  },
  // Hidden, not erased: its invoices and payments stay in the reports.
  'DELETE /api/salons/:id': async (ctx) => {
    need(ctx, 'salons.delete');
    const s = await loadSalon(ctx, ctx.params.id);
    const bal = (await balances(ctx, [s.id]))[s.id];
    if (Math.abs(bal) > 0.004) throw bad(`لا يمكن حذف صالون عليه رصيد (${bal}). سوِّ الحساب أولاً أو اجعله «غير نشط»`);
    await ctx.db.batch([ctx.db.prepare('UPDATE salons SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(nowISO(), nowISO(), s.id), auditStmt(ctx, 'حذف صالون', { entity: 'salon', entity_id: s.id, label: s.name, before: s })]);
    return json({ ok: true });
  },
  'POST /api/salons/assign': async (ctx) => {
    need(ctx, 'salons.edit', 'salons.view_all');
    const b = await readJson(ctx.req); const to = b.user_id ? await resolveUser(ctx, b.user_id) : null;
    const ids = JSON.stringify((Array.isArray(b.ids) ? b.ids : []).slice(0, 1000).map(String));
    const [r] = await ctx.db.batch([ctx.db.prepare('UPDATE salons SET assigned_to = ?, updated_at = ? WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))').bind(to, nowISO(), ids), auditStmt(ctx, 'توزيع صوالين على موظف', { entity: 'salon', after: { assigned_to: to, count: JSON.parse(ids).length } })]);
    return json({ updated: r.meta.changes });
  },
  'POST /api/salons/:id/contacts': async (ctx) => {
    need(ctx, 'salons.edit'); const s = await loadSalon(ctx, ctx.params.id); const b = await readJson(ctx.req);
    const c = { id: newId('sc_'), salon_id: s.id, name: reqStr(b.name, 'الاسم', 80), phone: str(b.phone, 30), position: str(b.position, 60), created_at: nowISO() };
    await ctx.db.batch([...bulkInsert(ctx.db, 'salon_contacts', [c]), auditStmt(ctx, 'إضافة جهة اتصال', { entity: 'salon', entity_id: s.id, label: s.name, after: { name: c.name, phone: c.phone } })]);
    return json({ id: c.id });
  },
  'DELETE /api/salons/:id/contacts/:cid': async (ctx) => {
    need(ctx, 'salons.edit'); const s = await loadSalon(ctx, ctx.params.id);
    const c = await ctx.db.prepare('SELECT * FROM salon_contacts WHERE id = ? AND salon_id = ?').bind(ctx.params.cid, s.id).first(); if (!c) throw notFound();
    await ctx.db.batch([ctx.db.prepare('DELETE FROM salon_contacts WHERE id = ?').bind(c.id), auditStmt(ctx, 'حذف جهة اتصال', { entity: 'salon', entity_id: s.id, label: s.name, before: { name: c.name, phone: c.phone } })]);
    return json({ ok: true });
  },
  'POST /api/salons/:id/followups': async (ctx) => {
    const s = await loadSalon(ctx, ctx.params.id); const b = await readJson(ctx.req);
    const next = dateOrNull(b.next_on); if (next && next < ctx.today) throw bad('موعد المتابعة في الماضي');
    const f = { id: newId('fu_'), salon_id: s.id, user_id: ctx.user.id, channel: oneOf(b.channel, Object.keys(CHANNELS), 'note'), body: reqStr(b.body, 'التفاصيل', 1000), next_on: next, done: next ? 0 : 1, created_at: nowISO() };
    await ctx.db.batch(bulkInsert(ctx.db, 'salon_followups', [f]));
    return json({ id: f.id });
  },
  'POST /api/followups/:id/done': async (ctx) => {
    const f = await ctx.db.prepare('SELECT * FROM salon_followups WHERE id = ?').bind(ctx.params.id).first(); if (!f) throw notFound();
    await loadSalon(ctx, f.salon_id);
    await ctx.db.prepare('UPDATE salon_followups SET done = 1 WHERE id = ?').bind(f.id).run(); return json({ ok: true });
  },
  /** Turns any Google Maps link (including maps.app.goo.gl short links) into coordinates. */
  'POST /api/maps/resolve': async (ctx) => {
    const b = await readJson(ctx.req); const text = reqStr(b.url, 'الرابط', 2000);
    const direct = parseMapsUrl(text); if (direct) return json({ ...direct, name: mapsPlaceName(text) });
    let u = text.match(/https?:\/\/\S+/)?.[0]?.replace(/^http:/, 'https:'); let name = null;
    if (!u || !isMapsUrl(u)) throw bad('الصق رابطاً من Google Maps أو إحداثيات مثل 24.7136, 46.6753');
    for (let hop = 0; hop < 6; hop++) {
      const pt = parseMapsUrl(u); name = mapsPlaceName(u) || name; if (pt) return json({ ...pt, name });
      if (!isMapsUrl(u)) break; // never follow a redirect outside Google Maps
      let res; try { res = await fetch(ctx.env.MAPS_FETCH_BASE ? ctx.env.MAPS_FETCH_BASE + '?u=' + encodeURIComponent(u) : u, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'ar' } }); } catch { break; }
      const loc = res.headers.get('location');
      if (loc) { u = new URL(loc, u).href; if (/^https:\/\/consent\.google\./.test(u)) u = new URL(u).searchParams.get('continue') || u; continue; }
      const page = (await res.text()).slice(0, 600000);
      const m = page.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) || page.match(/[?&;]center=(-?\d{1,2}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)/);
      if (m && validPoint(Number(m[1]), Number(m[2]))) return json({ lat: Number(m[1]), lng: Number(m[2]), name, approximate: true });
      break;
    }
    throw new HttpError(422, 'تعذرت قراءة الموقع من الرابط. حدده على الخريطة أو الصق الإحداثيات', 'unresolved');
  },

  // ---- Products ----
  'GET /api/products': async (ctx) => {
    const { results } = await ctx.db.prepare(`SELECT p.*, ${ctx.perms.has('products.manage') ? "(SELECT COALESCE(SUM(ii.quantity),0) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE ii.product_id = p.id AND i.stage = 'invoice')" : 'NULL'} AS sold FROM products p ORDER BY p.active DESC, p.name_key`).all();
    return json({ items: results.map(({ name_key, ...p }) => p) });
  },
  'POST /api/products': async (ctx) => saveProduct(ctx, null),
  'PUT /api/products/:id': async (ctx) => saveProduct(ctx, ctx.params.id),
};

async function saveProduct(ctx, id) {
  need(ctx, 'products.manage');
  const b = await readJson(ctx.req); const p = {}; const old = id && await ctx.db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
  if (id && !old) throw notFound('المنتج غير موجود'); if (old?.external_id) for (const k of ['name', 'price', 'sku', 'description', 'active']) delete b[k]; // these come from Zoho
  if (!id || 'name' in b) { p.name = reqStr(b.name, 'اسم المنتج', 120); p.name_key = nameKey(p.name); }
  if (!id || 'price' in b) { p.price = round2(numOrNull(b.price) ?? 0); if (p.price < 0 || p.price > 1e6) throw bad('سعر البيع غير صحيح'); }
  if ('sku' in b) { p.sku = str(b.sku, 60); if (p.sku && await ctx.db.prepare('SELECT 1 FROM products WHERE sku = ? AND id != ?').bind(p.sku, id || '').first()) throw new HttpError(409, 'رمز المنتج مستخدم لمنتج آخر'); }
  if ('description' in b) p.description = str(b.description, 1000); if ('details' in b) p.details = str(b.details, 2000);
  if ('active' in b) p.active = b.active ? 1 : 0;
  const img = b.image_file_id && b.image_file_id !== old?.image_file_id; if (img) { await claimFiles(ctx, [b.image_file_id], ['product']); p.image_file_id = b.image_file_id; }
  const now = nowISO(), pid = id || newId('pr_'), keys = Object.keys(p); const d = old ? changed(old, p) : null; if (d && !d.any) return json({ id: pid });
  await ctx.db.batch([
    old ? ctx.db.prepare(`UPDATE products SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => p[k]), now, id) : bulkInsert(ctx.db, 'products', [{ id: pid, active: 1, ...p, created_at: now, updated_at: now }])[0],
    ...(img ? [ctx.db.prepare('UPDATE files SET attached = 1 WHERE id = ?').bind(b.image_file_id)] : []),
    auditStmt(ctx, old ? ('active' in (d.after) ? (p.active ? 'تفعيل منتج' : 'إيقاف منتج') : 'تعديل منتج') : 'إضافة منتج', { entity: 'product', entity_id: pid, label: old?.name || p.name, before: d?.before, after: d ? d.after : { name: p.name, price: p.price, sku: p.sku } }),
  ]);
  if (img && old?.image_file_id) await dropFile(ctx, old.image_file_id);
  return json({ id: pid });
}
