import { HttpError, bad, forbidden, json, newId, notFound, nowISO, readJson, str, numOrNull, intOrNull, dateOrNull, oneOf } from '../lib/util.js';
import { audit, auditStmt, need, needAny, notifyStmts, managersWith, assertOpen } from '../lib/context.js';
import { putFile, readFileBytes, claimFile, deleteFile, migrateD1ToR2, LIMITS } from '../lib/files.js';
import { rateFor } from './employees.js';
import { splitAmount, round2, INVOICE_STATUS, countedStatuses, priceLines, INVOICE_PAY_METHODS, INVOICE_TYPES } from '../../public/js/shared.js';
import { commissionsFor, lowStockAlert } from './catalog.js';
import { readReceipt, ocrProvider } from '../lib/ocr.js';
import { findDuplicates, publicDup } from '../lib/duplicates.js';


// ---------- itemised invoices (services / products) ----------
const inList = (a) => a.map(() => '?').join(',');

/** Parses [{item_id, qty}] → merged quantities. */
function parseItems(raw) {
  if (!Array.isArray(raw) || !raw.length) throw bad('اختر خدمة أو منتجاً واحداً على الأقل');
  const q = new Map();
  for (const r of raw.slice(0, 40)) {
    const id = String(r?.item_id || ''), n = intOrNull(r?.qty ?? 1);
    if (!id) continue;
    if (n === null || n < 1 || n > 100) throw bad('الكمية غير صحيحة');
    q.set(id, (q.get(id) || 0) + n);
  }
  if (!q.size) throw bad('اختر خدمة أو منتجاً واحداً على الأقل');
  return q;
}

/**
 * Prices the requested items for a barber. Lines already on the invoice keep their frozen price & commission
 * (`frozen` map item_id → line); new lines use the current catalogue and the barber's commission.
 */
async function buildLines(ctx, userId, type, qtyMap, frozen = {}) {
  const ids = [...qtyMap.keys()];
  const { results: items } = await ctx.env.DB.prepare(`SELECT * FROM catalog_items WHERE id IN (${inList(ids)})`).bind(...ids).all();
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const com = await commissionsFor(ctx.env.DB, userId, items);
  const reqs = ids.map((id) => {
    const it = byId[id], f = frozen[id];
    if (!it) throw bad('عنصر غير موجود في القائمة');
    if (it.kind !== type) throw bad(`«${it.name}» ليس من ${INVOICE_TYPES[type]}`);
    if (f) return { item: { id, kind: it.kind, name: f.name, price: f.unit_price }, qty: qtyMap.get(id), commission: { type: f.commission_type, value: f.commission_value }, catalog: it };
    if (!it.active) throw bad(`«${it.name}» غير متاح حالياً`);
    return { item: it, qty: qtyMap.get(id), commission: com[id], catalog: it };
  });
  return { priced: priceLines(reqs), catalog: byId };
}

/**
 * Applies stock changes for tracked products (negative = sold). Each update is guarded so stock can never go
 * below zero; if any line fails, the ones already applied are reverted and an error is thrown.
 */
