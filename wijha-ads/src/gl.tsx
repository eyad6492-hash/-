import React, {useLayoutEffect, useRef} from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type Stage = {renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera};
/** Deterministic three.js canvas: `init` builds the scene once, `draw` poses it for time t (seconds). */
export function GL<T>({init, draw, w = 1080, h = 1920, dpr = 1, fov = 35, style}: {
  init: (s: Stage) => T; draw: (o: T, t: number, s: Stage) => void; w?: number; h?: number; dpr?: number; fov?: number; style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = useRef<{s: Stage; o: T} | null>(null);
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  useLayoutEffect(() => {
    const renderer = new THREE.WebGLRenderer({canvas: ref.current!, antialias: true, alpha: true, preserveDrawingBuffer: true});
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(fov, w / h, 0.1, 200);
    const s = {renderer, scene, camera};
    st.current = {s, o: init(s)};
    return () => { st.current = null; renderer.dispose(); };
    // eslint-disable-next-line
  }, []);
  useLayoutEffect(() => {
    if (!st.current) return;
    const {s, o} = st.current;
    draw(o, frame / fps, s);
    s.renderer.render(s.scene, s.camera);
  });
  return <canvas ref={ref} style={{position: 'absolute', inset: 0, width: w, height: h, ...style}} />;
}

export const GOLD = 0xc9a063, CREAM = 0xfffbf7, BROWN = 0x342518;

/** Softbox studio reflections. */
export function studioEnv(s: Stage, warm = true, base = 0x0b0806) {
  const e = new THREE.Scene();
  e.background = new THREE.Color(base);
  const box = (x: number, y: number, z: number, w: number, h: number, c: number, i: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide}));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); e.add(m);
  };
  box(0, 9, 0, 14, 3, 0xffffff, 5);
  box(-9, 3, 4, 2, 7, warm ? 0xffc98a : 0xffffff, 5);
  box(9, 3, 5, 2, 7, warm ? 0xffe6c4 : 0xffffff, 3);
  box(0, 3, -10, 14, 1.2, 0xffd9a0, 3);
  box(3, 2, 10, 8, 1.2, 0xffffff, 1.6);
  const p = new THREE.PMREMGenerator(s.renderer);
  const t = p.fromScene(e, 0.02).texture;
  s.scene.environment = t;
  return t;
}

