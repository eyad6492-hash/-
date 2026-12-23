// Notifications, audit log, settings, files, import, accounting, backups and the scheduled jobs.
import { HttpError, bad, forbidden, json, newId, notFound, nowISO, readJson, reqStr, str, dateOrNull, intOrNull, numOrNull, jsonParse } from '../lib/util.js';
import { activeUsers, auditStmt, createContext, isFull, need, needAny, notifyStmts, salonScope, saveSettingStmt } from '../lib/context.js';
import { cleanupOrphans, deleteFile, putFile, readFileBytes, LIMITS } from '../lib/files.js';
import { computeAlerts } from '../lib/stats.js';
import { planImport } from '../lib/importer.js';
import { DEFAULT_CONFIG, ENTITIES, FIELD_MAP, checkConfig, duplicatePairs, fetchPage, loadIntegration, mergePair, runSync } from '../lib/accounting.js';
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

  // ---- Accounting ----
  'GET /api/accounting': async (ctx) => {
    need(ctx, 'accounting.manage'); const it = await loadIntegration(ctx);
    const [logs, counts] = await ctx.db.batch([ctx.db.prepare('SELECT * FROM sync_logs ORDER BY started_at DESC LIMIT 20'), ctx.db.prepare("SELECT (SELECT COUNT(*) FROM salons WHERE external_id IS NOT NULL AND deleted_at IS NULL) AS customers, (SELECT COUNT(*) FROM products WHERE external_id IS NOT NULL) AS products, (SELECT COUNT(*) FROM invoices WHERE external_id IS NOT NULL AND stage = 'invoice') AS invoices, (SELECT COUNT(*) FROM payments WHERE external_id IS NOT NULL AND voided = 0) AS payments")]);
    return json({ key_set: !!ctx.env.ACCOUNTING_API_KEY, integration: it && { name: it.name, entities: it.entities, auto_minutes: it.auto_minutes, status: it.status, last_error: it.last_error, last_sync_at: it.last_sync_at, config: it.config, pending: !!it.config.cursor }, defaults: DEFAULT_CONFIG, fields: FIELD_MAP, entity_labels: ENTITIES, counts: counts.results[0], logs: logs.results.map((l) => ({ ...l, counts: jsonParse(l.counts_json, {}), errors: jsonParse(l.errors_json, []) })), duplicates: await duplicatePairs(ctx) });
  },
  'PUT /api/accounting': async (ctx) => {
    need(ctx, 'accounting.manage'); const b = await readJson(ctx.req), config = checkConfig(b.config || {}, ctx.env), name = reqStr(b.name, 'اسم النظام المحاسبي', 80), ents = Object.keys(ENTITIES).filter((k) => (b.entities || []).includes(k)); if (!ents.length) throw bad('اختر نوع بيانات واحداً على الأقل'); const auto = [0, 30, 60, 180, 360, 720, 1440].includes(Number(b.auto_minutes)) ? Number(b.auto_minutes) : 0; const old = await loadIntegration(ctx);
    await ctx.db.batch([ctx.db.prepare("INSERT INTO accounting_integrations (id, provider, name, config_json, entities_json, auto_minutes, updated_at) VALUES ('main','rest',?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, config_json = excluded.config_json, entities_json = excluded.entities_json, auto_minutes = excluded.auto_minutes, updated_at = excluded.updated_at").bind(name, JSON.stringify(config), JSON.stringify(ents), auto, nowISO()), auditStmt(ctx, 'تعديل إعدادات الربط المحاسبي', { entity: 'accounting', label: name, before: old && { base_url: old.config.base_url, entities: old.entities, auto_minutes: old.auto_minutes }, after: { base_url: config.base_url, entities: ents, auto_minutes: auto } })]); return json({ ok: true });
  },
  // Reads one page of each selected list and shows how it would be understood. Saves nothing.
  'POST /api/accounting/test': async (ctx) => {
    need(ctx, 'accounting.manage'); const it = await loadIntegration(ctx); if (!it) throw bad('احفظ الإعدادات أولاً'); if (!ctx.env.ACCOUNTING_API_KEY) throw bad('المفتاح ACCOUNTING_API_KEY غير مضاف في أسرار Cloudflare'); const out = {}; let ok = true;
    for (const e of it.entities) { try { const { rows } = await fetchPage(ctx.env, it.config, e, 1); out[e] = { ok: true, count: rows.length, sample: rows[0] || null }; } catch (err) { ok = false; out[e] = { ok: false, error: err.message }; } }
    await ctx.db.prepare("UPDATE accounting_integrations SET status = ?, last_error = ?, updated_at = ? WHERE id = 'main'").bind(ok ? 'connected' : 'error', ok ? null : Object.values(out).find((x) => !x.ok).error, nowISO()).run(); return json({ ok, results: out });
  },
  'POST /api/accounting/sync': async (ctx) => { need(ctx, 'accounting.manage'); return json(await runSync(ctx, 'manual')); },
  'POST /api/accounting/merge': async (ctx) => { need(ctx, 'accounting.manage'); const b = await readJson(ctx.req); await mergePair(ctx, b.kind === 'payment' ? 'payment' : 'invoice', String(b.app_id), String(b.acc_id)); return json({ ok: true }); },
};

