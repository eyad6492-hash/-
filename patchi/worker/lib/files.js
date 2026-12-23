// Private file storage on Cloudflare R2 (binding FILES — no API keys: the Worker talks to the bucket
// directly inside Cloudflare). If the binding is missing (e.g. a local setup without R2) the bytes are
// stored in D1 in 900 KB chunks as a fallback. Files are only ever served through the authorised API
// (/api/files/:id), never through a public bucket URL.
import { HttpError, bad, newId, nowISO } from './util.js';
import { sha256hex } from './crypto.js';

const CHUNK = 900 * 1024;
const FOLDER = { avatar: 'avatars', product: 'products', photo: 'photos', document: 'documents' };
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
/** Object key in the bucket, e.g. photos/2026-12/f_ab12….jpg */
export const objectKey = (kind, id, mime, iso = nowISO()) => `${FOLDER[kind] || 'other'}/${iso.slice(0, 7)}/${id}.${EXT[mime] || 'bin'}`;
export const keyOf = (meta) => meta.storage_key || meta.id;
export const LIMITS = { avatar: 2e6, product: 4e6, photo: 6e6, document: 10e6 };

function sniff(bytes) {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  return null;
}

export async function putFile(ctx, { kind, bytes }) {
  if (!(kind in LIMITS)) throw bad('نوع ملف غير معروف');
  if (!bytes?.length) throw bad('الملف فارغ');
  if (bytes.length > LIMITS[kind]) throw new HttpError(413, 'حجم الملف أكبر من المسموح');
  const mime = sniff(bytes);
  const okTypes = ['image/jpeg', 'image/png', 'image/webp', ...(kind === 'document' ? ['application/pdf'] : [])];
  if (!mime || !okTypes.includes(mime)) throw bad(kind === 'document' ? 'الملف يجب أن يكون صورة أو PDF' : 'الملف ليس صورة صالحة (JPG / PNG / WEBP)');
  const id = newId('f_');
  const db = ctx.env.DB;
  const storage = ctx.env.FILES ? 'r2' : 'd1';
  const now = nowISO();
  const key = storage === 'r2' ? objectKey(kind, id, mime, now) : null;
  const hash = await sha256hex(bytes);
  if (storage === 'r2') {
    await ctx.env.FILES.put(key, bytes, {
      httpMetadata: { contentType: mime },
      customMetadata: { file_id: id, kind, uploaded_by: ctx.user?.id || '' },
      sha256: hash,
    });
  }
  const stmts = [db.prepare('INSERT INTO files (id, kind, mime, size, storage, storage_key, sha256, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(id, kind, mime, bytes.length, storage, key, hash, ctx.user?.id ?? null, now)];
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

/** Checks that freshly uploaded files belong to this user, have the right kind and are not used yet. Returns them in order. */
export async function claimFiles(ctx, ids, kinds) {
  const list = [...new Set((ids || []).map(String))]; if (!list.length) return [];
  if (list.length > 20) throw bad('الحد الأقصى 20 ملفاً في المرة الواحدة');
  const { results } = await ctx.env.DB.prepare('SELECT * FROM files WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(list)).all();
  return list.map((id) => {
    const f = results.find((x) => x.id === id);
    if (!f || !kinds.includes(f.kind) || f.created_by !== ctx.user.id) throw bad('الملف المرفق غير صالح، أعد رفعه');
    if (f.attached) throw new HttpError(409, 'هذا الملف مستخدم مسبقاً', 'duplicate');
    return f;
  });
}
/** Statements that link uploaded files to a record. photos: [{file_id, label}] */
export function attachStmts(ctx, photos, { entity, entityId, salonId }) {
  return photos.flatMap((p) => [
    ctx.env.DB.prepare('INSERT INTO attachments (id, file_id, entity, entity_id, salon_id, label, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(newId('at_'), p.file_id, entity, entityId, salonId, p.label, ctx.user.id, nowISO()),
    ctx.env.DB.prepare('UPDATE files SET attached = 1 WHERE id = ?').bind(p.file_id),
  ]);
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

/** Removes uploads that were never attached to any record (cancelled forms, failed saves). */
export async function cleanupOrphans(ctx, olderThanHours = 24) {
  const cutoff = new Date(Date.now() - olderThanHours * 3600e3).toISOString();
  const { results } = await ctx.env.DB.prepare('SELECT * FROM files WHERE attached = 0 AND created_at < ? LIMIT 100').bind(cutoff).all();
  for (const f of results) { try { await deleteFile(ctx, f); } catch { /* retry next run */ } }
  return results.length;
}

