// Dashboard, targets, performance, alerts and reports.
import { bad, json, newId, nowISO, readJson, dateOrNull, numOrNull } from '../lib/util.js';
import { auditStmt, need, recordScope, salonScope } from '../lib/context.js';
import { computeAlerts, performance, targetsFor } from '../lib/stats.js';
import { TARGET_METRICS, addDays, addMonths, diffDays, monthRange, round2 } from '../../public/js/shared.js';

const isPeriod = (p) => /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(p || '');

export const statsRoutes = {
  'GET /api/dashboard': async (ctx) => {
    need(ctx, 'dashboard.view');
    const can = (p) => ctx.perms.has(p), t = ctx.today, ym = t.slice(0, 7), m = monthRange(ym), pm = monthRange(addMonths(ym, -1)), y0 = `${t.slice(0, 4)}-01-01`, m12 = `${addMonths(ym, -11)}-01`;
    const rs = recordScope(ctx, 't'), ss = salonScope(ctx, 's'), all = can('salons.view_all');
    const salonJoin = 'JOIN salons s ON s.id = t.salon_id'; const inv = `FROM invoices t WHERE t.stage = 'invoice' AND ${rs.sql}`, pay = `FROM payments t WHERE t.voided = 0 AND ${rs.sql}`, vis = `FROM visits t WHERE ${rs.sql}`;
    const Q = {}; const add = (k, sql, ...a) => { Q[k] = ctx.db.prepare(sql).bind(...a); };
    add('inv', `SELECT COALESCE(SUM(CASE WHEN t.issued_on BETWEEN ? AND ? THEN t.total END),0) AS month, COUNT(CASE WHEN t.issued_on BETWEEN ? AND ? THEN 1 END) AS month_count, COALESCE(SUM(CASE WHEN t.issued_on BETWEEN ? AND ? THEN t.total END),0) AS prev, COALESCE(SUM(CASE WHEN t.issued_on BETWEEN ? AND ? THEN t.total END),0) AS prev_same, COALESCE(SUM(CASE WHEN t.issued_on >= ? THEN t.total END),0) AS year, COUNT(*) AS count, COALESCE(SUM(t.total - t.paid),0) AS debt, COALESCE(SUM(CASE WHEN t.due_on < ? THEN t.total - t.paid END),0) AS overdue, COUNT(DISTINCT CASE WHEN t.issued_on BETWEEN ? AND ? THEN t.salon_id END) AS buyers ${inv}`,
      m.from, m.to, m.from, m.to, pm.from, pm.to, pm.from, sameDay(t, pm), y0, t, m.from, m.to, ...rs.args);
    add('orders', `SELECT COUNT(*) AS n, COALESCE(SUM(t.total),0) AS total FROM invoices t WHERE t.stage = 'order' AND ${rs.sql}`, ...rs.args);
    add('pay', `SELECT COALESCE(SUM(CASE WHEN t.paid_on BETWEEN ? AND ? THEN t.amount END),0) AS month, COALESCE(SUM(CASE WHEN t.paid_on BETWEEN ? AND ? THEN t.amount END),0) AS prev, COALESCE(SUM(CASE WHEN t.paid_on >= ? THEN t.amount END),0) AS year ${pay}`, m.from, m.to, pm.from, pm.to, y0, ...rs.args);
    add('vis', `SELECT COUNT(CASE WHEN t.status = 'done' AND t.visit_on BETWEEN ? AND ? THEN 1 END) AS month, COUNT(CASE WHEN t.status = 'done' AND t.visit_on = ? THEN 1 END) AS today, COUNT(CASE WHEN t.status = 'planned' AND t.visit_on >= ? THEN 1 END) AS upcoming, COUNT(DISTINCT CASE WHEN t.status = 'done' AND t.visit_on BETWEEN ? AND ? THEN t.salon_id END) AS salons ${vis}`, m.from, m.to, t, t, m.from, m.to, ...rs.args);
    add('planStops', `SELECT COUNT(*) AS n FROM route_stops r JOIN route_plans p ON p.id = r.plan_id WHERE p.deleted_at IS NULL AND p.plan_date >= ? AND r.status = 'planned' ${all ? '' : 'AND p.user_id = ?'}`, t, ...(all ? [] : [ctx.user.id]));
    add('salons', `SELECT COUNT(*) AS n, SUM(s.status = 'active') AS active, SUM(s.registered_on BETWEEN ? AND ?) AS fresh FROM salons s WHERE ${ss.sql}`, m.from, m.to, ...ss.args);
    add('months_s', `SELECT substr(t.issued_on,1,7) AS m, ROUND(SUM(t.total),2) AS v ${inv} AND t.issued_on >= ? GROUP BY 1`, ...rs.args, m12);
    add('months_p', `SELECT substr(t.paid_on,1,7) AS m, ROUND(SUM(t.amount),2) AS v ${pay} AND t.paid_on >= ? GROUP BY 1`, ...rs.args, m12);
    add('months_v', `SELECT substr(t.visit_on,1,7) AS m, COUNT(*) AS v ${vis} AND t.status = 'done' AND t.visit_on >= ? GROUP BY 1`, ...rs.args, m12);
    add('months_n', `SELECT substr(s.registered_on,1,7) AS m, COUNT(*) AS v FROM salons s WHERE ${ss.sql} GROUP BY 1`, ...ss.args);
    add('products', `SELECT ii.name, SUM(ii.quantity) AS quantity, ROUND(SUM(ii.line_total),2) AS amount FROM invoice_items ii JOIN invoices t ON t.id = ii.invoice_id WHERE t.stage = 'invoice' AND ${rs.sql} AND t.issued_on BETWEEN ? AND ? GROUP BY COALESCE(ii.product_id, ii.name) ORDER BY quantity DESC LIMIT 6`, ...rs.args, m.from, m.to);
    add('staff_s', `SELECT u.id, u.full_name, u.photo_file_id, ROUND(SUM(t.total),2) AS v FROM invoices t JOIN users u ON u.id = t.user_id WHERE t.stage = 'invoice' AND ${rs.sql} AND t.issued_on BETWEEN ? AND ? GROUP BY u.id ORDER BY v DESC LIMIT 6`, ...rs.args, m.from, m.to);
    add('staff_p', `SELECT u.id, u.full_name, u.photo_file_id, ROUND(SUM(t.amount),2) AS v FROM payments t JOIN users u ON u.id = t.user_id WHERE t.voided = 0 AND ${rs.sql} AND t.paid_on BETWEEN ? AND ? GROUP BY u.id ORDER BY v DESC LIMIT 6`, ...rs.args, m.from, m.to);
    add('top_salons', `SELECT s.id, s.name, s.city, ROUND(SUM(t.total),2) AS v FROM invoices t ${salonJoin} WHERE t.stage = 'invoice' AND ${rs.sql} AND t.issued_on >= ? GROUP BY s.id ORDER BY v DESC LIMIT 6`, ...rs.args, y0);
    add('l_inv', `SELECT t.id, t.number, t.stage, t.total, t.paid, t.due_on, t.issued_on, s.name AS salon_name, u.full_name AS employee FROM invoices t ${salonJoin} LEFT JOIN users u ON u.id = t.user_id WHERE t.stage != 'void' AND ${rs.sql} ORDER BY t.issued_on DESC, t.created_at DESC LIMIT 6`, ...rs.args);
    add('l_pay', `SELECT t.id, t.number, t.amount, t.method, t.paid_on, s.name AS salon_name, u.full_name AS employee FROM payments t ${salonJoin} LEFT JOIN users u ON u.id = t.user_id WHERE t.voided = 0 AND ${rs.sql} ORDER BY t.paid_on DESC, t.created_at DESC LIMIT 6`, ...rs.args);
    add('l_vis', `SELECT t.id, t.type, t.status, t.visit_on, t.visit_time, s.name AS salon_name, u.full_name AS employee FROM visits t ${salonJoin} JOIN users u ON u.id = t.user_id WHERE t.status = 'done' AND ${rs.sql} ORDER BY t.visit_on DESC, t.visit_time DESC LIMIT 6`, ...rs.args);
    const mine = can('photos.view_others') ? '' : 'AND a.created_by = ?';
    add('l_pho', `SELECT a.file_id, a.label, a.created_at, a.salon_id, s.name AS salon_name, u.full_name AS employee FROM attachments a JOIN salons s ON s.id = a.salon_id JOIN users u ON u.id = a.created_by JOIN files f ON f.id = a.file_id WHERE ${ss.sql} AND f.mime LIKE 'image/%' ${can('payments.view') ? '' : "AND a.entity != 'payment'"} ${mine} ORDER BY a.created_at DESC LIMIT 8`, ...ss.args, ...(mine ? [ctx.user.id] : []));
    if (can('audit.view')) add('l_act', "SELECT action, user_name, label, created_at FROM audit_logs WHERE action != 'تسجيل دخول' ORDER BY created_at DESC LIMIT 8");
    const keys = Object.keys(Q); const res = await ctx.db.batch(keys.map((k) => Q[k])); const r = Object.fromEntries(keys.map((k, i) => [k, res[i].results]));
    const one = (k) => Object.fromEntries(Object.entries(r[k][0]).map(([a, b]) => [a, typeof b === 'number' ? round2(b) : b || 0]));
    const months = Array.from({ length: 12 }, (_, i) => addMonths(ym, i - 11)); const series = (k) => { const x = Object.fromEntries(r[k].map((z) => [z.m, z.v])); return months.map((q) => x[q] || 0); };
    const sales = can('sales.view') || can('invoices.view'), money = can('payments.view'); let cum = 0; const grown = Object.fromEntries(r.months_n.sort((a, b) => (a.m < b.m ? -1 : 1)).map((z) => [z.m, (cum += z.v)])); let lastG = 0;
    const growth = months.map((q) => { const k = Object.keys(grown).filter((x) => x <= q).pop(); lastG = k ? grown[k] : lastG; return lastG; });
    const { debt, overdue, ...i } = one('inv'); const vs = one('vis');
    return json({
      today: t, month: ym, sales: sales ? i : null, orders: sales ? one('orders') : null, debts: can('debts.view') ? { total: debt, overdue } : null, collections: money ? one('pay') : null,
      visits: { ...vs, upcoming: vs.upcoming + r.planStops[0].n }, salons: one('salons'), months,
      series: { sales: sales ? series('months_s') : null, collections: money ? series('months_p') : null, visits: series('months_v'), salons: growth },
      products: can('sales.view') ? r.products : null, staff_sales: sales && all ? r.staff_s : null, staff_collections: money && all ? r.staff_p : null, top_salons: can('sales.view') ? r.top_salons : null,
      targets: (await targetsFor(ctx, ym, all ? null : ctx.user.id)).filter((x) => all ? !x.user_id && !x.product_id : true),
      latest: { invoices: sales ? r.l_inv : [], payments: money ? r.l_pay : [], visits: r.l_vis, photos: r.l_pho, activity: r.l_act || [] },
    });
  },
  // Personal home page: any employee, own numbers only
  'GET /api/me/home': async (ctx) => {
    const ym = ctx.today.slice(0, 7), { from, to } = monthRange(ym);
    const [perf, targets, plan, day] = await Promise.all([
      performance(ctx, from, to, ctx.user.id), targetsFor(ctx, ym, ctx.user.id),
      ctx.db.prepare("SELECT p.id, p.name, (SELECT COUNT(*) FROM route_stops WHERE plan_id = p.id) AS stops, (SELECT COUNT(*) FROM route_stops WHERE plan_id = p.id AND status = 'done') AS done, (SELECT json_object('id', id, 'name', name, 'lat', lat, 'lng', lng, 'salon_id', salon_id) FROM route_stops WHERE plan_id = p.id AND status = 'planned' ORDER BY seq LIMIT 1) AS next FROM route_plans p WHERE p.user_id = ? AND p.plan_date = ? AND p.deleted_at IS NULL ORDER BY p.created_at DESC").bind(ctx.user.id, ctx.today).all(),
      ctx.db.prepare("SELECT (SELECT COUNT(*) FROM visits WHERE user_id = ?1 AND visit_on = ?2 AND status = 'done') AS visits, (SELECT COALESCE(ROUND(SUM(total),2),0) FROM invoices WHERE user_id = ?1 AND issued_on = ?2 AND stage = 'invoice') AS sales, (SELECT COALESCE(ROUND(SUM(amount),2),0) FROM payments WHERE user_id = ?1 AND paid_on = ?2 AND voided = 0) AS collections").bind(ctx.user.id, ctx.today).first(),
    ]);
    return json({ month: perf[0], targets, plans: plan.results.map((p) => ({ ...p, next: p.next ? JSON.parse(p.next) : null })), day });
  },

  // ---- Targets ----
  'GET /api/targets': async (ctx) => {
    const p = ctx.url.searchParams.get('period') || ctx.today.slice(0, 7); if (!isPeriod(p)) throw bad('الفترة غير صحيحة');
    const wide = ctx.perms.has('targets.manage') || (ctx.perms.has('employees.view') && ctx.perms.has('salons.view_all')); const mine = wide ? null : ctx.user.id;
    const prev = p.length === 4 ? String(Number(p) - 1) : addMonths(p, -1);
    return json({ period: p, items: await targetsFor(ctx, p, mine), previous: await targetsFor(ctx, prev, mine), prev_period: prev });
  },
  'PUT /api/targets': async (ctx) => {
    need(ctx, 'targets.manage'); const b = await readJson(ctx.req);
    if (!isPeriod(b.period)) throw bad('اختر الشهر أو السنة'); if (!(b.metric in TARGET_METRICS)) throw bad('اختر نوع الهدف'); const value = numOrNull(b.value), user = String(b.user_id || ''), product = b.metric === 'units' ? String(b.product_id || '') : '';
    if (!(value > 0)) throw bad('قيمة الهدف يجب أن تكون أكبر من صفر'); if (b.metric === 'units' && !product) throw bad('اختر المنتج');
    const u = user && await ctx.db.prepare('SELECT full_name FROM users WHERE id = ? AND deleted_at IS NULL').bind(user).first(); if (user && !u) throw bad('الموظف غير موجود');
    if (product && !(await ctx.db.prepare('SELECT 1 FROM products WHERE id = ?').bind(product).first())) throw bad('المنتج غير موجود');
    const old = await ctx.db.prepare('SELECT value FROM targets WHERE period = ? AND metric = ? AND user_id = ? AND product_id = ?').bind(b.period, b.metric, user, product).first();
    await ctx.db.batch([
      ctx.db.prepare('INSERT INTO targets (id, period, metric, user_id, product_id, value, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(period, metric, user_id, product_id) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at').bind(newId('t_'), b.period, b.metric, user, product, value, ctx.user.id, nowISO()),
      auditStmt(ctx, old ? 'تعديل هدف' : 'إضافة هدف', { entity: 'target', label: `${TARGET_METRICS[b.metric]} ${b.period}${u ? ' ' + u.full_name : ''}`, before: old, after: { value } }),
    ]); return json({ ok: true });
  },
  'DELETE /api/targets/:id': async (ctx) => {
    need(ctx, 'targets.manage'); const t = await ctx.db.prepare('SELECT * FROM targets WHERE id = ?').bind(ctx.params.id).first(); if (!t) return json({ ok: true });
    await ctx.db.batch([ctx.db.prepare('DELETE FROM targets WHERE id = ?').bind(t.id), auditStmt(ctx, 'حذف هدف', { entity: 'target', label: `${TARGET_METRICS[t.metric]} ${t.period}`, before: { value: t.value, user_id: t.user_id } })]); return json({ ok: true });
  },

  'GET /api/performance': async (ctx) => {
    const q = ctx.url.searchParams, month = q.get('month') || ctx.today.slice(0, 7); if (!isPeriod(month)) throw bad('الشهر غير صحيح');
    const team = ctx.perms.has('employees.view'); const who = team ? q.get('user_id') || null : ctx.user.id; const { from, to } = month.length === 4 ? { from: `${month}-01-01`, to: `${month}-12-31` } : monthRange(month);
    const pf = month.length === 4 ? { from: `${month - 1}-01-01`, to: `${month - 1}-12-31` } : monthRange(addMonths(month, -1));
    const [cur, prev, targets] = await Promise.all([performance(ctx, from, to, who), performance(ctx, pf.from, pf.to, who), targetsFor(ctx, month, who)]);
    const out = { month, team, items: cur.map((c) => ({ ...c, prev: prev.find((p) => p.id === c.id) || null, targets: targets.filter((t) => t.user_id === c.id && !t.product_id) })) };
    if (who) {
      const [v, days] = await ctx.db.batch([
        ctx.db.prepare('SELECT t.id, t.type, t.status, t.visit_on, t.visit_time, s.name AS salon_name FROM visits t JOIN salons s ON s.id = t.salon_id WHERE t.user_id = ? ORDER BY t.visit_on DESC, t.visit_time DESC LIMIT 10').bind(who),
        ctx.db.prepare("SELECT d, SUM(s) AS sales, SUM(c) AS collections, SUM(v) AS visits FROM (SELECT issued_on AS d, total AS s, 0 AS c, 0 AS v FROM invoices WHERE stage = 'invoice' AND user_id = ?1 AND issued_on BETWEEN ?2 AND ?3 UNION ALL SELECT paid_on, 0, amount, 0 FROM payments WHERE voided = 0 AND user_id = ?1 AND paid_on BETWEEN ?2 AND ?3 UNION ALL SELECT visit_on, 0, 0, 1 FROM visits WHERE status = 'done' AND user_id = ?1 AND visit_on BETWEEN ?2 AND ?3) GROUP BY d ORDER BY d").bind(who, from, to),
      ]);
      out.visits = v.results; out.days = days.results;
    }
    return json(out);
  },
  'GET /api/alerts': async (ctx) => json({ groups: await computeAlerts(ctx) }),
  'GET /api/reports': async (ctx) => { need(ctx, 'reports.view'); return json(await report(ctx)); },
  // Exports are built in the browser from data the user can already see; this records who exported what.
  'POST /api/reports/exported': async (ctx) => { need(ctx, 'reports.export'); const b = await readJson(ctx.req); await auditStmt(ctx, 'تصدير تقرير', { entity: 'report', label: String(b.name || '').slice(0, 120), after: { format: String(b.format || '').slice(0, 10) } }).run(); return json({ ok: true }); },
};
/** The same day in last month (or its last day), for a like-for-like comparison. */
function sameDay(today, pm) { const d = pm.from.slice(0, 8) + today.slice(8); return d > pm.to ? pm.to : d; }

