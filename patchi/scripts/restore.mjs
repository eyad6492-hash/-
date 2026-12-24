// Turns a backup (JSON or JSON.gz, from «الإعدادات» or the private bucket) into an SQL file for an EMPTY database.
//   node scripts/restore.mjs patchi-backup-2026-12-17.json.gz restore.sql
//   npx wrangler d1 execute <new-database> --remote --file restore.sql
// Restore into a new database that only has the migrations applied, check it, then point wrangler.jsonc at it.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error('Usage: node scripts/restore.mjs <backup.json[.gz]> <restore.sql>'); process.exit(1); }
const raw = readFileSync(input); const d = JSON.parse((raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8'));
if (d.app !== 'patchi-hair-crm') { console.error('This file is not a Patchi Hair backup'); process.exit(1); }

const val = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const out = ['PRAGMA defer_foreign_keys = on;'];
// rows created by the migrations (roles, counters) are replaced by the ones in the backup
for (const t of ['role_permissions', 'roles', 'counters']) out.push(`DELETE FROM "${t}";`);
let rows = 0;
for (const [table, list] of Object.entries(d.tables)) {
  for (const r of list) {
    const cols = Object.keys(r); let sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map((c) => val(r[c])).join(',')});`;
    if (Buffer.byteLength(sql) > 95000) throw new Error(`Row too large in ${table}`);
    out.push(sql); rows++;
  }
}
writeFileSync(output, out.join('\n') + '\n'); console.log(`${rows} rows from ${Object.keys(d.tables).length} tables → ${output}`);
