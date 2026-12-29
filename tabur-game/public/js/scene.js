import * as THREE from '../vendor/three.module.min.js';
export const H = .64, DEPTH = .98;            // real proportions of the box, 1 = its width
const TAU = Math.PI * 2, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lerp = (a, b, k) => a + (b - a) * k;

function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// What shows where a box is sliced: board edges, three drawers, sandwiches in Tabur's lined paper.
const cutaway = () => canvas(512, 330, g => {
  g.fillStyle = '#000000'; g.fillRect(0, 0, 512, 330);
  for (let k = 0; k < 3; k++) {
    const y = 9 + k * 106;
    g.fillStyle = '#3f8b8e'; g.fillRect(9, y, 494, 100);
    g.fillStyle = '#000000'; g.fillRect(9, y + 93, 494, 7);
    const s = g.createLinearGradient(0, y + 14, 0, y + 93);
    s.addColorStop(0, '#dfe9e8'); s.addColorStop(.3, '#fff'); s.addColorStop(1, '#bccfce'); g.fillStyle = s;
    g.save(); g.beginPath(); g.roundRect(20, y + 14, 472, 79, 34); g.fill(); g.clip();
    g.strokeStyle = '#79b7b8'; g.lineWidth = 2.5; g.beginPath();
    for (let i = 0; i < 8; i++) { const x = 40 + i * 62; g.moveTo(x, y + 10); g.quadraticCurveTo(x + 14, y + 52, x - 4, y + 96); }
    g.moveTo(16, y + 40); g.quadraticCurveTo(250, y + 50, 496, y + 38); g.moveTo(16, y + 70); g.quadraticCurveTo(250, y + 80, 496, y + 68); g.stroke();
    g.strokeStyle = '#0000001c'; g.lineWidth = 5; g.beginPath(); g.moveTo(150 + k * 60, y + 14); g.lineTo(120 + k * 60, y + 93); g.moveTo(330 - k * 40, y + 14); g.lineTo(352 - k * 40, y + 93); g.stroke(); g.restore();
  }
});
// The perforated teal counter from the photo.
const holes = (nx, ny, base) => canvas(nx * 24, ny * 24, g => {
  g.fillStyle = base; g.fillRect(0, 0, nx * 24, ny * 24);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = i * 24 + 12, y = j * 24 + 12;
    g.fillStyle = '#d4eeec'; g.beginPath(); g.arc(x, y + 1.6, 6.4, 0, TAU); g.fill();
    g.fillStyle = '#35797c'; g.beginPath(); g.arc(x, y, 6, 0, TAU); g.fill();
  }
});

