// Notifications, audit log, settings, files, import, accounting, backups and the scheduled jobs.
import { HttpError, bad, forbidden, json, newId, notFound, nowISO, readJson, reqStr, str, dateOrNull, intOrNull, numOrNull, jsonParse } from '../lib/util.js';
import { activeUsers, auditStmt, createContext, isFull, need, needAny, notifyStmts, salonScope, saveSettingStmt } from '../lib/context.js';
import { cleanupOrphans, deleteFile, putFile, readFileBytes, LIMITS } from '../lib/files.js';
import { computeAlerts } from '../lib/stats.js';
import { planImport } from '../lib/importer.js';
import { ENTITIES, linkSalon, loadIntegration, mergePair, overview, preview, receiveNotice, retryFailed, reviewList, runSync, salonForCustomer, setInvoiceSalon, setMainSalon, setState, unlinkSalon } from '../lib/accounting.js';
import { REGIONS, SCOPES, authUrl, connection, disconnect, finishAuth, keysSet, openReader, organizations, redirectUri } from '../lib/zoho.js';
import { randomToken, sha256hex } from '../lib/crypto.js';
import { dailyBackup, dump, listBackups } from '../lib/backup.js';
import { routingProvider } from '../lib/routing.js';
import { IMPORT_FIELDS } from '../../public/js/shared.js';

const clampInt = (v, a, b) => { const n = intOrNull(v); if (n === null || n < a || n > b) throw bad(`قيمة خارج النطاق المسموح (${a} إلى ${b})`); return n; };
export const ALERT_TYPES = { today_plan: 'خطة زيارات اليوم', visit_due: 'موعد زيارة', followup: 'صالون يحتاج متابعة', overdue: 'فاتورة متأخرة', due_soon: 'مبلغ يستحق قريباً', no_visit: 'صالون لم تتم زيارته', no_buy_1: 'لم يشترِ (المدة الأولى)', no_buy_2: 'لم يشترِ (المدة الثانية)', no_buy_3: 'لم يشترِ (المدة الثالثة)', idle_staff: 'موظف لم يسجل زياراته', sales_drop: 'انخفاض المبيعات', collections_drop: 'انخفاض التحصيلات', target_behind: 'هدف متأخر' };
const EDITABLE = {
  company_name: (v) => reqStr(v, 'اسم النشاط', 80), company_phone: (v) => str(v, 30) || '', company_address: (v) => str(v, 200) || '', company_tax_no: (v) => str(v, 40) || '', default_due_days: (v) => clampInt(v, 0, 365), session_hours: (v) => clampInt(v, 1, 72), remember_days: (v) => clampInt(v, 1, 90),
  alert_no_visit_days: (v) => clampInt(v, 1, 365), alert_no_purchase_1: (v) => clampInt(v, 1, 700), alert_no_purchase_2: (v) => clampInt(v, 1, 700), alert_no_purchase_3: (v) => clampInt(v, 1, 700), alert_drop_percent: (v) => clampInt(v, 1, 100), alert_staff_idle_days: (v) => clampInt(v, 1, 60),
  alert_debt_min: (v) => { const n = numOrNull(v); if (n === null || n < 0) throw bad('مبلغ غير صحيح'); return n; }, alerts_off: (v) => (Array.isArray(v) ? v.filter((k) => k in ALERT_TYPES) : []),
};

