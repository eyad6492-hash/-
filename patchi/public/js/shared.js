// Logic shared by the browser and the Worker (pure functions, no DOM / no env).

// ---------------- Permissions: the single source of truth ----------------
export const PERMISSION_GROUPS = [
  ['لوحة التحكم والتقارير', { 'dashboard.view': 'مشاهدة لوحة التحكم', 'reports.view': 'مشاهدة التقارير', 'reports.export': 'تصدير التقارير', 'targets.manage': 'إدارة الأهداف' }],
  ['الصوالين', { 'salons.view_all': 'مشاهدة جميع الصوالين', 'salons.view_own': 'مشاهدة الصوالين المخصصة له', 'salons.create': 'إضافة صالون', 'salons.edit': 'تعديل صالون', 'salons.delete': 'حذف صالون' }],
  ['المبيعات والفواتير', { 'sales.view': 'مشاهدة المبيعات', 'sales.create': 'تسجيل مبيعات', 'sales.edit': 'تعديل وإلغاء المبيعات', 'invoices.view': 'مشاهدة الفواتير' }],
  ['التحصيل والمديونيات', { 'payments.view': 'مشاهدة التحصيلات', 'payments.create': 'تسجيل التحصيل', 'payments.edit': 'تعديل وإلغاء التحصيلات', 'debts.view': 'مشاهدة المديونيات' }],
  ['الزيارات والصور', { 'visits.view': 'مشاهدة الزيارات', 'visits.create': 'تسجيل زيارة', 'visits.edit': 'تعديل زيارات الآخرين', 'photos.upload': 'رفع الصور', 'photos.view_others': 'مشاهدة صور الموظفين الآخرين' }],
  ['المسارات', { 'routes.view': 'مشاهدة وتنفيذ مساراته', 'routes.manage': 'إدارة مسارات الفريق' }],
  ['الموظفون', { 'employees.view': 'مشاهدة الموظفين وأدائهم', 'employees.create': 'إضافة موظفين', 'employees.manage': 'تعديل وإيقاف الموظفين', 'employees.permissions': 'تعديل الأدوار والصلاحيات' }],
  ['النظام', { 'products.manage': 'إدارة المنتجات', 'import.manage': 'استيراد البيانات', 'accounting.manage': 'إدارة النظام المحاسبي', 'audit.view': 'سجل النشاطات', 'settings.manage': 'إعدادات النظام والنسخ الاحتياطي' }],
];
export const PERMISSIONS = Object.assign({}, ...PERMISSION_GROUPS.map((g) => g[1]));

