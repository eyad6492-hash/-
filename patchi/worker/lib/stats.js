// Every number shown in the dashboard, targets, performance page and alerts comes from these queries.
import { addDays, addMonths, monthRange, round2, targetProgress } from '../../public/js/shared.js';
import { recordScope, salonScope } from './context.js';

/** Actual value of each target metric. userId '' = everything the caller may see. */
export async function actuals(ctx, period, targets) {
  const { from, to } = period.length === 4 ? { from: `${period}-01-01`, to: `${period}-12-31` } : monthRange(period);
  const r = await ctx.db.batch([
    ctx.db.prepare("SELECT COALESCE(user_id,'') AS u, SUM(total) AS v FROM invoices WHERE stage = 'invoice' AND issued_on BETWEEN ? AND ? GROUP BY user_id").bind(from, to),
    ctx.db.prepare("SELECT COALESCE(user_id,'') AS u, SUM(amount) AS v FROM payments WHERE voided = 0 AND paid_on BETWEEN ? AND ? GROUP BY user_id").bind(from, to),
    ctx.db.prepare("SELECT user_id AS u, COUNT(*) AS v FROM visits WHERE status = 'done' AND visit_on BETWEEN ? AND ? GROUP BY user_id").bind(from, to),
    ctx.db.prepare("SELECT COALESCE(assigned_to, created_by, '') AS u, COUNT(*) AS v FROM salons WHERE deleted_at IS NULL AND registered_on BETWEEN ? AND ? GROUP BY 1").bind(from, to),
    ctx.db.prepare("SELECT COALESCE(i.user_id,'') AS u, ii.product_id AS p, SUM(ii.quantity) AS v FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.stage = 'invoice' AND i.issued_on BETWEEN ? AND ? GROUP BY 1, 2").bind(from, to),
  ]);
  const idx = { sales: 0, collections: 1, visits: 2, new_salons: 3, units: 4 };
  return targets.map((t) => round2(r[idx[t.metric]].results.filter((x) => (!t.user_id || x.u === t.user_id) && (t.metric !== 'units' || !t.product_id || x.p === t.product_id)).reduce((n, x) => n + x.v, 0)));
}
export async function targetsFor(ctx, period, userId = null) {
  const { results } = await ctx.db.prepare(`SELECT t.*, u.full_name AS employee, u.photo_file_id, p.name AS product FROM targets t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN products p ON p.id = t.product_id WHERE t.period = ? ${userId ? 'AND t.user_id = ?' : ''} ORDER BY t.user_id != '', u.full_name, t.metric`).bind(period, ...(userId ? [userId] : [])).all();
  const act = await actuals(ctx, period, results);
  return results.map((t, i) => ({ id: t.id, metric: t.metric, user_id: t.user_id, product_id: t.product_id, employee: t.employee, photo_file_id: t.photo_file_id, product: t.product, ...targetProgress(t.value, act[i], period, ctx.today) }));
}

export async function performance(ctx, from, to, userId = null) {
  const only = userId ? 'WHERE u.id = ?' : 'WHERE (u.deleted_at IS NULL OR u.id IN (SELECT user_id FROM invoices WHERE issued_on BETWEEN ?1 AND ?2))';
  const { results } = await ctx.db.prepare(`SELECT u.id, u.full_name, u.photo_file_id, u.active,
    (SELECT COALESCE(ROUND(SUM(total),2),0) FROM invoices WHERE user_id = u.id AND stage = 'invoice' AND issued_on BETWEEN ?1 AND ?2) AS sales,
    (SELECT COUNT(*) FROM invoices WHERE user_id = u.id AND stage = 'invoice' AND issued_on BETWEEN ?1 AND ?2) AS invoices,
    (SELECT COALESCE(ROUND(SUM(amount),2),0) FROM payments WHERE user_id = u.id AND voided = 0 AND paid_on BETWEEN ?1 AND ?2) AS collections,
    (SELECT COUNT(*) FROM visits WHERE user_id = u.id AND status = 'done' AND visit_on BETWEEN ?1 AND ?2) AS visits,
    (SELECT COUNT(DISTINCT salon_id) FROM visits WHERE user_id = u.id AND status = 'done' AND visit_on BETWEEN ?1 AND ?2) AS salons_visited,
    (SELECT COUNT(*) FROM salons WHERE deleted_at IS NULL AND COALESCE(assigned_to, created_by) = u.id AND registered_on BETWEEN ?1 AND ?2) AS new_salons,
    (SELECT COUNT(*) FROM salons WHERE deleted_at IS NULL AND assigned_to = u.id) AS salons,
    (SELECT COALESCE(SUM(ii.quantity),0) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.user_id = u.id AND i.stage = 'invoice' AND i.issued_on BETWEEN ?1 AND ?2) AS units,
    (SELECT COALESCE(ROUND(SUM(i.total - i.paid),2),0) FROM invoices i JOIN salons s ON s.id = i.salon_id WHERE s.assigned_to = u.id AND i.stage = 'invoice') AS debts,
    (SELECT MAX(visit_on) FROM visits WHERE user_id = u.id AND status = 'done') AS last_visit
    FROM users u ${only.replace('u.id = ?', 'u.id = ?3')} ORDER BY sales DESC, u.full_name`).bind(from, to, ...(userId ? [userId] : [])).all();
  return results;
}

