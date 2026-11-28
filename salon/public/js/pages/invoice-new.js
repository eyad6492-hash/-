// Barber: new invoice in 3 taps — choose the type (services / products), pick items with quantities,
// prices and the barber's commission are calculated automatically, choose payment, attach the photo, save.
import { html, icon, n, toast, sheet, esc } from '../ui.js';
import { get, post, del, upload } from '../api.js';
import { photoPicker } from '../media.js';
import { lineCommission, round2, INVOICE_PAY_METHODS, INVOICE_TYPES, commissionLabel } from '../shared.js';

export async function itemisedInvoiceSheet(onDone, { catalog } = {}) {
  const items = catalog || (await get('/api/catalog')).items;
  const services = items.filter((i) => i.kind === 'service'), products = items.filter((i) => i.kind === 'product');
  const pp = photoPicker({ label: 'صورة الفاتورة' });
  const qty = new Map();
  let type = null, payment = INVOICE_PAY_METHODS[0];

  return sheet({
    title: 'فاتورة جديدة',
    body: html`<div data-step1>
        <p class="muted" style="margin:0 0 12px">اختر نوع الفاتورة</p>
        <div class="big-actions">
          <button class="big-btn primary" type="button" data-type="service" ${services.length ? '' : 'disabled'}>
            <span class="ic">${icon('scissors', 'lg')}</span><span><b>خدمات حلاقة</b><small>${services.length ? `${services.length} خدمة` : 'لم تُضف خدمات بعد'}</small></span></button>
          <button class="big-btn" type="button" data-type="product" ${products.length ? '' : 'disabled'}>
            <span class="ic">${icon('box', 'lg')}</span><span><b>مبيعات منتجات</b><small>${products.length ? `${products.length} منتج` : 'لم تُضف منتجات بعد'}</small></span></button>
        </div></div>
      <div data-step2 class="hidden">
        <button type="button" class="back" data-back style="background:none;border:0;padding:0;cursor:pointer">${icon('arrowR', 'sm')} تغيير النوع</button>
        <div class="badge gold" data-type-label style="margin-bottom:10px"></div>
        <div class="list" data-items></div>
        <h4 style="margin:16px 0 8px">طريقة الدفع</h4>
        <div class="chips" style="flex-wrap:wrap" data-pay>${INVOICE_PAY_METHODS.map((m, i) => html`<button type="button" class="chip ${i === 0 ? 'active' : ''}" data-m="${m}">${m}</button>`)}</div>
        <div style="margin-top:14px">${pp.markup}</div>
        <label class="field" style="margin-top:10px"><span>ملاحظات (اختياري)</span><textarea data-notes rows="2"></textarea></label>
      </div>`,
    foot: html`<div class="inv-sum hidden" data-sum><div><small class="muted">الإجمالي</small><b data-total>0</b></div><div><small class="muted">عمولتك</small><b class="gold" data-com>0</b></div></div>
      <button class="btn primary hidden" type="button" data-save>${icon('save', 'sm')} حفظ الفاتورة</button>`,
    onMount: (el, close) => {
      pp.bind(el);
      const s1 = el.querySelector('[data-step1]'), s2 = el.querySelector('[data-step2]');
      const list = el.querySelector('[data-items]'), save = el.querySelector('[data-save]'), sum = el.querySelector('[data-sum]');
      const cur = () => (type === 'service' ? services : products);
      const totals = () => {
        let total = 0, com = 0, count = 0;
        for (const it of cur()) {
          const q = qty.get(it.id) || 0; if (!q) continue;
          total += it.price * q; com += lineCommission(it.commission.type, it.commission.value, it.price, q); count += q;
        }
        return { total: round2(total), com: round2(com), count };
      };
      const refresh = () => {
        for (const row of list.querySelectorAll('[data-id]')) {
          const it = cur().find((x) => x.id === row.dataset.id), q = qty.get(it.id) || 0;
          row.classList.toggle('on', q > 0);
          row.querySelector('[data-q]').textContent = q;
          row.querySelector('[data-minus]').disabled = q === 0;
          row.querySelector('[data-plus]').disabled = it.stock_qty !== null && q >= it.stock_qty;
          row.querySelector('[data-line]').textContent = q ? `${n(round2(it.price * q))} ر.س • عمولتك ${n(lineCommission(it.commission.type, it.commission.value, it.price, q))}` : '';
        }
        const t = totals();
        el.querySelector('[data-total]').textContent = `${n(t.total)} ر.س`;
        el.querySelector('[data-com]').textContent = `${n(t.com)} ر.س`;
        save.disabled = !t.count;
      };
      const showList = (k) => {
        type = k; qty.clear();
        s1.classList.add('hidden'); s2.classList.remove('hidden'); sum.classList.remove('hidden'); save.classList.remove('hidden');
        el.querySelector('[data-type-label]').textContent = INVOICE_TYPES[k];
        list.innerHTML = cur().map((it) => {
          const out = it.stock_qty !== null && it.stock_qty <= 0;
          return `<div class="row pick ${out ? 'out' : ''}" data-id="${esc(it.id)}">
            <div class="main" data-toggle style="cursor:pointer"><div class="t">${esc(it.name)}</div>
              <div class="s"><span><b class="num">${n(it.price)}</b> ر.س</span><span class="gold">عمولتك ${esc(commissionLabel(it.commission.type, it.commission.value))}</span>
                ${it.stock_qty !== null ? `<span class="${it.stock_qty <= 2 ? 'warn-t' : ''}">${out ? 'نفد المخزون' : `متوفر ${it.stock_qty}`}</span>` : ''}</div>
              <div class="s ok-t" data-line></div></div>
            <div class="stepper"><button type="button" data-minus aria-label="إنقاص">−</button><b class="num" data-q>0</b><button type="button" data-plus aria-label="زيادة" ${out ? 'disabled' : ''}>+</button></div></div>`;
        }).join('');
        list.querySelectorAll('[data-id]').forEach((row) => {
          const id = row.dataset.id, it = cur().find((x) => x.id === id);
          const set = (v) => { const max = it.stock_qty ?? 100; qty.set(id, Math.max(0, Math.min(v, max, 100))); refresh(); };
          row.querySelector('[data-plus]').addEventListener('click', () => set((qty.get(id) || 0) + 1));
          row.querySelector('[data-minus]').addEventListener('click', () => set((qty.get(id) || 0) - 1));
          row.querySelector('[data-toggle]').addEventListener('click', () => { if (it.stock_qty !== null && it.stock_qty <= 0) return; set((qty.get(id) || 0) ? 0 : 1); });
        });
        refresh();
      };
      el.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => showList(b.dataset.type)));
      el.querySelector('[data-back]').addEventListener('click', () => { s2.classList.add('hidden'); s1.classList.remove('hidden'); sum.classList.add('hidden'); save.classList.add('hidden'); });
      el.querySelectorAll('[data-pay] [data-m]').forEach((c) => c.addEventListener('click', () => {
        payment = c.dataset.m; el.querySelectorAll('[data-pay] .chip').forEach((x) => x.classList.toggle('active', x === c));
      }));
      // one type only? skip the first step
      if (!services.length !== !products.length) showList(services.length ? 'service' : 'product');

      save.addEventListener('click', async () => {
        const t = totals();
        if (!t.count) return toast('اختر خدمة أو منتجاً واحداً على الأقل', 'err');
        const blob = pp.getBlob();
        if (!blob) return toast('صورة الفاتورة إلزامية — صوّر الفاتورة أولاً', 'err');
        save.disabled = true; save.textContent = 'جارٍ رفع الصورة…';
        let f = null;
        try {
          f = await upload('invoice', blob);
          save.textContent = 'جارٍ الحفظ…';
          const r = await post('/api/invoices', {
            invoice_type: type, payment_method: payment, notes: el.querySelector('[data-notes]').value,
            items: [...qty].filter(([, q]) => q > 0).map(([item_id, q]) => ({ item_id, qty: q })), image_file_id: f.id,
          });
          toast(`تم حفظ الفاتورة #${r.invoice.number} — ${n(r.invoice.amount)} ر.س • عمولتك ${n(r.invoice.barber_share)} ر.س`);
          close(r.invoice); onDone?.(r.invoice);
        } catch (e) {
          if (f && e.code !== 'duplicate') del(`/api/files/${f.id}`).catch(() => {});
          toast(e.message, 'err');
          if (e.code === 'out_of_stock') { const fresh = (await get('/api/catalog')).items; for (const it of fresh) { const o = items.find((x) => x.id === it.id); if (o) o.stock_qty = it.stock_qty; } showList(type); }
          save.disabled = false; save.innerHTML = String(html`${icon('save', 'sm')} حفظ الفاتورة`);
        }
      });
    },
  });
}