export const adminRoutes = {
  // ---- Notifications ----
  'GET /api/notifications': async (ctx) => json({ items: (await ctx.db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').bind(ctx.user.id).all()).results }),
  'GET /api/notifications/unread': async (ctx) => json({ unread: (await ctx.db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(ctx.user.id).first()).n }),
  'POST /api/notifications/read': async (ctx) => { const b = await readJson(ctx.req); await ctx.db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL ${b.id ? 'AND id = ?' : ''}`).bind(nowISO(), ctx.user.id, ...(b.id ? [String(b.id)] : [])).run(); return json({ ok: true }); },

  // ---- Audit ----
  'GET /api/audit': async (ctx) => {
    need(ctx, 'audit.view'); const q = ctx.url.searchParams, w = ['1=1'], a = []; const add = (s, ...x) => { w.push(s); a.push(...x); };
    if (q.get('entity')) add('entity = ?', q.get('entity')); if (q.get('entity_id')) add('entity_id = ?', q.get('entity_id')); if (q.get('user_id')) add('user_id = ?', q.get('user_id'));
    if (dateOrNull(q.get('from'))) add("datetime(created_at) >= datetime(?, ?)", q.get('from'), `-${ctx.off} minutes`); if (dateOrNull(q.get('to'))) add("datetime(created_at) < datetime(?, '+1 day', ?)", q.get('to'), `-${ctx.off} minutes`);
    if (q.get('q')) { const l = `%${q.get('q').replace(/[%_]/g, '')}%`; add('(action LIKE ? OR user_name LIKE ? OR label LIKE ?)', l, l, l); } if (q.get('before')) add('created_at < ?', q.get('before'));
    return json({ items: (await ctx.db.prepare(`SELECT * FROM audit_logs WHERE ${w.join(' AND ')} ORDER BY created_at DESC LIMIT 60`).bind(...a).all()).results });
  },

  // ---- Settings ----
  'GET /api/settings': async (ctx) => { need(ctx, 'settings.manage'); return json({ settings: ctx.settings, alert_types: ALERT_TYPES, storage: ctx.env.FILES ? 'r2' : 'd1', routing: routingProvider(ctx.env), backups: await listBackups(ctx.env), can_download: isFull(ctx.user) }); },
  'PUT /api/settings': async (ctx) => {
    need(ctx, 'settings.manage'); const b = await readJson(ctx.req), c = {}; for (const [k, fn] of Object.entries(EDITABLE)) if (k in b) c[k] = fn(b[k]); const s = { ...ctx.settings, ...c };
    if (!(s.alert_no_purchase_1 < s.alert_no_purchase_2 && s.alert_no_purchase_2 < s.alert_no_purchase_3)) throw bad('مدد عدم الشراء يجب أن تكون متصاعدة'); if (!Object.keys(c).length) return json({ ok: true });
    await ctx.db.batch([...Object.entries(c).map(([k, v]) => saveSettingStmt(ctx.env, k, v, ctx.user.id)), auditStmt(ctx, 'تعديل الإعدادات', { entity: 'settings', before: Object.fromEntries(Object.keys(c).map((k) => [k, ctx.settings[k]])), after: c })]); return json({ ok: true });
  },
  'POST /api/backups': async (ctx) => { need(ctx, 'settings.manage'); const r = await dailyBackup(ctx.env, ctx.today); if (!r) throw bad('مخزن الملفات R2 غير مربوط، استخدم التنزيل بدلاً منه'); await auditStmt(ctx, 'نسخة احتياطية', { entity: 'backup', label: r.key, after: { rows: r.rows } }).run(); return json(r); },
  // Contains everything, including password hashes: full-access accounts only
  'GET /api/backups/download': async (ctx) => {
    if (!isFull(ctx.user)) throw forbidden('تنزيل النسخة متاح لصاحب الصلاحية الكاملة فقط'); const date = ctx.url.searchParams.get('date'); await auditStmt(ctx, 'تنزيل نسخة احتياطية', { entity: 'backup', label: date || 'الآن' }).run();
    if (date) { const o = ctx.env.FILES && await ctx.env.FILES.get(`backups/${dateOrNull(date)}.json.gz`); if (!o) throw notFound('النسخة غير موجودة'); return new Response(o.body, { headers: { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="patchi-backup-${date}.json.gz"`, 'cache-control': 'no-store' } }); }
    return new Response(JSON.stringify(await dump(ctx.env)), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="patchi-backup-${ctx.today}.json"`, 'cache-control': 'no-store' } });
  },

  // ---- Files ----
  'POST /api/files': async (ctx) => {
    const kind = ctx.url.searchParams.get('kind'); if (!(kind in LIMITS)) throw bad('نوع ملف غير معروف'); if (kind === 'product') need(ctx, 'products.manage'); else if (kind !== 'avatar') need(ctx, 'photos.upload');
    if (Number(ctx.req.headers.get('content-length') || 0) > LIMITS[kind]) throw new HttpError(413, 'حجم الملف أكبر من المسموح'); const f = await putFile(ctx, { kind, bytes: new Uint8Array(await ctx.req.arrayBuffer()) }); return json({ id: f.id, mime: f.mime, size: f.size });
  },
  'GET /api/files/:id': async (ctx) => {
    const f = await ctx.db.prepare('SELECT f.*, a.salon_id, a.entity FROM files f LEFT JOIN attachments a ON a.file_id = f.id WHERE f.id = ?').bind(ctx.params.id).first(); if (!f) throw notFound('الملف غير موجود');
    if (f.created_by !== ctx.user.id && !['avatar', 'product'].includes(f.kind)) {
      if (!f.salon_id) throw forbidden(); need(ctx, 'photos.view_others'); if (f.entity === 'payment') need(ctx, 'payments.view'); if (f.entity === 'invoice') needAny(ctx, 'invoices.view', 'sales.view');
      const sc = salonScope(ctx, 's'); if (!(await ctx.db.prepare(`SELECT 1 FROM salons s WHERE s.id = ? AND ${sc.sql}`).bind(f.salon_id, ...sc.args).first())) throw forbidden();
    }
    if (ctx.req.headers.get('if-none-match') === `"${f.id}"`) return new Response(null, { status: 304 });
    return new Response(await readFileBytes(ctx, f), { headers: { 'content-type': f.mime, 'content-length': String(f.size), etag: `"${f.id}"`, 'cache-control': 'private, no-cache', 'content-disposition': 'inline', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
  },
  'DELETE /api/files/:id': async (ctx) => { const f = await ctx.db.prepare('SELECT * FROM files WHERE id = ?').bind(ctx.params.id).first(); if (!f) return json({ ok: true }); if (f.created_by !== ctx.user.id || f.attached) throw forbidden('لا يمكن حذف ملف محفوظ في سجل'); await deleteFile(ctx, f); return json({ ok: true }); },

  // ---- Import ----
  'POST /api/import/preview': async (ctx) => { need(ctx, 'import.manage'); const b = await readJson(ctx.req); return json({ results: (await planImport(ctx, String(b.entity), b.rows, b.options || {}, null)).results }); },
  'POST /api/import/batch': async (ctx) => { need(ctx, 'import.manage'); const b = await readJson(ctx.req); if (!(b.entity in IMPORT_FIELDS)) throw bad('نوع البيانات غير معروف'); const id = newId('im_'); await ctx.db.prepare('INSERT INTO import_batches (id, entity, filename, created_by, created_at) VALUES (?,?,?,?,?)').bind(id, b.entity, str(b.filename, 200), ctx.user.id, nowISO()).run(); return json({ id }); },
  'POST /api/import/commit': async (ctx) => { need(ctx, 'import.manage'); const b = await readJson(ctx.req); if (!(await ctx.db.prepare('SELECT 1 FROM import_batches WHERE id = ? AND entity = ? AND created_by = ?').bind(String(b.batch_id), String(b.entity), ctx.user.id).first())) throw bad('عملية الاستيراد غير موجودة'); const p = await planImport(ctx, b.entity, b.rows, b.options || {}, b.batch_id); return json({ ...(await p.write()), errors: p.results.filter((r) => r.status === 'error') }); },
  'GET /api/import/history': async (ctx) => { need(ctx, 'import.manage'); return json({ items: (await ctx.db.prepare('SELECT b.*, u.full_name AS employee FROM import_batches b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC LIMIT 30').all()).results }); },

  // ---- Zoho Integration Center (reading from Zoho only) ----
  'GET /api/zoho': async (ctx) => {
    need(ctx, 'accounting.manage'); const it = await loadIntegration(ctx), c = it?.config || {};
    return json({ keys_set: keysSet(ctx.env), regions: Object.fromEntries(Object.entries(REGIONS).map(([k, r]) => [k, r.name])), redirect_uri: redirectUri(ctx), scopes: SCOPES, connection: await connection(ctx.env), link: it && { org: c.org || null, auto_minutes: it.auto_minutes, status: it.status, last_error: it.last_error, last_sync_at: it.last_sync_at, last_try: c.last_try || null, hook: !!c.hook_hash, hook_last: c.hook_last || null, resume: !!c.cursor, busy: !!it.lock_until && it.lock_until > nowISO() }, entities: ENTITIES, ...(await overview(ctx)) });
  },
  'POST /api/zoho/connect': async (ctx) => { need(ctx, 'accounting.manage'); const b = await readJson(ctx.req); return json({ url: await authUrl(ctx, String(b.region || '')) }); },
  // Zoho sends the person back here. It is reached without our session cookie, so the single-use state proves who started it.
  'GET /api/zoho/callback': async (ctx) => {
    const q = ctx.url.searchParams; let msg = 'ok';
    try {
      const m = await finishAuth(ctx, q.get('error') ? null : q.get('code'), q.get('state')); ctx.user = { id: m.user_id, full_name: m.user_name };
      await ctx.db.batch([ctx.db.prepare("INSERT INTO accounting_integrations (id, provider, name, config_json, updated_at) VALUES ('main','zoho','Zoho Books','{\"since\":{},\"last_full\":{}}',?) ON CONFLICT(id) DO UPDATE SET provider = 'zoho', name = 'Zoho Books', config_json = CASE WHEN provider = 'zoho' THEN config_json ELSE excluded.config_json END, status = 'untested', last_error = NULL, updated_at = excluded.updated_at").bind(nowISO()), auditStmt(ctx, 'ربط حساب Zoho للقراءة فقط', { entity: 'accounting', label: 'Zoho Books', after: { scopes: SCOPES } })]);
    } catch (e) { if (!e.status) console.error('zoho callback', e.message); msg = e.status ? e.message : 'تعذر إكمال الربط'; }
    return new Response(null, { status: 302, headers: { location: `/#/accounting?${msg === 'ok' ? 'linked=1' : `error=${encodeURIComponent(msg)}`}`, 'cache-control': 'no-store' } });
  },
  'GET /api/zoho/organizations': async (ctx) => { need(ctx, 'accounting.manage'); return json({ items: await organizations(await openReader(ctx, null, 2)) }); },
  'PUT /api/zoho/organization': async (ctx) => {
    need(ctx, 'accounting.manage'); const b = await readJson(ctx.req), it = await loadIntegration(ctx); if (!it) throw bad('اربط حساب Zoho أولاً'); const org = (await organizations(await openReader(ctx, null, 2))).find((o) => o.id === String(b.id)); if (!org) throw bad('المؤسسة غير موجودة في حسابك');
    if (it.config.org && it.config.org.id !== org.id && await ctx.db.prepare('SELECT 1 FROM zoho_records LIMIT 1').first()) throw bad('توجد بيانات مستوردة من مؤسسة أخرى، ولا يمكن خلط مؤسستين'); await ctx.db.batch([setState(ctx, { org }), ctx.db.prepare("UPDATE accounting_integrations SET status = 'connected' WHERE id = 'main'"), auditStmt(ctx, 'اختيار مؤسسة Zoho', { entity: 'accounting', label: org.name })]); return json({ ok: true });
  },
  'PUT /api/zoho/auto': async (ctx) => { need(ctx, 'accounting.manage'); const n = Number((await readJson(ctx.req)).minutes), it = await loadIntegration(ctx); if (!it?.config.org) throw bad('اربط حساب Zoho واختر المؤسسة أولاً'); if (![0, 5, 10, 15, 30, 60].includes(n)) throw bad('المدة غير صحيحة'); await ctx.db.batch([ctx.db.prepare("UPDATE accounting_integrations SET auto_minutes = ? WHERE id = 'main'").bind(n), auditStmt(ctx, 'المزامنة التلقائية من Zoho', { entity: 'accounting', before: { minutes: it.auto_minutes }, after: { minutes: n } })]); return json({ ok: true }); },
  'POST /api/zoho/test': async (ctx) => { need(ctx, 'accounting.manage'); const it = await loadIntegration(ctx); if (!it) throw bad('اربط حساب Zoho أولاً'); const l = await organizations(await openReader(ctx, null, 2)), org = l.find((o) => o.id === it.config.org?.id); await ctx.db.prepare("UPDATE accounting_integrations SET status = 'connected', last_error = NULL WHERE id = 'main'").run(); return json({ ok: true, organization: org?.name || null, scopes: (await connection(ctx.env)).scopes }); },
  'POST /api/zoho/preview': async (ctx) => { need(ctx, 'accounting.manage'); return json(await preview(ctx)); },
  'POST /api/zoho/sync': async (ctx) => { need(ctx, 'accounting.manage'); const b = await readJson(ctx.req); return json(await runSync(ctx, { trigger: 'manual', lists: !b.resume, ...(Array.isArray(b.entities) && b.entities.length ? { entities: b.entities } : {}) })); },
  'POST /api/zoho/retry': async (ctx) => { need(ctx, 'accounting.manage'); await retryFailed(ctx); return json(await runSync(ctx, { trigger: 'manual', lists: false })); },
  'GET /api/zoho/log': async (ctx) => {
    need(ctx, 'accounting.manage'); const q = ctx.url.searchParams, w = ['1=1'], a = []; const add = (s, ...x) => { w.push(s); a.push(...x); }; const size = 50, page = Math.max(1, Number(q.get('page')) || 1);
    if (q.get('entity')) add('entity = ?', q.get('entity')); if (q.get('status')) add('status = ?', q.get('status')); if (dateOrNull(q.get('from'))) add('datetime(created_at) >= datetime(?, ?)', q.get('from'), `-${ctx.off} minutes`); if (dateOrNull(q.get('to'))) add("datetime(created_at) < datetime(?, '+1 day', ?)", q.get('to'), `-${ctx.off} minutes`); if (q.get('q')) { const l = `%${q.get('q').replace(/[%_]/g, '')}%`; add('(label LIKE ? OR zoho_id LIKE ? OR message LIKE ?)', l, l, l); }
    const [r, n] = await ctx.db.batch([ctx.db.prepare(`SELECT * FROM sync_events WHERE ${w.join(' AND ')} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`).bind(...a, size, (page - 1) * size), ctx.db.prepare(`SELECT COUNT(*) AS n FROM sync_events WHERE ${w.join(' AND ')}`).bind(...a)]); return json({ items: r.results, total: n.results[0].n, page, size });
  },
  'GET /api/zoho/review': async (ctx) => { need(ctx, 'accounting.manage'); return json(await reviewList(ctx)); },
  'POST /api/zoho/link': async (ctx) => {
    need(ctx, 'accounting.manage'); const b = await readJson(ctx.req); let id = null;
    if (b.action === 'link') await linkSalon(ctx, b.salon_id, b.customer_id, !!b.same); else if (b.action === 'unlink') await unlinkSalon(ctx, b.salon_id); else if (b.action === 'create') id = await salonForCustomer(ctx, b.customer_id, b.branch ?? null); else if (b.action === 'main') await setMainSalon(ctx, b.salon_id); else if (b.action === 'invoice') await setInvoiceSalon(ctx, b.invoice_id, b.salon_id); else throw bad('إجراء غير معروف'); return json({ ok: true, id });
  },
  'POST /api/zoho/merge': async (ctx) => { need(ctx, 'accounting.manage'); const b = await readJson(ctx.req); await mergePair(ctx, b.kind === 'payment' ? 'payment' : 'invoice', String(b.app_id), String(b.acc_id)); return json({ ok: true }); },
  // The address Zoho notifies. It is shown once; only its fingerprint is stored.
  'POST /api/zoho/hook-address': async (ctx) => { need(ctx, 'accounting.manage'); if (!(await loadIntegration(ctx))) throw bad('اربط حساب Zoho أولاً'); const t = randomToken(32); await ctx.db.batch([setState(ctx, { hook_hash: await sha256hex(t) }), auditStmt(ctx, 'إنشاء رابط إشعارات Zoho', { entity: 'accounting' })]); return json({ url: `${ctx.url.origin}/api/zoho/hook/${t}` }); },
  'POST /api/zoho/hook/:token': async (ctx) => { if (Number(ctx.req.headers.get('content-length') || 0) > 2e6) throw bad('حجم البيانات كبير'); return json(await receiveNotice(ctx, ctx.params.token, (await ctx.req.text()).slice(0, 2e6))); },
  'POST /api/zoho/disconnect': async (ctx) => { need(ctx, 'accounting.manage'); await disconnect(ctx.env); await ctx.db.batch([ctx.db.prepare("UPDATE accounting_integrations SET auto_minutes = 0, status = 'untested' WHERE id = 'main'"), auditStmt(ctx, 'فصل حساب Zoho', { entity: 'accounting' })]); return json({ ok: true }); },
  // Customers and companies as they are in Zoho, with their salons
  'GET /api/customers': async (ctx) => {
    need(ctx, 'salons.view_all'); const q = ctx.url.searchParams, w = ["c.status != 'deleted'"], a = [], size = 50, page = Math.max(1, Number(q.get('page')) || 1), money = ctx.perms.has('debts.view');
    if (q.get('q')) { const l = `%${q.get('q').replace(/[%_]/g, '')}%`; w.push('(c.name LIKE ? OR c.company_name LIKE ? OR c.contact_name LIKE ? OR c.phone LIKE ? OR c.tax_no LIKE ?)'); a.push(l, l, l, l, l); } const LINKED = 'SELECT 1 FROM salons WHERE customer_id = c.id AND deleted_at IS NULL';
    if (['business', 'individual'].includes(q.get('type'))) { w.push('c.type = ?'); a.push(q.get('type')); } if (q.get('type') === 'unlinked') w.push(`NOT EXISTS (${LINKED})`); if (q.get('type') === 'branches') w.push(`(${LINKED.replace('1', 'COUNT(*)')}) > 1`);
    const [r, n] = await ctx.db.batch([ctx.db.prepare(`SELECT c.*, (SELECT json_group_array(json_object('id', id, 'name', name)) FROM salons WHERE customer_id = c.id AND deleted_at IS NULL) AS salons, (SELECT ROUND(SUM(i.total - i.paid),2) FROM invoices i JOIN salons s ON s.id = i.salon_id WHERE s.customer_id = c.id AND i.stage = 'invoice') AS open FROM customers c WHERE ${w.join(' AND ')} ORDER BY c.name_key LIMIT ? OFFSET ?`).bind(...a, size, (page - 1) * size), ctx.db.prepare(`SELECT COUNT(*) AS n FROM customers c WHERE ${w.join(' AND ')}`).bind(...a)]);
    return json({ items: r.results.map(({ name_key, phone_key, branches_json, receivable, ...c }) => ({ ...c, salons: jsonParse(c.salons, []), open: money ? c.open || 0 : null })), total: n.results[0].n, page, size });
  },
  'GET /api/customers/:id': async (ctx) => {
    need(ctx, 'salons.view_all'); const c = await ctx.db.prepare('SELECT * FROM customers WHERE id = ?').bind(ctx.params.id).first(); if (!c) throw notFound('العميل غير موجود'); const S = 'SELECT id FROM salons WHERE customer_id = ?1', can = (p) => ctx.perms.has(p);
    const [sal, inv, pay] = await ctx.db.batch([ctx.db.prepare("SELECT s.id, s.name, s.city, s.district, s.customer_main, s.from_zoho, (SELECT ROUND(COALESCE(SUM(total - paid),0),2) FROM invoices WHERE salon_id = s.id AND stage = 'invoice') AS open FROM salons s WHERE s.customer_id = ?1 AND s.deleted_at IS NULL ORDER BY s.customer_main DESC, s.number").bind(c.id), ctx.db.prepare(`SELECT i.*, s.name AS salon_name FROM invoices i JOIN salons s ON s.id = i.salon_id WHERE i.salon_id IN (${S}) ORDER BY i.issued_on DESC, i.number DESC LIMIT 200`).bind(c.id), ctx.db.prepare(`SELECT p.*, s.name AS salon_name FROM payments p JOIN salons s ON s.id = p.salon_id WHERE p.voided = 0 AND p.salon_id IN (${S}) ORDER BY p.paid_on DESC, p.number DESC LIMIT 200`).bind(c.id)]);
    const { name_key, phone_key, branches_json, receivable, ...x } = c; return json({ customer: x, branches: jsonParse(branches_json, []), receivable: can('debts.view') ? receivable : null, salons: sal.results.map((s) => ({ ...s, open: can('debts.view') ? s.open : null })), invoices: can('invoices.view') || can('sales.view') ? inv.results : [], payments: can('payments.view') ? pay.results : [] });
  },
};

