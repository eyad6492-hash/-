// Interactive geofence editor (Leaflet, vendored): search the salon, draw a rectangle, move it,
// resize it and drag each corner. Works with mouse and touch.
import { html, icon, toast, esc } from './ui.js';
import { polygonError, polygonArea, polygonCentroid, haversine } from './shared.js';
import { gpsFix } from './media.js';

let loading = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    if (!document.querySelector('link[href="/vendor/leaflet.css"]')) {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet.css'; document.head.appendChild(css);
    }
    const s = document.createElement('script'); s.src = '/vendor/leaflet.js';
    s.onload = () => resolve(window.L); s.onerror = () => { loading = null; reject(new Error('تعذر تحميل الخريطة — تحقق من الإنترنت')); };
    document.head.appendChild(s);
  });
  return loading;
}

const GOLD = '#d6ae68';
const tiles = (L) => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
});
const shapeStyle = { color: GOLD, weight: 3, fillColor: '#b88c46', fillOpacity: 0.22 };
const DEFAULT_CENTER = [24.7136, 46.6753]; // Riyadh, only until the salon is searched / located

/** Read-only preview of a saved location (polygon or circle). */
export async function previewMap(el, loc) {
  const L = await loadLeaflet();
  el.setAttribute('dir', 'ltr');
  const map = L.map(el, { zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, attributionControl: true, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false });
  tiles(L).addTo(map);
  let layer;
  try {
    const poly = loc.shape === 'polygon' ? JSON.parse(loc.polygon_json) : null;
    layer = poly ? L.polygon(poly, shapeStyle) : L.circle([loc.lat, loc.lng], { ...shapeStyle, radius: loc.radius_m });
  } catch { layer = L.circle([loc.lat, loc.lng], { ...shapeStyle, radius: loc.radius_m }); }
  layer.addTo(map);
  map.fitBounds(layer.getBounds(), { padding: [24, 24], maxZoom: 19, animate: false });
  return map;
}

/** Markup for the editor; call mountEditor(root, opts) after it is in the DOM. */
export const editorMarkup = () => html`<div class="gf">
  <div class="gf-search"><input type="search" data-q placeholder="ابحث عن الصالون أو الحي أو الشارع…" autocomplete="off"><button class="btn sm" type="button" data-find>${icon('search', 'sm')} بحث</button></div>
  <div class="gf-results hidden" data-results></div>
  <div class="gf-tools">
    <button class="btn sm primary" type="button" data-draw>${icon('edit', 'sm')} ارسم مستطيلاً</button>
    <button class="btn sm" type="button" data-quick>${icon('plus', 'sm')} مستطيل جاهز</button>
    <button class="btn sm" type="button" data-me>${icon('navigation', 'sm')} موقعي</button>
    <button class="btn sm" type="button" data-grow title="توسيع النطاق">${icon('plus', 'sm')} توسيع</button>
    <button class="btn sm" type="button" data-shrink title="تضييق النطاق">− تضييق</button>
    <button class="btn sm danger" type="button" data-clear>${icon('trash', 'sm')} مسح</button>
  </div>
  <div class="gf-map" data-map dir="ltr"></div>
  <div class="gf-info" data-info>ابحث عن الصالون ثم اضغط «ارسم مستطيلاً» وحدد زاويتين متقابلتين على الخريطة.</div>
</div>`;