/** Live follow-up lists. Each: {type, title, count, items:[{id, name, detail, link}], amount?} */
export async function computeAlerts(ctx, limit = 30) {
  const st = ctx.settings, can = (p) => ctx.perms.has(p), today = ctx.today, off = new Set(st.alerts_off || []), ss = salonScope(ctx, 's'), rs = recordScope(ctx, 't'); const defs = [];
  const add = (type, title, ok, sql, args, map) => { if (ok && !off.has(type)) defs.push({ type, title, stmt: ctx.db.prepare(sql).bind(...args), map }); };
  const salon = (d) => (r) => ({ id: r.id, name: r.name, detail: d(r), link: `#/salons/${r.id}` });
  const seen = can('salons.view_all') || can('salons.view_own');
  const base = "s.status = 'active'";
  add('today_plan', 'خطة زيارات اليوم', can('routes.view') || can('routes.manage'), `SELECT p.id, p.name, u.full_name AS employee, (SELECT COUNT(*) FROM route_stops WHERE plan_id = p.id AND status = 'planned') AS n, COUNT(*) OVER () AS total FROM route_plans p LEFT JOIN users u ON u.id = p.user_id WHERE p.deleted_at IS NULL AND p.plan_date = ? AND ${can('routes.manage') ? '1' : 'p.user_id = ?'} AND EXISTS (SELECT 1 FROM route_stops WHERE plan_id = p.id AND status = 'planned') LIMIT ${limit}`, [today, ...(can('routes.manage') ? [] : [ctx.user.id])], (r) => ({ id: r.id, name: r.name, detail: `${r.employee ? r.employee + ' • ' : ''}المتبقي ${r.n} محطة`, link: `#/routes/${r.id}` }));
  add('visit_due', 'زيارات موعدها اليوم أو فات', can('visits.view') || can('visits.create'), `SELECT t.id, s.name, t.visit_on, u.full_name AS employee, COUNT(*) OVER () AS total FROM visits t JOIN salons s ON s.id = t.salon_id JOIN users u ON u.id = t.user_id WHERE t.status IN ('planned','postponed') AND t.visit_on <= ? AND ${rs.sql} ORDER BY t.visit_on LIMIT ${limit}`, [today, ...rs.args], (r) => ({ id: r.id, name: r.name, detail: `${r.visit_on} • ${r.employee}`, link: `#/visits/${r.id}` }));
  add('followup', 'صوالين تحتاج متابعة', seen, `SELECT s.id, s.name, f.body, f.next_on, COUNT(*) OVER () AS total FROM salon_followups f JOIN salons s ON s.id = f.salon_id WHERE f.done = 0 AND f.next_on <= ? AND ${ss.sql} ORDER BY f.next_on LIMIT ${limit}`, [today, ...ss.args], salon((r) => `${r.next_on} • ${r.body}`));
  add('overdue', 'فواتير متأخرة', can('debts.view'), `SELECT t.id, t.number, s.name, t.due_on, ROUND(t.total - t.paid,2) AS rest, COUNT(*) OVER () AS total, SUM(ROUND(t.total - t.paid,2)) OVER () AS amount FROM invoices t JOIN salons s ON s.id = t.salon_id WHERE t.stage = 'invoice' AND t.due_on < ? AND ROUND(t.total - t.paid,2) >= ? AND ${rs.sql} ORDER BY t.due_on LIMIT ${limit}`, [today, Math.max(0.01, st.alert_debt_min), ...rs.args], (r) => ({ id: r.id, name: r.name, detail: `فاتورة #${r.number} استحقت ${r.due_on}`, amount: r.rest, link: `#/invoices/${r.id}` }));
  add('due_soon', 'مبالغ تستحق خلال 7 أيام', can('debts.view'), `SELECT t.id, t.number, s.name, t.due_on, ROUND(t.total - t.paid,2) AS rest, COUNT(*) OVER () AS total, SUM(ROUND(t.total - t.paid,2)) OVER () AS amount FROM invoices t JOIN salons s ON s.id = t.salon_id WHERE t.stage = 'invoice' AND t.due_on BETWEEN ? AND ? AND ROUND(t.total - t.paid,2) >= ? AND ${rs.sql} ORDER BY t.due_on LIMIT ${limit}`, [today, addDays(today, 7), Math.max(0.01, st.alert_debt_min), ...rs.args], (r) => ({ id: r.id, name: r.name, detail: `فاتورة #${r.number} تستحق ${r.due_on}`, amount: r.rest, link: `#/invoices/${r.id}` }));
  const LV = "COALESCE((SELECT MAX(visit_on) FROM visits v WHERE v.salon_id = s.id AND v.status = 'done'), s.registered_on)", LB = "(SELECT MAX(issued_on) FROM invoices i WHERE i.salon_id = s.id AND i.stage = 'invoice')";
  add('no_visit', `صوالين لم تُزر منذ ${st.alert_no_visit_days} يوماً`, seen, `SELECT s.id, s.name, ${LV} AS d, COUNT(*) OVER () AS total FROM salons s WHERE ${ss.sql} AND ${base} AND ${LV} < ? ORDER BY d LIMIT ${limit}`, [...ss.args, addDays(today, -st.alert_no_visit_days)], salon((r) => `منذ ${r.d}`));
  const b = [st.alert_no_purchase_1, st.alert_no_purchase_2, st.alert_no_purchase_3];
  b.forEach((d, i) => add(`no_buy_${i + 1}`, `صوالين لم تشترِ منذ ${d} يوماً`, seen, `SELECT s.id, s.name, ${LB} AS d, COUNT(*) OVER () AS total FROM salons s WHERE ${ss.sql} AND ${base} AND ${LB} < ? ${b[i + 1] ? `AND ${LB} >= ?` : ''} ORDER BY d LIMIT ${limit}`, [...ss.args, addDays(today, -d), ...(b[i + 1] ? [addDays(today, -b[i + 1])] : [])], salon((r) => `آخر شراء ${r.d}`)));
  const manager = can('salons.view_all') && can('dashboard.view');
  add('idle_staff', `موظفون لم يسجلوا زيارات منذ ${st.alert_staff_idle_days} يوم`, manager, `SELECT u.id, u.full_name AS name, (SELECT MAX(visit_on) FROM visits WHERE user_id = u.id AND status = 'done') AS d, COUNT(*) OVER () AS total FROM users u WHERE u.active = 1 AND u.deleted_at IS NULL AND EXISTS (SELECT 1 FROM salons s WHERE s.assigned_to = u.id AND s.deleted_at IS NULL) AND COALESCE((SELECT MAX(visit_on) FROM visits WHERE user_id = u.id AND status = 'done'), '0') < ? LIMIT ${limit}`, [addDays(today, -st.alert_staff_idle_days)], (r) => ({ id: r.id, name: r.name, detail: r.d ? `آخر زيارة ${r.d}` : 'لا توجد زيارات مسجلة', link: `#/employees/${r.id}` }));
  const out = []; const res = defs.length ? await ctx.db.batch(defs.map((d) => d.stmt)) : [];
  defs.forEach((d, i) => { const rows = res[i].results; if (rows.length) out.push({ type: d.type, title: d.title, count: rows[0].total, amount: rows[0].amount ?? null, items: rows.map(d.map) }); });

  // sales / collections drop against the same days of last month
  if (manager && Number(today.slice(8)) >= 5) {
    const ym = today.slice(0, 7), pm = monthRange(addMonths(ym, -1)); const same = `${pm.from.slice(0, 8)}${today.slice(8)}`; const pTo = same > pm.to ? pm.to : same;
    for (const [type, title, sql] of [['sales_drop', 'انخفاض المبيعات', "SELECT COALESCE(SUM(total),0) AS v FROM invoices WHERE stage = 'invoice' AND issued_on BETWEEN ? AND ?"], ['collections_drop', 'انخفاض التحصيلات', 'SELECT COALESCE(SUM(amount),0) AS v FROM payments WHERE voided = 0 AND paid_on BETWEEN ? AND ?']]) {
      if (off.has(type) || !can(type === 'sales_drop' ? 'sales.view' : 'payments.view')) continue;
      const [a, p] = (await ctx.db.batch([ctx.db.prepare(sql).bind(`${ym}-01`, today), ctx.db.prepare(sql).bind(pm.from, pTo)])).map((x) => x.results[0].v);
      const drop = p > 0 ? Math.round((1 - a / p) * 100) : 0;
      if (drop >= st.alert_drop_percent) out.push({ type, title, count: 1, items: [{ id: type, name: `أقل بنسبة ${drop}% من نفس الفترة في الشهر السابق`, detail: `${round2(a)} مقابل ${round2(p)}`, link: '#/reports' }] });
    }
  }
  if (!off.has('target_behind')) {
    const mine = await targetsFor(ctx, today.slice(0, 7), manager ? null : ctx.user.id);
    const late = mine.filter((t) => t.percent < 100 && t.percent + 15 < t.expected_percent);
    if (late.length) out.push({ type: 'target_behind', title: 'أهداف متأخرة عن المتوقع', count: late.length, items: late.slice(0, limit).map((t) => ({ id: t.id, name: `${t.employee || 'الشركة'}: ${{ sales: 'المبيعات', collections: 'التحصيل', visits: 'الزيارات', new_salons: 'الصوالين الجديدة', units: t.product || 'المنتجات' }[t.metric]}`, detail: `تحقق ${t.percent}% والمتوقع اليوم ${t.expected_percent}%`, link: '#/targets' })) });
  }
  return out;
}