export const SALON_STATUS = { active: 'نشط', inactive: 'غير نشط', prospect: 'محتمل' };
export const VISIT_TYPES = { sale: 'بيع', collection: 'تحصيل', delivery: 'تسليم', followup: 'متابعة', demo: 'عرض منتجات', intro: 'زيارة تعريفية', other: 'زيارة أخرى' };
export const VISIT_STATUS = { planned: 'مخطط لها', done: 'تمت', missed: 'لم تتم', postponed: 'مؤجلة', unreachable: 'تعذر الوصول' };
export const INVOICE_STATUS = { paid: 'مدفوعة', partial: 'مدفوعة جزئياً', unpaid: 'غير مدفوعة', overdue: 'متأخرة', order: 'طلب', draft: 'مسودة في Zoho', void: 'ملغاة' };
export const PAY_METHODS = ['نقداً', 'تحويل بنكي', 'مدى / شبكة', 'STC Pay', 'شيك', 'أخرى'];
export const PHOTO_LABELS = { visit: 'صورة الزيارة', delivery: 'المنتجات بعد التسليم', shelf: 'الرف أو العرض', document: 'مستند', proof: 'إثبات الدفع', salon: 'صورة الصالون' };
export const CHANNELS = { call: 'اتصال', whatsapp: 'واتساب', note: 'ملاحظة', other: 'أخرى' };
export const TARGET_METRICS = { sales: 'المبيعات', collections: 'التحصيل', visits: 'الزيارات', new_salons: 'الصوالين الجديدة', units: 'كمية منتج' };
export const SOURCES = { app: 'الموقع', import: 'استيراد ملف', accounting: 'Zoho' };

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// ---------------- Dates (YYYY-MM-DD strings; Saudi Arabia is UTC+3 with no DST) ----------------
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseDate = (s) => new Date(s + 'T00:00:00Z');
export function addDays(s, n) { const d = parseDate(s); d.setUTCDate(d.getUTCDate() + n); return fmtDate(d); }
export const weekday = (s) => parseDate(s).getUTCDay();
export const diffDays = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 864e5);
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseDate(s).getTime()) && fmtDate(parseDate(s)) === s;
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export function localParts(ms, offsetMin) { const d = new Date(ms + offsetMin * 60e3); return { date: fmtDate(d), time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` }; }
export function addMonths(ym, n) { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; }
export function monthRange(ym) { return { from: `${ym}-01`, to: addDays(`${addMonths(ym, 1)}-01`, -1) }; }
/** Range presets. Weeks start on Saturday. */
export function periodRange(type, today) {
  const ym = today.slice(0, 7);
  if (type === 'week') { const from = addDays(today, -((weekday(today) + 1) % 7)); return { from, to: addDays(from, 6) }; }
  if (type === 'month') return monthRange(ym);
  if (type === 'last_month') return monthRange(addMonths(ym, -1));
  if (type === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  return { from: today, to: today };
}

// ---------------- Text & phone normalisation ----------------
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const latinDigits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => AR_DIGITS.indexOf(d)).replace(/[۰-۹]/g, (d) => FA_DIGITS.indexOf(d));
/** Comparable form of a name: "صالون الأناقة" and "صالون  الاناقه" give the same key. */
export function nameKey(s) {
  return latinDigits(s).toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(صالون|مشغل|salon)\s+(?=\S)/, '');
}
/** Saudi numbers become 9665XXXXXXXX; other numbers keep their digits. */
export function phoneKey(s) {
  let d = latinDigits(s).replace(/\D/g, '').replace(/^00/, '');
  if (/^05\d{8}$/.test(d)) d = '966' + d.slice(1);
  else if (/^5\d{8}$/.test(d)) d = '966' + d;
  else if (/^96605\d{8}$/.test(d)) d = '966' + d.slice(4);
  return d.length >= 7 ? d : null;
}

// ---------------- Sales maths ----------------
/** lines: [{quantity, unit_price}] → rounded totals. Prices are final (tax included). */
export function priceSale(lines, discount = 0) {
  const items = lines.map((l) => ({ ...l, line_total: round2(Number(l.quantity) * Number(l.unit_price)) }));
  const subtotal = round2(items.reduce((n, l) => n + l.line_total, 0));
  const d = round2(discount || 0);
  return { items, subtotal, discount: d, total: round2(subtotal - d) };
}
export function invoiceStatus(inv, today) {
  if (inv.stage !== 'invoice') return inv.stage === 'order' && inv.source === 'accounting' ? 'draft' : inv.stage;
  const rest = round2(inv.total - inv.paid);
  if (rest <= 0) return 'paid';
  if (inv.due_on && inv.due_on < today) return 'overdue';
  return inv.paid > 0 ? 'partial' : 'unpaid';
}
/**
 * Spreads a salon's payments over its invoices. Payments tied to an invoice go there first; everything else
 * (and any excess) settles the oldest open invoices. What is left stays as credit for the salon.
 * A Zoho payment carries its own split and is spread exactly like that. An invoice from Zoho is settled by Zoho
 * payments only, so what is left on it is always the official figure.
 */
export function allocatePayments(invoices, payments) {
  const inv = [...invoices].sort((a, b) => (a.issued_on < b.issued_on ? -1 : a.issued_on > b.issued_on ? 1 : a.number - b.number));
  const rest = new Map(inv.map((i) => [i.id, Math.round(i.total * 100)])), official = new Set(inv.filter((i) => i.source === 'accounting').map((i) => i.id));
  const pays = [...payments].sort((a, b) => (a.paid_on < b.paid_on ? -1 : a.paid_on > b.paid_on ? 1 : a.number - b.number)).map((p) => ({ ...p, left: Math.round(p.amount * 100) }));
  const out = new Map();
  const give = (p, id) => {
    const x = Math.min(p.left, rest.get(id) || 0); if (x <= 0) return;
    p.left -= x; rest.set(id, rest.get(id) - x);
    const k = p.id + '|' + id; out.set(k, { payment_id: p.id, invoice_id: id, amount: (out.get(k)?.amount || 0) + x });
  };
  for (const p of pays) for (const [id, amount] of p.split || []) { const all = p.left, x = Math.min(all, Math.round(amount * 100)); p.left = x; give(p, id); p.left += all - x; }
  const local = pays.filter((p) => !p.split);
  for (const p of local) if (p.invoice_id && rest.has(p.invoice_id) && !official.has(p.invoice_id)) give(p, p.invoice_id);
  for (const p of local) for (const i of inv) { if (!p.left) break; if (!official.has(i.id)) give(p, i.id); }
  return { allocations: [...out.values()].map((a) => ({ ...a, amount: a.amount / 100 })), credit: pays.reduce((n, p) => n + p.left, 0) / 100 };
}

/** Progress of one target. today decides how many days are left in the period. */
export function targetProgress(value, actual, period, today) {
  const { from, to } = period.length === 4 ? { from: `${period}-01-01`, to: `${period}-12-31` } : monthRange(period);
  const days_total = diffDays(from, to) + 1;
  const days_left = today > to ? 0 : today < from ? days_total : diffDays(today, to) + 1; // today still counts
  const remaining = Math.max(0, round2(value - actual));
  const elapsed = days_total - days_left;
  return {
    from, to, value, actual: round2(actual), remaining, percent: value ? Math.round((actual / value) * 1000) / 10 : 0,
    days_total, days_left, daily_needed: days_left && remaining ? round2(remaining / days_left) : 0,
    expected_percent: Math.round((elapsed / days_total) * 1000) / 10, over: actual > value ? round2(actual - value) : 0,
  };
}

// ---------------- Maps ----------------
export function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = (x) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
export const validPoint = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
/** Reads coordinates from a full Google Maps link or from "lat, lng" text. Short links must be expanded by the server first. */
export function parseMapsUrl(text) {
  let s = latinDigits(text).trim(); try { s = decodeURIComponent(s); } catch { /* keep as typed */ }
  const pats = [/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/, /[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)/, /\/(?:place|search|dir)\/(?:[^/]*\/)*?(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)/, /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/, /^(-?\d{1,2}\.\d+)\s*[,،]\s*(-?\d{1,3}\.\d+)$/];
  for (const p of pats) { const m = s.match(p); if (m) { const lat = Number(m[1]), lng = Number(m[2]); if (validPoint(lat, lng)) return { lat, lng }; } }
  return null;
}
/** Place name inside a Google Maps link, when there is one. */
export function mapsPlaceName(text) {
  const m = String(text || '').match(/\/place\/([^/@?]+)/); if (!m) return null;
  let s = m[1].replace(/\+/g, ' '); try { s = decodeURIComponent(s); } catch { /* keep */ }
  return /^-?\d/.test(s) ? null : s.trim().slice(0, 120) || null;
}
export const isMapsUrl = (u) => { try { const h = new URL(u); return h.protocol === 'https:' && (/^(www\.|maps\.)?google\.(com|com\.sa|sa|ae|com\.eg)$/.test(h.hostname) || ['maps.app.goo.gl', 'goo.gl', 'g.co'].includes(h.hostname)); } catch { return false; } };
export const mapsPoint = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
export const mapsNavigate = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
/**
 * Google Maps direction links. Google accepts 9 intermediate stops per link (3 in a phone browser without the app),
 * so long routes are split and each part starts where the previous one ended.
 */
export function googleRouteLinks(start, stops, { roundTrip = false, perLink = 10 } = {}) {
  const pts = stops.filter((s) => validPoint(s.lat, s.lng)); if (roundTrip && start && pts.length) pts.push({ ...start, back: true });
  const p = (x) => `${x.lat},${x.lng}`;
  const out = []; let from = start && validPoint(start.lat, start.lng) ? start : null;
  for (let i = 0; i < pts.length; i += perLink) {
    const part = pts.slice(i, i + perLink), dest = part[part.length - 1], way = part.slice(0, -1);
    const q = new URLSearchParams({ api: '1', ...(from ? { origin: p(from) } : {}), destination: p(dest), travelmode: 'driving' });
    if (way.length) q.set('waypoints', way.map(p).join('|'));
    out.push({ url: `https://www.google.com/maps/dir/?${q}`, from: i + 1, to: i + part.filter((x) => !x.back).length });
    from = dest;
  }
  return out;
}

