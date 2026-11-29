// Possible-duplicate detection for invoice photos. Never blocks on its own: the barber is warned and decides.
// Barbers only learn that a match exists — never another barber's invoice details.

const hamming = (a, b) => {
  if (!a || !b || a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i += 8) {
    let x = parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16);
    while (x) { d += x & 1; x >>>= 1; }
  }
  return d;
};

/**
 * @param f the uploaded photo's file row; scan = normalised OCR data (or null)
 * Same price twice in a row is normal in a barbershop, so amount alone is never treated as a duplicate.
 * @returns [{reason, strength: 'strong'|'weak', invoice_id, number, same_barber}]
 */
export async function findDuplicates(ctx, { f, scan = null, userId, excludeInvoiceId = null }) {
  const db = ctx.env.DB, out = [], seen = new Set();
  const add = (rows, reason, strength) => {
    for (const r of rows) {
      if (!r.id || r.id === excludeInvoiceId || seen.has(r.id + reason)) continue;
      seen.add(r.id + reason);
      out.push({ reason, strength, invoice_id: r.id, number: r.number, same_barber: r.user_id === userId, status: r.status });
    }
  };
  const sinceIso = new Date(ctx.nowMs - 120 * 864e5).toISOString();
  // 1) exactly the same image bytes
  if (f?.sha256) {
    add((await db.prepare(`SELECT i.id, i.number, i.user_id, i.status FROM files x JOIN invoice_images ii ON ii.file_id = x.id JOIN invoices i ON i.id = ii.invoice_id
      WHERE x.sha256 = ? AND x.id != ? LIMIT 5`).bind(f.sha256, f.id).all()).results, 'نفس صورة فاتورة مسجلة مسبقاً', 'strong');
  }
  // 2) visually the same photo (perceptual hash)
  if (f?.phash) {
    const { results } = await db.prepare(`SELECT x.phash, i.id, i.number, i.user_id, i.status FROM files x JOIN invoice_images ii ON ii.file_id = x.id JOIN invoices i ON i.id = ii.invoice_id
      WHERE x.kind = 'invoice' AND x.phash IS NOT NULL AND x.id != ? AND x.created_at > ? ORDER BY x.created_at DESC LIMIT 3000`).bind(f.id, sinceIso).all();
    add(results.filter((r) => hamming(r.phash, f.phash) <= 5), 'صورة مطابقة تقريباً لفاتورة مسجلة', 'strong');
  }
  if (scan) {
    // 3) same printed invoice number
    if (scan.receipt_number && scan.receipt_number.replace(/\D/g, '').length >= 3) {
      add((await db.prepare(`SELECT i.id, i.number, i.user_id, i.status FROM invoice_scans s JOIN invoices i ON i.id = s.invoice_id WHERE s.receipt_number = ? LIMIT 5`).bind(scan.receipt_number).all()).results,
        `رقم الفاتورة المطبوع (${scan.receipt_number}) مسجل مسبقاً`, 'strong');
    }
    // 4) same printed total + date + time
    if (scan.total && scan.receipt_date && scan.receipt_time) {
      add((await db.prepare(`SELECT i.id, i.number, i.user_id, i.status FROM invoice_scans s JOIN invoices i ON i.id = s.invoice_id WHERE s.total = ? AND s.receipt_date = ? AND s.receipt_time = ? LIMIT 5`)
        .bind(scan.total, scan.receipt_date, scan.receipt_time).all()).results, 'نفس المبلغ والتاريخ والوقت المطبوع على فاتورة مسجلة', 'strong');
    }
  }
  return out;
}

/** What a barber may see about a match (no other barber's details). */
export const publicDup = (d, isManager) => (isManager || d.same_barber
  ? { reason: d.reason, strength: d.strength, invoice_id: d.invoice_id, number: d.number }
  : { reason: d.reason + ' (لدى موظف آخر)', strength: d.strength });
