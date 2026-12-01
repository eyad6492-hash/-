// v2.1 — «التقارير والإيصالات الصادرة»: a permanent per-client archive of every PDF issued from the app.
// PDFs live in D1 (chunked), are served only to signed-in users with the right permission, and can be
// shared through an expiring link that opens that one file only.
import { bad, forbidden, json, newId, notFound, nowISO, numOrNull, oneOf, readJson, str, dateOrNull, HttpError } from '../lib/util.js';
import { log, need, can } from '../lib/context.js';
import { randomToken, sha256hex, unb64 } from '../lib/crypto.js';
import { FILE_KINDS } from '../../public/js/shared.js';

const CHUNK = 900 * 1024;              // base64 chars per row (D1 row limit is ~2 MB)
const MAX_BYTES = 6 * 1024 * 1024;     // 6 MB per PDF
// who may see / issue which kind of file
const permFor = (category) => (category === 'receipt' ? 'payments.view' : category === 'quote' ? 'quotes.view' : 'reports.view');
const visible = (ctx) => Object.keys(FILE_KINDS).filter((k) => can(ctx, permFor(k)));
const META = 'id, client_id, category, title, filename, source_type, source_id, period_from, period_to, amount, pay_date, next_due, ref_no, size, share_expires_at, created_by_name, created_at';

