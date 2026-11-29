// بيت الطيب – الخادم (Cloudflare Pages advanced mode)
// Bindings المطلوبة: DB (D1: beit-altayeb) و MEDIA (KV: beit-altayeb-media)
// كل الصلاحيات تُفحص هنا في الخادم؛ الواجهة لا تُعتمد للأمان.

const SESSION_COOKIE = 'bt_session';
const SESSION_DAYS = 30;
const PBKDF2_ITER = 100000;
const OWNER_ONLY = ['roles.manage', 'accounts.disable', 'settings.manage', 'privacy.manage', 'export'];
const CONTENT_COLLS = ['news', 'events', 'achievements', 'archive', 'births', 'condolences'];
const REQ_KINDS = ['link', 'profile', 'edit', 'achievement', 'news', 'event', 'birth'];
const REQ_PERM = { relclaim: 'requests.review', link: 'accounts.link', profile: 'profiles.manage', photo: 'photos.manage', edit: 'tree.edit', achievement: 'achievements.manage', news: 'news.manage', event: 'events.manage', birth: 'births.manage' };
const SCOPED_KINDS = new Set(['link', 'profile', 'photo', 'edit', 'birth', 'relclaim']);
const REQ_AR = { relclaim: 'توثيق صلة قرابة', link: 'ربط حساب', profile: 'تعديل ملف شخصي', photo: 'إضافة صورة', edit: 'تعديل الشجرة/العلاقات', achievement: 'إضافة إنجاز', news: 'نشر خبر', event: 'إضافة مناسبة', birth: 'إعلان مولود' };
const SECTION_AR = { news: 'الأخبار', events: 'المناسبات', achievements: 'الإنجازات', archive: 'الأرشيف', births: 'المواليد', condolences: 'التعازي' };

/* ---------------- أدوات ---------------- */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const now = () => new Date().toISOString();
const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const deny = (m = 'غير مصرح') => { throw new HttpError(403, m); };
const bad = (m = 'طلب غير صالح') => { throw new HttpError(400, m); };
function b64u(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
const rid = (n = 16) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const sid = () => Date.now().toString(36) + rid(5).replace(/[-_]/g, 'x').toLowerCase();
async function sha256(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function hashPw(pw, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITER }, key, 256);
  return b64u(new Uint8Array(bits));
}
function safeEq(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
const pj = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const str = (v, max = 4000) => (v == null ? '' : String(v)).slice(0, max);
const validEmail = e => /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/.test(e || '');
function cookie(req, name) { const c = req.headers.get('cookie') || ''; for (const p of c.split(/;\s*/)) { const i = p.indexOf('='); if (i > 0 && p.slice(0, i) === name) return decodeURIComponent(p.slice(i + 1)); } return null; }

/* ---------------- السياق والصلاحيات ---------------- */
async function getSettings(env) { const r = await env.DB.prepare("SELECT value FROM settings WHERE key='site'").first(); return pj(r && r.value, {}) || {}; }
async function rolePermsMap(env) { const { results } = await env.DB.prepare('SELECT role,perm FROM role_permissions').all(); const m = {}; for (const r of results) (m[r.role] = m[r.role] || []).push(r.perm); return m; }
async function allPerms(env) { const { results } = await env.DB.prepare('SELECT code FROM permissions').all(); return results.map(r => r.code); }

async function loadCtx(req, env) {
  const ctx = { env, user: null, perms: new Set(), role: 'visitor', branchRoot: null, scopes: [], _fathers: null };
  const tok = cookie(req, SESSION_COOKIE);
  if (tok) {
    const th = await sha256(tok);
    const row = await env.DB.prepare('SELECT u.* , s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').bind(th).first();
    if (row && row.expires_at > now()) { ctx.user = row; ctx.tokenHash = th; }
  }
  if (ctx.user) await computePerms(ctx);
  return ctx;
}
async function computePerms(ctx) {
  const env = ctx.env, u = ctx.user;
  if (u.is_super) { ctx.perms = new Set(await allPerms(env)); ctx.role = 'super'; return; }
  if (u.status !== 'active') { ctx.role = 'pending'; return; }
  ctx.role = 'member';
  const r = await env.DB.prepare('SELECT * FROM user_roles WHERE user_id=?').bind(u.id).first();
  if (!r || !r.active) return;
  const rp = await env.DB.prepare('SELECT perm FROM role_permissions WHERE role=?').bind(r.role).all();
  const s = new Set(rp.results.map(x => x.perm));
  for (const p of pj(r.perms_add, [])) if (!OWNER_ONLY.includes(p)) s.add(p);
  for (const p of pj(r.perms_remove, [])) s.delete(p);
  for (const p of OWNER_ONLY) s.delete(p);
  const sc = pj(r.scopes, null); ctx.scopes = Array.isArray(sc) && sc.length ? sc.map(String) : (r.branch_root ? [String(r.branch_root)] : []);
  ctx.perms = s; ctx.role = r.role; ctx.branchRoot = ctx.scopes[0] || null;
}
const isActive = ctx => !!(ctx.user && (ctx.user.is_super || ctx.user.status === 'active'));
const isSuper = ctx => !!(ctx.user && ctx.user.is_super);
const isStaff = ctx => isSuper(ctx) || ctx.perms.size > 0;
const isVerified = ctx => !!(ctx.user && ctx.user.person_id);
async function fathers(ctx) {
  if (!ctx._fathers) { const { results } = await ctx.env.DB.prepare('SELECT id,father_id FROM persons').all(); ctx._fathers = new Map(results.map(r => [r.id, r.father_id])); }
  return ctx._fathers;
}
async function isUnder(ctx, pid, root) { const f = await fathers(ctx); let x = String(pid), g = 0; while (x && g++ < 80) { if (x === String(root)) return true; x = f.get(x); } return false; }
async function can(ctx, perm, pid) {
  if (!isActive(ctx) || !ctx.perms.has(perm)) return false;
  if (isSuper(ctx) || !ctx.scopes.length || pid === undefined) return true;
  if (pid == null) return false;
  return inScope(ctx, pid);
}
async function inScope(ctx, pid) { for (const root of ctx.scopes) if (await isUnder(ctx, pid, root)) return true; return false; }
async function need(ctx, perm, pid, what) {
  if (await can(ctx, perm, pid)) return;
  await audit(ctx, { action: 'محاولة مرفوضة: ' + (what || perm), type: 'denied', section: 'الحماية', person: pid || null, ok: 0, data: { perm, pid: pid ?? null } });
  deny(ctx.perms.has(perm) ? 'العملية خارج نطاق فرعك' : 'لا تملك الصلاحية المطلوبة');
}
async function audit(ctx, { action, type, section, person, ok = 1, data }) {
  await ctx.env.DB.prepare('INSERT INTO audit_log(at,user_id,user_name,action,type,section,person_id,ok,data) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(now(), ctx.user ? ctx.user.id : null, ctx.user ? (ctx.user.name || ctx.user.email) : null, str(action, 300), type || 'log', section || '', person != null ? String(person) : null, ok ? 1 : 0, data == null ? null : JSON.stringify(data).slice(0, 20000)).run();
}

/* ---------------- المصادقة ---------------- */
async function newSession(env, userId) {
  const tok = rid(32); const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)').bind(await sha256(tok), userId, now(), exp).run();
  return `${SESSION_COOKIE}=${encodeURIComponent(tok)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
const clearCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
function checkPw(p) { if (typeof p !== 'string' || p.length < 8 || p.length > 200) bad('كلمة المرور يجب أن تكون 8 أحرف على الأقل'); }

async function authRoutes(req, env, ctx, path, body) {
  const DB = env.DB;
  if (path === '/api/auth/state') {
    const s = await DB.prepare('SELECT count(*) c FROM users WHERE is_super=1').first();
    const setting = await getSettings(env);
    return J({ setupNeeded: !s.c, registration: setting.registration || 'approval', siteName: setting.siteName || 'بيت الطيب' });
  }
  if (path === '/api/auth/setup') { // إنشاء المدير الأعلى مرة واحدة فقط برمز الإعداد
    const s = await DB.prepare('SELECT count(*) c FROM users WHERE is_super=1').first(); if (s.c) deny('تم إعداد المدير الأعلى مسبقاً');
    const code = await DB.prepare("SELECT value FROM settings WHERE key='setup_code_hash'").first();
    if (!code || !safeEq(await sha256(str(body.code, 200).trim()), code.value)) { await new Promise(r => setTimeout(r, 800)); deny('رمز الإعداد غير صحيح'); }
    const email = str(body.email, 254).trim().toLowerCase(); if (!validEmail(email)) bad('بريد غير صالح'); checkPw(body.password);
    const salt = rid(16), id = 'u' + sid();
    await DB.batch([
      DB.prepare("INSERT INTO users(id,email,name,pass_hash,pass_salt,status,is_super,person_id,created_at) VALUES (?,?,?,?,?,'active',1,?,?)").bind(id, email, str(body.name, 120), await hashPw(body.password, salt), salt, body.personId ? String(body.personId) : null, now()),
      DB.prepare("DELETE FROM settings WHERE key='setup_code_hash'")]);
    ctx.user = { id, name: str(body.name, 120), email };
    await audit(ctx, { action: 'إنشاء حساب المدير الأعلى', type: 'setup', section: 'الحماية' });
    return J({ ok: true }, 200, { 'set-cookie': await newSession(env, id) });
  }
  if (path === '/api/auth/login') {
    const email = str(body.email, 254).trim().toLowerCase();
    const la = await DB.prepare('SELECT * FROM login_attempts WHERE email=?').bind(email).first();
    if (la && la.locked_until && la.locked_until > now()) deny('تم إيقاف الدخول مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ١٥ دقيقة.');
    const u = await DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    const ok = u && u.pass_hash && safeEq(await hashPw(str(body.password, 200), u.pass_salt), u.pass_hash);
    if (!ok) {
      const fails = (la ? la.fails : 0) + 1;
      await DB.prepare('INSERT INTO login_attempts(email,fails,locked_until) VALUES (?,?,?) ON CONFLICT(email) DO UPDATE SET fails=excluded.fails, locked_until=excluded.locked_until')
        .bind(email, fails >= 8 ? 0 : fails, fails >= 8 ? new Date(Date.now() + 15 * 6e4).toISOString() : null).run();
      throw new HttpError(401, 'البريد أو كلمة المرور غير صحيحة');
    }
    if (u.status === 'disabled') deny('تم تعطيل هذا الحساب. تواصل مع إدارة الموقع.');
    await DB.batch([DB.prepare('DELETE FROM login_attempts WHERE email=?').bind(email), DB.prepare('UPDATE users SET last_login=? WHERE id=?').bind(now(), u.id), DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now())]);
    return J({ ok: true }, 200, { 'set-cookie': await newSession(env, u.id) });
  }
  if (path === '/api/auth/logout') { if (ctx.tokenHash) await DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(ctx.tokenHash).run(); return J({ ok: true }, 200, { 'set-cookie': clearCookie }); }
  if (path === '/api/auth/register') {
    const s = await getSettings(env); const email = str(body.email, 254).trim().toLowerCase(); const name = str(body.name, 120).trim();
    if (!validEmail(email)) bad('بريد غير صالح'); if (!name) bad('الاسم مطلوب'); checkPw(body.password);
    const pol = await currentPolicy(DB);
    if (!pol || body.acceptPolicy !== true) bad(POLICY_REQUIRED_MSG);
    if (str(body.policyVersion, 20) !== pol.version) bad('تم تحديث سياسة الخصوصية؛ أعد تحميل الصفحة واقرأ الإصدار الحالي ثم وافق عليه.');
    let inv = null;
    if (body.invite) { inv = await DB.prepare('SELECT * FROM invites WHERE token_hash=? AND used_by IS NULL').bind(await sha256(str(body.invite, 200))).first(); if (!inv) bad('رابط الدعوة غير صالح أو مستخدم'); if (inv.email && inv.email !== email) bad('هذه الدعوة مخصصة لبريد آخر: ' + inv.email); }
    else if ((s.registration || 'approval') === 'invite') deny('التسجيل متاح بالدعوة فقط');
    if (await DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) bad('هذا البريد مسجل مسبقاً');
    const id = 'u' + sid(), salt = rid(16); const status = inv || s.registration === 'open' ? 'active' : 'pending';
    const stmts = [DB.prepare('INSERT INTO users(id,email,name,pass_hash,pass_salt,status,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, email, name, await hashPw(body.password, salt), salt, status, now()),
      DB.prepare("INSERT INTO policy_acceptances(user_id,version,accepted,accepted_at,context,ip,user_agent) VALUES (?,?,1,?,'register',?,?)").bind(id, pol.version, now(), req.headers.get('cf-connecting-ip') || '', str(req.headers.get('user-agent'), 300))];
    if (inv) {
      stmts.push(DB.prepare('UPDATE invites SET used_by=?,used_at=? WHERE token_hash=?').bind(id, now(), inv.token_hash));
      if (inv.role && inv.role !== 'member') stmts.push(DB.prepare('INSERT INTO user_roles(user_id,role,branch_root,scopes,perms_add,perms_remove,active,updated_at,updated_by) VALUES (?,?,?,?,?,?,1,?,?)').bind(id, inv.role, inv.branch_root, inv.branch_root ? JSON.stringify([inv.branch_root]) : null, inv.perms_add, inv.perms_remove, now(), inv.created_by));
      if (inv.person_id && !(await DB.prepare('SELECT 1 FROM users WHERE person_id=?').bind(inv.person_id).first())) stmts.push(DB.prepare('UPDATE users SET person_id=? WHERE id=?').bind(inv.person_id, id));
    }
    await DB.batch(stmts);
    ctx.user = { id, name, email };
    await audit(ctx, { action: inv ? 'تسجيل بدعوة (' + (inv.role || 'member') + ')' : 'تسجيل حساب جديد', type: 'register', section: 'الحسابات' });
    return J({ ok: true, status }, 200, { 'set-cookie': await newSession(env, id) });
  }
  if (path === '/api/auth/reset') {
    checkPw(body.password); const r = await DB.prepare('SELECT * FROM resets WHERE token_hash=? AND used=0').bind(await sha256(str(body.token, 200))).first();
    if (!r || r.expires_at < now()) bad('رابط إعادة التعيين غير صالح أو منتهي');
    const salt = rid(16);
    await DB.batch([DB.prepare('UPDATE users SET pass_hash=?,pass_salt=? WHERE id=?').bind(await hashPw(body.password, salt), salt, r.user_id), DB.prepare('UPDATE resets SET used=1 WHERE token_hash=?').bind(r.token_hash), DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(r.user_id)]);
    ctx.user = { id: r.user_id, name: null, email: null }; await audit(ctx, { action: 'إعادة تعيين كلمة المرور', type: 'reset', section: 'الحسابات' });
    return J({ ok: true });
  }
  if (path === '/api/auth/password') {
    if (!ctx.user) deny(); checkPw(body.password);
    if (!safeEq(await hashPw(str(body.current, 200), ctx.user.pass_salt), ctx.user.pass_hash)) bad('كلمة المرور الحالية غير صحيحة');
    const salt = rid(16); await DB.batch([DB.prepare('UPDATE users SET pass_hash=?,pass_salt=? WHERE id=?').bind(await hashPw(body.password, salt), salt, ctx.user.id), DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash!=?').bind(ctx.user.id, ctx.tokenHash)]);
    return J({ ok: true });
  }
  return null;
}

/* ---------------- تجهيز البيانات للعرض حسب الصلاحيات ---------------- */
function spousesOf(p, mar, visible) {
  // الأزواج المسجّلون في الموسوعة يأتون من جدول marriages (علاقة حقيقية في الاتجاهين)،
  // والأسماء المكتوبة يدوياً لأشخاص غير مسجلين تبقى في حقل spouses كما هي.
  const out = (pj(p.spouses, []) || []).filter(x => x && !x.personId);
  for (const o of (mar && mar.get(String(p.id))) || []) if (!visible || visible.has(o)) out.push({ personId: o });
  return out;
}
function personOut(p, ctx, s, mar, visible) {
  const staff = isStaff(ctx), priv = pj(p.privacy, {}) || {};
  const o = { id: p.id, name: p.name, father: p.father_id, mother: p.mother_id, gender: p.gender, base: !!p.base, external: !!p.external, deceased: !!p.deceased, deathDate: p.death_date || null, minor: !!p.minor, spouses: spousesOf(p, mar, visible) };
  if (staff) Object.assign(o, { review: !!p.review, note: p.note || '', privacy: priv, hidden: !!p.hidden, birthDate: p.birth_date || null, photoId: p.photo_key || null });
  else {
    const self = ctx.user && String(ctx.user.person_id) === String(p.id);
    if (priv.nameMode && !self) { o.name = maskName(p.name, priv); o.nameMasked = priv.nameMode; }
    if (!priv.birth && !(p.minor && s.hideMinorPhotos !== false && !isVerified(ctx))) o.birthDate = p.birth_date || null;
    if (!priv.photo && !(p.minor && s.hideMinorPhotos !== false && !isVerified(ctx))) o.photoId = p.photo_key || null;
    if (priv.children) o.privacy = { children: true };
    if (priv.profile && !self) o.profileHidden = true;
  }
  return o;
}
function visLevel(prof, key, s) { const a = pj(prof.admin_visibility, {}) || {}, v = pj(prof.visibility, {}) || {}; return a[key] || v[key] || ((key === 'contact' || key === 'birth') ? (s.contactDefault || 'linked') : 'members'); }
function canSee(level, ctx) { return level === 'members' ? true : level === 'linked' ? isVerified(ctx) : false; }
const JOB_KEYS = ['degree', 'university', 'major', 'job', 'employer', 'skills', 'experience'];
function profileOut(prof, u, ctx, s, personRow, inScope) {
  const own = ctx.user && ctx.user.id === u.id, staff = !!inScope;
  const d = pj(prof.data, {}) || {}; const out = { uid: u.id };
  const full = own || staff; const priv = pj(personRow && personRow.privacy, {}) || {};
  const restricted = !full && s.profilesVerifiedOnly && !isVerified(ctx);
  const see = k => full || (!restricted && canSee(visLevel(prof, k, s), ctx));
  if (!restricted || full) { out.bio = d.bio || ''; out.cv = d.cv || ''; }
  if (see('birth') && !priv.birth) out.birthDate = d.birthDate || '';
  if (see('city')) out.city = d.city || '';
  if (see('job')) for (const k of JOB_KEYS) out[k] = d[k] || '';
  if (see('contact') && !priv.contact) { out.phone = d.phone || ''; out.email = d.email || ''; out.social = d.social || {}; }
  if (full) out.visibility = { ...(pj(prof.visibility, {}) || {}) }; if (staff) out.adminVisibility = pj(prof.admin_visibility, {}) || {};
  out.visibility = out.visibility || {}; out.visibility.children = see('children') ? 'members' : 'hidden';
  const minorBlock = personRow && personRow.minor && s.hideMinorPhotos !== false && !isVerified(ctx) && !staff;
  if (prof.photo_key && !priv.photo && !minorBlock) {
    const st = prof.photo_status || 'approved';
    if ((st === 'approved' && see('photo')) || ((own || staff) && st !== 'removed')) out.photo = { id: prof.photo_key, status: st, at: prof.photo_at };
  }
  const gh = pj(prof.gallery_hidden, []) || [];
  out.gallery = (pj(prof.gallery, []) || []).filter(g => own || staff || (g.visible !== false && !gh.includes(g.id))).map(g => ({ ...g, adminHidden: gh.includes(g.id) }));
  return out;
}
async function dataFor(ctx) {
  const env = ctx.env, DB = env.DB, s = await getSettings(env);
  const me = ctx.user ? { id: ctx.user.id, name: ctx.user.name, email: ctx.user.email, status: ctx.user.is_super ? 'active' : ctx.user.status, isSuper: !!ctx.user.is_super, role: ctx.role, perms: [...ctx.perms], branchRoot: ctx.branchRoot, scopes: ctx.scopes, personId: ctx.user.person_id } : null;
  const superRow = await DB.prepare('SELECT id FROM users WHERE is_super=1').first();
  const base = { me, ownerId: superRow ? superRow.id : null, settings: publicSettings(s, ctx), setupNeeded: !superRow };
  if (!isActive(ctx)) {
    if (!s.publicTree) return base;
    const { results } = await DB.prepare('SELECT id,name,father_id,gender,privacy FROM persons WHERE hidden=0').all();
    return { ...base, persons: results.map(p => { const pv = pj(p.privacy, {}) || {}; return { id: p.id, name: maskName(p.name, pv), ...(pv.nameMode ? { nameMasked: pv.nameMode } : {}), father: p.father_id, gender: p.gender, base: true }; }), branches: (await DB.prepare('SELECT root_id root,name FROM branches ORDER BY sort').all()).results, publicOnly: true };
  }
  const staff = isStaff(ctx);
  const [pr, br, users, profs, cont, rs, myReq, mr, reads, mp, rc] = await DB.batch([
    DB.prepare(staff ? 'SELECT * FROM persons' : 'SELECT * FROM persons WHERE hidden=0'),
    DB.prepare('SELECT root_id root,name FROM branches ORDER BY sort,name'),
    DB.prepare("SELECT id,person_id FROM users WHERE person_id IS NOT NULL AND (status='active' OR is_super=1)"),
    DB.prepare('SELECT * FROM profiles'),
    DB.prepare('SELECT id,coll,data,updated_at FROM content WHERE deleted=0'),
    DB.prepare('SELECT event_id, count(*) c, sum(CASE WHEN user_id=? THEN 1 ELSE 0 END) mine FROM rsvp GROUP BY event_id').bind(ctx.user.id),
    DB.prepare('SELECT * FROM requests WHERE user_id=? ORDER BY created_at DESC LIMIT 200').bind(ctx.user.id),
    DB.prepare('SELECT a_id,b_id FROM marriages'),
    DB.prepare('SELECT news_id FROM news_reads WHERE user_id=?').bind(ctx.user.id),
    DB.prepare('SELECT opt_in FROM mail_prefs WHERE user_id=?').bind(ctx.user.id),
    DB.prepare("SELECT c.holder_id h,c.field f,c.value v,c.source s,c.created_at a,c.decided_at d,u.name bn,x.name dn FROM relation_claims c LEFT JOIN users u ON u.id=c.created_by LEFT JOIN users x ON x.id=c.decided_by WHERE c.status='applied'")]);
  const mar = new Map(); const addM = (a, b) => { if (!mar.has(a)) mar.set(a, []); mar.get(a).push(b); };
  for (const m of mr.results) { addM(String(m.a_id), String(m.b_id)); addM(String(m.b_id), String(m.a_id)); }
  const visible = new Set(pr.results.map(p => String(p.id)));
  const personById = new Map(pr.results.map(p => [p.id, p]));
  const links = {}; const linkedUsers = new Map();
  for (const u of users.results) { links[u.id] = { personId: u.person_id }; linkedUsers.set(u.id, u); }
  const profiles = {};
  const fullSet = new Set(); if (staff) { const canAll = isSuper(ctx) || !ctx.scopes.length; for (const u of linkedUsers.values()) if (canAll || await inScope(ctx, u.person_id)) fullSet.add(u.id); }
  for (const p of profs.results) { const u = linkedUsers.get(p.user_id) || (p.user_id === ctx.user.id ? { id: ctx.user.id, person_id: ctx.user.person_id } : null); if (!u) continue; { const pr0 = personById.get(u.person_id); const pv0 = pj(pr0 && pr0.privacy, {}) || {}; if (pv0.profile && !staff && u.id !== ctx.user.id) continue; } profiles[u.id] = profileOut(p, u, ctx, s, personById.get(u.person_id), fullSet.has(u.id)); }
  const content = Object.fromEntries(CONTENT_COLLS.map(c => [c, {}]));
  const newsAdmin = await can(ctx, 'news.manage'), nowIso = now();
  for (const c of cont.results) { const d = pj(c.data, {}) || {};
    if (c.coll === 'news' && !newsAdmin && (d.status === 'draft' || (d.publishAt && d.publishAt > nowIso))) continue; // المسودات والمجدولة لا تصل لغير المشرفين
    if (c.coll === 'archive' && ((d.visibility === 'admins' && !staff) || (d.visibility === 'verified' && !staff && !isVerified(ctx)))) continue; if (content[c.coll]) content[c.coll][c.id] = { ...d, _at: c.updated_at }; }
  const rsvp = {}; for (const r of rs.results) rsvp[r.event_id] = { count: r.c, mine: !!r.mine };
  const out = { ...base, persons: pr.results.map(p => personOut(p, ctx, s, mar, visible)), branches: br.results, links, profiles, content, rsvp,
    // مصدر كل رابط موثّق: عضو أو مشرف (الأسماء تظهر للإدارة فقط)
    edgeSrc: Object.fromEntries(rc.results.map(c => [c.h + '|' + c.f + (c.f === 'spouse' ? '|' + c.v : ''), { s: c.s, at: c.d || c.a, ...(staff ? { by: c.bn, ap: c.dn } : {}) }])),
    badges: await badgesData(env, s), policyPending: await policyPendingFor(DB, ctx.user.id),
    newsRead: reads.results.map(r => r.news_id), mailOptIn: !!(mp.results[0] && mp.results[0].opt_in), canMail: canMail(ctx),
    myRequests: myReq.results.map(r => ({ id: r.id, kind: r.kind, payload: pj(r.payload, {}), note: r.note, status: r.status, decisionNote: r.decision_note, at: r.created_at })) };
  if (staff) out.rolePerms = await rolePermsMap(env);
  if (isSuper(ctx)) { out.permissions = (await DB.prepare('SELECT * FROM permissions').all()).results; out.roles = (await DB.prepare('SELECT * FROM roles ORDER BY sort').all()).results; }
  return out;
}
function publicSettings(s, ctx) { const o = { ...s }; if (!isSuper(ctx)) { delete o.setup; } return o; }

/* ---------------- عمليات الإدارة ---------------- */
const PERSON_FIELDS = { external: 'external', name: 'name', father: 'father_id', mother: 'mother_id', gender: 'gender', deceased: 'deceased', deathDate: 'death_date', minor: 'minor', spouses: 'spouses', note: 'note', hidden: 'hidden', birthDate: 'birth_date', photoId: 'photo_key', privacy: 'privacy' };
async function personSet(ctx, id, patch, summary) {
  const DB = ctx.env.DB; id = str(id, 40); if (!/^[a-z0-9]+$/i.test(id)) bad('معرف غير صالح');
  const cur = await DB.prepare('SELECT * FROM persons WHERE id=?').bind(id).first();
  const keys = Object.keys(patch || {}).filter(k => k in PERSON_FIELDS || k === 'reviewed'); if (!keys.length) bad('لا توجد تغييرات');
  if (!cur) { if (!/^n[a-z0-9]+$/.test(id)) bad('معرف فرد جديد غير صالح');
    if (patch.external) { if (!patch.name) bad('الاسم مطلوب'); await need(ctx, 'persons.add', patch.father ? String(patch.father) : undefined, 'إضافة شخص من خارج النسب'); }
    else { if (!patch.name || !patch.father) bad('الاسم والأب مطلوبان'); await need(ctx, 'persons.add', String(patch.father), 'إضافة فرد'); } }
  else if ('external' in patch) { await need(ctx, 'tree.edit', id, 'تغيير نوع الانتماء'); if (patch.father) await need(ctx, 'tree.edit', String(patch.father), 'نقل فرد إلى أب خارج النطاق'); if (!patch.external && !cur.father_id && !(patch.father)) bad('الشخص من النسب يحتاج أباً'); }
  else if (patch.hidden) { await need(ctx, 'persons.delete', id, 'حذف فرد'); if (await DB.prepare('SELECT 1 FROM persons WHERE father_id=? AND hidden=0').bind(id).first()) bad('لا يمكن حذف فرد له أبناء'); }
  else if (keys.every(k => k === 'photoId')) await need(ctx, 'photos.manage', id, 'تغيير صورة فرد');
  else { await need(ctx, 'tree.edit', id, 'تعديل بيانات فرد'); if (patch.father) await need(ctx, 'tree.edit', String(patch.father), 'نقل فرد إلى أب خارج النطاق'); }
  if ('privacy' in patch && !isSuper(ctx)) { const cp = pj(cur && cur.privacy, {}) || {}, np = patch.privacy || {};
    if ((cp.nameMode || null) !== (np.nameMode || null) || (cp.alias || null) !== (np.alias || null) || !!cp.profile !== !!np.profile) deny('إخفاء الاسم أو الملف يقرره منشئ الموقع عبر طلبات الخصوصية'); }
  let spouseIds = null;
  if ('spouses' in patch) { // الأزواج المختارون من الموسوعة يُحفظون كعلاقة حقيقية في جدول marriages
    spouseIds = [...new Set((Array.isArray(patch.spouses) ? patch.spouses : []).filter(x => x && x.personId).map(x => String(x.personId)))];
    for (const o of spouseIds) {
      if (o === id) bad('لا يمكن تزويج الشخص بنفسه');
      const t = await DB.prepare('SELECT id,external FROM persons WHERE id=?').bind(o).first(); if (!t) bad('الزوج/الزوجة المحدد غير موجود');
      if (!t.external && !(await can(ctx, 'tree.edit', o))) await need(ctx, 'tree.edit', o, 'ربط زواج بشخص خارج النطاق');
    }
    patch.spouses = patch.spouses ? patch.spouses.filter(x => x && !x.personId && x.name).map(x => ({ name: str(x.name, 120) })) : [];
  }
  for (const r of ['father', 'mother']) if (patch[r]) {
    const t = await DB.prepare('SELECT id,name,gender FROM persons WHERE id=?').bind(String(patch[r])).first(); if (!t) bad('الشخص المحدد غير موجود');
    if (String(patch[r]) === id) bad('لا يمكن أن يكون الشخص والد نفسه');
    if (r === 'mother' && t.gender === 'm') bad(t.name + ' مسجّل ذكراً ولا يمكن أن يكون أماً');
    if (r === 'father' && t.gender === 'f') bad(t.name + ' مسجّلة أنثى ولا يمكن أن تكون أباً');
    if (cur && await isDescendant(DB, id, String(patch[r]))) bad('لا يمكن أن يكون الأب أو الأم من نسل الشخص نفسه (عبر الأب أو الأم)');
  }
  const cols = [], vals = [];
  for (const k of keys) {
    if (k === 'reviewed') { cols.push('review'); vals.push(patch.reviewed ? 0 : 1); continue; }
    let v = patch[k]; const c = PERSON_FIELDS[k];
    if (['deceased', 'minor', 'hidden', 'external'].includes(k)) v = v ? 1 : 0;
    else if (k === 'spouses' || k === 'privacy') v = v ? JSON.stringify(v).slice(0, 4000) : null;
    else if (k === 'gender') v = ['m', 'f', 'u'].includes(v) ? v : 'm';
    else v = v == null || v === '' ? null : str(v, k === 'note' ? 2000 : 200);
    if (k === 'name' && !v) bad('الاسم مطلوب');
    cols.push(c); vals.push(v);
  }
  cols.push('updated_at', 'updated_by'); vals.push(now(), ctx.user.id);
  if (cur) await DB.prepare(`UPDATE persons SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).bind(...vals, id).run();
  else await DB.prepare(`INSERT INTO persons(id,${cols.join(',')},base) VALUES (?,${cols.map(() => '?').join(',')},0)`).bind(id, ...vals).run();
  ctx._fathers = null;
  let marBefore = null;
  if (spouseIds) {
    const { results } = await DB.prepare('SELECT a_id,b_id FROM marriages WHERE a_id=? OR b_id=?').bind(id, id).all();
    marBefore = results.map(r => String(r.a_id) === id ? String(r.b_id) : String(r.a_id));
    const stmts = [];
    for (const o of marBefore) if (!spouseIds.includes(o)) stmts.push(DB.prepare('DELETE FROM marriages WHERE a_id=? AND b_id=?').bind(...(id < o ? [id, o] : [o, id])));
    for (const o of spouseIds) if (!marBefore.includes(o)) stmts.push(DB.prepare('INSERT OR IGNORE INTO marriages(a_id,b_id,created_at,created_by) VALUES (?,?,?,?)').bind(...(id < o ? [id, o] : [o, id]), now(), ctx.user.id));
    if (stmts.length) await DB.batch(stmts);
  }
  for (const f of ['father', 'mother']) if (f in patch && patch[f] && String(patch[f]) !== String((cur && cur[FIELD_COL[f]]) || '')) {
    const cid = await recordClaim(DB, { relation: f, subject: id, target: String(patch[f]), holder: id, field: f, value: String(patch[f]), prev: cur ? cur[FIELD_COL[f]] : null, status: 'applied', source: 'admin', by: ctx.user.id, decidedBy: ctx.user.id });
    await DB.prepare("UPDATE relation_claims SET status='superseded' WHERE holder_id=? AND field=? AND status='applied' AND id<>?").bind(id, f, cid).run();
  }
  if (spouseIds) for (const o of spouseIds) if (!marBefore.includes(o)) await recordClaim(DB, { relation: 'spouse', subject: id, target: o, holder: id, field: 'spouse', value: o, status: 'applied', source: 'admin', by: ctx.user.id, decidedBy: ctx.user.id });
  const before = cur ? Object.fromEntries(keys.map(k => [k, k === 'reviewed' ? !cur.review : cur[PERSON_FIELDS[k]]])) : null;
  await audit(ctx, { action: summary || (cur ? 'تعديل بيانات فرد' : 'إضافة فرد'), type: 'person.set', section: 'شجرة العائلة', person: id, data: { before, patch, ...(spouseIds ? { spousesBefore: marBefore, spousesAfter: spouseIds } : {}) } });
}
async function contentSet(ctx, coll, id, data, summary) {
  if (!CONTENT_COLLS.includes(coll)) bad('قسم غير معروف'); await need(ctx, coll + '.manage', undefined, 'إدارة ' + SECTION_AR[coll]);
  id = str(id || sid(), 60); if (!/^[A-Za-z0-9_:.-]+$/.test(id)) bad('معرف غير صالح');
  const txt = JSON.stringify(data || {}); if (txt.length > 100000) bad('المحتوى كبير جداً');
  const DB = ctx.env.DB;
  await DB.prepare('INSERT INTO content(id,coll,data,created_by,updated_by,updated_at,deleted) VALUES (?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_by=excluded.updated_by,updated_at=excluded.updated_at,deleted=0')
    .bind(id, coll, txt, ctx.user.id, ctx.user.id, now()).run();
  await audit(ctx, { action: summary || ('حفظ في ' + SECTION_AR[coll]), type: 'content.set', section: SECTION_AR[coll], person: (data.personIds || [])[0] || data.personId || data.parentId || null, data: { coll, id, title: data.title || data.name || '' } });
  return id;
}
async function profileMod(ctx, uid, field, value) {
  const DB = ctx.env.DB; const u = await DB.prepare('SELECT id,person_id FROM users WHERE id=?').bind(uid).first(); if (!u || !u.person_id) bad('الحساب غير مرتبط بالشجرة');
  const perm = field === 'gallery' ? 'gallery.manage' : field === 'photo' ? 'photos.manage' : 'profiles.manage';
  await need(ctx, perm, u.person_id, 'تعديل ملف عضو');
  await DB.prepare('INSERT OR IGNORE INTO profiles(user_id,data) VALUES (?,?)').bind(uid, '{}').run();
  if (field === 'photo') {
    const st = ['approved', 'hidden', 'removed', 'pending'].includes(value.status) ? value.status : 'approved';
    if (value.id) await DB.prepare('UPDATE profiles SET photo_key=?,photo_status=?,photo_at=? WHERE user_id=?').bind(str(value.id, 80), st, now(), uid).run();
    else await DB.prepare('UPDATE profiles SET photo_status=? WHERE user_id=?').bind(st, uid).run();
  } else if (field === 'visibility') await DB.prepare('UPDATE profiles SET admin_visibility=? WHERE user_id=?').bind(JSON.stringify(value || {}), uid).run();
  else if (field === 'gallery') await DB.prepare('UPDATE profiles SET gallery_hidden=? WHERE user_id=?').bind(JSON.stringify((value || []).slice(0, 500)), uid).run();
  else bad('حقل غير معروف');
  await audit(ctx, { action: { photo: 'إدارة صورة شخصية: ' + (value.status || ''), visibility: 'فرض إعدادات ظهور على ملف', gallery: 'إخفاء/إظهار صور المعرض' }[field], type: 'profile.mod', section: field === 'gallery' ? 'معرض الصور' : field === 'photo' ? 'الصور' : 'الملفات الشخصية', person: u.person_id, data: { uid, field, value } });
}
async function opRoute(ctx, body) {
  if (!isActive(ctx)) deny(); const DB = ctx.env.DB; const t = body.type, d = body.data || {}, meta = body.meta || {};
  switch (t) {
    case 'person.set': await personSet(ctx, d.id, d.patch || {}, meta.summary); break;
    case 'branches.set': {
      await need(ctx, 'branches.manage', undefined, 'إدارة الفروع'); if (ctx.branchRoot) deny('مشرف الفرع لا يستطيع تعديل قائمة الفروع');
      const list = (d.list || []).slice(0, 200).filter(b => b && b.root && b.name);
      await DB.batch([DB.prepare('DELETE FROM branches'), ...list.map((b, i) => DB.prepare('INSERT OR REPLACE INTO branches(root_id,name,sort) VALUES (?,?,?)').bind(str(b.root, 40), str(b.name, 120), i))]);
      await audit(ctx, { action: meta.summary || 'تحديث الفروع', type: 'branches.set', section: 'الفروع', data: { list } }); break; }
    case 'content.set': await contentSet(ctx, d.coll, d.id, d.data || {}, meta.summary); break;
    case 'content.del': {
      if (!CONTENT_COLLS.includes(d.coll)) bad(); await need(ctx, d.coll + '.manage', undefined, 'حذف محتوى');
      await DB.prepare('UPDATE content SET deleted=1,updated_by=?,updated_at=? WHERE id=? AND coll=?').bind(ctx.user.id, now(), str(d.id, 60), d.coll).run();
      await audit(ctx, { action: meta.summary || 'حذف محتوى', type: 'content.del', section: SECTION_AR[d.coll], data: { coll: d.coll, id: d.id } }); break; }
    case 'link.set': case 'link.del': {
      const u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(str(d.uid, 60)).first(); if (!u) bad('المستخدم غير موجود');
      const pid = t === 'link.set' ? str(d.personId, 40) : u.person_id; if (!pid) bad();
      await need(ctx, 'accounts.link', pid, 'ربط الحسابات');
      if (t === 'link.set') { const o = await DB.prepare('SELECT id FROM users WHERE person_id=? AND id!=?').bind(pid, u.id).first(); if (o) bad('هذا الشخص مرتبط بحساب آخر'); if (!(await DB.prepare('SELECT 1 FROM persons WHERE id=?').bind(pid).first())) bad('الشخص غير موجود'); }
      await DB.prepare('UPDATE users SET person_id=? WHERE id=?').bind(t === 'link.set' ? pid : null, u.id).run();
      await audit(ctx, { action: t === 'link.set' ? 'ربط حساب بشخص في الشجرة' : 'فك ربط حساب', type: t, section: 'الحسابات', person: pid, data: { uid: u.id, email: u.email } }); break; }
    case 'profile.mod': await profileMod(ctx, str(d.uid, 60), d.field, d.value || {}); break;
    case 'log': if (!isStaff(ctx)) deny(); await audit(ctx, { action: str(d.action || meta.summary, 300), type: 'log', section: meta.section || 'الإدارة', data: d.detail || null }); break;
    default: bad('عملية غير معروفة');
  }
  return J({ ok: true });
}

