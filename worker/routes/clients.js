import { HttpError, bad, buildInsert, buildUpdate, dateOrNull, json, jsonArr, newId, notFound, nowISO, numOrNull, intOrNull, oneOf, parseArr, readJson, reqStr, str, url } from '../lib/util.js';
import { log, need, can } from '../lib/context.js';
import { loadClientsDerived, deriveSub } from '../lib/derive.js';
import { listClientFiles } from './files.js';
import { openFreeze, effectiveStart, unfreezeCore, runAutoUnfreeze, freezeInfo } from '../lib/freeze.js';
import { addDays, addMonths, diffDays, OPEN_END } from '../lib/shim.js';
import { PAY_METHODS, PAY_TYPES, SUB_TYPES, computeDues, paymentCoverage, dueAt, defaultFirstDue } from '../../public/js/shared.js';

const CLIENT_STATUSES = ['active', 'stopped', 'frozen', 'former'];

function clientFields(b, partial = false) {
  const f = {
    name: b.name !== undefined || !partial ? reqStr(b.name, 'اسم العميل', 150) : undefined,
    store_name: b.store_name !== undefined ? str(b.store_name, 150) : undefined,
    phone: b.phone !== undefined ? str(b.phone, 40) : undefined,
    email: b.email !== undefined ? str(b.email, 150) : undefined,
    business_type: b.business_type !== undefined ? str(b.business_type, 100) : undefined,
    category_ids: b.category_ids !== undefined ? jsonArr(b.category_ids) : undefined,
    tags: b.tags !== undefined ? jsonArr((b.tags || []).map((t) => String(t).trim().slice(0, 40)).filter(Boolean)) : undefined,
    store_url: b.store_url !== undefined ? url(b.store_url) : undefined,
    tiktok_url: b.tiktok_url !== undefined ? url(b.tiktok_url) : undefined,
    tiktok_ads_url: b.tiktok_ads_url !== undefined ? url(b.tiktok_ads_url) : undefined,
    other_links: b.other_links !== undefined ? jsonArr((b.other_links || []).filter((l) => l && l.url).map((l) => ({ label: str(l.label, 60) || 'رابط', url: url(l.url) }))) : undefined,
    start_date: b.start_date !== undefined ? dateOrNull(b.start_date) : undefined,
    platforms: b.platforms !== undefined ? jsonArr(b.platforms) : undefined,
    daily_budget: b.daily_budget !== undefined ? numOrNull(b.daily_budget) : undefined,
    pay_alert_enabled: b.pay_alert_enabled !== undefined ? (b.pay_alert_enabled ? 1 : 0) : undefined,
    pay_alert_days: b.pay_alert_days !== undefined ? Math.min(90, Math.max(0, intOrNull(b.pay_alert_days) ?? 3)) : undefined,
    pay_alert_time: b.pay_alert_time !== undefined ? (/^\d{2}:\d{2}$/.test(String(b.pay_alert_time || '')) ? b.pay_alert_time : null) : undefined,
    followup_every: b.followup_every !== undefined ? Math.max(1, intOrNull(b.followup_every) || 1) : undefined,
    next_contact_date: b.next_contact_date !== undefined ? dateOrNull(b.next_contact_date) : undefined,
    notes: b.notes !== undefined ? str(b.notes, 10000) : undefined,
    logo: b.logo !== undefined ? (b.logo && /^data:image\/(png|jpe?g|webp);base64,/.test(b.logo) && b.logo.length < 400000 ? b.logo : null) : undefined,
    custom_fields: b.custom_fields !== undefined ? jsonArr((b.custom_fields || []).filter((x) => x && x.label).map((x) => ({ label: str(x.label, 60), value: str(x.value, 500) }))) : undefined,
  };
  if (b.ad_goal !== undefined) f.ad_goal = oneOf(b.ad_goal, ['views', 'clicks', 'traffic', 'whatsapp', 'messages', 'sales', 'conversions', 'app_installs', 'awareness', 'leads', 'engagement', 'other'], null);
  if (b.ad_goal_label !== undefined) f.ad_goal_label = str(b.ad_goal_label, 80);
  if (b.ad_goal_desc !== undefined) f.ad_goal_desc = str(b.ad_goal_desc, 1000);
  if (b.ad_kpi !== undefined) f.ad_kpi = str(b.ad_kpi, 80);
  if (b.billing_model !== undefined) f.billing_model = oneOf(b.billing_model, ['subscription', 'commission'], 'subscription');
  if (b.status !== undefined) f.status = oneOf(b.status, CLIENT_STATUSES, 'active');
  return f;
}

export function subFields(ctx, b) {
  const start = dateOrNull(b.start_date) || ctx.today;
  const type = oneOf(b.sub_type, ['fixed', 'open'], 'fixed');
  const monthly = numOrNull(b.monthly_amount);
  const payDay = intOrNull(b.pay_day);
  if (payDay !== null && (payDay < 1 || payDay > 31)) throw bad('يوم الدفع يجب أن يكون بين 1 و31');
  const billing = { sub_type: type, pay_day: payDay, first_due_date: dateOrNull(b.first_due_date), billing_mode: oneOf(b.billing_mode, ['advance', 'arrears'], 'advance') };
  const cycle = intOrNull(b.cycle_days);
  if (cycle !== null && (cycle < 1 || cycle > 365)) throw bad('دورة التحصيل يجب أن تكون بين 1 و365 يومًا');
  billing.cycle_days = cycle;
  if (type === 'open') {
    // An open subscription may have no agreed amount yet — never assume one.
    const m0 = monthly ?? numOrNull(b.amount);
    const m = m0 && m0 > 0 ? m0 : null;
    return { start_date: start, end_date: OPEN_END, duration_months: null, amount: m ?? 0, monthly_amount: m, ...billing,
      ad_budget: numOrNull(b.ad_budget), services: str(b.services, 2000), platforms: jsonArr(b.platforms), notes: str(b.notes, 2000) };
  }
  const months = numOrNull(b.duration_months) ?? (Number(ctx.settings.default_sub_months) || 1);
  const endIn = dateOrNull(b.end_date);
  const end = endIn && endIn !== OPEN_END ? endIn : addDays(addMonths(start, months), -1);
  if (end < start) throw bad('تاريخ النهاية قبل تاريخ البداية');
  return {
    start_date: start, end_date: end, duration_months: months,
    amount: numOrNull(b.amount) ?? (monthly ? monthly * months : 0), monthly_amount: monthly && monthly > 0 ? monthly : null, ...billing,
    ad_budget: numOrNull(b.ad_budget), services: str(b.services, 2000),
    platforms: jsonArr(b.platforms), notes: str(b.notes, 2000),
  };
}