// ---------------- Route ordering ----------------
/** Straight-line distance matrix in metres. */
export const straightMatrix = (pts) => pts.map((a) => pts.map((b) => Math.round(haversine(a.lat, a.lng, b.lat, b.lng))));
export function routeCost(order, m, roundTrip = false) {
  let c = 0; for (let i = 1; i < order.length; i++) c += m[order[i - 1]][order[i]];
  return roundTrip && order.length > 1 ? c + m[order[order.length - 1]][order[0]] : c;
}
/**
 * Orders the stops of a route: nearest neighbour, then 2-opt and segment moves until nothing improves.
 * m is a cost matrix (metres or seconds, may be asymmetric); index 0 is the fixed starting point.
 */
export function optimizeOrder(m, { roundTrip = false } = {}) {
  const n = m.length; if (n <= 2) return [...Array(n).keys()];
  const left = new Set([...Array(n).keys()].slice(1)); let order = [0];
  while (left.size) { const c = order[order.length - 1]; let b = null; for (const x of left) if (b === null || m[c][x] < m[c][b]) b = x; order.push(b); left.delete(b); }
  let best = routeCost(order, m, roundTrip);
  for (let pass = 0, better = true; better && pass < 30; pass++) {
    better = false;
    const attempt = (o) => { const c = routeCost(o, m, roundTrip); if (c < best - 1e-6) { best = c; order = o; better = true; return true; } return false; };
    for (let i = 1; i < n - 1; i++) for (let j = i + 1; j < n; j++) attempt([...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)]);
    for (let len = 1; len <= 3; len++) for (let i = 1; i + len <= n; i++) {
      const seg = order.slice(i, i + len), rest = [...order.slice(0, i), ...order.slice(i + len)];
      for (let k = 1; k <= rest.length; k++) if (k !== i && attempt([...rest.slice(0, k), ...seg, ...rest.slice(k)])) break;
    }
  }
  return order;
}
/** Google encoded polyline → [[lat, lng], …] */
export function decodePolyline(s) {
  const out = []; let i = 0, lat = 0, lng = 0;
  const next = () => { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32 && i < s.length); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { lat += next(); lng += next(); out.push([Math.round(lat) / 1e5, Math.round(lng) / 1e5]); }
  return out;
}

