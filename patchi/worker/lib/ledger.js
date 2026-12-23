// Sales, payments and how payments settle invoices. Used by the sales, payments, visits, import and accounting code.
import { allocatePayments, priceSale, round2, addDays, PAY_METHODS, isDate } from '../../public/js/shared.js';
import { HttpError, bad, newId, nowISO, str, dateOrNull, numOrNull } from './util.js';
import { bulkInsert, nextNumber, auditStmt } from './context.js';

/** Recomputes payment allocations and invoices.paid for the given salons, always from the full history. */
export async function rebuildAllocations(ctx, salonIds) {
  const ids = JSON.stringify([...new Set(salonIds)]); const db = ctx.db;
  const [inv, pay] = await db.batch([
    db.prepare("SELECT id, salon_id, number, issued_on, total, source FROM invoices WHERE stage = 'invoice' AND salon_id IN (SELECT value FROM json_each(?))").bind(ids),
    db.prepare('SELECT id, salon_id, number, invoice_id, paid_on, amount, external_split FROM payments WHERE voided = 0 AND salon_id IN (SELECT value FROM json_each(?))').bind(ids),
  ]);
  const by = {};
  for (const i of inv.results) (by[i.salon_id] ||= { i: [], p: [] }).i.push(i);
  for (const p of pay.results) (by[p.salon_id] ||= { i: [], p: [] }).p.push({ ...p, split: p.external_split ? JSON.parse(p.external_split) : null });
  const rows = Object.values(by).flatMap((x) => allocatePayments(x.i, x.p).allocations);
  await db.batch([
    db.prepare('DELETE FROM payment_allocations WHERE payment_id IN (SELECT id FROM payments WHERE salon_id IN (SELECT value FROM json_each(?)))').bind(ids),
    ...bulkInsert(db, 'payment_allocations', rows),
    db.prepare('UPDATE invoices SET paid = ROUND(credits + COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.invoice_id = invoices.id),0),2) WHERE salon_id IN (SELECT value FROM json_each(?))').bind(ids),
  ]);
}

