// Pure logic: names, phones, maps links, route ordering, payment allocation, targets, import parsing.
import assert from 'node:assert/strict';
import * as S from '../public/js/shared.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('  ✓', name); };

t('مفتاح الاسم يوحّد الكتابة', () => { assert.equal(S.nameKey('صالون الأناقة'), S.nameKey('صالون  الاناقه')); assert.equal(S.nameKey('Salon Rose'), 'rose'); assert.notEqual(S.nameKey('روز'), S.nameKey('روزا')); });
t('مفتاح الجوال السعودي', () => { for (const p of ['0501234567', '+966 50 123 4567', '00966501234567', '501234567', '٠٥٠١٢٣٤٥٦٧']) assert.equal(S.phoneKey(p), '966501234567'); assert.equal(S.phoneKey('123'), null); });
t('قراءة روابط الخرائط', () => {
  assert.deepEqual(S.parseMapsUrl('https://www.google.com/maps/place/X/@24.70,46.60,17z/data=!3m1!4b1!4m5!3m4!1s0x0:0x0!8m2!3d24.7136!4d46.6753'), { lat: 24.7136, lng: 46.6753 }); // the pin wins over the camera
  assert.deepEqual(S.parseMapsUrl('https://www.google.com/maps/search/?api=1&query=24.5%2C46.5'), { lat: 24.5, lng: 46.5 });
  assert.deepEqual(S.parseMapsUrl('24.7136، 46.6753'), { lat: 24.7136, lng: 46.6753 }); assert.equal(S.parseMapsUrl('https://maps.app.goo.gl/abc'), null);
  assert.equal(S.isMapsUrl('https://maps.app.goo.gl/x'), true); for (const u of ['https://google.com.evil.com/x', 'http://169.254.169.254/', 'https://evil.com/maps.app.goo.gl', 'https://www.google.evil/maps']) assert.equal(S.isMapsUrl(u), false);
});
t('ترتيب المسار يساوي الأفضل الممكن في حالات صغيرة', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
  let exact = 0; for (let k = 0; k < 30; k++) for (const roundTrip of [false, true]) {
    const m = S.straightMatrix(Array.from({ length: 7 }, () => ({ lat: 24.5 + rnd() * 0.5, lng: 46.5 + rnd() * 0.5 }))); const o = S.optimizeOrder(m, { roundTrip }); assert.equal(o[0], 0); assert.deepEqual([...o].sort(), [0, 1, 2, 3, 4, 5, 6]);
    const best = Math.min(...perms([1, 2, 3, 4, 5, 6]).map((p) => S.routeCost([0, ...p], m, roundTrip))); const c = S.routeCost(o, m, roundTrip); assert.ok(c <= best * 1.08, `${c} vs ${best}`); if (c <= best + 1) exact++;
  } assert.ok(exact >= 54, `exact ${exact}/60`);
});
t('ترتيب 60 محطة سريع', () => { const m = S.straightMatrix(Array.from({ length: 61 }, (_, i) => ({ lat: 24 + ((i * 37) % 61) / 100, lng: 46 + ((i * 53) % 61) / 100 }))); const a = performance.now(); S.optimizeOrder(m); const ms = performance.now() - a; console.log('     ', Math.round(ms), 'ms'); assert.ok(ms < 1500); });
t('تقسيم روابط Google Maps بحد 9 محطات وسطية', () => { const st = Array.from({ length: 23 }, (_, i) => ({ lat: 24 + i / 100, lng: 46 })); const l = S.googleRouteLinks({ lat: 23.9, lng: 46 }, st); assert.equal(l.length, 3); for (const x of l) assert.ok((new URL(x.url).searchParams.get('waypoints') || '').split('|').length <= 9); assert.equal(new URL(l[1].url).searchParams.get('origin'), new URL(l[0].url).searchParams.get('destination')); assert.deepEqual(l.map((x) => [x.from, x.to]), [[1, 10], [11, 20], [21, 23]]); });
t('توزيع التحصيل: 2000 ثم 500 يبقي 1500', () => { const r = S.allocatePayments([{ id: 'a', total: 2000, issued_on: '2026-01-01', number: 1 }], [{ id: 'p', amount: 500, paid_on: '2026-01-02', number: 1 }]); assert.deepEqual(r, { allocations: [{ payment_id: 'p', invoice_id: 'a', amount: 500 }], credit: 0 }); });
t('توزيع التحصيل: المحدد أولاً ثم الأقدم ثم رصيد', () => {
  const inv = [{ id: 'new', total: 100, issued_on: '2026-02-01', number: 2 }, { id: 'old', total: 50.1, issued_on: '2026-01-01', number: 1 }]; const r = S.allocatePayments(inv, [{ id: 'x', amount: 60, paid_on: '2026-02-01', number: 1 }, { id: 'y', amount: 100, paid_on: '2026-02-02', number: 2, invoice_id: 'new' }]);
  const sum = (id) => r.allocations.filter((a) => a.invoice_id === id).reduce((z, a) => z + a.amount, 0); assert.equal(sum('new'), 100); assert.equal(S.round2(sum('old')), 50.1); assert.equal(r.credit, 9.9);
});
t('حساب الهدف', () => { const r = S.targetProgress(60000, 45000, '2026-12', '2026-12-17'); assert.equal(r.remaining, 15000); assert.equal(r.percent, 75); assert.equal(r.days_left, 15); assert.equal(r.daily_needed, 1000); assert.equal(S.targetProgress(100, 50, '2026-11', '2026-12-17').days_left, 0); });
t('حساب البيع والخصم', () => { const r = S.priceSale([{ quantity: 3, unit_price: 19.99 }, { quantity: 1, unit_price: 0.1 }], 5); assert.equal(r.subtotal, 60.07); assert.equal(r.total, 55.07); });
t('حالات الفاتورة', () => { const i = { stage: 'invoice', total: 100, paid: 0, due_on: '2026-01-10' }; assert.equal(S.invoiceStatus(i, '2026-01-10'), 'unpaid'); assert.equal(S.invoiceStatus(i, '2026-01-11'), 'overdue'); assert.equal(S.invoiceStatus({ ...i, paid: 40 }, '2026-01-01'), 'partial'); assert.equal(S.invoiceStatus({ ...i, paid: 100 }, '2026-02-01'), 'paid'); });
t('تواريخ وأرقام الجداول', () => { assert.equal(S.parseSheetDate('2026-1-5'), '2026-01-05'); assert.equal(S.parseSheetDate('25/12/2026'), '2026-12-25'); assert.equal(S.parseSheetDate('46016'), '2025-12-25'); assert.equal(S.parseSheetDate('31/02/2026'), undefined); assert.equal(S.parseSheetNumber('١٬٢٣٤٫٥ ر.س'), 1234.5); assert.equal(S.parseSheetNumber('abc'), undefined); assert.equal(S.parseSheetNumber(''), null); });
t('تخمين الأعمدة', () => { const m = S.guessMapping('invoices', ['رقم الفاتورة', 'اسم العميل', 'تاريخ الفاتورة', 'الإجمالي', 'المدفوع']); assert.deepEqual(m, { number: 0, salon: 1, issued_on: 2, total: 3, paid: 4 }); });
t('الأشهر', () => { assert.deepEqual(S.monthRange('2024-02'), { from: '2024-02-01', to: '2024-02-29' }); assert.equal(S.addMonths('2026-01', -1), '2025-12'); assert.deepEqual(S.decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]); });
console.log(`\n${n} unit tests passed`);
