import { addDays, diffDays, parseArr, computeBilling, tenure } from './shim.js';
import { freezeInfo } from './freeze.js';

/**
 * Loads every client with its current subscription and payment totals, and
 * computes the derived statuses used across the app (dashboard, lists, alerts).
 */
export async function loadClientsDerived(ctx, where = '', args = []) {
  const db = ctx.env.DB;
  // All reads in one batch = one round trip to the database (they were 8 sequential queries).
  const [rc, rs, rp, rlp, rfu, rrep, rfr, rcamp] = await db.batch([
    db.prepare(`SELECT * FROM clients ${where} ORDER BY updated_at DESC`).bind(...args),
    db.prepare('SELECT * FROM subscriptions WHERE is_current = 1'),
    db.prepare("SELECT subscription_id, SUM(amount) AS total, MAX(date) AS last FROM payments WHERE subscription_id IS NOT NULL AND type = 'subscription' AND voided_at IS NULL GROUP BY subscription_id"),
    db.prepare('SELECT client_id, MAX(date) AS last, SUM(amount) AS total FROM payments WHERE voided_at IS NULL GROUP BY client_id'),
    db.prepare('SELECT client_id, MAX(date) AS last FROM followups GROUP BY client_id'),
    db.prepare('SELECT client_id, MAX(created_at) AS last FROM reports GROUP BY client_id'),
    db.prepare('SELECT * FROM freezes WHERE end_date IS NULL ORDER BY start_date'),
    db.prepare("SELECT client_id, COUNT(*) AS n, SUM(CASE WHEN status IN ('optimize','rejected','stopped') THEN 1 ELSE 0 END) AS attention FROM campaigns WHERE status IN ('active','optimize','review','rejected','stopped','paused') GROUP BY client_id"),
  ]);
  const clients = rc.results;
  if (!clients.length) return [];
  const subs = rs.results, paid = rp.results, lastPay = rlp.results, lastFu = rfu.results, lastRep = rrep.results, frs = rfr.results, camps = rcamp.results;
  const subBy = Object.fromEntries(subs.map((s) => [s.client_id, s]));
  const paidBy = Object.fromEntries(paid.map((p) => [p.subscription_id, p]));
  const lpBy = Object.fromEntries(lastPay.map((p) => [p.client_id, p]));
  const fuBy = Object.fromEntries(lastFu.map((p) => [p.client_id, p.last]));
  const repBy = Object.fromEntries(lastRep.map((p) => [p.client_id, p.last]));
  const campBy = Object.fromEntries(camps.map((c) => [c.client_id, c]));
  const frBy = Object.fromEntries(frs.map((f) => [f.client_id, f]));
  return clients.map((c) => derive(ctx, c, subBy[c.id], paidBy[subBy[c.id]?.id]?.total || 0, frBy[c.id], {
    last_payment: lpBy[c.id]?.last || null, total_paid_all: lpBy[c.id]?.total || 0,
    last_followup: fuBy[c.id] || null, last_report: repBy[c.id] || null,
    campaigns_active: campBy[c.id]?.n || 0, campaigns_attention: campBy[c.id]?.attention || 0,
  }));
}

export function deriveSub(ctx, sub, paid, client, openFr = null) {
  if (!sub) return null;
  const s = ctx.settings, today = ctx.today;
  const open = sub.sub_type === 'open';
  const soonDays = client?.pay_alert_enabled && Number(client.pay_alert_days) > 0 ? Number(client.pay_alert_days) : Number(s.due_soon_days) || 3;
  const bill = computeBilling(sub, paid, today, { grace: Number(s.payment_grace_days) || 0, soonDays });
  // While frozen the paid period stops counting: remaining days are frozen at the freeze start, and the
  // end date the client will get (if unfrozen today) is the current end + the frozen days so far.
  const fz = sub.status === 'frozen' ? freezeInfo(openFr, today, s.timezone) : null;
  const days_left = open ? null : fz ? diffDays(fz.since, sub.end_date) : diffDays(today, sub.end_date);
  if (fz) { fz.extend = !!s.freeze_extend; fz.projected_end = open ? null : s.freeze_extend ? addDays(sub.end_date, fz.days) : sub.end_date; }
  const amount = Number(sub.amount) || 0;
  const monthlyMode = !!bill.monthly;
  const remaining = sub.status === 'frozen' ? 0 : monthlyMode ? bill.owed_now : Math.max(amount - paid, 0);
  let pay_status = bill.status;
  const frozen = sub.status === 'frozen';
  if (frozen) { pay_status = 'frozen'; bill.next_due = null; bill.days_to_due = null; bill.owed_now = 0; bill.periods_due = 0; }
  let state = sub.status;
  if (!open && (sub.status === 'active' || sub.status === 'pending_renewal')) {
    if (days_left < 0) state = 'expired';
    else if (sub.status === 'pending_renewal') state = 'pending_renewal';
    else if (days_left <= (Number(s.expiring_days) || 7)) state = 'expiring';
  }
  const alertOn = !!client?.pay_alert_enabled && !!bill.next_due && ['soon', 'due', 'late'].includes(pay_status) && sub.status !== 'frozen' && sub.status !== 'stopped';
  return {
    ...sub, platforms: parseArr(sub.platforms), open, end_date: open ? null : sub.end_date, days_left, paid, remaining,
    pay_status, partial: bill.partial, state, billing: bill, next_due: bill.next_due, amount_due: bill.amount_due, days_to_due: bill.days_to_due, pay_alert: alertOn,
    freeze: fz, days_paused: !!fz,
  };
}

function derive(ctx, c, sub, paid, openFr, extra) {
  const d = deriveSub(ctx, sub, paid, c, openFr);
  const flags = [];
  if (c.status === 'former' || c.archived_at) flags.push('former');
  if (c.status === 'frozen' || d?.state === 'frozen') flags.push('frozen');
  if (c.status === 'stopped') flags.push('stopped');
  if (d) {
    if (d.state === 'expired') flags.push('expired');
    if (d.pay_status === 'late' && d.state !== 'frozen') flags.push('late');
    if (d.partial) flags.push('partial');
    if (d.state === 'expiring') flags.push('expiring');
    if (d.state === 'pending_renewal' || (d.state === 'expiring' && d.days_left <= 3) || d.state === 'expired') flags.push('renewal');
  }
  const status_display = flags[0] || 'active';
  return {
    ...c,
    category_ids: parseArr(c.category_ids), tags: parseArr(c.tags), platforms: parseArr(c.platforms),
    other_links: parseArr(c.other_links), custom_fields: parseArr(c.custom_fields),
    sub: d, flags, status_display, pay_alert_time: c.pay_alert_time || null, billing_model: c.billing_model || 'subscription', tenure: tenure(c.start_date, ctx.today), pay_alert_enabled: !!c.pay_alert_enabled, ...extra,
  };
}