// ---------------- Scheduled jobs (every 30 minutes; one heavy job per run) ----------------
export async function runScheduled(env, nowMs = Date.now()) {
  const ctx = await createContext(new Request('https://cron.local/'), env, nowMs); const done = [];
  const once = async (key) => (await env.DB.prepare('INSERT OR IGNORE INTO notification_keys (key, created_at) VALUES (?,?)').bind(key, nowISO()).run()).meta.changes > 0;
  const it = await loadIntegration(ctx);
  if (it?.auto_minutes && env.ACCOUNTING_API_KEY && (it.config.cursor || !it.last_sync_at || nowMs - Date.parse(it.last_sync_at) >= it.auto_minutes * 60e3 - 60e3)) { try { const r = await runSync(ctx, 'auto'); done.push('sync:' + r.status); } catch (e) { console.error('sync', e.message); } return done; }
  const hour = Number(ctx.time.slice(0, 2));
  if (hour >= 2 && await once(`backup:${ctx.today}`)) { try { if (await dailyBackup(env, ctx.today)) done.push('backup'); } catch (e) { console.error('backup', e.message); await env.DB.prepare('DELETE FROM notification_keys WHERE key = ?').bind(`backup:${ctx.today}`).run(); } await cleanupOrphans(ctx, 24).catch(() => {}); await env.DB.batch([env.DB.prepare('DELETE FROM notification_keys WHERE created_at < ?').bind(new Date(nowMs - 10 * 864e5).toISOString()), env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(nowISO()), env.DB.prepare('DELETE FROM notifications WHERE created_at < ?').bind(new Date(nowMs - 90 * 864e5).toISOString())]); return done; }
  // morning summary: one notification per alert type for each employee, a few employees per run
  if (hour >= 8 && hour < 20) {
    const sent = new Set((await env.DB.prepare('SELECT key FROM notification_keys WHERE key LIKE ?').bind(`alerts:${ctx.today}:%`).all()).results.map((r) => r.key)); const users = (await activeUsers(ctx)).filter((u) => !sent.has(`alerts:${ctx.today}:${u.id}`)).slice(0, 6);
    for (const u of users) { if (!(await once(`alerts:${ctx.today}:${u.id}`))) continue; const groups = await computeAlerts({ ...ctx, user: u, perms: u.perms }, 1); const st = groups.flatMap((g) => notifyStmts(ctx, [u.id], { type: g.type, title: g.count > 1 ? `${g.title} (${g.count})` : g.title, body: g.count > 1 ? null : `${g.items[0].name}: ${g.items[0].detail}`, link: g.count > 1 ? `#/alerts?type=${g.type}` : g.items[0].link })); if (st.length) await env.DB.batch(st); done.push(`alerts:${groups.length}`); }
  }
  return done;
}
