// v2.2 — Haraj ad update tracker: big logo button on the dashboard + the update sheet.
// The ad only counts as updated after the user taps «تم تحديث إعلان حراج». Everything is stored in D1.
import { html, icon, mount, sheet, toast } from './ui.js';
import { get, post } from './api.js';
import { state, can } from './app.js';

const tz = () => state.settings?.timezone || 'Asia/Riyadh';
const fmt = (iso, opts) => new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { timeZone: tz(), ...opts }).format(new Date(iso));
const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(new Date(iso));
export const harajWhen = (iso) => `${fmt(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} — الساعة ${fmt(iso, { hour: '2-digit', minute: '2-digit' })}`;
const daysAgo = (iso) => Math.round((Date.parse(dayOf(new Date().toISOString())) - Date.parse(dayOf(iso))) / 864e5);
const ago = (iso) => { const d = daysAgo(iso); return d <= 0 ? 'اليوم' : d === 1 ? 'أمس' : d === 2 ? 'قبل يومين' : `قبل ${d} أيام`; };

// Colour comes only from the state stored in the database (or a failed save): green = last saved status is
// «updated»; red = «not updated», nothing recorded yet, or the last attempt failed.
const lastOk = (h) => (h?.last_updated ? `آخر تحديث ناجح: ${harajWhen(h.last_updated.created_at)} (${ago(h.last_updated.created_at)})` : 'لا يوجد تحديث ناجح مسجّل بعد');
function statusView(h, failed = null) {
  if (failed) return { cls: 'hj-no hj-fail', label: '⚠️ فشل تحديث إعلان حراج', sub: `لم يُسجَّل التحديث (${failed}) — الإعلان يحتاج إلى تحديث. ${lastOk(h)}` };
  const cur = h?.current;
  if (cur?.status === 'updated') return { cls: 'hj-ok', label: '✅ تم تحديث إعلان حراج', sub: `آخر تحديث ناجح: ${harajWhen(cur.created_at)} (${ago(cur.created_at)})` };
  if (!cur) return { cls: 'hj-no', label: '⚠️ لم يتم تحديث إعلان حراج', sub: `الإعلان يحتاج إلى تحديث — ${lastOk(h)}` };
  return { cls: 'hj-no', label: '⚠️ لم يتم تحديث إعلان حراج', sub: `الإعلان يحتاج إلى تحديث (سُجّلت ${harajWhen(cur.created_at)}) — ${lastOk(h)}` };
}

export function harajCard(h, failed = null) {
  const v = statusView(h, failed);
  return html`<button type="button" class="haraj-card ${v.cls}" data-haraj aria-label="متابعة تحديث إعلان حراج">
    <img class="haraj-logo" src="/img/haraj.png" alt="حراج" width="96" height="96">
    <div class="grow" style="min-width:0;text-align:start">
      <div class="xs muted">إعلان حراج</div>
      <div class="haraj-status">${v.label}</div>
      <div class="xs haraj-sub">${v.sub}</div>
    </div>${icon('chevL')}</button>`;
}

/** Fresh state from the database — used when the app is opened or brought back to the screen. */
export const loadHaraj = () => get('/api/haraj?limit=1');

/**
 * Opens the update sheet. Resolves with { state, failed }: `state` is what the database now holds,
 * `failed` is an error message when saving did not succeed (nothing was recorded as updated).
 */
export async function openHaraj() {
  let h;
  try { h = await get('/api/haraj?limit=15'); } catch (err) { return { state: null, failed: err.message || 'تعذر الاتصال' }; }
  let changed = null, failed = null;
  await sheet({
    title: 'متابعة تحديث إعلان حراج',
    body: html`<div data-hbody></div>`,
    onMount: (el, close) => {
      const draw = (s) => {
        const v = statusView(s, failed);
        mount(el.querySelector('[data-hbody]'), html`
          <div class="center" style="margin-bottom:12px"><img class="haraj-logo lg" src="/img/haraj.png" alt="حراج" width="120" height="120"></div>
          <div class="haraj-now ${v.cls}"><b>${v.label}</b><div class="xs">${v.sub}</div></div>
          ${can('followups.manage') ? html`<div class="stack" style="gap:10px;margin-top:14px">
            <button type="button" class="btn lg block haraj-yes" data-hset="updated">✅ تم تحديث إعلان حراج</button>
            <button type="button" class="btn lg block haraj-not" data-hset="not_updated">⚠️ لم يتم تحديث إعلان حراج</button></div>
            <p class="xs muted" style="margin:8px 2px 0">يُسجَّل التاريخ والوقت تلقائيًا (بتوقيت السعودية). لا يُعتبر الإعلان محدثًا إلا بعد الضغط على «تم تحديث إعلان حراج».</p>` : ''}
          <div class="section-head" style="margin-top:16px"><h3 style="font-size:14px">${icon('history', 'sm')} سجل التحديثات</h3></div>
          <div class="stack" style="gap:6px">${s.history.length ? s.history.map((r) => html`<div class="row hj-hist ${r.status === 'updated' ? 'ok' : 'no'}"><span class="dot"></span><div class="grow"><b class="small">${r.status === 'updated' ? 'تم التحديث' : 'لم يتم التحديث'}</b><div class="xs muted">${harajWhen(r.created_at)}${r.user_name ? ` • ${r.user_name}` : ''}</div></div></div>`) : html`<p class="xs muted" style="margin:0">لا يوجد سجل بعد.</p>`}</div>`);
      };
      draw(h);
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-hset]'); if (!b) return;
        el.querySelectorAll('[data-hset]').forEach((x) => { x.disabled = true; });
        const want = b.dataset.hset;
        try {
          const saved = await post('/api/haraj', { status: want });
          // trust only what the database returned: green only if the saved latest status is «updated»
          if (want === 'updated' && saved?.current?.status !== 'updated') throw new Error('لم يتم تأكيد الحفظ');
          changed = saved; failed = null; h = saved;
          navigator.vibrate?.(15);
          toast(want === 'updated' ? '✅ تم تحديث إعلان حراج بنجاح' : '⚠️ تم تسجيل: لم يتم تحديث إعلان حراج');
          draw(saved);
          setTimeout(() => close(), 700);
        } catch (err) {
          failed = err.message || 'خطأ غير معروف';
          // re-read the real state if possible (nothing new was saved as «updated»)
          h = await get('/api/haraj?limit=15').catch(() => h);
          changed = h;
          toast(`فشل تحديث إعلان حراج — ${failed}`, 'err');
          draw(h);
          el.querySelectorAll('[data-hset]').forEach((x) => { x.disabled = false; });
        }
      });
    },
  });
  return changed || failed ? { state: changed || h, failed } : null;
}
