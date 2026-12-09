// أغراضنا — what each of us needs: two lists (Eyad / Rawan), each with "needed", "running low" and "bought".
// Built on the same `needs` table as «أغراض ناقصتني», so items are never duplicated and sync live for both.
import { all, byId, store, today, create, update, remove, person, isMe } from '../store.js';
import { esc, icon, avatar, img, toast, toastErr, money, confirmBox, openSheet } from '../ui.js';
import { openForm } from '../form.js';
import { fmtGreg } from '../dates.js';

export const PRIORITY = { critical: 'ضروري', needed: 'متوسط', later: 'غير مستعجل' };
const STATUS = { need: 'أحتاجه', low: 'أوشك على النفاد', bought: 'تم شراؤه' };
const PR_ORDER = { critical: 0, needed: 1, later: 2 };
const st = { who: null, showBought: false };

const statusOf = (r) => (r.bought ? 'bought' : r.stock === 'low' ? 'low' : 'need');
const ownerOf = (letter) => [store.me, store.partner].find((u) => u?.letter === letter) || null;
const openItems = (uid) => all('needs').filter((r) => r.created_by === uid && !r.bought);

/** Home-page summary: how many items each of us needs + how many are urgent (always visible, tap to open). */
export function itemsCard() {
  const E = ownerOf('E'), R = ownerOf('R');
  const people = [R, E].filter(Boolean);
  const urgent = all('needs').filter((r) => !r.bought && r.priority === 'critical').length;
  const word = (n, fem) => (n === 0 ? 'لا ينقصها شيء'.replace('ها', fem ? 'ها' : 'ه') : `${n} ${n === 1 ? 'غرض' : n === 2 ? 'غرضان' : n <= 10 ? 'أغراض' : 'غرضًا'} ${fem ? 'تحتاجها' : 'يحتاجها'}`);
  const row = (u) => {
    const list = openItems(u.id), low = list.filter((r) => r.stock === 'low').length;
    return `<a class="it-row tap" href="#/items/${u.letter}">${avatar(u, 'sm')}<div class="grow" style="min-width:0"><div class="it-who">أغراض ${esc(u.name)}</div>
      <div class="small muted ellipsis">${esc(word(list.length, u.letter === 'R'))}${low ? ` · ${low} أوشكت على النفاد` : ''}${list.length ? ' · ' + list.slice().sort((a, b) => PR_ORDER[a.priority || 'needed'] - PR_ORDER[b.priority || 'needed']).slice(0, 2).map((x) => x.name).map(esc).join('، ') : ''}</div></div>
      <span class="it-count num">${list.length}</span></a>`;
  };
  return `<div class="card it-card"><div class="card-head"><h3>${icon('bag', 'sm')} أغراضنا</h3><a class="link" href="#/items">الكل</a></div>
    ${people.map(row).join('')}
    ${urgent ? `<a class="it-urgent tap" href="#/items/urgent">${icon('flag', 'sm')} <b class="num">${urgent}</b> ${urgent === 1 ? 'غرض ضروري' : urgent === 2 ? 'غرضان ضروريان' : 'أغراض ضرورية'} بانتظار الشراء</a>` : ''}</div>`;
}

export function editItem(row = null, defaults = {}) {
  const mine = !row || isMe(row.created_by);
  const owner = row ? person(row.created_by) : store.me;
  openForm({
    title: row ? 'تعديل الغرض' : 'غرض جديد في قائمتي', en: `أغراض ${owner?.name || ''}`,
    values: { priority: 'needed', status: 'need', ...defaults, ...(row || {}), ...(row ? { status: statusOf(row) } : {}) },
    fields: [
      { k: 'name', label: 'اسم الغرض', required: true, placeholder: 'مثال: شامبو، شاحن، قهوة…' },
      { k: 'description', label: 'التفاصيل', type: 'textarea', rows: 2, placeholder: 'النوع، اللون، المقاس…' },
      { k: 'qty', label: 'الكمية (اختياري)' },
      { k: 'priority', label: 'الأولوية', type: 'seg', options: Object.entries(PRIORITY).map(([v, l]) => ({ v, l })) },
      { k: 'status', label: 'الحالة', type: 'seg', options: Object.entries(STATUS).map(([v, l]) => ({ v, l })) },
      { k: 'price', label: 'السعر (اختياري)', type: 'number', show: (v) => v.status === 'bought' },
      { k: 'notes', label: 'ملاحظات', type: 'textarea', rows: 2 },
      { k: 'image_id', label: 'صورة (اختياري)', type: 'image' },
    ],
    onSubmit: async (v) => {
      const st2 = v.status; delete v.status;
      v.bought = st2 === 'bought' ? 1 : 0;
      v.stock = st2 === 'low' ? 'low' : 'need';
      if (v.bought && !row?.bought) v.buy_date = today();
      if (row) { await update('needs', row.id, v); toast('تم الحفظ'); }
      else { await create('needs', v); toast('أُضيف إلى قائمتك'); }
    },
    onDelete: row && mine ? () => remove('needs', row.id) : null,
  });
}