export async function readLines(ctx, items) {
  if (!Array.isArray(items) || !items.length) throw bad('أضف منتجاً واحداً على الأقل');
  if (items.length > 100) throw bad('عدد الأصناف كبير جداً');
  const { results } = await ctx.db.prepare('SELECT id, name, price, active FROM products WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(items.map((x) => String(x.product_id || '')))).all();
  return items.map((x) => {
    const p = results.find((r) => r.id === x.product_id); if (!p) throw bad('أحد المنتجات غير موجود');
    const quantity = numOrNull(x.quantity), price = numOrNull(x.unit_price) ?? p.price;
    if (!(quantity > 0) || quantity > 100000) throw bad(`كمية «${p.name}» غير صحيحة`);
    if (price < 0 || price > 1e6) throw bad(`سعر «${p.name}» غير صحيح`);
    return { product_id: p.id, name: p.name, quantity: round2(quantity), unit_price: round2(price) };
  });
}
export function totals(lines, discount) {
  const d = numOrNull(discount) || 0; const r = priceSale(lines, d);
  if (d < 0 || d > r.subtotal) throw bad('الخصم أكبر من إجمالي العملية');
  return r;
}

/** Statements for a new sale (or order). */
export async function buildSale(ctx, b, { salon, userId, visitId = null, date }) {
  const lines = await readLines(ctx, b.items); const t = totals(lines, b.discount);
  const stage = b.stage === 'order' ? 'order' : 'invoice'; const now = nowISO();
  const due = dateOrNull(b.due_on) || addDays(date, Number(ctx.settings.default_due_days) || 0);
  if (due < date) throw bad('تاريخ الاستحقاق قبل تاريخ الفاتورة');
  const extNo = str(b.external_number, 60);
  if (extNo && await ctx.db.prepare("SELECT 1 FROM invoices WHERE external_number = ? AND stage != 'void'").bind(extNo).first()) throw new HttpError(409, 'رقم الفاتورة المحاسبية مسجل على عملية أخرى');
  const inv = {
    id: newId('i_'), number: await nextNumber(ctx, 'invoice'), stage, salon_id: salon.id, user_id: userId, visit_id: visitId, issued_on: date, due_on: due,
    subtotal: t.subtotal, discount: t.discount, tax: 0, total: t.total, paid: 0, notes: str(b.notes, 1000), source: 'app', external_number: extNo,
    client_key: str(b.client_key, 80), created_by: ctx.user.id, created_at: now, updated_at: now,
  };
  return {
    invoice: inv,
    stmts: [
      ...bulkInsert(ctx.db, 'invoices', [inv]),
      ...bulkInsert(ctx.db, 'invoice_items', t.items.map((l) => ({ id: newId('ii_'), invoice_id: inv.id, ...l }))),
      auditStmt(ctx, stage === 'order' ? 'تسجيل طلب' : 'تسجيل عملية بيع', { entity: 'invoice', entity_id: inv.id, label: `#${inv.number} ${salon.name}`, after: { total: inv.total, discount: inv.discount, items: t.items.map((l) => `${l.name} × ${l.quantity}`) } }),
    ],
  };
}

/** Statements for a new payment. newInvoice: a sale created in the same request. */
export async function buildPayment(ctx, b, { salon, userId, visitId = null, date, newInvoice = null }) {
  const amount = round2(numOrNull(b.amount) || 0);
  if (!(amount > 0)) throw bad('أدخل مبلغ التحصيل');
  const method = String(b.method || ''); if (!PAY_METHODS.includes(method)) throw bad('اختر طريقة الدفع');
  let invoiceId = str(b.invoice_id, 60);
  if (invoiceId) {
    const i = await ctx.db.prepare("SELECT * FROM invoices WHERE id = ? AND salon_id = ? AND stage = 'invoice'").bind(invoiceId, salon.id).first();
    if (!i) throw bad('الفاتورة المختارة لا تخص هذا الصالون');
    const rest = round2(i.total - i.paid);
    if (amount > rest) throw bad(`المبلغ أكبر من المتبقي على الفاتورة (${rest})`);
  } else if (newInvoice) {
    if (newInvoice.stage === 'order') throw bad('لا يمكن تسجيل تحصيل على طلب، سجّله كبيع');
    if (amount > newInvoice.total && !b.allow_credit) throw new HttpError(409, `المبلغ المدفوع (${amount}) أكبر من إجمالي البيع (${newInvoice.total})`, 'over_balance');
    if (amount <= newInvoice.total) invoiceId = newInvoice.id;
  } else if (!b.allow_credit) {
    const bal = (await balances(ctx, [salon.id]))[salon.id] || 0;
    if (amount > bal) throw new HttpError(409, `المبلغ (${amount}) أكبر من المتبقي على الصالون (${bal}). هل تريد تسجيل الزيادة كرصيد له؟`, 'over_balance');
  }
  const now = nowISO();
  const p = {
    id: newId('p_'), number: await nextNumber(ctx, 'payment'), salon_id: salon.id, user_id: userId, invoice_id: invoiceId, visit_id: visitId, paid_on: date, amount, method,
    reference: str(b.reference, 100), notes: str(b.notes, 1000), source: 'app', client_key: str(b.client_key, 80), created_by: ctx.user.id, created_at: now, updated_at: now,
  };
  return { payment: p, stmts: [...bulkInsert(ctx.db, 'payments', [p]), auditStmt(ctx, 'تسجيل تحصيل', { entity: 'payment', entity_id: p.id, label: `#${p.number} ${salon.name}`, after: { amount, method, reference: p.reference, paid_on: date } })] };
}

/** What each salon still owes (invoices − payments). Negative = credit. */
export async function balances(ctx, ids) {
  const { results } = await ctx.db.prepare(`SELECT s.value AS id, ROUND(COALESCE((SELECT SUM(total - credits) FROM invoices WHERE salon_id = s.value AND stage = 'invoice'),0) - COALESCE((SELECT SUM(amount) FROM payments WHERE salon_id = s.value AND voided = 0),0),2) AS bal FROM json_each(?) s`).bind(JSON.stringify(ids)).all();
  return Object.fromEntries(results.map((r) => [r.id, r.bal]));
}
export function pastOrToday(ctx, v, label = 'التاريخ') {
  const d = dateOrNull(v) || ctx.today; if (!isDate(d) || d > ctx.today) throw bad(`${label} لا يمكن أن يكون في المستقبل`); return d;
}
