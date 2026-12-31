// v2.2 — persistent daily review rounds («المراجعة اليومية») and the Haraj ad update tracker.
//
// Rules of a review round:
//  * The round keeps every client's status (pending / reviewed) and the client where the user stopped.
//  * A new calendar day NEVER resets it, and a new round NEVER starts by itself.
//  * The round becomes «مكتملة» when every client is reviewed, or when the user presses «إنهاء مهمة المراجعة اليومية».
//  * Only the «بدء مراجعة جديدة» button starts the next round: all clients again, counter back to zero.
//  * Completed rounds and their per-client items are kept as history.
import { bad, json, newId, notFound, nowISO, oneOf, readJson, str, intOrNull } from '../lib/util.js';
import { log, need } from '../lib/context.js';
import { parseArr } from '../lib/util.js';

const db = (ctx) => ctx.env.DB;
const statusesSql = (ctx) => (ctx.settings.freeze_pause_work ? "('active')" : "('active','frozen')");

/** Every client that belongs in a review round (active, plus frozen unless frozen work is paused). */
async function roundClients(ctx) {
  const { results } = await db(ctx).prepare(`SELECT id, name FROM clients WHERE status IN ${statusesSql(ctx)} ORDER BY name`).all();
  return results;
}

async function activeRound(ctx) {
  return db(ctx).prepare("SELECT * FROM review_rounds WHERE status = 'active'").first();
}

/** The active round, or else the latest one (completed). Never creates a round. Null when none exists yet. */
export async function currentRound(ctx) {
  const round = await activeRound(ctx);
  if (!round) return db(ctx).prepare('SELECT * FROM review_rounds ORDER BY started_at DESC LIMIT 1').first();
  // clients added after the round started join at the end (their review is still needed);
  // the newcomers and the round's progress are read in one batch (one round trip)
  const [{ results: fresh }, { results: [cnt] }] = await db(ctx).batch([
    db(ctx).prepare(`SELECT id FROM clients WHERE status IN ${statusesSql(ctx)} AND created_at > ?
      AND id NOT IN (SELECT client_id FROM review_round_items WHERE round_id = ?) ORDER BY created_at`).bind(round.started_at, round.id),
    progressStmt(ctx, round.id),
  ]);
  if (fresh.length) {
    const mx = (await db(ctx).prepare('SELECT COALESCE(MAX(position), -1) m FROM review_round_items WHERE round_id = ?').bind(round.id).first()).m;
    await db(ctx).batch(fresh.map((c, i) => db(ctx).prepare("INSERT OR IGNORE INTO review_round_items (round_id, client_id, position, status) VALUES (?, ?, ?, 'pending')").bind(round.id, c.id, mx + 1 + i)));
  }
  // nothing new and not everyone reviewed: the round is unchanged — no need to read it again
  if (!fresh.length && !(cnt.total && cnt.reviewed >= cnt.total)) return round;
  await completeIfDone(ctx, round, fresh.length ? null : cnt);
  return (await db(ctx).prepare('SELECT * FROM review_rounds WHERE id = ?').bind(round.id).first());
}
const progressStmt = (ctx, roundId) => db(ctx).prepare("SELECT COUNT(*) total, SUM(CASE WHEN i.status = 'reviewed' THEN 1 ELSE 0 END) reviewed FROM review_round_items i JOIN clients c ON c.id = i.client_id WHERE i.round_id = ?").bind(roundId);

/** Marks an active round «مكتملة» once every client in it has been reviewed. */
async function completeIfDone(ctx, round, known = null) {
  const c = known || await progressStmt(ctx, round.id).first();
  if (!c.total || c.reviewed < c.total) return false;
  const now = nowISO();
  const r = await db(ctx).prepare("UPDATE review_rounds SET status = 'completed', completed_at = ?, completed_date = ?, completed_by = ?, total_at_finish = ?, reviewed_at_finish = ?, last_activity_at = COALESCE(last_activity_at, ?) WHERE id = ? AND status = 'active'")
    .bind(now, ctx.today, ctx.user?.id || null, c.total, c.reviewed, now, round.id).run();
  if (r.meta?.changes) await log(ctx, 'اكتمال دورة المراجعة', { entity: 'review', entity_id: round.id, details: `تمت مراجعة ${c.reviewed} من ${c.total} — بدأت ${round.start_date}` });
  return true;
}

