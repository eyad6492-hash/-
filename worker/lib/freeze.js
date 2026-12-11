// Freeze / unfreeze core (v2.3).
//  * A freeze has no mandatory length. `expected_end_date` is optional and informational; the
//    subscription is unfrozen automatically on that date ONLY when `auto_unfreeze` = 1.
//  * Manual unfreeze is allowed at any moment (before, on or after the expected date).
//  * Frozen days = unfreeze date − effective freeze start. The paid period stops counting while frozen
//    and the subscription end (or the monthly schedule) is pushed by exactly those days, once.
import { bad, nowISO } from './util.js';
import { log } from './context.js';
import { addDays, diffDays } from './shim.js';
import { computeBilling, defaultFirstDue, todayIn } from '../../public/js/shared.js';

/** Local date the freeze row was recorded on. */
const recordedDate = (fr, tz) => fr.recorded_date || (fr.created_at ? todayIn(tz || 'Asia/Riyadh', new Date(fr.created_at)) : fr.start_date);

/**
 * The day the freeze actually took effect. The client is frozen the moment the freeze is recorded,
 * so a start date that was typed in the future counts from the day it was recorded.
 */
export function effectiveStart(fr, tz) {
  const rec = recordedDate(fr, tz);
  return fr.start_date > rec ? rec : fr.start_date;
}

/** Live numbers for an open freeze, used by the client page, lists and the dashboard. */
export function freezeInfo(fr, today, tz) {
  if (!fr) return null;
  const since = effectiveStart(fr, tz);
  return {
    id: fr.id, since, days: Math.max(diffDays(since, today), 0), reason: fr.reason || null,
    expected_end_date: fr.expected_end_date || null, auto_unfreeze: !!fr.auto_unfreeze,
    expected_passed: !!fr.expected_end_date && fr.expected_end_date <= today,
    frozen_at: fr.created_at, frozen_by: fr.frozen_by || null,
  };
}

export const openFreeze = (ctx, clientId) =>
  ctx.env.DB.prepare('SELECT * FROM freezes WHERE client_id = ? AND end_date IS NULL ORDER BY start_date DESC, created_at DESC').bind(clientId).first();

/**
 * Close an open freeze. `end` is the day work resumes (default today). Returns what changed.
 * Used by the «فك التجميد الآن» button, the dated unfreeze form and the automatic unfreeze.
 */
export async function unfreezeCore(ctx, c, s, fr, { end = null, extend, mode = 'manual' } = {}) {
  const db = ctx.env.DB, tz = ctx.settings.timezone;
  const since = effectiveStart(fr, tz);
  let day = end || ctx.today;
  if (day > ctx.today) throw bad('لا يمكن أن يكون تاريخ فك التجميد في المستقبل — حدّده كتاريخ متوقع بدلًا من ذلك');
  if (day < since) {
    if (end) throw bad(`تاريخ فك التجميد قبل بداية التجميد (${since})`);
    day = since;  // "now" before a freeze took effect = 0 frozen days
  }
  const days = diffDays(since, day);
  const ext = extend === undefined ? !!ctx.settings.freeze_extend : !!extend;
  const open = s.sub_type === 'open';
  const newEnd = ext && !open && days > 0 ? addDays(s.end_date, days) : s.end_date;
  const pre = [];
  // monthly schedules shift by the frozen days too, so the client is not billed for frozen time
  if (ext && days > 0) {
    if (s.next_due_override) pre.push(['UPDATE subscriptions SET next_due_override = ? WHERE id = ?', [addDays(s.next_due_override, days), s.id]]);
    else if (open || s.monthly_amount > 0) {
      const paidRow = await db.prepare("SELECT COALESCE(SUM(amount),0) t FROM payments WHERE subscription_id = ? AND type = 'subscription' AND voided_at IS NULL").bind(s.id).first();
      const bill = computeBilling(s, paidRow.t, ctx.today);
      const first = s.first_due_date || defaultFirstDue(s);
      const shiftedNext = addDays(bill.next_due || first, days);
      pre.push(['UPDATE subscriptions SET first_due_date = ?, pay_day = ? WHERE id = ?', [addDays(first, days), Number(shiftedNext.slice(8)), s.id]]);
    }
  }
  const at = nowISO(), by = mode === 'auto' ? 'النظام (تلقائي)' : ctx.user?.display_name || null;
  // One atomic batch. Every change is guarded by "this freeze is still open" and the freeze row is closed
  // last, so a double tap (or two devices) can never extend the subscription twice.
  const stillOpen = ' AND EXISTS (SELECT 1 FROM freezes WHERE id = ? AND end_date IS NULL)';
  const res = await db.batch([
    ...pre.map(([sql, args]) => db.prepare(sql + stillOpen).bind(...args, fr.id)),
    db.prepare("UPDATE subscriptions SET status = 'active', end_date = ?, updated_at = ? WHERE id = ?" + stillOpen).bind(newEnd, at, s.id, fr.id),
    db.prepare("UPDATE clients SET status = 'active', updated_at = ? WHERE id = ? AND status = 'frozen'" + stillOpen).bind(at, c.id, fr.id),
    db.prepare('UPDATE freezes SET end_date = ?, actual_days = ?, end_after = ?, unfrozen_at = ?, unfrozen_by = ?, unfreeze_mode = ?, extended = ? WHERE id = ? AND end_date IS NULL')
      .bind(day, days, newEnd, at, by, mode, ext ? 1 : 0, fr.id),
  ]);
  if (!res[res.length - 1].meta.changes) throw bad('تم فك تجميد هذا الاشتراك بالفعل');
  await log(ctx, mode === 'auto' ? 'فك تجميد تلقائي' : 'فك تجميد اشتراك', {
    entity: 'freeze', entity_id: fr.id, client_id: c.id,
    details: `من ${since} إلى ${day} — مدة التجميد ${days} يوم${open ? '' : ` — نهاية الاشتراك ${s.end_date} → ${newEnd}`}${fr.expected_end_date && day < fr.expected_end_date ? ` (قبل التاريخ المتوقع ${fr.expected_end_date})` : ''}`,
  });
  return { days, since, end_date: day, end_before: s.end_date, end_after: newEnd, extended: ext, mode };
}

/** Unfreeze every freeze that asked for it (auto_unfreeze = 1) and whose expected date has arrived. */
export async function runAutoUnfreeze(ctx) {
  const { results } = await ctx.env.DB.prepare(
    'SELECT * FROM freezes WHERE end_date IS NULL AND auto_unfreeze = 1 AND expected_end_date IS NOT NULL AND expected_end_date <= ?',
  ).bind(ctx.today).all();
  let n = 0;
  for (const fr of results) {
    try {
      const c = await ctx.env.DB.prepare('SELECT * FROM clients WHERE id = ?').bind(fr.client_id).first();
      const s = await ctx.env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(fr.subscription_id).first();
      if (!c || !s) continue;
      await unfreezeCore(ctx, c, s, fr, { end: fr.expected_end_date < effectiveStart(fr, ctx.settings.timezone) ? null : fr.expected_end_date, mode: 'auto' });
      n++;
    } catch (e) { console.error('auto unfreeze failed', fr.id, e?.message); }
  }
  return n;
}
