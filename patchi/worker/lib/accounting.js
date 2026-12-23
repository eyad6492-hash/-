// Zoho Books → Patchi Hair. Lists tell what changed, changed records are read in full, then saved here. Nothing goes back.
// zoho_records remembers every record by its Zoho id, so any step can stop half way and be repeated without duplicates.
import { addDays, nameKey, phoneKey, round2 } from '../../public/js/shared.js';
import { bad, jsonParse, newId, notFound, nowISO } from './util.js';
import { auditStmt, bulkInsert, nextNumber } from './context.js';
import { rebuildAllocations } from './ledger.js';
import { putFile } from './files.js';
import { sha256hex } from './crypto.js';
import { ZohoDown, ZohoGone, ZohoLimit, detail, listPage, openReader } from './zoho.js';

export const ENTITIES = { customers: 'العملاء', products: 'المنتجات', invoices: 'الفواتير', payments: 'المدفوعات' };
const ORDER = Object.keys(ENTITIES), ONE = { customers: 'عميل', products: 'منتج', invoices: 'فاتورة', payments: 'دفعة' };
const IN = '(SELECT value FROM json_each(?))', DAY = 864e5, MAX_ATTEMPTS = 6; const J = JSON.stringify, lower = (s) => (s ? String(s).toLowerCase() : null);

// ---------------- Settings and state ----------------
export async function loadIntegration(ctx) {
  const r = await ctx.db.prepare("SELECT * FROM accounting_integrations WHERE id = 'main' AND provider = 'zoho'").first(); return r ? { ...r, config: jsonParse(r.config_json, {}) } : null;
}
/** Changes only the given keys of the stored state, so a running sync and a settings change never undo each other. */
export const setState = (ctx, patch) => { const k = Object.entries(patch); return ctx.db.prepare(`UPDATE accounting_integrations SET config_json = json_set(config_json, ${k.map(() => '?, json(?)').join(', ')}), updated_at = ? WHERE id = 'main'`).bind(...k.flatMap(([a, v]) => [`$.${a}`, J(v ?? null)]), nowISO()); };
async function lock(ctx, ms = 90e3) { const now = Date.now(); return (await ctx.db.prepare("UPDATE accounting_integrations SET lock_until = ? WHERE id = 'main' AND (lock_until IS NULL OR lock_until < ?)").bind(new Date(now + ms).toISOString(), new Date(now).toISOString()).run()).meta.changes > 0; }
const unlock = (ctx) => ctx.db.prepare("UPDATE accounting_integrations SET lock_until = NULL WHERE id = 'main'").run();

const newRun = (trigger) => ({ id: newId('sy_'), trigger, events: [], counts: {}, errors: [], started: nowISO(), t0: Date.now() });
const count = (run, entity, k) => { (run.counts[entity] ||= { created: 0, updated: 0, unchanged: 0 })[k]++; };
const event = (run, e) => { run.events.push({ id: newId('se_'), run_id: run.id, entity: e.entity, zoho_id: e.zoho_id || null, local_id: e.local_id || null, action: e.action, status: e.status || 'ok', label: e.label ? String(e.label).slice(0, 200) : null, message: e.message || null, attempts: e.attempts || 0, created_at: nowISO() }); if (e.status === 'error') run.errors.push(`${ONE[e.entity] || 'الاتصال'} ${e.label || e.zoho_id || ''}: ${e.message}`); };
async function flushEvents(ctx, run) { const l = run.events.splice(0); run.logged = (run.logged || 0) + l.length; if (l.length) await ctx.db.batch(bulkInsert(ctx.db, 'sync_events', l)); }

// ---------------- Matching customers with salons ----------------
const NOISE = new Set(['شركه', 'موسسه', 'مؤسسه', 'صالون', 'صالونات', 'مشغل', 'محل', 'مركز', 'للحلاقه', 'الحلاقه', 'حلاقه', 'الرجاليه', 'رجاليه', 'الرجالي', 'رجالي', 'للتجاره', 'التجاريه', 'المحدوده', 'محدوده', 'شخص', 'واحد', 'ذات', 'مسووليه', 'مسؤوليه', 'للتجميل', 'نسائي', 'النسائي']);
export const looseKey = (s) => nameKey(s).split(' ').filter((w) => !NOISE.has(w)).join('');
/** Which salon of ours is this Zoho customer? One clear answer links it; any doubt goes to a person. */
export function matchCustomer(d, salons) {
  const free = salons.filter((s) => !s.customer_id && !s.deleted_at); const own = free.find((s) => s.external_id && s.external_id === d.id); if (own) return { kind: 'link', salon: own, candidates: [own] };
  const pk = phoneKey(d.phone), names = [nameKey(d.name), nameKey(d.company_name)].filter(Boolean), loose = [looseKey(d.name), looseKey(d.company_name)].filter((x) => x.length >= 4);
  const strong = free.filter((s) => (pk && s.phone_key === pk) || (d.tax_no && s.tax_no === d.tax_no) || (d.email && lower(s.email) === lower(d.email))), named = free.filter((s) => names.includes(s.name_key) || (s.company_name && names.includes(nameKey(s.company_name)))); const all = [...new Set([...strong, ...named])];
  if (all.length === 1) { const s = all[0]; if (strong.length || !pk || !s.phone_key) return { kind: 'link', salon: s, candidates: all }; return { kind: 'review', candidates: all, why: `الاسم مطابق لصالون «${s.name}» ورقم الجوال مختلف` }; }
  if (all.length > 1) { const both = strong.filter((s) => named.includes(s)); if (both.length === 1 && strong.length === 1) return { kind: 'link', salon: both[0], candidates: all }; return { kind: 'review', candidates: all, why: `أكثر من صالون محتمل (${all.length})` }; }
  const near = free.filter((s) => loose.includes(looseKey(s.name)) || (s.company_name && loose.includes(looseKey(s.company_name)))); if (near.length) return { kind: 'review', candidates: near, why: `اسم قريب من صالون «${near[0].name}»` }; return { kind: 'create', candidates: [] };
}
/** Which branch an invoice names in its reference, address or location. The longest matching name wins; a tie is no answer. */
function branchOf(hint, own) {
  const h = nameKey(hint || ''), l = looseKey(hint || ''); if (!h) return null; const best = (score) => { const r = own.map((s) => [score(s), s]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]); return r.length && r[0][0] !== r[1]?.[0] ? r[0][1] : null; };
  return best((s) => (h.includes(s.name_key) ? s.name_key.length : 0)) || best((s) => { const k = looseKey(s.name); return k.length >= 4 && l.includes(k) ? k.length : 0; }) || best((s) => (s.district && h.includes(nameKey(s.district)) ? 1 : 0));
}
const SALON_COLS = 'id, name, name_key, phone, phone_key, contact_name, email, tax_no, company_name, city, district, address, external_id, customer_id, customer_main, from_zoho, assigned_to, status, deleted_at';

