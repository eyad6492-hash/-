// End-to-end API tests. Starts a throwaway local Worker + D1 (separate state dir) and
// exercises the real endpoints. Run: npm test
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const PORT = 8799, BASE = `http://localhost:${PORT}`;
const STATE = '.wrangler/test-state';
const SETUP_TOKEN = 'test-setup-token-123456';
const VAULT_KEY = Buffer.alloc(32, 7).toString('base64');

fs.rmSync(STATE, { recursive: true, force: true });
execSync(`npx wrangler d1 migrations apply DB --local --persist-to ${STATE}`, { stdio: 'ignore' });
const dev = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', STATE, '--var', 'TEST_CLOCK:1', '--var', `SETUP_TOKEN:${SETUP_TOKEN}`, '--var', `VAULT_KEY:${VAULT_KEY}`], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let devLog = ''; dev.stdout.on('data', (d) => (devLog += d)); dev.stderr.on('data', (d) => (devLog += d));

let FAKE_TODAY = null;  // simulated Saudi date (x-test-today), only honoured with TEST_CLOCK=1
function client() {
  let cookie = '';
  return async function api(method, path, body, raw = false) {
    // older tests record identical payments on purpose (e.g. two months paid at once): confirm them,
    // unless a test checks the duplicate question itself (confirm_duplicate: false)
    if (method === 'POST' && /\/api\/clients\/[^/]+\/payments$/.test(path) && body && body.confirm_duplicate === undefined) body = { ...body, confirm_duplicate: true };
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'mbcc', cookie, ...(FAKE_TODAY ? { 'x-test-today': FAKE_TODAY } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    if (raw) return res;
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  };
}
const ok = (r, msg) => { if (r.status >= 300) throw new Error(`${msg}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n    ', e.message); }
}

async function main() {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(BASE + '/api/auth/status'); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  const owner = client(), anon = client(), staff = client();
  const today = new Date().toISOString().slice(0, 10);
  let clientId, subId, campId, quoteId, staffId, vaultId;

  console.log('\nالمصادقة والأمان');
  await test('لا يمكن الوصول للبيانات بدون تسجيل دخول', async () => { assert.equal((await anon('GET', '/api/clients')).status, 401); });
  await test('رفض الطلبات بدون ترويسة CSRF', async () => { const r = await fetch(BASE + '/api/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }); assert.equal(r.status, 403); });
  await test('إعداد المالك يرفض رمزًا خاطئًا', async () => { assert.equal((await anon('POST', '/api/auth/setup', { setup_token: 'wrong', username: 'owner', password: 'very-strong-pass', display_name: 'المالك' })).status, 403); });
  await test('إنشاء حساب المالك', async () => { ok(await owner('POST', '/api/auth/setup', { setup_token: SETUP_TOKEN, username: 'owner', password: 'very-strong-pass', display_name: 'المالك' }), 'setup'); });
  await test('لا يمكن إنشاء مالك ثانٍ (لا تسجيل عام)', async () => { assert.equal((await anon('POST', '/api/auth/setup', { setup_token: SETUP_TOKEN, username: 'x', password: 'very-strong-pass', display_name: 'x' })).status, 409); });
  await test('تسجيل الدخول بكلمة مرور خاطئة يفشل', async () => { assert.equal((await anon('POST', '/api/auth/login', { username: 'owner', password: 'wrong-pass' })).status, 401); });
  await test('تسجيل الدخول الصحيح', async () => { const c = client(); ok(await c('POST', '/api/auth/login', { username: 'owner', password: 'very-strong-pass' }), 'login'); assert.equal((await c('GET', '/api/auth/me')).data.user.role, 'owner'); });

  console.log('\nالعملاء');
  await test('إضافة عميل مع اشتراك', async () => {
    const d = ok(await owner('POST', '/api/clients', { name: 'متجر اختبار', store_name: 'متجر', phone: '0500000000', platforms: ['TikTok'], tags: ['VIP'], subscription: { start_date: today, duration_months: 1, amount: 3000 } }), 'create');
    clientId = d.id; subId = d.subscription_id; assert.ok(clientId && subId);
  });
  await test('تعديل العميل', async () => {
    ok(await owner('PUT', `/api/clients/${clientId}`, { business_type: 'عطور', phone: '0511111111' }), 'edit');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get');
    assert.equal(d.client.phone, '0511111111'); assert.equal(d.client.business_type, 'عطور');
  });
  await test('رفض الروابط الخطرة (javascript:)', async () => { assert.equal((await owner('PUT', `/api/clients/${clientId}`, { store_url: 'javascript:alert(1)' })).status, 400); });
  await test('البحث يجد العميل', async () => { const d = ok(await owner('GET', '/api/search?q=' + encodeURIComponent('اختبار')), 's'); assert.ok(d.results.some((r) => r.id === clientId)); });

  console.log('\nالمدفوعات والمتبقي');
  await test('تسجيل دفعة جزئية وحساب المتبقي', async () => {
    ok(await owner('POST', `/api/clients/${clientId}/payments`, { amount: 1000, method: 'transfer' }), 'pay');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get');
    assert.equal(d.client.sub.paid, 1000); assert.equal(d.client.sub.remaining, 2000); assert.ok(d.client.flags.includes('partial'));
  });
  await test('دفعات متعددة حتى السداد الكامل', async () => {
    ok(await owner('POST', `/api/clients/${clientId}/payments`, { amount: 2000, method: 'cash' }), 'pay2');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get');
    assert.equal(d.client.sub.remaining, 0); assert.equal(d.client.sub.pay_status, 'paid'); assert.equal(d.payments.length, 2);
  });

  console.log('\nالتجميد وفك التجميد');
  let endBefore;
  await test('تجميد الاشتراك', async () => {
    const before = ok(await owner('GET', `/api/clients/${clientId}`), 'get'); endBefore = before.client.sub.end_date;
    const start = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
    ok(await owner('POST', `/api/clients/${clientId}/freeze`, { start_date: start, reason: 'سفر' }), 'freeze');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get');
    assert.equal(d.client.status, 'frozen'); assert.equal(d.freezes.length, 1);
  });
  await test('لا يمكن التجميد مرتين', async () => { assert.equal((await owner('POST', `/api/clients/${clientId}/freeze`, {})).status, 400); });
  await test('فك التجميد يمدد نهاية الاشتراك بمدة التجميد', async () => {
    const r = ok(await owner('POST', `/api/clients/${clientId}/unfreeze`, { end_date: today }), 'unfreeze');
    assert.equal(r.days, 10);
    const exp = new Date(Date.parse(endBefore) + 10 * 864e5).toISOString().slice(0, 10);
    assert.equal(r.end_after, exp);
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get');
    assert.equal(d.client.status, 'active'); assert.equal(d.client.sub.end_date, exp); assert.equal(d.freezes[0].actual_days, 10);
  });
  await test('تجميد متكرر يُحفظ في السجل', async () => {
    ok(await owner('POST', `/api/clients/${clientId}/freeze`, { start_date: today }), 'f2');
    ok(await owner('POST', `/api/clients/${clientId}/unfreeze`, { end_date: today }), 'u2');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get'); assert.equal(d.freezes.length, 2);
  });
  await test('تجديد الاشتراك يحفظ الاشتراك السابق', async () => {
    ok(await owner('POST', `/api/clients/${clientId}/subscriptions`, { duration_months: 3, amount: 8000 }), 'renew');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'get');
    assert.equal(d.subscriptions.length, 2); assert.equal(d.client.sub.amount, 8000); assert.equal(d.client.sub.paid, 0);
  });

  console.log('\nالحملات والمؤشرات');
  await test('إضافة حملة وحساب المؤشرات', async () => {
    campId = ok(await owner('POST', '/api/campaigns', { client_id: clientId, name: 'حملة تحويلات', platform: 'TikTok', spend: 1500, impressions: 250000, clicks: 3200, orders: 45, sales: 18000 }), 'camp').id;
    const { computeMetrics } = await import('../public/js/shared.js');
    const m = computeMetrics({ spend: 1500, impressions: 250000, clicks: 3200, orders: 45, sales: 18000 });
    assert.equal(m.roas, 12); assert.equal(m.cpa.toFixed(2), '33.33'); assert.equal(m.ctr.toFixed(2), '1.28'); assert.equal(m.cpc.toFixed(2), '0.47'); assert.equal(m.cpm, 6); assert.equal(m.aov.toFixed(2), '400.00');
    assert.equal(computeMetrics({ spend: 100 }).roas, null, 'ROAS hidden without sales');
    assert.equal(computeMetrics({ spend: 100, clicks: 0 }).cpc, null, 'no divide by zero');
  });
  await test('تسجيل أداء يومي يحدث إجماليات الحملة', async () => {
    ok(await owner('POST', `/api/campaigns/${campId}/snapshots`, { date: today, spend: 100, sales: 500 }), 'snap');
    const d = ok(await owner('GET', `/api/campaigns/${campId}`), 'g'); assert.equal(d.campaign.spend, 1600); assert.equal(d.campaign.sales, 18500); assert.equal(d.snapshots.length, 1);
  });
  await test('تعديل الحملة يُسجل التغييرات', async () => {
    ok(await owner('PUT', `/api/campaigns/${campId}`, { status: 'optimize' }), 'u');
    const d = ok(await owner('GET', `/api/campaigns/${campId}`), 'g'); assert.ok(d.history.some((h) => h.action === 'تعديل حملة'));
  });

  console.log('\nالتقارير');
  await test('إنشاء تقرير سريع ومقارنة بتقرير سابق', async () => {
    ok(await owner('POST', '/api/reports', { client_id: clientId, platform: 'TikTok', period_from: '2026-10-01', period_to: '2026-10-07', spend: 1000, sales: 5000 }), 'r1');
    const id = ok(await owner('POST', '/api/reports', { client_id: clientId, platform: 'TikTok', period_from: '2026-11-01', period_to: '2026-11-24', spend: 1500, impressions: 250000, clicks: 3200, orders: 45, sales: 18000, summary: 'جيد' }), 'r2').id;
    const d = ok(await owner('GET', `/api/reports/${id}`), 'g'); assert.equal(d.report.spend, 1500); assert.equal(d.previous.spend, 1000);
  });

  console.log('\nالمهام والمتابعة اليومية');
  await test('مهمة متكررة تنشئ التكرار التالي عند الإكمال', async () => {
    const id = ok(await owner('POST', '/api/tasks', { title: 'مراجعة أسبوعية', client_id: clientId, due_date: today, recurrence: 'weekly', priority: 'high' }), 't').id;
    const r = ok(await owner('PUT', `/api/tasks/${id}`, { status: 'done' }), 'done');
    const exp = new Date(Date.parse(today) + 7 * 864e5).toISOString().slice(0, 10);
    assert.equal(r.next_due, exp);
  });
  await test('المتابعة اليومية: العميل في قائمة اليوم ثم يختفي بعد المراجعة', async () => {
    let q = ok(await owner('GET', '/api/followups/queue'), 'q'); assert.ok(q.items.find((i) => i.id === clientId).due);
    ok(await owner('POST', '/api/followups', { client_id: clientId, rating: 'good', checklist: [{ label: 'هل الحملة تعمل؟', value: 'yes' }], notes: 'تمام', tasks: [{ title: 'رفع الميزانية' }] }), 'fu');
    q = ok(await owner('GET', '/api/followups/queue'), 'q'); assert.equal(q.items.find((i) => i.id === clientId).due, false);
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'g'); assert.ok(d.tasks.some((t) => t.title === 'رفع الميزانية'));
  });

  console.log('\nعروض الأسعار والضريبة');
  await test('حساب الخصم والضريبة', async () => {
    const d = ok(await owner('POST', '/api/quotes', { client_name: 'عميل محتمل', items: [{ name: 'إدارة TikTok', qty: 2, price: 1000 }, { name: 'محتوى', qty: 1, price: 500 }], discount: 10, discount_type: 'percent', tax_enabled: true, tax_rate: 15 }), 'q');
    quoteId = d.id;
    const q = ok(await owner('GET', `/api/quotes/${quoteId}`), 'g').quote;
    assert.equal(q.subtotal, 2500); assert.equal(q.discount_value, 250); assert.equal(q.tax_value, 337.5); assert.equal(q.total, 2587.5);
  });
  await test('إلغاء الضريبة لعرض معين', async () => {
    ok(await owner('PUT', `/api/quotes/${quoteId}`, { tax_enabled: false }), 'u');
    assert.equal(ok(await owner('GET', `/api/quotes/${quoteId}`), 'g').quote.total, 2250);
  });
  await test('تحويل عرض مقبول إلى عميل واشتراك', async () => {
    const r = ok(await owner('POST', `/api/quotes/${quoteId}/convert`, { duration_months: 1 }), 'conv');
    const d = ok(await owner('GET', `/api/clients/${r.client_id}`), 'g');
    assert.equal(d.client.name, 'عميل محتمل'); assert.equal(d.client.sub.amount, 2250);
    assert.equal(ok(await owner('GET', `/api/quotes/${quoteId}`), 'g').quote.status, 'accepted');
  });

  console.log('\nالخزنة');
  await test('الخزنة مقفلة افتراضيًا', async () => { const d = ok(await owner('GET', '/api/vault'), 'v'); assert.equal(d.locked, true); assert.equal((await owner('POST', '/api/vault', { platform: 'TikTok' })).status, 423); });
  await test('فتح الخزنة يتطلب كلمة المرور', async () => {
    assert.equal((await owner('POST', '/api/auth/vault/unlock', { password: 'nope' })).status, 401);
    ok(await owner('POST', '/api/auth/vault/unlock', { password: 'very-strong-pass' }), 'unlock');
  });
  await test('حفظ كلمة مرور مشفرة وعدم ظهورها في القائمة أو السجل', async () => {
    vaultId = ok(await owner('POST', '/api/vault', { client_id: clientId, platform: 'TikTok Ads Manager', username: 'shop', password: 'S3cret!Pass' }), 'add').id;
    const list = ok(await owner('GET', '/api/vault'), 'list');
    assert.ok(!JSON.stringify(list).includes('S3cret!Pass'));
    const r = ok(await owner('POST', `/api/vault/${vaultId}/reveal`, {}), 'reveal'); assert.equal(r.secret.password, 'S3cret!Pass');
    const log = ok(await owner('GET', '/api/activity'), 'log'); assert.ok(!JSON.stringify(log).includes('S3cret!Pass'));
    assert.ok(log.items.some((l) => l.action.includes('عرض بيانات دخول')));
    const raw = execSync(`npx wrangler d1 execute DB --local --persist-to ${STATE} --json --command "SELECT secret FROM vault_entries"`).toString();
    assert.ok(!raw.includes('S3cret') && raw.includes('v1:'), 'stored encrypted');
  });
  await test('إعادة قفل الخزنة', async () => { ok(await owner('POST', '/api/auth/vault/lock', {}), 'lock'); assert.equal((await owner('POST', `/api/vault/${vaultId}/reveal`, {})).status, 423); });

  console.log('\nالصلاحيات');
  await test('إضافة موظف متابعة بصلاحيات محدودة', async () => {
    staffId = ok(await owner('POST', '/api/users', { username: 'staff1', password: 'staff-password-1', display_name: 'موظف', role: 'followup' }), 'u').id;
    ok(await staff('POST', '/api/auth/login', { username: 'staff1', password: 'staff-password-1' }), 'login');
    assert.equal((await staff('GET', '/api/clients')).status, 200);
    assert.equal((await staff('GET', '/api/payments')).status, 403);
    assert.equal((await staff('POST', '/api/clients', { name: 'x' })).status, 403);
    assert.equal((await staff('DELETE', `/api/clients/${clientId}`)).status, 403);
    assert.equal((await staff('GET', '/api/vault')).status, 403);
    assert.equal((await staff('GET', '/api/users')).status, 403);
    const c = ok(await staff('GET', `/api/clients/${clientId}`), 'g'); assert.equal(c.client.sub.amount, null, 'money hidden'); assert.equal(c.payments, undefined);
  });
  await test('صلاحية مخصصة تُطبق فورًا', async () => {
    ok(await owner('PUT', `/api/users/${staffId}`, { role: 'custom', permissions: ['clients.view', 'payments.view'] }), 'u');
    assert.equal((await staff('GET', '/api/payments')).status, 200);
  });
  await test('تعطيل المستخدم يلغي جلساته', async () => {
    ok(await owner('PUT', `/api/users/${staffId}`, { role: 'custom', permissions: [], active: false }), 'u');
    assert.equal((await staff('GET', '/api/clients')).status, 401);
    assert.equal((await client()('POST', '/api/auth/login', { username: 'staff1', password: 'staff-password-1' })).status, 401);
  });
  await test('قفل الحساب بعد 5 محاولات خاطئة', async () => {
    const c = client();
    for (let i = 0; i < 5; i++) await c('POST', '/api/auth/login', { username: 'staff1', password: 'bad' });
    assert.equal((await c('POST', '/api/auth/login', { username: 'staff1', password: 'bad' })).status, 429);
  });

  console.log('\nالأرشيف والحذف');
  await test('أرشفة العميل تحتفظ بكل بياناته', async () => {
    ok(await owner('POST', `/api/clients/${clientId}/archive`, { reason: 'انتهى التعاقد' }), 'a');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'g');
    assert.equal(d.client.status, 'former'); assert.ok(d.payments.length >= 2 && d.campaigns.length && d.reports.length && d.subscriptions.length);
    const list = ok(await owner('GET', '/api/clients?scope=archived'), 'l'); assert.ok(list.items.some((c) => c.id === clientId));
  });
  await test('إعادة تفعيل العميل', async () => { ok(await owner('POST', `/api/clients/${clientId}/reactivate`, {}), 'r'); assert.equal(ok(await owner('GET', `/api/clients/${clientId}`), 'g').client.status, 'active'); });

  console.log('\nالنسخ الاحتياطي');
  let plainBackup, encBackup;
  await test('نسخة عادية لا تحتوي كلمات مرور', async () => {
    plainBackup = ok(await owner('POST', '/api/backup/export', {}), 'b');
    assert.equal(plainBackup.format, 'mbcc-backup'); assert.equal(plainBackup.includes_vault, false);
    const s = JSON.stringify(plainBackup); assert.ok(!s.includes('S3cret') && !s.includes('password_hash') && !s.includes('vault_entries'));
  });
  await test('نسخة مشفرة تشمل الخزنة', async () => {
    assert.equal((await owner('POST', '/api/backup/export', { include_vault: true, passphrase: 'backup-pass-123' })).status, 423);
    ok(await owner('POST', '/api/auth/vault/unlock', { password: 'very-strong-pass' }), 'unlock');
    encBackup = ok(await owner('POST', '/api/backup/export', { include_vault: true, passphrase: 'backup-pass-123' }), 'b');
    assert.equal(encBackup.encrypted, true); assert.ok(!JSON.stringify(encBackup).includes('S3cret') && !JSON.stringify(encBackup).includes('متجر اختبار'));
  });
  await test('التحقق من سلامة الملف يرفض ملفًا معدلًا', async () => {
    const tampered = JSON.parse(JSON.stringify(plainBackup)); tampered.data.clients[0].name = 'تلاعب';
    assert.equal((await owner('POST', '/api/backup/restore', { file: tampered, mode: 'merge' })).status, 400);
    assert.equal((await owner('POST', '/api/backup/inspect', { file: encBackup, passphrase: 'wrong-pass-0000' })).status, 400);
  });
  await test('استعادة (استبدال) من النسخة المشفرة بعد حذف عميل', async () => {
    ok(await owner('DELETE', `/api/clients/${clientId}`), 'del');
    assert.equal((await owner('GET', `/api/clients/${clientId}`)).status, 404);
    ok(await owner('POST', '/api/backup/restore', { file: encBackup, passphrase: 'backup-pass-123', mode: 'replace' }), 'restore');
    const d = ok(await owner('GET', `/api/clients/${clientId}`), 'g'); assert.equal(d.client.name, 'متجر اختبار'); assert.ok(d.payments.length >= 2);
    const r = ok(await owner('POST', `/api/vault/${vaultId}/reveal`, {}), 'reveal'); assert.equal(r.secret.password, 'S3cret!Pass');
  });

  console.log('\nv1.1 — مدة التعامل والاشتراك المفتوح والدفع الشهري');
  const iso = (d) => d.toISOString().slice(0, 10);
  const addD = (s0, n) => iso(new Date(Date.parse(s0) + n * 864e5));
  let openId;
  await test('حساب مدة التعامل (15 يناير 2025)', async () => {
    const { tenure } = await import('../public/js/shared.js');
    const t = tenure('2025-01-15', '2026-11-24'); assert.equal(t.label, 'سنة و10 أشهر'); assert.equal(t.total_months, 22); assert.equal(t.days, 678);
    assert.equal(tenure('2024-11-24', '2026-11-24').label, 'سنتان'); assert.equal(tenure('2026-11-30', '2026-11-24'), null);
    openId = ok(await owner('POST', '/api/clients', { name: 'عميل مفتوح', phone: '0501234567', start_date: '2025-01-15', pay_alert_enabled: true, pay_alert_days: 5,
      subscription: { sub_type: 'open', monthly_amount: 1000, pay_day: Number(addD(today, 3).slice(8)), first_due_date: addD(today, 3) } }), 'open').id;
    const d = ok(await owner('GET', `/api/clients/${openId}`), 'g');
    assert.equal(d.client.tenure.total_months >= 22, true); assert.ok(d.client.tenure.label);
  });
  await test('الاشتراك المفتوح لا ينتهي ولا يُعتبر منتهيًا', async () => {
    const d = ok(await owner('GET', `/api/clients/${openId}`), 'g');
    assert.equal(d.client.sub.open, true); assert.equal(d.client.sub.end_date, null); assert.equal(d.client.sub.days_left, null);
    assert.ok(!d.client.flags.includes('expired') && !d.client.flags.includes('expiring'));
  });
  await test('موعد الدفعة القادمة وحالة «قريب الاستحقاق» والتنبيه المخصص', async () => {
    const d = ok(await owner('GET', `/api/clients/${openId}`), 'g');
    assert.equal(d.client.sub.next_due, addD(today, 3)); assert.equal(d.client.sub.pay_status, 'soon'); assert.equal(d.client.sub.pay_alert, true); assert.equal(d.client.sub.amount_due, 1000);
    const dash = ok(await owner('GET', '/api/dashboard'), 'd'); assert.ok(dash.alerts.some((a) => a.type === 'pay_alert' && a.client_id === openId));
  });
  await test('تسجيل دفعة يحدّث الموعد القادم تلقائيًا (+شهر) والدفع الجزئي', async () => {
    ok(await owner('POST', `/api/clients/${openId}/payments`, { amount: 400 }), 'p1');
    let d = ok(await owner('GET', `/api/clients/${openId}`), 'g'); assert.equal(d.client.sub.partial, true); assert.equal(d.client.sub.amount_due, 600); assert.equal(d.client.sub.next_due, addD(today, 3));
    ok(await owner('POST', `/api/clients/${openId}/payments`, { amount: 600 }), 'p2');
    d = ok(await owner('GET', `/api/clients/${openId}`), 'g');
    const { nthDue } = await import('../public/js/shared.js');
    assert.equal(d.client.sub.next_due, nthDue(addD(today, 3), Number(addD(today, 3).slice(8)), 1)); assert.equal(d.client.sub.pay_status, 'paid'); assert.equal(d.client.sub.pay_alert, false);
  });
  await test('حالة «متأخر» عند تجاوز موعد الدفع', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'متأخر شهري', subscription: { sub_type: 'open', monthly_amount: 500, start_date: addD(today, -70), first_due_date: addD(today, -40) } }), 'c').id;
    const d = ok(await owner('GET', `/api/clients/${id}`), 'g'); assert.equal(d.client.sub.pay_status, 'late'); assert.equal(d.client.sub.remaining, 1000); assert.equal(d.client.sub.billing.periods_due, 2);
  });
  await test('اشتراك محدد المدة بدفع شهري', async () => {
    const { computeBilling } = await import('../public/js/shared.js');
    const b = computeBilling({ sub_type: 'fixed', start_date: '2026-01-01', end_date: '2026-03-31', monthly_amount: 1000, amount: 3000, pay_day: 1 }, 3000, '2026-02-15');
    assert.equal(b.next_due, null); assert.equal(b.status, 'paid');
    const b2 = computeBilling({ sub_type: 'fixed', start_date: '2026-01-01', end_date: '2026-03-31', monthly_amount: 1000, amount: 3000, pay_day: 1 }, 1000, '2026-02-15', { grace: 5 });
    assert.equal(b2.next_due, '2026-02-01'); assert.equal(b2.status, 'late');
  });
  await test('صفحة الدفعات القادمة مرتبة حسب التاريخ', async () => {
    const r = ok(await owner('GET', '/api/payments/upcoming'), 'u');
    const dates = r.items.filter((x) => x.next_due).map((x) => x.next_due); assert.deepEqual(dates, [...dates].sort());
    const row = r.items.find((x) => x.client_id === openId); assert.ok(row && row.phone === '0501234567' && row.monthly === 1000);
  });
  await test('فك التجميد يزيح مواعيد الدفع الشهرية بمدة التجميد', async () => {
    const before = ok(await owner('GET', `/api/clients/${openId}`), 'g').client.sub.next_due;
    ok(await owner('POST', `/api/clients/${openId}/freeze`, { start_date: addD(today, -6) }), 'f');
    ok(await owner('POST', `/api/clients/${openId}/unfreeze`, { end_date: today }), 'u');
    const after = ok(await owner('GET', `/api/clients/${openId}`), 'g').client.sub.next_due;
    assert.equal(after, addD(before, 6));
  });
  await test('تعطيل التنبيه وتعديل موعد الدفع لكل عميل', async () => {
    ok(await owner('PUT', `/api/clients/${openId}`, { pay_alert_enabled: false }), 'p');
    const d = ok(await owner('GET', `/api/clients/${openId}`), 'g'); assert.equal(d.client.pay_alert_enabled, false);
    ok(await owner('PUT', `/api/subscriptions/${d.client.sub.id}`, { pay_day: 10 }), 's');
    const d2 = ok(await owner('GET', `/api/clients/${openId}`), 'g'); assert.equal(d2.client.sub.pay_day, 10); assert.equal(d2.client.sub.next_due.slice(8), '10');
  });

  console.log('\nv1.1 — Checklist المتابعة السريعة');
  await test('حفظ علامات الصح وحالة الإنجاز', async () => {
    const r = ok(await owner('GET', '/api/checklist'), 'c'); assert.ok(r.items.length >= 5); assert.ok(r.clients.some((c) => c.id === openId));
    const core = r.items.filter((i) => i.core).map((i) => i.id);
    let x = ok(await owner('PUT', `/api/checklist/${today}/${openId}`, { items: { [core[0]]: true } }), 'p'); assert.equal(x.check_status, 'progress');
    x = ok(await owner('PUT', `/api/checklist/${today}/${openId}`, { items: Object.fromEntries(core.map((k) => [k, true])) }), 'p'); assert.equal(x.check_status, 'done');
    const r2 = ok(await owner('GET', '/api/checklist'), 'c'); assert.equal(r2.clients.find((c) => c.id === openId).check_status, 'done');
    x = ok(await owner('PUT', `/api/checklist/${today}/${openId}`, { items: {}, needs_attention: true }), 'p'); assert.equal(x.check_status, 'attention');
  });
  await test('سجل الأيام السابقة محفوظ ويوم جديد يبدأ فارغًا', async () => {
    const y = addD(today, -1);
    ok(await owner('PUT', `/api/checklist/${y}/${openId}`, { items: { acct: true } }), 'y');
    const past = ok(await owner('GET', `/api/checklist?date=${y}`), 'past'); assert.equal(past.clients.find((c) => c.id === openId).entry.items.acct, true);
    const h = ok(await owner('GET', '/api/checklist/history'), 'h'); assert.ok(h.days.some((d) => d.date === y) && h.days.some((d) => d.date === today));
    assert.equal((await owner('PUT', `/api/checklist/${addD(today, 1)}/${openId}`, { items: {} })).status, 400);
  });

  console.log('\nv1.1 — عملاء التجارب');
  let trialId;
  await test('إضافة تجربة وحساب تاريخ النهاية والميزانية', async () => {
    trialId = ok(await owner('POST', '/api/trials', { name: 'تجربة متجر', phone: '0555555555', start_date: today, days: 3, daily_budget: 100, platforms: ['TikTok'], alert_days: 1 }), 't').id;
    const t = ok(await owner('GET', `/api/trials/${trialId}`), 'g').trial; assert.equal(t.end_date, addD(today, 2)); assert.equal(t.total_budget, 300); assert.equal(t.state, 'active');
  });
  await test('حالات التجربة: تنتهي قريبًا / انتهت', async () => {
    const e = ok(await owner('POST', '/api/trials', { name: 'تنتهي', start_date: addD(today, -2), days: 3 }), 't').id;
    assert.equal(ok(await owner('GET', `/api/trials/${e}`), 'g').trial.state, 'ending');
    const f = ok(await owner('POST', '/api/trials', { name: 'منتهية', start_date: addD(today, -10), days: 3 }), 't').id;
    assert.equal(ok(await owner('GET', `/api/trials/${f}`), 'g').trial.state, 'ended');
    const dash = ok(await owner('GET', '/api/dashboard'), 'd'); assert.ok(dash.stats.trials_ending >= 1 && dash.stats.trials_ended >= 1);
  });
  await test('تحويل التجربة إلى عميل رسمي مع الاحتفاظ بتاريخها', async () => {
    const r = ok(await owner('POST', `/api/trials/${trialId}/convert`, { work_start_date: today, subscription: { sub_type: 'open', monthly_amount: 2000, pay_day: 1 } }), 'conv');
    const d = ok(await owner('GET', `/api/clients/${r.client_id}`), 'g');
    assert.equal(d.client.name, 'تجربة متجر'); assert.equal(d.client.sub.open, true); assert.equal(d.client.sub.monthly_amount, 2000);
    assert.equal(d.trial.id, trialId); assert.equal(d.trial.total_budget, 300); assert.ok(d.activity.some((a) => a.action === 'بدأ كعميل تجربة'));
    assert.equal(ok(await owner('GET', `/api/trials/${trialId}`), 'g').trial.state, 'converted');
  });
  await test('لا يتم إنشاء عميل مكرر عند تكرار التحويل', async () => {
    const before = ok(await owner('GET', '/api/clients'), 'l').items.filter((c) => c.name === 'تجربة متجر').length;
    const results = await Promise.all([1, 2, 3].map(() => owner('POST', `/api/trials/${trialId}/convert`, {})));
    assert.ok(results.every((x) => x.status === 409));
    const after = ok(await owner('GET', '/api/clients'), 'l').items.filter((c) => c.name === 'تجربة متجر').length; assert.equal(before, 1); assert.equal(after, 1);
  });

  console.log('\nv1.1 — إشعارات الجوال');
  await test('تشفير الإشعار (RFC 8291) يُفك بشكل صحيح من جهة الجوال', async () => {
    const nodeCrypto = await import('node:crypto');
    const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
    const authSecret = nodeCrypto.randomBytes(16);
    const sub = { p256dh: ua.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') };
    const { encryptPayload } = await import('../worker/lib/push.js');
    const body = Buffer.from(await encryptPayload(sub, JSON.stringify({ title: 'اختبار', body: 'مرحبا' })));
    const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
    const shared = ua.computeSecret(asPub);
    const hk = (s0, ikm, info, len) => Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, s0, info, len));
    const ikm = hk(authSecret, shared, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32);
    const cek = hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
    const dec = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce); dec.setAuthTag(ct.subarray(ct.length - 16));
    const pt = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()]);
    assert.equal(pt[pt.length - 1], 2); assert.equal(JSON.parse(pt.subarray(0, -1).toString()).title, 'اختبار');
  });
  await test('مفتاح VAPID وتسجيل جهاز وملخص التنبيهات', async () => {
    const k = ok(await owner('GET', '/api/push/key'), 'k'); assert.equal(Buffer.from(k.publicKey, 'base64url').length, 65);
    assert.equal(ok(await owner('GET', '/api/push/key'), 'k2').publicKey, k.publicKey, 'stable key');
    const ua = (await import('node:crypto')).createECDH('prime256v1'); ua.generateKeys();
    ok(await owner('POST', '/api/push/subscribe', { subscription: { endpoint: 'https://push.example.invalid/x', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } } }), 's');
    assert.equal(ok(await owner('GET', '/api/push/status'), 'st').devices, 1);
    const p = ok(await owner('GET', '/api/push/preview'), 'pv'); assert.ok(p.lines.some((l) => l.includes('تجربة')));
    ok(await owner('POST', '/api/push/unsubscribe', { endpoint: 'https://push.example.invalid/x' }), 'u');
  });
  await test('النسخة الاحتياطية تشمل التجارب والـChecklist ولا تشمل مفاتيح الخادم', async () => {
    const b = ok(await owner('POST', '/api/backup/export', {}), 'b');
    assert.ok(b.data.trials.length >= 3 && b.data.checklist_entries.length >= 2); assert.ok(!JSON.stringify(b).includes('privateJwk'));
    const st = ok(await owner('GET', '/api/settings'), 's'); assert.ok(!JSON.stringify(st).includes('privateJwk'));
  });

  console.log('\nv1.2 — دورة 15 يوم، مبلغ غير محدد، التجميد، النسبة، الحذف');
  await test('تحصيل كل 15 يومًا بناءً على آخر تحصيل', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'دورة 15', subscription: { sub_type: 'open', monthly_amount: 2500, cycle_days: 15, start_date: addD(today, -18), first_due_date: addD(today, -18) } }), 'c').id;
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 2500, date: addD(today, -18) }), 'p');
    const d = ok(await owner('GET', `/api/clients/${id}`), 'g');
    assert.equal(d.client.sub.next_due, addD(today, -3)); assert.equal(d.client.sub.pay_status, 'late'); assert.equal(d.client.sub.amount_due, 2500);
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 2500 }), 'p2');
    assert.equal(ok(await owner('GET', `/api/clients/${id}`), 'g').client.sub.next_due, addD(today, 12));
  });
  await test('اشتراك مفتوح بدون مبلغ محدد لا يُفترض له مبلغ', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'بدون مبلغ', subscription: { sub_type: 'open', start_date: addD(today, -2), first_due_date: addD(today, -2) } }), 'c').id;
    const d = ok(await owner('GET', `/api/clients/${id}`), 'g');
    assert.equal(d.client.sub.billing.amount_unset, true); assert.equal(d.client.sub.amount_due, null); assert.equal(d.client.sub.remaining, 0); assert.equal(d.client.sub.pay_status, 'late');
    const up = ok(await owner('GET', '/api/payments/upcoming'), 'u').items.find((x) => x.client_id === id); assert.ok(up && up.amount_unset);
  });
  await test('العميل المجمد بدون استحقاق نشط', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'مجمد', subscription: { sub_type: 'open', monthly_amount: 1500, start_date: addD(today, -40), first_due_date: addD(today, -40) } }), 'c').id;
    ok(await owner('POST', `/api/clients/${id}/freeze`, { start_date: today, reason: 'اختبار' }), 'f');
    const d = ok(await owner('GET', `/api/clients/${id}`), 'g');
    assert.equal(d.client.sub.pay_status, 'frozen'); assert.equal(d.client.sub.next_due, null); assert.equal(d.client.sub.remaining, 0); assert.ok(!d.client.flags.includes('late'));
    const up = ok(await owner('GET', '/api/payments/upcoming'), 'u').items.find((x) => x.client_id === id); assert.equal(up.status, 'frozen');
  });
  await test('عميل بنظام نسبة: بدون دفعات ثابتة مع تسجيل إيراد', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'عميل نسبة', billing_model: 'commission' }), 'c').id;
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 750, type: 'commission' }), 'p');
    const d = ok(await owner('GET', `/api/clients/${id}`), 'g');
    assert.equal(d.client.billing_model, 'commission'); assert.equal(d.client.sub, null); assert.equal(d.payments[0].type, 'commission');
    assert.ok(!ok(await owner('GET', '/api/payments/upcoming'), 'u').items.some((x) => x.client_id === id));
  });
  await test('الحذف النهائي للمالك فقط مع معاينة البيانات المرتبطة', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'للحذف', subscription: { sub_type: 'open', monthly_amount: 100 } }), 'c').id;
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 100 }), 'p');
    const pv = ok(await owner('GET', `/api/clients/${id}/delete-preview`), 'pv'); assert.equal(pv.counts.payments, 1); assert.equal(pv.counts.subscriptions, 1);
    const adminC = client();
    ok(await owner('POST', '/api/users', { username: 'admin2', password: 'admin-password-1', display_name: 'مدير', role: 'admin' }), 'u');
    ok(await adminC('POST', '/api/auth/login', { username: 'admin2', password: 'admin-password-1' }), 'l');
    assert.equal((await adminC('DELETE', `/api/clients/${id}`)).status, 403);
    ok(await owner('DELETE', `/api/clients/${id}`), 'del'); assert.equal((await owner('GET', `/api/clients/${id}`)).status, 404);
  });

  console.log('\nv1.3 — التشييك السريع من قائمة العملاء');
  await test('تشييك وإلغاء تشييك يومي يُحفظ في قاعدة البيانات مع سجل', async () => {
    let list = ok(await owner('GET', '/api/clients'), 'l');
    const cid = list.items[0].id; assert.equal(list.items[0].checked_today, false);
    ok(await owner('PUT', `/api/clients/${cid}/quick-check`, { checked: true }), 'c');
    ok(await owner('PUT', `/api/clients/${cid}/quick-check`, { checked: true }), 'c2 (idempotent)');
    list = ok(await owner('GET', '/api/clients'), 'l'); assert.equal(list.items.find((c) => c.id === cid).checked_today, true);
    ok(await owner('PUT', `/api/clients/${cid}/quick-check`, { checked: true, date: addD(today, -1) }), 'yesterday');
    let h = ok(await owner('GET', `/api/clients/${cid}/quick-checks`), 'h'); assert.equal(h.items.length, 2);
    ok(await owner('PUT', `/api/clients/${cid}/quick-check`, { checked: false }), 'uncheck');
    list = ok(await owner('GET', '/api/clients'), 'l'); assert.equal(list.items.find((c) => c.id === cid).checked_today, false);
    h = ok(await owner('GET', `/api/clients/${cid}/quick-checks`), 'h'); assert.deepEqual(h.items.map((x) => x.date), [addD(today, -1)]);
    assert.equal((await owner('PUT', `/api/clients/${cid}/quick-check`, { checked: true, date: addD(today, 1) })).status, 400);
    const dash = ok(await owner('GET', '/api/dashboard'), 'd'); assert.equal(typeof dash.stats.quick_checked, 'number');
  });

  console.log('\nv1.4 — موعد الدفعة القادمة المرن والتنبيهات');
  let fx, fxSub;
  await test('دفعة بتاريخ اليوم والقادمة بعد 7 / 15 / 30 يومًا', async () => {
    fx = ok(await owner('POST', '/api/clients', { name: 'مرن', pay_alert_enabled: true, subscription: { sub_type: 'open', monthly_amount: 1000, start_date: addD(today, -10), first_due_date: addD(today, -10) } }), 'c').id;
    for (const n of [7, 15, 30]) {
      const r = ok(await owner('POST', `/api/clients/${fx}/payments`, { amount: 1000, date: today, next_due_mode: 'days', next_due_days: n }), 'p' + n);
      assert.equal(r.next_due, addD(today, n));
      const d = ok(await owner('GET', `/api/clients/${fx}`), 'g'); assert.equal(d.client.sub.next_due, addD(today, n)); assert.equal(d.payments[0].next_due_days, n);
    }
    const d = ok(await owner('GET', `/api/clients/${fx}`), 'g'); fxSub = d.client.sub.id;
    assert.equal(d.payments.length, 3, 'old payments kept'); assert.equal(d.payments.find((p) => p.next_due_days === 7).next_due_date, addD(today, 7));
    assert.equal(d.payments.find((p) => p.next_due_days === 15).prev_due_date, addD(today, 7), 'previous due recorded');
  });
  await test('حساب التاريخ من تاريخ الاستلام (25 نوفمبر + 15 = 10 ديسمبر)', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'مثال', subscription: { sub_type: 'open', monthly_amount: 500 } }), 'c').id;
    const r = ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 500, date: '2026-11-25' <= today ? '2026-11-25' : today, next_due_mode: 'days', next_due_days: 15 }), 'p');
    if (today >= '2026-11-25') assert.equal(r.next_due, '2026-12-10');
  });
  await test('اختيار تاريخ مباشر ورفض تاريخ قبل الاستلام', async () => {
    const r = ok(await owner('POST', `/api/clients/${fx}/payments`, { amount: 1000, date: today, next_due_mode: 'date', next_due_date: addD(today, 12) }), 'p');
    assert.equal(r.next_due, addD(today, 12));
    assert.equal((await owner('POST', `/api/clients/${fx}/payments`, { amount: 1, date: today, next_due_mode: 'date', next_due_date: addD(today, -1) })).status, 400);
  });
  await test('تعديل موعد الدفعة بدون تسجيل دفعة + سجل النشاط', async () => {
    const before = ok(await owner('GET', `/api/clients/${fx}`), 'g').payments.length;
    ok(await owner('PUT', `/api/subscriptions/${fxSub}/next-due`, { date: addD(today, 20) }), 'e');
    const d = ok(await owner('GET', `/api/clients/${fx}`), 'g');
    assert.equal(d.client.sub.next_due, addD(today, 20)); assert.equal(d.payments.length, before, 'no payment created');
    assert.ok(d.activity.some((a) => a.action === 'تعديل موعد الدفعة القادمة'));
  });
  await test('التأخر: حالة متأخرة وعدد الأيام ولا دفعة تلقائية', async () => {
    ok(await owner('PUT', `/api/subscriptions/${fxSub}/next-due`, { date: addD(today, -4) }), 'e');
    const d = ok(await owner('GET', `/api/clients/${fx}`), 'g');
    assert.equal(d.client.sub.pay_status, 'late'); assert.equal(d.client.sub.billing.days_late, 4); assert.equal(d.client.sub.remaining, 1000);
    const up = ok(await owner('GET', '/api/payments/upcoming'), 'u').items.find((x) => x.client_id === fx);
    assert.equal(up.status, 'late'); assert.equal(up.days_late, 4);
    const { dueLabel } = await import('../public/js/shared.js'); assert.equal(dueLabel('late', -4), 'متأخرة 4 أيام');
  });
  await test('التنبيهات: قبل / يوم الاستحقاق / متأخرة — وعدم التكرار', async () => {
    ok(await owner('PUT', `/api/clients/${fx}`, { pay_alert_enabled: true, pay_alert_days: 3, pay_alert_time: '09:00' }), 'a');
    ok(await owner('PUT', `/api/subscriptions/${fxSub}/next-due`, { date: addD(today, 3) }), 'e');
    const at9 = (d) => new Date(`${d}T06:00:00Z`).toISOString(); // 09:00 Riyadh
    let r = ok(await owner('POST', '/api/alerts/run', { at: at9(today) }), 'run');
    assert.ok(r.sent.some((x) => x.client_id === fx && x.kind === 'before'));
    r = ok(await owner('POST', '/api/alerts/run', { at: at9(today) }), 'run2');
    assert.ok(!r.sent.some((x) => x.client_id === fx), 'no duplicate'); assert.ok(r.skipped_duplicates >= 1);
    const other = ok(await owner('POST', '/api/alerts/run', { at: new Date(`${today}T09:00:00Z`).toISOString(), dry: true }), 'noon');
    assert.ok(!other.sent.some((x) => x.client_id === fx), 'only at the alert hour');
    r = ok(await owner('POST', '/api/alerts/run', { at: at9(addD(today, 3)), dry: true }), 'due');
    assert.ok(r.sent.some((x) => x.client_id === fx && x.kind === 'due'));
    r = ok(await owner('POST', '/api/alerts/run', { at: at9(addD(today, 4)), dry: true }), 'late');
    assert.ok(r.sent.some((x) => x.client_id === fx && x.kind === 'late'));
  });
  await test('تسجيل دفعة جديدة يُنهي التنبيه القديم وينشئ تنبيهًا للموعد الجديد', async () => {
    const at9 = (d) => new Date(`${d}T06:00:00Z`).toISOString();
    ok(await owner('POST', `/api/clients/${fx}/payments`, { amount: 1000, date: today, next_due_mode: 'days', next_due_days: 15, alert: { enabled: true, days: 1, time: '10:00' } }), 'p');
    let r = ok(await owner('POST', '/api/alerts/run', { at: at9(addD(today, 3)), dry: true }), 'old due');
    assert.ok(!r.sent.some((x) => x.client_id === fx), 'old alert no longer fires');
    r = ok(await owner('POST', '/api/alerts/run', { at: new Date(`${addD(today, 14)}T07:00:00Z`).toISOString(), dry: true }), 'new');
    assert.ok(r.sent.some((x) => x.client_id === fx && x.kind === 'before' && x.due === addD(today, 15)), 'new alert at 10:00 one day before');
    const d = ok(await owner('GET', `/api/clients/${fx}`), 'g'); assert.equal(d.client.pay_alert_time, '10:00'); assert.equal(d.client.pay_alert_days, 1);
  });

  console.log('\nv1.5 — قسم تسجيل الدفعات وصور الحوالات');
  const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
  let rp, rpClient;
  await test('تسجيل دفعة بتاريخ سابق مع صورة حوالة واستحقاق بعد 15 يوم', async () => {
    rpClient = ok(await owner('POST', '/api/clients', { name: 'سجل مركزي', phone: '0599990000', subscription: { sub_type: 'open', monthly_amount: 1600, start_date: addD(today, -20), first_due_date: addD(today, -5) } }), 'c').id;
    const r = ok(await owner('POST', `/api/clients/${rpClient}/payments`, { amount: 800, date: addD(today, -2), notes: 'دفعة جزئية', next_due_mode: 'days', next_due_days: 15, receipt: { mime: 'image/jpeg', data: JPG }, client_key: 'k-' + Date.now() }), 'p');
    rp = r.id; assert.equal(r.next_due, addD(today, 13));
    const d = ok(await owner('GET', `/api/payments/${rp}`), 'g');
    assert.equal(d.payment.has_receipt, 1); assert.equal(d.payment.date, addD(today, -2)); assert.ok(d.receipt.size > 100); assert.equal(d.client_due.next_due, addD(today, 13));
    const img = await owner('GET', `/api/payments/${rp}/receipt`, undefined, true);
    assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg'); assert.ok(img.headers.get('cache-control').includes('no-store'));
    assert.equal((await anon('GET', `/api/payments/${rp}/receipt`)).status, 401, 'receipt never public');
  });
  await test('رفض ملف ليس صورة أو بنوع مزيف', async () => {
    assert.equal((await owner('POST', `/api/clients/${rpClient}/payments`, { amount: 1, receipt: { mime: 'image/png', data: JPG } })).status, 400);
    assert.equal((await owner('POST', `/api/clients/${rpClient}/payments`, { amount: 1, receipt: { mime: 'text/html', data: 'PGh0bWw+' } })).status, 400);
  });
  await test('منع التسجيل المزدوج (ضغط متكرر على الحفظ)', async () => {
    const key = 'dbl-' + Date.now();
    const before = ok(await owner('GET', `/api/clients/${rpClient}`), 'g').payments.length;
    const rs = await Promise.all([1, 2, 3].map(() => owner('POST', `/api/clients/${rpClient}/payments`, { amount: 300, date: today, client_key: key, next_due_mode: 'days', next_due_days: 7 })));
    const ids = new Set(rs.map((x) => x.data.id)); assert.equal(ids.size, 1);
    assert.equal(ok(await owner('GET', `/api/clients/${rpClient}`), 'g').payments.length, before + 1);
  });
  await test('الدفعة الجزئية لا تُعتبر سدادًا كاملًا وكل الدفعات محفوظة', async () => {
    const d = ok(await owner('GET', `/api/clients/${rpClient}`), 'g');
    assert.equal(d.payments.length, 2); assert.ok(d.payments.some((p) => p.amount === 800) && d.payments.some((p) => p.amount === 300));
  });
  await test('تعديل الدفعة مع سجل التعديلات واستبدال/حذف الصورة مع بقاء الدفعة', async () => {
    ok(await owner('PUT', `/api/payments/${rp}`, { amount: 850, date: addD(today, -2), notes: 'تحويل بنكي' }), 'e');
    ok(await owner('PUT', `/api/payments/${rp}/receipt`, { receipt: { mime: 'image/jpeg', data: JPG } }), 'replace');
    ok(await owner('DELETE', `/api/payments/${rp}/receipt`), 'del');
    const d = ok(await owner('GET', `/api/payments/${rp}`), 'g');
    assert.equal(d.payment.amount, 850); assert.equal(d.payment.has_receipt, 0); assert.equal(d.receipt, null);
    assert.ok(d.history.some((h) => h.action === 'تعديل دفعة' && h.details.includes('المبلغ: 800 → 850')));
    assert.ok(d.history.some((h) => h.action === 'استبدال صورة الحوالة') && d.history.some((h) => h.action === 'حذف صورة الحوالة'));
  });
  await test('السجل المركزي والداشبورد متزامنان', async () => {
    const l = ok(await owner('GET', '/api/payments'), 'l'); const row = l.items.find((x) => x.id === rp);
    assert.equal(row.client_phone, '0599990000'); assert.ok(row.client_due.next_due);
    const dash = ok(await owner('GET', '/api/dashboard'), 'd'); assert.ok(dash.stats.received_today >= 300); assert.ok(dash.recent_payments.some((x) => x.client_id === rpClient));
  });

  console.log('\nv1.6 — ربط عملاء التجارب بالمهام اليومية');
  let tA, tB;
  await test('عميل التجربة يظهر تلقائيًا في Checklist اليوم باسم المهمة', async () => {
    tA = ok(await owner('POST', '/api/trials', { name: 'تجربة يومية', start_date: addD(today, -2), days: 7 }), 't').id;
    const r = ok(await owner('GET', '/api/checklist'), 'c'); const row = r.trials.find((x) => x.id === tA);
    assert.ok(row); assert.equal(row.task, 'متابعة عميل تجربة – تجربة يومية'); assert.equal(row.checked, false); assert.equal(row.day_no, 3);
  });
  await test('علامة صح يومية تُحفظ وتُلغى، ويوم جديد يبدأ بدون علامة', async () => {
    ok(await owner('PUT', `/api/trials/${tA}/check`, { checked: true }), 'chk');
    ok(await owner('PUT', `/api/trials/${tA}/check`, { checked: true }), 'chk again (no duplicate)');
    assert.equal(ok(await owner('GET', '/api/checklist'), 'c').trials.find((x) => x.id === tA).checked, true);
    ok(await owner('PUT', `/api/trials/${tA}/check`, { checked: true, date: addD(today, -2) }), 'day1');
    const y = ok(await owner('GET', `/api/checklist?date=${addD(today, -1)}`), 'y').trials.find((x) => x.id === tA);
    assert.equal(y.checked, false, 'yesterday not checked');
    ok(await owner('PUT', `/api/trials/${tA}/check`, { checked: false }), 'unchk');
    assert.equal(ok(await owner('GET', '/api/checklist'), 'c').trials.find((x) => x.id === tA).checked, false);
    assert.equal((await owner('PUT', `/api/trials/${tA}/check`, { checked: true, date: addD(today, 1) })).status, 400);
    ok(await owner('PUT', `/api/trials/${tA}/check`, { checked: true }), 're-check');
  });
  await test('سجل الأيام: يوضح أي يوم تمت المراجعة وأي يوم لا', async () => {
    const d = ok(await owner('GET', `/api/trials/${tA}`), 'g');
    assert.deepEqual(d.check_days.map((x) => [x.date, x.checked]), [[addD(today, -2), true], [addD(today, -1), false], [today, true]]);
    assert.equal(d.checked_count, 2);
  });
  await test('انتهاء التجربة يوقف ظهورها، والتمديد يعيدها', async () => {
    tB = ok(await owner('POST', '/api/trials', { name: 'منتهية', start_date: addD(today, -5), days: 3 }), 't').id;
    assert.ok(!ok(await owner('GET', '/api/checklist'), 'c').trials.some((x) => x.id === tB));
    ok(await owner('PUT', `/api/trials/${tB}`, { days: 10 }), 'extend');
    assert.ok(ok(await owner('GET', '/api/checklist'), 'c').trials.some((x) => x.id === tB));
  });
  await test('الإيقاف أو التحويل لاشتراك يلغي الظهور ويحتفظ بالسجل', async () => {
    ok(await owner('PUT', `/api/trials/${tB}`, { status: 'stopped' }), 'stop');
    assert.ok(!ok(await owner('GET', '/api/checklist'), 'c').trials.some((x) => x.id === tB));
    ok(await owner('POST', `/api/trials/${tA}/convert`, { subscription: { sub_type: 'open', monthly_amount: 1000 } }), 'conv');
    assert.ok(!ok(await owner('GET', '/api/checklist'), 'c').trials.some((x) => x.id === tA), 'converted trial no longer listed');
    const past = ok(await owner('GET', `/api/checklist?date=${addD(today, -2)}`), 'past').trials.find((x) => x.id === tA);
    assert.ok(past && past.checked, 'past day still shows the check');
    assert.equal(ok(await owner('GET', `/api/trials/${tA}`), 'g').checked_count >= 1, true);
    const dash = ok(await owner('GET', '/api/dashboard'), 'd'); assert.equal(typeof dash.stats.trial_checks_total, 'number');
  });

  await test('اليوم يتجدد عند منتصف الليل بتوقيت السعودية', async () => {
    const { todayIn } = await import('../public/js/shared.js');
    assert.equal(todayIn('Asia/Riyadh', new Date('2026-11-28T20:59:00Z')), '2026-11-28');
    assert.equal(todayIn('Asia/Riyadh', new Date('2026-11-28T21:00:00Z')), '2026-11-29');
  });

  console.log('\nv1.7 — الهدف الإعلاني والمراجعة الذكية');
  let gc, rv;
  await test('حفظ الهدف الإعلاني للعميل وتعديله', async () => {
    gc = ok(await owner('POST', '/api/clients', { name: 'هدف واتساب', ad_goal: 'whatsapp' }), 'c').id;
    assert.equal(ok(await owner('GET', `/api/clients/${gc}`), 'g').client.ad_goal, 'whatsapp');
    ok(await owner('PUT', `/api/clients/${gc}`, { ad_goal: 'leads' }), 'e');
    assert.equal(ok(await owner('GET', `/api/clients/${gc}`), 'g').client.ad_goal, 'leads');
    ok(await owner('PUT', `/api/clients/${gc}`, { ad_goal: 'hack' }), 'invalid');
    assert.equal(ok(await owner('GET', `/api/clients/${gc}`), 'g').client.ad_goal, null);
    ok(await owner('PUT', `/api/clients/${gc}`, { ad_goal: 'whatsapp' }), 'back');
  });
  await test('مراجعة بهدف مختلف تحفظ نموذجها ومؤشراتها وتحليلها دون تغيير هدف العميل', async () => {
    const metrics = [{ key: 'leads', label: 'عدد العملاء المحتملين', unit: 'num', value: 40 }, { key: 'cpl', label: 'CPL', unit: 'sar', value: 25, auto: true },
      { key: 'spend', label: 'المبلغ المصروف', unit: 'sar', value: 1000 }, { key: 'c1', label: 'زيارات المعرض', unit: 'num', value: 7, custom: true }];
    rv = ok(await owner('POST', '/api/reports', { client_id: gc, platform: 'Snapchat', period_from: addD(today, -7), period_to: today, goal: 'leads', metrics, analysis: { highlights: 'تم جمع 40 عميل محتمل', strengths: '', improvements: '', recommendations: 'متابعة' }, notes: 'ملاحظة' }), 'r').id;
    const r = ok(await owner('GET', `/api/reports/${rv}`), 'g').report;
    assert.equal(r.goal, 'leads'); assert.equal(r.metrics.length, 4); assert.equal(r.metrics[3].label, 'زيارات المعرض'); assert.equal(r.metrics[3].custom, true);
    assert.equal(r.analysis.highlights, 'تم جمع 40 عميل محتمل'); assert.equal(r.spend, 1000, 'classic column filled'); assert.equal(r.client_goal, 'whatsapp');
    assert.equal(ok(await owner('GET', `/api/clients/${gc}`), 'g').client.ad_goal, 'whatsapp', 'client goal unchanged');
  });
  await test('آخر مراجعة لنفس الهدف (للمقارنة) والمراجعات القديمة تبقى كما هي', async () => {
    const lr = ok(await owner('GET', `/api/clients/${gc}/last-review?goal=leads`), 'l').report; assert.equal(lr.id, rv);
    assert.equal(ok(await owner('GET', `/api/clients/${gc}/last-review?goal=views`), 'l').report, null);
    ok(await owner('PUT', `/api/clients/${gc}`, { ad_goal: 'sales' }), 'change goal');
    const r = ok(await owner('GET', `/api/reports/${rv}`), 'g').report; assert.equal(r.goal, 'leads'); assert.equal(r.metrics[0].value, 40);
    const legacy = ok(await owner('GET', '/api/reports'), 'all').items.find((x) => !x.goal); if (legacy) assert.equal(legacy.metrics, null);
  });
  await test('حسابات المراجعة لا تخترع أرقامًا', async () => {
    const g = await import('../public/js/goals.js');
    const l = g.templateFor('views'); l.find((m) => m.key === 'spend').value = 500;
    assert.deepEqual(g.usedMetrics(l).map((m) => m.key), ['spend']);
    const w = g.analyze('whatsapp', g.templateFor('whatsapp')); assert.deepEqual(Object.values(w).flat(), []);
    const s = g.templateFor('sales'); for (const [k, v] of [['spend', 1500], ['orders', 45], ['sales', 18000], ['clicks', 3200]]) s.find((m) => m.key === k).value = v;
    const u = Object.fromEntries(g.usedMetrics(s).map((m) => [m.key, m.value])); assert.equal(u.roas, 12); assert.equal(u.cpa, 33.33); assert.equal(u.ctr, undefined, 'no CTR without impressions');
  });

  console.log('\nv1.8 — التجارب في المراجعة اليومية، الأهداف، أنواع التقارير');
  let t5, gq, rq;
  await test('عميل تجريبي بهدف وملاحظات يظهر في خطة اليوم مع حساب الأيام', async () => {
    t5 = ok(await owner('POST', '/api/trials', { name: 'محمد', start_date: addD(today, -2), days: 5, ad_goal: 'views', ad_kpi: 'video_views', notes: 'متجر جديد' }), 't').id;
    const row = ok(await owner('GET', '/api/checklist'), 'c').trials.find((x) => x.id === t5);
    assert.equal(row.day_no, 3); assert.equal(row.days, 5); assert.equal(row.days_left, 2); assert.equal(row.end_date, addD(today, 2));
    assert.equal(row.ad_goal, 'views'); assert.equal(row.notes, 'متجر جديد'); assert.equal(row.state, 'active');
  });
  await test('إكمال مراجعة اليوم بأرقام وملاحظة لا يغيّر حالة التجربة ويعود غدًا', async () => {
    ok(await owner('PUT', `/api/trials/${t5}/check`, { checked: true, metrics: [{ key: 'video_views', label: 'عدد المشاهدات', unit: 'num', value: 12000 }, { key: 'spend', label: 'الإنفاق', unit: 'sar', value: 150 }], note: 'أداء جيد' }), 'c');
    const d = ok(await owner('GET', `/api/trials/${t5}`), 'g');
    assert.equal(d.trial.status, 'active'); const day = d.check_days.find((x) => x.date === today);
    assert.equal(day.metrics.length, 2); assert.equal(day.note, 'أداء جيد');
    ok(await owner('PUT', `/api/trials/${t5}/check`, { checked: true, note: 'تحديث' }), 'update same day');
    assert.equal(ok(await owner('GET', `/api/trials/${t5}`), 'g').check_days.find((x) => x.date === today).metrics.length, 2, 'metrics kept on update');
    const tom = ok(await owner('GET', `/api/checklist?date=${addD(today, 1)}`), 'tom').trials.find((x) => x.id === t5); assert.equal(tom.checked, false); assert.equal(tom.day_no, 4);
  });
  await test('تنبيهات التجربة: يومان / يوم / اليوم / انتهت', async () => {
    const mk = async (name, off, days) => ok(await owner('POST', '/api/trials', { name, start_date: addD(today, off), days }), name).id;
    await mk('ت-يومان', 0, 3); await mk('ت-يوم', 0, 2); await mk('ت-اليوم', -1, 2); await mk('ت-انتهت', -5, 2);
    const a = ok(await owner('GET', '/api/dashboard'), 'd').alerts.map((x) => x.text).join('\n');
    assert.ok(a.includes('باقي يومان على انتهاء تجربة ت-يومان')); assert.ok(a.includes('باقي يوم واحد على انتهاء تجربة ت-يوم'));
    assert.ok(a.includes('تجربة ت-اليوم تنتهي اليوم')); assert.ok(a.includes('انتهت تجربة ت-انتهت'));
  });
  await test('بعد الانتهاء: قرار مع ملاحظة، والتمديد يعيد التجربة', async () => {
    const id = ok(await owner('GET', '/api/trials'), 'l').items.find((x) => x.name === 'ت-انتهت').id;
    assert.equal(ok(await owner('GET', `/api/trials/${id}`), 'g').trial.state, 'ended');
    ok(await owner('PUT', `/api/trials/${id}`, { status: 'no_deal', decision_note: 'الميزانية غير مناسبة' }), 'decide');
    let t = ok(await owner('GET', `/api/trials/${id}`), 'g').trial; assert.equal(t.state, 'no_deal'); assert.equal(t.decision_note, 'الميزانية غير مناسبة');
    ok(await owner('PUT', `/api/trials/${id}`, { status: 'active', days: 10 }), 'extend');
    t = ok(await owner('GET', `/api/trials/${id}`), 'g').trial; assert.equal(t.state, 'active'); assert.equal(t.end_date, addD(today, 4));
  });
  await test('التحويل ينقل هدف التجربة للعميل', async () => {
    const r = ok(await owner('POST', `/api/trials/${t5}/convert`, { subscription: { sub_type: 'open', monthly_amount: 900 } }), 'conv');
    const c = ok(await owner('GET', `/api/clients/${r.client_id}`), 'g').client; assert.equal(c.ad_goal, 'views'); assert.equal(c.ad_kpi, 'video_views');
  });
  await test('هدف العميل: نقرات / مخصص مع الوصف والـKPI', async () => {
    gq = ok(await owner('POST', '/api/clients', { name: 'عبد الرحمن القحطاني (اختبار)' }), 'c').id;
    for (const g of ['views', 'whatsapp', 'sales', 'clicks', 'app_installs', 'awareness']) { ok(await owner('PUT', `/api/clients/${gq}`, { ad_goal: g }), g); assert.equal(ok(await owner('GET', `/api/clients/${gq}`), 'g').client.ad_goal, g); }
    ok(await owner('PUT', `/api/clients/${gq}`, { ad_goal: 'other', ad_goal_label: 'حجوزات', ad_goal_desc: 'حجوزات طاولات', ad_kpi: 'عدد الحجوزات المؤكدة' }), 'custom');
    const c = ok(await owner('GET', `/api/clients/${gq}`), 'g').client; assert.equal(c.ad_goal_label, 'حجوزات'); assert.equal(c.ad_kpi, 'عدد الحجوزات المؤكدة'); assert.equal(c.ad_goal_desc, 'حجوزات طاولات');
  });
  await test('التقرير: النوع واسم الحملة والصور والهدف الحالي للعميل', async () => {
    rq = ok(await owner('POST', '/api/reports', { client_id: gq, platform: 'TikTok', period_from: addD(today, -6), period_to: today, goal: 'full', campaign_name: 'حملة الشتاء', metrics: [{ key: 'spend', label: 'الإنفاق', unit: 'sar', value: 500 }, { key: 'clicks', label: 'النقرات', unit: 'num', value: 900 }] }), 'r').id;
    const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
    const im = ok(await owner('POST', `/api/reports/${rq}/images`, { mime: 'image/jpeg', data: JPG, caption: 'لقطة' }), 'img').id;
    let r = ok(await owner('GET', `/api/reports/${rq}`), 'g').report;
    assert.equal(r.goal, 'full'); assert.equal(r.campaign_name, 'حملة الشتاء'); assert.equal(r.images.length, 1); assert.equal(r.has_images, 1); assert.equal(r.client_goal, 'other');
    assert.equal((await owner('GET', `/api/reports/${rq}/images/${im}`, undefined, true)).status, 200);
    assert.equal((await anon('GET', `/api/reports/${rq}/images/${im}`)).status, 401);
    ok(await owner('DELETE', `/api/reports/${rq}/images/${im}`), 'del img');
    r = ok(await owner('GET', `/api/reports/${rq}`), 'g').report; assert.equal(r.images.length, 0); assert.equal(r.has_images, 0);
  });
  await test('تغيير هدف العميل لا يغيّر التقارير المحفوظة', async () => {
    ok(await owner('PUT', `/api/clients/${gq}`, { ad_goal: 'sales' }), 'g');
    const r = ok(await owner('GET', `/api/reports/${rq}`), 'g').report; assert.equal(r.goal, 'full'); assert.equal(r.metrics.length, 2); assert.equal(r.client_goal, 'sales');
  });
  await test('أنواع التقارير الستة وحساباتها', async () => {
    const g = await import('../public/js/goals.js');
    for (const k of ['views', 'clicks', 'whatsapp', 'sales', 'app_installs', 'full']) assert.ok(g.TEMPLATES[k].length >= 3 && g.REPORT_TYPES[k], k);
    const w = g.templateFor('whatsapp'); w.find((m) => m.key === 'spend').value = 300; w.find((m) => m.key === 'conversations').value = 60;
    assert.equal(g.usedMetrics(w).find((m) => m.key === 'cost_per_conversation').value, 5);
    const c = g.templateFor('clicks'); c.find((m) => m.key === 'clicks').value = 400; c.find((m) => m.key === 'spend').value = 200; c.find((m) => m.key === 'impressions').value = 20000;
    const u = Object.fromEntries(g.usedMetrics(c).map((m) => [m.key, m.value])); assert.equal(u.cpc, 0.5); assert.equal(u.ctr, 2);
  });

  console.log('\nv1.9 — دورة الاشتراك المستقلة عن تاريخ الدفع والمستحقات');
  let ah, ahSub;
  const ms = today.slice(0, 8) + '01';  // first of this month
  const prevM = addD(ms, -1).slice(0, 8) + '01';
  await test('إضافة عميل بالحد الأدنى تنشئ الدورة الشهرية تلقائيًا', async () => {
    ah = ok(await owner('POST', '/api/clients', { name: 'أحمد (دورة)', phone: '0501112222', ad_goal: 'sales', start_date: prevM, subscription: { sub_type: 'open', monthly_amount: 2500, start_date: prevM } }), 'c').id;
    const d = ok(await owner('GET', `/api/clients/${ah}`), 'g'); ahSub = d.client.sub.id;
    assert.deepEqual(d.dues.slice(0, 2).map((r) => r.due_date), [prevM, ms]);
    assert.equal(d.dues[0].status, 'late'); assert.ok(['due', 'late'].includes(d.dues[1].status) || d.dues[1].due_date > today);
  });
  await test('الدفع المتأخر يُسجَّل بتاريخه الفعلي ولا يغيّر الاستحقاق القادم', async () => {
    const lateDate = addD(prevM, 2) <= today ? addD(prevM, 2) : today;
    ok(await owner('POST', `/api/clients/${ah}/payments`, { amount: 2500, date: lateDate, client_key: 'v19-a' }), 'pay');
    const d = ok(await owner('GET', `/api/clients/${ah}`), 'g');
    const r0 = d.dues.find((r) => r.due_date === prevM); assert.equal(r0.status, 'paid'); assert.equal(r0.paid_date, lateDate);
    assert.equal(d.client.sub.next_due, ms, 'next due stays on the cycle, not payment date + 1 month');
    assert.equal(d.payments[0].prev_due_date, prevM, 'payment linked to the month it belongs to');
  });
  await test('الدفع المبكر للشهر القادم يغطيه ويظهر الذي يليه', async () => {
    ok(await owner('POST', `/api/clients/${ah}/payments`, { amount: 2500, date: today, client_key: 'v19-b' }), 'pay2');
    ok(await owner('POST', `/api/clients/${ah}/payments`, { amount: 2500, date: today, client_key: 'v19-c' }), 'pay3 early');
    const d = ok(await owner('GET', `/api/clients/${ah}`), 'g');
    const nextM = addD(addD(ms, 32).slice(0, 8) + '01', 0);
    assert.equal(d.dues.find((r) => r.due_date === nextM).status, 'paid');
    assert.equal(d.client.sub.next_due, addD(addD(nextM, 32).slice(0, 8) + '01', 0));
  });
  await test('إلغاء تسجيل دفعة يُبقيها في السجل ويعيد الاستحقاق غير مدفوع', async () => {
    const pid = ok(await owner('GET', `/api/clients/${ah}`), 'g').payments[0].id;
    ok(await owner('POST', `/api/payments/${pid}/void`, { reason: 'سُجّلت بالخطأ' }), 'void');
    let d = ok(await owner('GET', `/api/clients/${ah}`), 'g');
    assert.ok(d.payments.find((p) => p.id === pid).voided_at, 'kept in log'); assert.equal(d.payments.length, 3);
    const nextM = addD(ms, 32).slice(0, 8) + '01'; assert.equal(d.client.sub.next_due, nextM);
    const det = ok(await owner('GET', `/api/payments/${pid}`), 'det'); assert.ok(det.history.some((h) => h.action === 'إلغاء تسجيل دفعة'));
    const dash = ok(await owner('GET', '/api/dashboard'), 'dash');
    ok(await owner('POST', `/api/payments/${pid}/restore`, {}), 'restore');
    d = ok(await owner('GET', `/api/clients/${ah}`), 'g'); assert.equal(d.client.sub.next_due, addD(nextM, 32).slice(0, 8) + '01');
    const dash2 = ok(await owner('GET', '/api/dashboard'), 'dash2'); assert.equal(Math.round(dash2.stats.received_today - dash.stats.received_today), 2500, 'voided excluded from totals');
  });
  await test('تعديل مبلغ/تاريخ دفعة لا يغيّر دورة الاشتراك', async () => {
    const d0 = ok(await owner('GET', `/api/clients/${ah}`), 'g'); const before = d0.client.sub.next_due;
    const p = d0.payments.find((x) => x.prev_due_date === prevM);
    ok(await owner('PUT', `/api/payments/${p.id}`, { amount: 2500, date: addD(prevM, 4) <= today ? addD(prevM, 4) : today }), 'edit');
    const d = ok(await owner('GET', `/api/clients/${ah}`), 'g'); assert.equal(d.client.sub.next_due, before);
  });
  await test('قائمة المستحقات: غير مدفوع / متأخر / مدفوع، وزر الدفع على أقدم مستحق فقط', async () => {
    const cid = ok(await owner('POST', '/api/clients', { name: 'بدون دفع', subscription: { sub_type: 'open', monthly_amount: 1000, start_date: prevM } }), 'c').id;
    const items = ok(await owner('GET', '/api/dues'), 'dues').items.filter((x) => x.client_id === cid);
    assert.equal(items[0].due_date, prevM); assert.equal(items[0].status, 'late'); assert.equal(items[0].payable, true);
    assert.ok(items.slice(1).every((x) => !x.payable), 'only the oldest unpaid is payable');
    const all = ok(await owner('GET', '/api/dues'), 'dues').items; const mine = all.filter((x) => x.client_id === ah);
    assert.ok(mine.some((x) => x.status === 'paid' && x.paid_date)); assert.equal(mine.filter((x) => x.payable).length, 1);
  });
  await test('إيقاف الاشتراك يخرجه من المستحقات، والتجميد يوقف الاستحقاقات', async () => {
    const c1 = ok(await owner('POST', '/api/clients', { name: 'موقوف دورة', subscription: { sub_type: 'open', monthly_amount: 900, start_date: prevM } }), 'c').id;
    ok(await owner('POST', `/api/clients/${c1}/stop`, {}), 'stop');
    assert.ok(!ok(await owner('GET', '/api/dues'), 'd').items.some((x) => x.client_id === c1));
    const c2 = ok(await owner('POST', '/api/clients', { name: 'مجمد دورة', subscription: { sub_type: 'open', monthly_amount: 900, start_date: ms } }), 'c').id;
    ok(await owner('POST', `/api/clients/${c2}/freeze`, { start_date: ms }), 'freeze');
    const fr = ok(await owner('GET', '/api/dues'), 'd').items.filter((x) => x.client_id === c2);
    assert.ok(fr.every((x) => x.status === 'frozen' && !x.payable));
  });
  await test('موعد محدد يدويًا يتقدم بالدورة عند الدفع وليس بتاريخ الدفع', async () => {
    const c = ok(await owner('POST', '/api/clients', { name: 'موعد يدوي', subscription: { sub_type: 'open', monthly_amount: 500, start_date: prevM, pay_day: 10, first_due_date: addD(prevM, 9) } }), 'c').id;
    const sid = ok(await owner('GET', `/api/clients/${c}`), 'g').client.sub.id;
    ok(await owner('PUT', `/api/subscriptions/${sid}/next-due`, { date: addD(ms, 9) }), 'override');
    ok(await owner('POST', `/api/clients/${c}/payments`, { amount: 500, date: today }), 'pay');
    const nd = ok(await owner('GET', `/api/clients/${c}`), 'g').client.sub.next_due;
    assert.equal(nd, addD(addD(ms, 32).slice(0, 8) + '01', 9));
  });

  console.log('\nv2.0 — إيصالات الدفع PDF');
  await test('إيصال الدفع المتأخر: تاريخ الدفع الفعلي والاستحقاق القادم من الدورة', async () => {
    const c = ok(await owner('POST', '/api/clients', { name: 'عميل الإيصال', store_name: 'متجر الإيصال', phone: '0503334444', subscription: { sub_type: 'open', monthly_amount: 1200, start_date: prevM } }), 'c').id;
    const paidOn = addD(prevM, 1);  // due on the 1st, transferred on the 2nd
    const r = ok(await owner('POST', `/api/clients/${c}/payments`, { amount: 1200, date: paidOn, client_key: 'rc-1' }), 'pay');
    assert.match(r.receipt_no, /^MB-\d{5}$/); assert.equal(r.next_due, ms);
    const d1 = ok(await owner('GET', `/api/payments/${r.id}/receipt-doc`), 'doc');
    assert.equal(d1.receipt.date, paidOn); assert.equal(d1.receipt.cover_from, prevM); assert.equal(d1.receipt.cover_to, addD(ms, -1));
    assert.equal(d1.receipt.next_due, ms, 'next due follows the cycle (1st), not payment date + 30');
    assert.equal(d1.client.name, 'عميل الإيصال'); assert.equal(d1.client.store_name, 'متجر الإيصال'); assert.ok(d1.sub.cycle.includes('يوم 1'));
    assert.ok(d1.receipt.issued_at);
    const d2 = ok(await owner('GET', `/api/payments/${r.id}/receipt-doc`), 'doc again');
    assert.equal(d2.receipt.issued_at, d1.receipt.issued_at, 'first issue date kept'); assert.equal(d2.receipt.receipt_no, r.receipt_no);
    // a second payment gets its own receipt; the first one is unchanged
    const r2 = ok(await owner('POST', `/api/clients/${c}/payments`, { amount: 1200, date: today, client_key: 'rc-2' }), 'pay2');
    assert.notEqual(r2.receipt_no, r.receipt_no);
    const d2b = ok(await owner('GET', `/api/payments/${r2.id}/receipt-doc`), 'doc2');
    assert.equal(d2b.receipt.cover_from, ms); assert.equal(d2b.receipt.next_due, addD(addD(ms, 32).slice(0, 8) + '01', 0));
    const again = ok(await owner('GET', `/api/payments/${r.id}/receipt-doc`), 'doc1 again');
    assert.equal(again.receipt.next_due, ms); assert.equal(again.receipt.cover_from, prevM);
    // editing the payment date keeps the receipt number and the cycle
    ok(await owner('PUT', `/api/payments/${r.id}`, { amount: 1200, date: addD(prevM, 4) }), 'edit');
    const e = ok(await owner('GET', `/api/payments/${r.id}/receipt-doc`), 'doc edit');
    assert.equal(e.receipt.receipt_no, r.receipt_no); assert.equal(e.receipt.date, addD(prevM, 4)); assert.equal(e.receipt.next_due, ms);
    const nos = ok(await owner('GET', '/api/payments'), 'list').items.map((p) => p.receipt_no);
    assert.equal(new Set(nos).size, nos.length, 'receipt numbers unique');
    const log = ok(await owner('GET', `/api/payments/${r.id}`), 'det').history; assert.ok(log.some((h) => h.action === 'إصدار إيصال دفع'));
  });
  await test('الإيصالات تحتاج صلاحية عرض المدفوعات', async () => {
    const pid = ok(await owner('GET', '/api/payments'), 'l').items[0].id;
    assert.equal((await anon('GET', `/api/payments/${pid}/receipt-doc`)).status, 401);
  });

  console.log('\nv2.1 — التقارير والإيصالات الصادرة');
  await test('حفظ الملفات الصادرة، منع التكرار، التحميل، روابط المشاركة والصلاحيات', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2_000_000, 65), Buffer.from('\n%%EOF')]);  // > 1 chunk
    const data = pdf.toString('base64');
    const pid = ok(await owner('GET', '/api/payments'), 'l').items.find((p) => p.client_id === clientId)?.id || 'x';
    const meta = { category: 'receipt', title: 'إيصال دفع MB-TEST', filename: 'إيصال.pdf', source_type: 'payment', source_id: pid, fingerprint: 'fp1', amount: 1500, pay_date: today, next_due: today, ref_no: 'MB-TEST', data };
    const a = ok(await owner('POST', `/api/clients/${clientId}/files`, meta), 'upload').file;
    assert.equal(a.category, 'receipt'); assert.ok(a.size > 1_900_000);
    const again = ok(await owner('POST', `/api/clients/${clientId}/files`, meta), 'dup');
    assert.ok(again.existing); assert.equal(again.file.id, a.id);
    const b = ok(await owner('POST', `/api/clients/${clientId}/files`, { ...meta, fingerprint: 'fp2' }), 'new version').file;
    assert.notEqual(b.id, a.id, 'changed content → a new independent copy');
    ok(await owner('POST', `/api/clients/${clientId}/files`, { category: 'views', title: 'تقرير مشاهدات', filename: 'r.pdf', period_from: today, period_to: today, data: Buffer.from('%PDF-1.4 small').toString('base64') }), 'report');
    assert.equal((await owner('POST', `/api/clients/${clientId}/files`, { category: 'other', title: 'x', data: Buffer.from('not a pdf').toString('base64') })).status, 400);
    const list = ok(await owner('GET', `/api/clients/${clientId}/files`), 'list').items;
    assert.equal(list.length, 3); assert.ok(!('fingerprint' in list[0]) && !('share_hash' in list[0]));
    assert.equal(ok(await owner('GET', `/api/clients/${clientId}`), 'client').files.length, 3);
    const dl = await owner('GET', `/api/files/${a.id}/pdf?dl=1`, undefined, true);
    assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'application/pdf');
    assert.ok(dl.headers.get('content-disposition').startsWith('attachment'));
    assert.ok(Buffer.from(await dl.arrayBuffer()).equals(pdf), 'stored file is byte-identical');
    // permissions: not signed in → 401; staff without payments.view can't see receipts
    assert.equal((await anon('GET', `/api/files/${a.id}/pdf`)).status, 401);
    const st2 = client();
    ok(await owner('POST', '/api/users', { username: 'staff_files', password: 'staff-password-2', display_name: 'موظف ملفات', role: 'followup' }), 'u2');
    ok(await st2('POST', '/api/auth/login', { username: 'staff_files', password: 'staff-password-2' }), 'login2');
    assert.equal((await st2('GET', `/api/files/${a.id}/pdf`)).status, 403);
    const sl = await st2('GET', `/api/clients/${clientId}/files`); if (sl.status === 200) assert.ok(!sl.data.items.some((f) => f.category === 'receipt'));
    assert.equal((await st2('DELETE', `/api/files/${a.id}`)).status, 403);
    // share link: opens that one file only, without login; stopped → 404
    const sh = ok(await owner('POST', `/api/files/${a.id}/share`, { days: 1 }), 'share');
    const path = new URL(sh.url).pathname; assert.match(path, /^\/f\/[A-Za-z0-9_-]{30,}$/);
    const pub = await fetch(BASE + path); assert.equal(pub.status, 200); assert.equal(pub.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await pub.arrayBuffer()).length, pdf.length);
    assert.equal((await fetch(BASE + '/f/' + 'A'.repeat(32))).status, 404);
    assert.ok(ok(await owner('GET', `/api/clients/${clientId}/files`), 'l2').items.find((f) => f.id === a.id).share_active);
    ok(await owner('DELETE', `/api/files/${a.id}/share`), 'stop');
    assert.equal((await fetch(BASE + path)).status, 404);
    // the old link stops when a new one is made
    const s1 = new URL(ok(await owner('POST', `/api/files/${b.id}/share`, {}), 's1').url).pathname;
    const s2 = new URL(ok(await owner('POST', `/api/files/${b.id}/share`, {}), 's2').url).pathname;
    assert.equal((await fetch(BASE + s1)).status, 404); assert.equal((await fetch(BASE + s2)).status, 200);
    // owner can remove a copy; the others stay
    ok(await owner('DELETE', `/api/files/${b.id}`), 'del');
    assert.equal(ok(await owner('GET', `/api/clients/${clientId}/files`), 'l3').items.length, 2);
    assert.equal((await fetch(BASE + s2)).status, 404);
  });

  console.log('\nv2.2 — حراج ودورات المراجعة المحفوظة');
  await test('حراج: الحالة تُحفظ في قاعدة البيانات مع التاريخ والسجل', async () => {
    const h0 = ok(await owner('GET', '/api/haraj'), 'get');
    assert.equal(h0.current, null, 'no status until the user records one');
    const h1 = ok(await owner('POST', '/api/haraj', { status: 'updated' }), 'updated');
    assert.equal(h1.current.status, 'updated'); assert.ok(Date.now() - Date.parse(h1.current.created_at) < 60000, 'date/time recorded automatically');
    const again = ok(await owner('GET', '/api/haraj'), 'reload');
    assert.equal(again.current.status, 'updated', 'persists after reload'); assert.equal(again.current.id, h1.current.id);
    const h2 = ok(await owner('POST', '/api/haraj', { status: 'not_updated' }), 'not');
    assert.equal(h2.current.status, 'not_updated'); assert.equal(h2.last_updated.id, h1.current.id, 'last real update kept');
    assert.equal(h2.history.length, 2);
    assert.equal((await owner('POST', '/api/haraj', { status: 'maybe' })).status, 400);
    assert.equal((await anon('GET', '/api/haraj')).status, 401);
    ok(await owner('POST', '/api/haraj', { status: 'updated' }), 'back to updated');
    const dash = ok(await owner('GET', '/api/dashboard'), 'dash'); assert.equal(dash.haraj.current.status, 'updated');
  });

  const D = (k) => addD(today, 30 + k);  // simulated future days
  let roundA, items50;
  await test('المراجعة: لا تُنشأ دورة تلقائيًا — فقط بزر «بدء مراجعة جديدة»', async () => {
    FAKE_TODAY = D(0);
    const r0 = ok(await owner('GET', '/api/review/round'), 'r0');
    if (r0.round?.status === 'active') ok(await owner('POST', '/api/review/round/finish', {}), 'close old round');
    for (let i = 1; i <= 50; i++) ok(await owner('POST', '/api/clients', { name: `مراجعة ${String(i).padStart(2, '0')}`, followup_every: 1 }), 'c' + i);
    FAKE_TODAY = D(1);
    const g = ok(await owner('GET', '/api/review/round'), 'g');
    assert.notEqual(g.round?.status, 'active', 'a new day never starts a round by itself'); assert.equal(g.can_start, true);
    const before = g.history.length;
    const st = ok(await owner('POST', '/api/review/round/start', {}), 'start').round;
    assert.equal(st.status, 'active'); assert.equal(st.reviewed, 0); assert.equal(st.stop.number, 1); assert.equal(st.total, g.clients_now);
    assert.equal((await owner('POST', '/api/review/round/start', {})).status, 400, 'second start while active is refused');
    const h = ok(await owner('GET', '/api/review/round'), 'h');
    assert.equal(h.history.length, before + 1, 'exactly one new round'); assert.equal(h.history.filter((x) => x.status === 'active').length, 1);
    assert.equal(new Set(h.round.items.map((x) => x.client_id)).size, h.round.items.length, 'no duplicate clients');
  });
  await test('المراجعة: 50 عميل — مراجعة 20 ثم خروج ودخول اليوم التالي بعد منتصف الليل → العميل رقم 21', async () => {
    const r1 = ok(await owner('GET', '/api/review/round'), 'r1').round;
    assert.equal(r1.status, 'active'); assert.equal(r1.reviewed, 0); assert.equal(r1.stop.number, 1);
    roundA = r1.id; items50 = r1.items;
    assert.ok(r1.total >= 50);
    for (const it of items50.slice(0, 20)) ok(await owner('POST', '/api/followups', { client_id: it.client_id, rating: 'good' }), 'review');
    ok(await owner('PUT', '/api/review/round/position', { client_id: items50[20].client_id }), 'stopped at #21');
    ok(await owner('POST', '/api/auth/logout', {}), 'logout');
    const dev2 = client();
    ok(await dev2('POST', '/api/auth/login', { username: 'owner', password: 'very-strong-pass' }), 'login');
    FAKE_TODAY = D(2);
    const r2 = ok(await dev2('GET', '/api/review/round'), 'r2').round;
    assert.equal(r2.id, roundA, 'same round — a new day does not reset it');
    assert.equal(r2.reviewed, 20); assert.equal(r2.remaining, r1.total - 20);
    assert.equal(r2.stop.number, 21); assert.equal(r2.stop.client_id, items50[20].client_id);
    assert.ok(r2.items.slice(0, 20).every((x) => x.status === 'reviewed') && r2.items.slice(20).every((x) => x.status === 'pending'));
    const dash = ok(await dev2('GET', '/api/dashboard'), 'dash');
    assert.equal(dash.review[0].id, items50[20].client_id, 'dashboard continues from #21');
    ok(await owner('POST', '/api/auth/login', { username: 'owner', password: 'very-strong-pass' }), 'relogin');
  });
  await test('عدم إنهاء المهمة: تمر أيام ولا يُصفَّر شيء', async () => {
    FAKE_TODAY = D(6);
    const r = ok(await owner('GET', '/api/review/round'), 'r').round;
    assert.equal(r.id, roundA); assert.equal(r.reviewed, 20); assert.equal(r.stop.number, 21); assert.ok(r.days_open >= 5);
  });
  let fullTotal;
  await test('مراجعة جميع العملاء → حالة مكتملة تلقائيًا، ولا دورة جديدة في الأيام التالية', async () => {
    const r = ok(await owner('GET', '/api/review/round'), 'r').round;
    for (const it of r.items.filter((x) => x.status === 'pending')) ok(await owner('POST', '/api/followups', { client_id: it.client_id }), 'review rest');
    const full = ok(await owner('GET', '/api/review/round'), 'full');
    fullTotal = full.round.total;
    assert.equal(full.round.id, roundA); assert.equal(full.round.status, 'completed'); assert.equal(full.round.reviewed, full.round.total); assert.equal(full.round.percent, 100);
    assert.ok(full.round.completed_at); assert.equal(full.can_start, true); assert.equal(full.can_reopen, false, 'a fully reviewed round cannot be reopened');
    assert.equal((await owner('POST', '/api/review/round/finish', {})).status, 400);
    assert.equal((await owner('POST', '/api/review/round/reopen', {})).status, 400);
    FAKE_TODAY = D(9);
    const later = ok(await owner('GET', '/api/review/round'), 'later');
    assert.equal(later.round.id, roundA, 'still the completed round — nothing automatic'); assert.equal(later.round.status, 'completed');
    const dash = ok(await owner('GET', '/api/dashboard'), 'dash'); assert.equal(dash.review_round.status, 'completed'); assert.equal(dash.review.length, 0);
  });
  let roundB;
  await test('بدء مراجعة جديدة → دورة لجميع العملاء من 0 ومن العميل الأول، والسابقة محفوظة', async () => {
    const st = ok(await owner('POST', '/api/review/round/start', {}), 'start').round;
    roundB = st.id;
    assert.notEqual(st.id, roundA); assert.equal(st.reviewed, 0); assert.equal(st.remaining, st.total); assert.equal(st.stop.number, 1);
    assert.equal(st.items[0].status, 'pending'); assert.ok(st.items.every((x) => x.status === 'pending'));
    const g = ok(await owner('GET', '/api/review/round'), 'g');
    assert.equal(g.round.id, roundB); assert.equal(g.round.number, g.history.find((x) => x.id === roundA).number + 1);
    const old = g.history.find((h) => h.id === roundA);
    assert.equal(old.status, 'completed'); assert.equal(old.reviewed, fullTotal); assert.equal(old.total, fullTotal, 'previous round kept with its counts');
    const det = ok(await owner('GET', `/api/review/rounds/${roundA}`), 'old detail').round;
    assert.equal(det.items.filter((x) => x.status === 'reviewed').length, fullTotal, 'per-client status of old rounds kept');
    assert.ok(det.items.every((x) => x.reviewed_at));
  });
  await test('إنهاء بالخطأ: إعادة الفتح في نفس اليوم، وحذف متابعة يعيد العميل للمتبقين', async () => {
    const r = ok(await owner('GET', '/api/review/round'), 'r').round;
    const fu = ok(await owner('POST', '/api/followups', { client_id: r.items[0].client_id }), 'fu').id;
    assert.equal(ok(await owner('GET', '/api/review/round'), 'r1').round.reviewed, 1);
    ok(await owner('DELETE', `/api/followups/${fu}`), 'del fu');
    assert.equal(ok(await owner('GET', '/api/review/round'), 'r2').round.reviewed, 0);
    ok(await owner('POST', '/api/review/round/finish', {}), 'finish partial');
    const f = ok(await owner('GET', '/api/review/round'), 'f');
    assert.equal(f.round.status, 'completed'); assert.equal(f.can_reopen, true); assert.equal(f.can_start, true);
    ok(await owner('POST', '/api/review/round/reopen', {}), 'reopen');
    assert.equal(ok(await owner('GET', '/api/review/round'), 'r3').round.id, r.id);
    ok(await owner('POST', '/api/review/round/finish', {}), 'finish2');
    FAKE_TODAY = D(10);
    assert.equal((await owner('POST', '/api/review/round/reopen', {})).status, 400, 'no reopen on a later day');
  });
  await test('دورات متتالية: 3 دورات دون فقدان بيانات أو تكرار', async () => {
    const ids = new Set([roundA, roundB]);
    for (let k = 0; k < 3; k++) {
      const st = ok(await owner('POST', '/api/review/round/start', {}), 'start' + k).round;
      assert.ok(!ids.has(st.id)); ids.add(st.id); assert.equal(st.reviewed, 0);
      for (const it of st.items.slice(0, 2)) ok(await owner('POST', '/api/followups', { client_id: it.client_id }), 'rv');
      if (k < 2) ok(await owner('POST', '/api/review/round/finish', {}), 'fin' + k);
    }
    const g = ok(await owner('GET', '/api/review/round'), 'g');
    assert.equal(g.round.reviewed, 2); assert.equal(g.round.status, 'active');
    for (const id of ids) assert.equal(g.history.filter((h) => h.id === id).length, 1, 'each round listed once');
    assert.equal(g.history.find((h) => h.id === roundA).reviewed, fullTotal, 'first round untouched');
    const nums = g.history.map((h) => h.number); assert.equal(new Set(nums).size, nums.length, 'unique round numbers');
  });
  await test('العملاء الجدد ينضمون لنهاية الدورة النشطة', async () => {
    const r = ok(await owner('GET', '/api/review/round'), 'r').round;
    const nc = ok(await owner('POST', '/api/clients', { name: 'عميل جديد أثناء الدورة' }), 'nc').id;
    const r2 = ok(await owner('GET', '/api/review/round'), 'r2').round;
    assert.equal(r2.total, r.total + 1); assert.equal(r2.items[r2.items.length - 1].client_id, nc);
    FAKE_TODAY = null;
  });

  console.log('\nv2.3 — تجميد مرن وفك التجميد في أي وقت');
  const FD = (k) => addD(today, 60 + k);  // simulated days
  const freezes = async (id) => ok(await owner('GET', `/api/clients/${id}`), 'g').freezes;
  const subOf = async (id) => ok(await owner('GET', `/api/clients/${id}`), 'g').client.sub;
  let fz1;
  await test('تجميد بدون مدة: العد يتوقف، وفك التجميد الآن يعيده نشطًا ويضيف أيام التجميد بالضبط', async () => {
    FAKE_TODAY = FD(0);
    fz1 = ok(await owner('POST', '/api/clients', { name: 'تجميد مرن', subscription: { start_date: FD(0), duration_months: 3, amount: 3000 } }), 'c').id;
    FAKE_TODAY = FD(10);
    const s0 = await subOf(fz1); const left0 = s0.days_left, end0 = s0.end_date;
    const fr = ok(await owner('POST', `/api/clients/${fz1}/freeze`, { reason: 'سفر' }), 'freeze');
    assert.equal(fr.expected_end_date, null, 'no mandatory duration'); assert.equal(fr.start_date, FD(10));
    FAKE_TODAY = FD(17);
    const g = ok(await owner('GET', `/api/clients/${fz1}`), 'g');
    assert.equal(g.client.status, 'frozen'); assert.equal(g.client.sub.state, 'frozen');
    assert.equal(g.client.sub.days_left, left0, 'remaining days do not decrease while frozen');
    assert.equal(g.client.sub.freeze.days, 7); assert.equal(g.client.sub.freeze.projected_end, addD(end0, 7));
    const u = ok(await owner('POST', `/api/clients/${fz1}/unfreeze`, {}), 'unfreeze now');
    assert.equal(u.days, 7); assert.equal(u.end_after, addD(end0, 7)); assert.equal(u.end_date, FD(17));
    const a = ok(await owner('GET', `/api/clients/${fz1}`), 'a');
    assert.equal(a.client.status, 'active'); assert.equal(a.client.sub.status, 'active'); assert.equal(a.client.sub.end_date, addD(end0, 7));
    assert.equal(a.client.sub.days_left, left0, 'no day lost and none counted twice');
    assert.equal(a.client.sub.freeze, null);
    const f0 = a.freezes[0]; assert.equal(f0.actual_days, 7); assert.equal(f0.unfreeze_mode, 'manual'); assert.ok(f0.unfrozen_at && f0.created_at);
    FAKE_TODAY = FD(20);
    assert.equal((await subOf(fz1)).days_left, left0 - 3, 'counting resumes after unfreeze');
  });
  await test('فك التجميد قبل التاريخ المتوقع: يُحتسب الفعلي فقط', async () => {
    FAKE_TODAY = FD(20);
    const end0 = (await subOf(fz1)).end_date;
    ok(await owner('POST', `/api/clients/${fz1}/freeze`, { expected_end_date: FD(40) }), 'freeze with expected date');
    FAKE_TODAY = FD(23);
    const g = await subOf(fz1); assert.equal(g.freeze.expected_end_date, FD(40)); assert.equal(g.freeze.auto_unfreeze, false);
    const u = ok(await owner('POST', `/api/clients/${fz1}/unfreeze`, {}), 'early');
    assert.equal(u.days, 3); assert.equal(u.end_after, addD(end0, 3), 'only the 3 real days, not the expected 20');
    assert.equal((await freezes(fz1)).length, 2, 'previous freezes kept');
  });
  await test('التاريخ المتوقع بدون تفعيل تلقائي: لا يُفك تلقائيًا، ويظهر تنبيه', async () => {
    FAKE_TODAY = FD(30);
    ok(await owner('POST', `/api/clients/${fz1}/freeze`, { expected_end_date: FD(33) }), 'f');
    FAKE_TODAY = FD(36);
    const d = ok(await owner('GET', '/api/dashboard'), 'dash');
    assert.equal((await subOf(fz1)).status, 'frozen', 'still frozen after the expected date');
    assert.ok(d.alerts.some((x) => x.type === 'unfreeze_due' && x.client_id === fz1));
    const end0 = (await subOf(fz1)).end_date;
    const u = ok(await owner('POST', `/api/clients/${fz1}/unfreeze`, {}), 'u'); assert.equal(u.days, 6); assert.equal(u.end_after, addD(end0, 6));
  });
  await test('فك تلقائي فقط عند تفعيله: في التاريخ المتوقع وبأيامه الفعلية', async () => {
    FAKE_TODAY = FD(40);
    const end0 = (await subOf(fz1)).end_date;
    ok(await owner('POST', `/api/clients/${fz1}/freeze`, { expected_end_date: FD(44), auto_unfreeze: true }), 'f');
    FAKE_TODAY = FD(43);
    assert.equal((await subOf(fz1)).status, 'frozen');
    FAKE_TODAY = FD(46);  // opened two days after the expected date — unfreezes on the expected date itself
    ok(await owner('GET', '/api/dashboard'), 'dash');
    const g = ok(await owner('GET', `/api/clients/${fz1}`), 'g');
    assert.equal(g.client.status, 'active'); assert.equal(g.client.sub.end_date, addD(end0, 4));
    assert.equal(g.freezes[0].unfreeze_mode, 'auto'); assert.equal(g.freezes[0].end_date, FD(44)); assert.equal(g.freezes[0].actual_days, 4);
    ok(await owner('GET', '/api/dashboard'), 'again');
    assert.equal((await subOf(fz1)).end_date, addD(end0, 4), 'auto unfreeze runs once');
  });
  await test('تعديل التاريخ المتوقع وإلغاؤه، والتحقق من التواريخ', async () => {
    FAKE_TODAY = FD(50);
    assert.equal((await owner('POST', `/api/clients/${fz1}/freeze`, { start_date: FD(55) })).status, 400, 'no future start');
    assert.equal((await owner('POST', `/api/clients/${fz1}/freeze`, { expected_end_date: FD(50) })).status, 400, 'expected must be after start');
    ok(await owner('POST', `/api/clients/${fz1}/freeze`, { expected_end_date: FD(60), auto_unfreeze: true }), 'f');
    ok(await owner('PUT', `/api/clients/${fz1}/freeze`, { expected_end_date: null }), 'clear');
    let z = (await subOf(fz1)).freeze; assert.equal(z.expected_end_date, null); assert.equal(z.auto_unfreeze, false);
    ok(await owner('PUT', `/api/clients/${fz1}/freeze`, { expected_end_date: FD(58), auto_unfreeze: false }), 'set');
    z = (await subOf(fz1)).freeze; assert.equal(z.expected_end_date, FD(58));
    FAKE_TODAY = FD(52);
    assert.equal((await owner('POST', `/api/clients/${fz1}/unfreeze`, { end_date: FD(53) })).status, 400, 'no future unfreeze date');
    assert.equal((await owner('POST', `/api/clients/${fz1}/unfreeze`, { end_date: FD(49) })).status, 400, 'not before the freeze');
    const end0 = (await subOf(fz1)).end_date;
    const u = ok(await owner('POST', `/api/clients/${fz1}/unfreeze`, { end_date: FD(51) }), 'backdated'); assert.equal(u.days, 1); assert.equal(u.end_after, addD(end0, 1));
  });
  await test('ضغطتان متزامنتان على «فك التجميد الآن» لا تمددان الاشتراك مرتين', async () => {
    FAKE_TODAY = FD(60);
    ok(await owner('POST', `/api/clients/${fz1}/freeze`, {}), 'f');
    FAKE_TODAY = FD(65);
    const end0 = (await subOf(fz1)).end_date;
    const rs = await Promise.all([owner('POST', `/api/clients/${fz1}/unfreeze`, {}), owner('POST', `/api/clients/${fz1}/unfreeze`, {})]);
    assert.equal(rs.filter((r) => r.status === 200).length, 1); assert.equal(rs.filter((r) => r.status === 400).length, 1);
    assert.equal((await subOf(fz1)).end_date, addD(end0, 5), 'extended exactly once');
    const fs = await freezes(fz1);
    assert.equal(fs.length, 6, 'all six freezes kept in history'); assert.ok(fs.every((f) => f.end_date && f.unfrozen_at));
    const log = ok(await owner('GET', `/api/activity?client_id=${fz1}`), 'log');
    const items = log.items || log;
    if (Array.isArray(items)) assert.ok(items.filter((x) => x.action === 'فك تجميد اشتراك').length >= 4);
  });
  await test('اشتراك شهري مفتوح: فك التجميد الآن يزيح المواعيد بأيام التجميد', async () => {
    FAKE_TODAY = FD(0);
    const oc = ok(await owner('POST', '/api/clients', { name: 'شهري تجميد مرن', subscription: { sub_type: 'open', monthly_amount: 700, start_date: FD(0) } }), 'c').id;
    ok(await owner('POST', `/api/clients/${oc}/payments`, { amount: 700, date: FD(0) }), 'pay');
    FAKE_TODAY = FD(5);
    const nd0 = (await subOf(oc)).next_due;
    ok(await owner('POST', `/api/clients/${oc}/freeze`, {}), 'f');
    FAKE_TODAY = FD(14);
    const frozen = await subOf(oc); assert.equal(frozen.next_due, null); assert.equal(frozen.pay_status, 'frozen');
    ok(await owner('POST', `/api/clients/${oc}/unfreeze`, {}), 'u');
    assert.equal((await subOf(oc)).next_due, addD(nd0, 9));
    FAKE_TODAY = null;
  });

  console.log('\nتدقيق شامل — حماية وأداء');
  await test('دفعة مماثلة خلال دقائق تطلب تأكيدًا، ونقرة مزدوجة لا تكرر', async () => {
    const id = ok(await owner('POST', '/api/clients', { name: 'تكرار دفعة', subscription: { sub_type: 'open', monthly_amount: 900, start_date: prevM } }), 'c').id;
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 900, date: today, confirm_duplicate: false }), 'first');
    const again = await owner('POST', `/api/clients/${id}/payments`, { amount: 900, date: today, confirm_duplicate: false });
    assert.equal(again.status, 409); assert.equal(again.data.code, 'possible_duplicate');
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 900, date: today, confirm_duplicate: true }), 'confirmed second month');
    ok(await owner('POST', `/api/clients/${id}/payments`, { amount: 450, date: today, confirm_duplicate: false }), 'different amount is not a duplicate');
    const key = 'k-' + Date.now();
    const [a, b] = await Promise.all([owner('POST', `/api/clients/${id}/payments`, { amount: 77, date: today, client_key: key }), owner('POST', `/api/clients/${id}/payments`, { amount: 77, date: today, client_key: key })]);
    const pays = ok(await owner('GET', `/api/clients/${id}`), 'g').payments;
    assert.equal(pays.filter((p) => p.amount === 77).length, 1, 'double tap = one payment'); assert.ok(a.status === 200 || b.status === 200);
    assert.equal(pays.length, 4);
  });
  await test('قائمة العملاء المختصرة تتطلب صلاحية تعمل بالعملاء', async () => {
    const u = 'nolite' + Date.now().toString(36);
    ok(await owner('POST', '/api/users', { username: u, display_name: 'بدون صلاحيات', password: 'very-strong-pass-2', role: 'custom', permissions: [] }), 'user');
    const nu = client(); ok(await nu('POST', '/api/auth/login', { username: u, password: 'very-strong-pass-2' }), 'login');
    assert.equal((await nu('GET', '/api/clients/lite')).status, 403);
    assert.equal((await nu('GET', '/api/clients')).status, 403);
    assert.equal((await anon('GET', '/api/clients/lite')).status, 401);
    assert.equal((await owner('GET', '/api/clients/lite')).status, 200);
  });
  await test('الأداء: عدد رحلات قاعدة البيانات لكل طلب ضمن الحد', async () => {
    const trips = async (path) => { await owner('GET', path); const r = await owner('GET', path, undefined, true);  // steady state (the first call may do one-time writes)
      return Number(/"(\d+) round trips"/.exec(r.headers.get('server-timing') || '')?.[1]); };
    const limits = { '/api/dashboard': 11, [`/api/clients/${clientId}`]: 6, '/api/clients': 5, '/api/auth/me': 2, '/api/calendar': 10 };
    for (const [p, max] of Object.entries(limits)) { const n = await trips(p); assert.ok(n > 0 && n <= max, `${p}: ${n} round trips (max ${max}) — ${decodeURIComponent((await owner('GET', p, undefined, true)).headers.get('x-db-trace') || '')}`); }
  });

  console.log('\nلوحة التحكم والتقويم والبيانات التجريبية');
  await test('لوحة التحكم والرسوم', async () => {
    const d = ok(await owner('GET', '/api/dashboard'), 'd'); assert.ok(d.stats.clients_total >= 1);
    for (const r of ['today', 'week', 'month', '3m', '6m', 'year']) { const c = ok(await owner('GET', '/api/dashboard/charts?range=' + r), r); assert.equal(c.labels.length, c.collected.length); }
    const c = ok(await owner('GET', '/api/dashboard/charts?range=custom&from=2026-01-01&to=2026-03-31'), 'custom'); assert.equal(c.labels.length, 3);
  });
  await test('التقويم', async () => { const d = ok(await owner('GET', `/api/calendar?from=${today.slice(0, 8)}01&to=${today}`), 'cal'); assert.ok(Array.isArray(d.events)); });
  await test('إضافة وحذف البيانات التجريبية', async () => {
    ok(await owner('POST', '/api/demo/seed', {}), 'seed');
    assert.ok(ok(await owner('GET', '/api/demo/status'), 's').demo_clients === 8);
    ok(await owner('GET', '/api/dashboard'), 'dash with demo');
    ok(await owner('POST', '/api/demo/clear', {}), 'clear');
    assert.equal(ok(await owner('GET', '/api/demo/status'), 's').demo_clients, 0);
    assert.equal((await owner('GET', `/api/clients/${clientId}`)).status, 200, 'real data untouched');
  });
  await test('تصدير CSV', async () => { const r = await owner('GET', '/api/export/clients', undefined, true); assert.equal(r.status, 200); assert.ok((await r.text()).includes('متجر اختبار')); });
  await test('ترويسات الأمان', async () => { const r = await fetch(BASE + '/'); assert.ok(r.headers.get('content-security-policy')); assert.equal(r.headers.get('x-frame-options'), 'DENY'); });

  console.log('\nموصّل Claude (قراءة فقط)');
  {
    const CB = 'https://claude.ai/api/mcp/auth_callback', RES = BASE + '/mcp', { createHash, randomBytes } = await import('node:crypto');
    const post = (path, o, h = {}) => fetch(BASE + path, { method: 'POST', redirect: 'manual', body: new URLSearchParams(o), headers: { 'content-type': 'application/x-www-form-urlencoded', ...h } });
    const pk = () => { const v = randomBytes(32).toString('base64url'); return { v, c: createHash('sha256').update(v).digest('base64url') }; };
    const cid = 'claude_test', ask = (c, x = {}) => ({ response_type: 'code', client_id: cid, redirect_uri: CB, code_challenge: c, code_challenge_method: 'S256', state: 'st"1', scope: 'read', resource: RES, ...x });
    const connect = async (u = 'owner', pw = 'very-strong-pass') => { const k = pk(), r = await post('/oauth/authorize', { ...ask(k.c), username: u, password: pw }); return { k, r, code: r.status === 303 ? new URL(r.headers.get('location')).searchParams.get('code') : null }; };
    const swap = (code, v, x = {}) => post('/oauth/token', { grant_type: 'authorization_code', code, code_verifier: v, redirect_uri: CB, client_id: cid, ...x });
    const mcp = async (tk, method, params, x = {}) => { const r = await fetch(RES, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(tk ? { authorization: 'Bearer ' + tk } : {}), ...x }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return { status: r.status, h: r.headers, d: await r.json().catch(() => null) }; };
    const call = async (tk, name, args = {}) => { const r = await mcp(tk, 'tools/call', { name, arguments: args }); return { err: r.d.result?.isError || r.d.error, data: r.d.result?.isError ? r.d.result.content[0].text : r.d.result && JSON.parse(r.d.result.content[0].text), raw: JSON.stringify(r.d) }; };
    let tk, rt;
    await test('بيانات الاكتشاف وطلب الدخول', async () => {
      const r = await mcp(null, 'tools/list'); assert.equal(r.status, 401); const m = await (await fetch(/resource_metadata="([^"]+)"/.exec(r.h.get('www-authenticate'))[1])).json(); assert.equal(m.resource, RES);
      const a = await (await fetch(BASE + '/.well-known/oauth-authorization-server')).json(); assert.deepEqual(a.code_challenge_methods_supported, ['S256']); assert.equal(a.token_endpoint, BASE + '/oauth/token');
    });
    await test('التسجيل يقبل عناوين Claude فقط', async () => {
      const g = (u) => fetch(BASE + '/oauth/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [u] }) }); assert.equal((await g(CB)).status, 201); for (const u of ['https://evil.example/cb', 'https://claude.ai.evil.com/api/mcp/auth_callback', CB + '/../x']) assert.equal((await g(u)).status, 400);
    });
    await test('صفحة الموافقة: لا إعادة توجيه لعنوان غريب، ولا حقن HTML', async () => {
      const g = (o) => fetch(BASE + '/oauth/authorize?' + new URLSearchParams(o), { redirect: 'manual' }); assert.equal((await g(ask(pk().c, { redirect_uri: 'https://evil.example' }))).status, 400); assert.equal((await g(ask(pk().c, { code_challenge_method: 'plain' }))).status, 400); assert.equal((await g(ask(pk().c, { resource: 'https://other.example/mcp' }))).status, 400);
      const r = await g(ask(pk().c, { state: '"><script>x</script>' })), h = await r.text(); assert.equal(r.status, 200); assert.ok(!h.includes('<script>')); assert.match(r.headers.get('content-security-policy'), /form-action 'self' https:\/\/claude\.ai/);
    });
    await test('كلمة مرور خاطئة أو مستخدم غير مالك لا يربط', async () => {
      assert.equal((await connect('owner', 'wrong-wrong')).r.status, 401);
      ok(await owner('POST', '/api/users', { username: 'connstaff', display_name: 'موظف', password: 'staff-strong-pass', role: 'admin' }), 'user'); assert.equal((await connect('connstaff', 'staff-strong-pass')).r.status, 403);
      assert.equal((await post('/oauth/authorize', { ...ask(pk().c), username: 'owner', password: 'very-strong-pass' }, { origin: 'https://evil.example' })).status, 403);
    });
    await test('PKCE والرمز لمرة واحدة', async () => {
      let c = await connect(); assert.equal((await swap(c.code, pk().v)).status, 400); assert.equal((await swap(c.code, c.k.v)).status, 400, 'code burnt after a wrong verifier');
      c = await connect(); const two = await Promise.all([swap(c.code, c.k.v), swap(c.code, c.k.v)]); assert.deepEqual(two.map((r) => r.status).sort(), [200, 400]); const d = await two.find((r) => r.status === 200).json(); tk = d.access_token; rt = d.refresh_token; assert.equal(new URL(c.r.headers.get('location')).searchParams.get('state'), 'st"1');
    });
    await test('كل الأدوات للقراءة فقط وتعمل', async () => {
      const i = await mcp(tk, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }); assert.equal(i.d.result.protocolVersion, '2025-06-18');
      const l = (await mcp(tk, 'tools/list')).d.result.tools; assert.equal(l.length, 11); assert.ok(l.every((t) => t.annotations.readOnlyHint && t.inputSchema.type === 'object'));
      ok(await owner('POST', '/api/demo/seed', {}), 'seed'); for (const t of l) if (t.name !== 'get_client') { const r = await call(tk, t.name); assert.ok(!r.err, t.name + ' ' + r.raw.slice(0, 200)); }
      const cs = (await call(tk, 'list_clients', { filter: 'all' })).data; for (const c of cs.clients.slice(0, 9)) assert.ok(!(await call(tk, 'get_client', { client_id: c.id })).err);
    });
    await test('الأرقام تطابق التطبيق', async () => {
      const app = ok(await owner('GET', '/api/clients'), 'c'), list = app.items || app.clients, all = (await call(tk, 'list_clients', { filter: 'all', limit: 100 })).data; for (const c of all.clients) { const a = list.find((x) => x.id === c.id); if (a?.sub) { assert.equal(c.subscription.remaining, Math.round(a.sub.remaining * 100) / 100); assert.equal(c.subscription.next_due, a.sub.next_due || undefined); } }
      const p = (await call(tk, 'list_payments', { from: '2020-01-01', to: '2099-01-01', limit: 100 })).data; assert.ok(p.payments.length > 0); assert.ok(p.payments.every((x) => !x.voided));
    });
    await test('لا جوالات ولا خزنة ولا كلمات مرور في أي رد', async () => {
      const id = ok(await owner('POST', '/api/clients', { name: 'عميل الخصوصية', phone: '0577777777', email: 'private@x.test', notes: 'ملاحظة عادية\nكلمة المرور: Hunter2x\npassword = Zed9' }), 'c').id; let out = '';
      for (const [n, a] of [['get_client', { client_id: id }], ['list_clients', { filter: 'all', limit: 100 }], ['business_overview', {}], ['list_quotes', {}], ['list_trials', {}]]) out += (await call(tk, n, a)).raw;
      assert.ok(out.includes('ملاحظة عادية')); for (const s of ['0577777777', 'private@x.test', 'Hunter2x', 'Zed9', 'password_hash', '"phone"', '"email"', '"secret"']) assert.ok(!out.includes(s), s);
    });
    await test('مدخلات خاطئة ومحاولات حقن لا تكسر شيئًا', async () => {
      assert.ok((await call(tk, 'get_client', { client_id: "x' OR 1=1 --" })).err); assert.ok((await call(tk, 'list_payments', { from: "2026' --" })).err); assert.ok((await call(tk, 'list_clients', { filter: 'constructor' })).err); assert.equal((await call(tk, 'list_campaigns', { client_id: "' OR '1'='1" })).data.campaigns.length, 0); assert.equal((await mcp(tk, 'tools/call', { name: 'delete_client' })).d.error.code, -32602); assert.equal((await mcp(tk, 'tools/call', { name: 'toString' })).d.error.code, -32602);
    });
    await test('رمز الموصّل لا يفتح واجهة التطبيق، والعكس', async () => {
      assert.equal((await fetch(BASE + '/api/clients', { headers: { authorization: 'Bearer ' + tk } })).status, 401); assert.equal((await mcp(rt, 'ping')).status, 401); assert.equal((await mcp(tk, 'ping', {}, { origin: 'https://evil.example' })).status, 403); assert.equal((await fetch(RES, { headers: { authorization: 'Bearer ' + tk } })).status, 405);
    });
    await test('التجديد يعمل ويبدّل الرمز', async () => { const r = await post('/oauth/token', { grant_type: 'refresh_token', refresh_token: rt, client_id: cid }); assert.equal(r.status, 200); const d = await r.json(); assert.notEqual(d.refresh_token, rt); assert.ok((await mcp(d.access_token, 'ping')).d.result); assert.equal((await post('/oauth/token', { grant_type: 'refresh_token', refresh_token: d.refresh_token, client_id: 'other' })).status, 400); });
    await test('إلغاء الربط يوقف القراءة فورًا', async () => {
      const l = ok(await owner('GET', '/api/connector'), 'l'); assert.equal(l.url, RES); assert.equal(l.items.length, 1); assert.ok(l.items[0].last_used_at); assert.equal((await anon('GET', '/api/connector')).status, 401); ok(await owner('DELETE', '/api/connector/' + l.items[0].id), 'd'); assert.equal((await mcp(tk, 'ping')).status, 401);
      assert.ok(ok(await owner('GET', '/api/activity'), 'a').items.some((x) => x.action.includes('ربط Claude')));
    });
    await test('تغيير كلمة المرور يلغي الربط', async () => {
      const c = await connect(), d = await (await swap(c.code, c.k.v)).json(); assert.equal((await mcp(d.access_token, 'ping')).status, 200); ok(await owner('POST', '/api/auth/password', { current: 'very-strong-pass', next: 'another-strong-pass' }), 'p'); assert.equal((await mcp(d.access_token, 'ping')).status, 401); ok(await owner('POST', '/api/auth/password', { current: 'another-strong-pass', next: 'very-strong-pass' }), 'p2');
    });
    ok(await owner('POST', '/api/demo/clear', {}), 'clear');
  }
}

main().catch((e) => { console.error(e); failed++; }).finally(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed && process.env.SHOW_LOG) console.log(devLog.slice(-4000));
  try { process.kill(-dev.pid, 'SIGTERM'); } catch { dev.kill('SIGTERM'); }
  process.exit(failed ? 1 : 0);
});
