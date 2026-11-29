// Barber: new invoice in 3 taps — choose the type (services / products), pick items with quantities,
// prices and the barber's commission are calculated automatically, choose payment, attach the photo, save.
import { html, icon, n, toast, sheet, esc, confirmBox } from '../ui.js';
import { get, post, del, upload } from '../api.js';
import { scanMarkup, bindScan, saveWithDuplicateCheck } from './invoice-scan.js';
import { lineCommission, round2, INVOICE_PAY_METHODS, INVOICE_TYPES, commissionLabel } from '../shared.js';

export async function itemisedInvoiceSheet(onDone, { catalog } = {}) {
  const items = catalog || (await get('/api/catalog')).items;
  const services = items.filter((i) => i.kind === 'service'), products = items.filter((i) => i.kind === 'product');
  let sc = null, savedCount = 0;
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
        <h4 style="margin:16px 0 8px">صورة الفاتورة *</h4>${scanMarkup()}
        <div class="hint hidden" data-ocr-cmp style="margin-top:8px"></div>
        <div class="session-count hidden" data-count style="margin-top:8px"></div>
        <label class="field" style="margin-top:10px"><span>ملاحظات (اختياري)</span><textarea data-notes rows="2"></textarea></label>
      </div>`,
    foot: html`<div class="inv-sum hidden" data-sum><div><small class="muted">الإجمالي</small><b data-total>0</b></div><div><small class="muted">عمولتك</small><b class="gold" data-com>0</b></div></div>
      <button class="btn ghost hidden" type="button" data-again>${icon('plus', 'sm')} حفظ وأخرى</button>
      <button class="btn primary hidden" type="button" data-save>${icon('save', 'sm')} حفظ الفاتورة</button>`,
    onMount: (el, close) => {
      const cmp = () => {
        const box = el.querySelector('[data-ocr-cmp]'), t = totals(), x = sc?.state().scan?.extracted;
        if (!x?.total || !t.count) { box.classList.add('hidden'); return; }
        const same = Math.abs(x.total - t.total) < 0.01;
        box.innerHTML = same ? `${icon('checkCircle', 'sm')} المبلغ المطبوع على الفاتورة (<b class="num">${n(x.total)}</b>) يطابق إجمالي البنود.`
          : `${icon('alert', 'sm')} المبلغ المطبوع على الفاتورة <b class="num">${n(x.total)}</b> ر.س يختلف عن إجمالي البنود المختارة <b class="num">${n(t.total)}</b> ر.س — راجع الكميات.`;
        box.className = `hint ${same ? 'ok-t' : 'warn-t'}`;
      };
      sc = bindScan(el, {
        onResult: ({ scan }) => {
          // Suggest catalogue items whose names appear on the receipt (the barber still confirms quantities)
          const read = (scan?.extracted?.items || []).map((i) => i.name);
          if (read.length && type && !totals().count) {
            for (const it of cur()) if (read.some((r) => r.includes(it.name) || it.name.includes(r))) qty.set(it.id, 1);
            refresh();
          }
          cmp();
        },
      });
      const s1 = el.querySelector('[data-step1]'), s2 = el.querySelector('[data-step2]');
      const list = el.querySelector('[data-items]'), save = el.querySelector('[data-save]'), again = el.querySelector('[data-again]'), sum = el.querySelector('[data-sum]');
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
        save.disabled = !t.count; again.disabled = !t.count;
        if (sc) cmp();
      };
      const showList = (k) => {
        type = k; qty.clear();
        s1.classList.add('hidden'); s2.classList.remove('hidden'); sum.classList.remove('hidden'); save.classList.remove('hidden'); again.classList.remove('hidden');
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
      el.querySelector('[data-back]').addEventListener('click', () => { s2.classList.add('hidden'); s1.classList.remove('hidden'); sum.classList.add('hidden'); save.classList.add('hidden'); again.classList.add('hidden'); });
      el.querySelectorAll('[data-pay] [data-m]').forEach((c) => c.addEventListener('click', () => {
        payment = c.dataset.m; el.querySelectorAll('[data-pay] .chip').forEach((x) => x.classList.toggle('active', x === c));
      }));
      // one type only? skip the first step
      if (!services.length !== !products.length) showList(services.length ? 'service' : 'product');

      const doSave = async (anotherAfter) => {
        const t = totals();
        if (!t.count) return toast('اختر خدمة أو منتجاً واحداً على الأقل', 'err');
        const st = sc.state();
        if (st.busy) return toast('انتظر حتى ينتهي رفع وقراءة الصورة', 'err');
        if (!st.fileId) return toast('صورة الفاتورة إلزامية — صوّر الفاتورة أولاً', 'err');
        save.disabled = again.disabled = true;
        try {
          const body = {
            invoice_type: type, payment_method: payment, notes: el.querySelector('[data-notes]').value,
            items: [...qty].filter(([, q]) => q > 0).map(([item_id, q]) => ({ item_id, qty: q })), image_file_id: st.fileId, scan_id: st.scan?.scan_id,
          };
          const r = await saveWithDuplicateCheck((ok) => post('/api/invoices', { ...body, confirm_duplicate: ok }), (m) => confirmBox(m, { ok: 'متابعة التسجيل', title: 'تنبيه تكرار' }));
          if (!r) return;
          sc.markSaved(); savedCount++;
          toast(`تم حفظ الفاتورة #${r.invoice.number} — ${n(r.invoice.amount)} ر.س • عمولتك ${n(r.invoice.barber_share)} ر.س`);
          onDone?.(r.invoice);
          for (const l of r.invoice.lines || []) { const it = items.find((x) => x.id === l.item_id); if (it && it.stock_qty !== null) it.stock_qty -= l.quantity; }
          if (anotherAfter) {
            sc.reset(); el.querySelector('[data-notes]').value = ''; showList(type);
            const c = el.querySelector('[data-count]'); c.textContent = `تم تسجيل ${savedCount} ${savedCount === 1 ? 'فاتورة' : 'فواتير'} — اختر بنود الفاتورة التالية`; c.classList.remove('hidden');
          } else close(r.invoice);
        } catch (e) {
          toast(e.message, 'err');
          if (e.code === 'out_of_stock') { const fresh = (await get('/api/catalog')).items; for (const it of fresh) { const o = items.find((x) => x.id === it.id); if (o) o.stock_qty = it.stock_qty; } refresh(); }
        } finally { save.disabled = again.disabled = !totals().count; }
      };
      save.addEventListener('click', () => doSave(false));
      again.addEventListener('click', () => doSave(true));
    },
  }).finally(() => sc?.discard());
}
