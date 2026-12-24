// Employees, roles and permissions.
import { HttpError, bad, forbidden, json, newId, notFound, nowISO, readJson, reqStr, str, dateOrNull } from '../lib/util.js';
import { hashPassword } from '../lib/crypto.js';
import { PERM_COLS, auditStmt, bulkInsert, changed, effectivePerms, isFull, need, needAny, notifyStmts } from '../lib/context.js';
import { claimFiles, deleteFile } from '../lib/files.js';
import { emailRe, usernameRe, validatePassword, publicUser } from './auth.js';
import { PERMISSIONS } from '../../public/js/shared.js';

async function loadUser(ctx, id) {
  const u = await ctx.db.prepare(`SELECT u.*, ${PERM_COLS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.deleted_at IS NULL`).bind(id).first();
  if (!u) throw notFound('الموظف غير موجود');
  return u;
}
/** Nobody can manage an account that is more powerful than their own. */
function assertCanManage(ctx, target) {
  if (isFull(target) && !isFull(ctx.user)) throw forbidden('فقط من لديه صلاحية كاملة يستطيع تعديل هذا الحساب');
}
function assertCanGrant(ctx, perms) {
  if (isFull(ctx.user)) return;
  const over = [...perms].filter((p) => !ctx.perms.has(p));
  if (over.length) throw forbidden(`لا يمكنك منح صلاحية لا تملكها: ${over.map((p) => PERMISSIONS[p]).join('، ')}`);
}
async function assertNotLastAdmin(ctx, id) {
  const r = await ctx.db.prepare('SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 AND u.deleted_at IS NULL AND (r.is_full = 1 OR u.full_access = 1) AND u.id != ?').bind(id).first();
  if (!r.n) throw bad('يجب أن يبقى حساب واحد على الأقل بصلاحية كاملة');
}
async function profile(ctx, b, id) {
  const p = {};
  if ('full_name' in b) p.full_name = reqStr(b.full_name, 'الاسم', 80);
  if ('username' in b) {
    p.username = reqStr(b.username, 'اسم المستخدم', 30).toLowerCase();
    if (!usernameRe.test(p.username)) throw bad('اسم المستخدم: 3 إلى 30 حرفاً إنجليزياً أو رقماً');
    if (await ctx.db.prepare('SELECT 1 FROM users WHERE username = ? AND id != ?').bind(p.username, id).first()) throw new HttpError(409, 'اسم المستخدم مستخدم لحساب آخر');
  }
  if ('email' in b) {
    p.email = str(b.email, 200)?.toLowerCase() ?? null;
    if (p.email && !emailRe.test(p.email)) throw bad('البريد الإلكتروني غير صحيح');
    if (p.email && await ctx.db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').bind(p.email, id).first()) throw new HttpError(409, 'هذا البريد مستخدم لحساب آخر');
  }
  if ('phone' in b) p.phone = str(b.phone, 30);
  if ('joined_on' in b) p.joined_on = dateOrNull(b.joined_on);
  if ('notes' in b) p.notes = str(b.notes, 1000);
  return p;
}
/** Reads {role_id, full_access, overrides:{perm: true|false}} and checks the caller may grant the result. */
async function readAccess(ctx, b) {
  const role = await ctx.db.prepare('SELECT r.*, (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = r.id) AS role_perms FROM roles r WHERE id = ?').bind(String(b.role_id || '')).first();
  if (!role) throw bad('اختر الدور الوظيفي');
  const overrides = Object.fromEntries(Object.entries(b.overrides || {}).filter(([k, v]) => k in PERMISSIONS && typeof v === 'boolean'));
  const full = !!b.full_access;
  if ((full || role.is_full) && !isFull(ctx.user)) throw forbidden('فقط من لديه صلاحية كاملة يستطيع منحها');
  const eff = effectivePerms({ is_full: role.is_full, full_access: full, role_perms: role.role_perms, user_perms: JSON.stringify(overrides) });
  assertCanGrant(ctx, eff);
  return { role, full, overrides, eff };
}
const permRows = (id, o) => Object.entries(o).map(([permission, v]) => ({ user_id: id, permission, allowed: v ? 1 : 0 }));

async function claimAvatar(ctx, id, fileId) {
  await claimFiles(ctx, [fileId], ['avatar']);
  return [ctx.db.prepare('UPDATE files SET attached = 1 WHERE id = ?').bind(fileId), ctx.db.prepare('UPDATE users SET photo_file_id = ? WHERE id = ?').bind(fileId, id)];
}
async function dropFile(ctx, id) {
  const f = id && await ctx.db.prepare("SELECT * FROM files WHERE id = ? AND kind IN ('avatar','product')").bind(id).first();
  if (f) await deleteFile(ctx, f).catch((e) => console.error('file cleanup', e.message));
}

export const staffRoutes = {
  // Names for selectors and filters
  'GET /api/employees/lite': async (ctx) => {
    if (!ctx.perms.has('salons.view_all') && !ctx.perms.has('employees.view')) return json({ items: [{ id: ctx.user.id, full_name: ctx.user.full_name, photo_file_id: ctx.user.photo_file_id, active: 1 }] });
    const { results } = await ctx.db.prepare('SELECT id, full_name, photo_file_id, active FROM users WHERE deleted_at IS NULL ORDER BY active DESC, full_name').all();
    return json({ items: results });
  },
  'GET /api/employees': async (ctx) => {
    needAny(ctx, 'employees.view', 'employees.manage', 'employees.create', 'employees.permissions');
    const { results } = await ctx.db.prepare(`SELECT u.id, u.username, u.email, u.full_name, u.phone, u.photo_file_id, u.role_id, u.full_access, u.active, u.joined_on, u.last_login_at, r.name AS role_name, r.is_full,
      (SELECT COUNT(*) FROM salons s WHERE s.assigned_to = u.id AND s.deleted_at IS NULL) AS salons FROM users u JOIN roles r ON r.id = u.role_id WHERE u.deleted_at IS NULL ORDER BY u.active DESC, u.full_name`).all();
    return json({ items: results });
  },
  'GET /api/employees/:id': async (ctx) => {
    if (ctx.params.id !== ctx.user.id) needAny(ctx, 'employees.view', 'employees.manage', 'employees.permissions');
    const u = await loadUser(ctx, ctx.params.id);
    const eff = effectivePerms(u);
    return json({ employee: { ...publicUser(u, eff), active: !!u.active, full_access: !!u.full_access, role_full: !!u.is_full, notes: u.notes, last_login_at: u.last_login_at, created_at: u.created_at, overrides: Object.fromEntries(Object.entries(JSON.parse(u.user_perms || '{}')).map(([k, v]) => [k, !!v])), role_permissions: JSON.parse(u.role_perms || '[]') } });
  },
  'POST /api/employees': async (ctx) => {
    need(ctx, 'employees.create');
    const b = await readJson(ctx.req); const id = newId('u_'), now = nowISO();
    const p = await profile(ctx, { username: b.username, full_name: b.full_name, email: b.email, phone: b.phone, joined_on: b.joined_on, notes: b.notes }, id);
    validatePassword(b.password);
    const { role, full, overrides } = await readAccess(ctx, b);
    if ((full || Object.keys(overrides).length) && !ctx.perms.has('employees.permissions')) throw forbidden('تخصيص الصلاحيات يحتاج صلاحية «تعديل الأدوار والصلاحيات»');
    const avatar = b.photo_file_id ? await claimAvatar(ctx, id, b.photo_file_id) : [];
    await ctx.db.batch([
      ...bulkInsert(ctx.db, 'users', [{ id, ...p, joined_on: p.joined_on || ctx.today, password_hash: await hashPassword(b.password), role_id: role.id, full_access: full ? 1 : 0, must_change_password: 1, created_at: now, updated_at: now }]),
      ...bulkInsert(ctx.db, 'user_permissions', permRows(id, overrides)), ...avatar,
      auditStmt(ctx, 'إضافة موظف', { entity: 'user', entity_id: id, label: p.full_name, after: { ...p, role: role.name, full_access: full, overrides } }),
    ]);
    return json({ id });
  },
  'PUT /api/employees/:id': async (ctx) => {
    const self = ctx.params.id === ctx.user.id;
    if (!self) need(ctx, 'employees.manage');
    const before = await loadUser(ctx, ctx.params.id); if (!self) assertCanManage(ctx, before);
    let b = await readJson(ctx.req);
    // people may update their own contact details and photo; the rest needs employees.manage
    if (self && !ctx.perms.has('employees.manage')) b = Object.fromEntries(Object.entries(b).filter(([k]) => ['email', 'phone', 'photo_file_id'].includes(k)));
    const p = await profile(ctx, b, before.id); const stmts = [];
    const diff = changed(before, p);
    if (diff.any) stmts.push(ctx.db.prepare(`UPDATE users SET ${Object.keys(p).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(p), nowISO(), before.id));
    const newPhoto = b.photo_file_id && b.photo_file_id !== before.photo_file_id;
    if (newPhoto) stmts.push(...await claimAvatar(ctx, before.id, b.photo_file_id));
    if (!stmts.length) return json({ ok: true });
    stmts.push(auditStmt(ctx, 'تعديل بيانات موظف', { entity: 'user', entity_id: before.id, label: before.full_name, before: diff.before, after: { ...diff.after, ...(newPhoto ? { photo: 'صورة جديدة' } : {}) } }));
    await ctx.db.batch(stmts);
    if (newPhoto) await dropFile(ctx, before.photo_file_id);
    return json({ ok: true });
  },
  'PUT /api/employees/:id/access': async (ctx) => {
    need(ctx, 'employees.permissions');
    const before = await loadUser(ctx, ctx.params.id); assertCanManage(ctx, before);
    const { role, full, overrides, eff } = await readAccess(ctx, await readJson(ctx.req));
    if (isFull(before) && !(full || role.is_full)) await assertNotLastAdmin(ctx, before.id);
    if (before.id === ctx.user.id && !eff.has('employees.permissions')) throw bad('لا يمكنك إزالة صلاحية إدارة الصلاحيات عن حسابك');
    await ctx.db.batch([
      ctx.db.prepare('UPDATE users SET role_id = ?, full_access = ?, updated_at = ? WHERE id = ?').bind(role.id, full ? 1 : 0, nowISO(), before.id),
      ctx.db.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(before.id),
      ...bulkInsert(ctx.db, 'user_permissions', permRows(before.id, overrides)),
      auditStmt(ctx, 'تعديل صلاحيات موظف', { entity: 'user', entity_id: before.id, label: before.full_name, before: { role: before.role_name, full_access: !!before.full_access, overrides: JSON.parse(before.user_perms || '{}') }, after: { role: role.name, full_access: full, overrides } }),
      ...notifyStmts(ctx, before.id === ctx.user.id ? [] : [before.id], { type: 'access', title: 'تم تحديث صلاحياتك', body: `دورك الآن: ${role.name}`, link: '#/account' }),
    ]);
    return json({ ok: true });
  },
  'POST /api/employees/:id/active': async (ctx) => {
    need(ctx, 'employees.manage');
    const e = await loadUser(ctx, ctx.params.id); assertCanManage(ctx, e);
    const active = (await readJson(ctx.req)).active ? 1 : 0;
    if (e.id === ctx.user.id) throw bad('لا يمكنك إيقاف حسابك');
    if (!active && isFull(e)) await assertNotLastAdmin(ctx, e.id);
    await ctx.db.batch([
      ctx.db.prepare('UPDATE users SET active = ?, updated_at = ? WHERE id = ?').bind(active, nowISO(), e.id),
      ...(active ? [] : [ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(e.id)]),
      auditStmt(ctx, active ? 'إعادة تفعيل حساب' : 'إيقاف حساب', { entity: 'user', entity_id: e.id, label: e.full_name }),
    ]);
    return json({ ok: true });
  },
  // The account disappears and cannot sign in, but past sales and visits keep the employee's name.
  'DELETE /api/employees/:id': async (ctx) => {
    need(ctx, 'employees.manage');
    const e = await loadUser(ctx, ctx.params.id); assertCanManage(ctx, e);
    if (e.id === ctx.user.id) throw bad('لا يمكنك حذف حسابك');
    if (isFull(e)) await assertNotLastAdmin(ctx, e.id);
    const now = nowISO();
    await ctx.db.batch([
      ctx.db.prepare('UPDATE users SET active = 0, deleted_at = ?, username = username || ? , email = NULL, updated_at = ? WHERE id = ?').bind(now, `#${e.id}`, now, e.id),
      ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(e.id),
      ctx.db.prepare('UPDATE salons SET assigned_to = NULL, updated_at = ? WHERE assigned_to = ?').bind(now, e.id),
      auditStmt(ctx, 'حذف موظف', { entity: 'user', entity_id: e.id, label: e.full_name, before: { username: e.username, email: e.email, role: e.role_name } }),
    ]);
    return json({ ok: true });
  },
  'POST /api/employees/:id/reset-password': async (ctx) => {
    need(ctx, 'employees.manage');
    const e = await loadUser(ctx, ctx.params.id); assertCanManage(ctx, e);
    const b = await readJson(ctx.req); validatePassword(b.password);
    await ctx.db.batch([
      ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?').bind(await hashPassword(b.password), nowISO(), e.id),
      ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(e.id),
      ctx.db.prepare('DELETE FROM login_attempts WHERE key IN (?, ?)').bind(e.username, e.email || ''),
      auditStmt(ctx, 'إعادة تعيين كلمة المرور', { entity: 'user', entity_id: e.id, label: e.full_name }),
    ]);
    return json({ ok: true });
  },

  // ---- Roles ----
  'GET /api/roles': async (ctx) => {
    needAny(ctx, 'employees.permissions', 'employees.create');
    const { results } = await ctx.db.prepare('SELECT r.*, (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = r.id) AS permissions, (SELECT COUNT(*) FROM users WHERE role_id = r.id AND deleted_at IS NULL) AS users FROM roles r ORDER BY r.is_system DESC, r.created_at, r.name').all();
    return json({ items: results.map((r) => ({ ...r, permissions: JSON.parse(r.permissions) })) });
  },
  'POST /api/roles': async (ctx) => saveRole(ctx, null),
  'PUT /api/roles/:id': async (ctx) => saveRole(ctx, ctx.params.id),
  'DELETE /api/roles/:id': async (ctx) => {
    need(ctx, 'employees.permissions');
    const r = await ctx.db.prepare('SELECT r.*, (SELECT COUNT(*) FROM users WHERE role_id = r.id) AS n FROM roles r WHERE id = ?').bind(ctx.params.id).first();
    if (!r) throw notFound(); if (r.is_system) throw bad('لا يمكن حذف دور مدير النظام');
    if (r.n) throw bad(`هذا الدور مرتبط بعدد ${r.n} من الحسابات، انقلها إلى دور آخر أولاً`);
    await ctx.db.batch([ctx.db.prepare('DELETE FROM role_permissions WHERE role_id = ?').bind(r.id), ctx.db.prepare('DELETE FROM roles WHERE id = ?').bind(r.id), auditStmt(ctx, 'حذف دور', { entity: 'role', entity_id: r.id, label: r.name })]);
    return json({ ok: true });
  },
};

async function saveRole(ctx, id) {
  need(ctx, 'employees.permissions');
  const b = await readJson(ctx.req); const name = reqStr(b.name, 'اسم الدور', 60), now = nowISO();
  const perms = [...new Set((Array.isArray(b.permissions) ? b.permissions : []).filter((p) => p in PERMISSIONS))];
  assertCanGrant(ctx, perms);
  if (await ctx.db.prepare('SELECT 1 FROM roles WHERE name = ? AND id != ?').bind(name, id || '').first()) throw new HttpError(409, 'يوجد دور بهذا الاسم');
  let old = null;
  if (id) {
    old = await ctx.db.prepare('SELECT r.*, (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = r.id) AS p FROM roles r WHERE id = ?').bind(id).first();
    if (!old) throw notFound(); if (old.is_system) throw bad('دور مدير النظام كامل الصلاحيات ولا يُعدّل');
    if (id === ctx.user.role_id && !isFull(ctx.user)) throw bad('لا يمكنك تعديل دورك');
    assertCanGrant(ctx, JSON.parse(old.p)); // cannot weaken a role stronger than yourself
  }
  const rid = id || newId('role_');
  await ctx.db.batch([
    id ? ctx.db.prepare('UPDATE roles SET name = ?, description = ?, updated_at = ? WHERE id = ?').bind(name, str(b.description, 200), now, rid)
      : ctx.db.prepare('INSERT INTO roles (id, name, description, created_at, updated_at) VALUES (?,?,?,?,?)').bind(rid, name, str(b.description, 200), now, now),
    ctx.db.prepare('DELETE FROM role_permissions WHERE role_id = ?').bind(rid),
    ...bulkInsert(ctx.db, 'role_permissions', perms.map((permission) => ({ role_id: rid, permission }))),
    auditStmt(ctx, id ? 'تعديل دور' : 'إنشاء دور', { entity: 'role', entity_id: rid, label: name, before: old && { name: old.name, permissions: JSON.parse(old.p) }, after: { name, permissions: perms } }),
  ]);
  return json({ id: rid });
}
export { dropFile };
