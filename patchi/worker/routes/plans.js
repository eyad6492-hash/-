// Route plans: ordering, saving, sharing with an employee, and running them stop by stop.
import { bad, forbidden, json, newId, notFound, nowISO, readJson, reqStr, str, dateOrNull, numOrNull, url, jsonParse } from '../lib/util.js';
import { auditStmt, bulkInsert, need, needAny, notifyStmts, salonScope } from '../lib/context.js';
import { costMatrix, roadRoute, routingProvider } from '../lib/routing.js';
import { VISIT_STATUS, haversine, optimizeOrder, validPoint } from '../../public/js/shared.js';

const MAX_STOPS = 60;
const planScope = (ctx) => (ctx.perms.has('routes.manage') ? { sql: '1', args: [] } : { sql: '(t.user_id = ? OR t.created_by = ?)', args: [ctx.user.id, ctx.user.id] });
async function loadPlan(ctx, id) {
  needAny(ctx, 'routes.view', 'routes.manage'); const sc = planScope(ctx);
  const p = await ctx.db.prepare(`SELECT t.*, u.full_name AS employee, u.photo_file_id, c.full_name AS created_by_name FROM route_plans t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN users c ON c.id = t.created_by WHERE t.id = ? AND t.deleted_at IS NULL AND ${sc.sql}`).bind(id, ...sc.args).first();
  if (!p) throw notFound('الخطة غير موجودة'); return p;
}
const canEdit = (ctx, p) => ctx.perms.has('routes.manage') || p.created_by === ctx.user.id;

