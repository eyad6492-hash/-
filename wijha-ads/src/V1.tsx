// Ad 1 – cinematic night thriller: the car burns away from its own driveway.
import React from 'react';
import {AbsoluteFill} from 'remotion';
import {C, CityMap, Device, EndCard, Flash, Grain, io, ip, Line, lin, Phone, shake, spr, useT, Vig} from './ui';
import {carMats, GL, ghostMat, glow, makeCar, studioEnv, THREE, Stage} from './gl';
import {Scenes} from './Scenes';

const street = (s: Stage) => {
  const {scene} = s; studioEnv(s); scene.environmentIntensity = .5; scene.fog = new THREE.Fog(0x0f0a07, 11, 26); scene.background = new THREE.Color(0x0f0a07);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshPhysicalMaterial({color: 0x1b140f, roughness: .42, metalness: .35, clearcoat: .35, clearcoatRoughness: .35})); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  for (let i = -8; i < 9; i++) { const l = new THREE.Mesh(new THREE.PlaneGeometry(.025, 60), new THREE.MeshBasicMaterial({color: 0x070504})); l.rotation.x = -Math.PI / 2; l.position.set(i * 1.6, .004, 0); scene.add(l); }
  const wallM = new THREE.MeshStandardMaterial({color: 0x5b4532, roughness: .9}), dk = new THREE.MeshStandardMaterial({color: 0x2a1d13, roughness: .6, metalness: .3});
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.receiveShadow = true; scene.add(o); };
  box(24, 7, .4, 0, 3.5, -4.2, wallM); box(5.6, 3.1, .1, 0, 1.55, -3.98, dk); for (let i = 0; i < 9; i++) box(5.5, .3, .05, 0, .2 + i * .34, -3.9, dk);
  box(6, .16, 1.1, 0, 3.35, -3.6, dk);
  for (const x of [-3.7, 3.7]) { box(.18, .5, .18, x, 2.5, -3.9, dk); const g = glow(0xffb765, 2.6, .8); g.position.set(x, 2.5, -3.6); scene.add(g); const p = new THREE.PointLight(0xffa552, 26, 9, 1.8); p.position.set(x, 2.5, -3.2); scene.add(p); }
  const key = new THREE.SpotLight(0xffe2bd, 330, 30, .55, .8, 1.7); key.position.set(-5, 8, 6); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -.0008; scene.add(key);
  const rim = new THREE.SpotLight(0x9db6d8, 120, 30, .7, 1, 1.7); rim.position.set(7, 5, -2); scene.add(rim);
};
const Hook: React.FC = () => { const t = useT(); return <AbsoluteFill style={{transform: shake(t, 1.35, 26)}}>
  <GL init={(s) => { street(s); const d = {uD: {value: 0}}; const car = makeCar(carMats(d, 0x7a5a38)); car.rotation.y = .5; s.scene.add(car); const hs = [-.56, .56].map((z) => { const g = glow(0xffe9c8, 2.4, .9); g.position.set(-2.45, .85, z); car.add(g); return g; });
      const n = 420, g = new THREE.BufferGeometry(), b = new Float32Array(n * 3); for (let i = 0; i < n; i++) { b[i * 3] = Math.sin(i * 12.99) * 2.3; b[i * 3 + 1] = .3 + Math.abs(Math.sin(i * 78.2)) * 1.4; b[i * 3 + 2] = Math.sin(i * 37.7) * .95; } g.setAttribute('position', new THREE.BufferAttribute(b.slice(), 3)); const pm = new THREE.PointsMaterial({color: 0xffc27a, size: .05, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false}); const pts = new THREE.Points(g, pm); pts.rotation.y = .5; s.scene.add(pts);
      return {d, hs, b, pts, pm, car}; }}
    draw={(o, t, s) => { const k = ip(t, 0, 3.4, 0, 1, lin), D = ip(t, 1.35, 2.5, 0, 1, lin); o.d.uD.value = D; o.hs.forEach((g) => (g.material.opacity = (t < 1.35 ? .55 + .4 * Math.sin(t * 9) : Math.max(0, .9 - (t - 1.35) * 5)))); o.car.visible = D < .995;
      const a = o.pts.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < a.count; i++) { const st = 1.35 + ((-o.b[i * 3] + 2.4) / 4.8) * 0 + ((o.b[i * 3] + 2.4) / 4.8) * .9, q = Math.max(0, t - st); a.setXYZ(i, o.b[i * 3] + q * (.5 + Math.sin(i) * .6), o.b[i * 3 + 1] + q * q * 1.1 + q * .5, o.b[i * 3 + 2] + Math.sin(i * 3 + t * 3) * q * .5); } a.needsUpdate = true; o.pm.opacity = t < 1.35 ? 0 : ip(t, 1.4, 1.6) * (1 - ip(t, 2.4, 3.3, 0, 1, lin));
      s.camera.position.set(-3.6 + k * 1.1, 1.9 + k * .4, 9.8 - k * 1.7); s.camera.lookAt(0, 1.75, 0); }} fov={40} />
  <AbsoluteFill style={{background: 'linear-gradient(rgba(12,8,5,.72), transparent 45%, transparent 70%, rgba(12,8,5,.6))'}} />
  <Line text="تخيّل تصحى الصباح.." at={-.4} size={106} style={{position: 'absolute', top: 330, width: '100%', textShadow: '0 8px 40px #000'}} />
  <Line text="وسيارتك *انسرقت!*" at={1.35} accent={C.red} mode="slam" stag={.16} size={150} style={{position: 'absolute', top: 470, width: '100%', textShadow: '0 8px 40px #000'}} />
  <Flash at={1.35} d={.25} /></AbsoluteFill>; };