// ---------------- Saving (from what was already read; no request to Zoho) ----------------
const update = (db, table, id, p) => db.prepare(`UPDATE ${table} SET ${Object.keys(p).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(p).map((v) => v ?? null), nowISO(), id);
const SHARED = ['company_name', 'tax_no'], MAIN = ['name', 'contact_name', 'phone', 'email', 'city', 'district', 'address', ...SHARED];
/** Zoho fills what is empty here and moves what was last written by Zoho. What the team typed over it stays. */
function salonPatch(s, d, prev, main) {
  const p = {}; for (const f of main ? MAIN : SHARED) { const v = d[f] ?? null, cur = s[f] ?? null; if (!v || v === cur || (f === 'name' && !s.from_zoho)) continue; if (!cur || (prev && cur === prev[f])) p[f] = v; }
  if (p.name) p.name_key = nameKey(p.name); if (p.phone) p.phone_key = phoneKey(p.phone); if (main && s.from_zoho && prev && prev.status !== d.status) { if (d.status === 'inactive' && s.status === 'active') p.status = 'inactive'; if (d.status === 'active' && s.status === 'inactive') p.status = 'active'; } return p;
}
const salonRow = (ctx, d, number, extra = {}) => { const now = nowISO(); return { id: newId('s_'), number, name: d.name, name_key: nameKey(d.name), contact_name: d.contact_name, phone: d.phone, phone_key: phoneKey(d.phone), email: d.email, tax_no: d.tax_no, company_name: d.company_name, city: d.city, district: d.district, address: d.address, registered_on: ctx.today, status: d.status === 'inactive' ? 'inactive' : 'active', customer_id: d.id, customer_main: 1, from_zoho: 1, created_at: now, updated_at: now, ...extra }; };
const release = (db, ids, all = false) => db.prepare(`UPDATE zoho_records SET status = 'ready' WHERE entity IN ('invoices','payments') AND data_json IS NOT NULL AND customer_id IN ${IN} AND status ${all ? "IN ('waiting','review','done')" : "= 'waiting'"}`).bind(J(ids));

const SAVE = {
  async customers(ctx, rows) {
    const db = ctx.db, now = nowISO(), [sal, cus] = await db.batch([db.prepare(`SELECT ${SALON_COLS} FROM salons`), db.prepare(`SELECT * FROM customers WHERE id IN ${IN}`).bind(J(rows.map((r) => r.zoho_id)))]); const out = [], stmts = [], ins = [], freed = [];
    for (const r of rows) {
      const d = r.data, prev = cus.results.find((x) => x.id === d.id) || null; const c = { name: d.name, name_key: nameKey(d.name), company_name: d.company_name, type: d.type, contact_name: d.contact_name, phone: d.phone, phone_key: phoneKey(d.phone), email: d.email, tax_no: d.tax_no, city: d.city, district: d.district, address: d.address, category: d.category, status: d.status, notes: d.notes, receivable: d.receivable, branches_json: J(d.branches || []) };
      const diff = prev ? Object.keys(c).filter((k) => (prev[k] ?? null) !== (c[k] ?? null)) : []; if (!prev) stmts.push(...bulkInsert(db, 'customers', [{ id: d.id, ...c, created_at: now, updated_at: now }])); else if (diff.length) stmts.push(update(db, 'customers', d.id, c));
      const mine = sal.results.filter((s) => s.customer_id === d.id), live = mine.filter((s) => !s.deleted_at); const res = { zoho_id: d.id, label: d.name };
      if (live.length) {
        for (const s of live) { const p = salonPatch(s, d, prev, live.length === 1 || !!s.customer_main); if (Object.keys(p).length) { stmts.push(update(db, 'salons', s.id, p)); Object.assign(s, p); diff.push('salon'); } }
        const visible = diff.filter((k) => k !== 'receivable'); if (visible.length && prev) stmts.push(auditStmt(ctx, 'تحديث عميل من Zoho', { entity: 'salon', entity_id: live[0].id, label: d.name, before: Object.fromEntries(visible.map((k) => [k, prev[k]]).filter(([, v]) => v !== undefined)), after: Object.fromEntries(visible.map((k) => [k, c[k]]).filter(([, v]) => v !== undefined)) }));
        out.push({ ...res, status: 'done', local_id: (live.find((s) => s.customer_main) || live[0]).id, action: diff.length ? 'updated' : null }); continue;
      }
      const m = mine.length ? { kind: 'review', why: 'الصالون المرتبط به محذوف من الموقع' } : prev?.hold ? { kind: 'review', why: 'فُك ربطه يدوياً، اختر صالونه' } : matchCustomer(d, sal.results);
      if (m.kind === 'review') { out.push({ ...res, status: 'review', message: m.why, action: 'review', level: 'warn' }); continue; }
      if (m.kind === 'link') { const p = { customer_id: d.id, customer_main: 1, ...salonPatch(m.salon, d, null, true) }; Object.assign(m.salon, p); stmts.push(update(db, 'salons', m.salon.id, p)); out.push({ ...res, status: 'done', local_id: m.salon.id, action: 'linked', message: `رُبط بالصالون الموجود «${m.salon.name}»` }); } else { const row = salonRow(ctx, d, 0); ins.push(row); sal.results.push(row); out.push({ ...res, status: 'done', local_id: row.id, action: 'created' }); }
      freed.push(d.id);
    }
    if (ins.length) { let n = await nextNumber(ctx, 'salon', ins.length); for (const x of ins) x.number = n++; stmts.push(...bulkInsert(db, 'salons', ins)); } if (freed.length) stmts.push(release(db, freed)); return { out, stmts, touched: [] };
  },
  async products(ctx, rows) {
    const db = ctx.db, now = nowISO(), { results } = await db.prepare('SELECT * FROM products').all(); const out = [], stmts = [], ins = [];
    for (const r of rows) {
      const d = r.data, res = { zoho_id: d.id, label: d.name }; if (!d.name) { out.push({ ...res, status: 'failed', message: 'المنتج بدون اسم في Zoho' }); continue; } const nk = nameKey(d.name); let p = results.find((x) => x.external_id === d.id);
      if (!p) { const free = results.filter((x) => !x.external_id), bySku = d.sku && free.find((x) => x.sku === d.sku), byName = free.filter((x) => x.name_key === nk); p = bySku || (byName.length === 1 && (!byName[0].sku || !d.sku) ? byName[0] : null); }
      const f = { external_id: d.id, name: d.name, name_key: nk, price: Math.max(0, round2(d.price || 0)), tax_name: d.tax_name, tax_percent: d.tax_percent, active: d.inactive ? 0 : 1 }; if (d.description) f.description = d.description; if (d.sku && !results.some((x) => x.sku === d.sku && x !== p)) f.sku = d.sku;
      if (p) { const u = Object.fromEntries(Object.entries(f).filter(([k, v]) => (p[k] ?? null) !== (v ?? null))); const keys = Object.keys(u).filter((k) => k !== 'name_key'); if (keys.length) { stmts.push(update(db, 'products', p.id, u)); if (keys.some((k) => ['price', 'name', 'active'].includes(k)) && p.external_id) stmts.push(auditStmt(ctx, 'تحديث منتج من Zoho', { entity: 'product', entity_id: p.id, label: p.name, before: Object.fromEntries(keys.map((k) => [k, p[k]])), after: Object.fromEntries(keys.map((k) => [k, u[k]])) })); } out.push({ ...res, status: 'done', local_id: p.id, action: !p.external_id ? 'linked' : keys.length ? 'updated' : null, message: 'price' in u && p.external_id ? `السعر من ${p.price} إلى ${u.price}` : null }); Object.assign(p, u); continue; }
      p = { id: newId('pr_'), sku: null, description: null, ...f, created_at: now, updated_at: now }; ins.push(p); results.push(p); out.push({ ...res, status: 'done', local_id: p.id, action: 'created' });
    }
    stmts.push(...bulkInsert(db, 'products', ins)); return { out, stmts, touched: [] };
  },
  async invoices(ctx, rows, it) {
    const db = ctx.db, now = nowISO(), ds = rows.map((r) => r.data); const [ex, sal, pro] = await db.batch([
      db.prepare(`SELECT i.*, (SELECT json_group_array(json_array(name, quantity, unit_price, line_total)) FROM (SELECT * FROM invoice_items WHERE invoice_id = i.id ORDER BY rowid)) AS lines FROM invoices i WHERE i.external_id IN ${IN} OR (i.stage != 'void' AND i.external_number IN ${IN})`).bind(J(ds.map((d) => d.id)), J(ds.map((d) => d.number).filter(Boolean))),
      db.prepare(`SELECT ${SALON_COLS} FROM salons WHERE deleted_at IS NULL AND customer_id IN ${IN}`).bind(J(ds.map((d) => d.customer_id).filter(Boolean))), db.prepare('SELECT id, external_id FROM products WHERE external_id IS NOT NULL'),
    ]); const out = [], stmts = [], ins = [], items = [], touched = new Set(), freed = new Set();
    for (const d of ds) {
      const res = { zoho_id: d.id, label: `${d.number || ''} ${d.customer_name || ''}`.trim() }; let e = ex.results.find((x) => x.external_id === d.id); const own = sal.results.filter((s) => s.customer_id === d.customer_id), main = own.find((s) => s.customer_main) || own[0];
      if (!main) { out.push({ ...res, status: 'waiting', message: 'بانتظار ربط العميل بصالون', action: 'waiting', level: 'warn' }); continue; } if (!d.date) { out.push({ ...res, status: 'failed', message: 'تاريخ الفاتورة مفقود' }); continue; }
      const base = it.config.org?.currency; if (d.currency && base && d.currency !== base) { out.push({ ...res, status: 'review', message: `الفاتورة بعملة ${d.currency}، ولا تُجمع مع مبالغ ${base}`, action: 'review', level: 'warn' }); continue; }
      let salon = main, doubt = false;
      if (e?.salon_fixed && own.some((s) => s.id === e.salon_id)) salon = own.find((s) => s.id === e.salon_id); else if (own.length > 1) { const hit = branchOf(d.hint, own); if (hit) salon = hit; else { doubt = true; salon = own.find((s) => s.id === e?.salon_id) || main; } }
      if (!e && d.number) { const same = ex.results.find((x) => !x.external_id && x.external_number === d.number); if (same) { if (own.some((s) => s.id === same.salon_id) && Math.abs(same.total - d.total) < 0.05) { e = same; salon = own.find((s) => s.id === same.salon_id); doubt = false; } else { out.push({ ...res, status: 'review', message: `رقم الفاتورة ${d.number} مسجل في الموقع على عملية أخرى (#${same.number})، صحح رقمها أولاً`, action: 'review', level: 'warn' }); continue; } } }
      const stage = d.status === 'void' ? 'void' : d.status === 'draft' ? 'order' : 'invoice'; const lines = d.lines.map((l) => ({ product_id: pro.results.find((x) => x.external_id === l.product_id)?.id || null, name: l.name, quantity: l.qty, unit_price: l.price, line_total: l.total }));
      const f = { stage, salon_id: salon.id, issued_on: d.date, due_on: d.due || e?.due_on || addDays(d.date, Number(ctx.settings.default_due_days) || 0), subtotal: d.subtotal, discount: d.discount, tax: d.tax, total: Math.max(0, d.total), source: 'accounting', external_id: d.id, external_number: d.number, external_status: d.status, credits: d.credits, currency: d.currency, external_balance: d.balance, void_reason: stage === 'void' ? 'ملغاة في Zoho' : null }; if (d.notes && !e?.notes) f.notes = d.notes;
      const done = { ...res, status: doubt ? 'review' : 'done', message: doubt ? 'للعميل أكثر من صالون، حدد صالون هذه الفاتورة' : null };
      if (e) {
        const keys = Object.keys(f).filter((k) => (e[k] ?? null) !== (f[k] ?? null)), sameLines = e.lines === J(lines.map((l) => [l.name, l.quantity, l.unit_price, l.line_total])) || J(jsonParse(e.lines, [])) === J(lines.map((l) => [l.name, l.quantity, l.unit_price, l.line_total]));
        if (keys.length || !sameLines) {
          stmts.push(update(db, 'invoices', e.id, { ...f, ...(stage === 'invoice' ? {} : { paid: 0 }) })); touched.add(e.salon_id); touched.add(salon.id); const big = keys.filter((k) => ['stage', 'total', 'issued_on', 'due_on', 'salon_id', 'credits', 'external_number', 'tax', 'discount'].includes(k));
          if (!sameLines) { stmts.push(db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').bind(e.id)); items.push(...lines.map((l) => ({ id: newId('ii_'), invoice_id: e.id, ...l }))); } if (big.length || !sameLines) stmts.push(auditStmt(ctx, stage === 'void' && e.stage !== 'void' ? 'إلغاء فاتورة في Zoho' : 'تحديث فاتورة من Zoho', { entity: 'invoice', entity_id: e.id, label: `#${e.number} ${salon.name}`, before: { ...Object.fromEntries(big.map((k) => [k, e[k]])), ...(sameLines ? {} : { items: jsonParse(e.lines, []).map((l) => `${l[0]} × ${l[1]} @ ${l[2]}`) }) }, after: { ...Object.fromEntries(big.map((k) => [k, f[k]])), ...(sameLines ? {} : { items: lines.map((l) => `${l.name} × ${l.quantity} @ ${l.unit_price}`) }) } }));
        }
        out.push({ ...done, local_id: e.id, action: !e.external_id ? 'linked' : stage === 'void' && e.stage !== 'void' ? 'voided' : keys.length || !sameLines ? 'updated' : null });
      } else { const id = newId('i_'); ins.push({ id, number: 0, notes: null, ...f, user_id: salon.assigned_to, paid: 0, created_at: now, updated_at: now }); items.push(...lines.map((l) => ({ id: newId('ii_'), invoice_id: id, ...l }))); touched.add(salon.id); out.push({ ...done, local_id: id, action: 'created' }); }
      freed.add(d.customer_id);
    }
    if (ins.length) { let n = await nextNumber(ctx, 'invoice', ins.length); for (const x of ins) x.number = n++; } stmts.push(...bulkInsert(db, 'invoices', ins), ...bulkInsert(db, 'invoice_items', items)); if (freed.size) stmts.push(db.prepare(`UPDATE zoho_records SET status = 'ready' WHERE entity = 'payments' AND status = 'waiting' AND customer_id IN ${IN}`).bind(J([...freed]))); return { out, stmts, touched: [...touched] };
  },
  async payments(ctx, rows) {
    const db = ctx.db, now = nowISO(), ds = rows.map((r) => r.data), refs = J([...new Set(ds.flatMap((d) => d.split.map((x) => x[0])))]); const [ex, sal, inv, rec] = await db.batch([
      db.prepare(`SELECT * FROM payments WHERE external_parent IN ${IN}`).bind(J(ds.map((d) => d.id))), db.prepare('SELECT id, customer_id, customer_main, assigned_to FROM salons WHERE customer_id IS NOT NULL AND deleted_at IS NULL'), db.prepare(`SELECT id, salon_id, external_id, stage, external_number FROM invoices WHERE external_id IN ${IN}`).bind(refs), db.prepare(`SELECT zoho_id FROM zoho_records WHERE entity = 'invoices' AND local_id IS NULL AND status != 'gone' AND zoho_id IN ${IN}`).bind(refs),
    ]); const out = [], stmts = [], ins = [], touched = new Set();
    for (const d of ds) {
      const res = { zoho_id: d.id, label: `${d.number || ''} ${d.reference || ''}`.trim() || d.id }, old = ex.results.filter((x) => x.external_parent === d.id); const wait = (message) => out.push({ ...res, status: 'waiting', message, action: 'waiting', level: 'warn' });
      if (!(d.amount > 0)) { for (const p of old.filter((x) => !x.voided)) { stmts.push(update(db, 'payments', p.id, { voided: 1, void_reason: 'أُلغيت أو استُردت في Zoho' })); touched.add(p.salon_id); } out.push({ ...res, status: 'done', local_id: old[0]?.id, action: old.some((x) => !x.voided) ? 'voided' : null }); continue; }
      if (!d.date) { out.push({ ...res, status: 'failed', message: 'تاريخ الدفعة مفقود' }); continue; } if (d.split.some(([z]) => !inv.results.some((i) => i.external_id === z) && rec.results.some((x) => x.zoho_id === z))) { wait('بانتظار حفظ الفاتورة المرتبطة'); continue; }
      const parts = new Map(); const part = (s) => { if (!parts.has(s)) parts.set(s, { amount: 0, split: [] }); return parts.get(s); }; let left = d.amount; for (const [z, a] of d.split) { const i = inv.results.find((x) => x.external_id === z); if (!i || i.stage !== 'invoice') continue; const p = part(i.salon_id); p.amount = round2(p.amount + a); p.split.push([i.id, a]); left = round2(left - a); }
      if (left < -0.01) { out.push({ ...res, status: 'review', message: 'مبلغ الدفعة أقل من المبالغ الموزعة على الفواتير', action: 'review', level: 'warn' }); continue; }
      if (left > 0.004) { const own = sal.results.filter((s) => s.customer_id === d.customer_id), main = own.find((s) => s.customer_main) || own[0]; const to = main?.id || [...parts.keys()][0]; if (!to) { wait('بانتظار ربط العميل بصالون'); continue; } const p = part(to); p.amount = round2(p.amount + left); }
      const spare = [...old], used = new Set(old.map((x) => x.external_id)); let change = null, first = null; const take = (s) => { const i = spare.findIndex((x) => x.salon_id === s); return i < 0 ? null : spare.splice(i, 1)[0]; }; const pairs = [...parts].map(([s, p]) => [s, p, take(s)]);
      for (const [salon_id, p, hit] of pairs) {
        const e = hit || spare.shift() || null; const f = { salon_id, invoice_id: p.split.length === 1 ? p.split[0][0] : null, paid_on: d.date, amount: p.amount, method: d.method, reference: d.reference, source: 'accounting', external_parent: d.id, external_split: J(p.split), voided: 0, void_reason: null };
        if (e) { first ||= e.id; if (Object.entries(f).some(([k, v]) => (e[k] ?? null) !== (v ?? null))) { stmts.push(update(db, 'payments', e.id, f)); touched.add(e.salon_id); touched.add(salon_id); change ||= 'updated'; if (e.amount !== f.amount || e.paid_on !== f.paid_on) stmts.push(auditStmt(ctx, 'تحديث دفعة من Zoho', { entity: 'payment', entity_id: e.id, label: `#${e.number}`, before: { amount: e.amount, paid_on: e.paid_on }, after: { amount: f.amount, paid_on: f.paid_on } })); } continue; }
        const external_id = used.has(d.id) ? `${d.id}/${salon_id}` : d.id; used.add(external_id); const row = { id: newId('p_'), number: 0, ...f, external_id, notes: d.notes, user_id: sal.results.find((s) => s.id === salon_id)?.assigned_to || null, created_at: now, updated_at: now }; ins.push(row); first ||= row.id; touched.add(salon_id); change = old.length ? 'updated' : 'created';
      }
      for (const p of spare.filter((x) => !x.voided)) { stmts.push(update(db, 'payments', p.id, { voided: 1, void_reason: 'أُعيد توزيعها في Zoho' })); touched.add(p.salon_id); change = 'updated'; } out.push({ ...res, status: 'done', local_id: first, action: change });
    }
    if (ins.length) { let n = await nextNumber(ctx, 'payment', ins.length); for (const x of ins) x.number = n++; stmts.push(...bulkInsert(db, 'payments', ins)); } return { out, stmts, touched: [...touched] };
  },
};

/** Saves the records of one kind that are read and waiting. A record that cannot be saved never holds back the others. */
async function saveReady(ctx, run, it, entity, only = null) {
  const { results } = only || await ctx.db.prepare("SELECT * FROM zoho_records WHERE entity = ? AND status = 'ready' AND data_json IS NOT NULL LIMIT 150").bind(entity).all(); if (!results.length) return; const rows = results.map((r) => ({ ...r, data: r.data || JSON.parse(r.data_json) }));
  let r; const write = async () => {
    r = await SAVE[entity](ctx, rows, it); const by = new Map(rows.map((x) => [x.zoho_id, x])); const recs = r.out.map((o) => { const b = by.get(o.zoho_id); return { z: o.zoho_id, l: o.local_id || b.local_id || null, s: o.status, m: o.message && o.status !== 'done' ? o.message : null, a: o.status === 'failed' ? b.attempts + 1 : 0 }; });
    await ctx.db.batch([...r.stmts, ctx.db.prepare("UPDATE zoho_records SET local_id = json_extract(j.value,'$.l'), status = json_extract(j.value,'$.s'), message = json_extract(j.value,'$.m'), attempts = json_extract(j.value,'$.a'), updated_at = ? FROM json_each(?) j WHERE entity = ? AND zoho_id = json_extract(j.value,'$.z')").bind(nowISO(), J(recs), entity)]);
    for (const o of r.out) { const b = by.get(o.zoho_id), repeat = o.action === b.status || (['review', 'waiting'].includes(o.status) && b.message === o.message && !['created', 'updated', 'linked', 'voided'].includes(o.action)); count(run, entity, o.action === 'created' ? 'created' : ['updated', 'linked', 'voided'].includes(o.action) ? 'updated' : 'unchanged'); if (o.status === 'failed') event(run, { ...o, entity, action: 'failed', status: 'error', attempts: b.attempts + 1 }); else if (b.attempts && o.status === 'done') event(run, { ...o, entity, action: 'retried', attempts: b.attempts, message: 'نجحت بعد إعادة المحاولة' }); else if (o.action && !repeat) event(run, { ...o, entity, status: o.level || (o.status === 'review' ? 'warn' : 'ok') }); }
  };
  try { await write(); } catch (e) {
    console.error('zoho save', entity, e.message); if (rows.length > 1) { for (const x of rows.slice(0, 8)) await saveReady(ctx, run, it, entity, { results: [x] }); return; }
    const x = rows[0]; await ctx.db.prepare("UPDATE zoho_records SET status = 'failed', attempts = attempts + 1, message = 'تعذر الحفظ', updated_at = ? WHERE entity = ? AND zoho_id = ?").bind(nowISO(), entity, x.zoho_id).run(); event(run, { entity, zoho_id: x.zoho_id, label: x.data.number || x.data.name, action: 'failed', status: 'error', attempts: x.attempts + 1, message: 'تعذر الحفظ' }); return;
  }
  if (r.touched.length) await rebuildAllocations(ctx, r.touched);
}
/** Deleted in Zoho: kept here and marked, never erased. */
async function markGone(ctx, run, entity, r) {
  const db = ctx.db, id = r.local_id, now = nowISO(), why = 'حُذفت من Zoho'; const st = [db.prepare("UPDATE zoho_records SET status = 'gone', message = ?, attempts = 0, updated_at = ? WHERE entity = ? AND zoho_id = ?").bind(why, now, entity, r.zoho_id)]; let salons = [];
  if (entity === 'customers') st.push(db.prepare("UPDATE customers SET status = 'deleted', updated_at = ? WHERE id = ?").bind(now, r.zoho_id)); if (entity === 'products' && id) st.push(db.prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ?').bind(now, id));
  if (entity === 'invoices' && id) { salons = (await db.prepare('SELECT salon_id FROM invoices WHERE id = ?').bind(id).all()).results; st.push(db.prepare("UPDATE invoices SET stage = 'void', void_reason = ?, paid = 0, credits = 0, external_balance = NULL, updated_at = ? WHERE id = ?").bind(why, now, id), auditStmt(ctx, 'فاتورة حُذفت من Zoho', { entity: 'invoice', entity_id: id, after: { stage: 'void' } })); }
  if (entity === 'payments') { salons = (await db.prepare('SELECT salon_id FROM payments WHERE external_parent = ?').bind(r.zoho_id).all()).results; st.push(db.prepare('UPDATE payments SET voided = 1, void_reason = ?, updated_at = ? WHERE external_parent = ? AND voided = 0').bind(why, now, r.zoho_id)); }
  await db.batch(st); if (salons.length) await rebuildAllocations(ctx, salons.map((s) => s.salon_id)); event(run, { entity, zoho_id: r.zoho_id, local_id: id, action: 'gone', message: `${why} وبقي سجلها هنا` });
}

// ---------------- Reading from Zoho ----------------
async function noteList(ctx, entity, rows, round) {
  if (!rows.length) return; const v = rows.map((r) => [r.id, r.customer_id, r.sig, r.data ? J(r.data) : null, r.data ? 'ready' : 'queued']);
  await ctx.db.prepare(`INSERT INTO zoho_records (entity, zoho_id, customer_id, sig, data_json, status, seen, updated_at) SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]'), ?2, ?3 FROM json_each(?4) WHERE true
    ON CONFLICT(entity, zoho_id) DO UPDATE SET seen = COALESCE(excluded.seen, seen), customer_id = COALESCE(excluded.customer_id, customer_id), status = CASE WHEN sig IS NOT excluded.sig OR status = 'gone' THEN excluded.status ELSE status END, attempts = CASE WHEN sig IS NOT excluded.sig THEN 0 ELSE attempts END, data_json = COALESCE(excluded.data_json, data_json), sig = excluded.sig`).bind(entity, round, nowISO(), J(v)).run();
}
/** Walks the lists. Where it stops is stored, so the next run goes on from the same page. */
async function readLists(ctx, run, reader, it, entities, full) {
  const c = it.config; let cur = c.cursor && J(c.cursor.entities) === J(entities) ? c.cursor : { entities, i: 0, page: 1, round: newId('r_'), started: nowISO(), full };
  for (; cur.i < entities.length; cur = { ...cur, i: cur.i + 1, page: 1 }) {
    const entity = entities[cur.i], whole = cur.full || !c.last_full?.[entity] || Date.parse(c.last_full[entity]) < Date.now() - DAY; let since = entity === 'invoices' && !whole && c.since?.invoices ? new Date(Date.parse(c.since.invoices) - 10 * 60e3).toISOString() : null; count(run, entity, 'unchanged'); run.counts[entity].unchanged--;
    try {
      for (;;) { let l; try { l = await listPage(reader, entity, cur.page, since); } catch (e) { if (!since || e instanceof ZohoLimit || e instanceof ZohoDown) throw e; since = null; l = await listPage(reader, entity, cur.page); } await noteList(ctx, entity, l.rows, since ? null : cur.round); run.listed = (run.listed || 0) + l.rows.length; if (!l.more) break; cur = { ...cur, page: cur.page + 1 }; }
      if (!since) for (const r of (await ctx.db.prepare("SELECT zoho_id, local_id FROM zoho_records WHERE entity = ? AND seen IS NOT NULL AND seen != ? AND status != 'gone' LIMIT 4").bind(entity, cur.round).all()).results) { try { await detail(reader, entity, r.zoho_id); await ctx.db.prepare('UPDATE zoho_records SET seen = ? WHERE entity = ? AND zoho_id = ?').bind(cur.round, entity, r.zoho_id).run(); } catch (e) { if (e instanceof ZohoGone) await markGone(ctx, run, entity, r); else throw e; } }
      await setState(ctx, { [`since.${entity}`]: cur.started, ...(since ? {} : { [`last_full.${entity}`]: cur.started }) }).run();
    } catch (e) { if (e instanceof ZohoLimit || e instanceof ZohoDown) { await setState(ctx, { cursor: cur }).run(); throw e; } event(run, { entity, action: 'failed', status: 'error', label: 'القائمة', message: e.message }); }
  }
  await setState(ctx, { cursor: null }).run();
}
/** Reads the full record of everything that changed, a few at a time, and saves as it goes. */
async function readChanged(ctx, run, reader, it) {
  for (const entity of ORDER) {
    await saveReady(ctx, run, it, entity); const room = Math.floor(reader.left / (entity === 'customers' ? 2 : 1)); if (room < 1 || Date.now() - run.t0 > 22e3) continue;
    const { results: q } = await ctx.db.prepare("SELECT zoho_id, local_id, attempts, sig FROM zoho_records WHERE entity = ? AND status = 'queued' ORDER BY attempts, zoho_id LIMIT ?").bind(entity, Math.min(60, room)).all(); if (!q.length) continue; const got = [], failed = []; let stop = null;
    await Promise.all(Array.from({ length: 4 }, async () => { for (let r; !stop && (r = q.shift());) { try { got.push([r.zoho_id, J(await detail(reader, entity, r.zoho_id)), r.sig]); } catch (e) { if (e instanceof ZohoLimit || e instanceof ZohoDown) stop = e; else if (e instanceof ZohoGone) failed.push([r, null]); else failed.push([r, e.message]); } } }));
    const st = []; // if the list saw a newer version meanwhile, the record stays queued
    if (got.length) st.push(ctx.db.prepare("UPDATE zoho_records SET data_json = json_extract(j.value,'$[1]'), customer_id = COALESCE(json_extract(json_extract(j.value,'$[1]'),'$.customer_id'), customer_id), status = CASE WHEN sig IS json_extract(j.value,'$[2]') THEN 'ready' ELSE 'queued' END, updated_at = ? FROM json_each(?) j WHERE entity = ? AND zoho_id = json_extract(j.value,'$[0]')").bind(nowISO(), J(got), entity));
    for (const [r, m] of failed.filter((x) => x[1])) { st.push(ctx.db.prepare("UPDATE zoho_records SET status = 'failed', attempts = attempts + 1, message = ?, updated_at = ? WHERE entity = ? AND zoho_id = ?").bind(m, nowISO(), entity, r.zoho_id)); event(run, { entity, zoho_id: r.zoho_id, local_id: r.local_id, action: 'failed', status: 'error', attempts: r.attempts + 1, message: m }); }
    if (st.length) await ctx.db.batch(st); for (const [r] of failed.filter((x) => !x[1])) await markGone(ctx, run, entity, r); if (got.length) await saveReady(ctx, run, it, entity); if (stop) throw stop;
  }
}
async function readImages(ctx, run, reader) {
  const { results } = await ctx.db.prepare("SELECT p.id, p.name, r.zoho_id, json_extract(r.data_json,'$.image') AS img FROM zoho_records r JOIN products p ON p.id = r.local_id WHERE r.entity = 'products' AND r.status = 'done' AND img IS NOT NULL AND p.external_image IS NOT img AND (p.image_file_id IS NULL OR p.external_image IS NOT NULL) LIMIT ?").bind(Math.max(0, Math.min(3, reader.left))).all();
  for (const p of results) { let f = null; try { const b = await reader.image(p.zoho_id); if (b) f = await putFile({ ...ctx, user: null }, { kind: 'product', bytes: b }); } catch (e) { if (e instanceof ZohoLimit || e instanceof ZohoDown) throw e; } await ctx.db.batch([f ? ctx.db.prepare('UPDATE products SET image_file_id = ?, external_image = ? WHERE id = ?').bind(f.id, p.img, p.id) : ctx.db.prepare('UPDATE products SET external_image = ? WHERE id = ?').bind(p.img, p.id), ...(f ? [ctx.db.prepare('UPDATE files SET attached = 1 WHERE id = ?').bind(f.id)] : [])]); event(run, { entity: 'products', zoho_id: p.zoho_id, local_id: p.id, label: p.name, action: 'image', status: f ? 'ok' : 'warn', message: f ? 'نُسخت صورة المنتج' : 'صورة المنتج غير متاحة عبر Zoho' }); }
}
const pendingCount = async (ctx) => (await ctx.db.prepare("SELECT COUNT(*) AS n FROM zoho_records WHERE status IN ('queued','ready')").first()).n;

/** One round. lists: look for changes; without it only what is already known to have changed is read. */
export async function runSync(ctx, { trigger = 'manual', entities = ORDER, lists = true, budget = 38 } = {}) {
  const it = await loadIntegration(ctx); if (!it?.config.org) throw bad('اربط حساب Zoho واختر المؤسسة أولاً'); entities = ORDER.filter((e) => entities.includes(e)); if (!entities.length) throw bad('نوع البيانات غير معروف'); if (!(await lock(ctx))) throw bad('توجد مزامنة تعمل الآن، انتظر قليلاً');
  const run = newRun(trigger); let limit = false, down = null, more = false;
  try {
    try {
      const reader = await openReader(ctx, it.config.org.id, budget); run.reader = reader; await ctx.db.prepare("UPDATE zoho_records SET status = CASE WHEN data_json IS NOT NULL AND message = 'تعذر الحفظ' THEN 'ready' ELSE 'queued' END WHERE status = 'failed' AND attempts < ?").bind(MAX_ATTEMPTS).run();
      if (lists || it.config.cursor) await readLists(ctx, run, reader, it, lists ? entities : it.config.cursor.entities, trigger === 'manual'); await readChanged(ctx, run, reader, it); if (reader.left > 2) await readImages(ctx, run, reader);
    } catch (e) { if (e instanceof ZohoLimit) limit = e.message === 'rate' ? 'rate' : true; else { down = e; event(run, { entity: 'connection', action: 'connection', status: 'error', message: e.message }); if (!(e instanceof ZohoDown) && !e.status) console.error('sync', e.message); } }
    const ok = !down, now = nowISO(), left = await pendingCount(ctx), cursor = !!(await loadIntegration(ctx)).config.cursor; more = ok && (left > 0 || cursor); const status = down ? 'error' : run.errors.length || more ? 'partial' : 'ok'; await flushEvents(ctx, run); const st = [ctx.db.prepare("UPDATE accounting_integrations SET status = ?, last_error = ?, last_sync_at = CASE WHEN ? THEN ? ELSE last_sync_at END, updated_at = ? WHERE id = 'main'").bind(ok ? 'connected' : 'error', down?.message || null, ok && lists && !cursor ? 1 : 0, now, now), setState(ctx, { last_try: now })];
    if (trigger === 'manual' || run.logged) st.push(...bulkInsert(ctx.db, 'sync_logs', [{ id: run.id, trigger, status, counts_json: J(run.counts), errors_json: J(run.errors.slice(0, 50)), started_by: ctx.user?.full_name || (trigger === 'hook' ? 'إشعار من Zoho' : 'تلقائي'), started_at: run.started, finished_at: now }]));
    if (trigger === 'manual' && !run.quiet) st.push(auditStmt(ctx, 'مزامنة من Zoho', { entity: 'sync', entity_id: run.id, after: { status, counts: run.counts } })); await ctx.db.batch(st); return { status, counts: run.counts, errors: run.errors.slice(0, 50), more, pending: left, wait: limit === 'rate' ? 60 : more ? 20 : 0, calls: run.reader?.used || 0 };
  } finally { await unlock(ctx); }
}

/** Reads the lists and says what a synchronisation would do. Saves nothing. */
export async function preview(ctx) {
  const it = await loadIntegration(ctx); if (!it?.config.org) throw bad('اربط حساب Zoho واختر المؤسسة أولاً'); const reader = await openReader(ctx, it.config.org.id, 16), out = {}; const [sal, rec, pro] = await ctx.db.batch([ctx.db.prepare(`SELECT ${SALON_COLS} FROM salons`), ctx.db.prepare("SELECT entity, COUNT(*) AS n FROM zoho_records WHERE status = 'done' GROUP BY entity"), ctx.db.prepare('SELECT COUNT(*) AS n FROM products')]);
  for (const entity of ORDER) { const raw = []; let more = true; for (let p = 1; more && p <= 4; p++) { const l = await listPage(reader, entity, p); raw.push(...l.raw); ({ more } = l); } const sum = (k) => round2(raw.reduce((n, x) => n + (Number(x[k]) || 0), 0)), live = raw.filter((x) => !['void', 'draft'].includes(x.status)); out[entity] = { count: raw.length, more, saved: rec.results.find((r) => r.entity === entity)?.n || 0 };
    if (entity === 'customers') { const m = { link: 0, create: 0, review: 0, linked: 0 }; for (const x of raw) { const id = String(x.contact_id); if (sal.results.some((s) => s.customer_id === id)) { m.linked++; continue; } m[matchCustomer({ id, name: x.contact_name, company_name: x.company_name, phone: x.mobile || x.phone, email: x.email }, sal.results).kind]++; } Object.assign(out[entity], m, { companies: raw.filter((x) => x.company_name).length, receivable: sum('outstanding_receivable_amount'), sample: raw.slice(0, 5).map((x) => x.contact_name) }); }
    if (entity === 'invoices') Object.assign(out[entity], { total: round2(live.reduce((n, x) => n + Number(x.total || 0), 0)), open: round2(live.reduce((n, x) => n + Number(x.balance || 0), 0)), draft: raw.filter((x) => x.status === 'draft').length, void: raw.filter((x) => x.status === 'void').length }); if (entity === 'payments') out[entity].total = sum('amount'); if (entity === 'products') out[entity].inactive = raw.filter((x) => x.status === 'inactive').length; }
  await ctx.db.prepare("UPDATE accounting_integrations SET status = 'connected', last_error = NULL WHERE id = 'main'").run(); return { ...out, calls: reader.used, local: { salons: sal.results.filter((s) => !s.deleted_at).length, products: pro.results[0].n } };
}

// ---------------- Notices from Zoho (webhooks) ----------------
const HOOK = { payment: 'payments', customer_payment: 'payments', customerpayment: 'payments', invoice: 'invoices', contact: 'customers', customer: 'customers', item: 'products' }, HOOK_ID = { payments: 'payment_id', invoices: 'invoice_id', customers: 'contact_id', products: 'item_id' };
/** A notice only says which record to read again. Its figures are never trusted or saved. */
export function readNotice(text) {
  const q = (s) => String(s || '').replace(/("\w*_id"\s*:\s*)(\d+)/g, '$1"$2"'); let b = jsonParse(q(text), null); if (!b && text.includes('=')) { const f = new URLSearchParams(text); b = jsonParse(q(f.get('JSONString') || ''), null) || Object.fromEntries(f); } if (!b || typeof b !== 'object') return []; const out = []; const add = (e, v) => { if (/^\d{1,30}$/.test(String(v || '')) && !out.some((x) => x[0] === e && x[1] === String(v))) out.push([e, String(v)]); };
  for (const [k, e] of Object.entries(HOOK)) if (b[k] && typeof b[k] === 'object') { add(e, b[k][HOOK_ID[e]] || (e === 'customers' && b[k].customer_id)); if (e === 'payments') for (const i of b[k].invoices || []) add('invoices', i?.invoice_id); }
  if (!out.length) for (const e of ['payments', 'invoices', 'products', 'customers']) if (b[HOOK_ID[e]]) { add(e, b[HOOK_ID[e]]); break; } return out.slice(0, 30);
}
export async function receiveNotice(ctx, token, text) {
  const it = await loadIntegration(ctx); if (!it?.config.hook_hash || it.config.hook_hash !== (await sha256hex(String(token)))) throw notFound('غير موجود'); const list = readNotice(text); await setState(ctx, { hook_last: nowISO() }).run(); if (!it.auto_minutes || !it.config.org) return { queued: 0 };
  if (list.length) await ctx.db.prepare("INSERT INTO zoho_records (entity, zoho_id, status, updated_at) SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), 'queued', ?1 FROM json_each(?2) WHERE true ON CONFLICT(entity, zoho_id) DO UPDATE SET status = 'queued', attempts = 0, updated_at = excluded.updated_at").bind(nowISO(), J(list)).run();
  // if another round is running it may already have passed this record, so try again shortly after
  ctx.wait((async () => { for (let i = 0; i < 4; i++) { if (list.length && !(await pendingCount(ctx))) return; try { await runSync(ctx, { trigger: 'hook', lists: !list.length, budget: 20 }); return; } catch (e) { if (!e.status) throw e; await new Promise((r) => { setTimeout(r, 5000); }); } } })().catch((e) => console.error('hook', e.message))); return { queued: list.length };
}

// ---------------- Linking by hand (only ever changes records here) ----------------
async function reapply(ctx, customerId) { const it = await loadIntegration(ctx) || { config: {} }, run = newRun('link'); await release(ctx.db, [customerId], true).run(); await saveReady(ctx, run, it, 'invoices'); await saveReady(ctx, run, it, 'payments'); await flushEvents(ctx, run); }
const loadCustomer = async (ctx, id) => { const c = await ctx.db.prepare('SELECT * FROM customers WHERE id = ?').bind(String(id || '')).first(); if (!c) throw notFound('العميل غير موجود في بيانات Zoho المستوردة'); return c; };
const linkedSalons = async (ctx, id) => (await ctx.db.prepare(`SELECT ${SALON_COLS} FROM salons WHERE customer_id = ? AND deleted_at IS NULL ORDER BY customer_main DESC, number`).bind(id).all()).results;
const settle = (ctx, c, salonId) => [ctx.db.prepare('UPDATE customers SET hold = 0 WHERE id = ?').bind(c.id), ctx.db.prepare("UPDATE zoho_records SET status = 'done', message = NULL, local_id = ? WHERE entity = 'customers' AND zoho_id = ? AND status IN ('review','done')").bind(salonId, c.id)];
/** same = this is the salon the import already created for that customer: its records move here and the copy is hidden. */
export async function linkSalon(ctx, salonId, customerId, same = false) {
  const c = await loadCustomer(ctx, customerId), s = await ctx.db.prepare(`SELECT ${SALON_COLS} FROM salons WHERE id = ? AND deleted_at IS NULL`).bind(String(salonId || '')).first(); if (!s) throw notFound('الصالون غير موجود'); if (s.customer_id === c.id) return; if (s.customer_id) throw bad('الصالون مرتبط بعميل آخر، افصله أولاً'); const linked = await linkedSalons(ctx, c.id), copy = same ? linked.find((x) => x.from_zoho) : null; if (same && linked.length && !copy) throw bad('صوالين هذا العميل مضافة يدوياً، اربطه كفرع'); const now = nowISO(), db = ctx.db; const main = !linked.length || !!copy?.customer_main;
  await db.batch([update(db, 'salons', s.id, { ...salonPatch(s, c, null, main), customer_id: c.id, customer_main: main ? 1 : 0 }), ...settle(ctx, c, main ? s.id : linked[0].id), ...(copy ? [...['invoices', 'payments', 'visits', 'salon_followups', 'salon_contacts', 'attachments', 'route_stops'].map((t) => db.prepare(`UPDATE ${t} SET salon_id = ? WHERE salon_id = ?`).bind(s.id, copy.id)), db.prepare('UPDATE salons SET deleted_at = ?, customer_id = NULL, customer_main = 0, updated_at = ? WHERE id = ?').bind(now, now, copy.id)] : []), auditStmt(ctx, 'ربط صالون بعميل Zoho', { entity: 'salon', entity_id: s.id, label: s.name, after: { customer: c.name, zoho_id: c.id, merged_copy: copy?.name } })]);
  await rebuildAllocations(ctx, [s.id]); await reapply(ctx, c.id);
}
export async function unlinkSalon(ctx, salonId) {
  const s = await ctx.db.prepare(`SELECT ${SALON_COLS} FROM salons WHERE id = ?`).bind(String(salonId || '')).first(); if (!s?.customer_id) throw bad('الصالون غير مرتبط'); const rest = (await linkedSalons(ctx, s.customer_id)).filter((x) => x.id !== s.id), db = ctx.db, id = s.customer_id;
  await db.batch([db.prepare('UPDATE salons SET customer_id = NULL, customer_main = 0, updated_at = ? WHERE id = ?').bind(nowISO(), s.id), ...(rest.length ? (s.customer_main ? [db.prepare('UPDATE salons SET customer_main = 1 WHERE id = ?').bind(rest[0].id)] : []) : [db.prepare('UPDATE customers SET hold = 1 WHERE id = ?').bind(id), db.prepare("UPDATE zoho_records SET status = 'review', message = 'فُك ربطه يدوياً، اختر صالونه' WHERE entity = 'customers' AND zoho_id = ?").bind(id)]), auditStmt(ctx, 'فك ربط صالون عن عميل Zoho', { entity: 'salon', entity_id: s.id, label: s.name, before: { zoho_id: id } })]); if (rest.length) await reapply(ctx, id);
}
/** A salon for a customer that was waiting for review, or for one of its extra addresses in Zoho. */
export async function salonForCustomer(ctx, customerId, branch = null) {
  const c = await loadCustomer(ctx, customerId), linked = await linkedSalons(ctx, c.id); let x = {}; if (branch !== null) { const b = jsonParse(c.branches_json, [])[Number(branch)]; if (!b) throw bad('الفرع غير موجود'); const at = b.district || b.city; x = { ...b, name: b.name && nameKey(b.name) !== nameKey(c.name) ? b.name : `${c.name}${at ? ` (${at})` : ` (فرع ${linked.length + 1})`}`, phone: b.phone || c.phone }; if (linked.some((s) => nameKey(s.name) === nameKey(x.name))) throw bad('هذا الفرع مضاف مسبقاً'); } else if (linked.length) throw bad('العميل مرتبط بصالون');
  const row = salonRow(ctx, { ...c, ...x }, await nextNumber(ctx, 'salon'), { customer_main: linked.length ? 0 : 1 }); await ctx.db.batch([...bulkInsert(ctx.db, 'salons', [row]), ...settle(ctx, c, linked[0]?.id || row.id), auditStmt(ctx, 'إضافة صالون من عميل Zoho', { entity: 'salon', entity_id: row.id, label: row.name, after: { zoho_id: c.id } })]); await reapply(ctx, c.id); return row.id;
}
export async function setMainSalon(ctx, salonId) { const s = await ctx.db.prepare('SELECT id, customer_id FROM salons WHERE id = ? AND deleted_at IS NULL').bind(String(salonId || '')).first(); if (!s?.customer_id) throw bad('الصالون غير مرتبط'); await ctx.db.prepare('UPDATE salons SET customer_main = (id = ?) WHERE customer_id = ?').bind(s.id, s.customer_id).run(); await reapply(ctx, s.customer_id); }
/** Files a Zoho invoice under another branch of the same customer. The choice survives later rounds. */
export async function setInvoiceSalon(ctx, invoiceId, salonId) {
  const r = await ctx.db.prepare("SELECT i.id, i.number, i.salon_id, s.name, s.customer_id FROM invoices i JOIN salons s ON s.id = ?1 AND s.deleted_at IS NULL JOIN zoho_records z ON z.entity = 'invoices' AND z.zoho_id = i.external_id AND z.customer_id = s.customer_id WHERE i.id = ?2").bind(String(salonId || ''), String(invoiceId || '')).first(); if (!r) throw bad('الصالون لا يتبع عميل هذه الفاتورة');
  await ctx.db.batch([ctx.db.prepare('UPDATE invoices SET salon_id = ?, salon_fixed = 1, updated_at = ? WHERE id = ?').bind(salonId, nowISO(), r.id), auditStmt(ctx, 'تحديد صالون فاتورة Zoho', { entity: 'invoice', entity_id: r.id, label: `#${r.number} ${r.name}`, before: { salon_id: r.salon_id }, after: { salon_id: salonId } })]); await rebuildAllocations(ctx, [r.salon_id, salonId]); await reapply(ctx, r.customer_id);
}
export const retryFailed = (ctx) => ctx.db.prepare("UPDATE zoho_records SET status = 'queued', attempts = CASE WHEN attempts >= ? THEN 1 ELSE attempts END WHERE status = 'failed'").bind(MAX_ATTEMPTS).run();

// ---------------- The same deal typed here and issued in Zoho ----------------
export async function duplicatePairs(ctx) {
  const [i, p] = await ctx.db.batch([
    ctx.db.prepare("SELECT a.id AS app_id, a.number AS app_number, a.issued_on AS app_on, b.id AS acc_id, b.external_number AS acc_number, b.issued_on AS acc_on, a.total AS amount, s.name AS salon_name FROM invoices a JOIN invoices b ON b.salon_id = a.salon_id AND b.total = a.total AND b.source = 'accounting' AND b.stage = 'invoice' AND ABS(julianday(b.issued_on) - julianday(a.issued_on)) <= 3 JOIN salons s ON s.id = a.salon_id WHERE a.source != 'accounting' AND a.external_id IS NULL AND a.stage = 'invoice' ORDER BY a.issued_on DESC LIMIT 100"),
    ctx.db.prepare("SELECT a.id AS app_id, a.number AS app_number, a.paid_on AS app_on, b.id AS acc_id, COALESCE(b.reference, b.external_parent) AS acc_number, b.paid_on AS acc_on, a.amount, s.name AS salon_name FROM payments a JOIN payments b ON b.salon_id = a.salon_id AND b.amount = a.amount AND b.source = 'accounting' AND b.voided = 0 AND ABS(julianday(b.paid_on) - julianday(a.paid_on)) <= 3 JOIN salons s ON s.id = a.salon_id WHERE a.source != 'accounting' AND a.external_id IS NULL AND a.voided = 0 ORDER BY a.paid_on DESC LIMIT 100"),
  ]); return { invoices: i.results, payments: p.results };
}
/** Joins such a pair: the record made here stays (employee, visit, photos) and takes the Zoho identity and figures. */
export async function mergePair(ctx, kind, appId, accId) {
  const table = kind === 'invoice' ? 'invoices' : 'payments', pair = (await duplicatePairs(ctx))[table].find((x) => x.app_id === appId && x.acc_id === accId); if (!pair) throw bad('السجلان غير متطابقين'); const db = ctx.db, now = nowISO(), note = 'دُمج مع السجل المسجل من الموقع', b = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(accId).first(), zid = kind === 'invoice' ? b.external_id : b.external_parent, rec = await db.prepare('SELECT customer_id FROM zoho_records WHERE entity = ? AND zoho_id = ?').bind(table, zid).first();
  await db.batch([
    ...(kind === 'invoice' ? [db.prepare("UPDATE invoices SET stage = 'void', paid = 0, credits = 0, external_balance = NULL, void_reason = ?, external_id = NULL, external_number = NULL, source = 'import', updated_at = ? WHERE id = ?").bind(note, now, accId), db.prepare('UPDATE payments SET invoice_id = ? WHERE invoice_id = ?').bind(appId, accId), db.prepare("UPDATE invoices SET external_id = ?, external_number = ?, source = 'accounting', updated_at = ? WHERE id = ?").bind(b.external_id, b.external_number, now, appId)]
      : [db.prepare("UPDATE payments SET voided = 1, void_reason = ?, external_id = NULL, external_parent = NULL, source = 'import', updated_at = ? WHERE id = ?").bind(note, now, accId), db.prepare("UPDATE payments SET external_id = ?, external_parent = ?, external_split = ?, source = 'accounting', invoice_id = ?, updated_at = ? WHERE id = ?").bind(b.external_id, b.external_parent, b.external_split, b.invoice_id, now, appId)]),
    db.prepare('UPDATE zoho_records SET local_id = ? WHERE entity = ? AND zoho_id = ?').bind(appId, table, zid), auditStmt(ctx, kind === 'invoice' ? 'دمج فاتورة مكررة' : 'دمج تحصيل مكرر', { entity: kind, entity_id: appId, label: `#${pair.app_number} ${pair.salon_name}`, after: { zoho_id: zid } }),
  ]); await rebuildAllocations(ctx, [b.salon_id]); if (rec?.customer_id) await reapply(ctx, rec.customer_id);
}

// ---------------- What the integration page shows ----------------
export async function overview(ctx) {
  const c = await ctx.db.batch([
    ctx.db.prepare("SELECT (SELECT COUNT(*) FROM customers WHERE status != 'deleted') AS customers, (SELECT COUNT(*) FROM customers WHERE status != 'deleted' AND type = 'business') AS companies, (SELECT COUNT(*) FROM products WHERE external_id IS NOT NULL) AS products, (SELECT COUNT(*) FROM invoices WHERE external_id IS NOT NULL) AS invoices, (SELECT COUNT(DISTINCT external_parent) FROM payments WHERE external_parent IS NOT NULL AND voided = 0) AS payments, (SELECT COUNT(*) FROM salons WHERE customer_id IS NULL AND deleted_at IS NULL) AS unlinked"),
    ctx.db.prepare('SELECT status, COUNT(*) AS n FROM zoho_records GROUP BY status'),
    // our own figures against what Zoho says is left on each invoice
    ctx.db.prepare("SELECT COUNT(*) AS n, COALESCE(ROUND(SUM(total),2),0) AS total, COALESCE(ROUND(SUM(total - paid),2),0) AS ours, COALESCE(ROUND(SUM(external_balance),2),0) AS zoho, SUM(ABS((total - paid) - external_balance) > 0.01) AS off FROM invoices WHERE source = 'accounting' AND stage = 'invoice'"),
    ctx.db.prepare('SELECT * FROM sync_logs ORDER BY started_at DESC LIMIT 15'),
  ]); const by = Object.fromEntries(c[1].results.map((r) => [r.status, r.n])); return { counts: c[0].results[0], review: by.review || 0, failed: by.failed || 0, waiting: by.waiting || 0, pending: (by.queued || 0) + (by.ready || 0), check: c[2].results[0], runs: c[3].results.map((l) => ({ id: l.id, trigger: l.trigger, status: l.status, started_by: l.started_by, started_at: l.started_at, counts: jsonParse(l.counts_json, {}), errors: jsonParse(l.errors_json, []) })) };
}
export async function reviewList(ctx) {
  const [z, sal, mism, multi] = await ctx.db.batch([ctx.db.prepare("SELECT entity, zoho_id, local_id, customer_id, status, message, attempts, data_json FROM zoho_records WHERE status IN ('review','failed','waiting') ORDER BY status, entity LIMIT 300"), ctx.db.prepare(`SELECT ${SALON_COLS} FROM salons WHERE deleted_at IS NULL`), ctx.db.prepare("SELECT i.id, i.number, i.external_number, s.name AS salon_name, ROUND(i.total - i.paid,2) AS ours, i.external_balance AS zoho FROM invoices i JOIN salons s ON s.id = i.salon_id WHERE i.source = 'accounting' AND i.stage = 'invoice' AND ABS((i.total - i.paid) - i.external_balance) > 0.01 LIMIT 50"), ctx.db.prepare("SELECT s.id, s.number, s.name, s.city, s.phone FROM salons s WHERE s.customer_id IS NULL AND s.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 200")]);
  const free = sal.results, lite = (s) => ({ id: s.id, name: s.name, city: s.city, phone: s.phone }); const out = { customers: [], invoices: [], failed: [], waiting: 0 };
  for (const r of z.results) { const d = jsonParse(r.data_json, {}); if (r.status === 'waiting') out.waiting++; else if (r.status === 'failed') out.failed.push({ entity: r.entity, zoho_id: r.zoho_id, label: d.number || d.name || null, message: r.message, attempts: r.attempts }); else if (r.entity === 'customers') out.customers.push({ id: r.zoho_id, name: d.name, company_name: d.company_name, phone: d.phone, city: d.city, message: r.message, candidates: matchCustomer(d, free).candidates.map(lite) }); else out.invoices.push({ entity: r.entity, zoho_id: r.zoho_id, local_id: r.local_id, number: d.number, customer: d.customer_name, total: d.total ?? d.amount, date: d.date, message: r.message, salons: r.local_id && r.entity === 'invoices' ? free.filter((s) => s.customer_id === r.customer_id).map(lite) : [] }); }
  return { ...out, mismatches: mism.results, unlinked: multi.results, duplicates: await duplicatePairs(ctx) };
}
