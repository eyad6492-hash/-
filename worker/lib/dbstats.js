// Counts database round trips per request (reported in the Server-Timing header) without changing
// behaviour: every statement and batch is passed through to the real D1 binding unchanged.
const RAW = Symbol('raw');
function wrapStmt(stmt, stats, sql) {
  return new Proxy(stmt, {
    get(t, k) {
      if (k === RAW) return t;
      const v = t[k];
      if (typeof v !== 'function') return v;
      if (k === 'bind') return (...a) => wrapStmt(t.bind(...a), stats, sql);
      if (k === 'first' || k === 'all' || k === 'run' || k === 'raw') return (...a) => { stats.trips++; stats.trace?.push(sql.slice(0, 70)); return v.apply(t, a); };
      return v.bind(t);
    },
  });
}
export function countingDB(db, stats) {
  return new Proxy(db, {
    get(t, k) {
      const v = t[k];
      if (k === 'prepare') return (sql) => wrapStmt(t.prepare(sql), stats, sql);
      if (k === 'batch') return (list) => { stats.trips++; stats.trace?.push(`batch(${list.length})`); return t.batch(list.map((s) => s?.[RAW] || s)); };
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}