const Empty: React.FC = () => { const t = useT(), m = 46 + Math.floor(t * 2.2); return <AbsoluteFill>
  <GL init={(s) => { street(s); const gm = ghostMat(0xffc987, 1.7, .5); const mm = {paint: gm, glass: gm, dark: gm, rim: gm, head: gm, tail: gm}; const car = makeCar(mm); s.scene.add(car);
      const pts = [[-2.6, 1.25], [2.6, 1.25], [2.6, -1.25], [-2.6, -1.25], [-2.6, 1.25]]; const dash = new THREE.Group(); for (let i = 0; i < 4; i++) { const [x0, z0] = pts[i], [x1, z1] = pts[i + 1], L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / .4); for (let j = 0; j < n; j++) { const q = new THREE.Mesh(new THREE.PlaneGeometry(.24, .055), new THREE.MeshBasicMaterial({color: 0xffd9a0})); q.rotation.set(-Math.PI / 2, 0, i % 2 ? Math.PI / 2 : 0); const f = (j + .5) / n; q.position.set(x0 + (x1 - x0) * f, .02, z0 + (z1 - z0) * f); dash.add(q); } } s.scene.add(dash); return {gm, dash}; }}
    draw={(o, t, s) => { o.gm.uniforms.o.value = .5 * (1 - ip(t, .4, 2.6, 0, 1, lin)) * (.8 + .2 * Math.sin(t * 31)); o.gm.uniforms.scan.value = -3 + ((t * 2.6) % 6); o.dash.children.forEach((c, i) => (c.visible = (i + Math.floor(t * 10)) % 24 > 1 && t > i * .012)); const a = .9 - t * .2; s.camera.position.set(Math.sin(a) * 9.2, 5.6 + t * .25, Math.cos(a) * 9.2); s.camera.lookAt(0, .95, 0); }} fov={40} />
  <Vig o={.8} /><AbsoluteFill style={{background: 'linear-gradient(rgba(12,8,5,.8), transparent 42%)'}} />
  <div style={{position: 'absolute', top: 300, width: '100%', textAlign: 'center', fontFamily: 'Tajawal', fontWeight: 500, fontSize: 60, color: C.goldL, letterSpacing: 6, opacity: ip(t, .1, .4)}}>06:{m}</div>
  <Line text="الموقف فاضي.." at={.15} size={118} style={{position: 'absolute', top: 385, width: '100%'}} /><Line text="*وين* راحت؟" at={1.1} mode="blur" size={150} style={{position: 'absolute', top: 540, width: '100%'}} /></AbsoluteFill>; };
