// v2.4 — «فيديو إعلاني»: product ad videos made with Runway's Product Ad recipe.
// The API secret stays on the server. Videos take minutes, so a request only starts the task; the page
// (or the hourly cron, if the page was closed) checks it and copies the result into D1, because
// Runway's output links expire.
import RunwayML, { APIError } from '@runwayml/sdk';
import { bad, forbidden, HttpError, json, newId, notFound, nowISO, readJson, reqStr, str } from '../lib/util.js';
import { log, need } from '../lib/context.js';
import { b64, unb64 } from '../lib/crypto.js';
import { AD_RATIOS, AD_MAX_IMAGES, AD_MIN_SECONDS, AD_MAX_SECONDS, adCredits } from '../../public/js/shared.js';

const CHUNK = 1_350_000;                 // bytes per row; divisible by 3 so chunks encode independently
const MAX_VIDEO = 40 * 1024 * 1024;
const STALE_MS = 5 * 60 * 1000;          // a save / submit that has not finished by then was interrupted
const COLS = 'id, campaign_id, client_id, status, task_id, product_info, concept, ratio, duration, audio, credits, error, size, saving_at, created_by_name, created_at, updated_at';

const configured = (env) => !!env.RUNWAYML_API_SECRET;
// No automatic retries: a retried "create" could be billed twice.
const runway = (env) => new RunwayML({ apiKey: env.RUNWAYML_API_SECRET, baseURL: env.RUNWAYML_BASE_URL || undefined, maxRetries: 0, timeout: 60_000 });
const pub = ({ task_id: _t, saving_at: _s, ...v }) => v;
const getAd = (db, id) => db.prepare(`SELECT ${COLS} FROM ad_videos WHERE id = ?`).bind(id).first();
const patch = (db, id, p) => {
  const row = { ...p, updated_at: nowISO() }, k = Object.keys(row);
  return db.prepare(`UPDATE ad_videos SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).bind(...k.map((x) => row[x]), id).run();
};
const olderThan = (iso) => !iso || Date.now() - Date.parse(iso) > STALE_MS;

function submitError(e) {
  if (!(e instanceof APIError) || !e.status) return 'انقطع الاتصال بـ Runway قبل التأكيد. راجع حسابك في Runway قبل إعادة المحاولة، فقد يكون الطلب احتُسب.';
  if (e.status === 401 || e.status === 403) return 'مفتاح Runway غير صالح أو بلا صلاحية.';
  if (e.status === 429) return 'وصلت إلى حد الاستخدام في Runway. حاول لاحقًا.';
  if (e.status >= 500) return 'خدمة Runway غير متاحة الآن. راجع حسابك في Runway قبل إعادة المحاولة.';
  if (/credit/i.test(e.message)) return 'رصيد Runway غير كافٍ. اشحن الرصيد ثم أعد المحاولة.';
  return `رفض Runway الطلب: ${String(e.message).slice(0, 300)}`;
}

async function saveVideo(db, ad, url, credits) {
  // Only one caller may save; an interrupted save can be taken over once it is stale.
  const claim = await db.prepare("UPDATE ad_videos SET status = 'saving', saving_at = ? WHERE id = ? AND (status = 'running' OR (status = 'saving' AND saving_at < ?))")
    .bind(nowISO(), ad.id, new Date(Date.now() - STALE_MS).toISOString()).run();
  if (!claim.meta.changes) return;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download ${res.status}`);
    const tooBig = () => patch(db, ad.id, { status: 'failed', credits, error: 'الفيديو أكبر من الحد المسموح للحفظ (40MB). يمكنك تنزيله من حسابك في Runway.' });
    if (Number(res.headers.get('content-length') || 0) > MAX_VIDEO) { await res.body?.cancel(); return void await tooBig(); }
    const bin = new Uint8Array(await res.arrayBuffer());
    if (!bin.length) throw new Error('empty download');
    if (bin.length > MAX_VIDEO) return void await tooBig();
    await db.prepare('DELETE FROM ad_video_chunks WHERE video_id = ?').bind(ad.id).run();
    for (let i = 0; i * CHUNK < bin.length; i++) {
      await db.prepare('INSERT INTO ad_video_chunks (video_id, idx, data) VALUES (?,?,?)').bind(ad.id, i, b64(bin.subarray(i * CHUNK, (i + 1) * CHUNK))).run();
    }
    await patch(db, ad.id, { status: 'done', size: bin.length, credits, error: null });
  } catch (e) {
    console.error('ad video save', ad.id, e?.message);
    await patch(db, ad.id, { status: 'running' }); // the output link lives 24h+, so the next check tries again
  }
}