async function markBought(r) {
  if (r.bought) return update('needs', r.id, { bought: 0, buy_date: null });
  return update('needs', r.id, { bought: 1, buy_date: today() });
}

function details(r) {
  const owner = person(r.created_by), s = statusOf(r);
  openSheet({
    title: r.name, en: `أغراض ${owner?.name || ''}`,
    body: `${r.image_id ? img(r.image_id, 'cover') + '<div style="height:12px"></div>' : ''}
      ${r.description ? `<p style="white-space:pre-wrap;margin:0 0 12px">${esc(r.description)}</p>` : ''}
      <dl class="kv"><dt>صاحب الغرض</dt><dd><span class="row" style="gap:6px">${avatar(r.created_by, 'sm')} ${esc(owner?.name || '')}</span></dd>
      <dt>الحالة</dt><dd>${STATUS[s]}</dd><dt>الأولوية</dt><dd>${PRIORITY[r.priority || 'needed']}</dd>
      ${r.qty ? `<dt>الكمية</dt><dd>${esc(r.qty)}</dd>` : ''}<dt>أُضيف</dt><dd>${fmtGreg(r.created_at.slice(0, 10))}</dd>
      ${r.bought ? `<dt>اشتراه</dt><dd>${esc(person(r.bought_by)?.name || '')}${r.buy_date ? ' · ' + fmtGreg(r.buy_date) : ''}</dd>` : ''}${r.price ? `<dt>السعر</dt><dd>${money(r.price)}</dd>` : ''}
      ${r.notes ? `<dt>ملاحظات</dt><dd>${esc(r.notes)}</dd>` : ''}</dl>`,
    foot: `<button class="btn ${r.bought ? 'ghost' : 'rose'}" data-buy>${icon('check', 'sm')} ${r.bought ? 'إرجاعه لقائمة الاحتياج' : 'تم شراؤه'}</button>${!r.bought && r.stock !== 'low' ? '<button class="btn soft" data-low>أوشك على النفاد</button>' : ''}<button class="icon-btn" data-edit aria-label="تعديل">${icon('edit')}</button>`,
    onMount: (sh, close) => {
      sh.querySelector('[data-buy]').onclick = async () => { try { await markBought(r); toast(r.bought ? 'رجع لقائمة الاحتياج' : 'تم الشراء ✓'); close(); } catch (e) { toastErr(e); } };
      sh.querySelector('[data-low]')?.addEventListener('click', async () => { try { await update('needs', r.id, { stock: 'low' }); close(); } catch (e) { toastErr(e); } });
      sh.querySelector('[data-edit]').onclick = () => { close(); setTimeout(() => editItem(byId('needs', r.id)), 240); };
    },
  });
}

const itemRow = (r) => {
  const s = statusOf(r);
  return `<div class="shop-item it-item ${r.bought ? 'done' : ''}" data-open="${r.id}">
    <button class="check round ${r.bought ? 'on' : ''}" data-buy="${r.id}" aria-label="${r.bought ? 'إلغاء الشراء' : 'تم شراؤه'}">${icon('check', 'sm')}</button>
    ${r.image_id ? img(r.image_id, 'thumb it-thumb') : ''}
    <div class="grow" style="min-width:0"><div class="${r.bought ? 'done-text' : ''}" style="font-weight:500">${esc(r.name)}${r.qty ? ` <span class="muted small">× ${esc(r.qty)}</span>` : ''}</div>
      <div class="tiny muted ellipsis">${r.bought ? `اشتراه ${esc(person(r.bought_by)?.name || '')}${r.buy_date ? ' · ' + fmtGreg(r.buy_date, { year: false }) : ''}${r.price ? ' · ' + money(r.price) : ''}` : [r.description, r.notes].filter(Boolean).map(esc).join(' · ') || `أُضيف ${fmtGreg(r.created_at.slice(0, 10), { year: false })}`}</div></div>
    ${!r.bought ? `<span class="badge ${r.priority === 'critical' ? 'rose' : ''}">${PRIORITY[r.priority || 'needed']}</span>` : ''}${s === 'low' ? '<span class="badge warn">أوشك</span>' : ''}
  </div>`;
};