// ---------------- Scheduled jobs (every 5 minutes; one heavy job per run) ----------------
export async function runScheduled(env, nowMs = Date.now()) {
  const ctx = await createContext(new Request('https://cron.local/'), env, nowMs); const done = [];
  const once = async (key) => (await env.DB.prepare('INSERT OR IGNORE INTO notification_keys (key, created_at) VALUES (?,?)').bind(key, nowISO()).run()).meta.changes > 0;
  const it = await loadIntegration(ctx), last = Math.max(Date.parse(it?.last_sync_at || 0) || 0, Date.parse(it?.config.last_try || 0) || 0);
  if (it?.auto_minutes && it.config.org && keysSet(env) && nowMs - last >= it.auto_minutes * 60e3 - 30e3) { try { const r = await runSync(ctx, { trigger: 'auto' }); done.push('sync:' + r.status); if (r.calls > 6) return done; } catch (e) { if (!e.status) console.error('sync', e.message); } }
  const hour = Number(ctx.time.slice(0, 2));
  if (hour >= 2 && await once(`backup:${ctx.today}`)) { try { if (await dailyBackup(env, ctx.today)) done.push('backup'); } catch (e) { console.error('backup', e.message); await env.DB.prepare('DELETE FROM notification_keys WHERE key = ?').bind(`backup:${ctx.today}`).run(); } await cleanupOrphans(ctx, 24).catch(() => {}); await env.DB.batch([env.DB.prepare('DELETE FROM notification_keys WHERE created_at < ?').bind(new Date(nowMs - 10 * 864e5).toISOString()), env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(nowISO()), env.DB.prepare('DELETE FROM notifications WHERE created_at < ?').bind(new Date(nowMs - 90 * 864e5).toISOString())]); return done; }
  // morning summary: one notification per alert type for each employee, a few employees per run
  if (hour >= 8 && hour < 20) {
    const sent = new Set((await env.DB.prepare('SELECT key FROM notification_keys WHERE key LIKE ?').bind(`alerts:${ctx.today}:%`).all()).results.map((r) => r.key)); const users = (await activeUsers(ctx)).filter((u) => !sent.has(`alerts:${ctx.today}:${u.id}`)).slice(0, 6);
    for (const u of users) { if (!(await once(`alerts:${ctx.today}:${u.id}`))) continue; const groups = await computeAlerts({ ...ctx, user: u, perms: u.perms }, 1); const st = groups.flatMap((g) => notifyStmts(ctx, [u.id], { type: g.type, title: g.count > 1 ? `${g.title} (${g.count})` : g.title, body: g.count > 1 ? null : `${g.items[0].name}: ${g.items[0].detail}`, link: g.count > 1 ? `#/alerts?type=${g.type}` : g.items[0].link })); if (st.length) await env.DB.batch(st); done.push(`alerts:${groups.length}`); }
  }
  return done;
}
