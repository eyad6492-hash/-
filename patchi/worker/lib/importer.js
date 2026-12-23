// Turns spreadsheet rows into clean records. The same code runs for the preview and for the real import,
// so what the user approves is exactly what gets saved.
import { IMPORT_FIELDS, IMPORT_LABELS, PAY_METHODS, addDays, isMapsUrl, nameKey, parseMapsUrl, parseSheetDate, parseSheetNumber, phoneKey, round2, validPoint } from '../../public/js/shared.js';
import { bad, newId, nowISO, str } from './util.js';
import { auditStmt, bulkInsert, nextNumber } from './context.js';
import { rebuildAllocations } from './ledger.js';

export const MAX_ROWS = 400;
const S = (v, n = 300) => str(v, n);
const near = (a, b) => Math.abs(a - b) < 0.05;

async function lookups(ctx) {
  const [salons, products, users] = await ctx.db.batch([
    ctx.db.prepare('SELECT id, name, name_key, phone_key, city, external_id FROM salons WHERE deleted_at IS NULL'), ctx.db.prepare('SELECT id, name, name_key, sku, external_id, price FROM products'), ctx.db.prepare('SELECT id, full_name, username FROM users WHERE deleted_at IS NULL'),
  ]);
  const multi = (rows, k) => { const m = new Map(); for (const r of rows) if (r[k]) { if (!m.has(r[k])) m.set(r[k], []); m.get(r[k]).push(r); } return m; };
  return { salonName: multi(salons.results, 'name_key'), salonPhone: multi(salons.results, 'phone_key'), salonExt: multi(salons.results, 'external_id'), prodName: multi(products.results, 'name_key'), prodSku: multi(products.results, 'sku'), prodExt: multi(products.results, 'external_id'), users: users.results.map((u) => ({ ...u, key: nameKey(u.full_name) })) };
}
const findUser = (L, v, warn) => { const k = nameKey(v); if (!k) return null; const u = L.users.find((x) => x.key === k || x.username === k); if (!u) warn(`الموظف «${v}» غير موجود، سيُترك فارغاً`); return u?.id || null; };

/**
 * rows: [{_i: sheet row number, _occ: repeat index, ...fields}]; opts: {create_salons, create_products, paid_as_payment}
 * → {results:[{row, status: new|duplicate|error, title, messages}], write: async () => counts}
 */