/* ---------------- الطلبات ---------------- */
async function reqTarget(r) { const p = pj(r.payload, {}) || {}; return p.personId || p.parentId || (p.personIds && p.personIds[0]) || r.target_person || null; }
async function canReview(ctx, kind, target) {
  if (kind !== 'photo' && !(await can(ctx, 'requests.review'))) return false;
  const perm = REQ_PERM[kind]; if (!perm) return isSuper(ctx);
  return can(ctx, perm, SCOPED_KINDS.has(kind) ? (target || null) : undefined);
}
async function listRequests(ctx) {
  const DB = ctx.env.DB; const { results } = await DB.prepare('SELECT r.*, u.name uname, u.email uemail, u.person_id upid, u.status ustatus FROM requests r JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC LIMIT 1000').all();
  const out = {};
  for (const r of results) { if (r.ustatus === 'disabled') continue; const t = r.target_person || await reqTarget(r); if (!(await canReview(ctx, r.kind, t))) continue;
    out[r.id] = { kind: r.kind, payload: pj(r.payload, {}), note: r.note, by: r.user_id, byName: r.uname, byEmail: r.uemail, byPerson: r.upid, at: r.created_at, status: r.status, decisionNote: r.decision_note, decidedAt: r.decided_at }; }
  const pend = await DB.prepare("SELECT p.user_id,p.photo_key,p.photo_at,u.person_id,u.name FROM profiles p JOIN users u ON u.id=p.user_id WHERE p.photo_status='pending' AND u.person_id IS NOT NULL").all();
  for (const p of pend.results) if (await canReview(ctx, 'photo', p.person_id)) out['photo:' + p.user_id] = { kind: 'photo', payload: { personId: p.person_id, photoId: p.photo_key, uid: p.user_id }, by: p.user_id, byName: p.name, byPerson: p.person_id, at: p.photo_at, status: 'pending' };
  return out;
}
async function submitRequest(ctx, body) {
  if (!isActive(ctx)) deny('حسابك غير مفعّل بعد'); const s = await getSettings(ctx.env);
  const kind = body.kind; if (!REQ_KINDS.includes(kind)) bad('نوع طلب غير معروف');
  const off = { link: s.allowLink === false, news: s.memberNews === false, achievement: s.memberAchievements === false, event: !s.memberEvents, birth: s.memberBirths === false };
  if (off[kind]) deny('هذا النوع من الطلبات متوقف حالياً');
  if (kind === 'link') { if (ctx.user.person_id) bad('حسابك مرتبط بالفعل'); if (s.requireLinkNote && !str(body.note).trim()) bad('اكتب معلومة للتحقق');
    const pending = await ctx.env.DB.prepare("SELECT 1 FROM requests WHERE user_id=? AND kind='link' AND status='pending'").bind(ctx.user.id).first(); if (pending) bad('لديك طلب ربط قيد المراجعة'); }
  const payload = JSON.stringify(body.payload || {}); if (payload.length > 50000) bad('الطلب كبير جداً');
  const id = 'r' + sid(); const t = await reqTarget({ payload });
  const cnt = await ctx.env.DB.prepare("SELECT count(*) c FROM requests WHERE user_id=? AND created_at>?").bind(ctx.user.id, new Date(Date.now() - 864e5).toISOString()).first(); if (cnt.c > 50) deny('تجاوزت الحد اليومي للطلبات');
  await ctx.env.DB.prepare('INSERT INTO requests(id,user_id,kind,payload,note,target_person,status,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, ctx.user.id, kind, payload, str(body.note, 2000), t ? String(t) : null, 'pending', now()).run();
  return J({ ok: true, id });
}
async function decide(ctx, body) {
  const DB = ctx.env.DB; const id = str(body.id, 80), ok = !!body.ok, note = str(body.note, 1000);
  if (id.startsWith('photo:')) {
    const uid = id.slice(6); const u = await DB.prepare('SELECT person_id FROM users WHERE id=?').bind(uid).first(); if (!u) bad();
    if (!(await canReview(ctx, 'photo', u.person_id))) await need(ctx, 'photos.manage', u.person_id, 'مراجعة صورة');
    await profileMod(ctx, uid, 'photo', { status: ok ? 'approved' : 'removed' }); return J({ ok: true });
  }
  const r = await DB.prepare('SELECT * FROM requests WHERE id=?').bind(id).first(); if (!r) bad('الطلب غير موجود'); if (!OPEN_REQ.includes(r.status)) bad('تمت مراجعة هذا الطلب سابقاً أو أُلغي');
  const target = r.target_person || await reqTarget(r);
  if (!(await canReview(ctx, r.kind, target))) { await audit(ctx, { action: 'محاولة مراجعة طلب دون صلاحية', type: 'denied', section: 'الطلبات', person: target, ok: 0, data: { id } }); deny('لا تملك صلاحية مراجعة هذا الطلب'); }
  const p = pj(r.payload, {}) || {};
  if (r.kind === 'relclaim') await decideRelClaim(ctx, r, ok, note);
  else if (ok) {
    if (r.kind === 'link') {
      const o = await DB.prepare('SELECT id FROM users WHERE person_id=? AND id!=?').bind(String(p.personId), r.user_id).first(); if (o) bad('الاسم مرتبط بحساب آخر');
      await DB.prepare('UPDATE users SET person_id=? WHERE id=?').bind(String(p.personId), r.user_id).run();
      await audit(ctx, { action: 'ربط حساب بشخص (طلب عضو)', type: 'link.set', section: 'الحسابات', person: p.personId, data: { uid: r.user_id } });
    } else if (r.kind === 'edit') {
      const pid = String(p.personId); const f = p.field;
      if (f === 'name') await personSet(ctx, pid, { name: p.value }, 'تصحيح اسم (طلب عضو)');
      else if (f === 'father') { if (!p.pickId) bad('يجب أن يكون الأب مختاراً من الشجرة'); await personSet(ctx, pid, { father: p.pickId, reviewed: true }, 'تغيير الأب (طلب عضو)'); }
      else if (f === 'mother') { if (p.pickId) await personSet(ctx, pid, { mother: p.pickId }, 'ربط الأم (طلب عضو)'); else { const c = await DB.prepare('SELECT note FROM persons WHERE id=?').bind(pid).first(); await personSet(ctx, pid, { note: ((c && c.note) || '') + ' الأم: ' + str(p.value, 100) }, 'تسجيل اسم الأم (طلب عضو)'); } }
      else if (f === 'child') await personSet(ctx, 'n' + sid(), { name: p.value, father: pid, gender: p.gender || 'm' }, 'إضافة ابن/ابنة (طلب عضو)');
      else if (f === 'spouse') { const c = await DB.prepare('SELECT spouses FROM persons WHERE id=?').bind(pid).first(); const sp = pj(c && c.spouses, []) || []; let nm = p.value; if (p.pickId) { const x = await DB.prepare('SELECT name FROM persons WHERE id=?').bind(p.pickId).first(); nm = x ? x.name : nm; } sp.push({ name: nm, personId: p.pickId || null }); await personSet(ctx, pid, { spouses: sp }, 'إضافة زوج/زوجة (طلب عضو)'); }
      else if (f === 'deceased') await personSet(ctx, pid, { deceased: true, deathDate: p.value }, 'تسجيل وفاة (طلب عضو)');
    } else if (['achievement', 'news', 'event'].includes(r.kind)) await contentSet(ctx, { achievement: 'achievements', news: 'news', event: 'events' }[r.kind], 'q' + r.id, p, 'اعتماد ' + REQ_AR[r.kind] + ' مقدم من عضو');
    else if (r.kind === 'birth') {
      let cid = null; if (p.addToTree && await can(ctx, 'persons.add', p.parentId)) { cid = 'n' + sid(); await personSet(ctx, cid, { name: p.name, father: p.parentId, gender: p.gender, minor: true, birthDate: p.date }, 'إضافة مولود إلى الشجرة'); }
      await contentSet(ctx, 'births', 'q' + r.id, { ...p, personId: cid }, 'نشر إعلان مولود');
    }
  }
  await DB.prepare('UPDATE requests SET status=?,decided_by=?,decided_at=?,decision_note=? WHERE id=?').bind(ok ? 'approved' : 'rejected', ctx.user.id, now(), note, id).run();
  await audit(ctx, { action: (ok ? 'قبول' : 'رفض') + ' طلب: ' + (REQ_AR[r.kind] || r.kind), type: 'request.decide', section: 'الطلبات', person: target, data: { id, note, requester: r.user_id } });
  return J({ ok: true });
}

/* ---------------- الملف الشخصي والرفع ---------------- */
const PROFILE_KEYS = ['bio', 'cv', 'birthDate', 'city', 'degree', 'university', 'major', 'job', 'employer', 'skills', 'experience', 'phone', 'email'];
async function saveProfile(ctx, body) {
  if (!isActive(ctx)) deny(); if (!ctx.user.person_id) deny('اربط حسابك بالشجرة أولاً');
  const DB = ctx.env.DB, s = await getSettings(ctx.env), uid = ctx.user.id;
  const cur = await DB.prepare('SELECT * FROM profiles WHERE user_id=?').bind(uid).first();
  const d = pj(cur && cur.data, {}) || {};
  for (const k of PROFILE_KEYS) if (k in body) d[k] = str(body[k], k === 'cv' || k === 'experience' ? 4000 : 1000);
  if (body.social) d.social = Object.fromEntries(Object.entries(body.social).slice(0, 10).map(([k, v]) => [str(k, 30), /^https?:\/\//.test(v || '') ? str(v, 300) : '']));
  let photoKey = cur ? cur.photo_key : null, photoStatus = cur ? cur.photo_status : null, photoAt = cur ? cur.photo_at : null;
  if ('photo' in body) {
    if (body.photo && body.photo.id) { const m = await DB.prepare('SELECT owner_id FROM media WHERE key=?').bind(str(body.photo.id, 80)).first(); if (!m || m.owner_id !== uid) bad('صورة غير صالحة'); photoKey = body.photo.id; photoStatus = s.photoModeration ? 'pending' : 'approved'; photoAt = now(); }
    else { photoKey = null; photoStatus = null; }
  }
  let gallery = cur ? cur.gallery : '[]';
  if (body.gallery) { const items = []; for (const g of body.gallery.slice(0, 200)) { const m = await DB.prepare('SELECT owner_id FROM media WHERE key=?').bind(str(g.id, 80)).first(); if (m && m.owner_id === uid) items.push({ id: g.id, caption: str(g.caption, 300), visible: g.visible !== false, at: g.at || now() }); } gallery = JSON.stringify(items); }
  const visibility = body.visibility ? JSON.stringify(Object.fromEntries(Object.entries(body.visibility).filter(([k, v]) => ['photo', 'birth', 'age', 'city', 'job', 'contact', 'children'].includes(k) && ['members', 'linked', 'hidden'].includes(v)))) : (cur ? cur.visibility : null);
  await DB.prepare('INSERT INTO profiles(user_id,data,photo_key,photo_status,photo_at,visibility,gallery,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data,photo_key=excluded.photo_key,photo_status=excluded.photo_status,photo_at=excluded.photo_at,visibility=excluded.visibility,gallery=excluded.gallery,updated_at=excluded.updated_at')
    .bind(uid, JSON.stringify(d), photoKey, photoStatus, photoAt, visibility, gallery, now()).run();
  if ('name' in body && str(body.name, 120).trim()) await DB.prepare('UPDATE users SET name=? WHERE id=?').bind(str(body.name, 120).trim(), uid).run();
  return J({ ok: true, photoStatus });
}
const IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const DOC_TYPES = ['application/pdf', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm', 'video/mp4', 'video/webm'];
async function upload(req, ctx, url) {
  if (!isActive(ctx)) deny(); const s = await getSettings(ctx.env);
  const kind = url.searchParams.get('kind') || 'profile';
  if (!['profile', 'gallery', 'content', 'person', 'logo', 'ptree'].includes(kind)) bad();
  if (kind === 'logo' && !isSuper(ctx)) deny();
  if ((kind === 'profile' || kind === 'gallery') && s.memberUploads === false && !isStaff(ctx)) deny('رفع الصور متوقف حالياً');
  if (kind === 'person' && !(await can(ctx, 'photos.manage', url.searchParams.get('person') || null))) deny();
  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const staff = isStaff(ctx);
  if (!IMG_TYPES.includes(type) && !(staff && kind === 'content' && DOC_TYPES.includes(type))) bad('نوع الملف غير مسموح');
  const buf = await req.arrayBuffer(); const max = IMG_TYPES.includes(type) ? 6 * 1048576 : 24 * 1048576;
  if (!buf.byteLength || buf.byteLength > max) bad('حجم الملف غير مسموح');
  const day = await ctx.env.DB.prepare('SELECT count(*) c FROM media WHERE owner_id=? AND created_at>?').bind(ctx.user.id, new Date(Date.now() - 864e5).toISOString()).first();
  if (day.c > (staff ? 500 : 60)) deny('تجاوزت الحد اليومي للرفع');
  const key = 'm' + sid() + rid(6).replace(/[-_]/g, 'z');
  await ctx.env.MEDIA.put(key, buf, { metadata: { type } });
  await ctx.env.DB.prepare('INSERT INTO media(key,owner_id,kind,person_id,content_type,size,created_at) VALUES (?,?,?,?,?,?,?)').bind(key, ctx.user.id, kind, url.searchParams.get('person') || null, type, buf.byteLength, now()).run();
  return J({ ok: true, id: key });
}
async function serveMedia(ctx, key, settingsCache) {
  const DB = ctx.env.DB;
  const m = await DB.prepare('SELECT * FROM media WHERE key=?').bind(key).first(); if (!m) return new Response('Not found', { status: 404 });
  if (m.kind !== 'logo') {
    if (!isActive(ctx)) return new Response('Unauthorized', { status: 401 });
    const own = m.owner_id === ctx.user.id, staff = isStaff(ctx);
    if (m.kind === 'ptree' && !own) return new Response('Forbidden', { status: 403 }); // صور الشجرة الشخصية خاصة حتى عن الإدارة
    if (!own && !staff) {
      if (m.kind === 'profile') { const p = await DB.prepare("SELECT p.*,u.person_id FROM profiles p JOIN users u ON u.id=p.user_id WHERE p.photo_key=?").bind(key).first();
        const s = settingsCache || await getSettings(ctx.env); if (!p || (p.photo_status || 'approved') !== 'approved' || !canSee(visLevel(p, 'photo', s), ctx)) return new Response('Forbidden', { status: 403 }); }
      if (m.kind === 'gallery') { const p = await DB.prepare('SELECT gallery,gallery_hidden FROM profiles WHERE user_id=?').bind(m.owner_id).first(); const g = (pj(p && p.gallery, []) || []).find(x => x.id === key);
        if (!g || g.visible === false || (pj(p.gallery_hidden, []) || []).includes(key)) return new Response('Forbidden', { status: 403 }); }
      if (m.kind === 'content') { const c = await DB.prepare("SELECT data FROM content WHERE deleted=0 AND coll='archive' AND data LIKE ?").bind('%' + key + '%').first(); const d = pj(c && c.data, {}) || {};
        if (c && (d.visibility === 'admins' || (d.visibility === 'verified' && !isVerified(ctx)))) return new Response('Forbidden', { status: 403 }); }
    }
  }
  const obj = await ctx.env.MEDIA.getWithMetadata(key, { type: 'arrayBuffer' }); if (!obj || !obj.value) return new Response('Not found', { status: 404 });
  return new Response(obj.value, { headers: { 'content-type': (obj.metadata && obj.metadata.type) || m.content_type || 'application/octet-stream', 'cache-control': m.kind === 'logo' ? 'public, max-age=86400' : 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' } });
}

/* ---------------- الإدارة: المستخدمون والأدوار والإعدادات ---------------- */
async function adminRoutes(req, ctx, path, body, url) {
  const DB = ctx.env.DB; const M = req.method;
  if (!isActive(ctx) || !isStaff(ctx)) { if (ctx.user) await audit(ctx, { action: 'محاولة دخول مسار إداري: ' + path, type: 'denied', section: 'الحماية', ok: 0 }); deny('هذه العملية للإدارة فقط'); }
  const superOnly = async what => { if (!isSuper(ctx)) { await audit(ctx, { action: 'محاولة عملية خاصة بالمدير الأعلى: ' + what, type: 'denied', section: 'الحماية', ok: 0 }); deny('هذه العملية للمدير الأعلى فقط'); } };
  if (path === '/api/admin/requests' && M === 'GET') { if (!(await can(ctx, 'requests.review')) && !(await can(ctx, 'photos.manage'))) deny(); return J(await listRequests(ctx)); }
  if (path === '/api/admin/requests/decide') return decide(ctx, body);
  if (path === '/api/admin/audit') {
    if (!(await can(ctx, 'audit.view'))) deny();
    const lim = Math.min(+url.searchParams.get('limit') || 500, 3000);
    const { results } = await DB.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').bind(lim).all();
    return J(results.map(r => ({ id: r.id, at: r.at, by: r.user_id, byName: r.user_name, action: r.action, type: r.type, section: r.section, person: r.person_id, ok: !!r.ok, data: pj(r.data, null) })));
  }
  if (path === '/api/admin/users' && M === 'GET') {
    if (!(await can(ctx, 'accounts.link')) && !isSuper(ctx) && !(await can(ctx, 'requests.review'))) deny();
    const { results } = await DB.prepare('SELECT u.id,u.email,u.name,u.status,u.is_super,u.person_id,u.created_at,u.last_login,r.role,r.branch_root,r.scopes,r.perms_add,r.perms_remove,r.active,(SELECT count(*) FROM requests q WHERE q.user_id=u.id) reqs FROM users u LEFT JOIN user_roles r ON r.user_id=u.id ORDER BY u.created_at DESC').all();
    const rp = await rolePermsMap(ctx.env);
    let rows = results.map(u => { const s = new Set(u.is_super ? [] : (u.active ? rp[u.role] || [] : [])); if (u.active) { for (const p of pj(u.perms_add, [])) s.add(p); for (const p of pj(u.perms_remove, [])) s.delete(p); }
      return { id: u.id, email: isSuper(ctx) || (u.person_id && ctx.branchRoot == null) ? u.email : '', name: u.name, status: u.is_super ? 'active' : u.status, isSuper: !!u.is_super, personId: u.person_id, createdAt: u.created_at, lastLogin: u.last_login, role: u.is_super ? 'super' : (u.role || 'member'), branchRoot: u.branch_root, scopes: pj(u.scopes, null) || (u.branch_root ? [u.branch_root] : []), add: pj(u.perms_add, []), remove: pj(u.perms_remove, []), active: u.active == null ? null : !!u.active, perms: u.is_super ? ['*'] : [...s], requests: u.reqs }; });
    if (!isSuper(ctx) && ctx.scopes.length) { const keep = []; for (const r of rows) if (r.personId && await inScope(ctx, r.personId)) keep.push(r); rows = keep; }
    return J(rows);
  }
  if (path === '/api/admin/users/status') {
    await superOnly('تعطيل/تفعيل حساب'); const u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(str(body.userId, 60)).first(); if (!u) bad();
    if (u.is_super) deny('حساب المدير الأعلى محمي'); const st = ['active', 'disabled', 'pending'].includes(body.status) ? body.status : bad();
    await DB.batch([DB.prepare('UPDATE users SET status=? WHERE id=?').bind(st, u.id), ...(st === 'disabled' ? [DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id)] : [])]);
    await audit(ctx, { action: { active: 'تفعيل حساب', disabled: 'تعطيل حساب', pending: 'إرجاع حساب للانتظار' }[st] + ': ' + (u.name || u.email), type: 'user.status', section: 'الحسابات', person: u.person_id, data: { uid: u.id, status: st } });
    return J({ ok: true });
  }
  if (path === '/api/admin/users/reset-link') {
    await superOnly('إنشاء رابط إعادة تعيين'); const u = await DB.prepare('SELECT id,is_super,name,email FROM users WHERE id=?').bind(str(body.userId, 60)).first(); if (!u) bad();
    const tok = rid(24); await DB.prepare('INSERT INTO resets(token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await sha256(tok), u.id, new Date(Date.now() + 48 * 36e5).toISOString()).run();
    await audit(ctx, { action: 'إنشاء رابط إعادة تعيين كلمة المرور: ' + (u.name || u.email), type: 'user.reset', section: 'الحسابات', data: { uid: u.id } });
    return J({ ok: true, link: url.origin + '/reset#' + tok });
  }
  if (path === '/api/admin/roles') {
    await superOnly('تعديل الصلاحيات'); const uid = str(body.userId, 60);
    const u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(uid).first(); if (!u) bad('المستخدم غير موجود'); if (u.is_super) deny('صلاحيات المدير الأعلى محمية ولا يمكن تعديلها');
    // remove=true فقط يعني إلغاء الدور؛ remove كمصفوفة = صلاحيات تُنزع من الدور
    if (M === 'DELETE' || body.remove === true) { await DB.prepare('DELETE FROM user_roles WHERE user_id=?').bind(uid).run(); await audit(ctx, { action: 'حذف صلاحيات مشرف: ' + (u.name || u.email), type: 'roles.delete', section: 'الصلاحيات', data: { uid } }); return J({ ok: true }); }
    const roles = (await DB.prepare("SELECT code FROM roles WHERE code!='super'").all()).results.map(r => r.code); if (!roles.includes(body.role)) bad('دور غير معروف');
    const perms = await allPerms(ctx.env); const clean = a => (a || []).filter(p => perms.includes(p) && !OWNER_ONLY.includes(p));
    if (body.role === 'branch' && !body.branchRoot) bad('حدد الفرع');
    const prev = await DB.prepare('SELECT * FROM user_roles WHERE user_id=?').bind(uid).first();
    const scopesR = Array.isArray(body.scopes) ? await cleanScopes(DB, body.scopes) : (body.branchRoot ? [str(body.branchRoot, 40)] : []);
    await DB.prepare('INSERT INTO user_roles(user_id,role,branch_root,scopes,perms_add,perms_remove,active,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,branch_root=excluded.branch_root,scopes=excluded.scopes,perms_add=excluded.perms_add,perms_remove=excluded.perms_remove,active=excluded.active,updated_at=excluded.updated_at,updated_by=excluded.updated_by')
      .bind(uid, body.role, scopesR[0] || null, JSON.stringify(scopesR), JSON.stringify(clean(body.add)), JSON.stringify(clean(body.remove)), body.active === false ? 0 : 1, now(), ctx.user.id).run();
    if (body.personId !== undefined && body.personId && !u.person_id) { const o = await DB.prepare('SELECT 1 FROM users WHERE person_id=?').bind(String(body.personId)).first(); if (!o) await DB.prepare('UPDATE users SET person_id=? WHERE id=?').bind(String(body.personId), uid).run(); }
    await audit(ctx, { action: (prev ? 'تعديل صلاحيات: ' : 'إضافة مشرف: ') + (u.name || u.email) + ' → ' + body.role, type: 'roles.set', section: 'الصلاحيات', person: body.branchRoot || null, data: { uid, before: prev, role: body.role, branchRoot: body.branchRoot || null, add: clean(body.add), remove: clean(body.remove), active: body.active !== false } });
    return J({ ok: true });
  }
  if (path === '/api/admin/role-perms') {
    await superOnly('تخصيص الأدوار'); const role = str(body.role, 30); if (role === 'super') deny();
    if (!(await DB.prepare('SELECT 1 FROM roles WHERE code=?').bind(role).first())) bad();
    const perms = (await allPerms(ctx.env)).filter(p => !OWNER_ONLY.includes(p)); const list = (body.perms || []).filter(p => perms.includes(p));
    await DB.batch([DB.prepare('DELETE FROM role_permissions WHERE role=?').bind(role), ...list.map(p => DB.prepare('INSERT INTO role_permissions(role,perm) VALUES (?,?)').bind(role, p))]);
    await audit(ctx, { action: 'تخصيص صلاحيات الدور: ' + role, type: 'roles.perms', section: 'الصلاحيات', data: { role, perms: list } });
    return J({ ok: true });
  }
  if (path === '/api/admin/invites') {
    await superOnly('الدعوات');
    if (M === 'GET') { const { results } = await DB.prepare('SELECT rowid,email,role,branch_root,person_id,created_at,used_by,used_at FROM invites ORDER BY created_at DESC').all(); return J(results); }
    if (M === 'DELETE') { await DB.prepare('DELETE FROM invites WHERE rowid=? AND used_by IS NULL').bind(+body.rowid).run(); await audit(ctx, { action: 'حذف دعوة', type: 'invite.delete', section: 'الصلاحيات' }); return J({ ok: true }); }
    const email = body.email ? str(body.email, 254).trim().toLowerCase() : null; if (email && !validEmail(email)) bad('بريد غير صالح');
    const roles = (await DB.prepare("SELECT code FROM roles WHERE code!='super'").all()).results.map(r => r.code); const role = roles.includes(body.role) ? body.role : 'member';
    const perms = await allPerms(ctx.env); const clean = a => JSON.stringify((a || []).filter(p => perms.includes(p) && !OWNER_ONLY.includes(p)));
    const tok = rid(24);
    await DB.prepare('INSERT INTO invites(token_hash,email,role,branch_root,perms_add,perms_remove,person_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(await sha256(tok), email, role, body.branchRoot || null, clean(body.add), clean(body.remove), body.personId || null, ctx.user.id, now()).run();
    await audit(ctx, { action: 'إنشاء دعوة' + (email ? ' لـ ' + email : '') + ' بدور ' + role, type: 'invite.create', section: 'الصلاحيات', person: body.personId || null });
    return J({ ok: true, link: url.origin + '/register#invite=' + tok });
  }
  if (path === '/api/admin/settings') {
    await superOnly('إعدادات الموقع'); const cur = await getSettings(ctx.env); const patch = body.patch || {};
    const next = { ...cur }; for (const [k, v] of Object.entries(patch)) { if (k === 'setup') continue; if (v === null) delete next[k]; else next[k] = v; }
    const txt = JSON.stringify(next); if (txt.length > 200000) bad('الإعدادات كبيرة جداً');
    await DB.prepare("INSERT INTO settings(key,value) VALUES ('site',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(txt).run();
    await audit(ctx, { action: body.why || 'تعديل إعدادات الموقع', type: 'settings', section: 'الإعدادات', data: { keys: Object.keys(patch) } });
    return J({ ok: true });
  }
  if (path.startsWith('/api/admin/contacts')) {
    await superOnly('بيانات التواصل الإدارية');
    if (M === 'GET') { const { results } = await DB.prepare('SELECT * FROM person_contacts').all(); return J(Object.fromEntries(results.map(r => [r.person_id, { phone: r.phone, email: r.email }]))); }
    const pid = str(body.personId, 40);
    await DB.prepare('INSERT INTO person_contacts(person_id,phone,email,updated_at) VALUES (?,?,?,?) ON CONFLICT(person_id) DO UPDATE SET phone=excluded.phone,email=excluded.email,updated_at=excluded.updated_at').bind(pid, str(body.phone, 40), str(body.email, 254), now()).run();
    await audit(ctx, { action: 'تحديث بيانات تواصل إدارية', type: 'contacts', section: 'الأفراد', person: pid }); return J({ ok: true });
  }
  if (path === '/api/admin/export') {
    await superOnly('التصدير');
    const t = ['persons', 'branches', 'roles', 'permissions', 'role_permissions', 'user_roles', 'profiles', 'requests', 'content', 'rsvp', 'media', 'person_contacts', 'settings', 'audit_log', 'marriages', 'news_reads', 'mail_prefs', 'mail_groups', 'mail_group_members', 'mail_campaigns', 'mail_log', 'relation_claims', 'supervisor_requests', 'policy_versions', 'policy_acceptances', 'privacy_requests'];
    // الأشجار الشخصية بيانات خاصة بأصحابها: لا تُضمَّن في التصدير الإداري
    const out = { exportedAt: now() }; for (const n of t) out[n] = (await DB.prepare('SELECT * FROM ' + n).all()).results;
    out.users = (await DB.prepare('SELECT id,email,name,status,is_super,person_id,created_at,last_login FROM users').all()).results;
    out.settings = out.settings.filter(s => s.key !== 'setup_code_hash' && s.key !== 'media_sign_secret'); out.mail_prefs = out.mail_prefs.map(({ unsub_token, ...r }) => r);
    await audit(ctx, { action: 'تصدير نسخة احتياطية', type: 'export', section: 'النسخ الاحتياطي' });
    return J(out);
  }
  return null;
}

/* ---------------- توثيق صلات القرابة (العلاقات المشتركة) ----------------
   الفكرة: أي صلة يوثّقها عضو تُحوَّل إلى رابط ذري واحد (أب/أم/زواج) بين شخصين محددين بالمعرّف.
   مثال: «بيغم جدتي لأبي» تُحفظ كـ: أم (أبي) = بيغم. فتظهر جدةً لكل أبناء أبي وأحفاده تلقائياً،
   لأن كل الصلات (الأجداد، الأعمام، الأخوال، أبناء العم...) تُستنتج من هذه الروابط عند العرض.
   لا تُنسخ الصلة لكل شخص، فلا يوجد تكرار، وأي تعديل على الرابط الأصلي ينعكس فوراً على كل ما يتبعه. */
const RELS = {
  father: { ar: 'الأب', g: 'm' }, mother: { ar: 'الأم', g: 'f' }, spouse: { ar: 'الزوج/الزوجة' }, child: { ar: 'ابن/ابنة' }, sibling: { ar: 'أخ/أخت' },
  p_grandfather: { ar: 'الجد لأب', g: 'm' }, p_grandmother: { ar: 'الجدة لأب', g: 'f' }, m_grandfather: { ar: 'الجد لأم', g: 'm' }, m_grandmother: { ar: 'الجدة لأم', g: 'f' },
  amm: { ar: 'العم', g: 'm' }, amma: { ar: 'العمة', g: 'f' }, khal: { ar: 'الخال', g: 'm' }, khala: { ar: 'الخالة', g: 'f' }
};
const FIELD_COL = { father: 'father_id', mother: 'mother_id' };
const personRow = (DB, id) => id ? DB.prepare('SELECT id,name,father_id,mother_id,gender,external,hidden FROM persons WHERE id=?').bind(String(id)).first() : null;
async function resolveRelation(DB, subjectId, rel, targetId) {
  const R = RELS[rel]; if (!R) bad('نوع صلة غير معروف');
  const S = await personRow(DB, subjectId), X = await personRow(DB, targetId);
  if (!S || S.hidden) bad('الشخص غير موجود'); if (!X || X.hidden) bad('القريب المختار غير موجود في الموسوعة');
  if (S.id === X.id) bad('لا يمكن أن يكون الشخص قريب نفسه');
  if (R.g && X.gender && X.gender !== 'u' && X.gender !== R.g) bad('جنس ' + X.name + ' لا يطابق صلة «' + R.ar + '»');
  const needF = () => { if (!S.father_id) bad('لا يمكن الاستنتاج: أب ' + S.name + ' غير موثّق في الشجرة. وثّق الأب أولاً.'); return S.father_id; };
  const needM = () => { if (!S.mother_id) bad('لا يمكن الاستنتاج: أم ' + S.name + ' غير موثّقة في الشجرة. وثّق الأم أولاً.'); return S.mother_id; };
  const viaParentOf = async (pid, who) => { // إخوة الوالد: نربط القريب بوالد/والدة ذلك الوالد
    const Pp = await personRow(DB, pid);
    if (Pp.father_id) return { holder: X.id, field: 'father', value: Pp.father_id };
    if (Pp.mother_id) return { holder: X.id, field: 'mother', value: Pp.mother_id };
    bad('لا يمكن الاستنتاج: والدا ' + who + ' (' + Pp.name + ') غير موثّقين. وثّق الجد أو الجدة أولاً، ثم أضف هذه الصلة.');
  };
  switch (rel) {
    case 'father': return { holder: S.id, field: 'father', value: X.id };
    case 'mother': return { holder: S.id, field: 'mother', value: X.id };
    case 'spouse': return { holder: S.id, field: 'spouse', value: X.id };
    case 'child': if (!S.gender || S.gender === 'u') bad('حدد جنس ' + S.name + ' أولاً'); return { holder: X.id, field: S.gender === 'f' ? 'mother' : 'father', value: S.id };
    case 'sibling': if (S.father_id) return { holder: X.id, field: 'father', value: S.father_id }; if (S.mother_id) return { holder: X.id, field: 'mother', value: S.mother_id };
      bad('لا يمكن الاستنتاج: والدا ' + S.name + ' غير موثّقين. وثّق الأب أو الأم أولاً.');
    case 'p_grandfather': return { holder: needF(), field: 'father', value: X.id };
    case 'p_grandmother': return { holder: needF(), field: 'mother', value: X.id };
    case 'm_grandfather': return { holder: needM(), field: 'father', value: X.id };
    case 'm_grandmother': return { holder: needM(), field: 'mother', value: X.id };
    case 'amm': case 'amma': return viaParentOf(needF(), 'الأب');
    case 'khal': case 'khala': return viaParentOf(needM(), 'الأم');
  }
}
async function isDescendant(DB, ancestor, id) { // هل id من نسل ancestor (عبر الأب أو الأم)؟ استعلام متكرر داخل قاعدة البيانات
  const r = await DB.prepare('WITH RECURSIVE d(id, n) AS (SELECT id, 1 FROM persons WHERE father_id=?1 OR mother_id=?1 UNION SELECT p.id, d.n+1 FROM persons p JOIN d ON (p.father_id=d.id OR p.mother_id=d.id) WHERE d.n < 60) SELECT 1 x FROM d WHERE id=?2 LIMIT 1').bind(String(ancestor), String(id)).first();
  return !!r;
}
async function edgeState(DB, e) {
  if (e.holder === e.value) bad('رابط غير صالح');
  if (e.field === 'spouse') {
    const [a, b] = e.holder < e.value ? [e.holder, e.value] : [e.value, e.holder];
    return (await DB.prepare('SELECT 1 FROM marriages WHERE a_id=? AND b_id=?').bind(a, b).first()) ? { exists: true } : { current: null };
  }
  const H = await personRow(DB, e.holder); if (!H) bad('الشخص غير موجود');
  const cur = H[FIELD_COL[e.field]];
  if (cur && String(cur) === String(e.value)) return { exists: true };
  if (await isDescendant(DB, e.holder, e.value)) bad('هذا الرابط يجعل الشخص من نسل نفسه (حلقة غير صحيحة)');
  return { current: cur ? String(cur) : null, holderRow: H };
}
async function applyEdge(ctx, e, claimId) {
  const DB = ctx.env.DB, t = now();
  if (e.field === 'spouse') { const [a, b] = e.holder < e.value ? [e.holder, e.value] : [e.value, e.holder]; await DB.prepare('INSERT OR IGNORE INTO marriages(a_id,b_id,created_at,created_by) VALUES (?,?,?,?)').bind(a, b, t, ctx.user.id).run(); }
  else await DB.prepare(`UPDATE persons SET ${FIELD_COL[e.field]}=?, updated_at=?, updated_by=? WHERE id=?`).bind(e.value, t, ctx.user.id, e.holder).run();
  ctx._fathers = null;
  if (e.field !== 'spouse') await DB.prepare("UPDATE relation_claims SET status='superseded' WHERE holder_id=? AND field=? AND status='applied' AND value<>? AND id<>?").bind(e.holder, e.field, e.value, claimId || '').run();
}
async function recordClaim(DB, c) {
  const id = c.id || ('k' + sid());
  await DB.prepare('INSERT INTO relation_claims(id,subject_id,relation,target_id,holder_id,field,value,prev_value,status,source,reason,note,request_id,created_by,created_at,decided_by,decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, c.subject || null, c.relation, c.target || null, c.holder, c.field, c.value, c.prev || null, c.status, c.source, c.reason || null, c.note || null, c.request || null, c.by || null, now(), c.decidedBy || null, c.decidedBy ? now() : null).run();
  return id;
}
async function relationClaim(ctx, body) {
  if (!isActive(ctx)) deny(); const DB = ctx.env.DB, s = await getSettings(ctx.env);
  const subject = str(body.subject, 40), rel = str(body.relation, 30), target = str(body.target, 40), note = str(body.note, 1000);
  const e = await resolveRelation(DB, subject, rel, target);
  const base = { subject, relation: rel, target, holder: e.holder, field: e.field, value: e.value, by: ctx.user.id, note };
  const st = await edgeState(DB, e);
  const names = async ids => Object.fromEntries((await Promise.all(ids.filter(Boolean).map(i => personRow(DB, i)))).filter(Boolean).map(r => [r.id, r.name]));
  const nm = await names([e.holder, e.value, st.current]);
  const desc = e.field === 'spouse' ? `زواج ${nm[e.holder]} و${nm[e.value]}` : `${e.field === 'father' ? 'أب' : 'أم'} ${nm[e.holder]} = ${nm[e.value]}`;
  if (st.exists) return J({ ok: true, status: 'exists', message: 'هذه الصلة موثّقة مسبقاً (' + desc + ')، ولم يُضف أي تكرار.', edge: e });
  const conflict = !!st.current, lineage = e.field === 'father';
  const staffCan = await can(ctx, 'tree.edit', e.holder) || (st.holderRow && st.holderRow.external && await can(ctx, 'persons.add'));
  if (staffCan && (!conflict || body.force)) {
    const id = await recordClaim(DB, { ...base, prev: st.current, status: 'applied', source: 'admin', decidedBy: ctx.user.id, reason: conflict ? 'تعديل بتأكيد المشرف' : null });
    await applyEdge(ctx, e, id);
    await audit(ctx, { action: 'توثيق صلة قرابة: ' + RELS[rel].ar + ' (' + desc + ')', type: 'relation.claim', section: 'العلاقات', person: e.holder, data: { claim: id, ...e, prev: st.current } });
    return J({ ok: true, status: 'applied', message: 'تم التوثيق: ' + desc + '. تنعكس الصلة تلقائياً على كل من تنطبق عليه.', edge: e });
  }
  if (!staffCan) { // عضو: يوثّق صلاته هو فقط
    if (!ctx.user.person_id) deny('اربط حسابك بالشجرة أولاً لتستطيع توثيق أقاربك');
    if (String(ctx.user.person_id) !== subject) deny('يمكنك توثيق أقاربك أنت فقط');
    const pend = await DB.prepare("SELECT 1 FROM relation_claims WHERE holder_id=? AND field=? AND value=? AND status='pending'").bind(e.holder, e.field, e.value).first();
    if (pend) return J({ ok: true, status: 'pending', message: 'هذه الصلة مرسلة مسبقاً وهي بانتظار الاعتماد.' });
    const cnt = await DB.prepare('SELECT count(*) c FROM relation_claims WHERE created_by=? AND created_at>?').bind(ctx.user.id, new Date(Date.now() - 864e5).toISOString()).first(); if (cnt.c > 40) deny('تجاوزت الحد اليومي لتوثيق الصلات');
  }
  // الأعضاء لا يعدّلون أي رابط أساسي مباشرة: كل ما يوثّقه العضو يصبح طلباً يراجعه المشرف المختص (أدناه)
  const reason = conflict ? `يتعارض مع المسجّل حالياً (${nm[st.current] || st.current})` : lineage ? 'يمس النسب الأبوي الأساسي' : 'اقتراح عضو يحتاج اعتماد المشرف المختص';
  const rid2 = 'r' + sid(), cid = 'k' + sid();
  await DB.prepare("INSERT INTO requests(id,user_id,kind,payload,note,target_person,status,created_at) VALUES (?,?,'relclaim',?,?,?,'pending',?)")
    .bind(rid2, ctx.user.id, JSON.stringify({ claimId: cid, personId: e.holder, subject, relation: rel, target, field: e.field, value: e.value, current: st.current, reason, desc }), note, e.holder, now()).run();
  await recordClaim(DB, { ...base, id: cid, prev: st.current, status: 'pending', source: staffCan ? 'admin' : 'member', reason, request: rid2 });
  return J({ ok: true, status: 'pending', message: 'أُرسلت الصلة للاعتماد (' + reason + '). بعد اعتمادها تنعكس تلقائياً على كل من تنطبق عليه.', edge: e });
}
async function decideRelClaim(ctx, r, ok, note) {
  const DB = ctx.env.DB, p = pj(r.payload, {}) || {};
  const c = await DB.prepare('SELECT * FROM relation_claims WHERE id=?').bind(String(p.claimId)).first(); if (!c) bad('سجل الصلة غير موجود');
  const e = { holder: c.holder_id, field: c.field, value: c.value };
  if (!ok) { await DB.prepare("UPDATE relation_claims SET status='rejected',decided_by=?,decided_at=?,note=coalesce(note,'')||? WHERE id=?").bind(ctx.user.id, now(), note ? ' | ' + note : '', c.id).run(); return; }
  const V = await personRow(DB, e.value); if (!V || V.hidden) bad('الشخص لم يعد موجوداً');
  if (!isSuper(ctx) && e.field !== 'spouse' && !V.external && !(await can(ctx, 'requests.review', e.value))) { // الطلب يمس نطاقاً آخر
    await audit(ctx, { action: 'اعتماد طلب يمس نطاقاً آخر (مرفوض)', type: 'denied', section: 'الطلبات', person: e.holder, ok: 0, data: { claim: c.id } });
    deny('هذا الطلب يربط بشخص خارج نطاق إشرافك؛ يُحال للإدارة المركزية'); }
  const st = await edgeState(DB, e); // إعادة التحقق وقت الاعتماد، فقد تتغير الشجرة بعد الإرسال
  if (st.exists) { await DB.prepare("UPDATE relation_claims SET status='exists',decided_by=?,decided_at=? WHERE id=?").bind(ctx.user.id, now(), c.id).run(); return; }
  await applyEdge(ctx, e, c.id);
  await DB.prepare("UPDATE relation_claims SET status='applied',prev_value=?,decided_by=?,decided_at=? WHERE id=?").bind(st.current, ctx.user.id, now(), c.id).run();
  await audit(ctx, { action: 'اعتماد صلة قرابة: ' + (p.desc || RELS[c.relation]?.ar || ''), type: 'relation.approve', section: 'العلاقات', person: e.holder, data: { claim: c.id, ...e, prev: st.current } });
}
async function relationClaimsAdmin(ctx, url) {
  if (!isActive(ctx) || !(isSuper(ctx) || ctx.perms.has('tree.edit') || ctx.perms.has('audit.view'))) deny();
  const DB = ctx.env.DB, lim = Math.min(+url.searchParams.get('limit') || 300, 2000);
  const { results } = await DB.prepare('SELECT c.*, u.name by_name, d.name decided_name FROM relation_claims c LEFT JOIN users u ON u.id=c.created_by LEFT JOIN users d ON d.id=c.decided_by ORDER BY c.created_at DESC LIMIT ?').bind(lim).all();
  return J(results);
}

/* ---------------- الإدارة المركزية للعلاقات ----------------
   الروابط الأساسية (الأب، الأم، الزواج) هي المصدر الوحيد. كل الصلات الأخرى تُستنتج منها عند العرض،
   فلا تُخزَّن نسخ مستنتجة يمكن أن تتقادم أو تتعارض. تعديل رابط واحد ينعكس فوراً على كل من يتبعه. */
async function countAffected(DB, id) { // الشخص ونسله (عبر الأب أو الأم): هؤلاء من تُعاد صلاتهم المستنتجة
  const r = await DB.prepare('WITH RECURSIVE d(id, n) AS (SELECT ?1, 0 UNION SELECT p.id, d.n+1 FROM persons p JOIN d ON (p.father_id=d.id OR p.mother_id=d.id) WHERE d.n < 60) SELECT count(DISTINCT id) c FROM d').bind(String(id)).first();
  return r ? r.c : 1;
}
async function relationSet(ctx, body) {
  if (!isActive(ctx) || !isStaff(ctx)) deny('إدارة العلاقات للمدير الأعلى والمشرفين');
  const DB = ctx.env.DB, holder = str(body.holder, 40), field = str(body.field, 10), value = body.value ? str(body.value, 40) : null, reason = str(body.reason, 500);
  if (!['father', 'mother', 'spouse'].includes(field)) bad('نوع رابط غير معروف');
  const H = await personRow(DB, holder); if (!H || H.hidden) bad('الشخص غير موجود');
  if (!(await can(ctx, 'tree.edit', holder)) && !(H.external && await can(ctx, 'persons.add'))) await need(ctx, 'tree.edit', holder, 'تعديل علاقات شخص');
  let prev = null, action;
  if (field === 'spouse') {
    if (!value) bad('حدد الزوج/الزوجة');
    const V = await personRow(DB, value); if (!V || V.hidden) bad('الشخص المختار غير موجود'); if (V.id === H.id) bad('لا يمكن تزويج الشخص بنفسه');
    if (!V.external && !(await can(ctx, 'tree.edit', V.id))) await need(ctx, 'tree.edit', V.id, 'ربط زواج بشخص خارج النطاق');
    const [a, b] = H.id < V.id ? [H.id, V.id] : [V.id, H.id];
    const ex = await DB.prepare('SELECT 1 FROM marriages WHERE a_id=? AND b_id=?').bind(a, b).first();
    if (body.remove) { if (!ex) bad('هذا الزواج غير موثّق أصلاً'); if (!body.confirm) bad('يلزم تأكيد الإزالة');
      await DB.prepare('DELETE FROM marriages WHERE a_id=? AND b_id=?').bind(a, b).run();
      await DB.prepare("UPDATE relation_claims SET status='superseded' WHERE field='spouse' AND status='applied' AND ((holder_id=? AND value=?) OR (holder_id=? AND value=?))").bind(H.id, V.id, V.id, H.id).run();
      await recordClaim(DB, { relation: 'spouse', subject: H.id, target: V.id, holder: H.id, field, value: V.id, status: 'removed', source: 'admin', by: ctx.user.id, decidedBy: ctx.user.id, reason });
      prev = V.id; action = 'إزالة زواج';
    } else {
      if (ex) return J({ ok: true, status: 'exists', message: 'هذا الزواج موثّق مسبقاً' });
      const pr = await DB.batch([DB.prepare('SELECT 1 x FROM persons WHERE id=? AND (father_id=? OR mother_id=?)').bind(H.id, V.id, V.id), DB.prepare('SELECT 1 x FROM persons WHERE id=? AND (father_id=? OR mother_id=?)').bind(V.id, H.id, H.id)]);
      if (pr[0].results.length || pr[1].results.length) bad('لا يمكن تزويج شخص بأحد والديه أو أبنائه');
      const id = await recordClaim(DB, { relation: 'spouse', subject: H.id, target: V.id, holder: H.id, field, value: V.id, status: 'applied', source: 'admin', by: ctx.user.id, decidedBy: ctx.user.id, reason });
      await applyEdge(ctx, { holder: H.id, field, value: V.id }, id); action = 'إضافة زواج';
    }
  } else {
    prev = H[FIELD_COL[field]] ? String(H[FIELD_COL[field]]) : null;
    if (value === prev) return J({ ok: true, status: 'exists', message: 'لا يوجد تغيير' });
    if (value) {
      const V = await personRow(DB, value); if (!V || V.hidden) bad('الشخص المختار غير موجود');
      if (V.id === H.id) bad('لا يمكن أن يكون الشخص والد نفسه');
      if (field === 'mother' && V.gender === 'm') bad(V.name + ' مسجّل ذكراً ولا يمكن أن يكون أماً. صحّح الجنس أولاً.');
      if (field === 'father' && V.gender === 'f') bad(V.name + ' مسجّلة أنثى ولا يمكن أن تكون أباً. صحّح الجنس أولاً.');
      if (await isDescendant(DB, H.id, V.id)) bad('مرفوض: ' + V.name + ' من نسل ' + H.name + '، فيصبح الشخص من نسل نفسه (حلقة)');
      if (field === 'father' && !(await can(ctx, 'tree.edit', V.id)) && !V.external) await need(ctx, 'tree.edit', V.id, 'نقل فرد إلى أب خارج النطاق');
    }
    if (prev && !body.confirm) bad('يلزم تأكيد ' + (value ? 'الاستبدال' : 'الإزالة'));
    if (!value && field === 'father' && !H.external && !body.confirm) bad('يلزم التأكيد');
    const t = now();
    await DB.prepare(`UPDATE persons SET ${FIELD_COL[field]}=?, updated_at=?, updated_by=? WHERE id=?`).bind(value, t, ctx.user.id, H.id).run(); ctx._fathers = null;
    await DB.prepare("UPDATE relation_claims SET status='superseded' WHERE holder_id=? AND field=? AND status='applied'").bind(H.id, field).run();
    await recordClaim(DB, { relation: field, subject: H.id, target: value || prev, holder: H.id, field, value: value || prev, prev, status: value ? 'applied' : 'removed', source: 'admin', by: ctx.user.id, decidedBy: ctx.user.id, reason });
    action = value ? (prev ? 'استبدال ' : 'إضافة ') + (field === 'father' ? 'الأب' : 'الأم') : 'إزالة ' + (field === 'father' ? 'الأب' : 'الأم');
  }
  const affected = await countAffected(DB, H.id) + (field === 'spouse' ? 1 : 0);
  const nm = async id => id ? ((await personRow(DB, id)) || {}).name : null;
  await audit(ctx, { action: action + ': ' + H.name + (value ? ' ← ' + (await nm(value)) : prev ? ' (كان: ' + (await nm(prev)) + ')' : ''), type: body.remove || !value ? 'relation.remove' : 'relation.set', section: 'العلاقات', person: H.id,
    data: { holder: H.id, field, before: prev, after: field === 'spouse' ? (body.remove ? null : value) : value, affected, reason: reason || null } });
  return J({ ok: true, status: 'applied', affected, message: action + ' تم. أُعيد احتساب الصلات المستنتجة لـ ' + affected + ' شخصاً.' });
}
// فحص شامل للتناقضات في الروابط الأساسية (لا يعدّل شيئاً، ينبّه الإدارة فقط)
async function relationCheck(ctx) {
  if (!isActive(ctx) || !(isSuper(ctx) || ctx.perms.has('tree.edit'))) deny();
  const DB = ctx.env.DB;
  const [pr, mr] = await DB.batch([DB.prepare('SELECT id,name,father_id f,mother_id m,gender g,hidden h,birth_date b FROM persons'), DB.prepare('SELECT a_id,b_id FROM marriages')]);
  const P = new Map(pr.results.map(p => [String(p.id), p])); const out = [];
  const add = (kind, ids, msg) => out.push({ kind, ids: ids.map(String), msg });
  for (const p of P.values()) {
    if (p.h) continue;
    for (const [k, w] of [['f', 'الأب'], ['m', 'الأم']]) { const q = p[k]; if (!q) continue;
      if (String(q) === String(p.id)) add('self', [p.id], p.name + ' مسجّل ' + w + ' لنفسه');
      else if (!P.has(String(q))) add('missing', [p.id], w + ' ' + p.name + ' يشير إلى شخص غير موجود (' + q + ')');
      else if (P.get(String(q)).h) add('hidden', [p.id, q], w + ' ' + p.name + ' شخص محذوف: ' + P.get(String(q)).name);
      else { const Q = P.get(String(q));
        if (k === 'm' && Q.g === 'm') add('gender', [p.id, q], 'أم ' + p.name + ' مسجّل ذكراً: ' + Q.name);
        if (k === 'f' && Q.g === 'f') add('gender', [p.id, q], 'أب ' + p.name + ' مسجّلة أنثى: ' + Q.name);
        if (p.b && Q.b && Q.b >= p.b) add('dates', [p.id, q], 'تاريخ ميلاد ' + w + ' (' + Q.name + ') بعد تاريخ ميلاد ' + p.name); } }
    if (p.f && p.m && String(p.f) === String(p.m)) add('same', [p.id], 'الأب والأم لـ ' + p.name + ' نفس الشخص');
  }
  // الحلقات: صعود عبر الأب والأم مع تلوين (أبيض/رمادي/أسود)، تكرارياً بلا استدعاء متداخل
  const color = new Map(), cyc = new Set();
  for (const s of P.keys()) { if (color.get(s)) continue; const st = [[s, 0]]; const path = [];
    while (st.length) { const top = st[st.length - 1]; const [id, i] = top; const node = P.get(id);
      if (i === 0) { color.set(id, 1); path.push(id); }
      const ps = node ? [node.f, node.m].filter(x => x && P.has(String(x))).map(String) : [];
      if (i < ps.length) { top[1]++; const nx = ps[i]; const c = color.get(nx); if (!c) st.push([nx, 0]); else if (c === 1) { const k = path.indexOf(nx); for (const z of path.slice(k)) cyc.add(z); } }
      else { color.set(id, 2); path.pop(); st.pop(); } } }
  if (cyc.size) { const ids = [...cyc]; add('cycle', ids, 'حلقة في الأنساب (شخص من أسلاف نفسه): ' + ids.map(i => P.get(i).name + ' #' + i).join(' ← ')); }
  for (const m of mr.results) { const a = P.get(String(m.a_id)), b = P.get(String(m.b_id));
    if (!a || !b) { add('missing', [m.a_id, m.b_id], 'زواج يشير إلى شخص غير موجود'); continue; }
    if ([a.f, a.m].map(String).includes(String(b.id)) || [b.f, b.m].map(String).includes(String(a.id))) add('spouse', [a.id, b.id], 'زواج بين شخص وأحد والديه: ' + a.name + ' و' + b.name);
    else if ((a.f && a.f === b.f) || (a.m && a.m === b.m)) add('spouse', [a.id, b.id], 'زواج بين أخوين: ' + a.name + ' و' + b.name); }
  // تكرار محتمل: نفس الاسم ونفس الأب ونفس الأم (تنبيه فقط، لا دمج تلقائي)
  const nrm = s => String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, '');
  const seen = new Map(); for (const p of P.values()) { if (p.h || !p.f) continue; const k = nrm(p.name) + '|' + p.f + '|' + (p.m || ''); if (seen.has(k)) add('duplicate', [seen.get(k), p.id], 'تكرار محتمل: «' + p.name + '» مسجّل مرتين لنفس الوالدين'); else seen.set(k, p.id); }
  return J({ checkedAt: now(), persons: P.size, marriages: mr.results.length, issues: out });
}
async function relationLog(ctx, url) {
  if (!isActive(ctx) || !(isSuper(ctx) || ctx.perms.has('tree.edit') || ctx.perms.has('audit.view'))) deny();
  const lim = Math.min(+url.searchParams.get('limit') || 800, 3000), person = url.searchParams.get('person');
  const { results } = await ctx.env.DB.prepare(`SELECT * FROM audit_log WHERE type IN ('person.set','relation.claim','relation.approve','relation.set','relation.remove','request.decide') ${person ? 'AND person_id=?' : ''} ORDER BY id DESC LIMIT ?`).bind(...(person ? [person, lim] : [lim])).all();
  return J(results.map(r => ({ ...r, data: pj(r.data, null) })).filter(r => r.type !== 'person.set' || (r.data && r.data.patch && ['father', 'mother', 'spouses'].some(k => k in r.data.patch)) || (r.data && r.data.patch && r.data.before === null)));
}

/* ---------------- حالات الطلبات (العضو والمراجِع) ---------------- */
const OPEN_REQ = ['pending', 'review', 'info'];
async function requestStatus(ctx, body) { // المراجِع: بدء المراجعة أو طلب معلومات إضافية (ضمن نطاقه فقط)
  const DB = ctx.env.DB, id = str(body.id, 80), st = body.status, note = str(body.note, 1000);
  if (!['review', 'info'].includes(st)) bad('حالة غير صالحة');
  const r = await DB.prepare('SELECT * FROM requests WHERE id=?').bind(id).first(); if (!r) bad('الطلب غير موجود');
  if (!OPEN_REQ.includes(r.status)) bad('الطلب مغلق');
  const t = r.target_person || await reqTarget(r);
  if (!(await canReview(ctx, r.kind, t))) { await audit(ctx, { action: 'محاولة تغيير حالة طلب خارج النطاق', type: 'denied', section: 'الطلبات', person: t, ok: 0, data: { id } }); deny('هذا الطلب خارج نطاق صلاحياتك'); }
  if (st === 'info' && !note) bad('اكتب المعلومات المطلوبة من العضو');
  await DB.prepare('UPDATE requests SET status=?, decision_note=?, decided_by=?, decided_at=? WHERE id=?').bind(st, st === 'info' ? note : r.decision_note, ctx.user.id, now(), id).run();
  await audit(ctx, { action: (st === 'info' ? 'طلب معلومات إضافية: ' : 'بدء مراجعة طلب: ') + (REQ_AR[r.kind] || r.kind), type: 'request.status', section: 'الطلبات', person: t, data: { id, status: st, note } });
  return J({ ok: true });
}
async function myRequestAction(ctx, body, action) { // العضو: إلغاء طلبه أو الرد على طلب المعلومات
  if (!isActive(ctx)) deny(); const DB = ctx.env.DB, id = str(body.id, 80);
  const r = await DB.prepare('SELECT * FROM requests WHERE id=?').bind(id).first(); if (!r || r.user_id !== ctx.user.id) deny('ليس طلبك');
  if (!OPEN_REQ.includes(r.status)) bad('لا يمكن تعديل طلب مغلق');
  if (action === 'cancel') {
    await DB.prepare("UPDATE requests SET status='cancelled', decided_at=? WHERE id=?").bind(now(), id).run();
    if (r.kind === 'relclaim') { const p = pj(r.payload, {}) || {}; await DB.prepare("UPDATE relation_claims SET status='cancelled' WHERE id=? AND status='pending'").bind(String(p.claimId)).run(); }
    await audit(ctx, { action: 'إلغاء طلب من مقدمه: ' + (REQ_AR[r.kind] || r.kind), type: 'request.cancel', section: 'الطلبات', person: r.target_person, data: { id } });
  } else {
    if (r.status !== 'info') bad('لم يُطلب منك معلومات لهذا الطلب'); const reply = str(body.note, 1500).trim(); if (!reply) bad('اكتب المعلومات المطلوبة');
    await DB.prepare("UPDATE requests SET status='pending', note=coalesce(note,'')||? WHERE id=?").bind('\n[رد العضو ' + now().slice(0, 10) + ']: ' + reply, id).run();
    await audit(ctx, { action: 'رد العضو بمعلومات إضافية على طلب', type: 'request.reply', section: 'الطلبات', person: r.target_person, data: { id } });
  }
  return J({ ok: true });
}

/* ---------------- طلبات الإشراف ---------------- */
// الصلاحيات التي يمكن للعضو طلبها؛ ما يُمنح فعلياً يحدده المدير الأعلى وحده.
const SUP_PERMS = ['requests.review', 'persons.add', 'tree.edit', 'profiles.manage', 'photos.manage', 'accounts.link'];
const SUP_ROLE = 'tree';
async function cleanScopes(DB, arr) {
  const ids = [...new Set((Array.isArray(arr) ? arr : []).map(x => str(x, 40)).filter(Boolean))].slice(0, 20);
  for (const id of ids) { const p = await personRow(DB, id); if (!p || p.hidden) bad('نطاق غير صالح: الشخص #' + id + ' غير موجود'); }
  return ids;
}
async function supervisionRequest(ctx, body) {
  if (!isActive(ctx)) deny('حسابك غير مفعّل'); if (isSuper(ctx)) bad('المدير الأعلى يملك كل الصلاحيات');
  const DB = ctx.env.DB;
  if (await DB.prepare("SELECT 1 FROM supervisor_requests WHERE user_id=? AND status IN ('pending','review','info')").bind(ctx.user.id).first()) bad('لديك طلب إشراف قيد المراجعة بالفعل');
  const scopes = await cleanScopes(DB, body.scopes); if (!scopes.length) bad('اختر العائلة أو الفرع');
  const perms = [...new Set((body.perms || []).filter(p => SUP_PERMS.includes(p)))]; if (!perms.length) bad('اختر صلاحية واحدة على الأقل');
  const reason = str(body.reason, 2000).trim(); if (reason.length < 10) bad('اكتب سبب الطلب بوضوح');
  const id = 's' + sid();
  await DB.prepare("INSERT INTO supervisor_requests(id,user_id,scopes,perms,reason,status,created_at,updated_at) VALUES (?,?,?,?,?,'pending',?,?)").bind(id, ctx.user.id, JSON.stringify(scopes), JSON.stringify(perms), reason, now(), now()).run();
  await audit(ctx, { action: 'تقديم طلب إشراف', type: 'supervision.request', section: 'الإشراف', person: scopes[0], data: { id, scopes, perms } });
  return J({ ok: true, id, message: 'أُرسل طلبك للمدير الأعلى. لا تُمنح أي صلاحية قبل موافقته.' });
}
async function mySupervision(ctx, body, action) {
  if (!isActive(ctx)) deny(); const DB = ctx.env.DB;
  if (!action) { const { results } = await DB.prepare('SELECT * FROM supervisor_requests WHERE user_id=? ORDER BY created_at DESC').bind(ctx.user.id).all(); return J(results.map(supOut)); }
  const r = await DB.prepare('SELECT * FROM supervisor_requests WHERE id=? AND user_id=?').bind(str(body.id, 60), ctx.user.id).first(); if (!r) deny('ليس طلبك');
  if (!OPEN_REQ.includes(r.status)) bad('الطلب مغلق');
  if (action === 'cancel') await DB.prepare("UPDATE supervisor_requests SET status='cancelled', updated_at=? WHERE id=?").bind(now(), r.id).run();
  else { if (r.status !== 'info') bad('لم يُطلب منك معلومات'); const rep = str(body.reply, 1500).trim(); if (!rep) bad('اكتب الرد');
    await DB.prepare("UPDATE supervisor_requests SET status='pending', member_reply=?, updated_at=? WHERE id=?").bind(rep, now(), r.id).run(); }
  await audit(ctx, { action: action === 'cancel' ? 'إلغاء طلب إشراف' : 'رد على طلب معلومات (إشراف)', type: 'supervision.' + action, section: 'الإشراف', data: { id: r.id } });
  return J({ ok: true });
}
const supOut = r => ({ ...r, scopes: pj(r.scopes, []), perms: pj(r.perms, []), granted_scopes: pj(r.granted_scopes, null), granted_perms: pj(r.granted_perms, null) });
async function supervisionAdmin(ctx, body, url, M) {
  if (!isActive(ctx) || !isSuper(ctx)) { if (ctx.user) await audit(ctx, { action: 'محاولة إدارة طلبات الإشراف', type: 'denied', section: 'الإشراف', ok: 0 }); deny('طلبات الإشراف للمدير الأعلى فقط'); }
  const DB = ctx.env.DB;
  if (M === 'GET') { const { results } = await DB.prepare('SELECT s.*, u.name uname, u.email uemail, u.person_id upid, u.status ustatus FROM supervisor_requests s JOIN users u ON u.id=s.user_id ORDER BY s.created_at DESC LIMIT 500').all(); return J(results.map(supOut)); }
  const r = await DB.prepare('SELECT * FROM supervisor_requests WHERE id=?').bind(str(body.id, 60)).first(); if (!r) bad('الطلب غير موجود');
  if (!OPEN_REQ.includes(r.status)) bad('الطلب مغلق');
  const note = str(body.note, 1500), act = body.action;
  if (act === 'review' || act === 'info' || act === 'reject') {
    if (act === 'info' && !note) bad('اكتب المعلومات المطلوبة');
    await DB.prepare('UPDATE supervisor_requests SET status=?, admin_note=coalesce(?,admin_note), updated_at=?, decided_by=?, decided_at=? WHERE id=?').bind(act === 'reject' ? 'rejected' : act, note || null, now(), ctx.user.id, act === 'reject' ? now() : null, r.id).run();
    await audit(ctx, { action: { review: 'بدء مراجعة طلب إشراف', info: 'طلب معلومات عن طلب إشراف', reject: 'رفض طلب إشراف' }[act], type: 'supervision.' + act, section: 'الإشراف', data: { id: r.id, note } });
    return J({ ok: true });
  }
  if (act !== 'approve') bad('إجراء غير معروف');
  const u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(r.user_id).first();
  if (!u || u.is_super) bad('حساب غير صالح'); if (u.status !== 'active') bad('حساب مقدم الطلب غير مفعّل');
  const all = await allPerms(ctx.env);
  const granted = [...new Set((body.perms || []).filter(p => all.includes(p) && !OWNER_ONLY.includes(p)))]; if (!granted.length) bad('اختر صلاحية واحدة على الأقل، أو ارفض الطلب');
  const scopes = await cleanScopes(DB, body.scopes); if (!scopes.length) bad('حدد نطاق الإشراف');
  await setSupervisor(ctx, u, { scopes, perms: granted, active: true, via: r.id });
  const reqP = pj(r.perms, []), reqS = pj(r.scopes, []);
  const full = reqP.every(p => granted.includes(p)) && reqS.every(s => scopes.includes(s));
  await DB.prepare('UPDATE supervisor_requests SET status=?, granted_scopes=?, granted_perms=?, admin_note=?, decided_by=?, decided_at=?, updated_at=? WHERE id=?').bind(full ? 'approved' : 'partial', JSON.stringify(scopes), JSON.stringify(granted), note || null, ctx.user.id, now(), now(), r.id).run();
  await audit(ctx, { action: (full ? 'الموافقة على طلب إشراف: ' : 'موافقة جزئية على طلب إشراف: ') + (u.name || u.email), type: 'supervision.approve', section: 'الإشراف', person: scopes[0], data: { id: r.id, requested: { perms: reqP, scopes: reqS }, granted: { perms: granted, scopes } } });
  return J({ ok: true, status: full ? 'approved' : 'partial' });
}
// تفعيل/تعديل الإشراف على الحساب الحالي: الصلاحيات الفعلية = ما حدده المدير الأعلى بالضبط
async function setSupervisor(ctx, u, { scopes, perms, active, via }) {
  const DB = ctx.env.DB, base = (await DB.prepare('SELECT perm FROM role_permissions WHERE role=?').bind(SUP_ROLE).all()).results.map(x => x.perm);
  const add = perms.filter(p => !base.includes(p)), remove = base.filter(p => !perms.includes(p));
  const prev = await DB.prepare('SELECT * FROM user_roles WHERE user_id=?').bind(u.id).first();
  await DB.prepare('INSERT INTO user_roles(user_id,role,branch_root,scopes,perms_add,perms_remove,active,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,branch_root=excluded.branch_root,scopes=excluded.scopes,perms_add=excluded.perms_add,perms_remove=excluded.perms_remove,active=excluded.active,updated_at=excluded.updated_at,updated_by=excluded.updated_by')
    .bind(u.id, SUP_ROLE, scopes[0] || null, JSON.stringify(scopes), JSON.stringify(add), JSON.stringify(remove), active ? 1 : 0, now(), ctx.user.id).run();
  await audit(ctx, { action: (prev ? 'تعديل إشراف: ' : 'تعيين مشرف: ') + (u.name || u.email), type: 'roles.set', section: 'الإشراف', person: scopes[0] || null, data: { uid: u.id, before: prev ? { scopes: pj(prev.scopes, prev.branch_root ? [prev.branch_root] : []), active: !!prev.active, role: prev.role } : null, after: { scopes, perms, active }, via: via || null } });
}
async function supervisorSet(ctx, body) { // المدير الأعلى: تعيين/تعديل النطاق والصلاحيات/تعليق/إعادة تفعيل
  if (!isActive(ctx) || !isSuper(ctx)) { if (ctx.user) await audit(ctx, { action: 'محاولة تعديل المشرفين', type: 'denied', section: 'الإشراف', ok: 0 }); deny('إدارة المشرفين للمدير الأعلى فقط'); }
  const DB = ctx.env.DB, u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(str(body.userId, 60)).first(); if (!u) bad('الحساب غير موجود');
  if (u.is_super) deny('حساب المدير الأعلى محمي'); if (u.status !== 'active') bad('الحساب غير مفعّل');
  const all = await allPerms(ctx.env); const perms = [...new Set((body.perms || []).filter(p => all.includes(p) && !OWNER_ONLY.includes(p)))]; if (!perms.length) bad('اختر صلاحية واحدة على الأقل');
  const scopes = await cleanScopes(DB, body.scopes);
  await setSupervisor(ctx, u, { scopes, perms, active: body.active !== false });
  return J({ ok: true });
}
// الشارات: تُشتق من الصلاحيات الفعلية فقط (لا يوجد حقل يكتبه أحد)
async function badgesData(env, s) {
  const DB = env.DB, out = {};
  const add = (pid, b) => { if (!pid) return; (out[pid] = out[pid] || []).push(b); };
  const sup = await DB.prepare('SELECT person_id FROM users WHERE is_super=1').first(); if (sup) add(String(sup.person_id || ''), { t: 'owner' });
  const creator = s.creatorPersonId === undefined ? (sup && sup.person_id) : s.creatorPersonId; if (creator) add(String(creator), { t: 'creator' });
  const { results } = await DB.prepare("SELECT u.person_id p, r.scopes, r.branch_root FROM user_roles r JOIN users u ON u.id=r.user_id WHERE r.active=1 AND r.role<>'member' AND u.status='active' AND u.is_super=0 AND u.person_id IS NOT NULL").all();
  for (const r of results) add(String(r.p), { t: 'sup', scopes: pj(r.scopes, null) || (r.branch_root ? [r.branch_root] : []) });
  delete out['']; return out;
}

/* ---------------- الأشجار الشخصية ----------------
   بيانات كل شجرة تخص صاحبها وحده، وتعيش في جداول personal_tree_* فقط.
   الربط بشخص رسمي = مرجع للقراءة (person_ref)، ولا يُكتب أي شيء في persons أو marriages أو العلاقات الرسمية. */
const PT_KINDS = ['parent', 'spouse', 'sibling', 'other'];
const PT_MAX_TREES = 20, PT_MAX_NODES = 3000;
async function ptOwn(ctx, id) {
  if (!isActive(ctx)) deny('سجّل الدخول بحساب مفعّل');
  const t = await ctx.env.DB.prepare('SELECT * FROM personal_trees WHERE id=?').bind(str(id, 60)).first();
  if (!t || t.owner_id !== ctx.user.id) deny('هذه الشجرة ليست لك'); // حتى المدير لا يطّلع على شجرة خاصة
  return t;
}
async function ptNode(DB, treeId, b, cur) {
  const o = {};
  if ('personRef' in b && b.personRef) { const p = await DB.prepare('SELECT id,name,hidden FROM persons WHERE id=?').bind(str(b.personRef, 40)).first(); if (!p || p.hidden) bad('الشخص غير موجود في الموسوعة'); o.person_ref = p.id; if (!cur && !str(b.name, 150).trim()) b = { ...b, name: p.name }; }
  else if ('personRef' in b) o.person_ref = null;
  if ('name' in b || !cur) { o.name = str(b.name, 150).trim(); if (!o.name) bad('الاسم مطلوب'); }
  if ('gender' in b) o.gender = ['m', 'f'].includes(b.gender) ? b.gender : null;
  if ('birthDate' in b) o.birth_date = b.birthDate && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(b.birthDate) ? b.birthDate : null;
  if ('description' in b) o.description = str(b.description, 2000) || null;
  if ('extra' in b) { const t = JSON.stringify(b.extra || {}); if (t.length > 5000) bad('معلومات كثيرة'); o.extra = t; }
  if ('photoId' in b) { if (b.photoId) { const m = await DB.prepare("SELECT owner_id,kind FROM media WHERE key=?").bind(str(b.photoId, 80)).first(); if (!m || m.kind !== 'ptree' || m.owner_id !== b._owner) bad('صورة غير صالحة'); } o.photo_key = b.photoId || null; }
  return o;
}
async function ptreesApi(ctx, req, path, body, url) {
  const DB = ctx.env.DB, M = req.method; if (!isActive(ctx)) deny('سجّل الدخول بحساب مفعّل');
  const seg = path.split('/').slice(2); // ['ptrees', id?, sub?, sid?]
  const [, id, sub, sid] = seg;
  if (!id) {
    if (M === 'GET') { const { results } = await DB.prepare('SELECT t.id,t.name,t.root_node,t.share_token,t.share_opts,t.updated_at,(SELECT count(*) FROM personal_tree_nodes n WHERE n.tree_id=t.id) nodes FROM personal_trees t WHERE owner_id=? ORDER BY updated_at DESC').bind(ctx.user.id).all(); return J(results.map(t => ({ ...t, share_opts: pj(t.share_opts, null) }))); }
    if (M !== 'POST') bad();
    const c = await DB.prepare('SELECT count(*) c FROM personal_trees WHERE owner_id=?').bind(ctx.user.id).first(); if (c.c >= PT_MAX_TREES) bad('وصلت للحد الأقصى من الأشجار (' + PT_MAX_TREES + ')');
    const tid = 't' + sid_(), rid0 = 'p' + sid_(), t = now(), name = str(body.name, 120).trim() || 'شجرتي';
    const me = ctx.user.person_id ? await DB.prepare('SELECT id,name,gender FROM persons WHERE id=? AND hidden=0').bind(ctx.user.person_id).first() : null;
    await DB.batch([DB.prepare('INSERT INTO personal_trees(id,owner_id,name,root_node,settings,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind(tid, ctx.user.id, name, rid0, '{}', t, t),
      DB.prepare('INSERT INTO personal_tree_nodes(id,tree_id,person_ref,name,gender,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind(rid0, tid, me ? me.id : null, me ? me.name : (ctx.user.name || 'أنا'), me ? me.gender : null, t, t)]);
    return J({ ok: true, id: tid });
  }
  const T = await ptOwn(ctx, id);
  const touch = () => DB.prepare('UPDATE personal_trees SET updated_at=? WHERE id=?').bind(now(), T.id).run();
  const ownNode = async nid => { const n = await DB.prepare('SELECT * FROM personal_tree_nodes WHERE id=? AND tree_id=?').bind(str(nid, 60), T.id).first(); if (!n) bad('الشخص ليس في هذه الشجرة'); return n; };
  if (!sub) {
    if (M === 'GET') { const [n, l] = await DB.batch([DB.prepare('SELECT * FROM personal_tree_nodes WHERE tree_id=?').bind(T.id), DB.prepare('SELECT * FROM personal_tree_links WHERE tree_id=?').bind(T.id)]);
      const mk = await ptMasks(ctx, n.results);
      return J({ tree: { ...T, settings: pj(T.settings, {}), share_opts: pj(T.share_opts, null) }, nodes: n.results.map(x => ({ ...x, name: mk(x), extra: pj(x.extra, {}) })), links: l.results }); }
    if (M === 'PUT') { const f = [], v = [];
      if ('name' in body) { const n = str(body.name, 120).trim(); if (!n) bad('اسم الشجرة مطلوب'); f.push('name=?'); v.push(n); }
      if ('rootNode' in body) { await ownNode(body.rootNode); f.push('root_node=?'); v.push(str(body.rootNode, 60)); }
      if ('settings' in body) { const s2 = JSON.stringify(body.settings || {}); if (s2.length > 20000) bad(); f.push('settings=?'); v.push(s2); }
      if (!f.length) bad('لا تغييرات'); await DB.prepare(`UPDATE personal_trees SET ${f.join(',')}, updated_at=? WHERE id=?`).bind(...v, now(), T.id).run(); return J({ ok: true }); }
    if (M === 'DELETE') { await DB.batch([DB.prepare('DELETE FROM personal_tree_links WHERE tree_id=?').bind(T.id), DB.prepare('DELETE FROM personal_tree_nodes WHERE tree_id=?').bind(T.id), DB.prepare('DELETE FROM personal_trees WHERE id=?').bind(T.id)]); return J({ ok: true }); }
    bad();
  }
  if (sub === 'nodes') {
    if (M === 'POST') { // إضافة شخص + روابطه في عملية واحدة
      const c = await DB.prepare('SELECT count(*) c FROM personal_tree_nodes WHERE tree_id=?').bind(T.id).first(); if (c.c >= PT_MAX_NODES) bad('وصلت الشجرة للحد الأقصى');
      const o = await ptNode(DB, T.id, { ...body, _owner: ctx.user.id }, null); const nid = 'p' + sid_(), t = now();
      if (o.person_ref && await DB.prepare('SELECT 1 FROM personal_tree_nodes WHERE tree_id=? AND person_ref=?').bind(T.id, o.person_ref).first()) bad('هذا الشخص موجود في شجرتك بالفعل');
      const links = []; for (const l of (body.links || []).slice(0, 10)) { if (!PT_KINDS.includes(l.kind)) bad('نوع علاقة غير صالح');
        const a = l.from === 'NEW' ? nid : (await ownNode(l.from)).id, b2 = l.to === 'NEW' ? nid : (await ownNode(l.to)).id; if (a === b2) bad();
        links.push(DB.prepare('INSERT OR IGNORE INTO personal_tree_links(id,tree_id,from_node,to_node,kind,label,created_at) VALUES (?,?,?,?,?,?,?)').bind('l' + sid_(), T.id, a, b2, l.kind, str(l.label, 80) || null, t)); }
      await DB.batch([DB.prepare('INSERT INTO personal_tree_nodes(id,tree_id,person_ref,name,gender,birth_date,description,photo_key,extra,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(nid, T.id, o.person_ref || null, o.name, o.gender || null, o.birth_date || null, o.description || null, o.photo_key || null, o.extra || '{}', t, t), ...links]);
      await touch(); return J({ ok: true, id: nid });
    }
    const n = await ownNode(sid);
    if (M === 'PUT') { const o = await ptNode(DB, T.id, { ...body, _owner: ctx.user.id }, n); const ks = Object.keys(o); if (!ks.length) bad('لا تغييرات');
      await DB.prepare(`UPDATE personal_tree_nodes SET ${ks.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`).bind(...ks.map(k => o[k]), now(), n.id).run(); await touch(); return J({ ok: true }); }
    if (M === 'DELETE') { if (n.id === T.root_node) bad('لا يمكن حذف الشخص الرئيسي؛ اختر شخصاً رئيسياً آخر أولاً');
      await DB.batch([DB.prepare('DELETE FROM personal_tree_links WHERE tree_id=? AND (from_node=? OR to_node=?)').bind(T.id, n.id, n.id), DB.prepare('DELETE FROM personal_tree_nodes WHERE id=?').bind(n.id)]); await touch(); return J({ ok: true }); }
    bad();
  }
  if (sub === 'links') {
    if (M === 'POST') { if (!PT_KINDS.includes(body.kind)) bad('نوع علاقة غير صالح'); const a = await ownNode(body.from), b2 = await ownNode(body.to); if (a.id === b2.id) bad('لا يمكن ربط الشخص بنفسه');
      if (body.kind === 'parent') { // منع الحلقات داخل الشجرة الشخصية أيضاً
        const { results } = await DB.prepare("SELECT from_node f, to_node t FROM personal_tree_links WHERE tree_id=? AND kind='parent'").bind(T.id).all();
        const kids = new Map(); for (const r of results) { if (!kids.has(r.f)) kids.set(r.f, []); kids.get(r.f).push(r.t); }
        const q = [b2.id], seen = new Set(); while (q.length) { const x = q.shift(); if (x === a.id) bad('هذا الربط يجعل الشخص من نسل نفسه'); if (seen.has(x)) continue; seen.add(x); for (const k of kids.get(x) || []) q.push(k); } }
      await DB.prepare('INSERT OR IGNORE INTO personal_tree_links(id,tree_id,from_node,to_node,kind,label,created_at) VALUES (?,?,?,?,?,?,?)').bind('l' + sid_(), T.id, a.id, b2.id, body.kind, str(body.label, 80) || null, now()).run(); await touch(); return J({ ok: true }); }
    if (M === 'DELETE') { await DB.prepare('DELETE FROM personal_tree_links WHERE id=? AND tree_id=?').bind(str(sid, 60), T.id).run(); await touch(); return J({ ok: true }); }
    bad();
  }
  if (sub === 'share' && M === 'POST') {
    if (!body.enabled) { await DB.prepare('UPDATE personal_trees SET share_token=NULL, share_opts=NULL, updated_at=? WHERE id=?').bind(now(), T.id).run(); return J({ ok: true, token: null }); }
    const nodes = Array.isArray(body.nodes) ? body.nodes.map(x => str(x, 60)).slice(0, PT_MAX_NODES) : null;
    const opts = { audience: body.audience === 'link' ? 'link' : 'members', mode: body.mode === 'brief' ? 'brief' : 'detailed', nodes };
    const tok = T.share_token || rid(18);
    await DB.prepare('UPDATE personal_trees SET share_token=?, share_opts=?, updated_at=? WHERE id=?').bind(tok, JSON.stringify(opts), now(), T.id).run();
    return J({ ok: true, token: tok, opts });
  }
  bad();
}
const sid_ = () => sid();
async function ptMasks(ctx, nodes) { // اسم الشخص الرسمي في الشجرة الشخصية يخضع لقرار إخفاء الاسم في الموسوعة
  const refs = [...new Set(nodes.map(x => x.person_ref).filter(Boolean))]; const m = new Map();
  for (let i = 0; i < refs.length; i += 90) { const part = refs.slice(i, i + 90); const { results } = await ctx.env.DB.prepare(`SELECT id,name,privacy FROM persons WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).all(); for (const r of results) m.set(String(r.id), r); }
  return x => { const r = x.person_ref && m.get(String(x.person_ref)); if (!r) return x.name; const pv = pj(r.privacy, {}) || {}; if (!pv.nameMode || isSuper(ctx) || (ctx.user && String(ctx.user.person_id) === String(r.id))) return x.name; return maskName(r.name, pv); };
}
// نسخة المشاركة: قراءة فقط، بالأشخاص الذين اختارهم صاحب الشجرة، والصور عبر روابط موقّعة
async function ptreeShared(ctx, token) {
  const DB = ctx.env.DB; const T = await DB.prepare('SELECT * FROM personal_trees WHERE share_token=?').bind(str(token, 60)).first();
  if (!T) return J({ error: 'رابط المشاركة غير صالح أو أُلغي' }, 404);
  const o = pj(T.share_opts, {}) || {};
  if (o.audience !== 'link' && !isActive(ctx)) return J({ error: 'هذه الشجرة مشاركة مع أعضاء الموسوعة فقط. سجّل الدخول لعرضها.', needLogin: true }, 401);
  const [n, l] = await DB.batch([DB.prepare('SELECT * FROM personal_tree_nodes WHERE tree_id=?').bind(T.id), DB.prepare('SELECT * FROM personal_tree_links WHERE tree_id=?').bind(T.id)]);
  const allow = o.nodes ? new Set([...o.nodes, T.root_node]) : null;
  const mk = await ptMasks(ctx, n.results);
  const nodes = []; for (const x of n.results) { if (allow && !allow.has(x.id)) continue; x.name = mk(x);
    const e = pj(x.extra, {}) || {};
    nodes.push({ id: x.id, name: x.name, gender: x.gender, person_ref: isActive(ctx) ? x.person_ref : null, extra: { order: e.order, rel: e.rel }, ...(o.mode === 'detailed' ? { birth_date: x.birth_date, description: x.description } : {}),
      photo: x.photo_key ? `/media/${encodeURIComponent(x.photo_key)}?s=${await mediaSig(ctx.env, x.photo_key)}` : null }); }
  const ids = new Set(nodes.map(x => x.id));
  const owner = await DB.prepare('SELECT name FROM users WHERE id=?').bind(T.owner_id).first();
  return J({ tree: { name: T.name, root_node: T.root_node, owner: owner ? owner.name : '', mode: o.mode }, nodes, links: l.results.filter(x => ids.has(x.from_node) && ids.has(x.to_node)).map(x => ({ id: x.id, from_node: x.from_node, to_node: x.to_node, kind: x.kind, label: x.label })) });
}

/* ---------------- سياسة الخصوصية: الإصدارات والموافقات ---------------- */
const POLICY_REQUIRED_MSG = 'يجب قراءة سياسة الخصوصية والموافقة عليها قبل إنشاء الحساب.';
const currentPolicy = DB => DB.prepare('SELECT * FROM policy_versions ORDER BY published_at DESC, version DESC LIMIT 1').first();
const reqIp = req => req.headers.get('cf-connecting-ip') || '';
async function policyPublic(ctx, url) {
  const v = url.searchParams.get('version'); const DB = ctx.env.DB;
  const p = v ? await DB.prepare('SELECT * FROM policy_versions WHERE version=?').bind(str(v, 20)).first() : await currentPolicy(DB);
  if (!p) return J({ error: 'لا توجد سياسة منشورة' }, 404);
  const cur = await currentPolicy(DB);
  const versions = (await DB.prepare('SELECT version, published_at FROM policy_versions ORDER BY published_at DESC').all()).results;
  return J({ version: p.version, title: p.title, body: p.body, publishedAt: p.published_at, current: cur.version, versions });
}
async function policyPendingFor(DB, uid) {
  const cur = await currentPolicy(DB); if (!cur || !cur.requires_reaccept) return null;
  const a = await DB.prepare('SELECT 1 FROM policy_acceptances WHERE user_id=? AND version=? AND accepted=1').bind(uid, cur.version).first();
  return a ? null : cur.version;
}
async function policyAccept(req, ctx, body) {
  if (!ctx.user) deny('سجّل الدخول'); const DB = ctx.env.DB, cur = await currentPolicy(DB);
  if (!cur || str(body.version, 20) !== cur.version) bad('تم تحديث سياسة الخصوصية؛ أعد تحميل الصفحة واقرأ الإصدار الحالي');
  if (body.accept !== true) bad('يجب تحديد مربع الموافقة');
  if (!(await DB.prepare('SELECT 1 FROM policy_acceptances WHERE user_id=? AND version=?').bind(ctx.user.id, cur.version).first()))
    await DB.prepare("INSERT INTO policy_acceptances(user_id,version,accepted,accepted_at,context,ip,user_agent) VALUES (?,?,1,?,'reaccept',?,?)").bind(ctx.user.id, cur.version, now(), reqIp(req), str(req.headers.get('user-agent'), 300)).run();
  await audit(ctx, { action: 'الموافقة على سياسة الخصوصية (إصدار ' + cur.version + ')', type: 'policy.accept', section: 'الخصوصية', data: { version: cur.version } });
  return J({ ok: true });
}
async function policyAdmin(ctx, req, body) {
  if (!isActive(ctx) || !isSuper(ctx)) deny('إدارة سياسة الخصوصية للمدير الأعلى فقط');
  const DB = ctx.env.DB;
  if (req.method === 'GET') {
    const vs = (await DB.prepare('SELECT v.version,v.title,v.requires_reaccept,v.published_at,(SELECT count(DISTINCT user_id) FROM policy_acceptances a WHERE a.version=v.version) accepted FROM policy_versions v ORDER BY published_at DESC').all()).results;
    const cur = vs[0];
    const users = (await DB.prepare("SELECT u.id,u.name,u.status,u.is_super,u.created_at,(SELECT max(accepted_at) FROM policy_acceptances a WHERE a.user_id=u.id AND a.version=?) acc,(SELECT version FROM policy_acceptances a WHERE a.user_id=u.id ORDER BY id DESC LIMIT 1) lastv FROM users u ORDER BY u.created_at").bind(cur ? cur.version : '').all()).results;
    return J({ versions: vs, users });
  }
  const version = str(body.version, 20).trim(), title = str(body.title, 200).trim() || 'سياسة الخصوصية وحماية المعلومات', text = str(body.body, 60000).trim();
  if (!/^\d+(\.\d+){0,2}$/.test(version)) bad('رقم إصدار غير صالح (مثال: 1.1)'); if (text.length < 200) bad('نص السياسة قصير جداً');
  if (await DB.prepare('SELECT 1 FROM policy_versions WHERE version=?').bind(version).first()) bad('هذا الإصدار موجود؛ الإصدارات السابقة لا تُعدَّل');
  await DB.prepare('INSERT INTO policy_versions(version,title,body,requires_reaccept,published_at,published_by) VALUES (?,?,?,?,?,?)').bind(version, title, text, body.requiresReaccept ? 1 : 0, now(), ctx.user.id).run();
  await audit(ctx, { action: 'نشر إصدار جديد من سياسة الخصوصية: ' + version + (body.requiresReaccept ? ' (مع طلب موافقة جديدة)' : ''), type: 'policy.publish', section: 'الخصوصية', data: { version, requiresReaccept: !!body.requiresReaccept } });
  return J({ ok: true });
}

/* ---------------- طلبات الخصوصية (إخفاء الاسم أو المعلومات) ---------------- */
const NAME_MODES = ['first', 'alias', 'hidden'];
const PRIV_FLAGS = ['photo', 'birth', 'contact', 'children', 'profile'];
function cleanItems(o) { o = o || {}; const r = {};
  if (NAME_MODES.includes(o.nameMode)) r.nameMode = o.nameMode; if (r.nameMode === 'alias') { r.alias = str(o.alias, 40).trim(); if (!r.alias) bad('اكتب الاسم المختصر المطلوب'); }
  for (const k of PRIV_FLAGS) if (o[k]) r[k] = true; if (o.other) r.other = str(o.other, 500);
  if (!Object.keys(r).length) bad('اختر ما تريد إخفاءه'); return r; }
async function sendMailSimple(env, to, subject, text) {
  if (!env.RESEND_API_KEY || !validEmail(to || '')) return false;
  try { const r = await fetch((env.MAIL_API_URL || 'https://api.resend.com/emails/batch').replace(/\/batch$/, ''), { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.MAIL_FROM || 'بيت الطيب <news@beit-altayeb.com>', to: [to], subject, text }) }); return r.ok; } catch (e) { return false; }
}
async function privacyRequest(req, ctx, body) {
  const DB = ctx.env.DB, ip = reqIp(req);
  if (body.website) return J({ ok: true, code: 'X' }); // مصيدة الروبوتات: لا يُحفظ شيء
  const since = new Date(Date.now() - 864e5).toISOString();
  const c = ctx.user ? await DB.prepare('SELECT count(*) c FROM privacy_requests WHERE user_id=? AND created_at>?').bind(ctx.user.id, since).first() : await DB.prepare('SELECT count(*) c FROM privacy_requests WHERE ip=? AND user_id IS NULL AND created_at>?').bind(ip, since).first();
  if (c.c >= (ctx.user ? 10 : 5)) deny('تجاوزت الحد اليومي لطلبات الخصوصية');
  const name = str(body.name, 120).trim(); if (name.length < 3) bad('اكتب اسم مقدم الطلب');
  const contact = str(body.contact, 120).trim(); if (!ctx.user && contact.length < 6) bad('اكتب وسيلة تواصل (جوال أو بريد) للتحقق من هويتك وإبلاغك بالنتيجة');
  const items = cleanItems(body.items); let personId = body.personId ? str(body.personId, 40) : null;
  if (personId && !(await DB.prepare('SELECT 1 FROM persons WHERE id=?').bind(personId).first())) personId = null;
  const personText = str(body.personText, 200).trim(); if (!personId && !personText) bad('حدد الشخص المطلوب إخفاء معلوماته');
  const relation = ['self', 'guardian', 'other'].includes(body.relation) ? body.relation : 'self';
  const id = 'q' + sid(), code = rid(12);
  await DB.prepare("INSERT INTO privacy_requests(id,track_hash,user_id,person_id,requester_name,requester_contact,relation,items,details,status,ip,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?,?)")
    .bind(id, await sha256(code), ctx.user ? ctx.user.id : null, personId, name, contact || (ctx.user ? ctx.user.email : null), relation, JSON.stringify({ ...items, personText: personText || undefined }), str(body.details, 2000), ip, now(), now()).run();
  await audit(ctx, { action: 'طلب خصوصية جديد' + (ctx.user ? '' : ' (بلا حساب)'), type: 'privacy.request', section: 'الخصوصية', person: personId, data: { id, items } });
  return J({ ok: true, code, message: 'وصل طلبك إلى منشئ الموقع. احتفظ برمز المتابعة لمعرفة النتيجة.' });
}
const privOut = (r, full) => ({ id: r.id, status: r.status, items: pj(r.items, {}), personId: r.person_id, decisionNote: r.decision_note, applied: pj(r.applied, null), createdAt: r.created_at, decidedAt: r.decided_at, executedAt: r.executed_at,
  ...(full ? { requesterName: r.requester_name, contact: r.requester_contact, relation: r.relation, details: r.details, verificationNote: r.verification_note, userId: r.user_id, uname: r.uname, upid: r.upid } : {}) });
async function privacyTrack(ctx, url) {
  const DB = ctx.env.DB;
  if (url.searchParams.get('code')) { const r = await DB.prepare('SELECT * FROM privacy_requests WHERE track_hash=?').bind(await sha256(str(url.searchParams.get('code'), 40))).first(); if (!r) return J({ error: 'رمز المتابعة غير صحيح' }, 404); return J(privOut(r, false)); }
  if (!ctx.user) deny(); const { results } = await DB.prepare('SELECT * FROM privacy_requests WHERE user_id=? ORDER BY created_at DESC').bind(ctx.user.id).all(); return J(results.map(r => privOut(r, false)));
}
async function privacyAdmin(ctx, req, body) {
  if (!isActive(ctx) || !isSuper(ctx)) { if (ctx.user) await audit(ctx, { action: 'محاولة الوصول لطلبات الخصوصية', type: 'denied', section: 'الخصوصية', ok: 0 }); deny('طلبات الخصوصية يراجعها منشئ الموقع فقط'); }
  const DB = ctx.env.DB;
  if (req.method === 'GET') { const { results } = await DB.prepare('SELECT p.*, u.name uname, u.person_id upid FROM privacy_requests p LEFT JOIN users u ON u.id=p.user_id ORDER BY p.created_at DESC LIMIT 500').all(); return J(results.map(r => privOut(r, true))); }
  const r = await DB.prepare('SELECT * FROM privacy_requests WHERE id=?').bind(str(body.id, 60)).first(); if (!r) bad('الطلب غير موجود');
  if (['done', 'rejected'].includes(r.status)) bad('الطلب مغلق');
  const act = body.action, note = str(body.note, 1500).trim();
  const notify = async (subj, text) => { const to = r.requester_contact && validEmail(r.requester_contact) ? r.requester_contact : null; if (to) await sendMailSimple(ctx.env, to, subj, text); };
  if (act === 'verify') {
    await DB.prepare("UPDATE privacy_requests SET status='verifying', verification_note=?, updated_at=? WHERE id=?").bind(note || null, now(), r.id).run();
    await audit(ctx, { action: 'التحقق من هوية مقدم طلب خصوصية', type: 'privacy.verify', section: 'الخصوصية', person: r.person_id, data: { id: r.id, note } }); return J({ ok: true });
  }
  if (act === 'reject') { if (!note) bad('اكتب سبب الرفض');
    await DB.prepare("UPDATE privacy_requests SET status='rejected', decision_note=?, decided_by=?, decided_at=?, updated_at=? WHERE id=?").bind(note, ctx.user.id, now(), now(), r.id).run();
    await audit(ctx, { action: 'رفض طلب خصوصية', type: 'privacy.reject', section: 'الخصوصية', person: r.person_id, data: { id: r.id, note } });
    await notify('نتيجة طلب الخصوصية – بيت الطيب', 'نأسف، لم تتم الموافقة على طلبك.\nالسبب: ' + note); return J({ ok: true });
  }
  if (act !== 'approve') bad('إجراء غير معروف');
  if (body.verified !== true) bad('أكّد أنك تحققت من هوية مقدم الطلب قبل التنفيذ');
  const pid = str(body.personId || r.person_id, 40); const P0 = await DB.prepare('SELECT id,name,privacy FROM persons WHERE id=?').bind(pid).first(); if (!P0) bad('حدد الشخص في الشجرة');
  const items = cleanItems(body.apply || pj(r.items, {})); const before = pj(P0.privacy, {}) || {};
  const after = { ...before }; for (const k of PRIV_FLAGS) if (items[k]) after[k] = true;
  if (items.nameMode) { after.nameMode = items.nameMode; if (items.nameMode === 'alias') after.alias = items.alias; else delete after.alias; }
  // الإخفاء يتم في حقل الخصوصية فقط: لا حذف لسجلات، ولا تغيير للاسم المخزّن أو الأب أو الأم أو الزواج
  await DB.batch([DB.prepare('UPDATE persons SET privacy=?, updated_at=?, updated_by=? WHERE id=?').bind(JSON.stringify(after), now(), ctx.user.id, pid),
    DB.prepare("UPDATE privacy_requests SET status='done', person_id=?, applied=?, decision_note=?, decided_by=?, decided_at=?, executed_at=?, updated_at=? WHERE id=?").bind(pid, JSON.stringify(items), note || null, ctx.user.id, now(), now(), now(), r.id)]);
  await audit(ctx, { action: 'تنفيذ طلب خصوصية: إخفاء معلومات ' + P0.name, type: 'privacy.execute', section: 'الخصوصية', person: pid, data: { id: r.id, before, after } });
  await notify('تم تنفيذ طلب الخصوصية – بيت الطيب', 'تمت الموافقة على طلبك وتنفيذه في موسوعة بيت الطيب.' + (note ? '\n' + note : ''));
  return J({ ok: true });
}
// إخفاء الاسم عند العرض (لغير الإدارة): الاسم الأول فقط، أو اسم مختصر، أو محجوب
function maskName(name, priv) { if (!priv || !priv.nameMode) return name; if (priv.nameMode === 'alias') return priv.alias || String(name || '').charAt(0) + '.'; if (priv.nameMode === 'hidden') return 'اسم محجوب'; return name; }

/* ---------------- الأخبار: القراءة ---------------- */
async function markRead(ctx, body) {
  if (!isActive(ctx)) deny();
  const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).slice(0, 500).map(x => str(x, 60));
  if (ids.length) await ctx.env.DB.batch(ids.map(id => ctx.env.DB.prepare('INSERT OR IGNORE INTO news_reads(user_id,news_id,at) VALUES (?,?,?)').bind(ctx.user.id, id, now())));
  return J({ ok: true });
}

/* ---------------- البريد الإلكتروني ---------------- */
// الإرسال عبر Resend. المفتاح يوضع كـ Secret باسم RESEND_API_KEY في إعدادات الـ Worker، وعنوان المرسل في MAIL_FROM.
const canMail = ctx => isActive(ctx) && (isSuper(ctx) || ctx.perms.has('mail.send'));
const siteUrl = env => (env.SITE_URL || 'https://beit-altayeb.com').replace(/\/+$/, '');
async function signSecret(env) {
  let r = await env.DB.prepare("SELECT value FROM settings WHERE key='media_sign_secret'").first();
  if (!r) { await env.DB.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES ('media_sign_secret',?)").bind(rid(32)).run(); r = await env.DB.prepare("SELECT value FROM settings WHERE key='media_sign_secret'").first(); }
  return r.value;
}
const mediaSig = async (env, key) => (await sha256((await signSecret(env)) + ':' + key)).slice(0, 32);
async function mailPrefs(ctx, body, method) {
  if (!isActive(ctx)) deny(); const DB = ctx.env.DB;
  if (method === 'PUT') {
    const opt = body.optIn ? 1 : 0;
    await DB.prepare('INSERT INTO mail_prefs(user_id,opt_in,unsub_token,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET opt_in=excluded.opt_in,updated_at=excluded.updated_at').bind(ctx.user.id, opt, rid(24), now()).run();
    await audit(ctx, { action: opt ? 'الاشتراك في الأخبار البريدية' : 'إلغاء الاشتراك في الأخبار البريدية', type: 'mail.pref', section: 'البريد' });
  }
  const r = await DB.prepare('SELECT opt_in FROM mail_prefs WHERE user_id=?').bind(ctx.user.id).first();
  return J({ optIn: !!(r && r.opt_in) });
}
async function unsubscribePage(req, env, url) {
  const t = str(url.searchParams.get('t'), 100); const DB = env.DB;
  const r = t ? await DB.prepare('SELECT user_id,opt_in FROM mail_prefs WHERE unsub_token=?').bind(t).first() : null;
  let msg;
  if (!r) msg = 'رابط إلغاء الاشتراك غير صالح.';
  else if (req.method === 'POST') {
    await DB.prepare('UPDATE mail_prefs SET opt_in=0,updated_at=? WHERE unsub_token=?').bind(now(), t).run();
    await audit({ env, user: { id: r.user_id, name: null, email: null } }, { action: 'إلغاء الاشتراك في الأخبار البريدية (من رابط البريد)', type: 'mail.pref', section: 'البريد' });
    msg = 'تم إلغاء اشتراكك في الأخبار البريدية. يمكنك إعادة الاشتراك في أي وقت من صفحة حسابك.';
  } else msg = r.opt_in ? `<form method="post"><p>هل تريد إيقاف استقبال أخبار بيت الطيب عبر البريد؟</p><button style="background:#9C560A;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:16px;cursor:pointer">نعم، ألغِ اشتراكي</button></form>` : 'اشتراكك ملغى بالفعل.';
  return new Response(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>إلغاء الاشتراك</title><body style="font-family:Tahoma,sans-serif;background:#FBF7EF;color:#3a2a17;text-align:center;padding:50px 16px"><img src="/logo.png" alt="" style="height:90px"><h1 style="color:#6E3C07">بيت الطيب</h1><div style="max-width:480px;margin:auto;background:#fff;border-radius:14px;padding:24px;line-height:1.9">${msg}</div><p><a href="/" style="color:#9C560A">العودة إلى الموقع</a></p></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', ...SEC_HEADERS } });
}
async function recipientsFor(env, target) {
  const DB = env.DB; target = target || {};
  const { results } = await DB.prepare("SELECT u.id,u.email,u.name,u.person_id,m.unsub_token FROM users u JOIN mail_prefs m ON m.user_id=u.id WHERE m.opt_in=1 AND u.email IS NOT NULL AND (u.status='active' OR u.is_super=1)").all();
  let list = results;
  if (target.branch) { const ctx = { env, _fathers: null }; const keep = []; for (const u of list) if (u.person_id && await isUnder(ctx, u.person_id, String(target.branch))) keep.push(u); list = keep; }
  else if (target.group) { const g = await DB.prepare('SELECT user_id FROM mail_group_members WHERE group_id=?').bind(String(target.group)).all(); const ids = new Set(g.results.map(r => r.user_id)); list = list.filter(u => ids.has(u.id)); }
  else if (Array.isArray(target.users)) { const ids = new Set(target.users.map(String)); list = list.filter(u => ids.has(u.id)); }
  else if (!target.all) list = [];
  return list;
}
function emailHtml(env, n, imgUrl, newsUrl, unsubUrl, siteName) {
  const e = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const body = String(n.summary || n.body || ''); const summary = body.length > 400 ? body.slice(0, 400) + '…' : body;
  const date = n.publishAt || n.date ? new Date(n.publishAt || n.date).toLocaleDateString('ar-SA-u-ca-gregory', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(n.title)}</title></head>
<body style="margin:0;padding:0;background:#F4EDE0;font-family:Tahoma,Arial,sans-serif;color:#3a2a17" dir="rtl">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4EDE0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E7D7BC">
<tr><td align="center" style="background:#6E3C07;padding:22px 16px"><img src="${siteUrl(env)}/logo-light.png" alt="${e(siteName)}" height="80" style="display:block;height:80px;border:0"><div style="color:#F6E7C8;font-size:20px;font-weight:bold;margin-top:8px">${e(siteName)}</div><div style="color:#C8963E;font-size:13px">أخبار العائلة</div></td></tr>
${imgUrl ? `<tr><td><img src="${imgUrl}" alt="" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr>` : ''}
<tr><td style="padding:24px 24px 8px;text-align:right">${n.categoryName ? `<span style="display:inline-block;background:#FBF1DE;color:#9C560A;border-radius:20px;padding:4px 12px;font-size:12px">${e(n.categoryName)}</span>` : ''}
<h1 style="font-size:22px;line-height:1.6;color:#6E3C07;margin:10px 0 4px">${e(n.title)}</h1>${date ? `<div style="font-size:13px;color:#8a7454">${e(date)}</div>` : ''}
<p style="font-size:16px;line-height:1.9;white-space:pre-line;margin:16px 0">${e(summary)}</p></td></tr>
<tr><td align="center" style="padding:8px 24px 28px"><a href="${newsUrl}" style="display:inline-block;background:#9C560A;color:#ffffff;text-decoration:none;border-radius:10px;padding:13px 28px;font-size:16px;font-weight:bold">اقرأ الخبر كاملاً</a></td></tr>
<tr><td style="background:#FBF7EF;padding:16px 24px;font-size:12px;color:#8a7454;line-height:1.8;text-align:center">وصلتك هذه الرسالة لأنك وافقت على استقبال أخبار ${e(siteName)} عبر البريد.<br><a href="${unsubUrl}" style="color:#9C560A">إلغاء الاشتراك</a></td></tr>
</table></td></tr></table></body></html>`;
}
async function claimAndSend(env, limit = 200) {
  const DB = env.DB, nowIso = now();
  // 1) تجهيز الحملات التي حان وقتها: تحديد المستلمين مرة واحدة
  const due = await DB.prepare("SELECT * FROM mail_campaigns WHERE status='scheduled' AND send_at<=?").bind(nowIso).all();
  for (const c of due.results) {
    const ok = await DB.prepare("UPDATE mail_campaigns SET status='sending',started_at=? WHERE id=? AND status='scheduled'").bind(nowIso, c.id).run();
    if (!ok.meta || !ok.meta.changes) continue;
    const rs = await recipientsFor(env, pj(c.target, {}));
    const stmts = rs.map(u => DB.prepare("INSERT OR IGNORE INTO mail_log(campaign_id,user_id,email,status,at) VALUES (?,?,?,'queued',?)").bind(c.id, u.id, u.email, nowIso));
    for (let i = 0; i < stmts.length; i += 90) await DB.batch(stmts.slice(i, i + 90));
    await DB.prepare('UPDATE mail_campaigns SET total=? WHERE id=?').bind(rs.length, c.id).run();
  }
  // 2) حجز دفعة من الرسائل (يمنع الإرسال المزدوج لو تزامن تشغيلان)
  const claim = rid(8);
  await DB.prepare("UPDATE mail_log SET status='sending',claim=?,at=? WHERE id IN (SELECT l.id FROM mail_log l JOIN mail_campaigns c ON c.id=l.campaign_id WHERE l.status='queued' AND c.status='sending' LIMIT ?)").bind(claim, nowIso, limit).run();
  // رسائل عالقة منذ أكثر من ١٥ دقيقة تُعاد للطابور
  await DB.prepare("UPDATE mail_log SET status='queued',claim=NULL WHERE status='sending' AND at<?").bind(new Date(Date.now() - 15 * 6e4).toISOString()).run();
  const { results: rows } = await DB.prepare("SELECT l.*, c.news_id, c.subject FROM mail_log l JOIN mail_campaigns c ON c.id=l.campaign_id WHERE l.claim=? AND l.status='sending'").bind(claim).all();
  if (rows.length) {
    const s = await getSettings(env); const siteName = s.siteName || 'بيت الطيب'; const cats = Object.fromEntries((s.newsCategories || DEFAULT_NEWS_CATS).map(c => [c.id, c.name]));
    const newsCache = new Map(); const tokens = new Map();
    const toks = await DB.prepare('SELECT m.user_id,m.unsub_token FROM mail_prefs m WHERE m.user_id IN (SELECT user_id FROM mail_log WHERE claim=?)').bind(claim).all();
    for (const t of toks.results) tokens.set(t.user_id, t.unsub_token);
    const msgs = [];
    for (const r of rows) {
      if (!newsCache.has(r.news_id)) {
        const c = await DB.prepare("SELECT data FROM content WHERE id=? AND coll='news'").bind(r.news_id).first(); const n = pj(c && c.data, {}) || {};
        n.categoryName = cats[n.category] || n.type || '';
        const img = n.assetId ? `${siteUrl(env)}/media/${encodeURIComponent(n.assetId)}?s=${await mediaSig(env, n.assetId)}` : null;
        newsCache.set(r.news_id, { n, img });
      }
      const { n, img } = newsCache.get(r.news_id);
      const unsub = `${siteUrl(env)}/mail/unsubscribe?t=${encodeURIComponent(tokens.get(r.user_id) || '')}`;
      const newsUrl = `${siteUrl(env)}/#news-${encodeURIComponent(r.news_id)}`;
      msgs.push({ row: r, mail: { from: env.MAIL_FROM || `${siteName} <news@beit-altayeb.com>`, to: [r.email], subject: r.subject || n.title || siteName, html: emailHtml(env, n, img, newsUrl, unsub, siteName),
        text: `${n.title || ''}\n\n${String(n.summary || n.body || '').slice(0, 600)}\n\nاقرأ الخبر: ${newsUrl}\n\nلإلغاء الاشتراك: ${unsub}`, headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } });
    }
    // كل رسالة لمستلم واحد. نرسل دفعات (حتى ٤٠)، وإن رفض المزود الدفعة بسبب عنوان واحد
    // نرسل رسائلها فرادى. الحد الأقصى ٤٥ طلباً خارجياً في كل تشغيل، والباقي يعود للطابور.
    let budget = 45; const t0 = () => now();
    const batchUrl = env.MAIL_API_URL || 'https://api.resend.com/emails/batch', oneUrl = batchUrl.replace(/\/batch$/, '');
    const call = async (url, payload) => { budget--; try { const res = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify(payload) }); const j = await res.json().catch(() => null); return { res, j }; } catch (e) { return { err: 'تعذر الاتصال بمزود البريد: ' + String(e && e.message || e) }; } };
    const mark = (m, id, err) => id ? DB.prepare("UPDATE mail_log SET status='sent',provider_id=?,error=NULL,at=?,claim=NULL WHERE id=?").bind(String(id), t0(), m.row.id)
      : DB.prepare("UPDATE mail_log SET status='failed',error=?,at=?,claim=NULL WHERE id=?").bind(str(err || 'لم يُرجع المزود معرّفاً للرسالة', 500), t0(), m.row.id);
    const requeue = m => DB.prepare("UPDATE mail_log SET status='queued',claim=NULL WHERE id=?").bind(m.row.id);
    for (let i = 0; i < msgs.length; i += 40) {
      const chunk = msgs.slice(i, i + 40); const st = [];
      if (!env.RESEND_API_KEY) { for (const m of chunk) st.push(mark(m, null, 'لم يُضبط مفتاح خدمة البريد (RESEND_API_KEY)')); }
      else if (budget < 1) { for (const m of chunk) st.push(requeue(m)); }
      else {
        const { res, j, err } = await call(batchUrl, chunk.map(m => m.mail));
        if (res && res.ok && j && Array.isArray(j.data)) chunk.forEach((m, k) => st.push(mark(m, j.data[k] && j.data[k].id, null)));
        else if (res && res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403 && res.status !== 429) {
          for (const m of chunk) { // رفض الدفعة كلها بسبب رسالة: نرسلها فرادى لمعرفة الفاشلة بالتحديد
            if (budget < 1) { st.push(requeue(m)); continue; }
            const one = await call(oneUrl, m.mail);
            st.push(one.res && one.res.ok && one.j && one.j.id ? mark(m, one.j.id) : mark(m, null, one.err || ('مزود البريد: ' + (one.res && one.res.status) + ' ' + ((one.j && (one.j.message || one.j.name)) || ''))));
          }
        } else { const e = err || ('مزود البريد: ' + (res && res.status) + ' ' + ((j && (j.message || j.name)) || '')); for (const m of chunk) st.push(res && res.status === 429 ? requeue(m) : mark(m, null, e)); }
      }
      if (st.length) await DB.batch(st);
    }
  }
  // 3) تحديث عدادات الحملات وإنهاؤها
  const act = await DB.prepare("SELECT id FROM mail_campaigns WHERE status='sending'").all();
  for (const c of act.results) {
    const k = await DB.prepare("SELECT sum(status='sent') s, sum(status='failed') f, sum(status IN ('queued','sending')) q, count(*) t FROM mail_log WHERE campaign_id=?").bind(c.id).first();
    await DB.prepare(`UPDATE mail_campaigns SET sent=?,failed=?,total=?${k.q ? '' : ",status='done',finished_at=?"} WHERE id=?`).bind(...[k.s || 0, k.f || 0, k.t || 0, ...(k.q ? [] : [now()]), c.id]).run();
  }
  return rows.length;
}
const DEFAULT_NEWS_CATS = [['family', 'أخبار العائلة'], ['events', 'الاجتماعات والمناسبات'], ['wedding', 'الزواج'], ['births', 'المواليد'], ['graduation', 'التخرج والنجاح'], ['condolences', 'التعازي'], ['branches', 'أخبار الفروع'], ['history', 'أخبار تاريخية'], ['general', 'إعلانات عامة']].map(([id, name]) => ({ id, name }));
async function mailAdmin(req, ctx, path, body, url, waitUntil) {
  const DB = ctx.env.DB, M = req.method;
  if (!canMail(ctx)) { if (ctx.user) await audit(ctx, { action: 'محاولة دخول إدارة البريد دون صلاحية', type: 'denied', section: 'البريد', ok: 0 }); deny('إدارة البريد للمالك أو لمن منحه صلاحية الإرسال'); }
  if (path === '/api/admin/mail/campaigns') {
    const { results } = await DB.prepare('SELECT c.*, u.name by_name FROM mail_campaigns c LEFT JOIN users u ON u.id=c.created_by ORDER BY c.created_at DESC LIMIT 300').all();
    return J(results.map(c => ({ ...c, target: pj(c.target, {}) })));
  }
  if (path === '/api/admin/mail/log') {
    const id = str(url.searchParams.get('campaign'), 60);
    const { results } = await DB.prepare('SELECT l.id,l.user_id,l.email,l.status,l.provider_id,l.error,l.at,u.name FROM mail_log l LEFT JOIN users u ON u.id=l.user_id WHERE l.campaign_id=? ORDER BY l.id').bind(id).all();
    return J(results.map(r => ({ ...r, email: isSuper(ctx) ? r.email : '' })));
  }
  if (path === '/api/admin/mail/preview') {
    const t = body.target || {}; const rs = await recipientsFor(ctx.env, t);
    return J({ count: rs.length, names: rs.slice(0, 30).map(u => u.name || '') });
  }
  if (path === '/api/admin/mail/send') {
    const newsId = str(body.newsId, 60); const c = await DB.prepare("SELECT data FROM content WHERE id=? AND coll='news' AND deleted=0").bind(newsId).first(); if (!c) bad('الخبر غير موجود');
    const n = pj(c.data, {}) || {}; if (n.status === 'draft') bad('لا يمكن إرسال مسودة. انشر الخبر أولاً.');
    const t = body.target || {}; const target = t.all ? { all: true } : t.branch ? { branch: str(t.branch, 40) } : t.group ? { group: str(t.group, 60) } : Array.isArray(t.users) ? { users: t.users.slice(0, 5000).map(x => str(x, 60)) } : bad('حدد المستلمين');
    const sendAt = body.sendAt ? new Date(body.sendAt) : new Date(); if (isNaN(sendAt)) bad('موعد غير صالح');
    const at = new Date(Math.max(sendAt.getTime(), n.publishAt ? new Date(n.publishAt).getTime() : 0)).toISOString(); // لا يُرسل قبل موعد نشر الخبر
    const id = 'c' + sid();
    await DB.prepare("INSERT INTO mail_campaigns(id,news_id,subject,target,status,send_at,created_by,created_at,total,sent,failed) VALUES (?,?,?,?,'scheduled',?,?,?,0,0,0)").bind(id, newsId, str(body.subject || n.title, 200), JSON.stringify(target), at, ctx.user.id, now()).run();
    await audit(ctx, { action: (at > now() ? 'جدولة إرسال بريد: ' : 'إرسال بريد: ') + (n.title || ''), type: 'mail.send', section: 'البريد', data: { id, newsId, target, sendAt: at } });
    if (at <= now() && waitUntil) waitUntil(claimAndSend(ctx.env).catch(() => {}));
    return J({ ok: true, id, sendAt: at });
  }
  if (path === '/api/admin/mail/retry') {
    const id = str(body.id, 60); const c = await DB.prepare('SELECT * FROM mail_campaigns WHERE id=?').bind(id).first(); if (!c) bad();
    const r = await DB.prepare("UPDATE mail_log SET status='queued',error=NULL WHERE campaign_id=? AND status='failed'").bind(id).run();
    await DB.prepare("UPDATE mail_campaigns SET status='sending',finished_at=NULL WHERE id=?").bind(id).run();
    await audit(ctx, { action: 'إعادة إرسال الرسائل الفاشلة', type: 'mail.retry', section: 'البريد', data: { id, count: r.meta && r.meta.changes } });
    if (waitUntil) waitUntil(claimAndSend(ctx.env).catch(() => {}));
    return J({ ok: true, count: r.meta ? r.meta.changes : 0 });
  }
  if (path === '/api/admin/mail/cancel') {
    const id = str(body.id, 60); await DB.prepare("UPDATE mail_campaigns SET status='cancelled' WHERE id=? AND status='scheduled'").bind(id).run();
    await audit(ctx, { action: 'إلغاء إرسال بريد مجدول', type: 'mail.cancel', section: 'البريد', data: { id } }); return J({ ok: true });
  }
  if (path === '/api/admin/mail/recipients') {
    const { results } = await DB.prepare("SELECT u.id,u.name,u.email,u.person_id,u.status,u.is_super,m.opt_in,m.updated_at FROM users u LEFT JOIN mail_prefs m ON m.user_id=u.id ORDER BY u.name").all();
    const groups = (await DB.prepare('SELECT g.id,g.name,g.created_at,(SELECT count(*) FROM mail_group_members x WHERE x.group_id=g.id) n FROM mail_groups g ORDER BY g.name').all()).results;
    const members = (await DB.prepare('SELECT group_id,user_id FROM mail_group_members').all()).results;
    return J({ users: results.map(u => ({ id: u.id, name: u.name, email: isSuper(ctx) ? u.email : '', personId: u.person_id, status: u.is_super ? 'active' : u.status, optIn: !!u.opt_in, at: u.updated_at })), groups, members });
  }
  if (path === '/api/admin/mail/optout') { // المالك يستطيع إيقاف الإرسال لعضو، ولا يستطيع الاشتراك نيابة عنه
    const uid = str(body.userId, 60); await DB.prepare('UPDATE mail_prefs SET opt_in=0,updated_at=? WHERE user_id=?').bind(now(), uid).run();
    await audit(ctx, { action: 'إيقاف البريد لعضو', type: 'mail.pref', section: 'البريد', data: { uid } }); return J({ ok: true });
  }
  if (path === '/api/admin/mail/groups') {
    if (M === 'DELETE') { const id = str(body.id, 60); await DB.batch([DB.prepare('DELETE FROM mail_group_members WHERE group_id=?').bind(id), DB.prepare('DELETE FROM mail_groups WHERE id=?').bind(id)]); await audit(ctx, { action: 'حذف مجموعة إرسال', type: 'mail.group', section: 'البريد', data: { id } }); return J({ ok: true }); }
    const name = str(body.name, 120).trim(); if (!name) bad('اسم المجموعة مطلوب');
    const id = body.id ? str(body.id, 60) : 'g' + sid(); const members = [...new Set((body.members || []).slice(0, 5000).map(x => str(x, 60)))];
    await DB.batch([DB.prepare('INSERT INTO mail_groups(id,name,created_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').bind(id, name, now()), DB.prepare('DELETE FROM mail_group_members WHERE group_id=?').bind(id),
      ...members.map(u => DB.prepare('INSERT OR IGNORE INTO mail_group_members(group_id,user_id) VALUES (?,?)').bind(id, u))]);
    await audit(ctx, { action: 'حفظ مجموعة إرسال: ' + name, type: 'mail.group', section: 'البريد', data: { id, count: members.length } }); return J({ ok: true, id });
  }
  return null;
}
async function stats(ctx) {
  if (!isStaff(ctx)) deny(); const DB = ctx.env.DB;
  const q = sql => DB.prepare(sql);
  const r = await DB.batch([q("SELECT count(*) c, sum(external=1) ext, sum(deceased=1) dec, sum(minor=1) mn FROM persons WHERE hidden=0"), q("SELECT count(*) c, sum(status='active' OR is_super=1) act, sum(status='pending') pend, sum(person_id IS NOT NULL) linked FROM users"),
    q('SELECT count(*) c FROM marriages'), q("SELECT coll, count(*) c FROM content WHERE deleted=0 GROUP BY coll"), q("SELECT count(*) c FROM requests WHERE status='pending'"),
    q('SELECT count(*) c FROM mail_prefs WHERE opt_in=1'), q("SELECT count(*) c, sum(status='sent') s, sum(status='failed') f FROM mail_log"), q('SELECT count(*) c FROM mail_campaigns'),
    q("SELECT substr(at,1,10) d, count(*) c FROM audit_log WHERE at>? GROUP BY d ORDER BY d").bind(new Date(Date.now() - 30 * 864e5).toISOString())]);
  const one = i => r[i].results[0] || {};
  return J({ persons: one(0), users: one(1), marriages: one(2).c, content: Object.fromEntries(r[3].results.map(x => [x.coll, x.c])), pendingRequests: one(4).c, mailOptIn: one(5).c, mail: one(6), campaigns: one(7).c, activity: r[8].results });
}

/* ---------------- الموجّه ---------------- */
const SEC_HEADERS = { 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' };
function withHeaders(res) { const r = new Response(res.body, res); for (const [k, v] of Object.entries(SEC_HEADERS)) r.headers.set(k, v); return r; }
const SPA_PATHS = ['/login', '/register', '/setup', '/reset'];
async function serveApp(req, env) { const u = new URL(req.url); u.pathname = '/'; u.search = ''; return env.ASSETS.fetch(new Request(u.toString(), { headers: req.headers })); }

export default {
  async scheduled(event, env, c) { c.waitUntil(claimAndSend(env)); },
  async fetch(req, env, ectx) {
    const waitUntil = ectx && ectx.waitUntil ? p => ectx.waitUntil(p) : null;
    const url = new URL(req.url); const path = url.pathname;
    try {
      if (!env.DB || !env.MEDIA) return new Response('إعداد ناقص: أضف ربط قاعدة البيانات DB (D1) وربط MEDIA (KV) من إعدادات المشروع، ثم أعد النشر.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      if (path === '/people.json' || path === '/_worker.js') return new Response('Not found', { status: 404 });
      if (path === '/mail/unsubscribe') return await unsubscribePage(req, env, url);
      if (path.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const origin = req.headers.get('origin'); if (origin && origin !== url.origin) return J({ error: 'مصدر غير مسموح' }, 403);
          if (req.headers.get('x-bt') !== '1') return J({ error: 'طلب غير صالح' }, 400);
        }
        const ctx = await loadCtx(req, env);
        let body = {}; if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') { if (path !== '/api/upload') { const t = await req.text(); if (t.length > 300000) return J({ error: 'الطلب كبير جداً' }, 413); body = pj(t, {}) || {}; } }
        if (path.startsWith('/api/auth/')) { const r = await authRoutes(req, env, ctx, path, body); if (r) return withHeaders(r); }
        if (path === '/api/data') return withHeaders(J(await dataFor(ctx)));
        if (path === '/api/op' && req.method === 'POST') return withHeaders(await opRoute(ctx, body));
        if (path === '/api/requests' && req.method === 'POST') return withHeaders(await submitRequest(ctx, body));
        if (path === '/api/profile' && req.method === 'PUT') return withHeaders(await saveProfile(ctx, body));
        if (path === '/api/upload' && req.method === 'POST') return withHeaders(await upload(req, ctx, url));
        if (path === '/api/rsvp' && req.method === 'POST') { if (!isActive(ctx)) deny(); const e = str(body.event, 80); const ex = await env.DB.prepare('SELECT 1 FROM rsvp WHERE event_id=? AND user_id=?').bind(e, ctx.user.id).first();
          await env.DB.prepare(ex ? 'DELETE FROM rsvp WHERE event_id=? AND user_id=?' : 'INSERT INTO rsvp(event_id,user_id,at) VALUES (?,?,datetime())').bind(e, ctx.user.id).run(); return J({ ok: true, going: !ex }); }
        if (path === '/api/news/read' && req.method === 'POST') return withHeaders(await markRead(ctx, body));
        if (path === '/api/relations/claim' && req.method === 'POST') return withHeaders(await relationClaim(ctx, body));
        if (path === '/api/requests/cancel' && req.method === 'POST') return withHeaders(await myRequestAction(ctx, body, 'cancel'));
        if (path === '/api/requests/reply' && req.method === 'POST') return withHeaders(await myRequestAction(ctx, body, 'reply'));
        if (path === '/api/admin/requests/status' && req.method === 'POST') return withHeaders(await requestStatus(ctx, body));
        if (path === '/api/supervision/request' && req.method === 'POST') return withHeaders(await supervisionRequest(ctx, body));
        if (path === '/api/supervision/mine') return withHeaders(await mySupervision(ctx, body, null));
        if (path === '/api/supervision/cancel' && req.method === 'POST') return withHeaders(await mySupervision(ctx, body, 'cancel'));
        if (path === '/api/supervision/reply' && req.method === 'POST') return withHeaders(await mySupervision(ctx, body, 'reply'));
        if (path === '/api/admin/supervision/requests') return withHeaders(await supervisionAdmin(ctx, body, url, req.method));
        if (path === '/api/admin/supervisors/set' && req.method === 'POST') return withHeaders(await supervisorSet(ctx, body));
        if (path === '/api/ptrees' || path.startsWith('/api/ptrees/')) return withHeaders(await ptreesApi(ctx, req, path, body, url));
        if (path.startsWith('/api/ptree-share/')) return withHeaders(await ptreeShared(ctx, decodeURIComponent(path.slice(17))));
        if (path === '/api/policy' && req.method === 'GET') return withHeaders(await policyPublic(ctx, url));
        if (path === '/api/policy/accept' && req.method === 'POST') return withHeaders(await policyAccept(req, ctx, body));
        if (path === '/api/admin/policy') return withHeaders(await policyAdmin(ctx, req, body));
        if (path === '/api/privacy/request' && req.method === 'POST') return withHeaders(await privacyRequest(req, ctx, body));
        if (path === '/api/privacy/track') return withHeaders(await privacyTrack(ctx, url));
        if (path === '/api/admin/privacy') return withHeaders(await privacyAdmin(ctx, req, body));
        if (path === '/api/relations/set' && req.method === 'POST') return withHeaders(await relationSet(ctx, body));
        if (path === '/api/admin/relations/check') return withHeaders(await relationCheck(ctx));
        if (path === '/api/admin/relations/log') return withHeaders(await relationLog(ctx, url));
        if (path === '/api/admin/relations/claims') return withHeaders(await relationClaimsAdmin(ctx, url));
        if (path === '/api/mail/prefs') return withHeaders(await mailPrefs(ctx, body, req.method));
        if (path === '/api/admin/stats') return withHeaders(await stats(ctx));
        if (path.startsWith('/api/admin/mail/')) { const r = await mailAdmin(req, ctx, path, body, url, waitUntil); if (r) return withHeaders(r); }
        if (path.startsWith('/api/admin/')) { const r = await adminRoutes(req, ctx, path, body, url); if (r) return withHeaders(r); }
        return J({ error: 'غير موجود' }, 404);
      }
      if (path.startsWith('/media/')) { const key = decodeURIComponent(path.slice(7)); const sig = url.searchParams.get('s');
        if (sig && safeEq(sig, await mediaSig(env, key))) { const obj = await env.MEDIA.getWithMetadata(key, { type: 'arrayBuffer' }); if (!obj || !obj.value) return new Response('Not found', { status: 404 });
          return withHeaders(new Response(obj.value, { headers: { 'content-type': (obj.metadata && obj.metadata.type) || 'application/octet-stream', 'cache-control': 'public, max-age=86400' } })); }
        const ctx = await loadCtx(req, env); return withHeaders(await serveMedia(ctx, key)); }
      if (path === '/admin' || path.startsWith('/admin/')) { // حماية مسار الإدارة من جهة الخادم
        const ctx = await loadCtx(req, env);
        if (!ctx.user) return Response.redirect(url.origin + '/login#next=admin', 302);
        if (!isActive(ctx) || !isStaff(ctx)) { await audit(ctx, { action: 'محاولة فتح لوحة الإدارة دون صلاحية', type: 'denied', section: 'الحماية', ok: 0 }); return new Response('<!doctype html><meta charset="utf-8"><body dir="rtl" style="font-family:sans-serif;padding:40px;text-align:center"><h1>غير مصرح</h1><p>لوحة الإدارة خاصة بالمدير الأعلى والمشرفين المعتمدين.</p><a href="/">العودة إلى الموقع</a></body>', { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', ...SEC_HEADERS } }); }
        return withHeaders(await serveApp(req, env));
      }
      if (SPA_PATHS.includes(path)) return withHeaders(await serveApp(req, env));
      return withHeaders(await env.ASSETS.fetch(req));
    } catch (e) {
      if (e instanceof HttpError) return J({ error: e.message }, e.status);
      const msg = String(e && e.message || e);
      if (/protected|append-only|only one super/.test(msg)) return J({ error: 'العملية مرفوضة من قاعدة البيانات: ' + msg }, 403);
      return J({ error: 'خطأ في الخادم' }, 500);
    }
  }
};