// ---------------- File import ----------------
/** Fields of each importable entity: key → [label, required, header synonyms]. */
export const IMPORT_FIELDS = {
  salons: {
    name: ['اسم الصالون', 1, ['اسم الصالون', 'الصالون', 'اسم العميل', 'العميل', 'الاسم', 'salon', 'customer', 'customer name', 'client', 'name']],
    external_id: ['رقم العميل الأصلي', 0, ['رقم العميل', 'كود العميل', 'معرف العميل', 'customer id', 'customer code', 'client id', 'id', 'code']],
    contact_name: ['اسم المسؤول', 0, ['المسؤول', 'اسم المسؤول', 'جهة الاتصال', 'contact', 'contact name']],
    phone: ['الجوال', 0, ['الجوال', 'رقم الجوال', 'الهاتف', 'رقم الهاتف', 'جوال', 'phone', 'mobile', 'phone number']],
    city: ['المدينة', 0, ['المدينة', 'city']], district: ['الحي', 0, ['الحي', 'المنطقة', 'district', 'area']],
    address: ['العنوان', 0, ['العنوان', 'address']], maps_url: ['رابط Google Maps', 0, ['رابط الموقع', 'الموقع', 'خرائط', 'google maps', 'location', 'map', 'maps']],
    lat: ['خط العرض', 0, ['خط العرض', 'lat', 'latitude']], lng: ['خط الطول', 0, ['خط الطول', 'lng', 'lon', 'longitude']],
    registered_on: ['تاريخ التسجيل', 0, ['تاريخ التسجيل', 'تاريخ الاضافة', 'created', 'created at', 'registered']],
    employee: ['الموظف المسؤول', 0, ['الموظف', 'الموظف المسؤول', 'المندوب', 'البائع', 'salesperson', 'employee', 'sales rep']], notes: ['ملاحظات', 0, ['ملاحظات', 'notes', 'note']],
  },
  products: {
    name: ['اسم المنتج', 1, ['اسم المنتج', 'المنتج', 'الصنف', 'اسم الصنف', 'product', 'product name', 'item', 'name', 'الاسم']],
    sku: ['رمز المنتج SKU', 0, ['sku', 'رمز المنتج', 'كود المنتج', 'رقم الصنف', 'الباركود', 'barcode', 'code', 'كود']], price: ['سعر البيع', 0, ['السعر', 'سعر البيع', 'price', 'selling price', 'unit price', 'سعر الوحدة']],
    external_id: ['الرقم الأصلي', 0, ['id', 'product id', 'معرف المنتج']], description: ['الوصف', 0, ['الوصف', 'description']],
  },
  invoices: {
    number: ['رقم الفاتورة', 1, ['رقم الفاتورة', 'الفاتورة', 'فاتورة', 'invoice', 'invoice number', 'invoice no', 'reference', 'رقم']],
    salon: ['الصالون', 1, ['الصالون', 'اسم الصالون', 'العميل', 'اسم العميل', 'customer', 'customer name', 'client', 'salon']],
    issued_on: ['تاريخ الفاتورة', 1, ['التاريخ', 'تاريخ الفاتورة', 'تاريخ الاصدار', 'date', 'invoice date', 'issue date']], due_on: ['تاريخ الاستحقاق', 0, ['تاريخ الاستحقاق', 'الاستحقاق', 'due date', 'due']],
    total: ['إجمالي الفاتورة', 0, ['الاجمالي', 'اجمالي الفاتورة', 'المبلغ', 'المجموع', 'total', 'amount', 'grand total', 'الاجمالي شامل الضريبة']], tax: ['الضريبة', 0, ['الضريبة', 'ضريبة القيمة المضافة', 'vat', 'tax']], discount: ['الخصم', 0, ['الخصم', 'discount']],
    paid: ['المدفوع', 0, ['المدفوع', 'المبلغ المدفوع', 'المحصل', 'paid', 'paid amount', 'amount paid']],
    product: ['المنتج', 0, ['المنتج', 'اسم المنتج', 'الصنف', 'product', 'item', 'product name', 'item name']], sku: ['رمز المنتج', 0, ['sku', 'رمز المنتج', 'كود المنتج', 'الباركود']], quantity: ['الكمية', 0, ['الكمية', 'العدد', 'quantity', 'qty']], unit_price: ['سعر الوحدة', 0, ['سعر الوحدة', 'السعر', 'unit price', 'price']],
    employee: ['الموظف', 0, ['الموظف', 'المندوب', 'البائع', 'employee', 'salesperson']], notes: ['ملاحظات', 0, ['ملاحظات', 'notes']],
  },
  payments: {
    salon: ['الصالون', 1, ['الصالون', 'اسم الصالون', 'العميل', 'اسم العميل', 'customer', 'customer name', 'client', 'salon']],
    paid_on: ['تاريخ التحصيل', 1, ['التاريخ', 'تاريخ التحصيل', 'تاريخ الدفع', 'تاريخ السداد', 'date', 'payment date']], amount: ['المبلغ', 1, ['المبلغ', 'مبلغ التحصيل', 'المدفوع', 'amount', 'paid', 'total', 'المحصل']],
    external_id: ['رقم السند الأصلي', 0, ['رقم السند', 'رقم الدفعة', 'رقم التحصيل', 'payment id', 'receipt', 'receipt number', 'payment number', 'id']], invoice_number: ['رقم الفاتورة', 0, ['رقم الفاتورة', 'الفاتورة', 'invoice', 'invoice number', 'invoice no']],
    method: ['طريقة الدفع', 0, ['طريقة الدفع', 'نوع الدفع', 'method', 'payment method']], reference: ['رقم المرجع', 0, ['المرجع', 'رقم المرجع', 'رقم العملية', 'reference', 'ref']], employee: ['الموظف', 0, ['الموظف', 'المحصل', 'المندوب', 'employee', 'collector']], notes: ['ملاحظات', 0, ['ملاحظات', 'notes']],
  },
};
export const IMPORT_LABELS = { salons: 'الصوالين والعملاء', products: 'المنتجات', invoices: 'الفواتير وتفاصيلها', payments: 'التحصيلات' };
/** Guesses which column feeds each field. → {field: columnIndex} */
export function guessMapping(entity, headers) {
  const keys = headers.map((h) => nameKey(h)); const used = new Set(), map = {};
  const fields = Object.entries(IMPORT_FIELDS[entity]);
  for (const exact of [true, false]) for (const [f, [, , syn]] of fields) {
    if (f in map) continue;
    for (const s of syn) {
      const k = nameKey(s); const i = keys.findIndex((h, x) => !used.has(x) && h && (exact ? h === k : k.length > 3 && h.includes(k)));
      if (i >= 0) { map[f] = i; used.add(i); break; }
    }
  }
  return map;
}
/** Dates from spreadsheets: ISO, D/M/Y (Saudi order), or Excel serial numbers. */
export function parseSheetDate(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = latinDigits(v).trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) return fmtDate(new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 864e5));
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); let y, mo, d;
  if (m) [, y, mo, d] = m; else { m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (!m) return undefined; [, d, mo, y] = m; }
  const iso = `${y}-${pad(mo)}-${pad(d)}`; return isDate(iso) ? iso : undefined;
}
export function parseSheetNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  let s = latinDigits(v).replace(/٫/g, '.').replace(/[٬,\s\u00a0]/g, '').replace(/(ر\.?س\.?|SAR|SR|ريال|﷼)/gi, ''); if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  return s !== '' && Number.isFinite(Number(s)) ? Number(s) : undefined;
}
