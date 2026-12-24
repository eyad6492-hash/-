import { PERMISSIONS, localParts } from '../../public/js/shared.js';
import { HttpError, bad, forbidden, newId, nowISO } from './util.js';
import { sha256hex } from './crypto.js';

export const SETTINGS_DEFAULTS = {
  company_name: 'مؤسسة التجارة الراقية',
  company_phone: '', company_address: '', company_tax_no: '',
  currency_symbol: 'ر.س',
  tz_offset_minutes: 180,           // Asia/Riyadh (UTC+3, no DST)
  default_due_days: 30,             // invoice due date when none is chosen
  session_hours: 12, remember_days: 30,
  // alerts
  alert_no_visit_days: 30, alert_no_purchase_1: 30, alert_no_purchase_2: 60, alert_no_purchase_3: 90,
  alert_drop_percent: 20,           // sales / collections drop against the same days of last month
  alert_staff_idle_days: 2,         // employee without any recorded visit
  alert_debt_min: 1,                // smallest due amount worth an alert
  alerts_off: [],                   // alert types switched off by the manager
};

export async function loadSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = { ...SETTINGS_DEFAULTS };
  for (const r of results) { try { s[r.key] = JSON.parse(r.value); } catch { /* ignore */ } }
  return s;
}
export const saveSettingStmt = (env, key, value, by = null) => env.DB.prepare('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind(key, JSON.stringify(value), nowISO(), by);

/** SQL giving role + personal exceptions as JSON, for users u joined with roles r. */
export const PERM_COLS = `r.name AS role_name, r.is_full,
  (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = u.role_id) AS role_perms,
  (SELECT json_group_object(permission, allowed) FROM user_permissions WHERE user_id = u.id) AS user_perms`;
export const isFull = (u) => !!(u && (u.is_full || u.full_access));
export function effectivePerms(u) {
  if (!u) return new Set();
  if (isFull(u)) return new Set(Object.keys(PERMISSIONS));
  const p = new Set(JSON.parse(u.role_perms || '[]'));
  for (const [k, v] of Object.entries(JSON.parse(u.user_perms || '{}'))) { if (v) p.add(k); else p.delete(k); }
  return new Set([...p].filter((k) => k in PERMISSIONS));
}
export function need(ctx, ...perms) { for (const p of perms) if (!ctx.perms.has(p)) throw forbidden(); }
export function needAny(ctx, ...perms) { if (!perms.some((p) => ctx.perms.has(p))) throw forbidden(); }

export function readCookie(req, name) {
  for (const part of (req.headers.get('cookie') || '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return v.join('='); }
  return null;
}
export const SESSION_COOKIE = 'patchi_session';

export async function loadSession(ctx) {
  const token = readCookie(ctx.req, SESSION_COOKIE);
  if (!token) return;
  const h = await sha256hex(token);
  const row = await ctx.env.DB.prepare(`SELECT s.token_hash, s.expires_at, u.*, ${PERM_COLS} FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id WHERE s.token_hash = ?`).bind(h).first();
  if (!row) return;
  if (row.expires_at < nowISO() || !row.active || row.deleted_at) { await ctx.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(h).run(); return; }
  const { token_hash, expires_at, password_hash, ...user } = row;
  ctx.session = { token_hash, expires_at };
  ctx.user = user;
  ctx.perms = effectivePerms(user);
}
export function requireUser(ctx) {
  if (!ctx.user) throw new HttpError(401, 'يجب تسجيل الدخول', 'unauthenticated');
  if (ctx.user.must_change_password && !ctx.allowMustChange) throw new HttpError(403, 'يجب تغيير كلمة المرور أولاً', 'must_change_password');
}

export async function createContext(req, env, nowMs = Date.now()) {
  const settings = await loadSettings(env);
  const off = Number(settings.tz_offset_minutes) || 0;
  const { date, time } = localParts(nowMs, off);
  return { req, env, db: env.DB, url: new URL(req.url), settings, off, nowMs, today: date, time, user: null, session: null, perms: new Set(), params: {}, ip: req.headers.get('cf-connecting-ip') || null };
}

// ---------------- Row-level access ----------------
/**
 * SQL condition: which salons this user may see (alias = salons table alias).
 * Without salons.view_all it is the salons assigned to them, plus salons on a route plan given to them.
 */
export function salonScope(ctx, alias = 's') {
  if (ctx.perms.has('salons.view_all')) return { sql: `${alias}.deleted_at IS NULL`, args: [] };
  if (!ctx.perms.has('salons.view_own')) return { sql: '0', args: [] };
  return {
    sql: `${alias}.deleted_at IS NULL AND (${alias}.assigned_to = ? OR ${alias}.id IN (SELECT rs.salon_id FROM route_stops rs JOIN route_plans rp ON rp.id = rs.plan_id WHERE rp.user_id = ? AND rp.deleted_at IS NULL AND rs.salon_id IS NOT NULL))`,
    args: [ctx.user.id, ctx.user.id],
  };
}
/** Records of a salon (sales, payments, visits; alias t): all, or own salons + records made by the user. */
export function recordScope(ctx, alias = 't') {
  if (ctx.perms.has('salons.view_all')) return { sql: '1', args: [] };
  return { sql: `(${alias}.user_id = ? OR ${alias}.salon_id IN (SELECT id FROM salons WHERE assigned_to = ? AND deleted_at IS NULL))`, args: [ctx.user.id, ctx.user.id] };
}
export async function loadSalon(ctx, id) {
  const sc = salonScope(ctx, 's');
  const s = await ctx.db.prepare(`SELECT s.* FROM salons s WHERE s.id = ? AND ${sc.sql}`).bind(String(id || ''), ...sc.args).first();
  if (!s) throw new HttpError(404, 'الصالون غير موجود أو ليس ضمن صوالينك', 'not_found');
  return s;
}
/** Who a record is filed under: yourself, unless you may manage the whole team. */
export async function resolveUser(ctx, wanted) {
  const id = String(wanted || '') || ctx.user.id;
  if (id === ctx.user.id) return id;
  if (!ctx.perms.has('salons.view_all')) throw forbidden('لا يمكنك التسجيل باسم موظف آخر');
  if (!(await ctx.db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL').bind(id).first())) throw bad('الموظف غير موجود');
  return id;
}

/** Reserves n consecutive numbers and returns the first. */
export async function nextNumber(ctx, name, n = 1) {
  const r = await ctx.db.prepare('UPDATE counters SET value = value + ? WHERE name = ? RETURNING value').bind(n, name).first();
  return r.value - n + 1;
}
/** One INSERT for many rows, passed as a single JSON parameter (D1 allows 100 bound values and 2 MB per value). */
export function bulkInsert(db, table, rows, { orIgnore = false } = {}) {
  if (!rows.length) return [];
  const cols = Object.keys(rows[0]); const out = [];
  for (let i = 0; i < rows.length; i += 400) {
    out.push(db.prepare(`INSERT ${orIgnore ? 'OR IGNORE ' : ''}INTO ${table} (${cols.join(',')}) SELECT ${cols.map((_, k) => `json_extract(value,'$[${k}]')`).join(',')} FROM json_each(?)`).bind(JSON.stringify(rows.slice(i, i + 400).map((r) => cols.map((c) => r[c] ?? null)))));
  }
  return out;
}

/** Audit log: who did what, with before/after snapshots. Never put secrets in before/after. */
export function auditStmt(ctx, action, { entity = null, entity_id = null, label = null, before = null, after = null, reason = null } = {}) {
  const j = (v) => (v === null || v === undefined ? null : JSON.stringify(v).slice(0, 20000));
  return ctx.db.prepare('INSERT INTO audit_logs (id, user_id, user_name, action, entity, entity_id, label, before_json, after_json, reason, ip, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(newId('al_'), ctx.user?.id ?? null, ctx.user?.full_name ?? 'النظام', action, entity, entity_id, label, j(before), j(after), reason, ctx.ip, nowISO());
}
/** Only the fields that really changed. */
export function changed(before, patch) {
  const b = {}, a = {};
  for (const [k, v] of Object.entries(patch)) if (k !== 'updated_at' && (before[k] ?? null) !== (v ?? null)) { b[k] = before[k] ?? null; a[k] = v; }
  return { before: b, after: a, any: Object.keys(a).length > 0 };
}

export function notifyStmts(ctx, userIds, { type, title, body = null, link = null }) {
  return [...new Set(userIds.filter(Boolean))].map((uid) => ctx.db.prepare('INSERT INTO notifications (id, user_id, type, title, body, link, created_at) VALUES (?,?,?,?,?,?,?)').bind(newId('n_'), uid, type, title, body, link, nowISO()));
}
export async function activeUsers(ctx) {
  const { results } = await ctx.db.prepare(`SELECT u.id, u.full_name, u.full_access, u.role_id, ${PERM_COLS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 AND u.deleted_at IS NULL`).all();
  return results.map((u) => ({ id: u.id, full_name: u.full_name, perms: effectivePerms(u) }));
}