async function applyStock(ctx, changes, { invoiceId, reason }) {
  const db = ctx.env.DB, done = [];
  for (const c of changes.filter((x) => x.change && x.item.track_stock)) {
    const r = await db.prepare('UPDATE catalog_items SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND stock_qty + ? >= 0 RETURNING stock_qty, name, track_stock, low_stock_at')
      .bind(c.change, nowISO(), c.item.id, c.change).first();
    if (!r) {
      for (const d of done) await db.prepare('UPDATE catalog_items SET stock_qty = stock_qty - ? WHERE id = ?').bind(d.change, d.item.id).run();
      const cur = await db.prepare('SELECT stock_qty FROM catalog_items WHERE id = ?').bind(c.item.id).first();
      throw new HttpError(409, `الكمية المطلوبة من «${c.item.name}» غير متوفرة — المتوفر ${cur?.stock_qty ?? 0}`, 'out_of_stock');
    }
    done.push({ ...c, balance: r.stock_qty, row: { ...r, id: c.item.id } });
  }
  return {
    stmts: done.map((d) => db.prepare('INSERT INTO stock_movements (id, item_id, change, balance_after, reason, invoice_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(newId('sm_'), d.item.id, d.change, d.balance, reason, invoiceId, ctx.user?.id ?? null, nowISO())),
    after: done.map((d) => d.row),
    revert: async () => { for (const d of done) await db.prepare('UPDATE catalog_items SET stock_qty = stock_qty - ? WHERE id = ?').bind(d.change, d.item.id).run(); },
  };
}

async function invoiceLines(ctx, invoiceId) {
  return (await ctx.env.DB.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY created_at, name').bind(invoiceId).all()).results;
}
const lineStmt = (db, invoiceId, l, now) => db.prepare('INSERT INTO invoice_items (id, invoice_id, item_id, kind, name, unit_price, quantity, line_total, commission_type, commission_value, commission_amount, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(newId('il_'), invoiceId, l.item_id, l.kind, l.name, l.unit_price, l.quantity, l.line_total, l.commission_type, l.commission_value, l.commission_amount, now);
const effRate = (amount, share) => (amount > 0 ? round2((share / amount) * 100) : 0);
const summaryName = (lines) => lines.map((l) => (l.quantity > 1 ? `${l.name} ×${l.quantity}` : l.name)).join('، ').slice(0, 80);

const canSeeAll = (ctx) => ctx.perms.has('invoices.view') || ctx.perms.has('invoices.review');

async function getInvoice(ctx, id) {
  const inv = await ctx.env.DB.prepare('SELECT i.*, u.full_name, r.full_name AS reviewer_name FROM invoices i JOIN users u ON u.id = i.user_id LEFT JOIN users r ON r.id = i.reviewed_by WHERE i.id = ?').bind(id).first();
  if (!inv) throw notFound('الفاتورة غير موجودة');
  if (inv.user_id !== ctx.user.id && !canSeeAll(ctx)) throw notFound('الفاتورة غير موجودة');
  return inv;
}

async function attachImages(ctx, rows) {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const { results } = await ctx.env.DB.prepare(`SELECT invoice_id, file_id FROM invoice_images WHERE invoice_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at`).bind(...ids).all();
  for (const r of rows) r.images = results.filter((x) => x.invoice_id === r.id).map((x) => x.file_id);
  return rows;
}

function listQuery(ctx, { userId }) {
  const q = ctx.url.searchParams;
  const where = [], args = [];
  if (userId) { where.push('i.user_id = ?'); args.push(userId); }
  if (dateOrNull(q.get('from'))) { where.push('i.work_date >= ?'); args.push(q.get('from')); }
  if (dateOrNull(q.get('to'))) { where.push('i.work_date <= ?'); args.push(q.get('to')); }
  if (q.get('status') && q.get('status') in INVOICE_STATUS) { where.push('i.status = ?'); args.push(q.get('status')); }
  if (q.get('pending') === '1') where.push("(i.status IN ('registered','under_review') OR i.edit_request IS NOT NULL)");
  if (q.get('type') === 'service' || q.get('type') === 'product') { where.push('i.invoice_type = ?'); args.push(q.get('type')); }
  if (q.get('q')) { const n = Number(q.get('q')); if (Number.isFinite(n)) { where.push('(i.number = ? OR i.amount = ?)'); args.push(n, n); } }
  return { where: where.length ? 'WHERE ' + where.join(' AND ') : '', args };
}

async function totalsFor(ctx, where, args) {
  const st = countedStatuses(ctx.settings.invoice_count_mode);
  const t = await ctx.env.DB.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN i.status IN (${st.map(() => '?').join(',')}) THEN i.amount END),0) AS sales,
            COALESCE(SUM(CASE WHEN i.status IN (${st.map(() => '?').join(',')}) THEN i.barber_share END),0) AS barber_share,
            COALESCE(SUM(CASE WHEN i.status IN (${st.map(() => '?').join(',')}) THEN i.shop_share END),0) AS shop_share
       FROM invoices i ${where}`,
  ).bind(...st, ...st, ...st, ...args).first();
  const byType = (await ctx.env.DB.prepare(
    `SELECT i.invoice_type AS type, COUNT(*) AS count, COALESCE(SUM(i.amount),0) AS sales, COALESCE(SUM(i.barber_share),0) AS commission, COALESCE(SUM(i.shop_share),0) AS shop
       FROM invoices i ${where ? where + ' AND' : 'WHERE'} i.status IN (${st.map(() => '?').join(',')}) GROUP BY i.invoice_type`,
  ).bind(...args, ...st).all()).results;
  const by_type = {};
  for (const r of byType) by_type[r.type] = { count: r.count, sales: round2(r.sales), commission: round2(r.commission), shop: round2(r.shop) };
  return { count: t.count, sales: round2(t.sales), barber_share: round2(t.barber_share), shop_share: round2(t.shop_share), by_type };
}


// ---------- invoice photo reading + duplicate check (shared by both invoice flows) ----------
/**
 * Validates scan/duplicate inputs for a new invoice. Returns fields to store on the invoice and the
 * statements linking the scan. Throws 409 possible_duplicate until the barber confirms.
 */
async function ocrAndDuplicates(ctx, b, { fileIds, amount }) {
  const db = ctx.env.DB;
  let scan = null;
  if (b.scan_id) {
    scan = await db.prepare('SELECT * FROM invoice_scans WHERE id = ? AND user_id = ?').bind(String(b.scan_id), ctx.user.id).first();
    if (!scan || scan.invoice_id || !fileIds.includes(scan.file_id)) throw bad('بيانات القراءة لا تخص صورة هذه الفاتورة — أعد التصوير');
  }
  const f = await db.prepare('SELECT * FROM files WHERE id = ?').bind(fileIds[0]).first();
  const dups = await findDuplicates(ctx, { f, scan: scan ? { total: scan.total, receipt_date: scan.receipt_date, receipt_time: scan.receipt_time, receipt_number: scan.receipt_number } : null, userId: ctx.user.id });
  const isMgr = ctx.user.role !== 'barber';
  if (dups.length && !b.confirm_duplicate) {
    throw Object.assign(new HttpError(409, 'قد تكون هذه الفاتورة مسجلة مسبقاً، هل تريد المتابعة؟', 'possible_duplicate'), { extra: { duplicates: dups.map((d) => publicDup(d, isMgr)) } });
  }
  const amount_source = !scan || scan.total === null ? 'manual' : Math.abs(scan.total - amount) < 0.005 ? 'ocr' : 'ocr_edited';
  return {
    fields: { ocr_scan_id: scan?.id ?? null, amount_source, duplicate_flags: dups.length ? JSON.stringify(dups.map((d) => ({ reason: d.reason, strength: d.strength, invoice_id: d.invoice_id, number: d.number }))) : null },
    link: (invoiceId) => (scan ? [db.prepare('UPDATE invoice_scans SET invoice_id = ? WHERE id = ? AND invoice_id IS NULL').bind(invoiceId, scan.id)] : []),
    dups,
  };
}


async function createItemised(ctx, b) {
  const type = oneOf(b.invoice_type, ['service', 'product'], null);
  if (!type) throw bad('اختر نوع الفاتورة: خدمات حلاقة أو مبيعات منتجات');
  const payment = INVOICE_PAY_METHODS.includes(b.payment_method) ? b.payment_method : null;
  if (!payment) throw bad('اختر طريقة الدفع');
  const images = (Array.isArray(b.image_file_ids) ? b.image_file_ids : [b.image_file_id]).filter(Boolean).slice(0, 4);
  if (!images.length) throw bad('صورة الفاتورة إلزامية — صوّر الفاتورة أو اخترها من جهازك');
  const qtyMap = parseItems(b.items);
  for (const fid of images) await claimFile(ctx, fid, { kind: 'invoice', ownerUserId: ctx.user.id });
  const date = ctx.today;
  await assertOpen(ctx, ctx.user.id, date, null);
  const { priced, catalog } = await buildLines(ctx, ctx.user.id, type, qtyMap);
  if (!(priced.amount > 0)) throw bad('إجمالي الفاتورة صفر');
  const ocr = await ocrAndDuplicates(ctx, b, { fileIds: images, amount: priced.amount });
  const db = ctx.env.DB;
  const id = newId('inv_'), now = nowISO();
  const stock = await applyStock(ctx, priced.lines.map((l) => ({ item: catalog[l.item_id], change: -l.quantity })), { invoiceId: id, reason: 'sale' });
  try {
    const num = (await db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'invoice' RETURNING value").first()).value;
    const status = ctx.settings.invoice_initial_status === 'under_review' ? 'under_review' : 'registered';
    const br = effRate(priced.amount, priced.barber_share);
    const row = {
      id, number: num, user_id: ctx.user.id, work_date: date, amount: priced.amount,
      service_type: summaryName(priced.lines), service_count: priced.items_count, notes: str(b.notes, 500),
      barber_rate: br, shop_rate: round2(100 - br), barber_share: priced.barber_share, shop_share: priced.shop_share,
      status, created_at: now, updated_at: now,
      invoice_type: type, commission_mode: 'per_item', payment_method: payment, items_count: priced.items_count,
      ...ocr.fields,
    };
    const keys = Object.keys(row);
    const reviewers = await managersWith(ctx, 'invoices.review');
    await db.batch([
      db.prepare(`INSERT INTO invoices (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...keys.map((k) => row[k])),
      ...priced.lines.map((l) => lineStmt(db, id, l, now)),
      ...ocr.link(id),
      ...images.flatMap((fid) => [
        db.prepare('INSERT INTO invoice_images (id, invoice_id, file_id, created_at) VALUES (?,?,?,?)').bind(newId('ii_'), id, fid, now),
        db.prepare('UPDATE files SET attached = 1 WHERE id = ? AND attached = 0').bind(fid),
      ]),
      ...stock.stmts,
      ...(await lowStockAlert(ctx, stock.after)),
      auditStmt(ctx, 'تسجيل فاتورة', { entity: 'invoice', entity_id: id, subject: ctx.user.id, after: { ...row, lines: priced.lines } }),
      ...notifyStmts(ctx, reviewers, { type: 'invoice', title: `${ocr.dups.length ? '⚠️ احتمال تكرار — ' : ''}فاتورة ${INVOICE_TYPES[type]} #${num} — ${ctx.user.full_name}`, body: `${priced.amount} ${ctx.settings.currency_symbol} • ${row.service_type}`, link: `#/invoices/${id}` }),
    ]);
    return json({ invoice: { ...row, lines: priced.lines } });
  } catch (e) { await stock.revert(); throw e; }
}