async function getClient(ctx, id) {
  const c = await ctx.env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first();
  if (!c) throw notFound('العميل غير موجود');
  return c;
}
async function currentSub(ctx, clientId) {
  return ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE client_id = ? AND is_current = 1').bind(clientId).first();
}
async function subPaid(ctx, subId) {
  const r = await ctx.env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE subscription_id = ? AND type = 'subscription' AND voided_at IS NULL").bind(subId).first();
  return r.t;
}
// ---- PDF payment receipts ----
const RECEIPT_SEQ_SQL = "UPDATE payments SET receipt_seq = (SELECT COALESCE(MAX(receipt_seq), 0) + 1 FROM payments), receipt_no = 'MB-' || printf('%05d', (SELECT COALESCE(MAX(receipt_seq), 0) + 1 FROM payments)) WHERE id = ? AND receipt_seq IS NULL";
/** Period(s) a subscription payment settled + the next due right after it — from the subscription cycle only. */
async function paymentCover(ctx, p) {
  if (p.type !== 'subscription') return null;
  const sub = p.subscription_id ? await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(p.subscription_id).first() : await currentSub(ctx, p.client_id);
  if (!sub) return null;
  const { results } = await ctx.env.DB.prepare('SELECT id, amount, date, type, subscription_id, prev_due_date, voided_at, created_at FROM payments WHERE client_id = ?').bind(p.client_id).all();
  return { sub, ...paymentCoverage(sub, results, p.id, ctx.today) };
}
async function saveCover(ctx, p) {
  const cov = await paymentCover(ctx, p);
  if (cov?.cover_from) await ctx.env.DB.prepare('UPDATE payments SET cover_from = ?, cover_to = ? WHERE id = ?').bind(cov.cover_from, cov.cover_to, p.id).run();
  return cov;
}
const touch = (ctx, id) => ctx.env.DB.prepare('UPDATE clients SET updated_at = ? WHERE id = ?').bind(nowISO(), id).run();

export async function createClient(ctx, b, extraLog = '') {
  const id = newId('c_');
  const f = clientFields(b);
  const row = { id, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)), status: f.status || 'active', created_by: ctx.user.id, created_at: nowISO(), updated_at: nowISO() };
  if (!row.followup_every) row.followup_every = Number(ctx.settings.followup_default_every) || 1;
  const ins = buildInsert('clients', row);
  const stmts = [ctx.env.DB.prepare(ins.sql).bind(...ins.args)];
  let subId = null;
  if (b.subscription && (b.subscription.amount || b.subscription.monthly_amount || b.subscription.start_date || b.subscription.sub_type === 'open')) {
    subId = newId('s_');
    const s = { id: subId, client_id: id, ...subFields(ctx, b.subscription), status: 'active', is_current: 1, created_at: nowISO(), updated_at: nowISO() };
    const si = buildInsert('subscriptions', s);
    stmts.push(ctx.env.DB.prepare(si.sql).bind(...si.args));
  }
  await ctx.env.DB.batch(stmts);
  await log(ctx, 'إضافة عميل', { entity: 'client', entity_id: id, client_id: id, details: row.name + extraLog });
  return { id, subscription_id: subId };
}