export default {
  render(el, params) {
    const me = store.me, p = store.partner;
    const who = params.who === 'urgent' ? 'urgent' : ['E', 'R'].includes(params.who) ? params.who : st.who || (p ? p.letter : me.letter);
    st.who = who === 'urgent' ? st.who : who;
    const E = ownerOf('E'), R = ownerOf('R');
    const tabs = [R, E].filter(Boolean);
    let body;
    if (who === 'urgent') {
      const list = all('needs').filter((r) => !r.bought && r.priority === 'critical').sort((a, b) => b.created_at.localeCompare(a.created_at));
      body = `<div class="section-title"><h2>${icon('flag', 'sm')} الأغراض الضرورية</h2><span class="en">للاثنين</span></div>${list.length ? list.map((r) => itemRow(r).replace('<div class="grow"', `${avatar(r.created_by, 'sm')}<div class="grow"`)).join('') : '<div class="card soft center small muted">لا توجد أغراض ضرورية الآن ✓</div>'}`;
    } else {
      const u = ownerOf(who) || me;
      const list = all('needs').filter((r) => r.created_by === u.id);
      const sort = (a, b) => PR_ORDER[a.priority || 'needed'] - PR_ORDER[b.priority || 'needed'] || b.created_at.localeCompare(a.created_at);
      const need = list.filter((r) => statusOf(r) === 'need').sort(sort), low = list.filter((r) => statusOf(r) === 'low').sort(sort);
      const bought = list.filter((r) => r.bought).sort((a, b) => (b.bought_at || '').localeCompare(a.bought_at || ''));
      const mine = u.id === me.id, fem = u.letter === 'R';
      const group = (title, rows, emptyText) => `<div class="section-title"><h2>${title}</h2><span class="en num">${rows.length}</span></div>${rows.length ? rows.map(itemRow).join('') : `<div class="card soft small muted center">${emptyText}</div>`}`;
      body = `${group(mine ? 'أغراض أحتاجها' : `أغراض ${fem ? 'تحتاجها' : 'يحتاجها'}`, need, 'لا شيء هنا ✓')}
        ${group('أوشكت على النفاد', low, 'لا شيء أوشك على النفاد')}
        <div class="section-title"><h2>تم شراؤها</h2><button class="link" style="border:0;background:none;cursor:pointer" data-togglebought>${st.showBought ? 'إخفاء' : `عرض (${bought.length})`}</button></div>
        ${st.showBought ? (bought.length ? bought.map(itemRow).join('') : '<div class="card soft small muted center">لم يُشترَ شيء بعد</div>') : ''}
        ${mine ? `<button class="btn soft block" style="margin-top:14px" data-new>${icon('plus', 'sm')} أضف غرضًا لقائمتي</button>` : `<p class="tiny muted center" style="margin-top:14px">تستطيع تحديد أي غرض «تم شراؤه» — وسيعرف ${esc(u.name)} أنك اشتريته.</p>`.replace('وسيعرف', fem ? 'وستعرف' : 'وسيعرف')}`;
    }
    el.innerHTML = `<div class="page">
      <a class="back" href="#/">${icon('chevR', 'sm')} رجوع</a>
      <div class="page-head"><div><div class="kicker">احتياجاتنا اليومية</div><h1>أغراضنا</h1></div><button class="btn sm" data-new>${icon('plus', 'sm')} غرض</button></div>
      <div class="it-tabs">${tabs.map((u) => { const n = openItems(u.id).length; return `<a class="it-tab ${who === u.letter ? 'on' : ''}" href="#/items/${u.letter}">${avatar(u, 'sm')}<span>أغراض ${esc(u.name)}</span><b class="num">${n}</b></a>`; }).join('')}
        <a class="it-tab urgent ${who === 'urgent' ? 'on' : ''}" href="#/items/urgent">${icon('flag', 'sm')}<span>الضروري</span><b class="num">${all('needs').filter((r) => !r.bought && r.priority === 'critical').length}</b></a></div>
      ${body}
    </div>`;
    el.onclick = async (e) => {
      const q = (s) => e.target.closest(s); let b;
      try {
        if ((b = q('[data-buy]'))) { e.stopPropagation(); const r = byId('needs', b.dataset.buy); b.classList.toggle('on'); await markBought(r); if (!r.bought) { const o = person(r.created_by); toast(isMe(r.created_by) ? 'تم الشراء ✓' : `تم — ${o?.letter === 'R' ? 'ستعرف' : 'سيعرف'} ${o?.name || ''} أنك اشتريته 🛍`); } return; }
        if (q('[data-new]')) return editItem();
        if (q('[data-togglebought]')) { st.showBought = !st.showBought; return this.render(el, params); }
        if ((b = q('[data-open]'))) details(byId('needs', b.dataset.open));
      } catch (err) { toastErr(err); }
    };
  },
};
export { confirmBox };