export type Dissolve = {uD: {value: number}};
/** Burn-away dissolve with a glowing edge, usable on any built-in material. */
export function dissolvable<M extends THREE.Material>(mat: M, d: Dissolve, edge = 0xffb45a): M {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uD = d.uD; sh.uniforms.uE = {value: new THREE.Color(edge)};
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWp; uniform float uD; uniform vec3 uE;
float h3(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
float nn=n3(vWp*5.)*.35+n3(vWp*14.)*.15+(vWp.x+2.4)/4.8*.5; float k=nn-uD*1.15+.05; if(uD>.001){ if(k<0.) discard; float ee=smoothstep(.1,0.,k); gl_FragColor.rgb=mix(gl_FragColor.rgb, mix(vec3(.85,.36,.08), vec3(1.,.86,.6), smoothstep(.045,0.,k)), ee); }`);
  };
  return mat;
}

export function ghostMat(color = GOLD, power = 1.6, opacity = 1, additive = true) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {c: {value: new THREE.Color(color)}, p: {value: power}, o: {value: opacity}, scan: {value: -99}},
    vertexShader: 'varying vec3 n;varying vec3 v;varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;vec4 m=modelViewMatrix*vec4(position,1.);n=normalize(normalMatrix*normal);v=normalize(-m.xyz);gl_Position=projectionMatrix*m;}',
    fragmentShader: 'uniform vec3 c;uniform float p,o,scan;varying vec3 n,v,w;void main(){float f=pow(1.-abs(dot(n,v)),p);float s=smoothstep(.22,0.,abs(w.x-scan));gl_FragColor=vec4(c*(1.+s),(f*.85+.05+s*.7)*o);}',
  });
}

const cr = (a: number[][], x: number) => { // smooth station interpolation
  let i = 0; while (i < a.length - 2 && a[i + 1][0] < x) i++;
  const p0 = a[Math.max(0, i - 1)], p1 = a[i], p2 = a[i + 1], p3 = a[Math.min(a.length - 1, i + 2)];
  const t = (x - p1[0]) / (p2[0] - p1[0]), h = p2[0] - p1[0];
  return p1.map((_, k) => {
    const m1 = (p2[k] - p0[k]) / ((p2[0] - p0[0]) || 1) * h, m2 = (p3[k] - p1[k]) / ((p3[0] - p1[0]) || 1) * h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[k] + (t3 - t2) * m2;
  });
};
function loft(st: number[][], sec: (s: number[]) => number[][], n = 90, x0 = st[0][0], x1 = st[st.length - 1][0]) {
  const pos: number[] = [], idx: number[] = []; let m = 0;
  for (let i = 0; i <= n; i++) {
    const x = x0 + (x1 - x0) * i / n, half = sec(cr(st, x));
    const ring = [...half, ...half.slice(0, -1).reverse().map(([z, y]) => [-z, y])];
    m = ring.length; ring.forEach(([z, y]) => pos.push(x, y, z));
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  for (const i of [0, n]) for (let j = 1; j < m - 1; j++) { const a = i * m; i ? idx.push(a, a + j, a + j + 1) : idx.push(a, a + j + 1, a + j); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const LOW = [[-2.34, .66, .46, .78], [-2.3, .78, .36, .88], [-2.15, .89, .29, .97], [-1.8, .95, .27, 1.03], [-1.1, .97, .26, 1.09], [0, .98, .26, 1.1], [1.2, .98, .26, 1.13], [1.9, .96, .28, 1.14], [2.2, .9, .33, 1.1], [2.31, .82, .42, 1.0], [2.35, .72, .5, .92]];
const TOP = [[-1.12, .84, 1.09], [-.72, .85, 1.38], [-.3, .86, 1.63], [.1, .86, 1.71], [.9, .86, 1.72], [1.5, .85, 1.67], [1.9, .84, 1.5], [2.22, .82, 1.1]];
const bodySec = ([, w, b, t]: number[]) => { const h = t - b; return [[0, b], [.8 * w, b], [.95 * w, b + .06 * h], [.985 * w, b + .2 * h], [.975 * w, b + .42 * h], [w, b + .62 * h], [.995 * w, b + .74 * h], [.95 * w, b + .88 * h], [.88 * w, b + .96 * h], [.6 * w, t + .01], [.3 * w, t + .025], [0, t + .03]]; };
const topSec = ([, w, t]: number[]) => { const b = 1.05, h = Math.max(t - b, .01); return [[w, b], [w - .02, b + .15 * h], [w - .07 * Math.min(1, h * 1.6), b + .55 * h], [w - .13 * Math.min(1, h * 1.6), b + .86 * h], [w - .2 * Math.min(1, h * 1.6), b + .96 * h], [w * .5, t], [0, t + .015]]; };

export type CarMats = {paint: THREE.Material; glass: THREE.Material; dark: THREE.Material; rim: THREE.Material; head: THREE.Material; tail: THREE.Material};
export const carMats = (d: Dissolve, color = 0x2a1c12): CarMats => ({
  paint: dissolvable(new THREE.MeshPhysicalMaterial({color, metalness: .75, roughness: .32, clearcoat: 1, clearcoatRoughness: .06, side: THREE.DoubleSide}), d),
  glass: dissolvable(new THREE.MeshPhysicalMaterial({color: 0x050505, metalness: .3, roughness: .05, clearcoat: 1, side: THREE.DoubleSide}), d),
  dark: dissolvable(new THREE.MeshStandardMaterial({color: 0x060606, roughness: .75}), d),
  rim: dissolvable(new THREE.MeshStandardMaterial({color: 0xb9a285, metalness: 1, roughness: .28}), d),
  head: dissolvable(new THREE.MeshBasicMaterial({color: new THREE.Color(0xfff0d8).multiplyScalar(2.2)}), d),
  tail: dissolvable(new THREE.MeshBasicMaterial({color: new THREE.Color(0xff2a1c).multiplyScalar(1.6)}), d),
});
export function makeCar(m: CarMats) {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, r?: [number, number, number]) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); if (r) o.rotation.set(...r); o.castShadow = true; g.add(o); return o; };
  add(loft(LOW, bodySec, 110), m.paint);
  add(loft(TOP, topSec, 80), m.glass);
  // roof skin + pillars
  add(loft(TOP.map(([x, w, t]) => [x, w, t + .012]), (s) => topSec(s).slice(4).map(([z, y]) => [z + .012, y]), 60, -.28, 1.82), m.paint);
  for (const sd of [1, -1]) {
    const pil = (pts: number[][], r = .028) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2] * sd))), 14, r, 6), m.paint);
    pil([[-1.08, 1.1, .85], [-.7, 1.37, .8], [-.28, 1.61, .7]]);
    pil([[.35, 1.1, .865], [.36, 1.4, .8], [.38, 1.67, .7]]);
    pil([[1.3, 1.12, .86], [1.3, 1.42, .8], [1.28, 1.66, .69]], .036);
    pil([[2.12, 1.14, .82], [1.95, 1.42, .74], [1.78, 1.58, .67]], .05);
    add(new RoundedBoxGeometry(.2, .15, .16, 3, .05), m.paint, -.72, 1.2, 1.0 * sd);
    add(new RoundedBoxGeometry(2.7, .1, .05, 2, .02), m.dark, .05, .34, .95 * sd);
    add(new RoundedBoxGeometry(.22, .025, .03, 2, .01), m.rim, .12, .94, .975 * sd);
    add(new RoundedBoxGeometry(.22, .025, .03, 2, .01), m.rim, 1.1, .95, .975 * sd);
    for (const x of [-.62, .36, 1.32]) add(new THREE.BoxGeometry(.008, .62, .01), m.dark, x, .72, .967 * sd);
    add(new RoundedBoxGeometry(.05, .055, .46, 2, .02), m.head, -2.27, .84, .56 * sd, [0, .42 * sd, 0]);
    add(new RoundedBoxGeometry(.3, .035, .02, 2, .01), m.head, -2.02, .865, .9 * sd, [0, -.24 * sd, 0]);
    add(new RoundedBoxGeometry(.05, .06, .5, 2, .02), m.tail, 2.29, .93, .52 * sd, [0, -.3 * sd, 0]);
    for (const x of [-1.42, 1.42]) {
      add(new THREE.CylinderGeometry(.455, .455, .1, 40), m.dark, x, .42, .945 * sd, [Math.PI / 2, 0, 0]);
      add(new THREE.CylinderGeometry(.385, .385, .25, 40), m.dark, x, .385, .89 * sd, [Math.PI / 2, 0, 0]);
      add(new THREE.TorusGeometry(.265, .018, 8, 40), m.rim, x, .385, 1.012 * sd);
      const w = new THREE.Group(); w.name = 'wheel'; w.position.set(x, .385, 1.005 * sd); g.add(w);
      for (let i = 0; i < 10; i++) { const s = new THREE.Mesh(new RoundedBoxGeometry(.25, i % 2 ? .022 : .04, .03, 1, .008), m.rim); const a = i * Math.PI / 5; s.position.set(Math.cos(a) * .14, Math.sin(a) * .14, 0); s.rotation.z = a; w.add(s); }
      const c = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .05, 20), m.rim); c.rotation.x = Math.PI / 2; w.add(c);
    }
  }
  add(new RoundedBoxGeometry(.05, .26, 1.0, 2, .03), m.dark, -2.31, .6, 0);
  for (let i = 0; i < 4; i++) add(new RoundedBoxGeometry(.03, .014, .94, 1, .005), m.rim, -2.335, .52 + i * .055, 0);
  add(new RoundedBoxGeometry(.03, .03, 1.1, 1, .01), m.tail, 2.33, .94, 0);
  return g;
}

export const std = (color: number, rough = .6, metal = 0) => new THREE.MeshPhysicalMaterial({color, roughness: rough, metalness: metal, clearcoat: rough < .5 ? .6 : 0});
type MM = (c: number, r?: number, m?: number) => THREE.Material;
const rb = (g: THREE.Group, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, r = .05) => { const o = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 5, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), mat); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
const tube = (g: THREE.Group, mat: THREE.Material, pts: number[][], r: number) => { const o = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...(p as [number, number, number])))), 40, r, 10), mat); o.castShadow = true; g.add(o); return o; };
export function makeBag(mk: MM = std) { // travel bag
  const g = new THREE.Group(), l = mk(0x6b4428, .55), d = mk(0x2c1c11, .6), b = mk(0xc9a063, .25, 1);
  rb(g, l, 1.9, 1.05, .85, 0, .55, 0, .3); rb(g, d, 1.94, .16, .88, 0, .12, 0, .07);
  for (const s of [-1, 1]) { rb(g, d, .14, 1.09, .89, .5 * s, .55, 0, .05); rb(g, d, .1, .55, .6, .96 * s, .55, 0, .04); }
  rb(g, d, 1.3, .04, .06, 0, 1.08, 0, .015);
  for (const z of [.3, -.3]) { tube(g, d, [[-.5, .95, z * 1.35], [-.42, 1.35, z], [0, 1.52, z * .6], [.42, 1.35, z], [.5, .95, z * 1.35]], .045); }
  for (const s of [-1, 1]) rb(g, b, .16, .1, .04, .5 * s, .93, .45, .02);
  rb(g, d, .62, .4, .06, 0, .5, .43, .05); rb(g, b, .1, .07, .04, 0, .66, .47, .02);
  return g;
}
export function makeToolbox(mk: MM = std) {
  const g = new THREE.Group(), c = mk(0xb5792d, .35), d = mk(0x17120e, .5), b = mk(0xd8c3a0, .25, 1);
  rb(g, c, 1.9, .72, .85, 0, .37, 0, .07); rb(g, d, 1.98, .3, .92, 0, .86, 0, .08); rb(g, d, 1.96, .1, .9, 0, .05, 0, .03);
  tube(g, d, [[-.42, .98, 0], [-.4, 1.2, 0], [-.25, 1.28, 0], [.25, 1.28, 0], [.4, 1.2, 0], [.42, .98, 0]], .055);
  for (const s of [-1, 1]) { rb(g, b, .2, .32, .06, .55 * s, .72, .46, .03); rb(g, d, .12, .08, .04, .55 * s, .74, .49, .02); }
  rb(g, d, .7, .22, .03, 0, .4, .42, .02);
  return g;
}
export function makeCase(mk: MM = std) { // equipment hard case
  const g = new THREE.Group(), c = mk(0x26221f, .5), d = mk(0x100d0b, .5), b = mk(0xc9a063, .25, 1);
  rb(g, c, 1.7, 1.25, .62, 0, .66, 0, .1); rb(g, d, 1.76, .05, .68, 0, .7, 0, .02);
  for (const x of [-.55, -.18, .18, .55]) { rb(g, d, .12, 1.18, .68, x, .66, 0, .04); }
  for (const s of [-1, 1]) { rb(g, b, .2, .2, .05, .36 * s, .7, .35, .03); for (const y of [.12, 1.2]) rb(g, b, .16, .16, .66, .8 * s, y, 0, .05); }
  tube(g, d, [[-.28, 1.27, 0], [-.27, 1.42, 0], [0, 1.46, 0], [.27, 1.42, 0], [.28, 1.27, 0]], .05);
  return g;
}
export function glowTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!; const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.2, 'rgba(255,255,255,.55)'); g.addColorStop(.5, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
export function glow(color: number, size: number, op = 1, additive = true) { const s = new THREE.Sprite(new THREE.SpriteMaterial({map: glowTex(), color, transparent: true, opacity: op, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending})); s.scale.setScalar(size); return s; }
export {THREE, RoundedBoxGeometry};
