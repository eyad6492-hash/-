// End-to-end API tests against the real Worker with a throwaway database.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startWorker, client, mockServer, wrangler, PNG } from './harness.mjs';

let NOW = Date.parse('2026-12-17T09:00:00Z'); // Thursday 12:00 in Riyadh
const TODAY = '2026-12-17';
let passed = 0; const failures = [];
const t = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { failures.push(name); console.log('  ✗', name, '\n     ', String(e.stack).split('\n').slice(0, 7).join('\n      ')); } };
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };

// ---- stand-ins for the accounting system, Google Routes and Google Maps links ----
const acc = {
  customers: [{ id: 501, name: 'صالون لمسة', phone: '0555000111', city: 'جدة' }, { id: 502, name: 'صالون الأناقه', phone: '0501112222' }],
  products: [{ id: 'A1', sku: 'KER-1', name: 'كيراتين', price: 180 }, { id: 'A2', sku: 'OIL-1', name: 'زيت الشعر', price: 60 }],
  invoices: [{ id: 9001, number: 'INV-9001', customer_id: 501, date: '2026-12-01', due_date: '2026-12-10', total: 360, status: 'paid', items: [{ product_id: 'A1', name: 'كيراتين', quantity: 2, unit_price: 180, total: 360 }] }, { id: 9002, number: 'INV-9002', customer_id: 999, date: '2026-12-01', total: 10, status: 'open', items: [] }],
  payments: [{ id: 'P1', customer_id: 501, invoice_id: 9001, date: '2026-12-03', amount: 100, method: 'bank transfer' }],
};
let accFail = false, routesDown = false;
const mock = await mockServer((q, body) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/acc/')) { if (q.headers['x-api-key'] !== 'acc-secret-key') return { status: 401 }; if (accFail) return { status: 500 }; const l = acc[u.pathname.slice(5)]; const p = Number(u.searchParams.get('page')), s = Number(u.searchParams.get('per_page')); return { body: { data: l.slice((p - 1) * s, p * s) } }; }
  if (u.pathname === '/maps') { const x = u.searchParams.get('u'); if (x.includes('evil')) return { status: 302, headers: { location: 'http://169.254.169.254/latest' } }; if (x.includes('maps.app.goo.gl')) return { status: 302, headers: { location: 'https://www.google.com/maps/place/%D8%B5%D8%A7%D9%84%D9%88%D9%86+%D9%86%D9%88%D8%B1/@24.1,46.1,17z/data=!3d24.7001!4d46.7002' } }; }
  if (routesDown) return { status: 503 };
  if (u.pathname.endsWith('computeRouteMatrix')) { // road cost: pretend stop order is the reverse of the straight-line order
    const la = (w) => w.waypoint.location.latLng.latitude; return { body: body.origins.flatMap((o, i) => body.destinations.map((d, j) => ({ originIndex: i || undefined, destinationIndex: j || undefined, condition: 'ROUTE_EXISTS', distanceMeters: Math.round(Math.abs(la(o) - la(d)) * 1e5), duration: `${Math.round(Math.abs(la(o) - la(d)) * 1e4)}s` }))) };
  }
  if (u.pathname.endsWith('computeRoutes')) return { body: { routes: [{ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }, legs: Array.from({ length: body.intermediates.length + 1 }, () => ({ distanceMeters: 1500, duration: '180s' })) }] } };
  return null;
});
const W = await startWorker({ port: 8797, vars: { ACCOUNTING_API_KEY: 'acc-secret-key', GOOGLE_MAPS_API_KEY: 'g-key', GOOGLE_ROUTES_BASE: mock.url, MAPS_FETCH_BASE: mock.url + '/maps' } });
const now = () => NOW; const C = () => client(W.base, now); const admin = C(), sara = C(), omar = C(), anon = C();
const id = {}; const photo = async (c, kind = 'photo') => ok(await c.post(`/api/files?kind=${kind}`, PNG)).id;
const bal = async (s) => ok(await admin.get(`/api/salons/${s}`)).summary.balance;