export async function createScene(el, onProgress = () => {}) {
  const gl = new THREE.WebGLRenderer({ canvas: el, antialias: true, powerPreference: 'high-performance' });
  gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFSoftShadowMap; gl.autoClear = false;
  let ratio = Math.min(devicePixelRatio || 1, 2);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, .1, 200);
  scene.add(new THREE.HemisphereLight('#ffffff', '#d6e8e5', 2.0));
  const sun = new THREE.DirectionalLight('#fff4e6', 2.1); scene.add(sun, sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -.0006; sun.shadow.normalBias = .012; sun.shadow.radius = 4;
  Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: .5, far: 16 });

  let done = 0;
  const load = async n => {
    const t = await new THREE.TextureLoader().loadAsync('img/box-' + n + '.jpg');
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = gl.capabilities.getMaxAnisotropy(); onProgress(++done / 3); return t;
  };
  const [front, top, side] = await Promise.all(['front', 'top', 'side'].map(load));
  const mat = map => new THREE.MeshLambertMaterial({ map });
  const mats = [mat(front), mat(top), mat(side), mat(cutaway()), new THREE.MeshLambertMaterial({ color: '#8fcfcd' })];

  // A box slice showing the print between u0 and u1, so a cut box keeps the rest of its print in place.
  function slice(u0, u1) {
    const w = u1 - u0, x = w / 2, y = H / 2, z = DEPTH / 2, P = [], N = [], U = [], I = [], g = new THREE.BufferGeometry();
    const face = (m, a, b, c, d, n, ua, ub) => {
      const i = P.length / 3; P.push(...a, ...b, ...c, ...d); for (let k = 0; k < 4; k++) N.push(...n);
      U.push(ua, 0, ub, 0, ub, 1, ua, 1); g.addGroup(I.length, 6, m); I.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    face(0, [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], [0, 0, 1], u0, u1);
    face(1, [-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], [0, 1, 0], u0, u1);
    face(u0 > .001 ? 3 : 2, [-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], [-1, 0, 0], 0, 1);
    face(u1 < .999 ? 3 : 2, [x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], [1, 0, 0], 0, 1);
    face(4, [x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], [0, 0, -1], 0, 1);
    face(4, [-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], [0, -1, 0], 0, 1);
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
    const m = new THREE.Mesh(g, mats); m.castShadow = m.receiveShadow = true; return m;
  }

  // Tiled wall behind, as on Tabur's own packaging. Its colour changes as the tower climbs.
  const wall = [['#fbfcfa', '#c5dedd'], ['#f3d9cf', '#fbeee9'], ['#a9d8d6', '#c9e8e6'], ['#efc7b4', '#f8dfd3'], ['#5fa9ab', '#7fc0c0'], ['#24575b', '#33696d']].map(p => p.map(c => new THREE.Color(c)));
  const bgU = { a: { value: wall[0][0].clone() }, b: { value: wall[0][1].clone() }, y: { value: 0 }, size: { value: new THREE.Vector2(1, 1) }, cell: { value: 60 } };
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: bgU, vertexShader: 'void main(){gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader: `uniform vec3 a,b;uniform float y,cell;uniform vec2 size;
      void main(){vec2 p=gl_FragCoord.xy;vec2 q=vec2(p.x-size.x*.5,p.y+y*cell)/cell+.5;vec2 d=abs(fract(q)-.5)*cell;
      float l=1.-smoothstep(.6,1.7,min(cell*.5-d.x,cell*.5-d.y));vec2 v=p/size-vec2(.5,.55);
      vec3 c=mix(a,b,l);c*=1.-.16*dot(v,v)*2.;gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
      }` }));
  const back = new THREE.Scene(); back.add(bg); const flat = new THREE.Camera();

  const counter = new THREE.Group(); scene.add(counter);
  { const m = (nx, ny, c) => new THREE.MeshLambertMaterial({ map: holes(nx, ny, c) }), e = new THREE.MeshLambertMaterial({ color: '#7fc4c3' });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(2.5, .09, 1.75), [e, e, m(40, 28, '#93d2d0'), e, e, e]); slab.position.y = -.045;
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.36, 6, 1.6), [m(26, 66, '#8ccbca'), m(26, 66, '#8ccbca'), e, e, m(38, 96, '#8ccbca'), e]); body.position.y = -3.09;
    slab.receiveShadow = body.receiveShadow = true; counter.add(slab, body); }

  const tower = new THREE.Group(); scene.add(tower);
  let boxes = [], falling = [], moving = null, focus = 0, shake = 0, wobble = 0, wobT = 0, mode = 'home', time = 0, inset = { top: 0, bottom: 0 }, stage = 0, zoom = 1, endT = 0;

  // Paper bits and the ring for an exact drop
  const COUNT = 130, bits = new THREE.InstancedMesh(new THREE.PlaneGeometry(.055, .085), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), COUNT), B = [], o = new THREE.Object3D();
  bits.frustumCulled = false; bits.visible = false; scene.add(bits);
  ['#8fcfcd', '#f3d3c6', '#000000', '#ffffff', '#c0303a'].forEach((c, k, a) => { for (let i = k; i < COUNT; i += a.length) bits.setColorAt(i, new THREE.Color(c)); });
  const rings = [];
  function ring(w, x, y, k) {
    const s = new THREE.Shape(), a = w / 2 + .02, b = DEPTH / 2 + .02, t = .035; s.moveTo(-a - t, -b - t); s.lineTo(a + t, -b - t); s.lineTo(a + t, b + t); s.lineTo(-a - t, b + t);
    const h = new THREE.Path(); h.moveTo(-a, -b); h.lineTo(-a, b); h.lineTo(a, b); h.lineTo(a, -b); s.holes.push(h);
    const m = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color: k > 2 ? '#c0303a' : '#ffffff', transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, y, 0); m.userData.t = 0; scene.add(m); rings.push(m);
  }
  const free = m => { m.parent?.remove(m); m.geometry.dispose(); };
  function clear() { [...boxes, ...falling, moving].forEach(m => m && free(m)); boxes = []; falling = []; moving = null; wobble = shake = 0; tower.position.set(0, 0, 0); }
  const put = (u0, u1, x, i) => { const m = slice(u0, u1); m.position.set(x, i * H + H / 2, 0); m.userData = { x, u0, u1 }; tower.add(m); boxes.push(m); return m; };
  const last = () => boxes[boxes.length - 1];

  const api = {
    home() {
      clear(); mode = 'home'; stage = 0; zoom = 1;
      [0, .05, -.06, .04].forEach((r, i) => { put(0, 1, [0, .03, -.03, .02][i], i).rotation.y = r; });
    },
    start() { clear(); mode = 'play'; stage = 0; zoom = 1; focus = 0; put(0, 1, 0, 0); },
    // The next box, as wide as the one it has to land on
    spawn(x) { const l = last().userData; moving = slice(l.u0, l.u1); moving.userData = { u0: l.u0, u1: l.u1 }; moving.position.set(x, boxes.length * H + H / 2 + .26, 0); moving.scale.setScalar(.9); scene.add(moving); },
    move(x) { if (moving) { moving.position.x = x; moving.scale.setScalar(Math.min(1, moving.scale.x + .04)); } },
    // Lets the box go, then shows the result e of the rules. land() runs on contact.
    release(e, s, land) {
      const m = moving; moving = null; m.scale.setScalar(1);
      falling.push(m); m.userData.drop = { t: 0, y0: m.position.y, y1: H * boxes.length + H / 2, e, w: s.w, x: s.x, land };
    },
    celebrate(n = COUNT) {
      if (calm) n = 24; bits.visible = true; const y = focus + .4;
      for (let i = 0; i < n; i++) B[i] = { x: (Math.random() - .5) * .8, y, z: (Math.random() - .5) * .8, vx: (Math.random() - .5) * 3.4, vy: 1.8 + Math.random() * 3.4, vz: (Math.random() - .5) * 2.4, r: Math.random() * 6, s: 3 + Math.random() * 8, t: 1.5 + Math.random() };
    },
    stage(n) { stage = Math.min(wall.length - 1, n); },
    end() { mode = 'end'; endT = 0; wobble = calm ? 0 : .16; wobT = 0; },
    inset(t, b) { inset = { top: t, bottom: b }; },
    resize, frame, info: () => ({ calls: gl.info.render.calls, ratio }), lower() { if (ratio > 1) { ratio = Math.max(1, ratio - .5); resize(); } },
  };

  function hit(m, d) {
    const { e, w, x } = d, l = last().userData, wide = e.from.w; free(m);
    if (e.kind === 'miss') { tumble(l.u0, l.u1, e.at, Math.sign(e.d)); shake = calm ? 0 : .07; d.land(); return; }
    let { u0, u1 } = l;
    if (e.kind === 'cut') {
      const c = wide - w;
      if (e.d > 0) { tumble(u1 - c, u1, x + w / 2 + c / 2, 1); u1 -= c; } else { tumble(u0, u0 + c, x - w / 2 - c / 2, -1); u0 += c; }
    } else if (e.grew) { u0 = Math.max(0, Math.min(1 - w, u0 - (w - wide) / 2)); u1 = u0 + w; }
    const b = put(u0, u1, x, boxes.length); b.userData.t = 0; b.userData.from = e.grew ? wide / w : 1;
    if (e.kind === 'perfect') ring(w, x, boxes.length * H - H + .012, e.combo); else shake = calm ? 0 : .02;
    wobble = calm ? 0 : e.kind === 'perfect' ? .008 : .02 + Math.min(.05, Math.abs(e.d) * .14); wobT = 0; d.land();
  }
  function tumble(u0, u1, x, dir) {
    if (u1 - u0 < .004) return;
    const m = slice(u0, u1); m.position.set(x, H * boxes.length + H / 2, 0);
    m.userData.v = { x: dir * (.7 + Math.random() * .4), y: .5, z: .35, rz: -dir * (2 + Math.random() * 1.6), rx: .9 }; scene.add(m); falling.push(m);
  }

  function resize() {
    const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight; gl.setPixelRatio(ratio); gl.setSize(w, h, false);
    cam.aspect = w / h; bgU.size.value.set(w * ratio, h * ratio); bgU.cell.value = Math.max(52, Math.min(86, w / 6.5)) * ratio;
  }

  function frame(dt) {
    time += dt; wobT += dt;
    for (let i = falling.length; i--;) {
      const m = falling[i], d = m.userData.drop, v = m.userData.v;
      if (d) { d.t += dt / .13; const k = Math.min(1, d.t); m.position.y = lerp(d.y0, d.y1, k * k); if (k === 1) { falling.splice(i, 1); hit(m, d); } }
      else { v.y -= 9.5 * dt; m.position.x += v.x * dt; m.position.y += v.y * dt; m.position.z += v.z * dt; m.rotation.z += v.rz * dt; m.rotation.x += v.rx * dt; if (m.position.y < focus - 14) { free(m); falling.splice(i, 1); } }
    }
    const n = boxes.length, sway = wobble * Math.exp(-wobT * (mode === 'end' ? 1.7 : 5)) * Math.sin(wobT * (mode === 'end' ? 8 : 21));
    boxes.forEach((m, i) => {
      const u = m.userData, k = Math.max(0, 1 - (n - 1 - i) / 9); if (mode !== 'home') m.position.x = u.x + sway * k * k;
      if (u.t !== undefined && u.t < 1) { u.t = Math.min(1, u.t + dt / .24); const q = calm ? 0 : Math.sin(u.t * Math.PI) * (1 - u.t) * .16; m.scale.set((calm ? 1 : lerp(u.from, 1, 1 - (1 - u.t) ** 3)) * (1 + q * .5), 1 - q, 1 + q * .5); m.position.y = i * H + H / 2 - H * q / 2; }
    });
    for (let i = rings.length; i--;) { const r = rings[i]; r.userData.t += dt / .55; const t = r.userData.t; r.scale.setScalar(1 + t * .55); r.material.opacity = 1 - t; if (t >= 1) { free(r); r.material.dispose(); rings.splice(i, 1); } }
    if (bits.visible) {
      let live = 0;
      for (let i = 0; i < COUNT; i++) { const p = B[i]; if (p && p.t > 0) { live++; p.t -= dt; p.vy -= 5 * dt; p.vx *= .985; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; o.position.set(p.x, p.y, p.z); o.rotation.set(p.r + time * p.s, time * p.s * .7, p.r); o.scale.setScalar(Math.min(1, p.t * 3)); } else o.scale.setScalar(0); o.updateMatrix(); bits.setMatrixAt(i, o.matrix); }
      bits.instanceMatrix.needsUpdate = true; bits.visible = live > 0;
    }

    // Camera: fits the free part of the screen between the panels above and below
    const w = el.clientWidth || 1, h = el.clientHeight || 1, freeH = Math.max(.25, 1 - (inset.top + inset.bottom) / h), tan = Math.tan(cam.fov * Math.PI / 360);
    let yaw = .5, pitch = .4, target, need, wide;
    if (mode === 'play') { target = Math.max(H * 1.1, n * H - H * .35); need = 4.3; wide = 2.75; }
    else if (mode === 'home') { target = H * 1.9; need = 4 * H + 1.25; wide = 2.05; yaw = .5 + (calm ? 0 : Math.sin(time * .45) * .16); pitch = .33; }
    else { endT += dt; target = n * H / 2; need = n * H + 1.5; wide = 1.9; pitch = .3; }
    const dist = Math.max(need / (2 * tan * freeH), wide / (2 * tan * cam.aspect)), k = 1 - Math.exp(-dt * (mode === 'play' ? 6 : 3.2));
    if (zoom === 1 && !cam.userData.ok) { cam.userData = { ok: true, dist, yaw, pitch, sh: 0 }; focus = target; }
    const u = cam.userData; focus = lerp(focus, target, k); u.dist = lerp(u.dist, dist, k); u.yaw = lerp(u.yaw, yaw, k); u.pitch = lerp(u.pitch, pitch, k); u.sh = lerp(u.sh, (inset.bottom - inset.top) / 2, k);
    shake *= Math.exp(-dt * 9); const jx = Math.sin(time * 71) * shake, jy = Math.cos(time * 63) * shake;
    cam.position.set(-Math.sin(u.yaw) * Math.cos(u.pitch) * u.dist + jx, focus + Math.sin(u.pitch) * u.dist + jy, Math.cos(u.yaw) * Math.cos(u.pitch) * u.dist);
    cam.lookAt(jx, focus + jy, 0); cam.setViewOffset(w, h, 0, u.sh, w, h); cam.updateProjectionMatrix();
    const sy = mode === 'end' ? Math.max(focus, n * H - 1.5) : focus; sun.position.set(2.1, sy + 6.2, 3); sun.target.position.set(0, sy, 0);
    bgU.y.value = focus * .55; const c = wall[mode === 'home' ? 0 : stage], ck = 1 - Math.exp(-dt * 1.6); bgU.a.value.lerp(c[0], ck); bgU.b.value.lerp(c[1], ck);
    gl.clear(); gl.render(back, flat); gl.render(scene, cam);
  }
  resize(); api.home(); return api;
}