export async function mountEditor(root, { polygon = null, center = null } = {}) {
  const L = await loadLeaflet();
  const box = root.querySelector('.gf');
  const info = box.querySelector('[data-info]');
  const map = L.map(box.querySelector('[data-map]'), { zoomControl: true, tap: true }).setView(center || DEFAULT_CENTER, center ? 18 : 12);
  tiles(L).addTo(map);
  let alive = true;
  const fit = () => { if (alive && shape) map.fitBounds(shape.getBounds(), { padding: [40, 40], maxZoom: 19, animate: false }); };
  let corners = polygon && polygon.length >= 3 ? polygon.map((p) => [p[0], p[1]]) : null;
  let shape = null, handles = [], mover = null, drawing = null, me = null;

  const handleIcon = L.divIcon({ className: 'gf-handle', iconSize: [26, 26] });
  const moveIcon = L.divIcon({ className: 'gf-move', iconSize: [36, 36], html: '<svg viewBox="0 0 24 24"><path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/></svg>' });

  const describe = () => {
    if (!corners) { info.textContent = 'لا يوجد نطاق مرسوم بعد.'; return; }
    const area = Math.round(polygonArea(corners));
    const w = Math.round(haversine(corners[0][0], corners[0][1], corners[1][0], corners[1][1]));
    const h = Math.round(haversine(corners[1][0], corners[1][1], corners[2][0], corners[2][1]));
    const err = polygonError(corners);
    info.innerHTML = err ? `<span class="bad-t">${esc(err)}</span>`
      : `المساحة <b class="num">${area.toLocaleString('en-US')}</b> م² • تقريباً <b class="num">${w}×${h}</b> م — اسحب الزوايا الذهبية لتعديلها، واسحب علامة المنتصف لتحريك النطاق.`;
  };
  const redraw = () => {
    if (shape) { shape.remove(); shape = null; }
    handles.forEach((m) => m.remove()); handles = [];
    if (mover) { mover.remove(); mover = null; }
    if (!corners) { describe(); return; }
    shape = L.polygon(corners, shapeStyle).addTo(map);
    corners.forEach((c, i) => {
      const m = L.marker(c, { draggable: true, icon: handleIcon, autoPan: true, zIndexOffset: 1000 }).addTo(map);
      m.on('drag', (e) => { const p = e.target.getLatLng(); corners[i] = [p.lat, p.lng]; shape.setLatLngs(corners); mover.setLatLng(polygonCentroid(corners)); describe(); });
      handles.push(m);
    });
    mover = L.marker(polygonCentroid(corners), { draggable: true, icon: moveIcon, zIndexOffset: 900 }).addTo(map);
    let start = null, startCorners = null;
    mover.on('dragstart', (e) => { start = e.target.getLatLng(); startCorners = corners.map((c) => [...c]); });
    mover.on('drag', (e) => {
      const p = e.target.getLatLng(), dLat = p.lat - start.lat, dLng = p.lng - start.lng;
      corners = startCorners.map(([a, b]) => [a + dLat, b + dLng]);
      shape.setLatLngs(corners); handles.forEach((h, i) => h.setLatLng(corners[i]));
    });
    mover.on('dragend', describe);
    describe();
  };
  const rectAround = (c, halfW = 18, halfH = 14) => {
    const dLat = halfH / 111320, dLng = halfW / (111320 * Math.cos((c[0] * Math.PI) / 180));
    return [[c[0] + dLat, c[1] - dLng], [c[0] + dLat, c[1] + dLng], [c[0] - dLat, c[1] + dLng], [c[0] - dLat, c[1] - dLng]];
  };
  const scale = (f) => {
    if (!corners) return toast('ارسم النطاق أولاً', 'err');
    const [cl, cg] = polygonCentroid(corners);
    corners = corners.map(([a, b]) => [cl + (a - cl) * f, cg + (b - cg) * f]);
    redraw();
  };
  const stopDrawing = () => {
    if (!drawing) return;
    map.off('click', drawing.onClick); map.off('mousemove', drawing.onMove);
    drawing.temp?.remove(); drawing.first?.remove();
    map.getContainer().classList.remove('gf-drawing');
    drawing = null;
  };

  box.querySelector('[data-draw]').addEventListener('click', () => {
    stopDrawing();
    info.innerHTML = '<b class="gold">وضع الرسم:</b> اضغط على الزاوية الأولى للصالون، ثم على الزاوية المقابلة.';
    map.getContainer().classList.add('gf-drawing');
    drawing = {};
    drawing.onMove = (e) => {
      if (!drawing?.a) return;
      const b = e.latlng, a = drawing.a;
      const pts = [[a.lat, a.lng], [a.lat, b.lng], [b.lat, b.lng], [b.lat, a.lng]];
      if (drawing.temp) drawing.temp.setLatLngs(pts); else drawing.temp = L.polygon(pts, { ...shapeStyle, dashArray: '6 6' }).addTo(map);
    };
    drawing.onClick = (e) => {
      if (!drawing.a) { drawing.a = e.latlng; drawing.first = L.marker(e.latlng, { icon: handleIcon }).addTo(map); info.innerHTML = '<b class="gold">ممتاز</b> — الآن اضغط على الزاوية المقابلة.'; return; }
      const a = drawing.a, b = e.latlng;
      stopDrawing();
      corners = [[a.lat, a.lng], [a.lat, b.lng], [b.lat, b.lng], [b.lat, a.lng]];
      redraw(); fit();
    };
    map.on('click', drawing.onClick); map.on('mousemove', drawing.onMove);
  });
  box.querySelector('[data-quick]').addEventListener('click', () => {
    stopDrawing();
    const c = map.getCenter(); corners = rectAround([c.lat, c.lng]); redraw(); fit();
  });
  box.querySelector('[data-grow]').addEventListener('click', () => scale(1.15));
  box.querySelector('[data-shrink]').addEventListener('click', () => scale(1 / 1.15));
  box.querySelector('[data-clear]').addEventListener('click', () => { stopDrawing(); corners = null; redraw(); });
  box.querySelector('[data-me]').addEventListener('click', async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    const f = await gpsFix(); b.disabled = false;
    if (f.geo_error) return toast(f.geo_error, 'err');
    me?.remove(); me = L.circleMarker([f.lat, f.lng], { radius: 7, color: '#000', weight: 2, fillColor: '#4ade80', fillOpacity: 1 }).addTo(map).bindTooltip(`موقعك (دقة ${Math.round(f.accuracy)}م)`);
    map.setView([f.lat, f.lng], 19);
  });

  // ---- search (OpenStreetMap Nominatim) ----
  const q = box.querySelector('[data-q]'), results = box.querySelector('[data-results]');
  const search = async () => {
    const text = q.value.trim(); if (text.length < 2) return;
    const coords = text.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/); // pasted coordinates or a Google Maps link
    if (coords) { map.setView([Number(coords[1]), Number(coords[2])], 19); results.classList.add('hidden'); return; }
    results.classList.remove('hidden'); results.textContent = 'جارٍ البحث…';
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=ar&countrycodes=sa&q=${encodeURIComponent(text)}`, { referrerPolicy: 'strict-origin-when-cross-origin' });
      const list = await r.json();
      if (!list.length) { results.textContent = 'لا توجد نتائج — جرّب اسم الحي أو الشارع، أو الصق إحداثيات/رابط Google Maps.'; return; }
      results.innerHTML = list.map((x, i) => `<button type="button" class="row" data-i="${i}" style="width:100%;text-align:start;cursor:pointer">${icon('mapPin', 'sm')}<span class="main"><span class="t" style="white-space:normal;font-size:13.5px">${esc(x.display_name)}</span></span></button>`).join('');
      results.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => {
        const x = list[Number(b.dataset.i)]; map.setView([Number(x.lat), Number(x.lon)], 18); results.classList.add('hidden');
      }));
    } catch { results.textContent = 'تعذر البحث الآن — حرّك الخريطة يدوياً أو استخدم «موقعي».'; }
  };
  box.querySelector('[data-find]').addEventListener('click', search);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });

  redraw();
  fit();
  setTimeout(() => { if (alive) { map.invalidateSize(); fit(); } }, 250);
  return {
    getPolygon: () => (corners ? corners.map(([a, b]) => [Math.round(a * 1e7) / 1e7, Math.round(b * 1e7) / 1e7]) : null),
    destroy: () => { if (!alive) return; alive = false; stopDrawing(); map.stop(); map.off(); map.remove(); },
    /** Call after the editor becomes visible (it may have been created inside a hidden panel). */
    refresh: () => { if (!alive) return; map.invalidateSize(); fit(); },
  };
}