/** Reads {name, plan_date, user_id, start, round_trip, stops:[{salon_id | name,lat,lng}]} */
async function readPlan(ctx, b) {
  const name = reqStr(b.name, 'اسم الخطة', 100), plan_date = dateOrNull(b.plan_date); if (!plan_date) throw bad('حدد تاريخ الخطة');
  let user_id = str(b.user_id, 60);
  if (!ctx.perms.has('routes.manage')) { if (user_id && user_id !== ctx.user.id) throw forbidden('لا يمكنك إسناد خطة لموظف آخر'); user_id = ctx.user.id; }
  else if (user_id && !(await ctx.db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1 AND deleted_at IS NULL').bind(user_id).first())) throw bad('الموظف غير موجود');
  const lat = numOrNull(b.start?.lat), lng = numOrNull(b.start?.lng); const start = validPoint(lat, lng) ? { lat, lng, label: str(b.start.label, 120) || 'نقطة الانطلاق' } : null;
  const raw = Array.isArray(b.stops) ? b.stops : []; if (!raw.length) throw bad('أضف محطة واحدة على الأقل'); if (raw.length > MAX_STOPS) throw bad(`الحد الأقصى ${MAX_STOPS} محطة في الخطة`);
  const sc = salonScope(ctx, 's');
  const { results } = await ctx.db.prepare(`SELECT s.id, s.name, s.lat, s.lng, s.maps_url FROM salons s WHERE s.id IN (SELECT value FROM json_each(?)) AND ${sc.sql}`).bind(JSON.stringify(raw.map((x) => x.salon_id).filter(Boolean)), ...sc.args).all();
  const seen = new Set();
  const stops = raw.map((x) => {
    if (x.salon_id) {
      const s = results.find((r) => r.id === x.salon_id); if (!s) throw bad('أحد الصوالين غير موجود أو ليس ضمن صلاحياتك'); if (seen.has(s.id)) throw bad(`«${s.name}» مكرر في الخطة`); seen.add(s.id);
      return { id: x.id, salon_id: s.id, name: s.name, lat: s.lat, lng: s.lng, maps_url: s.maps_url, note: str(x.note, 500) };
    }
    const la = numOrNull(x.lat), ln = numOrNull(x.lng); if (!validPoint(la, ln)) throw bad('محطة بدون موقع صحيح');
    return { id: x.id, salon_id: null, name: reqStr(x.name, 'اسم المحطة', 120), lat: la, lng: ln, maps_url: url(x.maps_url), note: str(x.note, 500) };
  });
  return { name, plan_date, user_id, start, stops, round_trip: b.round_trip ? 1 : 0, notes: str(b.notes, 1000) };
}
/** Distance, time and line for the plan in its current order. */
async function measure(ctx, plan) {
  const located = plan.stops.filter((s) => validPoint(s.lat, s.lng)); const pts = [...(plan.start ? [plan.start] : []), ...located, ...(plan.round_trip && plan.start && located.length ? [plan.start] : [])];
  const legs = new Map(); let out = { metric: 'straight', distance_m: 0, duration_s: null, geometry: null };
  const road = await roadRoute(ctx.env, pts); const first = plan.start ? 1 : 0;
  for (let i = 1; i < pts.length; i++) {
    const m = road ? road.legs[i - 1].m : Math.round(haversine(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng)); const s = road ? road.legs[i - 1].s : null;
    out.distance_m += m; if (road) out.duration_s = (out.duration_s || 0) + s; const st = located[i - first]; if (st) legs.set(st, { m, s });
  }
  if (road) out = { ...out, metric: road.metric, geometry: JSON.stringify(road.geometry) };
  return { ...out, legs };
}

export const planRoutes = {
  'GET /api/routes/config': async (ctx) => { needAny(ctx, 'routes.view', 'routes.manage'); return json({ provider: routingProvider(ctx.env) }); },
  /** Best visiting order. Returns indexes into stops. Stops without a location stay at the end. */
  'POST /api/routes/optimize': async (ctx) => {
    needAny(ctx, 'routes.view', 'routes.manage'); const b = await readJson(ctx.req);
    const all = (Array.isArray(b.stops) ? b.stops : []).slice(0, MAX_STOPS).map((s, i) => ({ i, lat: Number(s.lat), lng: Number(s.lng), ok: s.lat != null && validPoint(Number(s.lat), Number(s.lng)) }));
    const pts = all.filter((s) => s.ok), start = b.start && validPoint(Number(b.start.lat), Number(b.start.lng)) ? { lat: Number(b.start.lat), lng: Number(b.start.lng) } : null;
    if (pts.length < 2) throw bad('أضف محطتين لهما موقع على الأقل');
    const nodes = start ? [start, ...pts] : pts; const m = await costMatrix(ctx.env, nodes); const by = b.by === 'time' && m.seconds ? 'time' : 'distance';
    const cost = by === 'time' ? m.seconds : m.meters; const round = !!b.round_trip && !!start; let order;
    if (start) order = optimizeOrder(cost, { roundTrip: round }).slice(1).map((k) => k - 1);
    else { // no starting point: a free node at zero cost lets any stop be the first
      const free = [Array(nodes.length + 1).fill(0), ...cost.map((r) => [0, ...r])]; order = optimizeOrder(free).slice(1).map((k) => k - 1);
    }
    const sum = (idx) => { const seq = start ? [0, ...idx.map((k) => k + 1), ...(round ? [0] : [])] : idx; let c = 0; for (let k = 1; k < seq.length; k++) c += m.meters[seq[k - 1]][seq[k]]; return Math.round(c); };
    return json({ order: [...order.map((k) => pts[k].i), ...all.filter((s) => !s.ok).map((s) => s.i)], metric: m.metric, by, warning: m.warning || null, before_m: sum(pts.map((_, k) => k)), after_m: sum(order), without_location: all.filter((s) => !s.ok).length });
  },
  'GET /api/plans': async (ctx) => {
    needAny(ctx, 'routes.view', 'routes.manage'); const q = ctx.url.searchParams, sc = planScope(ctx); const where = ['t.deleted_at IS NULL', sc.sql], args = [...sc.args];
    if (dateOrNull(q.get('from'))) { where.push('t.plan_date >= ?'); args.push(q.get('from')); } if (dateOrNull(q.get('to'))) { where.push('t.plan_date <= ?'); args.push(q.get('to')); }
    if (q.get('user_id')) { where.push('t.user_id = ?'); args.push(q.get('user_id')); }
    const { results } = await ctx.db.prepare(`SELECT t.id, t.name, t.plan_date, t.user_id, t.distance_m, t.duration_s, t.metric, t.notes, u.full_name AS employee, u.photo_file_id,
      (SELECT COUNT(*) FROM route_stops WHERE plan_id = t.id) AS stops, (SELECT COUNT(*) FROM route_stops WHERE plan_id = t.id AND status = 'done') AS done, (SELECT COUNT(*) FROM route_stops WHERE plan_id = t.id AND status = 'planned') AS remaining,
      (SELECT json_group_array(json_object('name', name, 'status', status, 'lat', lat, 'lng', lng, 'seq', seq)) FROM (SELECT * FROM route_stops WHERE plan_id = t.id ORDER BY seq)) AS stops_json
      FROM route_plans t LEFT JOIN users u ON u.id = t.user_id WHERE ${where.join(' AND ')} ORDER BY t.plan_date DESC, u.full_name LIMIT 200`).bind(...args).all();
    return json({ items: results.map(({ stops_json, ...r }) => ({ ...r, stop_list: jsonParse(stops_json, []) })) });
  },
  'GET /api/plans/:id': async (ctx) => {
    const p = await loadPlan(ctx, ctx.params.id);
    const { results } = await ctx.db.prepare('SELECT r.*, s.phone, s.city, s.district, s.address, s.contact_name FROM route_stops r LEFT JOIN salons s ON s.id = r.salon_id WHERE r.plan_id = ? ORDER BY r.seq').bind(p.id).all();
    return json({ plan: { ...p, geometry: jsonParse(p.geometry, null), can_edit: canEdit(ctx, p) }, stops: results });
  },
  'POST /api/plans': async (ctx) => savePlan(ctx, null),
  'PUT /api/plans/:id': async (ctx) => { const p = await loadPlan(ctx, ctx.params.id); if (!canEdit(ctx, p)) throw forbidden(); return savePlan(ctx, p); },
  'DELETE /api/plans/:id': async (ctx) => {
    const p = await loadPlan(ctx, ctx.params.id); if (!canEdit(ctx, p)) throw forbidden();
    await ctx.db.batch([ctx.db.prepare('UPDATE route_plans SET deleted_at = ? WHERE id = ?').bind(nowISO(), p.id), auditStmt(ctx, 'حذف خطة مسار', { entity: 'plan', entity_id: p.id, label: p.name })]); return json({ ok: true });
  },
  // Status / note of one stop, set by the employee running the plan
  'PUT /api/stops/:id': async (ctx) => {
    const st = await ctx.db.prepare('SELECT * FROM route_stops WHERE id = ?').bind(ctx.params.id).first(); if (!st) throw notFound('المحطة غير موجودة');
    const p = await loadPlan(ctx, st.plan_id); if (p.user_id !== ctx.user.id && !canEdit(ctx, p)) throw forbidden();
    const b = await readJson(ctx.req); const status = b.status ?? st.status; if (!(status in VISIT_STATUS)) throw bad('الحالة غير صحيحة'); const note = 'note' in b ? str(b.note, 500) : st.note;
    if (st.visit_id && status !== st.status) throw bad('حالة هذه المحطة مرتبطة بزيارة مسجلة، عدّلها من صفحة الزيارة');
    await ctx.db.batch([ctx.db.prepare('UPDATE route_stops SET status = ?, note = ?, updated_at = ? WHERE id = ?').bind(status, note, nowISO(), st.id), auditStmt(ctx, 'تحديث محطة في المسار', { entity: 'plan', entity_id: p.id, label: `${p.name}: ${st.name}`, before: { status: st.status, note: st.note }, after: { status, note } })]);
    return json({ ok: true });
  },
};

async function savePlan(ctx, old) {
  needAny(ctx, 'routes.view', 'routes.manage');
  const b = await readJson(ctx.req); const plan = await readPlan(ctx, b); const m = await measure(ctx, plan); const now = nowISO(), id = old?.id || newId('rp_');
  // stops already visited keep their status and visit when the plan is edited
  const prev = old ? (await ctx.db.prepare('SELECT * FROM route_stops WHERE plan_id = ?').bind(id).all()).results : [];
  if (prev.some((x) => x.visit_id && !plan.stops.some((s) => s.id === x.id))) throw bad('لا يمكن إزالة محطة سُجلت لها زيارة');
  const rows = plan.stops.map((s, i) => { const o = prev.find((x) => x.id === s.id); const l = m.legs.get(s); return { id: o?.id || newId('rs_'), plan_id: id, seq: i + 1, salon_id: s.salon_id, name: s.name, lat: s.lat, lng: s.lng, maps_url: s.maps_url, status: o?.status || 'planned', note: s.note ?? o?.note ?? null, leg_m: l?.m ?? null, leg_s: l?.s ?? null, visit_id: o?.visit_id ?? null, updated_at: now }; });
  const row = { name: plan.name, plan_date: plan.plan_date, user_id: plan.user_id, start_label: plan.start?.label ?? null, start_lat: plan.start?.lat ?? null, start_lng: plan.start?.lng ?? null, round_trip: plan.round_trip, notes: plan.notes, distance_m: m.distance_m, duration_s: m.duration_s, geometry: m.geometry, metric: m.metric, updated_at: now };
  const tell = plan.user_id && plan.user_id !== ctx.user.id ? [plan.user_id] : [];
  await ctx.db.batch([
    old ? ctx.db.prepare(`UPDATE route_plans SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...Object.values(row), id) : bulkInsert(ctx.db, 'route_plans', [{ id, ...row, created_by: ctx.user.id, created_at: now }])[0],
    ctx.db.prepare('DELETE FROM route_stops WHERE plan_id = ?').bind(id), ...bulkInsert(ctx.db, 'route_stops', rows),
    auditStmt(ctx, old ? 'تعديل خطة مسار' : 'إنشاء خطة مسار', { entity: 'plan', entity_id: id, label: plan.name, after: { date: plan.plan_date, stops: plan.stops.map((s) => s.name) } }),
    ...notifyStmts(ctx, tell, { type: 'plan', title: old ? 'تم تحديث خطة زياراتك' : 'خطة زيارات جديدة لك', body: `${plan.name} بتاريخ ${plan.plan_date}، عدد المحطات ${rows.length}`, link: `#/routes/${id}` }),
  ]);
  return json({ id, metric: m.metric, distance_m: m.distance_m, duration_s: m.duration_s });
}
