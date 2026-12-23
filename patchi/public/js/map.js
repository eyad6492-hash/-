// Map pieces: Leaflet with OpenStreetMap tiles, choosing a point (map, GPS, Google Maps link or address).
import { html, icon, $, sheet, toast } from './ui.js';
import { post } from './api.js';
import { gpsFix } from './media.js';
import { parseMapsUrl } from './shared.js';

const RIYADH = [24.7136, 46.6753]; let loading;
export function loadLeaflet() {
  return (loading ||= new Promise((ok, no) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/leaflet.css'; document.head.appendChild(l); const s = document.createElement('script'); s.src = '/vendor/leaflet.js'; s.onload = () => ok(window.L); s.onerror = () => { loading = null; no(new Error('تعذر تحميل الخريطة')); }; document.head.appendChild(s); }));
}
export async function makeMap(el, center = RIYADH, zoom = 11) {
  const L = await loadLeaflet(); const m = L.map(el, { zoomControl: true, attributionControl: true }).setView(center, zoom); m.attributionControl.setPrefix('');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(m); setTimeout(() => m.invalidateSize(), 60); return { L, m };
}
export const pin = (L, text, cls = '') => L.divIcon({ className: '', html: `<div class="pin ${cls}"><span>${text}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 36] });
/** Draws start, numbered stops and the line between them; returns a function that redraws. */
export async function routeMap(el) {
  const { L, m } = await makeMap(el); const g = L.layerGroup().addTo(m);
  return (start, stops, geometry, roundTrip) => {
    g.clearLayers(); const pts = [];
    if (start) { L.marker([start.lat, start.lng], { icon: pin(L, '⌂', 'start'), title: start.label || 'نقطة الانطلاق' }).addTo(g); pts.push([start.lat, start.lng]); }
    stops.forEach((s, i) => { if (s.lat == null) return; L.marker([s.lat, s.lng], { icon: pin(L, i + 1, s.status === 'done' ? 'done' : s.status && s.status !== 'planned' ? 'off' : ''), title: s.name }).bindTooltip(s.name).addTo(g); pts.push([s.lat, s.lng]); });
    if (pts.length > 1) { const line = geometry?.length ? geometry : [...pts, ...(roundTrip && start ? [pts[0]] : [])]; L.polyline(line, { color: '#b0801f', weight: 4, opacity: 0.9, ...(geometry?.length ? {} : { dashArray: '8 8' }) }).addTo(g); }
    if (pts.length) m.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 15 });
  };
}
/** Full link, short link or "lat, lng" → {lat, lng, name} */
export async function resolveLink(text) { return parseMapsUrl(text) && !/\/place\//.test(text) ? parseMapsUrl(text) : post('/api/maps/resolve', { url: text }); }
async function searchAddress(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=sa&accept-language=ar&q=${encodeURIComponent(q)}`, { referrerPolicy: 'strict-origin-when-cross-origin' }); if (!r.ok) throw new Error('تعذر البحث عن العنوان'); return (await r.json()).map((x) => ({ lat: Number(x.lat), lng: Number(x.lon), name: x.display_name }));
}
/** Sheet to choose a point. Resolves {lat, lng, label} or undefined. */
export function pickPoint({ title = 'تحديد الموقع', value = null } = {}) {
  let cur = value?.lat != null ? { ...value } : null;
  return sheet({
    title, wide: true,
    body: html`<div class="stack"><div class="rowx"><div class="search">${icon('search', 'sm')}<input data-q placeholder="عنوان أو رابط Google Maps أو إحداثيات"></div><button class="btn" data-go>بحث</button></div><div data-res class="list"></div><button class="btn block" data-gps>${icon('navigation', 'sm')} موقعي الحالي</button><div class="map" data-map></div><p class="muted" data-info>اضغط على الخريطة لتحديد النقطة</p></div>`,
    foot: html`<button class="btn primary" data-ok disabled>تأكيد الموقع</button><button class="btn ghost" data-close>إلغاء</button>`,
    onMount: async (el, close) => {
      let map, mk, L; const ok = $('[data-ok]', el);
      const set = (p, move = true) => { cur = { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6, label: p.label || p.name || null }; ok.disabled = false; $('[data-info]', el).innerHTML = String(html`${cur.label ? html`${cur.label}<br>` : ''}<span class="num">${cur.lat}, ${cur.lng}</span>`); if (!map) return; if (mk) mk.setLatLng(cur); else mk = L.marker(cur, { icon: pin(L, '●') }).addTo(map); if (move) map.setView(cur, Math.max(15, map.getZoom())); };
      ok.addEventListener('click', () => close(cur)); const find = async () => {
        const q = $('[data-q]', el).value.trim(); if (!q) return; const box = $('[data-res]', el); box.innerHTML = ''; const b = $('[data-go]', el); b.disabled = true;
        try { if (/https?:\/\//.test(q) || parseMapsUrl(q)) { set(await resolveLink(q)); return; } const l = await searchAddress(q); if (!l.length) toast('لم أجد هذا العنوان، حدده على الخريطة', 'err'); box.innerHTML = l.map((x, i) => String(html`<button type="button" class="row" data-i="${i}">${icon('mapPin')}<div class="d grow">${x.name}</div></button>`)).join(''); box.onclick = (e) => { const r = e.target.closest('[data-i]'); if (r) { set(l[r.dataset.i]); box.innerHTML = ''; } }; } catch (e) { toast(e.message, 'err'); } finally { b.disabled = false; }
      };
      $('[data-go]', el).addEventListener('click', find); $('[data-q]', el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
      $('[data-gps]', el).addEventListener('click', async (e) => { e.target.disabled = true; const g = await gpsFix(); e.target.disabled = false; if (g.geo_error) toast(g.geo_error, 'err'); else set({ ...g, label: 'موقعي الحالي' }); });
      if (cur) set(cur); try { ({ L, m: map } = await makeMap($('[data-map]', el), cur ? [cur.lat, cur.lng] : undefined, cur ? 15 : 11)); map.on('click', (e) => set(e.latlng, false)); if (cur) set(cur); } catch (e) { $('[data-map]', el).textContent = e.message; }
    },
  });
}

