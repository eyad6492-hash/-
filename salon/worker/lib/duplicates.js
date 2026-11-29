// Possible-duplicate detection for invoice photos. Never blocks on its own: the barber is warned and decides.
// Barbers only learn that a match exists — never another barber's invoice details.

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
  // (A perceptual-hash comparison was tried and dropped: receipts all look alike at thumbnail size, so it
  //  flagged different receipts. Re-photos of the same receipt are caught by the printed number / total+date+time.)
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