/** «بدء مراجعة جديدة»: a fresh round over all clients, from the first one. Only when no round is in progress. */
async function startRound(ctx) {
  if (await activeRound(ctx)) throw bad('يوجد دورة مراجعة قيد التنفيذ — أكملها أو أنهِها أولًا');
  const list = await roundClients(ctx);
  if (!list.length) throw bad('لا يوجد عملاء نشطون للمراجعة');
  const id = newId('rr_'), now = nowISO();
  const stmts = [db(ctx).prepare("INSERT OR IGNORE INTO review_rounds (id, status, start_date, started_at, started_by, last_client_id) VALUES (?, 'active', ?, ?, ?, ?)")
    .bind(id, ctx.today, now, ctx.user.id, list[0].id)];
  list.forEach((c, i) => stmts.push(db(ctx).prepare("INSERT OR IGNORE INTO review_round_items (round_id, client_id, position, status) SELECT ?, ?, ?, 'pending' WHERE EXISTS (SELECT 1 FROM review_rounds WHERE id = ?)").bind(id, c.id, i, id)));
  await db(ctx).batch(stmts);
  const round = await activeRound(ctx);  // a double tap creates nothing twice: the unique «one active round» index keeps the first
  if (round?.id === id) await log(ctx, 'بدء مراجعة جديدة', { entity: 'review', entity_id: id, details: `${list.length} عميل — ${ctx.today}` });
  return round;
}

/** Full view of a round: counts, the stop point, and every client's status in order. */
export async function roundView(ctx, round, { items = true } = {}) {
  const { results } = await db(ctx).prepare(`SELECT i.client_id, i.position, i.status, i.reviewed_at, c.name, c.store_name, c.logo, c.platforms, c.status AS client_status
    FROM review_round_items i JOIN clients c ON c.id = i.client_id WHERE i.round_id = ? ORDER BY i.position`).bind(round.id).all();
  const total = results.length, reviewed = results.filter((r) => r.status === 'reviewed').length;
  const order = results.map((r) => r.client_id);
  let lastIdx = order.indexOf(round.last_client_id);
  // stop point = the client on screen; if it is reviewed already, the next pending one after it
  if (lastIdx < 0 || results[lastIdx].status === 'reviewed') {
    const from = lastIdx < 0 ? 0 : lastIdx;
    const nx = results.findIndex((r, i) => i >= from && r.status === 'pending');
    lastIdx = nx >= 0 ? nx : results.findIndex((r) => r.status === 'pending');
  }
  const cur = lastIdx >= 0 ? results[lastIdx] : null;
  const lastReviewed = results.filter((r) => r.reviewed_at).sort((a, b) => b.reviewed_at.localeCompare(a.reviewed_at))[0] || null;
  const number = (await db(ctx).prepare('SELECT COUNT(*) n FROM review_rounds WHERE started_at <= ?').bind(round.started_at).first()).n;
  return {
    id: round.id, number, status: round.status, start_date: round.start_date, started_at: round.started_at,
    completed_at: round.completed_at, completed_date: round.completed_date,
    total: round.status === 'completed' && round.total_at_finish != null ? round.total_at_finish : total,
    reviewed: round.status === 'completed' && round.reviewed_at_finish != null ? round.reviewed_at_finish : reviewed,
    remaining: total - reviewed, percent: total ? Math.round((reviewed / total) * 100) : 100,
    stop: cur ? { client_id: cur.client_id, name: cur.name, number: lastIdx + 1 } : null,
    last_reviewed: lastReviewed ? { client_id: lastReviewed.client_id, name: lastReviewed.name, at: lastReviewed.reviewed_at } : null,
    last_activity_at: round.last_activity_at || lastReviewed?.reviewed_at || null,
    days_open: round.status === 'active' ? Math.max(0, Math.round((Date.parse(ctx.today) - Date.parse(round.start_date)) / 864e5)) : 0,
    items: items ? results.map((r, i) => ({ ...r, number: i + 1, platforms: parseArr(r.platforms) })) : undefined,
  };
}