export const invoiceRoutes = {
  // ---------- private file upload / download ----------
  'POST /api/files': async (ctx) => {
    const q = ctx.url.searchParams;
    const kind = q.get('kind');
    let owner = null, visible = 1;
    if (kind === 'invoice' && q.get('user_id') && q.get('user_id') !== ctx.user.id) {
      need(ctx, 'invoices.review'); owner = q.get('user_id'); // reviewer adding a photo to a barber's invoice
    } else if (kind === 'invoice') {
      const p = await ctx.env.DB.prepare('SELECT works_shifts FROM employee_profiles WHERE user_id = ?').bind(ctx.user.id).first();
      if (!p?.works_shifts) throw forbidden('حسابك غير مفعل لتسجيل الفواتير');
      owner = ctx.user.id;
    } else if (kind === 'payment_proof') { need(ctx, 'payments.manage'); owner = q.get('user_id') || null; }
    else if (kind === 'avatar') { need(ctx, 'employees.manage'); }
    else if (kind === 'report_pdf') { need(ctx, 'employee_reports.manage'); owner = q.get('user_id') || null; visible = 0; }
    else throw bad('نوع ملف غير معروف');
    const len = Number(ctx.req.headers.get('content-length') || 0);
    if (len > (LIMITS[kind] || 0)) throw new HttpError(413, 'حجم الملف أكبر من المسموح');
    const bytes = new Uint8Array(await ctx.req.arrayBuffer());
    const f = await putFile(ctx, { kind, ownerUserId: owner, bytes, visible, phash: q.get('phash') });
    return json(f);
  },

  'GET /api/files/:id': async (ctx) => {
    const f = await ctx.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(ctx.params.id).first();
    if (!f) throw notFound('الملف غير موجود');
    const own = f.owner_user_id === ctx.user.id && f.visible_to_owner;
    const ok = own
      || (f.kind === 'invoice' && (canSeeAll(ctx) || ctx.perms.has('employee_reports.manage')))
      || (f.kind === 'payment_proof' && ctx.perms.has('payments.view'))
      || (f.kind === 'avatar' && ctx.user.role !== 'barber')
      || (f.kind === 'report_pdf' && ctx.perms.has('employee_reports.manage'))
      || (!f.owner_user_id && f.created_by === ctx.user.id);
    if (!ok) throw notFound('الملف غير موجود');
    const bytes = await readFileBytes(ctx, f);
    const dl = ctx.url.searchParams.get('download');
    return new Response(bytes, {
      headers: {
        'content-type': f.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
        'content-disposition': `${dl ? 'attachment' : 'inline'}; filename="${dl ? String(dl).replace(/[^\w.\-]/g, '_') : f.id}"`,
      },
    });
  },

  // Delete an upload that was never attached to a record (cancelled form / failed save).
  // Files linked to invoices, payments or reports are part of the financial record and are never deleted.
  'DELETE /api/files/:id': async (ctx) => {
    const f = await ctx.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(ctx.params.id).first();
    if (!f) throw notFound('الملف غير موجود');
    if (f.created_by !== ctx.user.id && ctx.user.role !== 'admin') throw notFound('الملف غير موجود');
    if (f.attached) throw new HttpError(409, 'الملف مرتبط بسجل (فاتورة/دفعة/تقرير) ولا يمكن حذفه', 'attached');
    await deleteFile(ctx, f);
    return json({ ok: true });
  },

  'GET /api/storage/status': async (ctx) => {
    need(ctx, 'settings.manage');
    const { results } = await ctx.env.DB.prepare('SELECT storage, kind, COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files GROUP BY storage, kind').all();
    return json({ backend: ctx.env.FILES ? 'r2' : 'd1', health: ctx.settings.storage_health || null, items: results });
  },

  'POST /api/storage/migrate': async (ctx) => {
    need(ctx, 'settings.manage');
    const r = await migrateD1ToR2(ctx, 20);
    if (r.moved) await audit(ctx, 'نقل ملفات إلى R2', { entity: 'settings', after: r });
    return json(r);
  },


  // Read an uploaded invoice photo (AI) + check for possible duplicates. Suggestion only — nothing is saved as an invoice.
  'POST /api/invoices/scan': async (ctx) => {
    const b = await readJson(ctx.req);
    const f = await ctx.env.DB.prepare("SELECT * FROM files WHERE id = ? AND kind = 'invoice'").bind(String(b.file_id || '')).first();
    if (!f || f.created_by !== ctx.user.id || f.attached) throw bad('ارفع صورة الفاتورة أولاً');
    const limit = Number(ctx.settings.ocr_daily_limit) || 300;
    const used = (await ctx.env.DB.prepare('SELECT COUNT(*) AS n FROM invoice_scans WHERE user_id = ? AND created_at > ?').bind(ctx.user.id, new Date(ctx.nowMs - 864e5).toISOString()).first()).n;
    let r;
    if (used >= limit) r = { status: 'unavailable', provider: ocrProvider(ctx.env), model: null, error: 'daily limit', duration_ms: 0 };
    else {
      const existing = await ctx.env.DB.prepare('SELECT * FROM invoice_scans WHERE file_id = ? ORDER BY created_at DESC LIMIT 1').bind(f.id).first();
      if (existing) r = { reuse: existing };
      else r = await readReceipt(ctx.env, await readFileBytes(ctx, f), f.mime);
    }
    let row = r.reuse;
    if (!row) {
      const d = r.data || {};
      row = {
        id: newId('sc_'), file_id: f.id, user_id: ctx.user.id, provider: r.provider, model: r.model || null, status: r.status, error: r.error || null,
        is_receipt: d.is_receipt === undefined ? null : d.is_receipt ? 1 : 0, total: d.total ?? null, total_confidence: d.total_confidence ?? null, currency: d.currency ?? null,
        receipt_date: d.receipt_date ?? null, receipt_time: d.receipt_time ?? null, receipt_number: d.receipt_number ?? null, merchant: d.merchant ?? null,
        items_json: JSON.stringify(d.items || []), amounts_json: JSON.stringify(d.amounts_seen || []), raw_json: r.raw ? JSON.stringify(r.raw).slice(0, 20000) : null,
        duration_ms: r.duration_ms ?? null, created_at: nowISO(),
      };
      const keys = Object.keys(row);
      await ctx.env.DB.prepare(`INSERT INTO invoice_scans (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...keys.map((k) => row[k])).run();
    }
    const dups = await findDuplicates(ctx, { f, scan: row, userId: ctx.user.id });
    // Only a clearly printed, high-confidence total is offered as a pre-filled amount; anything else must be typed/confirmed.
    const prefill = row.status === 'ok' && row.total_confidence === 'high' && row.total ? row.total : null;
    return json({
      scan_id: row.id, status: row.status, enabled: row.provider !== 'none', prefill_amount: prefill,
      extracted: {
        total: row.total, total_confidence: row.total_confidence, currency: row.currency, receipt_date: row.receipt_date, receipt_time: row.receipt_time,
        receipt_number: row.receipt_number, merchant: row.merchant, items: JSON.parse(row.items_json || '[]'), amounts: JSON.parse(row.amounts_json || '[]'),
      },
      duplicates: dups.map((d) => publicDup(d, ctx.user.role !== 'barber')),
    });
  },

  // ---------- barber: register an invoice (image mandatory) ----------
  'POST /api/invoices': async (ctx) => {
    const p = await ctx.env.DB.prepare('SELECT works_shifts, status FROM employee_profiles WHERE user_id = ?').bind(ctx.user.id).first();
    if (!p?.works_shifts) throw forbidden('حسابك غير مفعل لتسجيل الفواتير');
    if (p.status === 'suspended' || p.status === 'left') throw forbidden('حسابك موقوف عن العمل');
    const b = await readJson(ctx.req);
    if (b.invoice_type !== undefined || b.items !== undefined) return createItemised(ctx, b);
    // legacy amount-only invoice (kept for compatibility: only while the catalogue has no active items)
    const hasCatalog = (await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM catalog_items WHERE active = 1 AND kind = 'service'").first()).n;
    if (hasCatalog) throw bad('اختر نوع الفاتورة والخدمات أو المنتجات من القائمة');
    const amount = round2(numOrNull(b.amount) ?? 0);
    if (!(amount > 0)) throw bad('أدخل مبلغ الفاتورة');
    if (amount > 100000) throw bad('المبلغ كبير بشكل غير منطقي — تأكد من القيمة');
    const images = (Array.isArray(b.image_file_ids) ? b.image_file_ids : [b.image_file_id]).filter(Boolean).slice(0, 4);
    if (!images.length) throw bad('صورة الفاتورة إلزامية — صوّر الفاتورة أو اخترها من جهازك');
    for (const fid of images) await claimFile(ctx, fid, { kind: 'invoice', ownerUserId: ctx.user.id });
    const date = ctx.today;
    await assertOpen(ctx, ctx.user.id, date, null);
    const ocr = await ocrAndDuplicates(ctx, b, { fileIds: images, amount });
    const rate = await rateFor(ctx.env.DB, ctx.user.id, date);
    if (!rate) throw bad('لم تحدد الإدارة نسبتك بعد');
    const split = splitAmount(amount, rate.barber_rate);
    const db = ctx.env.DB;
    const num = (await db.prepare("UPDATE counters SET value = value + 1 WHERE name = 'invoice' RETURNING value").first()).value;
    const id = newId('inv_'), now = nowISO();
    const status = ctx.settings.invoice_initial_status === 'under_review' ? 'under_review' : 'registered';
    const row = {
      id, number: num, user_id: ctx.user.id, work_date: date, amount,
      service_type: str(b.service_type, 80), service_count: intOrNull(b.service_count), notes: str(b.notes, 500),
      barber_rate: rate.barber_rate, shop_rate: rate.shop_rate, ...split, status, created_at: now, updated_at: now,
      invoice_type: 'service', commission_mode: 'barber_rate', payment_method: INVOICE_PAY_METHODS.includes(b.payment_method) ? b.payment_method : null,
      ...ocr.fields,
    };
    if (row.service_count !== null && (row.service_count < 1 || row.service_count > 50)) throw bad('عدد الخدمات غير منطقي');
    const keys = Object.keys(row);
    const reviewers = await managersWith(ctx, 'invoices.review');
    await db.batch([
      db.prepare(`INSERT INTO invoices (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...keys.map((k) => row[k])),
      ...images.flatMap((fid) => [
        db.prepare('INSERT INTO invoice_images (id, invoice_id, file_id, created_at) VALUES (?,?,?,?)').bind(newId('ii_'), id, fid, now),
        db.prepare('UPDATE files SET attached = 1 WHERE id = ? AND attached = 0').bind(fid),
      ]),
      ...ocr.link(id),
      auditStmt(ctx, 'تسجيل فاتورة', { entity: 'invoice', entity_id: id, subject: ctx.user.id, after: row }),
      ...notifyStmts(ctx, reviewers, { type: 'invoice', title: `${ocr.dups.length ? '⚠️ احتمال تكرار — ' : ''}فاتورة جديدة #${num} — ${ctx.user.full_name}`, body: `${amount} ${ctx.settings.currency_symbol}`, link: `#/invoices/${id}` }),
    ]);
    return json({ invoice: row });
  },

  'GET /api/me/invoices': async (ctx) => {
    const { where, args } = listQuery(ctx, { userId: ctx.user.id });
    const { results } = await ctx.env.DB.prepare(`SELECT i.* FROM invoices i ${where} ORDER BY i.created_at DESC LIMIT 500`).bind(...args).all();
    return json({ items: await attachImages(ctx, results), totals: await totalsFor(ctx, where, args) });
  },

  'GET /api/invoices': async (ctx) => {
    if (!canSeeAll(ctx)) throw forbidden();
    const { where, args } = listQuery(ctx, { userId: ctx.url.searchParams.get('user_id') || null });
    const { results } = await ctx.env.DB.prepare(`SELECT i.*, u.full_name FROM invoices i JOIN users u ON u.id = i.user_id ${where} ORDER BY i.created_at DESC LIMIT 500`).bind(...args).all();
    return json({ items: await attachImages(ctx, results), totals: await totalsFor(ctx, where, args) });
  },

  'GET /api/invoices/:id': async (ctx) => {
    const inv = await getInvoice(ctx, ctx.params.id);
    await attachImages(ctx, [inv]);
    inv.lines = await invoiceLines(ctx, inv.id);
    if (inv.ocr_scan_id) {
      const sc = await ctx.env.DB.prepare('SELECT * FROM invoice_scans WHERE id = ?').bind(inv.ocr_scan_id).first();
      if (sc) { inv.scan = { ...sc, items: JSON.parse(sc.items_json || '[]'), amounts: JSON.parse(sc.amounts_json || '[]') }; if (!canSeeAll(ctx)) delete inv.scan.raw_json; delete inv.scan.items_json; delete inv.scan.amounts_json; }
    }
    if (inv.duplicate_flags) { inv.duplicates = JSON.parse(inv.duplicate_flags); if (!canSeeAll(ctx)) inv.duplicates = inv.duplicates.map((d) => ({ reason: d.reason, strength: d.strength })); }
    const { results } = await ctx.env.DB.prepare("SELECT action, user_name, created_at, reason, after_json FROM audit_logs WHERE entity = 'invoice' AND entity_id = ? ORDER BY created_at").bind(inv.id).all();
    return json({ invoice: inv, history: results, counted: countedStatuses(ctx.settings.invoice_count_mode).includes(inv.status) });
  },

  'POST /api/invoices/:id/review': async (ctx) => {
    need(ctx, 'invoices.review');
    const inv = await getInvoice(ctx, ctx.params.id);
    const b = await readJson(ctx.req);
    const status = oneOf(b.status, ['approved', 'rejected', 'needs_edit', 'under_review'], null);
    if (!status) throw bad('حالة غير صحيحة');
    const note = str(b.note, 500);
    if ((status === 'rejected' || status === 'needs_edit') && !note) throw bad('اكتب ملاحظة توضح السبب للحلاق');
    const overridden = await assertOpen(ctx, inv.user_id, inv.work_date, b.reason);
    const db = ctx.env.DB, now = nowISO();
    const label = { approved: 'اعتماد', rejected: 'رفض', needs_edit: 'طلب تعديل', under_review: 'تحويل للمراجعة' }[status];
    // Products: a rejected sale goes back to stock; un-rejecting takes it out again (if still available).
    let stock = { stmts: [], after: [], revert: async () => {} };
    const toReject = status === 'rejected' && inv.status !== 'rejected', fromReject = inv.status === 'rejected' && status !== 'rejected';
    if (inv.invoice_type === 'product' && (toReject || fromReject)) {
      const lines = await invoiceLines(ctx, inv.id);
      const ids = [...new Set(lines.map((l) => l.item_id).filter(Boolean))];
      const cat = ids.length ? Object.fromEntries((await db.prepare(`SELECT * FROM catalog_items WHERE id IN (${inList(ids)})`).bind(...ids).all()).results.map((c) => [c.id, c])) : {};
      stock = await applyStock(ctx, lines.filter((l) => cat[l.item_id]).map((l) => ({ item: cat[l.item_id], change: toReject ? l.quantity : -l.quantity })), { invoiceId: inv.id, reason: toReject ? 'return' : 'sale' });
    }
    try { await db.batch([
      db.prepare('UPDATE invoices SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, approved_at = CASE WHEN ? THEN ? ELSE NULL END, edit_request = CASE WHEN ? THEN NULL ELSE edit_request END, updated_at = ? WHERE id = ?')
        .bind(status, note, ctx.user.id, now, status === 'approved' ? 1 : 0, now, status === 'needs_edit' || status === 'approved' || status === 'rejected' ? 1 : 0, now, inv.id),
      auditStmt(ctx, `${label} فاتورة`, { entity: 'invoice', entity_id: inv.id, subject: inv.user_id, before: { status: inv.status, review_note: inv.review_note }, after: { status, review_note: note }, reason: overridden ? `بعد الإغلاق: ${b.reason}` : null }),
      ...notifyStmts(ctx, [inv.user_id], {
        type: 'invoice_review', title: `فاتورتك #${inv.number}: ${INVOICE_STATUS[status]}`, body: note || null, link: `#/invoices/${inv.id}`,
      }),
      ...stock.stmts,
    ]); } catch (e) { await stock.revert(); throw e; }
    return json({ ok: true });
  },

  // Barber asks the admin to allow a change (invoices are not editable by the barber otherwise)
  'POST /api/invoices/:id/edit-request': async (ctx) => {
    const inv = await getInvoice(ctx, ctx.params.id);
    if (inv.user_id !== ctx.user.id) throw forbidden();
    const b = await readJson(ctx.req);
    const text = str(b.text, 500); if (!text) throw bad('اكتب التعديل المطلوب وسببه');
    if (inv.status === 'approved' || inv.status === 'rejected') {
      // still allowed: the admin decides
    }
    const reviewers = await managersWith(ctx, 'invoices.review');
    await ctx.env.DB.batch([
      ctx.env.DB.prepare('UPDATE invoices SET edit_request = ?, edit_requested_at = ?, updated_at = ? WHERE id = ?').bind(text, nowISO(), nowISO(), inv.id),
      auditStmt(ctx, 'طلب تعديل فاتورة', { entity: 'invoice', entity_id: inv.id, subject: inv.user_id, after: { edit_request: text } }),
      ...notifyStmts(ctx, reviewers, { type: 'invoice_edit_request', title: `طلب تعديل الفاتورة #${inv.number} — ${ctx.user.full_name}`, body: text, link: `#/invoices/${inv.id}` }),
    ]);
    return json({ ok: true });
  },

  // Correction: by the barber only while status = needs_edit; by a reviewer any time (audited).
  'PUT /api/invoices/:id': async (ctx) => {
    const inv = await getInvoice(ctx, ctx.params.id);
    const isOwner = inv.user_id === ctx.user.id;
    const isReviewer = ctx.perms.has('invoices.review');
    if (!isReviewer && !(isOwner && inv.status === 'needs_edit')) throw forbidden('لا يمكن تعديل الفاتورة بعد تسجيلها إلا بعد موافقة الإدارة على طلب التعديل');
    const b = await readJson(ctx.req);
    const overridden = await assertOpen(ctx, inv.user_id, inv.work_date, b.reason);
    const upd = {};
    let lineStmts = [], stock = { stmts: [], after: [], revert: async () => {} }, oldLines = null, newPriced = null;
    if (inv.commission_mode === 'per_item') {
      if ('amount' in b) throw bad('هذه فاتورة بنود — عدّل الخدمات/المنتجات وكمياتها بدلاً من المبلغ');
      if ('payment_method' in b) { if (!INVOICE_PAY_METHODS.includes(b.payment_method)) throw bad('طريقة دفع غير صحيحة'); upd.payment_method = b.payment_method; }
      if ('items' in b) {
        oldLines = await invoiceLines(ctx, inv.id);
        const frozen = Object.fromEntries(oldLines.filter((l) => l.item_id).map((l) => [l.item_id, l]));
        const { priced, catalog } = await buildLines(ctx, inv.user_id, inv.invoice_type, parseItems(b.items), frozen);
        if (!(priced.amount > 0)) throw bad('إجمالي الفاتورة صفر');
        newPriced = priced;
        const br = effRate(priced.amount, priced.barber_share);
        Object.assign(upd, { amount: priced.amount, barber_share: priced.barber_share, shop_share: priced.shop_share, barber_rate: br, shop_rate: round2(100 - br), service_type: summaryName(priced.lines), service_count: priced.items_count, items_count: priced.items_count });
        const now = nowISO();
        lineStmts = [ctx.env.DB.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').bind(inv.id), ...priced.lines.map((l) => lineStmt(ctx.env.DB, inv.id, l, now))];
        if (inv.invoice_type === 'product' && inv.status !== 'rejected') {
          const oldQ = {}; for (const l of oldLines) if (l.item_id) oldQ[l.item_id] = (oldQ[l.item_id] || 0) + l.quantity;
          const newQ = {}; for (const l of priced.lines) newQ[l.item_id] = (newQ[l.item_id] || 0) + l.quantity;
          const ids = [...new Set([...Object.keys(oldQ), ...Object.keys(newQ)])];
          const cat = { ...catalog, ...Object.fromEntries((await ctx.env.DB.prepare(`SELECT * FROM catalog_items WHERE id IN (${inList(ids)})`).bind(...ids).all()).results.map((c) => [c.id, c])) };
          stock = await applyStock(ctx, ids.filter((id) => cat[id]).map((id) => ({ item: cat[id], change: (oldQ[id] || 0) - (newQ[id] || 0) })), { invoiceId: inv.id, reason: 'sale_edit' });
        }
      }
    } else if ('amount' in b) {
      const amount = round2(numOrNull(b.amount) ?? 0);
      if (!(amount > 0) || amount > 100000) throw bad('مبلغ غير صحيح');
      Object.assign(upd, { amount }, splitAmount(amount, inv.barber_rate)); // rate stays frozen
    }
    if ('service_type' in b) upd.service_type = str(b.service_type, 80);
    if ('service_count' in b) upd.service_count = intOrNull(b.service_count);
    if ('notes' in b) upd.notes = str(b.notes, 500);
    const newImages = (Array.isArray(b.add_image_file_ids) ? b.add_image_file_ids : []).slice(0, 4);
    for (const fid of newImages) await claimFile(ctx, fid, { kind: 'invoice', ownerUserId: inv.user_id });
    if (isOwner && !isReviewer) { upd.status = 'under_review'; upd.edit_request = null; }
    upd.updated_at = nowISO();
    const db = ctx.env.DB;
    const reviewers = isOwner && !isReviewer ? await managersWith(ctx, 'invoices.review') : [];
    try { await db.batch([
      db.prepare(`UPDATE invoices SET ${Object.keys(upd).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...Object.values(upd), inv.id),
      ...lineStmts, ...stock.stmts, ...(await lowStockAlert(ctx, stock.after)),
      ...newImages.flatMap((fid) => [
        db.prepare('INSERT INTO invoice_images (id, invoice_id, file_id, created_at) VALUES (?,?,?,?)').bind(newId('ii_'), inv.id, fid, nowISO()),
        db.prepare('UPDATE files SET attached = 1 WHERE id = ?').bind(fid),
      ]),
      auditStmt(ctx, 'تعديل فاتورة', { entity: 'invoice', entity_id: inv.id, subject: inv.user_id, before: { amount: inv.amount, barber_share: inv.barber_share, shop_share: inv.shop_share, service_type: inv.service_type, notes: inv.notes, status: inv.status, payment_method: inv.payment_method, lines: oldLines || undefined }, after: { ...upd, lines: newPriced?.lines }, reason: overridden ? `بعد الإغلاق: ${b.reason}` : (b.reason || null) }),
      ...notifyStmts(ctx, reviewers, { type: 'invoice', title: `تم تعديل الفاتورة #${inv.number} — ${inv.full_name}`, body: 'بانتظار المراجعة', link: `#/invoices/${inv.id}` }),
      ...(isOwner ? [] : notifyStmts(ctx, [inv.user_id], { type: 'invoice', title: `عدّلت الإدارة فاتورتك #${inv.number}`, body: b.reason || null, link: `#/invoices/${inv.id}` })),
    ]); } catch (e) { await stock.revert(); throw e; }
    return json({ ok: true });
  },
};
