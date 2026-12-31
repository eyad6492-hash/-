// UI smoke test: boots a throwaway Worker, creates the owner through the real setup screen,
// loads demo data, visits every page at phone size and fails on any JS error.
// Run: npm run test:ui   (screenshots are written to ./screenshots, which is git-ignored)
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const PORT = 8798, BASE = `http://localhost:${PORT}`, STATE = '.wrangler/ui-state', OUT = 'screenshots';
const SETUP = 'ui-setup-token-123456';
fs.rmSync(STATE, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
execSync(`npx wrangler d1 migrations apply DB --local --persist-to ${STATE}`, { stdio: 'ignore' });
const dev = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', STATE, '--var', `SETUP_TOKEN:${SETUP}`, '--var', `VAULT_KEY:${Buffer.alloc(32, 3).toString('base64')}`], { stdio: 'ignore', detached: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/auth/status')).ok) break; } catch {} await wait(500); }

const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(`[pageerror] ${page.url()} ${e.message}`));
let expect500 = false;  // a deliberately simulated server failure (Haraj test)
page.on('console', (m) => { if (m.type() === 'error' && !(expect500 && m.text().includes('status of 500'))) errors.push(`[console] ${page.url()} ${m.text()}`); });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: process.env.FULL === '1' });

try {
  await page.goto(BASE + '/'); await page.waitForSelector('#setup', { timeout: 15000 }); await wait(500); await shot('00-setup');
  await page.fill('[name=setup_token]', SETUP); await page.fill('[name=display_name]', 'إياد'); await page.fill('[name=username]', 'owner');
  await page.fill('[name=password]', 'owner-password-1'); await page.fill('[name=password2]', 'owner-password-1');
  await page.click('#setup button'); await page.waitForSelector('.tiles', { timeout: 15000 });
  await page.evaluate(() => fetch('/api/demo/seed', { method: 'POST', headers: { 'x-requested-with': 'mbcc', 'content-type': 'application/json' }, body: '{}' }));
  // logout -> login screen
  await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'x-requested-with': 'mbcc' } }));
  await page.goto(BASE + '/'); await page.waitForSelector('#login'); await wait(1500); await shot('01-login');
  await page.fill('[name=username]', 'owner'); await page.fill('[name=password]', 'owner-password-1'); await page.click('#login [type=submit]');
  await page.waitForSelector('.tiles'); await wait(1200); await shot('02-dashboard');
  const routes = ['dues', 'payments/register', 'clients/demo_c1?tab=payments', 'clients/demo_c1?tab=followups', 'clients/demo_c1?tab=files', 'clients', 'clients/demo_c1', 'clients/demo_c1?tab=subscription', 'followup', 'followup?start=1', 'tasks', 'subscriptions', 'payments', 'campaigns', 'campaigns/demo_k1_0', 'reports', 'reports/new?client=demo_c1', 'quotes', 'quotes/new', 'calendar', 'archive', 'activity', 'vault', 'backup', 'settings', 'users', 'search?q=متجر', 'categories', 'payments/upcoming', 'checklist', 'trials', 'trials/demo_tr2'];
  let i = 3;
  for (const r of routes) {
    await page.goto(`${BASE}/#/${r}`); await wait(900);
    const err = await page.$('.empty svg'); const txt = await page.textContent('#main');
    if (/حدث خطأ|Error/.test(txt || '') && err) errors.push(`[render] ${r}: ${txt.slice(0, 120)}`);
    // phone layout: nothing may stick out sideways (RTL overflow) on any page
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) errors.push(`[layout] ${r}: page is ${wide}px wider than the phone screen`);
    await shot(String(i++).padStart(2, '0') + '-' + r.replace(/[/?=&]/g, '_').slice(0, 40));
  }
  // drawer
  await page.goto(`${BASE}/#/`); await wait(600); await page.click('.bottomnav [data-drawer]'); await wait(500); await shot('90-drawer');
  await page.click('.drawer-backdrop', { position: { x: 20, y: 300 } }).catch(() => {});
  // open a report
  const rid = await page.evaluate(async () => (await (await fetch('/api/reports')).json()).items[0].id);
  await page.goto(`${BASE}/#/reports/${rid}?saved=1`); await wait(900); await shot('91-report');
  const qid = await page.evaluate(async () => (await (await fetch('/api/quotes')).json()).items[0].id);
  await page.goto(`${BASE}/#/quotes/${qid}`); await wait(900); await shot('92-quote');
  // goal-based review end to end (client goal → template, auto calc, analysis, report shows only used metrics)
  await page.evaluate(() => fetch('/api/clients/demo_c2', { method: 'PUT', headers: { 'x-requested-with': 'mbcc', 'content-type': 'application/json' }, body: JSON.stringify({ ad_goal: 'sales' }) }));
  await page.evaluate(() => localStorage.removeItem('mbcc_review_draft_v2'));
  await page.goto(`${BASE}/#/reports/new?client=demo_c2`); await wait(1200);
  const fill = async (k, v) => page.fill(`[data-key="${k}"] [data-mval]`, String(v));
  await fill('spend', 1500); await fill('impressions', 250000); await fill('clicks', 3200); await fill('orders', 45); await fill('sales', 18000);
  await wait(200); await shot('93-report-step1');
  const roasHint = await page.textContent('[data-key="roas"]'); if (!roasHint.includes('12x')) errors.push('[review] ROAS live calc wrong: ' + roasHint);
  await page.click('[data-key="videos"] [data-mhide]').catch(() => {});
  await page.click('[data-next]'); await wait(300);
  const hl = await page.inputValue('[name=an_highlights]'); if (!hl.includes('45 طلب')) errors.push('[review] analysis missing data-based highlight: ' + hl);
  await page.click('[data-next]'); await wait(300); await shot('94-report-step3');
  const paperTxt = await page.textContent('[data-paper]'); if (paperTxt.includes('عدد الفيديوهات') || paperTxt.includes('الميزانية')) errors.push('[review] empty metrics shown in report');
  await page.click('[data-save]'); await page.waitForSelector('.success-banner', { timeout: 10000 });
  // PDF generation
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-pdf]')]);
  const pdfPath = `${OUT}/report.pdf`; await dl.saveAs(pdfPath);
  const head = fs.readFileSync(pdfPath).subarray(0, 5).toString(); if (head !== '%PDF-') errors.push('[pdf] not a PDF');
  console.log('PDF size', fs.statSync(pdfPath).size);
  // v1.1: quick checklist ticks are saved
  await page.goto(`${BASE}/#/checklist`); await wait(900);
  const card = page.locator('[data-cid]').first();
  const cid = await card.getAttribute('data-cid');
  const boxes = card.locator('.ck');
  const nBoxes = await boxes.count();
  for (let k = 0; k < nBoxes; k++) { await boxes.nth(k).click(); await wait(150); }
  await wait(600); await shot('96-checklist-ticked');
  const st = await page.evaluate(async (id) => (await (await fetch('/api/checklist')).json()).clients.find((c) => c.id === id).check_status, cid);
  if (st !== 'done') errors.push('[checklist] expected done, got ' + st);
  // v1.1: convert a trial from the UI
  await page.goto(`${BASE}/#/trials/demo_tr2`); await wait(900);
  await page.click('[data-convert]'); await wait(400);
  await page.fill('.sheet [name=monthly_amount]', '2500'); await page.fill('.sheet [name=pay_day]', '5'); await shot('97-convert-form');
  await page.click('.sheet [data-submit]'); await page.waitForURL(/#\/clients\//, { timeout: 10000 }); await wait(900); await shot('98-converted-client');
  const txt = await page.textContent('#main'); if (!txt.includes('مدة التعامل') && !txt.includes('معك منذ')) errors.push('[trial] tenure not shown on converted client');
  // v1.1: record a payment from upcoming payments
  await page.goto(`${BASE}/#/payments/upcoming?f=all`); await wait(900);
  const payBtn = page.locator('[data-pay]').first();
  if (await payBtn.count()) { await payBtn.click(); await wait(400); await page.click('.sheet [data-submit]'); await wait(900); }
  else errors.push('[upcoming] no pay button');
  await shot('99-upcoming-after-pay');
  // v1.3: quick check from clients list — must not navigate, must persist
  await page.goto(`${BASE}/#/clients`); await wait(900);
  const qcBtn = page.locator('[data-qc]').first(); const qcId = await qcBtn.getAttribute('data-qc');
  await qcBtn.click(); await wait(700);
  if (!page.url().endsWith('#/clients')) errors.push('[quickcheck] tapping the box navigated to ' + page.url());
  if (!(await qcBtn.getAttribute('class')).includes('on')) errors.push('[quickcheck] box not shown as checked');
  const saved = await page.evaluate(async (id) => (await (await fetch('/api/clients')).json()).items.find((c) => c.id === id).checked_today, qcId);
  if (!saved) errors.push('[quickcheck] not saved in DB');
  await shot('100-clients-quickcheck');
  await page.click('[data-qcf="todo"]'); await wait(400); await shot('101-clients-qc-todo');
  if (await page.locator(`[data-qc="${qcId}"]`).count()) errors.push('[quickcheck] checked client still shown in «لم يتم تشييكهم»');
  // v1.4: record a payment with "next payment after 15 days" from the client page
  await page.goto(`${BASE}/#/clients/demo_c2?tab=payments`); await wait(900);
  await page.click('[data-act="payment"]'); await wait(700);
  await page.fill('.sheet [name=amount]', '700');
  await page.click('.sheet [data-m="days"]'); await page.click('.sheet [data-days="15"]'); await wait(200);
  const prev = await page.textContent('.sheet [data-nd-preview]'); if (!prev.includes('بعد 15')) errors.push('[pay] preview missing: ' + prev);
  await shot('102-payment-form');
  await page.click('.sheet [data-submit]'); await wait(1200);
  const nd = await page.evaluate(async () => (await (await fetch('/api/clients/demo_c2')).json()).client.sub.next_due);
  const exp = new Date(Date.now() + 15 * 864e5 + 3 * 3600e3).toISOString().slice(0, 10);
  if (nd !== exp) errors.push(`[pay] next due ${nd} != ${exp}`);
  if (!(await page.locator('.sheet a[href*="?tab=payments"]').count())) errors.push('[pay] success sheet missing');
  await page.keyboard.press('Escape'); await wait(300);
  await shot('103-payment-history');
  await page.click('[data-act="next-due"]'); await wait(500); await page.click('.sheet [data-n="7"]'); await page.click('.sheet [data-submit]'); await wait(900);
  await page.goto(`${BASE}/#/`); await wait(1200);
  if (!(await page.locator('.up-row').count())) errors.push('[dashboard] upcoming payments section missing');
  await page.locator('.up-row').first().scrollIntoViewIfNeeded(); await shot('104-dashboard-upcoming');
  // v1.5: central payments register — search client by phone, receipt with preview, 15 days, double tap
  await page.goto(`${BASE}/#/payments/register`); await wait(900); await shot('105-register');
  await page.click('[data-new]'); await wait(700);
  await page.fill('.sheet [data-cq]', '0512469134'.slice(0, 7)); await wait(300);
  const hits = await page.locator('.sheet [data-pick]').count(); if (!hits) errors.push('[register] phone search found nothing');
  await page.locator('.sheet [data-pick]').first().click(); await wait(900);
  await page.fill('.sheet [name=amount]', '450');
  const yday = new Date(Date.now() - 864e5 + 3 * 3600e3).toISOString().slice(0, 10);
  await page.fill('.sheet [name=date]', yday);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGP8z8Dwn4EIwMRAImBUMCoYFQwbQQBA8QMRrqdIewAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('.sheet [data-rfile]', { name: 'hawala.png', mimeType: 'image/png', buffer: png }); await wait(600);
  if (await page.locator('.sheet [data-rprev].hidden').count()) errors.push('[register] receipt preview not shown');
  await page.click('.sheet [data-m="days"]').catch(() => {}); await page.click('.sheet [data-days="15"]').catch(() => {}); await wait(200);
  await shot('106-register-form');
  const cidSel = await page.inputValue('.sheet [name=client_id]');
  const before = await page.evaluate(async (id) => (await (await fetch('/api/clients/' + id)).json()).payments.length, cidSel);
  await page.locator('.sheet [data-submit]').dblclick(); await wait(1500);
  await shot('107-register-success');
  const after = await page.evaluate(async (id) => (await (await fetch('/api/clients/' + id)).json()).payments, cidSel);
  if (after.length !== before + 1) errors.push(`[register] expected exactly one new payment, got ${after.length - before}`);
  const np = after.find((x) => x.amount === 450);
  if (!np || np.date !== yday || !np.has_receipt) errors.push('[register] payment not saved with past date/receipt: ' + JSON.stringify(np));
  if (np && np.next_due_date !== new Date(Date.parse(yday) + 15 * 864e5).toISOString().slice(0, 10)) errors.push('[register] next due wrong ' + np.next_due_date);
  if (!(await page.locator('.sheet a[href*="?tab=payments"]').count())) errors.push('[register] success sheet missing «فتح ملف العميل»');
  await page.keyboard.press('Escape'); await page.goto(`${BASE}/#/payment/${np?.id}`); await wait(1200); await shot('108-payment-detail');
  const imgOk = await page.evaluate(() => { const i = document.querySelector('.receipt-img'); return !!i && i.complete && i.naturalWidth > 0; });
  if (!imgOk) errors.push('[register] receipt image not displayed in detail page');
  // v1.6: trial clients appear automatically in the daily checklist; tick persists; log in trial file
  await page.goto(`${BASE}/#/checklist`); await wait(1000);
  const tbtn = page.locator('[data-tcheck]').first();
  if (!(await tbtn.count())) errors.push('[trials-checklist] no trial rows in the daily checklist');
  else {
    const tid = await tbtn.getAttribute('data-tcheck');
    const label = await page.textContent(`[data-trow="${tid}"] .it-title`); if (!label.startsWith('متابعة عميل تجربة – ')) errors.push('[trials-checklist] task name: ' + label);
    await tbtn.click(); await wait(800);
    if (!page.url().includes('#/checklist')) errors.push('[trials-checklist] tick navigated away');
    await shot('109-checklist-trials');
    const saved = await page.evaluate(async (id) => (await (await fetch('/api/checklist')).json()).trials.find((x) => x.id === id).checked, tid);
    if (!saved) errors.push('[trials-checklist] tick not saved');
    await page.goto(`${BASE}/#/trials/${tid}`); await wait(1000);
    if (!(await page.locator('.tday.ok').count())) errors.push('[trials-checklist] trial log does not show today as checked');
    await page.locator('.tday-grid').scrollIntoViewIfNeeded(); await shot('110-trial-log');
  }
  // v1.8: goal card in client file
  await page.goto(`${BASE}/#/clients/demo_c3`); await wait(1000);
  await page.click('[data-act="goal"]'); await wait(400);
  await page.click('.sheet [data-g="clicks"]'); await wait(150);
  const kpiSel = await page.inputValue('.sheet [name=ad_kpi_pick]'); if (kpiSel !== 'clicks') errors.push('[goal] default KPI for clicks not preselected: ' + kpiSel);
  await page.fill('.sheet [name=ad_goal_desc]', 'زيادة النقرات على المتجر');
  await page.click('.sheet [data-submit]'); await wait(900); await shot('111-client-goal');
  const cg = await page.evaluate(async () => (await (await fetch('/api/clients/demo_c3')).json()).client);
  if (cg.ad_goal !== 'clicks' || cg.ad_kpi !== 'clicks') errors.push('[goal] not saved: ' + cg.ad_goal + '/' + cg.ad_kpi);
  // v1.8: trial daily review with metrics
  await page.evaluate(() => fetch('/api/trials/demo_tr1', { method: 'PUT', headers: { 'x-requested-with': 'mbcc', 'content-type': 'application/json' }, body: JSON.stringify({ ad_goal: 'whatsapp', ad_kpi: 'conversations' }) }));
  await page.goto(`${BASE}/#/trials/demo_tr1`); await wait(1000);
  if (await page.locator('[data-review]').count()) {
    await page.fill('[data-review] [data-key="conversations"] [data-tv]', '25'); await page.fill('[data-review] [data-key="spend"] [data-tv]', '100');
    await page.fill('[data-tnote]', 'مراجعة اختبار'); await page.click('[data-complete]'); await wait(1200); await shot('112-trial-review');
    const day = await page.evaluate(async () => { const d = await (await fetch('/api/trials/demo_tr1')).json(); return { st: d.trial.status, day: d.check_days.find((x) => x.checked) }; });
    if (!day.day || day.st !== 'active' || !day.day.metrics?.some((m) => m.key === 'cost_per_conversation' && m.value === 4)) errors.push('[trial-review] not saved correctly: ' + JSON.stringify(day));
  } else errors.push('[trial-review] review card missing');
  // v1.8: report type «full» + similar report
  await page.goto(`${BASE}/#/reports/new?client=demo_c3`); await wait(1200);
  if (!(await page.locator('[data-goal="clicks"]').textContent()).includes('مقترح')) errors.push('[report-type] client goal not suggested');
  await page.click('[data-goal="full"]'); await wait(300);
  await page.fill('[data-key="spend"] [data-mval]', '800'); await page.fill('[data-key="clicks"] [data-mval]', '1600');
  await page.fill('[name=campaign_name]', 'حملة اختبار');
  await page.click('[data-next]'); await wait(300); await page.click('[data-next]'); await wait(400); await shot('113-full-report-preview');
  const pv = await page.textContent('[data-paper]'); if (!pv.includes('تقرير مفصل كامل') || !pv.includes('حملة اختبار') || pv.includes('ROAS')) errors.push('[report-type] preview content wrong');
  await page.click('[data-save]'); await page.waitForSelector('.success-banner', { timeout: 10000 });
  await page.click('a[href*="/reports/new?from="]'); await wait(1200);
  const sim = await page.evaluate(() => [...document.querySelectorAll('[data-goal].active')].map((x) => x.dataset.goal).join());
  if (sim !== 'full') errors.push('[similar] type not kept: ' + sim);
  // v1.9: quick add client → automatic dues → «تم الدفع» with past date → cycle unchanged → void keeps record
  await page.goto(`${BASE}/#/clients`); await wait(900);
  await page.click('[data-add]'); await wait(400); await shot('120-quick-client');
  const startD = await page.evaluate(() => { const d = new Date(Date.now() + 3 * 3600e3 - 40 * 864e5); return d.toISOString().slice(0, 10); });
  await page.fill('.sheet [name=name]', 'عميل اختبار سريع'); await page.fill('.sheet [name=monthly]', '1000'); await page.fill('.sheet [name=start]', startD);
  await page.click('.sheet [data-g="sales"]'); await page.click('.sheet [data-submit]'); await wait(1500);
  const qcid = await page.evaluate(() => location.hash.split('/')[2]?.split('?')[0]);
  await page.goto(`${BASE}/#/dues?f=unpaid`); await wait(1200); await shot('121-dues');
  const row = page.locator('.due-row', { hasText: 'عميل اختبار سريع' }).first();
  if (!(await row.count())) errors.push('[dues] new client not listed as unpaid');
  else {
    await row.locator('[data-pay]').click(); await wait(400);
    await page.click('.sheet [data-pd] [data-v]:nth-child(2)'); await shot('122-quickpay');
    await page.click('.sheet [data-submit]'); await wait(1500);
    // v2.0: receipt offer right after «تم الدفع» → receipt preview → PDF download
    const rl = page.locator('.sheet a[href^="#/receipt/"]');
    if (!(await rl.count())) errors.push('[receipt] no «إصدار إيصال PDF» after paying');
    else {
      await shot('126-receipt-offer'); await rl.first().click(); await page.waitForSelector('.rcpt', { timeout: 10000 }); await wait(800); await shot('127-receipt');
      const txt = await page.textContent('.rcpt');
      for (const w of ['إيصال دفع', 'عميل اختبار سريع', 'مدفوع', 'الاستحقاق القادم', 'MB-']) if (!txt.includes(w)) errors.push('[receipt] missing ' + w);
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-dl]')]);
      const fp = await dl.path(); const head = fs.readFileSync(fp).subarray(0, 5).toString();
      if (head !== '%PDF-') errors.push('[receipt] download is not a PDF'); else fs.copyFileSync(fp, `${OUT}/receipt-sample.pdf`);
      // v2.1: the issued receipt is archived in the client file
      await wait(2500);
      await page.goto(`${BASE}/#/clients/${qcid}?tab=files`); await wait(1200); await shot('128-client-files');
      if (!(await page.locator('.file-row', { hasText: 'إيصال دفع' }).count())) errors.push('[files] receipt not archived in client file');
      else {
        const href = await page.locator('.file-row a[href*="/pdf?dl=1"]').first().getAttribute('href');
        const st = await page.evaluate(async (h) => { const r = await fetch(h); const b = new Uint8Array(await r.arrayBuffer()); return r.status + ':' + String.fromCharCode(...b.slice(0, 5)); }, href);
        if (st !== '200:%PDF-') errors.push('[files] archived download failed ' + st);
        await page.click('.file-row [data-flink]'); await wait(400); await page.click('.sheet [data-make]'); await wait(1000); await shot('129-share-link');
        const link = await page.textContent('.sheet [data-out] .ltr');
        const pubSt = await page.evaluate(async (u) => (await fetch(new URL(u).pathname, { credentials: 'omit' })).status, link.trim());
        if (pubSt !== 200) errors.push('[files] share link not working ' + pubSt);
        await page.keyboard.press('Escape');
      }
    }
    const cd = await page.evaluate(async (id) => (await (await fetch(`/api/clients/${id}`)).json()), qcid);
    const first = cd.dues[0];
    if (first.status !== 'paid' || first.due_date !== startD) errors.push('[dues] first period not paid: ' + JSON.stringify(first));
    if (cd.dues[1]?.due_date?.slice(8) !== startD.slice(8) && Number(startD.slice(8)) <= 28) errors.push('[dues] cycle shifted: ' + cd.dues[1]?.due_date);
    await page.goto(`${BASE}/#/clients/${qcid}?tab=dues`); await wait(1000); await shot('123-client-dues');
    await page.goto(`${BASE}/#/clients/${qcid}?tab=summary`); await wait(1000); await shot("124-client-month");
    if (!(await page.locator('.month-card').count())) errors.push('[dues] month card missing');
    const pid = cd.payments[0].id;
    await page.goto(`${BASE}/#/payment/${pid}`); await wait(900); await page.click('[data-void]'); await wait(400);
    await page.fill('.sheet [name=reason]', 'تجربة'); await page.click('.sheet [data-submit]'); await wait(1200); await shot('125-voided');
    const cv = await page.evaluate(async (id) => (await (await fetch(`/api/clients/${id}`)).json()), qcid);
    if (cv.dues[0].status === 'paid' || !cv.payments.find((p) => p.id === pid)?.voided_at) errors.push('[void] payment not voided properly');
  }
  // v2.2: Haraj button on the dashboard
  await page.goto(`${BASE}/#/`); await wait(1200);
  if (!(await page.locator('.haraj-card img[src="/img/haraj.png"]').count())) errors.push('[haraj] logo button missing on dashboard');
  await page.locator('.haraj-card').scrollIntoViewIfNeeded(); await shot('130-haraj-card');
  const cls = async () => page.locator('.haraj-card').getAttribute('class');
  const hjCount = async () => page.evaluate(async () => (await (await fetch('/api/haraj?limit=100')).json()).history.length);
  if (!(await cls()).includes('hj-no')) errors.push('[haraj] nothing recorded yet should be red');
  // «لم يتم» → red with ⚠️
  await page.click('[data-haraj]'); await page.waitForSelector('.sheet [data-hset="not_updated"]'); await wait(300); await shot('131-haraj-sheet');
  await page.click('.sheet [data-hset="not_updated"]'); await wait(1500);
  if (!(await cls()).includes('hj-no') || !(await page.textContent('.haraj-card')).includes('⚠️ لم يتم تحديث إعلان حراج')) errors.push('[haraj] not-updated state not red/⚠️');
  await shot('132a-haraj-not-updated');
  // failed save → red + failure message, nothing recorded as updated
  const n0 = await hjCount();
  expect500 = true;
  await page.route('**/api/haraj', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'خطأ في الخادم' }) }) : r.continue()));
  await page.click('[data-haraj]'); await page.waitForSelector('.sheet [data-hset="updated"]'); await wait(300);
  await page.click('.sheet [data-hset="updated"]'); await wait(1200); await shot('132b-haraj-fail-sheet');
  if (!(await page.textContent('.sheet')).includes('فشل تحديث إعلان حراج')) errors.push('[haraj] failure not shown in sheet');
  await page.keyboard.press('Escape'); await wait(600);
  await page.unroute('**/api/haraj'); expect500 = false;
  const fc = await cls(), ft = await page.textContent('.haraj-card');
  if (fc.includes('hj-ok') || !fc.includes('hj-fail') || !ft.includes('فشل')) errors.push('[haraj] failed update not red: ' + fc);
  if ((await hjCount()) !== n0) errors.push('[haraj] failed update was recorded');
  await shot('132c-haraj-failed');
  // real success → green only after the database confirms
  await page.click('[data-haraj]'); await page.waitForSelector('.sheet [data-hset="updated"]'); await wait(300);
  await page.click('.sheet [data-hset="updated"]'); await wait(1500);
  const hc = await page.locator('.haraj-card').getAttribute('class');
  if (!hc.includes('hj-ok')) errors.push('[haraj] status not green after update: ' + hc);
  await page.reload(); await page.waitForSelector('.haraj-card'); await wait(800);
  const hc2 = await page.locator('.haraj-card').getAttribute('class'); const ht = await page.textContent('.haraj-card');
  if (!hc2.includes('hj-ok') || !ht.includes('آخر تحديث') || !ht.includes('الساعة')) errors.push('[haraj] status/time not kept after reload: ' + ht);
  await shot('132-haraj-updated');
  // state changed on another device → shown when the app comes back to the screen, without reloading
  await page.evaluate(() => fetch('/api/haraj', { method: 'POST', headers: { 'x-requested-with': 'mbcc', 'content-type': 'application/json' }, body: JSON.stringify({ status: 'not_updated' }) }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await wait(1200);
  if (!(await cls()).includes('hj-no')) errors.push('[haraj] card did not follow the database on resume');
  await page.evaluate(() => fetch('/api/haraj', { method: 'POST', headers: { 'x-requested-with': 'mbcc', 'content-type': 'application/json' }, body: JSON.stringify({ status: 'updated' }) }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await wait(1200);
  if (!(await cls()).includes('hj-ok')) errors.push('[haraj] card did not turn green on resume');
  // v2.2: review round — review 2 clients, pause, reload → continue from client #3; then finish
  await page.goto(`${BASE}/#/followup`); await wait(1200);
  const rget = () => page.evaluate(async () => (await (await fetch('/api/review/round')).json()));
  if ((await rget()).round?.status !== 'active') {
    if (!(await page.locator('[data-new-round]').count())) errors.push('[review] no «بدء مراجعة جديدة» button when no round is active');
    await page.click('[data-new-round]'); await wait(400); await page.click('.sheet [data-ok]'); await wait(1500);
  }
  await shot('133-review-round');
  const rv0 = (await rget()).round;
  if (rv0?.status === 'active' && rv0.remaining >= 3) {
    await page.click('[data-start]'); await wait(1200);
    for (let k = 0; k < 2; k++) { await page.click('[data-save]'); await wait(1300); }
    await shot('134-review-wizard'); await page.click('#main a.link[href="#/followup"]'); await wait(1000);
    await page.reload(); await page.waitForSelector('.rv-card'); await wait(800); await shot('135-review-resume');
    const rv1 = await page.evaluate(async () => (await (await fetch('/api/review/round')).json()).round);
    if (rv1.reviewed !== rv0.reviewed + 2) errors.push(`[review] reviewed ${rv0.reviewed} → ${rv1.reviewed}`);
    const thirdId = rv0.items.filter((x) => x.status === 'pending')[2]?.client_id;
    if (rv1.stop?.client_id !== thirdId) errors.push('[review] stop point not saved: ' + JSON.stringify(rv1.stop));
    if (!(await page.textContent('[data-start]')).includes('استكمال')) errors.push('[review] no «استكمال المراجعة» button');
    await page.click('[data-finish]'); await wait(400); await page.click('.sheet [data-ok]'); await wait(1500); await shot('136-review-finished');
    const fin = await page.evaluate(async () => (await (await fetch('/api/review/round')).json()));
    if (fin.round.status !== 'completed' || !fin.can_start) errors.push('[review] finish not recorded');
    if (!(await page.textContent('.rv-card')).includes('مكتملة')) errors.push('[review] status not shown as completed');
    // manual new round: counter back to 0 of all clients, starts at client #1, old round kept in history
    await page.click('[data-new-round]'); await wait(400); await page.click('.sheet [data-ok]'); await wait(1500); await shot('137-review-new-round');
    const nw = await rget();
    if (nw.round.id === rv0.id || nw.round.reviewed !== 0 || nw.round.stop?.number !== 1 || nw.round.total !== nw.clients_now) errors.push('[review] new round wrong: ' + JSON.stringify({ r: nw.round.reviewed, s: nw.round.stop, t: nw.round.total }));
    if (!nw.history.some((h) => h.id === rv0.id && h.status === 'completed')) errors.push('[review] previous round missing from history');
    if (!(await page.textContent('.rv-card')).includes('قيد التنفيذ')) errors.push('[review] new round not shown as active');
    await page.click(`[data-round="${rv0.id}"]`); await wait(800); await shot('138-review-round-detail');
    if (!(await page.locator('.sheet').count())) errors.push('[review] history row does not open details');
  } else errors.push('[review] expected an active round with clients, got ' + JSON.stringify({ s: rv0.status, r: rv0.remaining }));
  // v2.3: flexible freeze — freeze with an optional expected date, then «فك التجميد الآن» before that date
  {
    const cid = 'demo_c6';
    const cl = async () => page.evaluate(async (id) => (await (await fetch('/api/clients/' + id)).json()), cid);
    let st = await cl();
    if (st.client.status === 'frozen') await page.evaluate(async (id) => fetch(`/api/clients/${id}/unfreeze`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'mbcc' }, body: '{}' }), cid);
    await page.goto(`${BASE}/#/clients/${cid}?tab=summary`); await wait(1000);
    await page.click('[data-act="freeze"]'); await wait(500);
    const exp = await page.evaluate(() => { const d = new Date(Date.now() + 20 * 864e5); return d.toISOString().slice(0, 10); });
    if (!(await page.locator('.sheet [name=auto_unfreeze][disabled]').count())) errors.push('[freeze] auto option should need an expected date');
    await page.fill('.sheet [name=expected_end_date]', exp); await page.dispatchEvent('.sheet [name=expected_end_date]', 'change');
    await page.fill('.sheet [name=reason]', 'اختبار تجميد'); await shot('140-freeze-form');
    await page.click('.sheet [data-submit]'); await wait(1500); await shot('141-frozen-card');
    st = await cl();
    if (st.client.status !== 'frozen' || st.client.sub.freeze?.expected_end_date !== exp || st.client.sub.freeze.auto_unfreeze) errors.push('[freeze] not saved: ' + JSON.stringify(st.client.sub.freeze));
    if (!(await page.locator('#main [data-act="unfreeze-now"]').count())) errors.push('[freeze] no «فك التجميد الآن» button');
    await page.click('#main .card [data-act="unfreeze-now"]'); await wait(500); await shot('142-unfreeze-confirm');
    await page.click('.sheet [data-ok]'); await wait(1500); await shot('143-unfrozen');
    st = await cl();
    if (st.client.status !== 'active' || st.client.sub.status !== 'active' || st.freezes[0].unfreeze_mode !== 'manual' || !st.freezes[0].unfrozen_at) errors.push('[freeze] unfreeze-now failed: ' + JSON.stringify({ s: st.client.status, f: st.freezes[0] }));
    await page.goto(`${BASE}/#/clients/${cid}?tab=subscription`); await wait(1000); await shot('144-freeze-history');
    if (!(await page.textContent('#main')).includes('قبل التاريخ المتوقع')) errors.push('[freeze] history does not show early unfreeze');
  }
  // abnormal conditions: connection lost → clear message + retry; back online → page loads; session expired → login
  {
    await page.goto(`${BASE}/#/`); await page.waitForSelector('.tiles'); await wait(800);
    await ctx.setOffline(true);
    await page.evaluate(() => { location.hash = '#/tasks'; }); await wait(1500); await shot('150-offline');
    const off = await page.textContent('#main');
    if (!off.includes('تعذر الاتصال') || !(await page.locator('#main [data-retry]').count())) errors.push('[offline] no clear offline message / retry: ' + off.slice(0, 100));
    await ctx.setOffline(false);
    await page.click('#main [data-retry]'); await wait(1500);
    if (await page.locator('#main [data-retry]').count()) errors.push('[offline] retry did not recover');
    // rapid repeated taps on a save button create one record only
    const before = await page.evaluate(async () => (await (await fetch('/api/tasks')).json()).items.length);
    await page.click('#main [data-add]'); await wait(500);
    const openTask = await page.locator('.sheet [name=title]').count();
    if (!openTask) errors.push('[double-tap] task form did not open');
    else {
      await page.fill('.sheet [name=title]', 'مهمة نقر متكرر');
      await Promise.all([1, 2, 3, 4].map(() => page.click('.sheet [data-submit]', { force: true, noWaitAfter: true }).catch(() => {})));
      await wait(1500);
      const after = await page.evaluate(async () => (await (await fetch('/api/tasks')).json()).items.filter((t) => t.title === 'مهمة نقر متكرر').length);
      if (after !== 1) errors.push(`[double-tap] ${after} tasks created by repeated taps (expected 1); list was ${before}`);
    }
    await page.keyboard.press('Escape').catch(() => {});
    // the session ends on the server (e.g. logged out elsewhere): next action shows the login screen
    errors.splice(0, errors.length, ...errors.filter((x) => !x.includes('ERR_INTERNET_DISCONNECTED')));
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'x-requested-with': 'mbcc' } }));
    await page.evaluate(() => { location.hash = '#/clients'; }); await wait(1500); await shot('151-session-expired');
    if (!(await page.locator('#login').count())) errors.push('[session] expired session did not return to the login screen');
    const errs = errors.length; errors.splice(0, errors.length, ...errors.filter((x) => !/status of 401/.test(x))); void errs;
  }
  // desktop layout
  const desk = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'ar-SA' });
  const dp = await desk.newPage(); dp.on('pageerror', (e) => errors.push(`[desktop] ${e.message}`));
  await dp.goto(BASE + '/'); await dp.fill('[name=username]', 'owner'); await dp.fill('[name=password]', 'owner-password-1'); await dp.click('#login [type=submit]');
  await dp.waitForSelector('.tiles'); await wait(1500); await dp.screenshot({ path: `${OUT}/95-desktop.png` });
  // RTL / overflow check on phone
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) errors.push('[layout] horizontal overflow on phone');
  const dir = await page.evaluate(() => document.documentElement.dir); if (dir !== 'rtl') errors.push('[rtl] dir is ' + dir);
} catch (e) { errors.push('[fatal] ' + e.stack); }
await browser.close(); try { process.kill(-dev.pid, 'SIGTERM'); } catch { dev.kill('SIGTERM'); }
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'UI OK — no errors');
process.exit(errors.length ? 1 : 0);