/** Bring one video up to date with Runway. Never resubmits. */
async function advance(env, ad) {
  const db = env.DB;
  if (ad.status === 'submitting' && olderThan(ad.created_at)) {
    await patch(db, ad.id, { status: 'failed', error: submitError(null) });
  } else if (configured(env) && (ad.status === 'running' || (ad.status === 'saving' && olderThan(ad.saving_at)))) {
    let t;
    try { t = await runway(env).tasks.retrieve(ad.task_id); } catch (e) {
      if (e instanceof APIError && e.status === 404) await patch(db, ad.id, { status: 'failed', error: 'لم يعد هذا الفيديو موجودًا في Runway.' });
      else console.error('ad video check', ad.id, e?.status || e?.message);
      return getAd(db, ad.id);
    }
    const credits = t.cost?.credits ?? ad.credits;
    if (t.status === 'SUCCEEDED' && t.output?.[0]) await saveVideo(db, ad, t.output[0], credits);
    else if (t.status === 'SUCCEEDED') await patch(db, ad.id, { status: 'failed', credits, error: 'لم يُرجع Runway أي فيديو.' });
    else if (t.status === 'FAILED') await patch(db, ad.id, { status: 'failed', credits, error: `تعذر إنشاء الفيديو: ${String(t.failure || t.failureCode || '').slice(0, 300)}` });
    else if (t.status === 'CANCELLED') await patch(db, ad.id, { status: 'failed', credits, error: 'أُلغي الطلب في Runway.' });
  }
  return getAd(db, ad.id);
}

/** Hourly cron: finish videos whose page was closed, before Runway's links expire. */
export async function finishPendingAds(env) {
  const { results } = await env.DB.prepare(`SELECT ${COLS} FROM ad_videos WHERE status IN ('submitting','running','saving') ORDER BY updated_at LIMIT 3`).all();
  for (const ad of results) await advance(env, ad).catch((e) => console.error('ad video cron', ad.id, e?.message));
}

function images(v) {
  const list = Array.isArray(v) ? v : [];
  if (!list.length) throw bad('أضف صورة واحدة على الأقل للمنتج');
  if (list.length > AD_MAX_IMAGES) throw bad(`الحد الأقصى ${AD_MAX_IMAGES} صور`);
  return list.map((s) => {
    if (typeof s !== 'string' || s.length > 5_000_000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(s)) throw bad('صورة غير صالحة');
    return { uri: s };
  });
}

const videoHeaders = (ad, extra) => ({
  'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'private, no-store',
  'content-disposition': `${ad.dl ? 'attachment' : 'inline'}; filename="ad-${ad.id}.mp4"`, ...extra,
});
async function chunk(db, id, idx) {
  const r = await db.prepare('SELECT data FROM ad_video_chunks WHERE video_id = ? AND idx = ?').bind(id, idx).first();
  if (!r) throw notFound('الفيديو غير موجود');
  return unb64(r.data);
}

