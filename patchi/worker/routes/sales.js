// Sales / invoices, payments and visits.
import { HttpError, bad, json, newId, notFound, nowISO, readJson, reqStr, str, dateOrNull, numOrNull } from '../lib/util.js';
import { auditStmt, bulkInsert, changed, loadSalon, need, needAny, nextNumber, notifyStmts, recordScope, resolveUser } from '../lib/context.js';
import { attachStmts, claimFiles } from '../lib/files.js';
import { buildPayment, buildSale, pastOrToday, readLines, rebuildAllocations, totals } from '../lib/ledger.js';
import { PHOTO_LABELS, VISIT_STATUS, VISIT_TYPES, PAY_METHODS, isTime, round2, validPoint, addDays } from '../../public/js/shared.js';

/** Filters shared by the invoices, payments and visits lists. dateCol belongs to alias t. */
function listFilter(ctx, dateCol) {
  const q = ctx.url.searchParams, sc = recordScope(ctx, 't'); const where = [sc.sql], args = [...sc.args];
  const add = (s, ...a) => { where.push(s); args.push(...a); };
  const from = dateOrNull(q.get('from')), to = dateOrNull(q.get('to'));
  if (from) add(`t.${dateCol} >= ?`, from); if (to) add(`t.${dateCol} <= ?`, to);
  if (q.get('user_id')) add('t.user_id = ?', q.get('user_id'));
  if (q.get('salon_id')) add('t.salon_id = ?', q.get('salon_id'));
  if (q.get('city')) add('s.city = ?', q.get('city'));
  const page = Math.max(1, Number(q.get('page')) || 1), size = Math.min(500, Number(q.get('size')) || 50);
  return { q, where, args, add, page, size, limit: [size, (page - 1) * size] };
}
const JOINS = 'JOIN salons s ON s.id = t.salon_id LEFT JOIN users u ON u.id = t.user_id';
/** Photos arrive as [{file_id, label}] */
async function readPhotos(ctx, list, kinds = ['photo'], def = 'visit') {
  const l = Array.isArray(list) ? list : []; if (l.length) need(ctx, 'photos.upload');
  await claimFiles(ctx, l.map((x) => x.file_id), kinds);
  return l.map((x) => ({ file_id: String(x.file_id), label: x.label in PHOTO_LABELS ? x.label : def }));
}
async function duplicateOf(ctx, table, key) {
  return key ? ctx.db.prepare(`SELECT id, number FROM ${table} WHERE client_key = ? AND created_by = ?`).bind(String(key), ctx.user.id).first() : null;
}
async function loadRecord(ctx, table, id) {
  const sc = recordScope(ctx, 't');
  const r = await ctx.db.prepare(`SELECT t.*, s.name AS salon_name, s.phone AS salon_phone, s.city, u.full_name AS employee FROM ${table} t ${JOINS} WHERE t.id = ? AND ${sc.sql}`).bind(id, ...sc.args).first();
  if (!r) throw notFound('السجل غير موجود أو ليس ضمن صلاحياتك'); return r;
}
async function photosOf(ctx, entity, id) {
  const all = ctx.perms.has('photos.view_others');
  return (await ctx.db.prepare(`SELECT a.id, a.file_id, a.label, a.created_at, f.mime, u.full_name AS employee FROM attachments a JOIN files f ON f.id = a.file_id JOIN users u ON u.id = a.created_by WHERE a.entity = ? AND a.entity_id = ? ${all ? '' : 'AND a.created_by = ?'} ORDER BY a.created_at`).bind(entity, id, ...(all ? [] : [ctx.user.id])).all()).results;
}
const locked = (r) => { if (r.source === 'accounting') throw new HttpError(423, 'هذا السجل من Zoho، ويُعدّل هناك فقط', 'locked'); };