export async function planImport(ctx, entity, rows, opts, batchId) {
  if (!(entity in IMPORT_FIELDS)) throw bad('نوع البيانات غير معروف'); if (!Array.isArray(rows) || !rows.length) throw bad('لا توجد صفوف'); if (rows.length > MAX_ROWS) throw bad(`أقصى عدد في الدفعة ${MAX_ROWS} صف`);
  const L = await lookups(ctx), now = nowISO(), results = [], out = { salons: [], products: [], invoices: [], invoice_items: [], payments: [], records: [] }; const newSalons = new Map(), newProducts = new Map();
  const report = (row, title) => { const r = { row: row._i, status: 'new', title: title || '', messages: [] }; results.push(r); return { r, err: (m) => { r.status = 'error'; r.messages.push(m); }, warn: (m) => r.messages.push(m), dup: (m) => { if (r.status !== 'error') r.status = 'duplicate'; r.messages.push(m); } }; };
  const date = (v, label, t, req) => { const d = parseSheetDate(v); if (d === undefined) { t.err(`${label} غير مفهوم: ${v}`); return null; } if (!d && req) t.err(`${label} مفقود`); if (d && d > addDays(ctx.today, 366 * 3)) t.err(`${label} بعيد جداً: ${d}`); return d || null; };
  const num = (v, label, t) => { const n = parseSheetNumber(v); if (n === undefined) { t.err(`${label} ليس رقماً: ${v}`); return null; } return n; };
  const seen = async (keys) => new Set((await ctx.db.prepare("SELECT external_key FROM imported_records WHERE source = 'file' AND entity = ? AND external_key IN (SELECT value FROM json_each(?))").bind(entity, JSON.stringify(keys)).all()).results.map((r) => r.external_key));
  const mkSalon = (name, extra = {}) => ({ id: newId('s_'), name, name_key: nameKey(name), contact_name: null, phone: null, phone_key: null, city: null, district: null, address: null, maps_url: null, lat: null, lng: null, registered_on: ctx.today, assigned_to: null, status: 'active', notes: null, external_id: null, created_by: ctx.user.id, created_at: now, updated_at: now, ...extra });
  const salonFor = (v, t) => {
    const name = S(v, 120); if (!name) { t.err('اسم الصالون مفقود'); return null; } const k = nameKey(name), hits = L.salonExt.get(name) || L.salonName.get(k) || L.salonPhone.get(phoneKey(name)) || [];
    if (hits.length > 1) { t.err(`يوجد أكثر من صالون باسم «${name}»، ميّزهما أولاً`); return null; } if (hits[0]) return hits[0].id;
    if (!opts.create_salons) { t.err(`الصالون «${name}» غير موجود`); return null; }
    if (!newSalons.has(k)) newSalons.set(k, mkSalon(name)); t.warn(`سيُنشأ صالون جديد: ${name}`); return newSalons.get(k).id;
  };

  if (entity === 'salons') {
    const inFile = new Set();
    for (const x of rows) {
      const name = S(x.name, 120), t = report(x, name); if (!name) { t.err('اسم الصالون مفقود'); continue; }
      const phone = S(x.phone, 30), pk = phoneKey(phone); if (phone && !pk) t.warn(`رقم الجوال غير واضح: ${phone}`); if (!phone) t.warn('بدون رقم جوال');
      const ext = S(x.external_id, 60), k = nameKey(name), city = S(x.city, 60);
      const hit = (ext && L.salonExt.get(ext)?.[0]) || (pk && L.salonPhone.get(pk)?.[0]) || (L.salonName.get(k) || []).find((s) => !city || !s.city || s.city === city);
      if (hit) { t.dup(`موجود مسبقاً: ${hit.name}`); continue; } const fk = [pk || k + '|' + (city || '')]; if (inFile.has(fk[0])) { t.dup('مكرر داخل الملف'); continue; } inFile.add(fk[0]);
      let lat = num(x.lat, 'خط العرض', t), lng = num(x.lng, 'خط الطول', t); let maps = S(x.maps_url, 1000); const pt = maps && parseMapsUrl(maps); if (lat === null && pt) ({ lat, lng } = pt); if (maps && !/^https?:/i.test(maps)) maps = null;
      if (lat !== null && !validPoint(lat, lng)) { t.warn('الإحداثيات غير صحيحة، ستُترك فارغة'); lat = lng = null; } if (lat === null) t.warn(isMapsUrl(maps || '') ? 'الرابط مختصر، افتح الصالون بعد الاستيراد لتثبيت موقعه' : 'بدون موقع على الخريطة');
      const reg = date(x.registered_on, 'تاريخ التسجيل', t); if (t.r.status === 'error') continue;
      out.salons.push(mkSalon(name, { contact_name: S(x.contact_name, 80), phone, phone_key: pk, city, district: S(x.district, 60), address: S(x.address, 300), maps_url: maps, lat, lng: lat === null ? null : lng, registered_on: reg || ctx.today, assigned_to: findUser(L, x.employee, t.warn), notes: S(x.notes, 2000), external_id: ext }));
    }
  } else if (entity === 'products') {
    const inFile = new Set();
    for (const x of rows) {
      const name = S(x.name, 120), t = report(x, name); if (!name) { t.err('اسم المنتج مفقود'); continue; } const sku = S(x.sku, 60), ext = S(x.external_id, 60), k = nameKey(name);
      const hit = (ext && L.prodExt.get(ext)?.[0]) || (sku && L.prodSku.get(sku)?.[0]) || L.prodName.get(k)?.[0]; if (hit) { t.dup(`موجود مسبقاً: ${hit.name}`); continue; } if (inFile.has(sku || k) || inFile.has(k)) { t.dup('مكرر داخل الملف'); continue; } inFile.add(sku || k); inFile.add(k);
      const price = num(x.price, 'السعر', t); if (price === null) t.warn('بدون سعر، سيُحفظ بسعر 0'); if (price < 0) t.err('السعر سالب'); if (t.r.status === 'error') continue;
      out.products.push({ id: newId('pr_'), sku, name, name_key: k, description: S(x.description, 1000), details: null, price: round2(price || 0), active: 1, external_id: ext, created_at: now, updated_at: now });
    }
  } else if (entity === 'invoices') {
    // one file row may be a whole invoice or one line of it: rows with the same number belong together
    const groups = new Map(); for (const x of rows) { const n = S(x.number, 60); if (!n) { report(x).err('رقم الفاتورة مفقود'); continue; } if (!groups.has(n)) groups.set(n, []); groups.get(n).push(x); }
    const have = new Set((await ctx.db.prepare("SELECT external_number AS n FROM invoices WHERE stage != 'void' AND external_number IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...groups.keys()])).all()).results.map((r) => r.n));
    for (const [number, g] of groups) {
      const x = g[0], t = report(x, `فاتورة ${number}`); t.r.rows = g.length; if (have.has(number)) { t.dup('رقم الفاتورة موجود مسبقاً'); continue; }
      const pick = (k) => g.map((r) => r[k]).find((v) => v !== null && v !== undefined && v !== ''); if (new Set(g.map((r) => nameKey(r.salon)).filter(Boolean)).size > 1) t.err('نفس رقم الفاتورة لأكثر من صالون');
      const salon_id = salonFor(pick('salon'), t), issued = date(pick('issued_on'), 'تاريخ الفاتورة', t, true), due = date(pick('due_on'), 'تاريخ الاستحقاق', t); if (issued && issued > ctx.today) t.err('تاريخ الفاتورة في المستقبل'); const lines = [];
      for (const r of g) {
        const pn = S(r.product, 120), sku = S(r.sku, 60); if (!pn && !sku) continue; const qty = num(r.quantity, 'الكمية', t) ?? 1; let price = num(r.unit_price, 'سعر الوحدة', t); const p = (sku && L.prodSku.get(sku)?.[0]) || (pn && L.prodName.get(nameKey(pn))?.[0]); let pid = p?.id || null;
        if (!(qty > 0)) { t.err(`كمية غير صحيحة: ${pn || sku}`); continue; } if (price === null && g.length === 1) { const tt = parseSheetNumber(r.total); if (typeof tt === 'number') price = round2(tt / qty); } if (price === null) { price = p?.price ?? null; if (price === null) { t.err(`سعر «${pn || sku}» مفقود`); continue; } t.warn(`سعر «${pn || sku}» مأخوذ من قائمة المنتجات`); }
        if (!pid && pn && opts.create_products) { const k = nameKey(pn); if (!newProducts.has(k)) newProducts.set(k, { id: newId('pr_'), sku, name: pn, name_key: k, description: null, details: null, price: round2(price), active: 1, external_id: null, created_at: now, updated_at: now }); pid = newProducts.get(k).id; t.warn(`سيُنشأ منتج جديد: ${pn}`); } else if (!pid) t.warn(`المنتج «${pn || sku}» غير موجود في القائمة، سيُحفظ بالاسم فقط`);
        lines.push({ product_id: pid, name: p?.name || pn || sku, quantity: qty, unit_price: round2(price), line_total: round2(qty * price) });
      }
      const sum = round2(lines.reduce((n, l) => n + l.line_total, 0)), tax = num(pick('tax'), 'الضريبة', t) || 0, disc = num(pick('discount'), 'الخصم', t) || 0; let total = num(pick('total'), 'الإجمالي', t);
      // some exports repeat the invoice total on every line, others put the line total there
      if (g.length > 1 && total !== null && lines.length) { const col = g.map((r) => parseSheetNumber(r.total)).filter((n) => typeof n === 'number'); if (new Set(col).size > 1) total = near(round2(col.reduce((a, b) => a + b, 0)), sum) ? round2(sum + tax - disc) : (t.err('الإجمالي مختلف بين أسطر الفاتورة نفسها'), null); }
      if (total === null && lines.length) total = round2(sum + tax - disc); if (total === null && t.r.status !== 'error') t.err('إجمالي الفاتورة مفقود'); if (total < 0) t.err('إجمالي الفاتورة سالب');
      if (total !== null && lines.length && !near(total, round2(sum + tax - disc)) && !near(total, round2(sum - disc))) t.warn(`مجموع الأصناف ${sum} لا يطابق الإجمالي ${total}، سيُعتمد الإجمالي`);
      const paid = num(pick('paid'), 'المدفوع', t) || 0; if (paid < 0) t.err('المدفوع سالب'); if (total !== null && paid > total + 0.05) t.warn('المدفوع أكبر من إجمالي الفاتورة'); if (t.r.status === 'error') continue;
      const user_id = findUser(L, pick('employee'), t.warn), id = newId('i_'); t.r.amount = total;
      out.invoices.push({ id, number: 0, stage: 'invoice', salon_id, user_id, issued_on: issued, due_on: due || addDays(issued, Number(ctx.settings.default_due_days) || 0), subtotal: lines.length ? sum : round2(total + disc - tax), discount: round2(disc), tax: round2(tax), total: round2(total), paid: 0, notes: S(pick('notes'), 1000), source: 'import', external_number: number, created_by: ctx.user.id, created_at: now, updated_at: now });
      out.invoice_items.push(...lines.map((l) => ({ id: newId('ii_'), invoice_id: id, ...l })));
      if (paid > 0 && opts.paid_as_payment) out.payments.push({ id: newId('p_'), number: 0, salon_id, user_id, invoice_id: id, paid_on: issued, amount: round2(paid), method: 'أخرى', reference: null, notes: `مدفوع مستورد مع الفاتورة ${number}`, source: 'import', created_by: ctx.user.id, created_at: now, updated_at: now });
      out.records.push({ key: number, id });
    }
  } else {
    const keyOf = (x) => (S(x.external_id, 60) ? `id:${S(x.external_id, 60)}` : `row:${[nameKey(x.salon), parseSheetDate(x.paid_on), parseSheetNumber(x.amount), nameKey(x.method), S(x.invoice_number, 60), S(x.reference, 60), Number(x._occ) || 0].join('|')}`);
    const have = await seen(rows.map(keyOf)), inFile = new Set(); const nums = [...new Set(rows.map((x) => S(x.invoice_number, 60)).filter(Boolean))];
    const inv = (await ctx.db.prepare("SELECT id, external_number, salon_id FROM invoices WHERE stage = 'invoice' AND external_number IN (SELECT value FROM json_each(?))").bind(JSON.stringify(nums)).all()).results;
    for (const x of rows) {
      const t = report(x, S(x.salon, 120)), key = keyOf(x); const no = S(x.invoice_number, 60), i = no && inv.find((r) => r.external_number === no); if (no && !i) t.warn(`الفاتورة ${no} غير موجودة، سيُوزع المبلغ على أقدم الفواتير`);
      const salon_id = salonFor(x.salon, t), paid = date(x.paid_on, 'تاريخ التحصيل', t, true), amount = num(x.amount, 'المبلغ', t); if (paid && paid > ctx.today) t.err('تاريخ التحصيل في المستقبل'); if (amount !== null && !(amount > 0)) t.err('المبلغ يجب أن يكون أكبر من صفر'); if (amount === null && t.r.status !== 'error') t.err('المبلغ مفقود'); if (i && salon_id && i.salon_id !== salon_id) t.err(`الفاتورة ${no} تخص صالوناً آخر`); if (t.r.status === 'error') continue;
      if (have.has(key)) { t.dup('سبق استيراده'); continue; } if (inFile.has(key)) { t.dup('مكرر داخل الملف'); continue; } inFile.add(key); const m = S(x.method, 40), method = PAY_METHODS.find((p) => nameKey(p) === nameKey(m)) || guessMethod(m), id = newId('p_'); t.r.amount = amount;
      out.payments.push({ id, number: 0, salon_id, user_id: findUser(L, x.employee, t.warn), invoice_id: i?.id || null, paid_on: paid, amount: round2(amount), method, reference: S(x.reference, 100), notes: S(x.notes, 1000), source: 'import', created_by: ctx.user.id, created_at: now, updated_at: now }); out.records.push({ key, id });
    }
  }

  const write = async () => {
    const used = new Set([...out.invoices, ...out.payments].map((r) => r.salon_id)); const salons = [...out.salons, ...[...newSalons.values()].filter((s) => used.has(s.id))]; const usedP = new Set(out.invoice_items.map((r) => r.product_id)), products = [...out.products, ...[...newProducts.values()].filter((p) => usedP.has(p.id))];
    if (salons.length) { let n = await nextNumber(ctx, 'salon', salons.length); for (const s of salons) s.number = n++; } if (out.invoices.length) { let n = await nextNumber(ctx, 'invoice', out.invoices.length); for (const s of out.invoices) s.number = n++; } if (out.payments.length) { let n = await nextNumber(ctx, 'payment', out.payments.length); for (const s of out.payments) s.number = n++; }
    const main = { salons: out.salons, products: out.products, invoices: out.invoices, payments: out.payments }[entity]; const records = out.records.length ? out.records : main.map((m) => ({ key: m.id, id: m.id })); const skipped = results.filter((r) => r.status !== 'new').length; if (!main.length) { await ctx.db.prepare('UPDATE import_batches SET skipped_count = skipped_count + ? WHERE id = ?').bind(skipped, batchId).run(); return { created: 0, skipped }; }
    await ctx.db.batch([
      ...bulkInsert(ctx.db, 'salons', salons), ...bulkInsert(ctx.db, 'products', products), ...bulkInsert(ctx.db, 'invoices', out.invoices), ...bulkInsert(ctx.db, 'invoice_items', out.invoice_items), ...bulkInsert(ctx.db, 'payments', out.payments), ...bulkInsert(ctx.db, 'imported_records', records.map((r) => ({ source: 'file', entity, external_key: r.key, record_id: r.id, batch_id: batchId, created_at: now }))),
      ctx.db.prepare('UPDATE import_batches SET created_count = created_count + ?, skipped_count = skipped_count + ? WHERE id = ?').bind(main.length, skipped, batchId), auditStmt(ctx, `استيراد ${IMPORT_LABELS[entity]}`, { entity: 'import', entity_id: batchId, after: { created: main.length, skipped, new_salons: salons.length - out.salons.length || undefined } }),
    ]);
    if (used.size) await rebuildAllocations(ctx, [...used]); return { created: main.length, skipped };
  };
  return { results, write };
}
export function guessMethod(m) { const s = nameKey(m); if (/نقد|كاش|cash/.test(s)) return 'نقداً'; if (/تحويل|بنك|transfer|bank/.test(s)) return 'تحويل بنكي'; if (/مدي|شبكه|بطاقه|mada|card|pos/.test(s)) return 'مدى / شبكة'; if (/stc/.test(s)) return 'STC Pay'; if (/شيك|cheque|check/.test(s)) return 'شيك'; return 'أخرى'; }
