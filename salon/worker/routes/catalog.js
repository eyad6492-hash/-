// Services & products catalogue: prices, per-item commission (percent / fixed), per-barber overrides, inventory.
import { HttpError, bad, json, newId, notFound, nowISO, readJson, reqStr, str, numOrNull, intOrNull, oneOf } from '../lib/util.js';
import { auditStmt, need, notifyStmts, managersWith } from '../lib/context.js';
import { round2 } from '../../public/js/shared.js';

const inList = (a) => a.map(() => '?').join(',');

function parseCommission(type, value, price) {
  const t = oneOf(type, ['percent', 'fixed'], null);
  if (!t) throw bad('اختر نوع العمولة (نسبة أو مبلغ ثابت)');
  const v = numOrNull(value);
  if (v === null || v < 0) throw bad('أدخل قيمة العمولة');
  if (t === 'percent' && v > 100) throw bad('النسبة يجب أن تكون بين 0 و 100%');
  if (t === 'fixed' && price !== undefined && v > price) throw bad('العمولة الثابتة لا يمكن أن تتجاوز سعر الوحدة');
  return { type: t, value: round2(v) };
}

/** Effective commission for a barber on a list of catalogue items: per-barber override, else the item default. */
export async function commissionsFor(db, userId, items) {
  const ids = items.map((i) => i.id);
  const ov = ids.length ? (await db.prepare(`SELECT * FROM catalog_commission_overrides WHERE user_id = ? AND item_id IN (${inList(ids)})`).bind(userId, ...ids).all()).results : [];
  const byItem = Object.fromEntries(ov.map((o) => [o.item_id, o]));
  return Object.fromEntries(items.map((i) => {
    const o = byItem[i.id];
    return [i.id, o ? { type: o.commission_type, value: o.commission_value, custom: true } : { type: i.commission_type, value: i.commission_value, custom: false }];
  }));
}

export async function lowStockAlert(ctx, items) {
  const low = items.filter((i) => i.track_stock && i.low_stock_at !== null && i.stock_qty <= i.low_stock_at);
  if (!low.length) return [];
  const ids = await managersWith(ctx, 'catalog.manage');
  return low.flatMap((i) => notifyStmts(ctx, ids, { type: 'stock', title: `مخزون منخفض: ${i.name}`, body: `المتبقي ${i.stock_qty} قطعة`, link: '#/catalog?kind=product' }));
}

