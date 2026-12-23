// Daily backup: every table as gzipped JSON in the private bucket, kept for 30 days.
// On top of it Cloudflare D1 keeps point-in-time history (Time Travel). Restoring: see README and scripts/restore.mjs.
import { nowISO } from './util.js';

const SKIP = new Set(['sessions', 'login_attempts', 'file_chunks', 'd1_migrations', 'notification_keys', 'integration_secrets']);
const KEEP_DAYS = 30;

export async function dump(env) {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all();
  const names = results.map((r) => r.name).filter((n) => !SKIP.has(n)); const res = await env.DB.batch(names.map((n) => env.DB.prepare(`SELECT * FROM "${n}"`)));
  return { app: 'patchi-hair-crm', version: 1, created_at: nowISO(), tables: Object.fromEntries(names.map((n, i) => [n, res[i].results])) };
}
const gzip = async (text) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
export async function dailyBackup(env, date) {
  if (!env.FILES) return null; const d = await dump(env); const bytes = await gzip(JSON.stringify(d)); const key = `backups/${date}.json.gz`; const rows = Object.values(d.tables).reduce((n, t) => n + t.length, 0);
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: 'application/gzip' }, customMetadata: { rows: String(rows) } });
  const old = (await listBackups(env)).slice(KEEP_DAYS); if (old.length) await env.FILES.delete(old.map((o) => o.key)); return { key, size: bytes.length, rows };
}
export async function listBackups(env) {
  if (!env.FILES) return []; const l = await env.FILES.list({ prefix: 'backups/', include: ['customMetadata'] });
  return l.objects.map((o) => ({ key: o.key, date: o.key.slice(8, 18), size: o.size, rows: Number(o.customMetadata?.rows) || null })).sort((a, b) => (a.date < b.date ? 1 : -1));
}