/** Called after a follow-up is saved: marks that client reviewed in the active round. */
export async function markReviewed(ctx, clientId, followupId) {
  const round = await activeRound(ctx);
  if (!round) return;
  const now = nowISO();
  const r = await db(ctx).prepare("UPDATE review_round_items SET status = 'reviewed', reviewed_at = ?, followup_id = ? WHERE round_id = ? AND client_id = ? AND status = 'pending'").bind(now, followupId, round.id, clientId).run();
  if (r.meta?.changes) {
    await db(ctx).prepare('UPDATE review_rounds SET last_activity_at = ? WHERE id = ?').bind(now, round.id).run();
    await completeIfDone(ctx, round);  // 23 of 23 → «مكتملة»
  }
}

export const reviewRoutes = {
  'GET /api/review/round': async (ctx) => {
    need(ctx, 'followups.manage');
    const round = await currentRound(ctx);
    const { results: hist } = await db(ctx).prepare(`SELECT r.id, r.status, (SELECT COUNT(*) FROM review_rounds p WHERE p.started_at <= r.started_at) AS number, r.start_date, r.started_at, r.completed_at, r.completed_date, r.total_at_finish, r.reviewed_at_finish,
        (SELECT COUNT(*) FROM review_round_items i WHERE i.round_id = r.id) AS total_now, (SELECT COUNT(*) FROM review_round_items i WHERE i.round_id = r.id AND i.status = 'reviewed') AS reviewed_now
      FROM review_rounds r ORDER BY r.started_at DESC LIMIT 30`).all();
    return json({
      today: ctx.today, round: round ? await roundView(ctx, round) : null,
      can_start: !round || round.status === 'completed',          // «بدء مراجعة جديدة» — never automatic
      can_reopen: !!round && round.status === 'completed' && round.completed_date === ctx.today && (round.reviewed_at_finish ?? 0) < (round.total_at_finish ?? 0),
      clients_now: (await roundClients(ctx)).length,
      history: hist.map((h) => ({ id: h.id, number: h.number, status: h.status, start_date: h.start_date, started_at: h.started_at, completed_at: h.completed_at, completed_date: h.completed_date,
        total: h.total_at_finish ?? h.total_now, reviewed: h.reviewed_at_finish ?? h.reviewed_now })),
    });
  },
  'POST /api/review/round/start': async (ctx) => {
    need(ctx, 'followups.manage');
    const round = await startRound(ctx);
    return json({ ok: true, round: await roundView(ctx, round) });
  },
  // Remember where the user is (the client on screen) — survives logout, other devices and new days.
  'PUT /api/review/round/position': async (ctx) => {
    need(ctx, 'followups.manage');
    const b = await readJson(ctx.req);
    const round = await activeRound(ctx);
    if (!round) throw bad('لا توجد دورة مراجعة قيد التنفيذ');
    const it = await db(ctx).prepare('SELECT client_id FROM review_round_items WHERE round_id = ? AND client_id = ?').bind(round.id, str(b.client_id, 40)).first();
    if (!it) throw notFound('العميل ليس ضمن دورة المراجعة الحالية');
    await db(ctx).prepare('UPDATE review_rounds SET last_client_id = ?, last_activity_at = ? WHERE id = ?').bind(it.client_id, nowISO(), round.id).run();
    return json({ ok: true });
  },
  'POST /api/review/round/finish': async (ctx) => {
    need(ctx, 'followups.manage');
    const round = await activeRound(ctx);
    if (!round) throw bad('لا توجد دورة مراجعة قيد التنفيذ');
    const v = await roundView(ctx, round, { items: false });
    const now = nowISO();
    await db(ctx).prepare("UPDATE review_rounds SET status = 'completed', completed_at = ?, completed_date = ?, completed_by = ?, total_at_finish = ?, reviewed_at_finish = ?, last_activity_at = ? WHERE id = ? AND status = 'active'")
      .bind(now, ctx.today, ctx.user.id, v.total, v.reviewed, now, round.id).run();
    await log(ctx, 'إنهاء مهمة المراجعة اليومية', { entity: 'review', entity_id: round.id, details: `تمت مراجعة ${v.reviewed} من ${v.total} — بدأت ${round.start_date}` });
    return json({ ok: true, completed_at: now, reviewed: v.reviewed, total: v.total });
  },
  // Undo a finish pressed by mistake — only on the same day and before a new round exists.
  'POST /api/review/round/reopen': async (ctx) => {
    need(ctx, 'followups.manage');
    if (await activeRound(ctx)) throw bad('توجد دورة مراجعة قيد التنفيذ بالفعل');
    const last = await db(ctx).prepare('SELECT * FROM review_rounds ORDER BY started_at DESC LIMIT 1').first();
    if (!last || last.status !== 'completed' || last.completed_date !== ctx.today) throw bad('يمكن إعادة فتح المهمة في نفس يوم إنهائها فقط');
    if ((last.reviewed_at_finish ?? 0) >= (last.total_at_finish ?? 0)) throw bad('الدورة مكتملة بمراجعة جميع العملاء — ابدأ مراجعة جديدة');
    await db(ctx).prepare("UPDATE review_rounds SET status = 'active', completed_at = NULL, completed_date = NULL, completed_by = NULL, total_at_finish = NULL, reviewed_at_finish = NULL WHERE id = ?").bind(last.id).run();
    await log(ctx, 'إعادة فتح مهمة المراجعة', { entity: 'review', entity_id: last.id, details: last.start_date });
    return json({ ok: true });
  },
  'GET /api/review/rounds/:id': async (ctx) => {
    need(ctx, 'followups.manage');
    const r = await db(ctx).prepare('SELECT * FROM review_rounds WHERE id = ?').bind(ctx.params.id).first();
    if (!r) throw notFound();
    return json({ round: await roundView(ctx, r) });
  },

  // ---------------- Haraj ad update ----------------
  'GET /api/haraj': async (ctx) => json(await harajState(ctx, intOrNull(ctx.url.searchParams.get('limit')) || 15)),
  'POST /api/haraj': async (ctx) => {
    need(ctx, 'followups.manage');
    const b = await readJson(ctx.req);
    const status = oneOf(b.status, ['updated', 'not_updated'], null);
    if (!status) throw bad('اختر حالة الإعلان');
    const row = { id: newId('hj_'), status, note: str(b.note, 300), user_id: ctx.user.id, user_name: ctx.user.display_name, created_at: nowISO() };
    await db(ctx).prepare('INSERT INTO haraj_updates (id, status, note, user_id, user_name, created_at) VALUES (?,?,?,?,?,?)').bind(row.id, row.status, row.note, row.user_id, row.user_name, row.created_at).run();
    await log(ctx, status === 'updated' ? 'تم تحديث إعلان حراج' : 'لم يتم تحديث إعلان حراج', { entity: 'haraj', entity_id: row.id, details: row.note || '' });
    return json(await harajState(ctx, 15));
  },
};

export async function harajState(ctx, limit = 15) {
  const { results } = await db(ctx).prepare('SELECT id, status, note, user_name, created_at FROM haraj_updates ORDER BY created_at DESC LIMIT ?').bind(Math.min(100, limit)).all();
  const lastUpdated = results.find((r) => r.status === 'updated') || await db(ctx).prepare("SELECT id, status, created_at, user_name FROM haraj_updates WHERE status = 'updated' ORDER BY created_at DESC LIMIT 1").first();
  return { current: results[0] || null, last_updated: lastUpdated || null, history: results };
}