const Reveal: React.FC = () => { const t = useT(), p = spr(t, .05, 14, 70, 1); return <AbsoluteFill style={{background: 'radial-gradient(ellipse at 50% 55%, #6b4a2c, #342518 45%, #120d09 90%)'}}>
  {[0, 1, 2, 3].map((i) => { const k = ((t * .42 + i / 4) % 1); return <div key={i} style={{position: 'absolute', left: 540 - 700 * k, top: 1010 - 700 * k, width: 1400 * k, height: 1400 * k, borderRadius: '50%', border: `3px solid rgba(226,192,141,${(1 - k) * .5})`}} />; })}
  <div style={{position: 'absolute', left: -300, top: 0, width: 520, height: 2200, transform: `rotate(24deg) translateX(${ip(t, 0, 3.6, -300, 1500, lin)}px)`, background: 'linear-gradient(90deg, transparent, rgba(255,226,180,.16), transparent)'}} />
  <div style={{position: 'absolute', inset: 0, top: 90, transform: `translateY(${(1 - p) * 900}px) scale(${1 + t * .025})`}}><Device kind="s20pro" h={900} ry={-34 * (1 - p) - 12 + t * 7} rx={4} rz={(1 - p) * 12} glow={1} sheen={(t - .7) / 1.1} light={1.35} /></div>
  <Line text="جهاز التتبع" at={.25} size={74} weight={700} style={{position: 'absolute', top: 300, width: '100%'}} /><Line text="*S20 Pro*" at={.4} mode="slam" size={150} style={{position: 'absolute', top: 370, width: '100%', direction: 'ltr'}} />
  <Line text="خلّك مطّلع على موقعها" at={1.3} mode="wipe" size={80} style={{position: 'absolute', top: 1545 - 60, width: '100%'}} /><Vig o={.5} /><Flash at={0} /></AbsoluteFill>; };
const Track: React.FC = () => { const t = useT(), e = ip(t, 0, .7, 1, 0), p = ip(t, .3, 4, .06, .97, io); return <AbsoluteFill style={{background: '#1a130d', overflow: 'hidden'}}>
  <div style={{position: 'absolute', inset: 0, perspective: 1400}}><div style={{position: 'absolute', left: -560, top: -300, transform: `rotateX(48deg) rotateZ(${-14 + t * 4}deg) scale(1.25)`, opacity: .75}}><CityMap p={p} w={2200} h={2500} dark zoom={1.3} follow={.8} pinS={.01} /></div></div>
  <AbsoluteFill style={{background: 'linear-gradient(#120d09 12%, rgba(18,13,9,.2) 45%, rgba(18,13,9,.5))'}} />
  <Phone w={560} p={p} rx={8 + e * 40} ry={-20 + t * 6} rz={4 - t * 1.2} title="موقع السيارة" sub="السيارة تتحرك الآن" style={{top: 1125 + e * 1100}} />
  <Line text="تابع موقعها وتنقلاتها" at={.2} size={92} style={{position: 'absolute', top: 300, width: '100%'}} /><Line text="*من* *جوالك*" at={.6} mode="slam" size={112} style={{position: 'absolute', top: 408, width: '100%'}} /><Vig o={.45} /></AbsoluteFill>; };