export const adRoutes = {
  'GET /api/campaigns/:id/ads': async (ctx) => {
    need(ctx, 'campaigns.view');
    const { results } = await ctx.env.DB.prepare(`SELECT ${COLS} FROM ad_videos WHERE campaign_id = ? ORDER BY created_at DESC`).bind(ctx.params.id).all();
    return json({ configured: configured(ctx.env), can_create: ctx.user.role === 'owner', items: results.map(pub) });
  },

  // Billable: owner only.
  'POST /api/campaigns/:id/ads': async (ctx) => {
    if (ctx.user.role !== 'owner') throw forbidden('إنشاء الفيديوهات الإعلانية متاح للمالك فقط لأنه يستهلك رصيدًا مدفوعًا');
    if (!configured(ctx.env)) throw new HttpError(503, 'لم يُضف مفتاح Runway إلى الخادم بعد', 'runway_not_configured');
    const db = ctx.env.DB;
    const k = await db.prepare('SELECT id, client_id, name FROM campaigns WHERE id = ?').bind(ctx.params.id).first();
    if (!k) throw notFound('الحملة غير موجودة');
    const b = await readJson(ctx.req);
    const request_id = reqStr(b.request_id, 'معرّف الطلب', 60);
    const productImages = images(b.images);
    const duration = Number(b.duration);
    if (!Number.isInteger(duration) || duration < AD_MIN_SECONDS || duration > AD_MAX_SECONDS) throw bad('مدة الفيديو غير صحيحة');
    if (!Object.hasOwn(AD_RATIOS, b.ratio)) throw bad('مقاس الفيديو غير صحيح');
    const now = nowISO();
    const row = {
      id: newId('ad_'), request_id, campaign_id: k.id, client_id: k.client_id, status: 'submitting',
      product_info: str(b.product_info, 2500), concept: str(b.concept, 3500), ratio: b.ratio, duration, audio: b.audio ? 1 : 0,
      credits: adCredits(duration), created_by: ctx.user.id, created_by_name: ctx.user.display_name, created_at: now, updated_at: now,
    };
    const cols = Object.keys(row);
    const ins = await db.prepare(`INSERT INTO ad_videos (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(request_id) DO NOTHING`).bind(...cols.map((c) => row[c])).run();
    if (!ins.meta.changes) {
      const prev = await db.prepare(`SELECT ${COLS} FROM ad_videos WHERE request_id = ?`).bind(request_id).first();
      return json({ ad: pub(prev), existing: true });
    }
    let task;
    try {
      task = await runway(ctx.env).recipes.productAd({
        version: '2026-07', productImages, productInfo: row.product_info || '', userConcept: row.concept || '', ratio: row.ratio, duration, audio: !!row.audio,
      });
    } catch (e) {
      console.error('ad video submit', row.id, e?.status || e?.message);
      await patch(db, row.id, { status: 'failed', error: submitError(e), credits: null });
      return json({ ad: pub(await getAd(db, row.id)) });
    }
    await patch(db, row.id, { status: 'running', task_id: task.id, credits: task.estimatedCost?.credits ?? row.credits });
    await log(ctx, 'إنشاء فيديو إعلاني', { entity: 'campaign', entity_id: k.id, client_id: k.client_id, details: `${k.name} — ${duration} ث` });
    return json({ ad: pub(await getAd(db, row.id)) });
  },

  'GET /api/ads/:id': async (ctx) => {
    need(ctx, 'campaigns.view');
    const ad = await getAd(ctx.env.DB, ctx.params.id);
    if (!ad) throw notFound('الفيديو غير موجود');
    return json({ ad: pub(await advance(ctx.env, ad)) });
  },

  // Range support is required for playback on iPhone and for seeking everywhere.
  'GET /api/ads/:id/video': async (ctx) => {
    need(ctx, 'campaigns.view');
    const db = ctx.env.DB, ad = await getAd(db, ctx.params.id);
    if (!ad || ad.status !== 'done') throw notFound('الفيديو غير موجود');
    ad.dl = ctx.url.searchParams.get('dl') === '1';
    const m = /^bytes=(\d*)-(\d*)$/.exec(ctx.req.headers.get('range') || '');
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, ad.size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), ad.size - 1) : ad.size - 1;
      if (start >= ad.size || end < start) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${ad.size}` } });
      const idx = Math.floor(start / CHUNK), base = idx * CHUNK;
      end = Math.min(end, base + CHUNK - 1); // one row per response; the player asks for the rest
      const part = (await chunk(db, ad.id, idx)).subarray(start - base, end - base + 1);
      return new Response(part, { status: 206, headers: videoHeaders(ad, { 'content-range': `bytes ${start}-${end}/${ad.size}`, 'content-length': String(part.length) }) });
    }
    let i = 0;
    const body = new ReadableStream({
      async pull(c) {
        if (i * CHUNK >= ad.size) return c.close();
        c.enqueue(await chunk(db, ad.id, i++));
      },
    });
    return new Response(body, { headers: videoHeaders(ad) });
  },

  'DELETE /api/ads/:id': async (ctx) => {
    if (ctx.user.role !== 'owner') throw forbidden('حذف الفيديوهات متاح للمالك فقط');
    const db = ctx.env.DB, ad = await getAd(db, ctx.params.id);
    if (!ad) throw notFound('الفيديو غير موجود');
    if (['submitting', 'running', 'saving'].includes(ad.status)) throw new HttpError(409, 'انتظر حتى ينتهي إنشاء الفيديو ثم احذفه');
    await db.batch([db.prepare('DELETE FROM ad_video_chunks WHERE video_id = ?').bind(ad.id), db.prepare('DELETE FROM ad_videos WHERE id = ?').bind(ad.id)]);
    await log(ctx, 'حذف فيديو إعلاني', { entity: 'campaign', entity_id: ad.campaign_id, client_id: ad.client_id });
    return json({ ok: true });
  },
};

/** Statements that remove every video matching a condition on ad_videos (campaign / client / demo deletion). */
export const deleteAdsWhere = (db, where, ...args) => [
  db.prepare(`DELETE FROM ad_video_chunks WHERE video_id IN (SELECT id FROM ad_videos WHERE ${where})`).bind(...args),
  db.prepare(`DELETE FROM ad_videos WHERE ${where}`).bind(...args),
];