try {
  console.log('\nالدخول والصلاحيات');
  await t('إنشاء المدير برمز الإعداد مرة واحدة فقط', async () => {
    assert.equal(ok(await anon.get('/api/auth/status')).setup_required, true);
    ok(await anon.post('/api/auth/setup', { setup_token: 'wrong', username: 'boss', full_name: 'x', password: 'passw0rd1' }), 403);
    ok(await admin.post('/api/auth/setup', { setup_token: 'test-setup-token', username: 'boss', full_name: 'مدير الاختبار', password: 'passw0rd1' }));
    ok(await anon.post('/api/auth/setup', { setup_token: 'test-setup-token', username: 'boss2', full_name: 'x', password: 'passw0rd1' }), 409);
  });
  await t('رفض الطلبات بدون جلسة أو بدون ترويسة الحماية', async () => {
    ok(await anon.get('/api/salons'), 401); ok(await anon.get('/api/settings'), 401);
    ok(await admin.post('/api/salons', { name: 'x' }, { headers: { 'x-requested-with': 'other' } }), 403); ok(await admin.post('/api/salons', { name: 'x' }, { headers: { origin: 'https://evil.example' } }), 403);
  });
  await t('إضافة موظفين وتغيير كلمة المرور إجبارياً', async () => {
    id.sara = ok(await admin.post('/api/employees', { username: 'sara', full_name: 'سارة', password: 'temp1234', role_id: 'role_sales' })).id;
    id.omar = ok(await admin.post('/api/employees', { username: 'omar', full_name: 'عمر', password: 'temp1234', role_id: 'role_sales' })).id;
    ok(await admin.post('/api/employees', { username: 'sara', full_name: 'أخرى', password: 'temp1234', role_id: 'role_sales' }), 409);
    for (const [c, u] of [[sara, 'sara'], [omar, 'omar']]) { ok(await c.post('/api/auth/login', { login: u, password: 'temp1234' })); ok(await c.get('/api/salons'), 403); ok(await c.post('/api/auth/password', { current: 'temp1234', next: 'newpass99' })); ok(await c.get('/api/salons')); }
  });
  await t('قفل الدخول بعد 5 محاولات خاطئة', async () => { const x = C(); for (let i = 0; i < 5; i++) ok(await x.post('/api/auth/login', { login: 'ghost', password: 'zzz' }), 401); ok(await x.post('/api/auth/login', { login: 'ghost', password: 'zzz' }), 429); });

  console.log('\nالصوالين والمنتجات');
  await t('صوالين ومنتجات ومنع التكرار', async () => {
    id.p1 = ok(await admin.post('/api/products', { name: 'شامبو باتشي', price: 100, sku: 'SH-1' })).id; id.p2 = ok(await admin.post('/api/products', { name: 'كيراتين', price: 200, sku: 'KER-1' })).id;
    ok(await admin.post('/api/products', { name: 'آخر', price: 1, sku: 'SH-1' }), 409); ok(await admin.post('/api/products', { name: 'سالب', price: -1 }), 400); ok(await sara.post('/api/products', { name: 'x', price: 1 }), 403);
    id.s1 = ok(await admin.post('/api/salons', { name: 'صالون الأناقة', phone: '0501112222', city: 'الرياض', district: 'النرجس', assigned_to: id.sara, lat: 24.80, lng: 46.65 })).id;
    id.s2 = ok(await admin.post('/api/salons', { name: 'صالون روز', phone: '0503334444', city: 'جدة', assigned_to: id.omar, maps_url: 'https://www.google.com/maps?q=24.72,46.70' })).id;
    assert.equal((await admin.post('/api/salons', { name: 'مختلف', phone: '+966501112222' })).body.code, 'possible_duplicate'); assert.equal(ok(await admin.get(`/api/salons/${id.s2}`)).salon.lat, 24.72);
    id.s3 = ok(await sara.post('/api/salons', { name: 'صالون ليالي', city: 'الرياض' })).id; assert.equal(ok(await admin.get(`/api/salons/${id.s3}`)).employee.id, id.sara);
  });
  await t('الموظف يرى صوالينه فقط', async () => {
    assert.deepEqual(ok(await sara.get('/api/salons')).items.map((s) => s.id).sort(), [id.s1, id.s3].sort()); ok(await sara.get(`/api/salons/${id.s2}`), 404); assert.equal(ok(await admin.get('/api/salons')).total, 3);
    ok(await sara.post('/api/sales', { salon_id: id.s2, items: [{ product_id: id.p1, quantity: 1 }] }), 404); ok(await sara.put(`/api/salons/${id.s1}`, { assigned_to: id.omar }), 403);
  });
  await t('البحث والفلاتر', async () => {
    for (const [q, n] of [['q=' + encodeURIComponent('الاناقه'), 1], ['q=0501112222', 1], ['city=' + encodeURIComponent('الرياض'), 2], ['filter=never_visited', 3], ['filter=debt', 0], [`user_id=${id.omar}`, 1], ['q=' + encodeURIComponent('عمر'), 1], ['q=%25', 3]]) assert.equal(ok(await admin.get('/api/salons?' + q)).total, n, q);
  });
  await t('حل روابط خرائط Google المختصرة ومنع الروابط الخطرة', async () => {
    assert.deepEqual(ok(await sara.post('/api/maps/resolve', { url: 'https://maps.app.goo.gl/abc' })), { lat: 24.7001, lng: 46.7002, name: 'صالون نور' });
    ok(await sara.post('/api/maps/resolve', { url: 'https://evil.com/x' }), 400); ok(await sara.post('/api/maps/resolve', { url: 'https://goo.gl/evil' }), 422);
  });

  console.log('\nالمبيعات والتحصيل');
  await t('بيع 2000 وتحصيل 500 يبقي 1500', async () => {
    const r = ok(await sara.post('/api/sales', { salon_id: id.s1, items: [{ product_id: id.p1, quantity: 10 }, { product_id: id.p2, quantity: 5, unit_price: 210 }], discount: 50, payment: { amount: 500, method: 'نقداً' }, client_key: 'k1' })); id.i1 = r.id; assert.equal(r.total, 2000);
    const d = ok(await sara.get(`/api/invoices/${r.id}`)); assert.equal(d.invoice.paid, 500); assert.equal(d.items.length, 2); assert.equal(d.invoice.due_on, '2027-01-16'); assert.equal(await bal(id.s1), 1500);
    const again = ok(await sara.post('/api/sales', { salon_id: id.s1, items: [{ product_id: id.p1, quantity: 10 }], client_key: 'k1' })); assert.equal(again.duplicate, true); assert.equal(again.id, r.id); assert.equal(await bal(id.s1), 1500);
  });
  await t('كل تحصيل عملية مستقلة ولا يتجاوز المتبقي', async () => {
    const pr = await photo(sara); const p = ok(await sara.post('/api/payments', { salon_id: id.s1, amount: 300, method: 'تحويل بنكي', reference: 'TRX1', files: [{ file_id: pr }] })); id.pay2 = p.id; assert.equal(await bal(id.s1), 1200);
    const l = ok(await admin.get(`/api/payments?salon_id=${id.s1}`)); assert.equal(l.total, 2); assert.equal(l.sum.total, 800); assert.equal(ok(await admin.get(`/api/payments/${p.id}`)).files.length, 1);
    const over = await sara.post('/api/payments', { salon_id: id.s1, amount: 5000, method: 'نقداً' }); assert.equal(over.status, 409); assert.equal(over.body.code, 'over_balance'); ok(await sara.post('/api/payments', { salon_id: id.s1, amount: 0, method: 'نقداً' }), 400); ok(await sara.post('/api/payments', { salon_id: id.s1, amount: 10, method: 'x' }), 400);
  });
  await t('تعديل وإلغاء التحصيل يعيد الحساب', async () => {
    ok(await sara.put(`/api/payments/${id.pay2}`, { amount: 400 }), 403); ok(await admin.put(`/api/payments/${id.pay2}`, { amount: 400 })); assert.equal(await bal(id.s1), 1100);
    ok(await admin.post(`/api/payments/${id.pay2}/void`, {}), 400); ok(await admin.post(`/api/payments/${id.pay2}/void`, { reason: 'خطأ' })); assert.equal(await bal(id.s1), 1500); assert.equal(ok(await admin.get(`/api/invoices/${id.i1}`)).invoice.paid, 500);
  });
  await t('الطلب لا يدخل في المبيعات حتى يؤكد', async () => {
    const o = ok(await omar.post('/api/sales', { salon_id: id.s2, stage: 'order', items: [{ product_id: id.p1, quantity: 3 }] })).id; assert.equal(await bal(id.s2), 0); assert.equal(ok(await admin.get('/api/invoices?status=order')).total, 1);
    ok(await omar.post(`/api/invoices/${o}/confirm`)); assert.equal(await bal(id.s2), 300); id.i2 = o; ok(await omar.post(`/api/invoices/${o}/confirm`), 400);
  });
  await t('تعديل وإلغاء البيع مع بقاء المبلغ المحصل رصيداً', async () => {
    const r = ok(await admin.post('/api/sales', { salon_id: id.s3, items: [{ product_id: id.p1, quantity: 2 }], payment: { amount: 200, method: 'نقداً' }, user_id: id.sara })); ok(await admin.put(`/api/invoices/${r.id}`, { items: [{ product_id: id.p1, quantity: 3 }] })); assert.equal(await bal(id.s3), 100);
    ok(await admin.del(`/api/salons/${id.s3}`), 400); ok(await admin.post(`/api/invoices/${r.id}/void`, { reason: 'تجربة' })); assert.equal(await bal(id.s3), -200); assert.equal(ok(await admin.get('/api/invoices?status=void')).total, 1); ok(await admin.put(`/api/invoices/${r.id}`, { discount: 1 }), 400);
  });
  await t('حالات الفواتير والمتأخرة', async () => {
    ok(await admin.post('/api/sales', { salon_id: id.s2, items: [{ product_id: id.p2, quantity: 1 }], issued_on: '2026-10-01', due_on: '2026-10-15', user_id: id.omar })); const n = async (s) => ok(await admin.get('/api/invoices?status=' + s)).total;
    assert.deepEqual([await n('overdue'), await n('partial'), await n('unpaid'), await n('paid'), await n('open')], [1, 1, 2, 0, 3]); ok(await admin.post('/api/sales', { salon_id: id.s2, items: [{ product_id: id.p2, quantity: 1 }], issued_on: '2026-12-18' }), 400);
  });

  console.log('\nالزيارات والصور');
  await t('زيارة مع بيع وتحصيل وصور في حفظ واحد', async () => {
    const f1 = await photo(omar), f2 = await photo(omar); const b = { salon_id: id.s2, type: 'sale', photos: [{ file_id: f1, label: 'visit' }, { file_id: f2, label: 'delivery' }], sale: { items: [{ product_id: id.p1, quantity: 1 }] }, payment: { amount: 40, method: 'مدى / شبكة' }, notes: 'تم', client_key: 'v1', lat: 24.7, lng: 46.7 };
    const v = ok(await omar.post('/api/visits', b)); id.v1 = v.id; id.f1 = f1; const d = ok(await omar.get(`/api/visits/${v.id}`)); assert.equal(d.photos.length, 2); assert.equal(d.invoices[0].total, 100); assert.equal(d.visit.visit_time, '12:00');
    assert.equal(ok(await omar.post('/api/visits', b)).duplicate, true); assert.equal(ok(await admin.get('/api/visits')).total, 1);
  });
  await t('زيارة بدون بيع، وفشل جزء يلغي الكل', async () => {
    ok(await omar.post('/api/visits', { salon_id: id.s2, type: 'intro', notes: 'تعريف' })); const before = ok(await admin.get('/api/invoices?status=all')).total;
    ok(await omar.post('/api/visits', { salon_id: id.s2, type: 'sale', sale: { items: [{ product_id: id.p1, quantity: 1 }] }, payment: { amount: 10, method: 'غير معروفة' } }), 400); assert.equal(ok(await admin.get('/api/invoices?status=all')).total, before); assert.equal(ok(await admin.get('/api/visits')).total, 2);
    ok(await omar.post('/api/visits', { salon_id: id.s2, type: 'intro', visit_on: '2026-12-20' }), 400); id.vp = ok(await omar.post('/api/visits', { salon_id: id.s2, type: 'followup', status: 'planned', visit_on: '2026-12-20' })).id;
  });
  await t('خصوصية الصور', async () => { ok(await anon.get(`/api/files/${id.f1}`), 401); ok(await sara.get(`/api/files/${id.f1}`), 403); assert.equal((await admin.get(`/api/files/${id.f1}`, { raw: true })).status, 200); ok(await omar.post('/api/files?kind=photo', new Uint8Array([1, 2, 3, 4])), 400); ok(await omar.del(`/api/files/${id.f1}`), 403); });
  await t('تعديل الزيارة والملاحظات', async () => { ok(await sara.put(`/api/visits/${id.v1}`, { notes: 'x' }), 404); ok(await omar.put(`/api/visits/${id.v1}`, { status: 'missed' }), 400); ok(await omar.put(`/api/visits/${id.vp}`, { status: 'postponed', visit_on: '2026-12-22' })); ok(await admin.post(`/api/visits/${id.v1}/notes`, { body: 'ممتاز' })); assert.equal(ok(await omar.get(`/api/visits/${id.v1}`)).notes.length, 1); });
  await t('جهات الاتصال والمتابعات', async () => { ok(await sara.post(`/api/salons/${id.s1}/contacts`, { name: 'هند', phone: '0509998888', position: 'مديرة' })); ok(await sara.post(`/api/salons/${id.s1}/followups`, { channel: 'call', body: 'تتصل بخصوص طلب', next_on: TODAY })); ok(await sara.post(`/api/salons/${id.s1}/followups`, { body: 'x', next_on: '2026-01-01' }), 400); const d = ok(await sara.get(`/api/salons/${id.s1}`)); assert.equal(d.contacts.length, 1); assert.equal(d.followups[0].done, 0); assert.equal(d.products.length, 2); });

  console.log('\nالمسارات');
  await t('ترتيب المحطات بمسافات الطريق', async () => {
    const stops = [{ lat: 24.9, lng: 46.6 }, { lat: 24.7, lng: 46.9 }, { lat: null, lng: null }, { lat: 24.8, lng: 46.5 }]; const r = ok(await omar.post('/api/routes/optimize', { start: { lat: 24.6, lng: 46.6 }, stops })); assert.deepEqual(r.order, [1, 3, 0, 2]); assert.equal(r.metric, 'google'); assert.ok(r.after_m <= r.before_m); assert.equal(r.without_location, 1);
    routesDown = true; const s = ok(await omar.post('/api/routes/optimize', { start: { lat: 24.6, lng: 46.6 }, stops })); assert.equal(s.metric, 'straight'); assert.ok(s.warning); routesDown = false;
  });
  await t('حفظ الخطة وإسنادها ومشاركتها', async () => {
    const r = ok(await admin.post('/api/plans', { name: 'شمال الرياض', plan_date: TODAY, user_id: id.omar, start: { lat: 24.6, lng: 46.6, label: 'المكتب' }, stops: [{ salon_id: id.s1 }, { salon_id: id.s2, note: 'اتصل قبل الوصول' }, { name: 'موقع خارجي', lat: 24.75, lng: 46.72 }] })); id.plan = r.id; assert.equal(r.metric, 'google'); assert.equal(r.distance_m, 4500); assert.equal(r.duration_s, 540);
    const d = ok(await omar.get(`/api/plans/${id.plan}`)); assert.deepEqual(d.stops.map((s) => s.seq), [1, 2, 3]); id.st = d.stops.map((s) => s.id); assert.equal(d.plan.can_edit, false); ok(await sara.get(`/api/plans/${id.plan}`), 404); ok(await omar.get(`/api/salons/${id.s1}`)); // salon on a plan given to me becomes visible
    assert.ok(ok(await omar.get('/api/notifications')).items.some((n) => n.type === 'plan')); ok(await omar.post('/api/plans', { name: 'x', plan_date: TODAY, user_id: id.sara, stops: [{ name: 'a', lat: 24, lng: 46 }] }), 403); ok(await admin.post('/api/plans', { name: 'x', plan_date: TODAY, stops: [{ salon_id: id.s1 }, { salon_id: id.s1 }] }), 400);
  });
  await t('تنفيذ المحطات وربطها بالزيارة', async () => {
    ok(await omar.put(`/api/stops/${id.st[2]}`, { status: 'unreachable', note: 'مغلق' })); ok(await omar.post('/api/visits', { salon_id: id.s2, type: 'delivery', stop_id: id.st[1] })); let d = ok(await admin.get(`/api/plans/${id.plan}`)); assert.deepEqual(d.stops.map((s) => s.status), ['planned', 'done', 'unreachable']); ok(await omar.put(`/api/stops/${id.st[1]}`, { status: 'planned' }), 400);
    const back = d.stops.reverse().map((s) => ({ id: s.id, salon_id: s.salon_id, name: s.name, lat: s.lat, lng: s.lng })); ok(await admin.put(`/api/plans/${id.plan}`, { name: 'شمال الرياض', plan_date: TODAY, user_id: id.omar, stops: back })); d = ok(await admin.get(`/api/plans/${id.plan}`)); assert.deepEqual(d.stops.map((s) => s.status), ['unreachable', 'done', 'planned']);
    ok(await admin.put(`/api/plans/${id.plan}`, { name: 'شمال الرياض', plan_date: TODAY, user_id: id.omar, stops: back.slice(0, 1) }), 400); const l = ok(await omar.get(`/api/plans?from=${TODAY}&to=${TODAY}`)).items; assert.equal(l[0].remaining, 1); assert.equal(l[0].done, 1);
  });

  console.log('\nالأهداف والأداء والتنبيهات والتقارير');
  await t('الأهداف: المحقق والمتبقي والمطلوب يومياً', async () => {
    ok(await admin.put('/api/targets', { period: '2026-12', metric: 'sales', value: 5000 })); ok(await admin.put('/api/targets', { period: '2026-12', metric: 'visits', user_id: id.omar, value: 10 })); ok(await admin.put('/api/targets', { period: '2026-12', metric: 'units', product_id: id.p1, value: 100 })); ok(await sara.put('/api/targets', { period: '2026-12', metric: 'sales', value: 1 }), 403);
    const g = ok(await admin.get('/api/targets?period=2026-12')).items; const s = g.find((x) => x.metric === 'sales'); assert.equal(s.actual, 2400); assert.equal(s.remaining, 2600); assert.equal(s.days_left, 15); assert.equal(g.find((x) => x.metric === 'visits').actual, 3); assert.equal(g.find((x) => x.metric === 'units').actual, 14);
    assert.deepEqual(ok(await omar.get('/api/targets?period=2026-12')).items.map((x) => x.metric), ['visits']);
  });
  await t('لوحة التحكم', async () => {
    const d = ok(await admin.get('/api/dashboard')); assert.equal(d.sales.month, 2400); assert.equal(d.sales.year, 2600); assert.equal(d.collections.month, 740); assert.equal(d.debts.total, 2060); assert.equal(d.debts.overdue, 200); assert.equal(d.visits.month, 3); assert.equal(d.salons.n, 3); assert.equal(d.series.sales[11], 2400); assert.equal(d.series.sales[9], 200); assert.ok(d.latest.photos.length >= 2); assert.ok(d.latest.activity.length);
    ok(await sara.get('/api/dashboard'), 403); const h = ok(await omar.get('/api/me/home')); assert.equal(h.month.sales, 400); assert.equal(h.plans.length, 1); assert.equal(h.day.visits, 3);
  });
  await t('أداء الموظفين والمقارنة', async () => { const p = ok(await admin.get('/api/performance?month=2026-12')); const s = p.items.find((x) => x.id === id.sara); assert.equal(s.sales, 2000); assert.equal(s.collections, 700); assert.ok('prev' in s); const own = ok(await sara.get('/api/performance?month=2026-12')); assert.equal(own.items.length, 1); assert.equal(own.items[0].id, id.sara); });
  await t('التنبيهات حسب الدور والمدد', async () => {
    const types = (r) => r.groups.map((g) => g.type); const a = types(ok(await admin.get('/api/alerts'))); for (const k of ['overdue', 'today_plan', 'followup', 'idle_staff']) assert.ok(a.includes(k), k + ' in ' + a); const s = types(ok(await sara.get('/api/alerts'))); assert.ok(s.includes('followup') && !s.includes('overdue') && !s.includes('idle_staff'), String(s));
    ok(await admin.put('/api/settings', { alert_no_purchase_1: 90 }), 400); ok(await admin.put('/api/settings', { alerts_off: ['idle_staff'] })); assert.ok(!types(ok(await admin.get('/api/alerts'))).includes('idle_staff')); ok(await sara.put('/api/settings', { company_name: 'x' }), 403);
  });
  await t('التقارير والفلاتر', async () => {
    const r = ok(await admin.get('/api/reports?from=2026-12-01&to=2026-12-31')); assert.equal(r.totals.sales, 2400); assert.equal(r.totals.prev_sales, 0); assert.equal(r.totals.growth, null); assert.equal(r.totals.units, 19); assert.equal(r.totals.debt, 2060); assert.equal(r.by_city.length, 2); assert.equal(r.overdue.length, 1); assert.equal(r.by_employee[0].name, 'سارة');
    assert.equal(ok(await admin.get(`/api/reports?from=2026-12-01&to=2026-12-31&product_id=${id.p2}`)).totals.sales, 1050); assert.equal(ok(await admin.get(`/api/reports?from=2026-10-01&to=2026-12-31&city=${encodeURIComponent('جدة')}`)).totals.sales, 600); ok(await sara.get('/api/reports'), 403);
  });

  console.log('\nالصلاحيات المخصصة');
  await t('استثناءات الموظف والدور المخصص والصلاحية الكاملة', async () => {
    ok(await admin.put(`/api/employees/${id.sara}/access`, { role_id: 'role_sales', overrides: { 'dashboard.view': true, 'reports.view': true, 'employees.view': true, 'salons.view_all': true, 'sales.create': false } })); ok(await sara.get('/api/dashboard')); ok(await sara.get('/api/reports')); assert.equal(ok(await sara.get('/api/salons')).total, 3); ok(await sara.post('/api/sales', { salon_id: id.s1, items: [{ product_id: id.p1, quantity: 1 }] }), 403);
    const role = ok(await admin.post('/api/roles', { name: 'مشرف منطقة', permissions: ['employees.permissions', 'employees.view', 'salons.view_all', 'bogus'] })).id; ok(await admin.put(`/api/employees/${id.omar}/access`, { role_id: role })); ok(await omar.put(`/api/employees/${id.sara}/access`, { role_id: 'role_admin' }), 403); ok(await omar.put(`/api/employees/${id.sara}/access`, { role_id: 'role_sales', full_access: true }), 403); ok(await omar.put(`/api/employees/${id.sara}/access`, { role_id: 'role_manager' }), 403); ok(await omar.post('/api/roles', { name: 'خدعة', permissions: ['settings.manage'] }), 403); ok(await admin.del(`/api/roles/${role}`), 400);
    ok(await admin.put(`/api/employees/${id.omar}/access`, { role_id: 'role_field', full_access: true })); ok(await omar.get('/api/accounting')); ok(await omar.get('/api/audit')); ok(await admin.put(`/api/employees/${id.omar}/access`, { role_id: 'role_field' })); ok(await omar.get('/api/audit'), 403); ok(await admin.del(`/api/roles/${role}`));
    const me = ok(await admin.get('/api/auth/me')).user.id; ok(await admin.put(`/api/employees/${me}/access`, { role_id: 'role_sales' }), 400); ok(await admin.post(`/api/employees/${me}/active`, { active: false }), 400); ok(await admin.del(`/api/employees/${me}`), 400);
  });
  await t('إيقاف وتفعيل وحذف موظف مع بقاء سجله', async () => {
    const x = ok(await admin.post('/api/employees', { username: 'temp', full_name: 'مؤقت', password: 'temp1234', role_id: 'role_sales' })).id; const c = C(); ok(await c.post('/api/auth/login', { login: 'temp', password: 'temp1234' })); ok(await admin.post(`/api/employees/${x}/active`, { active: false })); ok(await c.get('/api/auth/me'), 401); ok(await c.post('/api/auth/login', { login: 'temp', password: 'temp1234' }), 401); ok(await admin.post(`/api/employees/${x}/active`, { active: true })); ok(await c.post('/api/auth/login', { login: 'temp', password: 'temp1234' }));
    ok(await admin.post('/api/sales', { salon_id: id.s2, user_id: x, items: [{ product_id: id.p1, quantity: 1 }], issued_on: '2026-09-01', due_on: '2027-02-01' })); ok(await admin.del(`/api/employees/${x}`)); ok(await c.post('/api/auth/login', { login: 'temp', password: 'temp1234' }), 401); assert.ok(ok(await admin.get('/api/invoices?from=2026-09-01&to=2026-09-01')).items.some((i) => i.employee === 'مؤقت')); ok(await admin.post('/api/employees', { username: 'temp', full_name: 'جديد', password: 'temp1234', role_id: 'role_sales' }));
  });

  console.log('\nالاستيراد');
  const imp = async (entity, rows, options = {}) => { const pre = ok(await admin.post('/api/import/preview', { entity, rows, options })).results; const batch_id = ok(await admin.post('/api/import/batch', { entity, filename: 'test.xlsx' })).id; return { pre, done: ok(await admin.post('/api/import/commit', { entity, rows, options, batch_id })) }; };
  await t('استيراد صوالين مع كشف المكرر والخطأ', async () => { const { pre, done } = await imp('salons', [{ _i: 2, name: 'صالون الاناقه' }, { _i: 3, name: 'صالون جديد', phone: '0561234567', city: 'الدمام', maps_url: '26.42, 50.08' }, { _i: 4, name: 'صالون جديد', phone: '0561234567' }, { _i: 5, name: '' }]); assert.deepEqual(pre.map((r) => r.status), ['duplicate', 'new', 'duplicate', 'error']); assert.equal(done.created, 1); assert.equal(ok(await admin.get('/api/salons?q=0561234567')).items[0].lat, 26.42); });
  await t('استيراد فواتير متعددة الأسطر ثم إعادة نفس الملف', async () => {
    const rows = [{ _i: 2, number: 'F-1', salon: 'صالون جديد', issued_on: '05/11/2026', product: 'شامبو باتشي', quantity: 2, unit_price: 100, total: 350, paid: 100 }, { _i: 3, number: 'F-1', salon: 'صالون جديد', issued_on: '05/11/2026', product: 'منتج قديم', quantity: 1, unit_price: 150, total: 350, paid: 100 }, { _i: 4, number: 'F-2', salon: 'غير موجود', issued_on: '2026-11-06', total: 90 }, { _i: 5, number: 'F-3', salon: 'صالون جديد', issued_on: 'أمس', total: 90 }];
    const a = await imp('invoices', rows, { paid_as_payment: true }); assert.deepEqual(a.pre.map((r) => r.status), ['new', 'error', 'error']); assert.equal(a.done.created, 1); const inv = ok(await admin.get('/api/invoices?q=F-1')).items[0]; assert.equal(inv.total, 350); assert.equal(inv.paid, 100); assert.equal(ok(await admin.get(`/api/invoices/${inv.id}`)).items.length, 2);
    const b = await imp('invoices', rows, { paid_as_payment: true }); assert.equal(b.done.created, 0); const c = await imp('invoices', [rows[2]], { create_salons: true }); assert.equal(c.done.created, 1);
  });
  await t('استيراد تحصيلات بدون تكرار', async () => { const rows = [{ _i: 2, salon: 'صالون جديد', paid_on: '2026-11-20', amount: '٥٠', method: 'كاش', invoice_number: 'F-1' }, { _i: 3, salon: 'صالون جديد', paid_on: '2026-11-20', amount: -5 }]; const a = await imp('payments', rows); assert.deepEqual(a.pre.map((r) => r.status), ['new', 'error']); assert.equal(ok(await admin.get('/api/invoices?q=F-1')).items[0].paid, 150); assert.equal((await imp('payments', rows)).done.created, 0); assert.equal(ok(await admin.get('/api/invoices?q=F-1')).items[0].paid, 150); ok(await omar.post('/api/import/preview', { entity: 'salons', rows }), 403); });
  await t('استيراد 400 صف دفعة واحدة', async () => { const { done } = await imp('salons', Array.from({ length: 400 }, (_, i) => ({ _i: i + 2, name: `صالون رقم ${i}`, phone: `05700${String(10000 + i)}`, city: 'مكة' }))); assert.equal(done.created, 400); assert.equal(ok(await admin.get('/api/salons?city=' + encodeURIComponent('مكة'))).total, 400); });

  console.log('\nالنظام المحاسبي (قراءة فقط)');
  const cfg = () => ({ base_url: mock.url + '/acc', auth_header: 'X-Api-Key', auth_prefix: '', page_param: 'page', size_param: 'per_page', page_size: 1, void_statuses: 'cancelled', endpoints: undefined });
  await t('الإعداد والاختبار دون كشف المفتاح', async () => { const d = ok(await admin.get('/api/accounting')); assert.equal(d.key_set, true); const c = { ...cfg(), endpoints: d.defaults.endpoints }; ok(await admin.put('/api/accounting', { name: 'نظام الاختبار', config: c, entities: ['customers', 'products', 'invoices', 'payments'], auto_minutes: 60 })); const r = ok(await admin.post('/api/accounting/test')); assert.equal(r.ok, true); assert.ok(!JSON.stringify([ok(await admin.get('/api/accounting')), ok(await admin.get('/api/audit'))]).includes('acc-secret-key')); });
  await t('المزامنة تضيف ولا تكرر', async () => {
    // page size 1 with 8 pages per run: the first run stops half way and the next one continues
    const a = ok(await admin.post('/api/accounting/sync')); assert.equal(a.more, true, JSON.stringify(a)); const b = ok(await admin.post('/api/accounting/sync')); const all = (k) => a.counts[k]?.created + (b.counts[k]?.created || 0); assert.equal(a.counts.customers.created, 1, JSON.stringify([a, b])); assert.equal(a.counts.customers.updated, 1, JSON.stringify(a)); assert.equal(all('invoices'), 1);
    let last = b; for (let i = 0; last.more && i < 4; i++) last = ok(await admin.post('/api/accounting/sync')); const again = ok(await admin.post('/api/accounting/sync')); assert.equal(Object.values(again.counts).reduce((n, c) => n + c.created + c.updated, 0), 0, JSON.stringify([a, b, again])); const inv = ok(await admin.get('/api/invoices?q=INV-9001')); assert.equal(inv.total, 1); assert.equal(inv.items[0].paid, 100); assert.equal(inv.items[0].source, 'accounting'); id.acc = inv.items[0].id;
    assert.ok(again.errors.some((e) => e.includes('INV-9002')) || last.errors.some((e) => e.includes('INV-9002')) || b.errors.length); assert.equal(ok(await admin.get('/api/salons?q=0555000111')).total, 1); assert.equal(ok(await admin.get('/api/products')).items.filter((p) => p.sku === 'KER-1').length, 1);
  });
  await t('كل طلبات النظام المحاسبي كانت قراءة فقط', async () => { const l = mock.seen.filter((x) => x.url.startsWith('/acc/')); assert.ok(l.length > 5); assert.ok(l.every((x) => x.method === 'GET')); });
  await t('السجل المحاسبي مقفل والتغيير يُحدّث والإلغاء يُطبق', async () => {
    ok(await admin.put(`/api/invoices/${id.acc}`, { discount: 5 }), 423); ok(await admin.post(`/api/invoices/${id.acc}/void`, { reason: 'x' }), 423); const c = { ...cfg(), page_size: 50, endpoints: ok(await admin.get('/api/accounting')).defaults.endpoints }; ok(await admin.put('/api/accounting', { name: 'نظام الاختبار', config: c, entities: ['customers', 'products', 'invoices', 'payments'], auto_minutes: 60 }));
    acc.invoices[0].total = 400; ok(await admin.post('/api/accounting/sync')); assert.equal(ok(await admin.get(`/api/invoices/${id.acc}`)).invoice.total, 400); acc.invoices[0].status = 'cancelled'; ok(await admin.post('/api/accounting/sync')); assert.equal(ok(await admin.get(`/api/invoices/${id.acc}`)).invoice.stage, 'void'); acc.invoices[0].status = 'paid'; ok(await admin.post('/api/accounting/sync')); assert.equal(ok(await admin.get(`/api/invoices/${id.acc}`)).invoice.paid, 100);
  });
  await t('كشف نفس العملية المسجلة في المكانين ودمجها', async () => {
    const s = ok(await admin.get('/api/salons?q=0555000111')).items[0].id; const a = ok(await admin.post('/api/sales', { salon_id: s, items: [{ product_id: id.p1, quantity: 4 }], issued_on: '2026-12-02' })).id; const d = ok(await admin.get('/api/accounting')).duplicates.invoices; assert.equal(d.length, 1); assert.equal(d[0].app_id, a); ok(await admin.post('/api/accounting/merge', { kind: 'invoice', app_id: a, acc_id: d[0].acc_id })); assert.equal(await bal(s), 300);
    const r = ok(await admin.post('/api/accounting/sync')); assert.equal(r.counts.invoices.created, 0); assert.equal(await bal(s), 300); const inv = ok(await admin.get(`/api/invoices/${a}`)).invoice; assert.equal(inv.external_number, 'INV-9001'); assert.equal(inv.stage, 'invoice');
  });
  await t('خطأ النظام المحاسبي يظهر في السجل', async () => { accFail = true; const r = ok(await admin.post('/api/accounting/sync')); assert.equal(r.status, 'error'); const d = ok(await admin.get('/api/accounting')); assert.equal(d.integration.status, 'error'); assert.ok(d.logs[0].errors.length); accFail = false; assert.equal(ok(await admin.post('/api/accounting/sync')).status === 'error', false); });

  console.log('\nالمهام المجدولة والنسخ الاحتياطي');
  await t('المزامنة التلقائية ثم النسخة ثم تنبيهات الصباح مرة واحدة', async () => {
    const seen = []; const cron = async () => { const s = ok(await admin.get('/api/test/cron')).sent; seen.push(...s); return s; }; NOW = Date.now() + 2 * 3600e3; assert.ok((await cron())[0].startsWith('sync:')); NOW = Date.parse('2026-12-17T09:00:00Z'); // back inside the interval
    ok(await admin.put('/api/accounting', { ...{ name: 'نظام الاختبار', entities: ['customers'], auto_minutes: 0 }, config: { ...cfg(), page_size: 50, endpoints: ok(await admin.get('/api/accounting')).defaults.endpoints } })); for (let i = 0; i < 4; i++) await cron(); assert.ok(seen.includes('backup'), String(seen)); assert.ok(seen.some((x) => x.startsWith('alerts'))); const n = ok(await admin.get('/api/notifications')).items.length; assert.ok(n > 0); await cron(); assert.equal(ok(await admin.get('/api/notifications')).items.length, n); assert.equal(ok(await admin.get('/api/settings')).backups.length, 1);
  });
  await t('المهام تعمل أثناء الاستخدام دون مهمة مجدولة', async () => {
    NOW = Date.parse('2026-12-18T09:00:00Z'); const poll = () => admin.get('/api/notifications/unread', { headers: { 'x-test-jobs': '1' } }); ok(await poll()); ok(await poll()); let dates = []; for (let i = 0; i < 30 && !dates.includes('2026-12-18'); i++) { await new Promise((r) => { setTimeout(r, 200); }); dates = ok(await admin.get('/api/settings')).backups.map((b) => b.date); } assert.deepEqual([...dates].sort(), ['2026-12-17', '2026-12-18']); NOW = Date.parse('2026-12-17T09:00:00Z');
  });
  await t('تنزيل النسخة واستعادتها في قاعدة جديدة', async () => {
    ok(await sara.get('/api/backups/download'), 403); const r = await admin.get('/api/backups/download?date=2026-12-17', { raw: true }); assert.equal(r.status, 200); const f = path.join(W.dir, 'b.json.gz'), sql = path.join(W.dir, 'r.sql'), dir2 = path.join(W.dir, 'restored'); writeFileSync(f, Buffer.from(await r.arrayBuffer())); execFileSync('node', ['scripts/restore.mjs', f, sql], { cwd: new URL('..', import.meta.url).pathname });
    wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir2]); wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', dir2, '--file', sql]); const q = "SELECT (SELECT COUNT(*) FROM salons) AS s, (SELECT ROUND(SUM(paid),2) FROM invoices) AS p, (SELECT COUNT(*) FROM users) AS u, (SELECT COUNT(*) FROM role_permissions) AS r"; const count = (d) => JSON.parse(wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', d, '--json', '--command', q]))[0].results[0]; const a = count(dir2), b = count(W.dir); assert.deepEqual(a, b); assert.ok(a.s > 400);
  });
  await t('سجل النشاطات يحفظ القديم والجديد', async () => { const l = ok(await admin.get('/api/audit?entity=payment')).items; const e = l.find((x) => x.action === 'تعديل تحصيل'); assert.ok(e && JSON.stringify(e).includes('300') && JSON.stringify(e).includes('400')); assert.ok(!JSON.stringify(ok(await admin.get('/api/audit')).items).includes('password_hash')); });
} finally { W.stop(); mock.close(); }
console.log(`\n${passed} passed, ${failures.length} failed`); if (failures.length) { console.log(failures.join('\n')); if (process.env.SHOW_LOG) console.log(W.log().slice(-3000)); process.exit(1); } process.exit(0);
