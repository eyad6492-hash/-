// Distances for the route planner. With a routing key: real road distances, times and the line on the streets.
// Without one: straight-line distances, and the result says so (metric = 'straight').
import { decodePolyline, straightMatrix } from '../../public/js/shared.js';

export const routingProvider = (env) => (env.GOOGLE_MAPS_API_KEY ? 'google' : env.ORS_API_KEY ? 'ors' : 'straight');
const googleBase = (env) => env.GOOGLE_ROUTES_BASE || 'https://routes.googleapis.com';
const orsBase = (env) => env.ORS_BASE || 'https://api.openrouteservice.org';

async function call(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`routing service ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
const gPoint = (p) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

/** → { metric, meters[][], seconds[][] | null, warning? } */
export async function costMatrix(env, pts) {
  const provider = routingProvider(env); const straight = () => ({ metric: 'straight', meters: straightMatrix(pts), seconds: null });
  if (provider === 'straight' || pts.length < 2) return straight();
  try {
    const n = pts.length, meters = pts.map(() => Array(n).fill(null)), seconds = pts.map(() => Array(n).fill(null));
    if (provider === 'google') {
      for (let a = 0; a < n; a += 25) for (let c = 0; c < n; c += 25) { // 625 pairs per request
        const res = await call(`${googleBase(env)}/distanceMatrix/v2:computeRouteMatrix`, { 'x-goog-api-key': env.GOOGLE_MAPS_API_KEY, 'x-goog-fieldmask': 'originIndex,destinationIndex,duration,distanceMeters,status,condition' },
          { origins: pts.slice(a, a + 25).map((p) => ({ waypoint: gPoint(p) })), destinations: pts.slice(c, c + 25).map((p) => ({ waypoint: gPoint(p) })), travelMode: 'DRIVE' });
        for (const e of res) if (e.condition === 'ROUTE_EXISTS') { meters[a + (e.originIndex || 0)][c + (e.destinationIndex || 0)] = e.distanceMeters || 0; seconds[a + (e.originIndex || 0)][c + (e.destinationIndex || 0)] = parseInt(e.duration, 10) || 0; }
      }
    } else {
      const res = await call(`${orsBase(env)}/v2/matrix/driving-car`, { authorization: env.ORS_API_KEY }, { locations: pts.map((p) => [p.lng, p.lat]), metrics: ['distance', 'duration'] });
      res.distances.forEach((r, i) => r.forEach((v, j) => { meters[i][j] = v; seconds[i][j] = res.durations[i][j]; }));
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && (meters[i][j] === null || seconds[i][j] === null)) throw new Error('no road between two stops');
    return { metric: provider, meters, seconds };
  } catch (e) {
    console.error('routing matrix', e.message);
    return { ...straight(), warning: 'تعذر الوصول إلى خدمة المسارات، فتم الترتيب حسب المسافة المستقيمة' };
  }
}

/** Road geometry and legs for stops already in order. null when no routing service is available. */
export async function roadRoute(env, pts) {
  const provider = routingProvider(env); if (provider === 'straight' || pts.length < 2) return null;
  try {
    const legs = [], geometry = []; const step = provider === 'google' ? 26 : 49; // 25 intermediate stops / 50 waypoints per request
    for (let i = 0; i < pts.length - 1; i += step) {
      const part = pts.slice(i, i + step + 1); let line;
      if (provider === 'google') {
        const r = (await call(`${googleBase(env)}/directions/v2:computeRoutes`, { 'x-goog-api-key': env.GOOGLE_MAPS_API_KEY, 'x-goog-fieldmask': 'routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration' },
          { origin: gPoint(part[0]), destination: gPoint(part[part.length - 1]), intermediates: part.slice(1, -1).map(gPoint), travelMode: 'DRIVE' })).routes[0];
        for (const l of r.legs) legs.push({ m: l.distanceMeters || 0, s: parseInt(l.duration, 10) || 0 }); line = r.polyline.encodedPolyline;
      } else {
        const r = (await call(`${orsBase(env)}/v2/directions/driving-car`, { authorization: env.ORS_API_KEY }, { coordinates: part.map((p) => [p.lng, p.lat]) })).routes[0];
        for (const l of r.segments) legs.push({ m: Math.round(l.distance), s: Math.round(l.duration) }); line = r.geometry;
      }
      geometry.push(...decodePolyline(line));
    }
    if (legs.length !== pts.length - 1) throw new Error('unexpected legs');
    // keep the stored line light: at most ~1500 points
    const k = Math.ceil(geometry.length / 1500);
    return { metric: provider, legs, geometry: k > 1 ? geometry.filter((_, i) => i % k === 0 || i === geometry.length - 1) : geometry };
  } catch (e) { console.error('routing directions', e.message); return null; }
}