async function getFile(ctx, id) {
  const f = await ctx.env.DB.prepare(`SELECT ${META} FROM issued_files WHERE id = ?`).bind(id).first();
  if (!f) throw notFound('الملف غير موجود');
  if (!can(ctx, permFor(f.category))) throw forbidden();
  return f;
}
async function readPdf(db, id) {
  const { results } = await db.prepare('SELECT data FROM issued_file_chunks WHERE file_id = ? ORDER BY idx').bind(id).all();
  return unb64(results.map((r) => r.data).join(''));
}
const pdfResponse = (bin, filename, disposition = 'inline') => new Response(bin, {
  headers: {
    'content-type': 'application/pdf', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
    'content-disposition': `${disposition}; filename="file.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  },
});
const shareState = (f) => (f.share_expires_at && f.share_expires_at > nowISO() ? { share_active: true, share_expires_at: f.share_expires_at } : { share_active: false, share_expires_at: null });
const pub = (f) => { const { share_expires_at: _x, ...rest } = f; return { ...rest, ...shareState(f) }; };

export async function listClientFiles(ctx, clientId) {
  const kinds = visible(ctx);
  if (!kinds.length) return [];
  const { results } = await ctx.env.DB.prepare(`SELECT ${META} FROM issued_files WHERE client_id = ? AND category IN (${kinds.map(() => '?').join(',')}) ORDER BY created_at DESC`).bind(clientId, ...kinds).all();
  return results.map(pub);
}

export const fileRoutes = {
  'GET /api/clients/:id/files': async (ctx) => json({ items: await listClientFiles(ctx, ctx.params.id) }),

  // Save an issued PDF into the client's archive. Same source + same content → the existing copy is returned.
  'POST /api/clients/:id/files': async (ctx) => {
    const c = await ctx.env.DB.prepare('SELECT id, name FROM clients WHERE id = ?').bind(ctx.params.id).first();
    if (!c) throw notFound('العميل غير موجود');
    const b = await readJson(ctx.req);
    const category = oneOf(b.category, Object.keys(FILE_KINDS), 'other');
    need(ctx, permFor(category));
    const data = String(b.data || '');
    if (!/^[A-Za-z0-9+/]+=*$/.test(data)) throw bad('ملف غير صالح');
    const bin = unb64(data.slice(0, 64));
    if (String.fromCharCode(...bin.slice(0, 5)) !== '%PDF-') throw bad('الملف ليس PDF');
    const size = Math.floor(data.length * 3 / 4);
    if (size > MAX_BYTES) throw new HttpError(413, 'حجم الملف كبير جدًا (الحد 6MB)');
    const source_type = oneOf(b.source_type, ['payment', 'report', 'quote'], null);
    const source_id = str(b.source_id, 60), fingerprint = str(b.fingerprint, 128);
    if (source_type && source_id && fingerprint) {
      const dup = await ctx.env.DB.prepare(`SELECT ${META} FROM issued_files WHERE client_id = ? AND source_type = ? AND source_id = ? AND fingerprint = ?`).bind(c.id, source_type, source_id, fingerprint).first();
      if (dup) return json({ file: pub(dup), existing: true });
    }
    const row = {
      id: newId('f_'), client_id: c.id, category, title: str(b.title, 200) || FILE_KINDS[category], filename: (str(b.filename, 180) || 'file.pdf').replace(/[\\/:*?"<>|\r\n]+/g, ' '),
      source_type, source_id, fingerprint, period_from: dateOrNull(b.period_from), period_to: dateOrNull(b.period_to), amount: numOrNull(b.amount),
      pay_date: dateOrNull(b.pay_date), next_due: dateOrNull(b.next_due), ref_no: str(b.ref_no, 40), size, chunks: Math.ceil(data.length / CHUNK),
      created_by: ctx.user.id, created_by_name: ctx.user.display_name, created_at: nowISO(),
    };
    const cols = Object.keys(row);
    const stmts = [ctx.env.DB.prepare(`INSERT INTO issued_files (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...cols.map((k) => row[k]))];
    for (let i = 0; i < row.chunks; i++) stmts.push(ctx.env.DB.prepare('INSERT INTO issued_file_chunks (file_id, idx, data) VALUES (?,?,?)').bind(row.id, i, data.slice(i * CHUNK, (i + 1) * CHUNK)));
    await ctx.env.DB.batch(stmts);
    await log(ctx, 'حفظ ملف صادر', { entity: 'file', entity_id: row.id, client_id: c.id, details: `${FILE_KINDS[category]} — ${row.title}` });
    const { fingerprint: _f, ...out } = row;
    return json({ file: pub({ ...out, share_expires_at: null }) });
  },

  'GET /api/files/:id/pdf': async (ctx) => {
    const f = await getFile(ctx, ctx.params.id);
    const dl = new URL(ctx.req.url).searchParams.get('dl') === '1';
    return pdfResponse(await readPdf(ctx.env.DB, f.id), f.filename, dl ? 'attachment' : 'inline');
  },

  // Expiring public link for ONE file. The token is shown once; only its hash is stored.
  'POST /api/files/:id/share': async (ctx) => {
    const f = await getFile(ctx, ctx.params.id);
    const b = await readJson(ctx.req).catch(() => ({}));
    const days = [1, 7, 30].includes(Number(b?.days)) ? Number(b.days) : 7;
    const token = randomToken(24);
    const exp = new Date(Date.now() + days * 864e5).toISOString();
    await ctx.env.DB.prepare('UPDATE issued_files SET share_hash = ?, share_expires_at = ? WHERE id = ?').bind(await sha256hex(token), exp, f.id).run();
    await log(ctx, 'إنشاء رابط مشاركة ملف', { entity: 'file', entity_id: f.id, client_id: f.client_id, details: `${f.title} — صالح ${days} يوم` });
    return json({ url: `${new URL(ctx.req.url).origin}/f/${token}`, expires_at: exp });
  },
  'DELETE /api/files/:id/share': async (ctx) => {
    const f = await getFile(ctx, ctx.params.id);
    await ctx.env.DB.prepare('UPDATE issued_files SET share_hash = NULL, share_expires_at = NULL WHERE id = ?').bind(f.id).run();
    await log(ctx, 'إيقاف رابط مشاركة ملف', { entity: 'file', entity_id: f.id, client_id: f.client_id, details: f.title });
    return json({ ok: true });
  },
  // Archived copies are permanent; only the owner can remove one issued by mistake.
  'DELETE /api/files/:id': async (ctx) => {
    if (ctx.user.role !== 'owner') throw forbidden('حذف الملفات الصادرة متاح للمالك فقط');
    const f = await getFile(ctx, ctx.params.id);
    await ctx.env.DB.batch([ctx.env.DB.prepare('DELETE FROM issued_file_chunks WHERE file_id = ?').bind(f.id), ctx.env.DB.prepare('DELETE FROM issued_files WHERE id = ?').bind(f.id)]);
    await log(ctx, 'حذف ملف صادر', { entity: 'file', entity_id: f.id, client_id: f.client_id, details: `${f.title} — ${f.created_at}` });
    return json({ ok: true });
  },
};

/** Public share link: /f/<token> → that PDF only, while the link is valid. */
export async function servePublicFile(req, env) {
  const token = new URL(req.url).pathname.slice(3);
  const notAvail = () => new Response('هذا الرابط غير صالح أو انتهت صلاحيته.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token) || !env.DB) return notAvail();
  const f = await env.DB.prepare('SELECT id, filename, share_expires_at FROM issued_files WHERE share_hash = ?').bind(await sha256hex(token)).first();
  if (!f || !f.share_expires_at || f.share_expires_at <= nowISO()) return notAvail();
  const res = pdfResponse(await readPdf(env.DB, f.id), f.filename);
  res.headers.set('x-robots-tag', 'noindex, nofollow');
  return res;
}