const Feats: React.FC = () => { const t = useT(), i = Math.min(2, Math.floor(t / 1.65)), u = t - i * 1.65, k = ip(u, 0, .35);
  const num = Math.round(ip(u, .05, .9, 0, 7500)).toLocaleString('en-US');
  return <AbsoluteFill style={{background: ['radial-gradient(circle at 50% 60%, #5d4027, #1a120c 75%)', 'radial-gradient(circle at 50% 60%, #b8955f, #4a321e 80%)', 'radial-gradient(circle at 50% 60%, #fffbf7, #ecd1b6 85%)'][i], transform: shake(t, i * 1.65, 16, .3)}}>
    {i === 0 && <><div style={{position: 'absolute', top: 275, width: '100%', textAlign: 'center', fontFamily: 'Tajawal', fontWeight: 800, fontSize: 270, color: C.goldL, lineHeight: 1, transform: `scale(${1.25 - .25 * k})`}}>{num}</div><Line text="بطارية ملي أمبير ساعة" at={.15} size={80} style={{position: 'absolute', top: 535, width: '100%'}} />
      <div style={{position: 'absolute', left: 190, bottom: 330, width: 700, height: 96, borderRadius: 30, border: `6px solid ${C.goldL}`, padding: 10, display: 'flex', gap: 10, transform: 'scaleX(-1)'}}>{[0, 1, 2, 3, 4, 5].map((j) => <div key={j} style={{flex: 1, borderRadius: 14, background: C.goldL, opacity: u > .12 + j * .12 ? 1 : .12}} />)}</div></>}
    {i === 1 && <><Line text="مغناطيس *قوي* *جدًا*" at={0} accent="#fffbf7" color={C.ink} mode="slam" size={118} style={{position: 'absolute', top: 340, width: '100%'}} /><Line text="يثبت على الأسطح المعدنية المناسبة" at={.2} size={58} weight={700} color={C.ink} style={{position: 'absolute', top: 495, width: '100%'}} />
      <svg style={{position: 'absolute', inset: 0}} width={1080} height={1920}>{[0, 1, 2, 3, 4].map((j) => { const q = (u * 1.3 + j / 5) % 1; return <path key={j} d={`M${540 - 520 * q} 1000 a${520 * q} ${600 * q} 0 0 1 ${1040 * q} 0 a${520 * q} ${600 * q} 0 0 1 ${-1040 * q} 0`} fill="none" stroke="#fffbf7" strokeOpacity={(1 - q) * .7} strokeWidth={7} />; })}</svg></>}
    {i === 2 && <><Line text="بدون *تمديدات* *كهربائية*" at={0} accent="#8a6231" color={C.black} mode="slam" size={104} style={{position: 'absolute', top: 340, width: '100%'}} /><Line text="تركيب سهل" at={.25} size={76} weight={700} color={C.brown} style={{position: 'absolute', top: 500, width: '100%'}} />
      <svg style={{position: 'absolute', inset: 0}} width={1080} height={1920}><g fill="none" stroke={C.brown} strokeWidth={16} strokeLinecap="round">{[-1, 1].map((s) => <g key={s} transform={`translate(${540 + s * 540} 1020) scale(${-s} 1)`} opacity={1 - ip(u, .45, .9)}><path d={`M0 0 C90 -130 130 120 ${230 - 120 * ip(u, .3, .8)} 10`} /></g>)}</g></svg></>}
    <div style={{position: 'absolute', inset: 0, top: 175, transform: i === 1 ? `translateY(${(1 - ip(u, 0, .18, 0, 1, (n) => n * n * n)) * -900}px)` : `scale(${.8 + .2 * k})`}}><Device kind="s20pro" h={760} ry={[-20, 14, -14][i] + u * 9} sheen={(u - .3) / .9} light={1.3} glow={i === 0 ? 1 : 0} /></div>
    <Flash at={i * 1.65} d={.22} /></AbsoluteFill>; };
export const V1: React.FC = () => <><Scenes id="v1" names={['هوك – السرقة', 'الموقف فاضي', 'كشف S20 Pro', 'التتبع', 'المميزات', 'الختام']} tail={.6}>{[<Hook />, <Empty />, <Reveal />, <Track />, <Feats />, <EndCard kind="s20pro" variant="iris" product="جهاز التتبع S20 Pro" line="خلّك أقرب لمركبتك" note="يحتاج الجهاز إلى تفعيل خدمة التتبع واتصال بالشبكة، وتختلف الدقة وسرعة التحديث بحسب التغطية ومكان التركيب." />]}</Scenes><Grain /></>;