export const catalogRoutes = {
  // Barbers: active items with *their* commission. Managers (catalog.manage): everything, with stats.
  'GET /api/catalog': async (ctx) => {
    const q = ctx.url.searchParams;
    const kind = oneOf(q.get('kind'), ['service', 'product'], null);
    const manage = ctx.perms.has('catalog.manage') && q.get('manage') === '1';
    const where = [], args = [];
    if (kind) { where.push('kind = ?'); args.push(kind); }
    if (!manage) where.push('active = 1');
    const { results } = await ctx.env.DB.prepare(`SELECT * FROM catalog_items ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY kind, active DESC, sort, name`).bind(...args).all();
    if (manage) {
      const ov = (await ctx.env.DB.prepare('SELECT item_id, COUNT(*) AS n FROM catalog_commission_overrides GROUP BY item_id').all()).results;
      const byItem = Object.fromEntries(ov.map((o) => [o.item_id, o.n]));
      for (const r of results) r.overrides = byItem[r.id] || 0;
      return json({ items: results });
    }
    const com = await commissionsFor(ctx.env.DB, ctx.user.id, results);
    return json({ items: results.map((r) => ({ id: r.id, kind: r.kind, name: r.name, price: r.price, track_stock: !!r.track_stock, stock_qty: r.track_stock ? r.stock_qty : null, commission: com[r.id] })) });
  },

  'GET /api/catalog/:id': async (ctx) => {
    need(ctx, 'catalog.manage');
    const db = ctx.env.DB;
    const item = await db.prepare('SELECT * FROM catalog_items WHERE id = ?').bind(ctx.params.id).first();
    if (!item) throw notFound();
    const [ov, mv, sales] = await Promise.all([
      db.prepare('SELECT o.*, u.full_name FROM catalog_commission_overrides o JOIN users u ON u.id = o.user_id WHERE o.item_id = ? ORDER BY u.full_name').bind(item.id).all(),
      db.prepare('SELECT m.*, u.full_name AS by_name FROM stock_movements m LEFT JOIN users u ON u.id = m.created_by WHERE m.item_id = ? ORDER BY m.created_at DESC LIMIT 50').bind(item.id).all(),
      db.prepare("SELECT COUNT(DISTINCT l.invoice_id) AS invoices, COALESCE(SUM(l.quantity),0) AS qty, COALESCE(SUM(l.line_total),0) AS sales, COALESCE(SUM(l.commission_amount),0) AS commission FROM invoice_items l JOIN invoices i ON i.id = l.invoice_id WHERE l.item_id = ? AND i.status != 'rejected'").bind(item.id).first(),
    ]);
    return json({ item, overrides: ov.results, movements: mv.results, sales });
  },

  'POST /api/catalog': async (ctx) => {
    need(ctx, 'catalog.manage');
    const b = await readJson(ctx.req);
    const kind = oneOf(b.kind, ['service', 'product'], null);
    if (!kind) throw bad('اختر النوع: خدمة أو منتج');
    const price = round2(numOrNull(b.price) ?? -1);
    if (!(price > 0) || price > 100000) throw bad('أدخل سعراً صحيحاً');
    const c = parseCommission(b.commission_type, b.commission_value, price);
    const track = kind === 'product' && !!b.track_stock;
    const stock = track ? Math.max(0, intOrNull(b.stock_qty) ?? 0) : 0;
    const now = nowISO(), id = newId('ci_');
    const row = {
      id, kind, name: reqStr(b.name, 'الاسم', 80), price, commission_type: c.type, commission_value: c.value,
      track_stock: track ? 1 : 0, stock_qty: stock, low_stock_at: track ? intOrNull(b.low_stock_at) : null,
      active: 1, sort: intOrNull(b.sort) ?? 0, created_by: ctx.user.id, created_at: now, updated_at: now,
    };
    const keys = Object.keys(row);
    const db = ctx.env.DB;
    await db.batch([
      db.prepare(`INSERT INTO catalog_items (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...keys.map((k) => row[k])),
      ...(track && stock ? [db.prepare('INSERT INTO stock_movements (id, item_id, change, balance_after, reason, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(newId('sm_'), id, stock, stock, 'adjust', 'رصيد افتتاحي', ctx.user.id, now)] : []),
      auditStmt(ctx, kind === 'service' ? 'إضافة خدمة' : 'إضافة منتج', { entity: 'catalog', entity_id: id, after: row }),
    ]);
    return json({ id });
  },

  'PUT /api/catalog/:id': async (ctx) => {
    need(ctx, 'catalog.manage');
    const it = await ctx.env.DB.prepare('SELECT * FROM catalog_items WHERE id = ?').bind(ctx.params.id).first();
    if (!it) throw notFound();
    const b = await readJson(ctx.req);
    const u = {};
    if ('name' in b) u.name = reqStr(b.name, 'الاسم', 80);
    if ('price' in b) { const p = round2(numOrNull(b.price) ?? -1); if (!(p > 0) || p > 100000) throw bad('أدخل سعراً صحيحاً'); u.price = p; }
    if ('commission_type' in b || 'commission_value' in b || 'price' in b) {
      const c = parseCommission(b.commission_type ?? it.commission_type, b.commission_value ?? it.commission_value, u.price ?? it.price);
      u.commission_type = c.type; u.commission_value = c.value;
    }
    if ('active' in b) u.active = b.active ? 1 : 0;
    if ('sort' in b) u.sort = intOrNull(b.sort) ?? 0;
    if (it.kind === 'product') {
      if ('track_stock' in b) u.track_stock = b.track_stock ? 1 : 0;
      if ('low_stock_at' in b) u.low_stock_at = intOrNull(b.low_stock_at);
    }
    if (!Object.keys(u).length) return json({ ok: true });
    u.updated_at = nowISO();
    const before = Object.fromEntries(Object.keys(u).map((k) => [k, it[k]]));
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(`UPDATE catalog_items SET ${Object.keys(u).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...Object.values(u), it.id),
      auditStmt(ctx, it.kind === 'service' ? 'تعديل خدمة/عمولتها' : 'تعديل منتج/عمولته', { entity: 'catalog', entity_id: it.id, before, after: u }),
    ]);
    return json({ ok: true });
  },

  // Manual stock adjustment (receiving goods, damage, count correction).
  'POST /api/catalog/:id/stock': async (ctx) => {
    need(ctx, 'catalog.manage');
    const it = await ctx.env.DB.prepare('SELECT * FROM catalog_items WHERE id = ?').bind(ctx.params.id).first();
    if (!it || it.kind !== 'product') throw notFound();
    if (!it.track_stock) throw bad('فعّل تتبع المخزون لهذا المنتج أولاً');
    const b = await readJson(ctx.req);
    const change = intOrNull(b.change);
    if (!change) throw bad('أدخل الكمية (موجبة للإضافة، سالبة للخصم)');
    const note = str(b.note, 200); if (!note) throw bad('اكتب سبب التعديل');
    const db = ctx.env.DB;
    const r = await db.prepare('UPDATE catalog_items SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND stock_qty + ? >= 0 RETURNING stock_qty').bind(change, nowISO(), it.id, change).first();
    if (!r) throw bad(`لا يمكن أن يصبح المخزون سالباً (المتوفر ${it.stock_qty})`);
    await db.batch([
      db.prepare('INSERT INTO stock_movements (id, item_id, change, balance_after, reason, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(newId('sm_'), it.id, change, r.stock_qty, 'adjust', note, ctx.user.id, nowISO()),
      auditStmt(ctx, 'تعديل مخزون', { entity: 'catalog', entity_id: it.id, before: { stock_qty: it.stock_qty }, after: { stock_qty: r.stock_qty, change }, reason: note }),
    ]);
    return json({ stock_qty: r.stock_qty });
  },

  // Per-barber commission for one item. {user_id, commission_type, commission_value} or {user_id, remove: true}
  'PUT /api/catalog/:id/overrides': async (ctx) => {
    need(ctx, 'catalog.manage');
    const it = await ctx.env.DB.prepare('SELECT * FROM catalog_items WHERE id = ?').bind(ctx.params.id).first();
    if (!it) throw notFound();
    const b = await readJson(ctx.req);
    const u = await ctx.env.DB.prepare('SELECT id, full_name FROM users WHERE id = ?').bind(String(b.user_id || '')).first();
    if (!u) throw bad('اختر الحلاق');
    const db = ctx.env.DB;
    const prev = await db.prepare('SELECT * FROM catalog_commission_overrides WHERE item_id = ? AND user_id = ?').bind(it.id, u.id).first();
    if (b.remove) {
      await db.batch([
        db.prepare('DELETE FROM catalog_commission_overrides WHERE item_id = ? AND user_id = ?').bind(it.id, u.id),
        auditStmt(ctx, 'حذف عمولة خاصة لحلاق', { entity: 'catalog', entity_id: it.id, subject: u.id, before: prev }),
      ]);
      return json({ ok: true });
    }
    const c = parseCommission(b.commission_type, b.commission_value, it.price);
    await db.batch([
      db.prepare(`INSERT INTO catalog_commission_overrides (item_id, user_id, commission_type, commission_value, updated_by, updated_at) VALUES (?,?,?,?,?,?)
                  ON CONFLICT(item_id, user_id) DO UPDATE SET commission_type = excluded.commission_type, commission_value = excluded.commission_value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .bind(it.id, u.id, c.type, c.value, ctx.user.id, nowISO()),
      auditStmt(ctx, 'عمولة خاصة لحلاق', { entity: 'catalog', entity_id: it.id, subject: u.id, before: prev, after: { item: it.name, ...c } }),
    ]);
    return json({ ok: true });
  },
};
