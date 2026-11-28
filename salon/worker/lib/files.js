// Private file storage on Cloudflare R2 (binding FILES — no API keys: the Worker talks to the bucket
// directly inside Cloudflare). If the binding is missing (e.g. a local setup without R2) the bytes are
// stored in D1 in 900 KB chunks as a fallback. Files are only ever served through the authorised API
// (/api/files/:id), never through a public bucket URL.
import { HttpError, bad, newId, nowISO } from './util.js';
import { sha256hex } from './crypto.js';

const CHUNK = 900 * 1024;
const FOLDER = { invoice: 'invoices', payment_proof: 'payment-proofs', avatar: 'avatars', report_pdf: 'reports' };
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
/** Object key in the bucket, e.g. invoices/2026-11/f_ab12….jpg */
export const objectKey = (kind, id, mime, iso = nowISO()) => `${FOLDER[kind] || 'other'}/${iso.slice(0, 7)}/${id}.${EXT[mime] || 'bin'}`;
export const keyOf = (meta) => meta.storage_key || meta.id;
export const LIMITS = { invoice: 6e6, payment_proof: 6e6, avatar: 2e6, report_pdf: 25e6 };

function sniff(bytes) {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  return null;
}

export async function putFile(ctx, { kind, ownerUserId, bytes, visible = 1 }) {
  if (!(kind in LIMITS)) throw bad('نوع ملف غير معروف');
  if (!bytes?.length) throw bad('الملف فارغ');
  if (bytes.length > LIMITS[kind]) throw new HttpError(413, 'حجم الملف أكبر من المسموح');
  const mime = sniff(bytes);
  const okTypes = kind === 'report_pdf' ? ['application/pdf'] : ['image/jpeg', 'image/png', 'image/webp'];
  if (!mime || !okTypes.includes(mime)) throw bad(kind === 'report_pdf' ? 'الملف ليس PDF صالحاً' : 'الملف ليس صورة صالحة (JPG / PNG / WEBP)');
  const id = newId('f_');
  const db = ctx.env.DB;
  const storage = ctx.env.FILES ? 'r2' : 'd1';
  const now = nowISO();
  const key = storage === 'r2' ? objectKey(kind, id, mime, now) : null;
  const hash = await sha256hex(bytes);
  if (storage === 'r2') {
    await ctx.env.FILES.put(key, bytes, {
      httpMetadata: { contentType: mime },
      customMetadata: { file_id: id, kind, owner: ownerUserId || '', uploaded_by: ctx.user?.id || '' },
      sha256: hash,
    });
  }
  const stmts = [db.prepare('INSERT INTO files (id, kind, owner_user_id, visible_to_owner, mime, size, storage, storage_key, sha256, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, kind, ownerUserId, visible ? 1 : 0, mime, bytes.length, storage, key, hash, ctx.user?.id ?? null, now)];
  if (storage === 'd1') {
    for (let i = 0, k = 0; i < bytes.length; i += CHUNK, k++) {
      stmts.push(db.prepare('INSERT INTO file_chunks (file_id, idx, data) VALUES (?,?,?)').bind(id, k, bytes.subarray(i, i + CHUNK)));
    }
  }
  try {
    // D1 batches are transactional; keep each batch modest
    for (let i = 0; i < stmts.length; i += 8) await db.batch(stmts.slice(i, i + 8));
  } catch (e) {
    if (key) await ctx.env.FILES.delete(key).catch(() => {}); // never leave an orphan object behind
    throw e;
  }
  return { id, mime, size: bytes.length, storage, url: `/api/files/${id}` };
}

export async function readFileBytes(ctx, meta) {
  if (meta.storage === 'r2') {
    if (!ctx.env.FILES) throw new HttpError(500, 'مخزن الملفات R2 غير مربوط');
    const obj = await ctx.env.FILES.get(keyOf(meta));
    if (!obj) throw new HttpError(404, 'الملف غير موجود');
    return new Uint8Array(await obj.arrayBuffer());
  }
  const { results } = await ctx.env.DB.prepare('SELECT data FROM file_chunks WHERE file_id = ? ORDER BY idx').bind(meta.id).all();
  const parts = results.map((r) => new Uint8Array(r.data));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Ensures a just-uploaded file belongs to the expected owner/kind and is not already used. */
export async function claimFile(ctx, fileId, { kind, ownerUserId }) {
  const f = await ctx.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(String(fileId || '')).first();
  if (!f || f.kind !== kind) throw bad('الملف المرفق غير صالح — أعد رفع الصورة');
  if (f.attached) throw bad('هذا الملف مستخدم مسبقاً');
  if (ownerUserId && f.owner_user_id !== ownerUserId) throw bad('الملف المرفق لا يخص هذا الموظف');
  return f;
}

/** Permanently removes a file's bytes (R2 object or D1 chunks) and its row. Callers decide WHO may delete WHAT. */
export async function deleteFile(ctx, meta) {
  if (meta.storage === 'r2') {
    if (!ctx.env.FILES) throw new HttpError(500, 'مخزن الملفات R2 غير مربوط');
    await ctx.env.FILES.delete(keyOf(meta));
  }
  await ctx.env.DB.batch([
    ctx.env.DB.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(meta.id),
    ctx.env.DB.prepare('DELETE FROM files WHERE id = ?').bind(meta.id),
  ]);
}

/** Moves files still stored inside D1 to R2 (verifying the copy), a batch at a time. */
export async function migrateD1ToR2(ctx, limit = 20) {
  if (!ctx.env.FILES) throw new HttpError(500, 'مخزن الملفات R2 غير مربوط');
  const { results } = await ctx.env.DB.prepare("SELECT * FROM files WHERE storage = 'd1' ORDER BY created_at LIMIT ?").bind(limit).all();
  let moved = 0;
  for (const f of results) {
    const bytes = await readFileBytes(ctx, f);
    if (bytes.length !== f.size || (f.sha256 && (await sha256hex(bytes)) !== f.sha256)) continue; // corrupt: leave untouched
    const key = objectKey(f.kind, f.id, f.mime, f.created_at);
    await ctx.env.FILES.put(key, bytes, { httpMetadata: { contentType: f.mime }, customMetadata: { file_id: f.id, kind: f.kind, owner: f.owner_user_id || '' }, sha256: f.sha256 || undefined });
    const head = await ctx.env.FILES.head(key);
    if (!head || head.size !== f.size) continue;
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("UPDATE files SET storage = 'r2', storage_key = ? WHERE id = ? AND storage = 'd1'").bind(key, f.id),
      ctx.env.DB.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(f.id),
    ]);
    moved++;
  }
  const left = (await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE storage = 'd1'").first()).n;
  return { moved, remaining: left };
}

/** Removes uploads that were never attached to any record (cancelled forms, failed saves). */
export async function cleanupOrphans(ctx, olderThanHours = 24) {
  const cutoff = new Date(Date.now() - olderThanHours * 3600e3).toISOString();
  const { results } = await ctx.env.DB.prepare('SELECT * FROM files WHERE attached = 0 AND created_at < ? LIMIT 100').bind(cutoff).all();
  for (const f of results) { try { await deleteFile(ctx, f); } catch { /* retry next run */ } }
  return results.length;
}

/** Round-trip check of the R2 binding (write → read → delete). Result is kept in salon_settings.storage_health. */
export async function storageHealth(env) {
  const at = new Date().toISOString();
  let res;
  if (!env.FILES) res = { ok: false, backend: 'd1', at, error: 'R2 binding FILES not configured' };
  else {
    try {
      const key = '_healthcheck/worker.txt', body = 'ok ' + at;
      await env.FILES.put(key, body);
      const got = await (await env.FILES.get(key))?.text();
      await env.FILES.delete(key);
      res = { ok: got === body, backend: 'r2', at };
    } catch (e) { res = { ok: false, backend: 'r2', at, error: String(e.message || e).slice(0, 200) }; }
  }
  await env.DB.prepare("INSERT INTO salon_settings (key, value, updated_at) VALUES ('storage_health', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(res), at).run();
  return res;
}