const invoiceRoutes = {
  'GET /api/invoices': async (ctx) => {
    needAny(ctx, 'invoices.view', 'sales.view');
    const f = listFilter(ctx, 'issued_on'), { q, add } = f; const st = q.get('status');
    if (st === 'order' || st === 'void') add('t.stage = ?', st); else if (st !== 'all') add("t.stage = 'invoice'");
    const rest = 'ROUND(t.total - t.paid, 2)';
    if (st === 'paid') add(`${rest} <= 0`); if (st === 'unpaid') add(`${rest} > 0 AND t.paid = 0`); if (st === 'partial') add(`${rest} > 0 AND t.paid > 0`); if (st === 'overdue') add(`${rest} > 0 AND t.due_on < ?`, ctx.today); if (st === 'open') add(`${rest} > 0`);
    const min = numOrNull(q.get('min')), max = numOrNull(q.get('max')); if (min !== null) add('t.total >= ?', min); if (max !== null) add('t.total <= ?', max);
    if (q.get('product_id')) add('t.id IN (SELECT invoice_id FROM invoice_items WHERE product_id = ?)', q.get('product_id'));
    if (q.get('q')) { const l = `%${q.get('q').replace(/[%_#]/g, '')}%`; add('(CAST(t.number AS TEXT) LIKE ? OR t.external_number LIKE ? OR s.name LIKE ? OR s.phone LIKE ?)', l, l, l, l); }
    const w = f.where.join(' AND ');
    const [rows, sum] = await ctx.db.batch([
      ctx.db.prepare(`SELECT t.*, s.name AS salon_name, s.city, u.full_name AS employee, (SELECT GROUP_CONCAT(name || ' × ' || printf('%g', quantity), '، ') FROM invoice_items WHERE invoice_id = t.id) AS items_text FROM invoices t ${JOINS} WHERE ${w} ORDER BY t.issued_on DESC, t.number DESC LIMIT ? OFFSET ?`).bind(...f.args, ...f.limit),
      ctx.db.prepare(`SELECT COUNT(*) AS n, COALESCE(ROUND(SUM(t.total),2),0) AS total, COALESCE(ROUND(SUM(t.paid),2),0) AS paid FROM invoices t ${JOINS} WHERE ${w}`).bind(...f.args),
    ]);
    const s = sum.results[0];
    return json({ items: rows.results, total: s.n, sum: { total: s.total, paid: s.paid, rest: round2(s.total - s.paid) }, page: f.page, size: f.size });
  },
  'GET /api/invoices/:id': async (ctx) => {
    needAny(ctx, 'invoices.view', 'sales.view');
    const inv = await loadRecord(ctx, 'invoices', ctx.params.id);
    const [items, pays, hist, visit, field] = await ctx.db.batch([
      ctx.db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').bind(inv.id),
      ctx.db.prepare('SELECT p.id, p.number, p.paid_on, p.method, p.reference, p.amount AS payment_total, a.amount, u.full_name AS employee FROM payment_allocations a JOIN payments p ON p.id = a.payment_id LEFT JOIN users u ON u.id = p.user_id WHERE a.invoice_id = ? ORDER BY p.paid_on, p.number').bind(inv.id),
      ctx.db.prepare("SELECT action, user_name, reason, created_at FROM audit_logs WHERE entity = 'invoice' AND entity_id = ? ORDER BY created_at").bind(inv.id),
      ctx.db.prepare('SELECT id, number, visit_on FROM visits WHERE id = ?').bind(inv.visit_id),
      // collected in the field against this Zoho invoice, not yet entered in Zoho
      ctx.db.prepare("SELECT id, number, paid_on, amount, method FROM payments WHERE invoice_id = ? AND source != 'accounting' AND voided = 0").bind(inv.source === 'accounting' ? inv.id : ''),
    ]);
    return json({ invoice: inv, items: items.results, payments: ctx.perms.has('payments.view') ? pays.results : [], field_payments: ctx.perms.has('payments.view') ? field.results : [], history: hist.results, visit: visit.results[0] || null, files: await photosOf(ctx, 'invoice', inv.id), company: { name: ctx.settings.company_name, phone: ctx.settings.company_phone, address: ctx.settings.company_address, tax_no: ctx.settings.company_tax_no } });
  },
  // New sale (or order), optionally with a payment taken on the spot
  'POST /api/sales': async (ctx) => {
    need(ctx, 'sales.create'); const b = await readJson(ctx.req);
    const dup = await duplicateOf(ctx, 'invoices', b.client_key); if (dup) return json({ id: dup.id, number: dup.number, duplicate: true });
    const salon = await loadSalon(ctx, b.salon_id), userId = await resolveUser(ctx, b.user_id), date = pastOrToday(ctx, b.issued_on, 'تاريخ البيع');
    let visitId = null; if (b.visit_id) { const v = await loadRecord(ctx, 'visits', String(b.visit_id)); if (v.salon_id !== salon.id) throw bad('الزيارة لصالون آخر'); visitId = v.id; }
    const files = await readPhotos(ctx, b.files, ['photo', 'document'], 'document');
    const { invoice, stmts } = await buildSale(ctx, b, { salon, userId, visitId, date });
    let pay = null; if (Number(b.payment?.amount) > 0) { need(ctx, 'payments.create'); pay = await buildPayment(ctx, b.payment, { salon, userId, visitId, date, newInvoice: invoice }); }
    await ctx.db.batch([...stmts, ...attachStmts(ctx, files, { entity: 'invoice', entityId: invoice.id, salonId: salon.id }), ...(pay?.stmts || [])]);
    await rebuildAllocations(ctx, [salon.id]);
    return json({ id: invoice.id, number: invoice.number, total: invoice.total, payment_id: pay?.payment.id || null });
  },
  'PUT /api/invoices/:id': async (ctx) => {
    need(ctx, 'sales.edit'); const inv = await loadRecord(ctx, 'invoices', ctx.params.id); const b = await readJson(ctx.req); const p = {};
    if (inv.stage === 'void') throw bad('العملية ملغاة');
    if ('user_id' in b) p.user_id = await resolveUser(ctx, b.user_id); if ('notes' in b) p.notes = str(b.notes, 1000);
    let items = null;
    if (['items', 'discount', 'issued_on', 'due_on', 'external_number'].some((k) => k in b)) {
      locked(inv);
      if ('issued_on' in b) p.issued_on = pastOrToday(ctx, b.issued_on, 'تاريخ البيع');
      if ('due_on' in b) p.due_on = dateOrNull(b.due_on);
      if ((p.due_on ?? inv.due_on) && (p.due_on ?? inv.due_on) < (p.issued_on || inv.issued_on)) throw bad('تاريخ الاستحقاق قبل تاريخ الفاتورة');
      if ('external_number' in b) { p.external_number = str(b.external_number, 60); if (p.external_number && await ctx.db.prepare("SELECT 1 FROM invoices WHERE external_number = ? AND id != ? AND stage != 'void'").bind(p.external_number, inv.id).first()) throw new HttpError(409, 'رقم الفاتورة المحاسبية مسجل على عملية أخرى'); }
      if ('items' in b) { const t = totals(await readLines(ctx, b.items), b.discount ?? inv.discount); items = t.items; Object.assign(p, { subtotal: t.subtotal, discount: t.discount, tax: 0, total: t.total }); }
    }
    const old = items ? (await ctx.db.prepare('SELECT name, quantity, unit_price FROM invoice_items WHERE invoice_id = ?').bind(inv.id).all()).results : null;
    const d = changed(inv, p); if (!d.any && !items) return json({ ok: true }); const keys = Object.keys(p);
    const txt = (l) => l.map((x) => `${x.name} × ${x.quantity} @ ${x.unit_price}`);
    await ctx.db.batch([
      ctx.db.prepare(`UPDATE invoices SET ${[...keys.map((k) => `${k} = ?`), 'updated_at = ?'].join(', ')} WHERE id = ?`).bind(...keys.map((k) => p[k]), nowISO(), inv.id),
      ...(items ? [ctx.db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').bind(inv.id), ...bulkInsert(ctx.db, 'invoice_items', items.map((l) => ({ id: newId('ii_'), invoice_id: inv.id, ...l })))] : []),
      auditStmt(ctx, 'تعديل عملية بيع', { entity: 'invoice', entity_id: inv.id, label: `#${inv.number} ${inv.salon_name}`, before: { ...d.before, ...(old ? { items: txt(old) } : {}) }, after: { ...d.after, ...(items ? { items: txt(items) } : {}) } }),
    ]);
    await rebuildAllocations(ctx, [inv.salon_id]); return json({ ok: true });
  },
  'POST /api/invoices/:id/confirm': async (ctx) => {
    need(ctx, 'sales.create'); const inv = await loadRecord(ctx, 'invoices', ctx.params.id); locked(inv); if (inv.stage !== 'order') throw bad('هذه العملية ليست طلباً');
    const due = addDays(ctx.today, Number(ctx.settings.default_due_days) || 0);
    await ctx.db.batch([ctx.db.prepare("UPDATE invoices SET stage = 'invoice', issued_on = ?, due_on = ?, updated_at = ? WHERE id = ? AND stage = 'order'").bind(ctx.today, due, nowISO(), inv.id), auditStmt(ctx, 'تحويل طلب إلى بيع', { entity: 'invoice', entity_id: inv.id, label: `#${inv.number} ${inv.salon_name}` })]);
    await rebuildAllocations(ctx, [inv.salon_id]); return json({ ok: true });
  },
  'POST /api/invoices/:id/void': async (ctx) => {
    need(ctx, 'sales.edit'); const inv = await loadRecord(ctx, 'invoices', ctx.params.id); locked(inv); if (inv.stage === 'void') throw bad('العملية ملغاة مسبقاً');
    const reason = reqStr((await readJson(ctx.req)).reason, 'سبب الإلغاء', 300);
    await ctx.db.batch([
      ctx.db.prepare("UPDATE invoices SET stage = 'void', void_reason = ?, paid = 0, updated_at = ? WHERE id = ?").bind(reason, nowISO(), inv.id),
      ctx.db.prepare('UPDATE payments SET invoice_id = NULL WHERE invoice_id = ?').bind(inv.id), // the money was received: it stays as payment or credit
      auditStmt(ctx, 'إلغاء عملية بيع', { entity: 'invoice', entity_id: inv.id, label: `#${inv.number} ${inv.salon_name}`, before: { total: inv.total, paid: inv.paid }, reason }),
    ]);
    await rebuildAllocations(ctx, [inv.salon_id]); return json({ ok: true });
  },
};

const paymentRoutes = {
  'GET /api/payments': async (ctx) => {
    need(ctx, 'payments.view'); const f = listFilter(ctx, 'paid_on'), { q, add } = f;
    if (q.get('voided') !== '1') add('t.voided = 0'); if (q.get('method')) add('t.method = ?', q.get('method'));
    if (q.get('q')) { const l = `%${q.get('q').replace(/[%_#]/g, '')}%`; add('(CAST(t.number AS TEXT) LIKE ? OR t.reference LIKE ? OR s.name LIKE ? OR s.phone LIKE ?)', l, l, l, l); }
    const w = f.where.join(' AND ');
    const [rows, sum] = await ctx.db.batch([
      ctx.db.prepare(`SELECT t.*, s.name AS salon_name, s.city, u.full_name AS employee, i.number AS invoice_number, (SELECT file_id FROM attachments WHERE entity = 'payment' AND entity_id = t.id LIMIT 1) AS proof FROM payments t ${JOINS} LEFT JOIN invoices i ON i.id = t.invoice_id WHERE ${w} ORDER BY t.paid_on DESC, t.number DESC LIMIT ? OFFSET ?`).bind(...f.args, ...f.limit),
      ctx.db.prepare(`SELECT COUNT(*) AS n, COALESCE(ROUND(SUM(CASE WHEN t.voided = 0 THEN t.amount END),2),0) AS total FROM payments t ${JOINS} WHERE ${w}`).bind(...f.args),
    ]);
    return json({ items: rows.results, total: sum.results[0].n, sum: { total: sum.results[0].total }, page: f.page, size: f.size });
  },
  'GET /api/payments/:id': async (ctx) => {
    need(ctx, 'payments.view'); const p = await loadRecord(ctx, 'payments', ctx.params.id);
    const { results } = await ctx.db.prepare('SELECT a.amount, i.id, i.number, i.total, i.paid, i.source, i.external_number FROM payment_allocations a JOIN invoices i ON i.id = a.invoice_id WHERE a.payment_id = ? ORDER BY i.issued_on').bind(p.id).all();
    const target = p.source !== 'accounting' && p.invoice_id ? await ctx.db.prepare("SELECT external_number, number FROM invoices WHERE id = ? AND source = 'accounting'").bind(p.invoice_id).first() : null;
    return json({ payment: p, pending_invoice: target ? target.external_number || `#${target.number}` : null, allocations: results, files: await photosOf(ctx, 'payment', p.id) });
  },
  'POST /api/payments': async (ctx) => {
    need(ctx, 'payments.create'); const b = await readJson(ctx.req);
    const dup = await duplicateOf(ctx, 'payments', b.client_key); if (dup) return json({ id: dup.id, number: dup.number, duplicate: true });
    const salon = await loadSalon(ctx, b.salon_id), userId = await resolveUser(ctx, b.user_id), date = pastOrToday(ctx, b.paid_on, 'تاريخ التحصيل');
    const files = await readPhotos(ctx, b.files, ['photo', 'document'], 'proof');
    const { payment, stmts } = await buildPayment(ctx, b, { salon, userId, date });
    await ctx.db.batch([...stmts, ...attachStmts(ctx, files, { entity: 'payment', entityId: payment.id, salonId: salon.id })]);
    await rebuildAllocations(ctx, [salon.id]); return json({ id: payment.id, number: payment.number });
  },
  'PUT /api/payments/:id': async (ctx) => {
    need(ctx, 'payments.edit'); const pay = await loadRecord(ctx, 'payments', ctx.params.id); const b = await readJson(ctx.req); const p = {};
    if (pay.voided) throw bad('التحصيل ملغى');
    if ('user_id' in b) p.user_id = await resolveUser(ctx, b.user_id); if ('notes' in b) p.notes = str(b.notes, 1000);
    if (['amount', 'method', 'reference', 'paid_on', 'invoice_id'].some((k) => k in b)) {
      locked(pay);
      if ('paid_on' in b) p.paid_on = pastOrToday(ctx, b.paid_on, 'تاريخ التحصيل'); if ('reference' in b) p.reference = str(b.reference, 100);
      if ('method' in b) { if (!PAY_METHODS.includes(b.method)) throw bad('اختر طريقة الدفع'); p.method = b.method; }
      if ('amount' in b) { p.amount = round2(numOrNull(b.amount) || 0); if (!(p.amount > 0)) throw bad('أدخل مبلغ التحصيل'); }
      if ('invoice_id' in b) { p.invoice_id = str(b.invoice_id, 60); if (p.invoice_id && !(await ctx.db.prepare("SELECT 1 FROM invoices WHERE id = ? AND salon_id = ? AND stage = 'invoice'").bind(p.invoice_id, pay.salon_id).first())) throw bad('الفاتورة المختارة لا تخص هذا الصالون'); }
    }
    const d = changed(pay, p); if (!d.any) return json({ ok: true }); const keys = Object.keys(p);
    await ctx.db.batch([ctx.db.prepare(`UPDATE payments SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => p[k]), nowISO(), pay.id), auditStmt(ctx, 'تعديل تحصيل', { entity: 'payment', entity_id: pay.id, label: `#${pay.number} ${pay.salon_name}`, before: d.before, after: d.after })]);
    await rebuildAllocations(ctx, [pay.salon_id]); return json({ ok: true });
  },
  'POST /api/payments/:id/void': async (ctx) => {
    need(ctx, 'payments.edit'); const p = await loadRecord(ctx, 'payments', ctx.params.id); locked(p); if (p.voided) throw bad('التحصيل ملغى مسبقاً');
    const reason = reqStr((await readJson(ctx.req)).reason, 'سبب الإلغاء', 300);
    await ctx.db.batch([ctx.db.prepare('UPDATE payments SET voided = 1, void_reason = ?, updated_at = ? WHERE id = ?').bind(reason, nowISO(), p.id), auditStmt(ctx, 'إلغاء تحصيل', { entity: 'payment', entity_id: p.id, label: `#${p.number} ${p.salon_name}`, before: { amount: p.amount }, reason })]);
    await rebuildAllocations(ctx, [p.salon_id]); return json({ ok: true });
  },
};

function visitStatus(ctx, status, date) {
  if (!(status in VISIT_STATUS)) throw bad('حالة الزيارة غير صحيحة');
  if (status === 'done' && date > ctx.today) throw bad('لا يمكن تسجيل زيارة تمت بتاريخ مستقبلي');
}
const visitRoutes = {
  'GET /api/visits': async (ctx) => {
    needAny(ctx, 'visits.view', 'visits.create'); const f = listFilter(ctx, 'visit_on'), { q, add } = f;
    if (!ctx.perms.has('visits.view')) add('t.user_id = ?', ctx.user.id);
    if (q.get('status') in VISIT_STATUS) add('t.status = ?', q.get('status')); if (q.get('type') in VISIT_TYPES) add('t.type = ?', q.get('type'));
    if (q.get('q')) add('s.name LIKE ?', `%${q.get('q').replace(/[%_]/g, '')}%`);
    const w = f.where.join(' AND ');
    const [rows, sum] = await ctx.db.batch([
      ctx.db.prepare(`SELECT t.*, s.name AS salon_name, s.city, s.district, u.full_name AS employee, (SELECT COUNT(*) FROM attachments WHERE entity = 'visit' AND entity_id = t.id) AS photos,
        (SELECT ROUND(SUM(total),2) FROM invoices WHERE visit_id = t.id AND stage = 'invoice') AS sold, (SELECT ROUND(SUM(amount),2) FROM payments WHERE visit_id = t.id AND voided = 0) AS collected
        FROM visits t ${JOINS} WHERE ${w} ORDER BY t.visit_on DESC, t.visit_time DESC, t.number DESC LIMIT ? OFFSET ?`).bind(...f.args, ...f.limit),
      ctx.db.prepare(`SELECT COUNT(*) AS n, SUM(t.status = 'done') AS done, SUM(t.status = 'planned') AS planned FROM visits t ${JOINS} WHERE ${w}`).bind(...f.args),
    ]);
    const s = sum.results[0]; const hide = (r) => ({ ...r, sold: ctx.perms.has('sales.view') ? r.sold : null, collected: ctx.perms.has('payments.view') ? r.collected : null });
    return json({ items: rows.results.map(hide), total: s.n, sum: { done: s.done || 0, planned: s.planned || 0 }, page: f.page, size: f.size });
  },
  'GET /api/visits/:id': async (ctx) => {
    needAny(ctx, 'visits.view', 'visits.create'); const v = await loadRecord(ctx, 'visits', ctx.params.id);
    if (v.user_id !== ctx.user.id) need(ctx, 'visits.view');
    const [items, notes, inv, pay] = await ctx.db.batch([
      ctx.db.prepare('SELECT * FROM visit_items WHERE visit_id = ?').bind(v.id),
      ctx.db.prepare('SELECT n.*, u.full_name AS employee FROM visit_notes n JOIN users u ON u.id = n.user_id WHERE n.visit_id = ? ORDER BY n.created_at').bind(v.id),
      ctx.db.prepare('SELECT id, number, stage, total, paid, due_on FROM invoices WHERE visit_id = ?').bind(v.id),
      ctx.db.prepare('SELECT id, number, amount, method, voided FROM payments WHERE visit_id = ?').bind(v.id),
    ]);
    return json({ visit: v, items: items.results, notes: notes.results, invoices: ctx.perms.has('sales.view') || ctx.perms.has('invoices.view') ? inv.results : [], payments: ctx.perms.has('payments.view') ? pay.results : [], photos: await photosOf(ctx, 'visit', v.id) });
  },
  /** One form in the field: the visit, what was delivered, the sale, the money collected and the photos, saved together or not at all. */
  'POST /api/visits': async (ctx) => {
    need(ctx, 'visits.create'); const b = await readJson(ctx.req);
    const dup = await duplicateOf(ctx, 'visits', b.client_key); if (dup) return json({ id: dup.id, number: dup.number, duplicate: true });
    const salon = await loadSalon(ctx, b.salon_id), userId = await resolveUser(ctx, b.user_id);
    const date = dateOrNull(b.visit_on) || ctx.today, status = b.status || 'done'; visitStatus(ctx, status, date);
    if (!(b.type in VISIT_TYPES)) throw bad('اختر نوع الزيارة');
    const time = b.visit_time ? String(b.visit_time) : status === 'planned' ? null : ctx.time; if (time && !isTime(time)) throw bad('وقت الزيارة غير صحيح');
    let stop = null;
    if (b.stop_id) { stop = await ctx.db.prepare('SELECT rs.*, rp.user_id FROM route_stops rs JOIN route_plans rp ON rp.id = rs.plan_id WHERE rs.id = ? AND rp.deleted_at IS NULL').bind(String(b.stop_id)).first(); if (!stop || stop.salon_id !== salon.id || (stop.user_id !== ctx.user.id && !ctx.perms.has('routes.manage'))) throw bad('المحطة غير صحيحة'); }
    if (status !== 'done' && (b.sale || b.payment)) throw bad('البيع والتحصيل يسجلان مع زيارة تمت');
    const id = newId('v_'), now = nowISO(), lat = numOrNull(b.lat), lng = numOrNull(b.lng);
    const photos = await readPhotos(ctx, b.photos);
    let sale = null, pay = null;
    if (b.sale?.items?.length) { need(ctx, 'sales.create'); sale = await buildSale(ctx, { ...b.sale, client_key: null }, { salon, userId, visitId: id, date }); }
    if (Number(b.payment?.amount) > 0) { need(ctx, 'payments.create'); pay = await buildPayment(ctx, { ...b.payment, client_key: null }, { salon, userId, visitId: id, date, newInvoice: sale?.invoice }); }
    // products delivered without a sale in this visit (e.g. an earlier order)
    const delivered = b.items?.length ? await readLines(ctx, b.items) : [];
    const visit = { id, number: await nextNumber(ctx, 'visit'), salon_id: salon.id, user_id: userId, visit_on: date, visit_time: time, type: b.type, status, notes: str(b.notes, 2000), lat: validPoint(lat, lng) ? lat : null, lng: validPoint(lat, lng) ? lng : null, client_key: str(b.client_key, 80), created_by: ctx.user.id, created_at: now, updated_at: now };
    await ctx.db.batch([
      ...bulkInsert(ctx.db, 'visits', [visit]), ...bulkInsert(ctx.db, 'visit_items', delivered.map((l) => ({ id: newId('vi_'), visit_id: id, product_id: l.product_id, name: l.name, quantity: l.quantity }))),
      ...(sale?.stmts || []), ...(pay?.stmts || []), ...attachStmts(ctx, photos, { entity: 'visit', entityId: id, salonId: salon.id }),
      ...(stop ? [ctx.db.prepare('UPDATE route_stops SET status = ?, visit_id = ?, updated_at = ? WHERE id = ?').bind(status, id, now, stop.id)] : []),
      auditStmt(ctx, status === 'planned' ? 'جدولة زيارة' : 'تسجيل زيارة', { entity: 'visit', entity_id: id, label: `#${visit.number} ${salon.name}`, after: { type: VISIT_TYPES[b.type], status: VISIT_STATUS[status], visit_on: date, sale: sale?.invoice.total, collected: pay?.payment.amount, photos: photos.length || undefined } }),
      ...notifyStmts(ctx, status === 'planned' && userId !== ctx.user.id ? [userId] : [], { type: 'visit', title: 'زيارة جديدة مجدولة لك', body: `${salon.name} بتاريخ ${date}`, link: `#/visits/${id}` }),
    ]);
    if (sale || pay) await rebuildAllocations(ctx, [salon.id]);
    return json({ id, number: visit.number, invoice_id: sale?.invoice.id || null, payment_id: pay?.payment.id || null });
  },
  'PUT /api/visits/:id': async (ctx) => {
    const v = await loadRecord(ctx, 'visits', ctx.params.id); if (v.user_id === ctx.user.id) needAny(ctx, 'visits.create', 'visits.edit'); else need(ctx, 'visits.edit');
    const b = await readJson(ctx.req); const p = {};
    if ('visit_on' in b) p.visit_on = dateOrNull(b.visit_on) || v.visit_on; if ('visit_time' in b) { p.visit_time = str(b.visit_time, 5); if (p.visit_time && !isTime(p.visit_time)) throw bad('وقت الزيارة غير صحيح'); }
    if ('type' in b) { if (!(b.type in VISIT_TYPES)) throw bad('نوع الزيارة غير صحيح'); p.type = b.type; }
    if ('status' in b) p.status = b.status; visitStatus(ctx, p.status || v.status, p.visit_on || v.visit_on);
    if (p.status && p.status !== 'done' && v.status === 'done' && await ctx.db.prepare("SELECT 1 FROM invoices WHERE visit_id = ?1 AND stage != 'void' UNION SELECT 1 FROM payments WHERE visit_id = ?1 AND voided = 0").bind(v.id).first()) throw bad('الزيارة مرتبطة ببيع أو تحصيل، ألغهما أولاً');
    if ('notes' in b) p.notes = str(b.notes, 2000); if ('user_id' in b) p.user_id = await resolveUser(ctx, b.user_id);
    const photos = await readPhotos(ctx, b.photos); const d = changed(v, p); if (!d.any && !photos.length) return json({ ok: true }); const keys = Object.keys(p);
    await ctx.db.batch([
      ctx.db.prepare(`UPDATE visits SET ${[...keys.map((k) => `${k} = ?`), 'updated_at = ?'].join(', ')} WHERE id = ?`).bind(...keys.map((k) => p[k]), nowISO(), v.id),
      ...(p.status ? [ctx.db.prepare('UPDATE route_stops SET status = ?, updated_at = ? WHERE visit_id = ?').bind(p.status, nowISO(), v.id)] : []),
      ...attachStmts(ctx, photos, { entity: 'visit', entityId: v.id, salonId: v.salon_id }),
      auditStmt(ctx, 'تعديل زيارة', { entity: 'visit', entity_id: v.id, label: `#${v.number} ${v.salon_name}`, before: d.before, after: { ...d.after, ...(photos.length ? { photos: `${photos.length} صور جديدة` } : {}) } }),
    ]);
    return json({ ok: true });
  },
  'POST /api/visits/:id/notes': async (ctx) => {
    needAny(ctx, 'visits.view', 'visits.create'); const v = await loadRecord(ctx, 'visits', ctx.params.id);
    await ctx.db.batch(bulkInsert(ctx.db, 'visit_notes', [{ id: newId('vn_'), visit_id: v.id, user_id: ctx.user.id, body: reqStr((await readJson(ctx.req)).body, 'الملاحظة', 1000), created_at: nowISO() }])); return json({ ok: true });
  },
};
export const salesRoutes = { ...invoiceRoutes, ...paymentRoutes, ...visitRoutes };