export const clientRoutes = {
  'GET /api/clients': async (ctx) => {
    need(ctx, 'clients.view');
    const scope = ctx.url.searchParams.get('scope') || 'current';
    const where = scope === 'archived' ? "WHERE status = 'former'" : scope === 'all' ? '' : "WHERE status != 'former'";
    await runAutoUnfreeze(ctx);
    let items = await loadClientsDerived(ctx, where);
    if (!can(ctx, 'payments.view')) items = items.map(stripMoney);
    // daily quick check state (today) for the list
    const { results: qc } = await ctx.env.DB.prepare('SELECT client_id, checked_at, user_name FROM quick_checks WHERE date = ?').bind(ctx.today).all();
    const qcBy = Object.fromEntries(qc.map((r) => [r.client_id, r]));
    items = items.map((c) => ({ ...c, checked_today: !!qcBy[c.id], checked_at: qcBy[c.id]?.checked_at || null }));
    return json({ today: ctx.today, items });
  },
  // Quick check (daily): checked=true records "reviewed today", false removes today's record.
  'PUT /api/clients/:id/quick-check': async (ctx) => {
    need(ctx, 'clients.view');
    const c = await getClient(ctx, ctx.params.id);
    const b = await readJson(ctx.req);
    const date = dateOrNull(b.date) || ctx.today;
    if (date > ctx.today) throw bad('لا يمكن التشييك لتاريخ مستقبلي');
    if (b.checked) {
      await ctx.env.DB.prepare('INSERT INTO quick_checks (id, date, client_id, user_id, user_name, checked_at) VALUES (?,?,?,?,?,?) ON CONFLICT(date, client_id) DO NOTHING')
        .bind(newId('qc_'), date, c.id, ctx.user.id, ctx.user.display_name, nowISO()).run();
    } else {
      await ctx.env.DB.prepare('DELETE FROM quick_checks WHERE date = ? AND client_id = ?').bind(date, c.id).run();
    }
    await log(ctx, b.checked ? 'تشييك سريع' : 'إلغاء تشييك سريع', { entity: 'quick_check', entity_id: c.id, client_id: c.id, details: `${c.name} — ${date}` });
    return json({ ok: true, checked: !!b.checked, date });
  },
  'GET /api/clients/:id/quick-checks': async (ctx) => {
    need(ctx, 'clients.view');
    const { results } = await ctx.env.DB.prepare('SELECT date, user_name, checked_at FROM quick_checks WHERE client_id = ? ORDER BY date DESC LIMIT 120').bind(ctx.params.id).all();
    return json({ items: results });
  },
  'GET /api/clients/lite': async (ctx) => {
    // names for pickers in every section that works with clients — but not for an account without any of them
    const LITE = ['clients.view', 'payments.view', 'payments.create', 'quotes.view', 'quotes.create', 'reports.view', 'reports.create', 'campaigns.view', 'tasks.manage', 'followups.manage', 'vault.view', 'activity.view'];
    if (!LITE.some((p) => can(ctx, p))) throw new HttpError(403, 'ليس لديك صلاحية لهذا الإجراء', 'forbidden');
    const { results } = await ctx.env.DB.prepare("SELECT id, name, store_name, phone, logo, status FROM clients ORDER BY name").all();
    return json({ items: results });
  },

  'GET /api/clients/:id': async (ctx) => {
    need(ctx, 'clients.view');
    const id = ctx.params.id;
    await runAutoUnfreeze(ctx);
    const db = ctx.env.DB;
    const S = (sql) => db.prepare(sql).bind(id);
    // The client's own records are read in ONE batch (one round trip), in parallel with the derived
    // client row and the issued-files archive. Same queries and the same response as before.
    const reads = {
      subs: S('SELECT * FROM subscriptions WHERE client_id = ? ORDER BY start_date DESC'),
      paid: S("SELECT subscription_id, SUM(amount) t FROM payments WHERE client_id = ? AND type = 'subscription' AND voided_at IS NULL GROUP BY subscription_id"),
      raw: S('SELECT pay_alert_enabled, pay_alert_days, trial_id FROM clients WHERE id = ?'),
      trial: S('SELECT t.* FROM trials t JOIN clients c ON c.trial_id = t.id WHERE c.id = ?'),
      freezes: S('SELECT * FROM freezes WHERE client_id = ? ORDER BY start_date DESC'),
      payments: can(ctx, 'payments.view') && S('SELECT * FROM payments WHERE client_id = ? ORDER BY date DESC, created_at DESC'),
      campaigns: can(ctx, 'campaigns.view') && S('SELECT * FROM campaigns WHERE client_id = ? ORDER BY updated_at DESC'),
      quick_checks: S('SELECT date, user_name, checked_at FROM quick_checks WHERE client_id = ? ORDER BY date DESC LIMIT 60'),
      followups: S('SELECT * FROM followups WHERE client_id = ? ORDER BY date DESC, created_at DESC LIMIT 100'),
      tasks: S("SELECT * FROM tasks WHERE client_id = ? ORDER BY CASE WHEN status IN ('done','cancelled') THEN 1 ELSE 0 END, due_date"),
      reports: (can(ctx, 'reports.view') || can(ctx, 'reports.create')) && S('SELECT * FROM reports WHERE client_id = ? ORDER BY period_to DESC, created_at DESC'),
      quotes: can(ctx, 'quotes.view') && S('SELECT * FROM quotes WHERE client_id = ?1 OR converted_client_id = ?1 ORDER BY date DESC'),
      vault: can(ctx, 'vault.view') && S('SELECT id, platform, account_name, login_url, ad_account_id, created_at FROM vault_entries WHERE client_id = ? ORDER BY platform'),
      activity: can(ctx, 'activity.view') && S('SELECT * FROM activity_log WHERE client_id = ? ORDER BY created_at DESC LIMIT 100'),
    };
    const keys = Object.keys(reads).filter((k) => reads[k]);
    const [[c], res, files] = await Promise.all([loadClientsDerived(ctx, 'WHERE id = ?', [id]), db.batch(keys.map((k) => reads[k])), listClientFiles(ctx, id)]);
    if (!c) throw notFound('العميل غير موجود');
    const R = Object.fromEntries(keys.map((k, i) => [k, res[i].results]));
    const out = { client: can(ctx, 'payments.view') ? c : stripMoney(c) };
    const subs = R.subs;
    const paidBy = Object.fromEntries(R.paid.map((r) => [r.subscription_id, r.t]));
    const rawClient = R.raw[0];
    out.subscriptions = subs.map((s) => deriveSub(ctx, s, paidBy[s.id] || 0, rawClient));
    if (rawClient.trial_id) out.trial = R.trial[0] || null;
    out.freezes = R.freezes;
    if (can(ctx, 'payments.view')) {
      out.payments = R.payments;
      const cur = subs.find((x) => x.is_current);
      const fr = R.freezes.find((f) => !f.end_date);  // the open freeze (newest first)
      out.dues = cur && c.billing_model !== 'commission' ? computeDues(cur, out.payments, ctx.today, { frozenFrom: cur.status === 'frozen' ? (fr ? effectiveStart(fr, ctx.settings.timezone) : ctx.today) : null }) : [];
    }
    if (can(ctx, 'campaigns.view')) out.campaigns = R.campaigns;
    out.quick_checks = R.quick_checks;
    out.followups = R.followups.map((f) => ({ ...f, checklist: parseArr(f.checklist), campaign_ids: parseArr(f.campaign_ids) }));
    out.tasks = R.tasks;
    if (R.reports) out.reports = R.reports;
    if (R.quotes) out.quotes = R.quotes.map((x) => ({ ...x, items: parseArr(x.items) }));
    if (R.vault) out.vault = R.vault;
    if (R.activity) out.activity = R.activity;
    out.files = files;
    return json(out);
  },

  'POST /api/clients': async (ctx) => {
    need(ctx, 'clients.create');
    const b = await readJson(ctx.req);
    return json(await createClient(ctx, b));
  },

  'PUT /api/clients/:id': async (ctx) => {
    need(ctx, 'clients.edit');
    const c = await getClient(ctx, ctx.params.id);
    const b = await readJson(ctx.req);
    const f = clientFields(b, true);
    delete f.status; // status changes go through explicit actions
    const up = buildUpdate('clients', c.id, { ...f, updated_at: nowISO() });
    if (up) await ctx.env.DB.prepare(up.sql).bind(...up.args).run();
    const changed = Object.keys(f).filter((k) => f[k] !== undefined && String(f[k] ?? '') !== String(c[k] ?? '')).length;
    await log(ctx, 'تعديل بيانات العميل', { entity: 'client', entity_id: c.id, client_id: c.id, details: `${c.name} — ${changed} حقل` });
    return json({ ok: true });
  },

  // What a permanent delete would remove (shown in the confirmation dialog).
  'GET /api/clients/:id/delete-preview': async (ctx) => {
    need(ctx, 'clients.delete');
    const c = await getClient(ctx, ctx.params.id);
    const n = async (t, col = 'client_id') => (await ctx.env.DB.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${col} = ?`).bind(c.id).first()).n;
    return json({ name: c.name, owner_only: true, can_delete: ctx.user.role === 'owner', counts: {
      subscriptions: await n('subscriptions'), payments: await n('payments'), freezes: await n('freezes'), campaigns: await n('campaigns'), reports: await n('reports'),
      followups: await n('followups'), checklist: await n('checklist_entries'), vault: await n('vault_entries'), tasks: await n('tasks'), quotes: await n('quotes') } });
  },
  'DELETE /api/clients/:id': async (ctx) => {
    need(ctx, 'clients.delete');
    if (ctx.user.role !== 'owner') throw new HttpError(403, 'الحذف النهائي للعملاء متاح لمالك التطبيق فقط — يمكنك الأرشفة بدلًا من ذلك');
    const c = await getClient(ctx, ctx.params.id);
    const db = ctx.env.DB;
    await db.prepare('DELETE FROM payment_receipts WHERE payment_id IN (SELECT id FROM payments WHERE client_id = ?)').bind(c.id).run();
    await db.batch([db.prepare('DELETE FROM issued_file_chunks WHERE file_id IN (SELECT id FROM issued_files WHERE client_id = ?)').bind(c.id), db.prepare('DELETE FROM issued_files WHERE client_id = ?').bind(c.id), db.prepare('DELETE FROM review_round_items WHERE client_id = ?').bind(c.id)]);
    await db.batch([
      db.prepare('DELETE FROM report_images WHERE report_id IN (SELECT id FROM reports WHERE client_id = ?)').bind(c.id),
      ...['subscriptions', 'freezes', 'payments', 'campaign_snapshots', 'campaigns', 'followups', 'reports', 'vault_entries', 'checklist_entries', 'quick_checks'].map((t) => db.prepare(`DELETE FROM ${t} WHERE client_id = ?`).bind(c.id)),
      db.prepare('UPDATE tasks SET client_id = NULL WHERE client_id = ?').bind(c.id),
      db.prepare('UPDATE quotes SET client_id = NULL WHERE client_id = ?').bind(c.id),
      db.prepare('UPDATE quotes SET converted_client_id = NULL WHERE converted_client_id = ?').bind(c.id),
      db.prepare('DELETE FROM clients WHERE id = ?').bind(c.id),
    ]);
    await ctx.env.DB.prepare('UPDATE trials SET converted_client_id = NULL WHERE converted_client_id = ?').bind(c.id).run();
    await log(ctx, 'حذف عميل', { entity: 'client', entity_id: c.id, details: c.name });
    return json({ ok: true });
  },

  // archive = move to former clients; nothing is deleted
  'POST /api/clients/:id/archive': async (ctx) => {
    need(ctx, 'clients.edit');
    const c = await getClient(ctx, ctx.params.id);
    const b = await readJson(ctx.req).catch(() => ({}));
    const db = ctx.env.DB;
    await db.batch([
      db.prepare("UPDATE clients SET status = 'former', archived_at = ?, updated_at = ? WHERE id = ?").bind(nowISO(), nowISO(), c.id),
      db.prepare("UPDATE subscriptions SET status = 'stopped', updated_at = ? WHERE client_id = ? AND is_current = 1 AND status != 'ended'").bind(nowISO(), c.id),
    ]);
    await log(ctx, 'نقل العميل إلى الأرشيف', { entity: 'client', entity_id: c.id, client_id: c.id, details: str(b?.reason, 500) || c.name });
    return json({ ok: true });
  },
  'POST /api/clients/:id/reactivate': async (ctx) => {
    need(ctx, 'clients.edit');
    const c = await getClient(ctx, ctx.params.id);
    const db = ctx.env.DB;
    await db.batch([
      db.prepare("UPDATE clients SET status = 'active', archived_at = NULL, updated_at = ? WHERE id = ?").bind(nowISO(), c.id),
      db.prepare("UPDATE subscriptions SET status = 'active', updated_at = ? WHERE client_id = ? AND is_current = 1 AND status = 'stopped'").bind(nowISO(), c.id),
    ]);
    await log(ctx, 'إعادة تفعيل العميل', { entity: 'client', entity_id: c.id, client_id: c.id, details: c.name });
    return json({ ok: true });
  },
  'POST /api/clients/:id/stop': async (ctx) => {
    need(ctx, 'clients.edit');
    const c = await getClient(ctx, ctx.params.id);
    const b = await readJson(ctx.req).catch(() => ({}));
    const db = ctx.env.DB;
    await db.batch([
      db.prepare("UPDATE clients SET status = 'stopped', updated_at = ? WHERE id = ?").bind(nowISO(), c.id),
      db.prepare("UPDATE subscriptions SET status = 'stopped', updated_at = ? WHERE client_id = ? AND is_current = 1 AND status IN ('active','pending_renewal')").bind(nowISO(), c.id),
    ]);
    await log(ctx, 'إيقاف العميل', { entity: 'client', entity_id: c.id, client_id: c.id, details: str(b?.reason, 500) || c.name });
    return json({ ok: true });
  },

  // ---------------- Subscriptions ----------------
  'GET /api/subscriptions': async (ctx) => {
    need(ctx, 'clients.view');
    const items = (await loadClientsDerived(ctx, "WHERE status != 'former'")).filter((c) => c.sub).map((c) => ({ client: { id: c.id, name: c.name, store_name: c.store_name, logo: c.logo, status: c.status }, sub: c.sub }));
    return json({ items: can(ctx, 'payments.view') ? items : items.map((i) => ({ ...i, sub: { ...i.sub, amount: null, paid: null, remaining: null } })) });
  },
  'POST /api/clients/:id/subscriptions': async (ctx) => {
    need(ctx, 'subscriptions.edit');
    const c = await getClient(ctx, ctx.params.id);
    const b = await readJson(ctx.req);
    const prev = await currentSub(ctx, c.id);
    const id = newId('s_');
    const row = { id, client_id: c.id, ...subFields(ctx, b), status: 'active', is_current: 1, renewed_from: prev?.id || null, created_at: nowISO(), updated_at: nowISO() };
    const ins = buildInsert('subscriptions', row);
    const db = ctx.env.DB;
    const stmts = [];
    if (prev) stmts.push(db.prepare("UPDATE subscriptions SET is_current = 0, status = 'ended', updated_at = ? WHERE id = ?").bind(nowISO(), prev.id));
    stmts.push(db.prepare(ins.sql).bind(...ins.args));
    if (c.status !== 'former') stmts.push(db.prepare("UPDATE clients SET status = 'active', updated_at = ? WHERE id = ?").bind(nowISO(), c.id));
    if (b.update_budget && row.ad_budget !== null) stmts.push(db.prepare('UPDATE clients SET daily_budget = ? WHERE id = ?').bind(row.ad_budget, c.id));
    await db.batch(stmts);
    await log(ctx, prev ? 'تجديد اشتراك' : 'إضافة اشتراك', { entity: 'subscription', entity_id: id, client_id: c.id, details: `${row.start_date} → ${row.end_date} — ${row.amount}` });
    return json({ id });
  },
  'PUT /api/subscriptions/:id': async (ctx) => {
    need(ctx, 'subscriptions.edit');
    const s = await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(ctx.params.id).first();
    if (!s) throw notFound();
    const b = await readJson(ctx.req);
    const f = subFields(ctx, { ...s, platforms: parseArr(s.platforms), ...b, end_date: b.end_date ?? s.end_date });
    if (b.status !== undefined) f.status = oneOf(b.status, ['active', 'stopped', 'pending_renewal', 'ended', 'frozen'], s.status);
    const up = buildUpdate('subscriptions', s.id, { ...f, updated_at: nowISO() });
    await ctx.env.DB.prepare(up.sql).bind(...up.args).run();
    await log(ctx, 'تعديل اشتراك', { entity: 'subscription', entity_id: s.id, client_id: s.client_id, details: `${f.start_date} → ${f.end_date} — ${f.amount}` });
    return json({ ok: true });
  },
  // Change the next due date without recording a payment (null = back to the automatic schedule).
  'PUT /api/subscriptions/:id/next-due': async (ctx) => {
    need(ctx, 'payments.create');
    const s = await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(ctx.params.id).first();
    if (!s) throw notFound();
    const b = await readJson(ctx.req);
    const next = b.date === null ? null : dateOrNull(b.date);
    if (b.date !== null && !next) throw bad('اختر تاريخًا صحيحًا');
    const [before] = await loadClientsDerived(ctx, 'WHERE id = ?', [s.client_id]);
    await ctx.env.DB.prepare('UPDATE subscriptions SET next_due_override = ?, updated_at = ? WHERE id = ?').bind(next, nowISO(), s.id).run();
    const [after] = await loadClientsDerived(ctx, 'WHERE id = ?', [s.client_id]);
    await log(ctx, 'تعديل موعد الدفعة القادمة', { entity: 'subscription', entity_id: s.id, client_id: s.client_id, details: `${before?.sub?.next_due || '—'} → ${after?.sub?.next_due || '—'}${next === null ? ' (رجوع للجدول التلقائي)' : ''}` });
    return json({ ok: true, next_due: after?.sub?.next_due || null });
  },
  'DELETE /api/subscriptions/:id': async (ctx) => {
    need(ctx, 'subscriptions.edit');
    const s = await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(ctx.params.id).first();
    if (!s) throw notFound();
    const db = ctx.env.DB;
    const stmts = [db.prepare('DELETE FROM freezes WHERE subscription_id = ?').bind(s.id), db.prepare('UPDATE payments SET subscription_id = NULL WHERE subscription_id = ?').bind(s.id), db.prepare('DELETE FROM subscriptions WHERE id = ?').bind(s.id)];
    if (s.is_current) stmts.push(db.prepare('UPDATE subscriptions SET is_current = 1 WHERE id = (SELECT id FROM subscriptions WHERE client_id = ? AND id != ? ORDER BY start_date DESC LIMIT 1)').bind(s.client_id, s.id));
    await db.batch(stmts);
    await log(ctx, 'حذف اشتراك', { entity: 'subscription', entity_id: s.id, client_id: s.client_id });
    return json({ ok: true });
  },

  // ---------------- Freeze / Unfreeze ----------------
  'POST /api/clients/:id/freeze': async (ctx) => {
    need(ctx, 'subscriptions.freeze');
    const c = await getClient(ctx, ctx.params.id);
    const s = await currentSub(ctx, c.id);
    if (!s) throw bad('لا يوجد اشتراك حالي لهذا العميل');
    if (s.status === 'frozen' || await openFreeze(ctx, c.id)) throw bad('الاشتراك مجمد بالفعل');
    const b = await readJson(ctx.req);
    const id = newId('f_');
    const start = dateOrNull(b.start_date) || ctx.today;
    if (start > ctx.today) throw bad('تاريخ بداية التجميد لا يمكن أن يكون في المستقبل — التجميد يبدأ عند تسجيله');
    // optional expected unfreeze date (or the old "expected days"); never required
    let expected = dateOrNull(b.expected_end_date);
    if (!expected && intOrNull(b.expected_days) > 0) expected = addDays(start, intOrNull(b.expected_days));
    if (expected && expected <= start) throw bad('التاريخ المتوقع لفك التجميد يجب أن يكون بعد بداية التجميد');
    const auto = !!expected && !!b.auto_unfreeze;
    const pause = b.pause_work === undefined ? !!ctx.settings.freeze_pause_work : !!b.pause_work;
    const db = ctx.env.DB;
    await db.batch([
      db.prepare('INSERT INTO freezes (id, subscription_id, client_id, start_date, reason, expected_days, expected_end_date, auto_unfreeze, notes, pause_work, end_before, frozen_by, recorded_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, s.id, c.id, start, str(b.reason, 500), expected ? diffDays(start, expected) : null, expected, auto ? 1 : 0, str(b.notes, 2000), pause ? 1 : 0, s.end_date, ctx.user?.display_name || null, ctx.today, nowISO()),
      db.prepare("UPDATE subscriptions SET status = 'frozen', updated_at = ? WHERE id = ?").bind(nowISO(), s.id),
      db.prepare("UPDATE clients SET status = 'frozen', updated_at = ? WHERE id = ?").bind(nowISO(), c.id),
    ]);
    await log(ctx, 'تجميد اشتراك', { entity: 'freeze', entity_id: id, client_id: c.id,
      details: `من ${start}${expected ? ` — متوقع حتى ${expected}${auto ? ' (فك تلقائي)' : ' (فك يدوي)'}` : ' — بدون مدة محددة'}${b.reason ? ' — ' + str(b.reason, 200) : ''}` });
    return json({ id, start_date: start, expected_end_date: expected, auto_unfreeze: auto });
  },
  // Change / clear the expected date and the auto-unfreeze option of the open freeze.
  'PUT /api/clients/:id/freeze': async (ctx) => {
    need(ctx, 'subscriptions.freeze');
    const c = await getClient(ctx, ctx.params.id);
    const fr = await openFreeze(ctx, c.id);
    if (!fr) throw bad('لا يوجد تجميد مفتوح لهذا العميل');
    const b = await readJson(ctx.req);
    const since = effectiveStart(fr, ctx.settings.timezone);
    const expected = dateOrNull(b.expected_end_date);
    if (expected && expected <= since) throw bad('التاريخ المتوقع لفك التجميد يجب أن يكون بعد بداية التجميد');
    const auto = !!expected && !!b.auto_unfreeze;
    await ctx.env.DB.prepare('UPDATE freezes SET expected_end_date = ?, expected_days = ?, auto_unfreeze = ? WHERE id = ? AND end_date IS NULL')
      .bind(expected, expected ? diffDays(since, expected) : null, auto ? 1 : 0, fr.id).run();
    await log(ctx, 'تعديل التجميد', { entity: 'freeze', entity_id: fr.id, client_id: c.id, details: expected ? `التاريخ المتوقع ${expected}${auto ? ' (فك تلقائي)' : ' (فك يدوي)'}` : 'بدون تاريخ متوقع' });
    if (auto && expected <= ctx.today) await runAutoUnfreeze(ctx);
    return json({ ok: true });
  },
  // «فك التجميد الآن» (no body) or with a past date. Allowed at any time — the expected date never blocks it.
  'POST /api/clients/:id/unfreeze': async (ctx) => {
    need(ctx, 'subscriptions.unfreeze');
    const c = await getClient(ctx, ctx.params.id);
    const s = await currentSub(ctx, c.id);
    const fr = await openFreeze(ctx, c.id);
    if (!s || !fr) throw bad('لا يوجد تجميد مفتوح لهذا العميل');
    const b = await readJson(ctx.req).catch(() => ({}));
    const r = await unfreezeCore(ctx, c, s, fr, { end: dateOrNull(b?.end_date), extend: b?.extend, mode: 'manual' });
    return json(r);
  },

  // ---------------- Payments ----------------
  'GET /api/payments': async (ctx) => {
    need(ctx, 'payments.view');
    const { results } = await ctx.env.DB.prepare('SELECT p.*, c.name AS client_name, c.store_name, c.phone AS client_phone, c.logo FROM payments p JOIN clients c ON c.id = p.client_id ORDER BY p.date DESC, p.created_at DESC LIMIT 5000').all();
    const due = Object.fromEntries((await loadClientsDerived(ctx, "WHERE status != 'former'")).filter((c) => c.sub).map((c) => [c.id, { next_due: c.sub.next_due, days_to_due: c.sub.days_to_due, pay_status: c.sub.pay_status }]));
    return json({ today: ctx.today, items: results.map((p) => ({ ...p, client_due: due[p.client_id] || null })) });
  },
  'POST /api/clients/:id/payments': async (ctx) => {
    need(ctx, 'payments.create');
    const c = await getClient(ctx, ctx.params.id);
    const b = await readJson(ctx.req);
    const amount = numOrNull(b.amount);
    if (!amount || amount <= 0) throw bad('أدخل مبلغًا صحيحًا');
    const clientKey = str(b.client_key, 64);
    if (clientKey) {  // same form submitted twice (double tap / retry) → return the first result
      const dup = await ctx.env.DB.prepare('SELECT id, next_due_date FROM payments WHERE client_key = ?').bind(clientKey).first();
      if (dup) return json({ id: dup.id, next_due: dup.next_due_date, duplicate: true });
    }
    const receipt = b.receipt ? checkReceipt(b.receipt) : null;
    const type = oneOf(b.type, Object.keys(PAY_TYPES), 'subscription');
    let subId = str(b.subscription_id, 40);
    if (!subId && type === 'subscription') subId = (await currentSub(ctx, c.id))?.id || null;
    const row = { id: newId('p_'), client_id: c.id, subscription_id: subId, amount, date: dateOrNull(b.date) || ctx.today, method: oneOf(b.method, Object.keys(PAY_METHODS), 'transfer'), period: str(b.period, 100), type, reference: str(b.reference, 100), notes: str(b.notes, 1000), created_at: nowISO() };
    if (row.date > ctx.today) throw bad('تاريخ استلام الدفعة لا يمكن أن يكون في المستقبل');
    // Same client + amount + date + type recorded in the last 30 minutes: ask before recording it again
    // (a double tap is already handled by client_key; this catches the same payment entered twice).
    if (!b.confirm_duplicate) {
      const since = new Date(Date.now() - 30 * 60e3).toISOString();
      const same = await ctx.env.DB.prepare('SELECT receipt_no, created_at FROM payments WHERE client_id = ? AND amount = ? AND date = ? AND type = ? AND voided_at IS NULL AND created_at >= ? ORDER BY created_at DESC').bind(c.id, amount, row.date, type, since).first();
      if (same) throw new HttpError(409, `سُجّلت دفعة مماثلة لهذا العميل قبل قليل (${amount} بتاريخ ${row.date}${same.receipt_no ? ` — ${same.receipt_no}` : ''}). هل تريد تسجيلها مرة أخرى؟`, 'possible_duplicate');
    }
    // Next due date: after N days from the receipt date, an exact date, or the automatic schedule.
    const mode = oneOf(b.next_due_mode, ['auto', 'days', 'date', 'none'], 'auto');
    const sub = subId ? await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(subId).first() : null;
    let nextDue = null, nextDays = null;
    if (sub && (mode === 'days' || mode === 'date')) {
      if (mode === 'days') { nextDays = intOrNull(b.next_due_days); if (!nextDays || nextDays < 1 || nextDays > 365) throw bad('عدد أيام الدفعة القادمة يجب أن يكون بين 1 و365'); nextDue = addDays(row.date, nextDays); }
      else { nextDue = dateOrNull(b.next_due_date); if (!nextDue) throw bad('اختر تاريخ الدفعة القادمة'); if (nextDue <= row.date) throw bad('موعد الدفعة القادمة يجب أن يكون بعد تاريخ الاستلام'); nextDays = diffDays(row.date, nextDue); }
    }
    let prevDue = null;
    if (sub) {
      const [cur] = await loadClientsDerived(ctx, 'WHERE id = ?', [c.id]);
      prevDue = cur?.sub?.id === sub.id ? cur.sub.next_due || null : null;
    }
    Object.assign(row, { prev_due_date: prevDue, next_due_date: nextDue, next_due_days: nextDue ? nextDays : null, client_key: clientKey, has_receipt: receipt ? 1 : 0, created_by: ctx.user.id });
    const ins = buildInsert('payments', row);
    const stmts = [ctx.env.DB.prepare(ins.sql).bind(...ins.args), ctx.env.DB.prepare(RECEIPT_SEQ_SQL).bind(row.id)];
    if (receipt) stmts.push(ctx.env.DB.prepare('INSERT INTO payment_receipts (payment_id, mime, size, data, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?)').bind(row.id, receipt.mime, receipt.size, receipt.data, ctx.user.id, nowISO()));
    if (sub && nextDue) stmts.push(ctx.env.DB.prepare('UPDATE subscriptions SET next_due_override = ?, updated_at = ? WHERE id = ?').bind(nextDue, nowISO(), sub.id));
    if (b.alert && typeof b.alert === 'object') {
      const t = /^\d{2}:\d{2}$/.test(String(b.alert.time || '')) ? b.alert.time : null;
      stmts.push(ctx.env.DB.prepare('UPDATE clients SET pay_alert_enabled = ?, pay_alert_days = ?, pay_alert_time = ? WHERE id = ?')
        .bind(b.alert.enabled ? 1 : 0, Math.min(90, Math.max(0, intOrNull(b.alert.days) ?? 1)), t, c.id));
    }
    try { await ctx.env.DB.batch(stmts); }
    catch (e) {
      if (clientKey && /UNIQUE/i.test(String(e.message))) { const dup = await ctx.env.DB.prepare('SELECT id, next_due_date FROM payments WHERE client_key = ?').bind(clientKey).first(); if (dup) return json({ id: dup.id, next_due: dup.next_due_date, duplicate: true }); }
      throw e;
    }
    if (sub && mode === 'auto' && sub.next_due_override) {
      // manual due date + "paid": move to the next date of the client's own cycle after it (payment date is ignored)
      const first = sub.first_due_date || defaultFirstDue(sub), pd = sub.pay_day || Number(first.slice(8)), cyc = sub.cycle_days || null;
      let k = 0, nd = dueAt(first, pd, cyc, 0);
      while (nd <= sub.next_due_override && k < 1200) nd = dueAt(first, pd, cyc, ++k);
      await ctx.env.DB.prepare('UPDATE subscriptions SET next_due_override = ?, updated_at = ? WHERE id = ?').bind(nd, nowISO(), sub.id).run();
    }
    const cov = await saveCover(ctx, row);
    if (sub && mode === 'auto') {  // record the next due of the client's own cycle right after this payment
      const [after] = await loadClientsDerived(ctx, 'WHERE id = ?', [c.id]);
      nextDue = (sub.next_due_override ? after?.sub?.next_due : cov?.next_due || after?.sub?.next_due) || null;
      if (nextDue) await ctx.env.DB.prepare('UPDATE payments SET next_due_date = ? WHERE id = ?').bind(nextDue, row.id).run();
    }
    await touch(ctx, c.id);
    await log(ctx, 'تسجيل دفعة', { entity: 'payment', entity_id: row.id, client_id: c.id, details: `${amount} — ${PAY_METHODS[row.method]} — استلام ${row.date}${nextDue ? ` — الدفعة القادمة ${nextDue}${nextDays && mode === 'days' ? ` (بعد ${nextDays} يوم)` : ''}` : ''}` });
    if (nextDue && b.alert?.enabled) await log(ctx, 'جدولة تنبيه الدفعة القادمة', { entity: 'alert', entity_id: c.id, client_id: c.id, details: `${nextDue}${b.alert.days ? ` — قبلها بـ ${b.alert.days} يوم` : ''}${b.alert.time ? ` — الساعة ${b.alert.time}` : ''}` });
    if (receipt) await log(ctx, 'إرفاق صورة حوالة', { entity: 'payment', entity_id: row.id, client_id: c.id, details: `${Math.round(receipt.size / 1024)} KB` });
    const rn = await ctx.env.DB.prepare('SELECT receipt_no FROM payments WHERE id = ?').bind(row.id).first();
    return json({ id: row.id, next_due: nextDue, receipt_no: rn?.receipt_no || null });
  },
  'PUT /api/payments/:id': async (ctx) => {
    need(ctx, 'payments.create');
    const p = await ctx.env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound();
    const b = await readJson(ctx.req);
    const amount = numOrNull(b.amount);
    if (!amount || amount <= 0) throw bad('أدخل مبلغًا صحيحًا');
    const next = { amount, date: dateOrNull(b.date) || p.date, method: oneOf(b.method, Object.keys(PAY_METHODS), p.method), period: str(b.period, 100), type: oneOf(b.type, Object.keys(PAY_TYPES), p.type), reference: str(b.reference, 100), notes: str(b.notes, 1000) };
    if (next.date > ctx.today) throw bad('تاريخ التحويل لا يمكن أن يكون في المستقبل');
    const LBL = { amount: 'المبلغ', date: 'تاريخ التحويل', method: 'طريقة الدفع', period: 'الفترة', type: 'النوع', reference: 'المرجع', notes: 'الملاحظات' };
    const changes = Object.keys(next).filter((k) => String(next[k] ?? '') !== String(p[k] ?? '')).map((k) => `${LBL[k]}: ${p[k] ?? '—'} → ${next[k] ?? '—'}`);
    const up = buildUpdate('payments', p.id, { ...next, updated_at: nowISO() });
    await ctx.env.DB.prepare(up.sql).bind(...up.args).run();
    if (next.amount !== p.amount || next.date !== p.date || next.type !== p.type) await saveCover(ctx, { ...p, ...next });
    await log(ctx, 'تعديل دفعة', { entity: 'payment', entity_id: p.id, client_id: p.client_id, details: changes.join(' • ') || 'بدون تغيير' });
    return json({ ok: true });
  },
  'GET /api/payments/:id': async (ctx) => {
    need(ctx, 'payments.view');
    const p = await ctx.env.DB.prepare('SELECT p.*, c.name AS client_name, c.store_name, c.phone AS client_phone, c.logo, u.display_name AS created_by_name FROM payments p JOIN clients c ON c.id = p.client_id LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound('الدفعة غير موجودة');
    const r = await ctx.env.DB.prepare('SELECT mime, size, uploaded_at FROM payment_receipts WHERE payment_id = ?').bind(p.id).first();
    const { results: history } = await ctx.env.DB.prepare("SELECT action, details, user_name, created_at FROM activity_log WHERE entity = 'payment' AND entity_id = ? ORDER BY created_at DESC").bind(p.id).all();
    const [c] = await loadClientsDerived(ctx, 'WHERE id = ?', [p.client_id]);
    return json({ payment: p, receipt: r || null, history, client_due: c?.sub ? { next_due: c.sub.next_due, days_to_due: c.sub.days_to_due, pay_status: c.sub.pay_status, amount_due: c.sub.amount_due, partial: c.sub.partial } : null });
  },
  // Everything the PDF payment receipt shows. Numbers are permanent; the first issue date is kept.
  'GET /api/payments/:id/receipt-doc': async (ctx) => {
    need(ctx, 'payments.view');
    const db = ctx.env.DB;
    let p = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound('الدفعة غير موجودة');
    if (!p.receipt_no) await db.prepare(RECEIPT_SEQ_SQL).bind(p.id).run();
    const cov = await paymentCover(ctx, p);
    if (cov?.cover_from && !p.cover_from) await db.prepare('UPDATE payments SET cover_from = ?, cover_to = ? WHERE id = ?').bind(cov.cover_from, cov.cover_to, p.id).run();
    const first = !p.receipt_issued_at;
    if (first) await db.prepare('UPDATE payments SET receipt_issued_at = ? WHERE id = ?').bind(nowISO(), p.id).run();
    p = await db.prepare('SELECT * FROM payments WHERE id = ?').bind(p.id).first();
    const c = await getClient(ctx, p.client_id);
    const sub = cov?.sub || (p.subscription_id ? await db.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(p.subscription_id).first() : null);
    const cycle = sub ? (sub.cycle_days ? `كل ${sub.cycle_days} يوم` : `شهري — يوم ${sub.pay_day || Number((sub.first_due_date || sub.start_date || '').slice(8)) || ''} من كل شهر`) : null;
    if (first) await log(ctx, 'إصدار إيصال دفع', { entity: 'payment', entity_id: p.id, client_id: c.id, details: `${p.receipt_no} — ${p.amount}` });
    return json({
      receipt: {
        id: p.id, receipt_no: p.receipt_no, issued_at: p.receipt_issued_at, amount: p.amount, date: p.date, method: p.method, type: p.type,
        reference: p.reference, notes: p.notes, period: p.period, voided: !!p.voided_at,
        cover_from: p.cover_from || cov?.cover_from || null, cover_to: p.cover_to || cov?.cover_to || null, prev_due: p.prev_due_date,
        next_due: p.next_due_date || cov?.next_due || null, partial: !!cov?.partial,
      },
      client: { id: c.id, name: c.name, store_name: c.store_name, phone: c.phone, logo: c.logo, start_date: c.start_date, business_type: c.business_type },
      sub: sub ? { type: SUB_TYPES[sub.sub_type] || 'اشتراك', monthly: sub.monthly_amount ?? sub.amount, start_date: sub.start_date, end_date: sub.sub_type === 'open' ? null : sub.end_date, services: sub.services, cycle } : null,
    });
  },
  // Receipt image — authenticated only, never cached publicly.
  'GET /api/payments/:id/receipt': async (ctx) => {
    need(ctx, 'payments.view');
    const r = await ctx.env.DB.prepare('SELECT mime, data FROM payment_receipts WHERE payment_id = ?').bind(ctx.params.id).first();
    if (!r) throw notFound('لا توجد صورة حوالة');
    const bin = Uint8Array.from(atob(r.data), (ch) => ch.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': r.mime, 'cache-control': 'private, no-store', 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' } });
  },
  'PUT /api/payments/:id/receipt': async (ctx) => {
    need(ctx, 'payments.create');
    const p = await ctx.env.DB.prepare('SELECT id, client_id, has_receipt FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound();
    const rc = checkReceipt((await readJson(ctx.req)).receipt);
    await ctx.env.DB.batch([
      ctx.env.DB.prepare('INSERT INTO payment_receipts (payment_id, mime, size, data, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?) ON CONFLICT(payment_id) DO UPDATE SET mime = excluded.mime, size = excluded.size, data = excluded.data, uploaded_by = excluded.uploaded_by, uploaded_at = excluded.uploaded_at')
        .bind(p.id, rc.mime, rc.size, rc.data, ctx.user.id, nowISO()),
      ctx.env.DB.prepare('UPDATE payments SET has_receipt = 1, updated_at = ? WHERE id = ?').bind(nowISO(), p.id),
    ]);
    await log(ctx, p.has_receipt ? 'استبدال صورة الحوالة' : 'إرفاق صورة حوالة', { entity: 'payment', entity_id: p.id, client_id: p.client_id, details: `${Math.round(rc.size / 1024)} KB` });
    return json({ ok: true });
  },
  'DELETE /api/payments/:id/receipt': async (ctx) => {
    need(ctx, 'payments.create');
    const p = await ctx.env.DB.prepare('SELECT id, client_id FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound();
    await ctx.env.DB.batch([ctx.env.DB.prepare('DELETE FROM payment_receipts WHERE payment_id = ?').bind(p.id), ctx.env.DB.prepare('UPDATE payments SET has_receipt = 0, updated_at = ? WHERE id = ?').bind(nowISO(), p.id)]);
    await log(ctx, 'حذف صورة الحوالة', { entity: 'payment', entity_id: p.id, client_id: p.client_id, details: 'سجل الدفعة باقٍ' });
    return json({ ok: true });
  },
  // Cancel a payment recorded by mistake: kept in the log, excluded from every total and due.
  'POST /api/payments/:id/void': async (ctx) => {
    need(ctx, 'payments.create');
    const p = await ctx.env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound();
    if (p.voided_at) throw bad('الدفعة ملغاة مسبقًا');
    const b = await readJson(ctx.req).catch(() => ({}));
    await ctx.env.DB.prepare('UPDATE payments SET voided_at = ?, void_reason = ?, updated_at = ? WHERE id = ?').bind(nowISO(), str(b?.reason, 300), nowISO(), p.id).run();
    await log(ctx, 'إلغاء تسجيل دفعة', { entity: 'payment', entity_id: p.id, client_id: p.client_id, details: `${p.amount} — ${p.date}${b?.reason ? ' — ' + str(b.reason, 300) : ''}` });
    return json({ ok: true });
  },
  'POST /api/payments/:id/restore': async (ctx) => {
    need(ctx, 'payments.create');
    const p = await ctx.env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound();
    await ctx.env.DB.prepare('UPDATE payments SET voided_at = NULL, void_reason = NULL, updated_at = ? WHERE id = ?').bind(nowISO(), p.id).run();
    await log(ctx, 'استعادة دفعة ملغاة', { entity: 'payment', entity_id: p.id, client_id: p.client_id, details: `${p.amount} — ${p.date}` });
    return json({ ok: true });
  },
  'DELETE /api/payments/:id': async (ctx) => {
    need(ctx, 'payments.create');
    const p = await ctx.env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(ctx.params.id).first();
    if (!p) throw notFound();
    await ctx.env.DB.prepare('DELETE FROM payment_receipts WHERE payment_id = ?').bind(p.id).run();
    await ctx.env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(p.id).run();
    await log(ctx, 'حذف دفعة', { entity: 'payment', entity_id: p.id, client_id: p.client_id, details: String(p.amount) });
    return json({ ok: true });
  },
};

/** Validates a receipt image {mime, data(base64)}: real JPEG/PNG/WebP bytes, at most 1.3 MB. */
function checkReceipt(r) {
  const mime = String(r?.mime || '');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw bad('صورة الحوالة يجب أن تكون JPG أو PNG أو WebP');
  const data = String(r?.data || '').replace(/^data:[^,]+,/, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) throw bad('ملف الصورة غير صالح');
  const size = Math.floor((data.length * 3) / 4);
  if (size > 1.3 * 1024 * 1024) throw bad('حجم الصورة كبير — الحد 1.3 ميجابايت');
  const head = atob(data.slice(0, 16));
  const ok = mime === 'image/jpeg' ? head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8 : mime === 'image/png' ? head.slice(1, 4) === 'PNG' : head.slice(0, 4) === 'RIFF';
  if (!ok) throw bad('محتوى الملف لا يطابق نوع الصورة');
  return { mime, data, size };
}

function stripMoney(c) {
  return { ...c, total_paid_all: null, sub: c.sub ? { ...c.sub, amount: null, paid: null, remaining: null } : null };
}
export { getClient, HttpError };