async function report(ctx) {
  const q = ctx.url.searchParams, can = (p) => ctx.perms.has(p); const from = dateOrNull(q.get('from')) || `${ctx.today.slice(0, 7)}-01`, to = dateOrNull(q.get('to')) || ctx.today; if (to < from) throw bad('الفترة غير صحيحة');
  const len = diffDays(from, to) + 1; const whole = from.endsWith('-01') && to === monthRange(to.slice(0, 7)).to; const nMonths = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  const pFrom = whole ? `${addMonths(from.slice(0, 7), -nMonths)}-01` : addDays(from, -len), pTo = addDays(from, -1);
  const user = q.get('user_id'), city = q.get('city'), salon = q.get('salon_id'), product = q.get('product_id'); const rs = recordScope(ctx, 't'), ss = salonScope(ctx, 's');
  const f = (withUser = true) => { const w = [rs.sql], a = [...rs.args]; if (withUser && user) { w.push('t.user_id = ?'); a.push(user); } if (city) { w.push('s.city = ?'); a.push(city); } if (salon) { w.push('t.salon_id = ?'); a.push(salon); } return { sql: w.join(' AND '), args: a }; };
  const F = f(); const J = 'JOIN salons s ON s.id = t.salon_id';
  // with a product filter, sales mean the lines of that product (invoice-level discount is not split over lines)
  const INV = product ? `(SELECT i.*, (SELECT SUM(line_total) FROM invoice_items WHERE invoice_id = i.id AND product_id = ?) AS val FROM invoices i WHERE i.stage = 'invoice') t ${J} WHERE t.val IS NOT NULL AND ${F.sql}` : `(SELECT i.*, i.total AS val FROM invoices i WHERE i.stage = 'invoice') t ${J} WHERE ${F.sql}`;
  const ia = [...(product ? [product] : []), ...F.args]; const lineW = product ? 'AND ii.product_id = ?' : '', la = product ? [product] : [];
  const PAY = `payments t ${J} WHERE t.voided = 0 AND ${F.sql}`, VIS = `visits t ${J} WHERE t.status = 'done' AND ${F.sql}`; const Q = {}; const add = (k, sql, ...a) => { Q[k] = ctx.db.prepare(sql).bind(...a); };
  const sSql = [ss.sql], sArgs = [...ss.args]; if (city) { sSql.push('s.city = ?'); sArgs.push(city); } if (salon) { sSql.push('s.id = ?'); sArgs.push(salon); } if (user) { sSql.push('s.assigned_to = ?'); sArgs.push(user); } const SAL = sSql.join(' AND ');
  const BETW = 'BETWEEN ? AND ?';
  for (const [k, a, b] of [['s', from, to], ['sp', pFrom, pTo]]) add(k, `SELECT COALESCE(ROUND(SUM(t.val),2),0) AS sales, COUNT(*) AS invoices, COUNT(DISTINCT t.salon_id) AS salons FROM ${INV} AND t.issued_on ${BETW}`, ...ia, a, b);
  for (const [k, a, b] of [['p', from, to], ['pp', pFrom, pTo]]) add(k, `SELECT COALESCE(ROUND(SUM(t.amount),2),0) AS v, COUNT(*) AS n FROM ${PAY} AND t.paid_on ${BETW}`, ...F.args, a, b);
  for (const [k, a, b] of [['v', from, to], ['vp', pFrom, pTo]]) add(k, `SELECT COUNT(*) AS n, COUNT(DISTINCT t.salon_id) AS salons FROM ${VIS} AND t.visit_on ${BETW}`, ...F.args, a, b);
  const G = f(); add('units', `SELECT COALESCE(SUM(ii.quantity),0) AS n FROM invoice_items ii JOIN invoices t ON t.id = ii.invoice_id ${J} WHERE t.stage = 'invoice' AND ${G.sql} ${lineW} AND t.issued_on ${BETW}`, ...G.args, ...la, from, to);
  add('open', `SELECT COALESCE((SELECT SUM(t.total - t.credits) FROM invoices t ${J} WHERE t.stage = 'invoice' AND ${F.sql} AND t.issued_on < ?),0) - COALESCE((SELECT SUM(t.amount) FROM payments t ${J} WHERE t.voided = 0 AND ${F.sql} AND t.paid_on < ?),0) AS v`, ...F.args, from, ...F.args, from);
  add('debt', `SELECT COALESCE(ROUND(SUM(t.total - t.paid),2),0) AS v, COALESCE(ROUND(SUM(CASE WHEN t.due_on < ? THEN t.total - t.paid END),2),0) AS overdue FROM invoices t ${J} WHERE t.stage = 'invoice' AND ${F.sql}`, ctx.today, ...F.args);
  const span = nMonths > 1 ? 7 : 10; // one month or less → per day, otherwise per month
  add('t_s', `SELECT substr(t.issued_on,1,${span}) AS k, ROUND(SUM(t.val),2) AS v, COUNT(*) AS n FROM ${INV} AND t.issued_on ${BETW} GROUP BY 1 ORDER BY 1`, ...ia, from, to);
  add('t_p', `SELECT substr(t.paid_on,1,${span}) AS k, ROUND(SUM(t.amount),2) AS v FROM ${PAY} AND t.paid_on ${BETW} GROUP BY 1 ORDER BY 1`, ...F.args, from, to);
  add('t_v', `SELECT substr(t.visit_on,1,${span}) AS k, COUNT(*) AS v FROM ${VIS} AND t.visit_on ${BETW} GROUP BY 1 ORDER BY 1`, ...F.args, from, to);
  add('by_salon', `SELECT t.salon_id AS id, s.name, s.city, ROUND(SUM(CASE WHEN t.issued_on >= ? THEN t.val ELSE 0 END),2) AS sales, ROUND(SUM(CASE WHEN t.issued_on < ? THEN t.val ELSE 0 END),2) AS prev, SUM(t.issued_on >= ?) AS invoices FROM ${INV} AND t.issued_on ${BETW} GROUP BY t.salon_id ORDER BY sales DESC`, from, from, from, ...ia, pFrom, to);
  add('by_city', `SELECT COALESCE(s.city,'بدون مدينة') AS name, ROUND(SUM(t.val),2) AS sales, COUNT(DISTINCT t.salon_id) AS salons, COUNT(*) AS invoices FROM ${INV} AND t.issued_on ${BETW} GROUP BY 1 ORDER BY sales DESC`, ...ia, from, to);
  add('pay_city', `SELECT COALESCE(s.city,'بدون مدينة') AS name, ROUND(SUM(t.amount),2) AS v, COUNT(*) AS n FROM ${PAY} AND t.paid_on ${BETW} GROUP BY 1 ORDER BY v DESC`, ...F.args, from, to);
  add('pay_salon', `SELECT t.salon_id AS id, s.name, ROUND(SUM(t.amount),2) AS v, COUNT(*) AS n, MAX(t.paid_on) AS last_on FROM ${PAY} AND t.paid_on ${BETW} GROUP BY t.salon_id ORDER BY v DESC LIMIT 200`, ...F.args, from, to);
  add('pay_method', `SELECT t.method AS name, ROUND(SUM(t.amount),2) AS v, COUNT(*) AS n FROM ${PAY} AND t.paid_on ${BETW} GROUP BY 1 ORDER BY v DESC`, ...F.args, from, to);
  add('e_s', `SELECT t.user_id AS id, ROUND(SUM(t.val),2) AS v, COUNT(*) AS n FROM ${INV} AND t.issued_on ${BETW} GROUP BY 1`, ...ia, from, to);
  add('e_p', `SELECT t.user_id AS id, ROUND(SUM(t.amount),2) AS v FROM ${PAY} AND t.paid_on ${BETW} GROUP BY 1`, ...F.args, from, to);
  add('e_v', `SELECT t.user_id AS id, COUNT(*) AS v FROM ${VIS} AND t.visit_on ${BETW} GROUP BY 1`, ...F.args, from, to);
  add('users', 'SELECT id, full_name FROM users');
  add('by_product', `SELECT ii.product_id AS id, ii.name, SUM(ii.quantity) AS quantity, ROUND(SUM(ii.line_total),2) AS amount, COUNT(DISTINCT t.salon_id) AS salons FROM invoice_items ii JOIN invoices t ON t.id = ii.invoice_id ${J} WHERE t.stage = 'invoice' AND ${F.sql} ${lineW} AND t.issued_on ${BETW} GROUP BY COALESCE(ii.product_id, ii.name) ORDER BY quantity DESC`, ...F.args, ...la, from, to);
  add('unsold', `SELECT p.id, p.name FROM products p WHERE p.active = 1 AND p.id NOT IN (SELECT COALESCE(ii.product_id,'') FROM invoice_items ii JOIN invoices t ON t.id = ii.invoice_id ${J} WHERE t.stage = 'invoice' AND ${F.sql} AND t.issued_on ${BETW}) ORDER BY p.name_key`, ...F.args, from, to);
  add('overdue', `SELECT t.id, t.number, t.external_number, s.name AS salon_name, s.city, u.full_name AS employee, t.issued_on, t.due_on, t.total, ROUND(t.total - t.paid,2) AS rest FROM invoices t ${J} LEFT JOIN users u ON u.id = t.user_id WHERE t.stage = 'invoice' AND ${F.sql} AND t.due_on < ? AND ROUND(t.total - t.paid,2) > 0 ORDER BY t.due_on LIMIT 300`, ...F.args, ctx.today);
  // purchase rhythm of every salon, for "not bought since" and "due for a reorder"
  add('rhythm', `SELECT s.id, s.name, s.city, u.full_name AS employee, x.n, x.first_on, x.last_on, (SELECT MAX(visit_on) FROM visits WHERE salon_id = s.id AND status = 'done') AS last_visit FROM salons s LEFT JOIN users u ON u.id = s.assigned_to LEFT JOIN (SELECT salon_id, COUNT(DISTINCT issued_on) AS n, MIN(issued_on) AS first_on, MAX(issued_on) AS last_on FROM invoices WHERE stage = 'invoice' GROUP BY salon_id) x ON x.salon_id = s.id WHERE ${SAL} AND s.status = 'active'`, ...sArgs);
  const keys = Object.keys(Q), res = await ctx.db.batch(keys.map((k) => Q[k])), r = Object.fromEntries(keys.map((k, i) => [k, res[i].results]));
  const sales = can('sales.view') || can('invoices.view'), money = can('payments.view'), debts = can('debts.view'); const S = r.s[0], P = r.p[0]; const growth = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);
  const name = Object.fromEntries(r.users.map((u) => [u.id, u.full_name])); const ids = new Set([...r.e_s, ...r.e_p, ...r.e_v].map((x) => x.id)); const g = (k, id) => r[k].find((x) => x.id === id);
  const age = (d) => (d ? diffDays(d, ctx.today) : null); const rhythm = r.rhythm.map((x) => ({ id: x.id, name: x.name, city: x.city, employee: x.employee, last_purchase: x.last_on, last_visit: x.last_visit, days: age(x.last_on), visit_days: age(x.last_visit), every: x.n >= 3 ? Math.round(diffDays(x.first_on, x.last_on) / (x.n - 1)) : null }));
  const due = round2(r.open[0].v + S.sales); const st = ctx.settings;
  return {
    from, to, prev_from: pFrom, prev_to: pTo, grouping: span === 7 ? 'month' : 'day', product_filter: !!product,
    totals: {
      sales: sales ? S.sales : null, prev_sales: sales ? r.sp[0].sales : null, growth: sales ? growth(S.sales, r.sp[0].sales) : null, invoices: S.invoices, prev_invoices: r.sp[0].invoices, units: r.units[0].n, salons_bought: S.salons,
      avg_invoice: sales && S.invoices ? round2(S.sales / S.invoices) : null, avg_salon: sales && S.salons ? round2(S.sales / S.salons) : null,
      collections: money ? P.v : null, prev_collections: money ? r.pp[0].v : null, collections_growth: money ? growth(P.v, r.pp[0].v) : null, payments: P.n, visits: r.v[0].n, prev_visits: r.vp[0].n, salons_visited: r.v[0].salons,
      debt: debts ? r.debt[0].v : null, overdue: debts ? r.debt[0].overdue : null, collection_rate: debts && money && !product && due > 0 ? Math.round((P.v / due) * 1000) / 10 : null, collection_base: debts && !product ? due : null,
      not_bought: [st.alert_no_purchase_1, st.alert_no_purchase_2, st.alert_no_purchase_3].map((d) => ({ days: d, count: rhythm.filter((x) => x.days === null || x.days > d).length })),
    },
    timeline: { sales: sales ? r.t_s : [], collections: money ? r.t_p : [], visits: r.t_v },
    by_salon: sales ? r.by_salon.filter((x) => x.invoices > 0) : [], changes: sales ? r.by_salon.map((x) => ({ ...x, diff: round2(x.sales - x.prev), growth: growth(x.sales, x.prev) })).filter((x) => x.diff && x.prev > 0) : [],
    by_city: sales ? r.by_city : [], by_product: sales ? r.by_product : [], unsold: r.unsold,
    by_employee: [...ids].map((id) => ({ id, name: name[id] || 'بدون موظف', sales: sales ? g('e_s', id)?.v || 0 : null, invoices: g('e_s', id)?.n || 0, collections: money ? g('e_p', id)?.v || 0 : null, visits: g('e_v', id)?.v || 0 })).sort((a, b) => b.sales - a.sales),
    collections: money ? { by_method: r.pay_method, by_city: r.pay_city, by_salon: r.pay_salon } : null, overdue: debts ? r.overdue : [],
    inactive: rhythm.filter((x) => x.days === null || x.days > st.alert_no_purchase_1).sort((a, b) => (b.days ?? 1e9) - (a.days ?? 1e9)),
    reorder: rhythm.filter((x) => x.every && x.days > x.every).sort((a, b) => b.days / b.every - a.days / a.every), to_visit: rhythm.filter((x) => x.visit_days === null || x.visit_days > st.alert_no_visit_days).sort((a, b) => (b.visit_days ?? 1e9) - (a.visit_days ?? 1e9)),
  };
}
