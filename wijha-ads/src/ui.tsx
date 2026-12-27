import React from 'react';
import {AbsoluteFill, Img, interpolate, random, spring, staticFile, useCurrentFrame, useVideoConfig, Easing} from 'remotion';

export const C = {cream: '#fffbf7', sand: '#f5e3d1', gold: '#b8955f', goldL: '#e2c08d', brown: '#4a321e', deep: '#342518', ink: '#120f0e', black: '#1d1b1a', red: '#f87171', redD: '#991b1b'};
export const FONT = 'Brand, Tajawal, sans-serif';
const cl = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
export const useT = () => useCurrentFrame() / useVideoConfig().fps;
export const ip = (t: number, a: number, b: number, x = 0, y = 1, e: (n: number) => number = Easing.bezier(.22, 1, .36, 1)) => interpolate(t, [a, b], [x, y], {...cl, easing: e});
export const lin = (n: number) => n;
export const io = Easing.bezier(.65, 0, .35, 1);
export const spr = (t: number, at = 0, damping = 13, stiffness = 150, mass = .8) => t < at ? 0 : spring({frame: (t - at) * 30, fps: 30, config: {damping, stiffness, mass}});

let cx: CanvasRenderingContext2D | null = null;
/** Shrinks a one-line text so it never leaves the TikTok-safe width. Fonts are loaded before anything renders. */
const fitSize = (text: string, size: number, weight: number, max: number) => { cx ??= document.createElement('canvas').getContext('2d')!; cx.font = `${weight} 100px ${FONT}`; const w = cx.measureText(text.replace(/\*/g, '')).width * size / 100 * 1.04; return w > max ? size * max / w : size; };
/** Animated Arabic line. Words stay whole so the letters keep joining. `*word*` = accent colour. */
export const Line: React.FC<{text: string; at?: number; out?: number; size?: number; color?: string; accent?: string; weight?: number; mode?: 'rise' | 'slam' | 'blur' | 'wipe'; stag?: number; style?: React.CSSProperties; lh?: number; fit?: number}> =
({text, at = 0, out = 99, size = 100, color = C.cream, accent = C.goldL, weight = 800, mode = 'rise', stag = .07, style, lh = 1.25, fit = 900}) => {
  size = fitSize(text, size, weight, fit);
  const t = useT(); let hot = false;
  const words = text.split(' ').map((w) => { const s = w.startsWith('*'); if (s) hot = true; const o = {w: w.replace(/\*/g, ''), hot}; if (/\*[^*]*$/.test(w.slice(s ? 1 : 0)) || (s && w.slice(1).includes('*'))) hot = false; return o; });
  const o = ip(t, out, out + .22, 0, 1, Easing.in(Easing.cubic));
  return <div dir="rtl" style={{fontFamily: FONT, fontWeight: weight, fontSize: size, lineHeight: lh, color, textAlign: 'center', display: 'flex', justifyContent: 'center', gap: `0 ${size * .26}px`, opacity: 1 - o, transform: `translateY(${-o * 40}px)`, ...style}}>
    {words.map((x, i) => {
      const k = at + i * stag; let st: React.CSSProperties = {};
      if (mode === 'rise') { const p = ip(t, k, k + .45); st = {transform: `translateY(${(1 - p) * size * 1.1}px) rotate(${(1 - p) * 5}deg)`, opacity: ip(t, k, k + .12)}; }
      if (mode === 'slam') { const p = spr(t, k, 15, 260, .6); st = {transform: `scale(${2.1 - 1.1 * p})`, opacity: ip(t, k, k + .08), filter: `blur(${Math.max(0, 1 - p) * 14}px)`}; }
      if (mode === 'blur') { const p = ip(t, k, k + .6); st = {opacity: p, filter: `blur(${(1 - p) * 22}px)`, transform: `scale(${1.18 - .18 * p})`}; }
      if (mode === 'wipe') { const p = ip(t, k, k + .4); st = {clipPath: `inset(-20% ${0}% -20% ${(1 - p) * 100}%)`, transform: `translateX(${(1 - p) * 60}px)`}; }
      return <span key={i} style={{display: 'inline-block', color: x.hot ? accent : undefined, whiteSpace: 'nowrap', ...st}}>{x.w}</span>;
    })}
  </div>;
};

/** The product: genuine store photo, given thickness, tilt, studio sheen and contact shadow. */
export const Device: React.FC<{kind: 's20pro' | 's20'; h: number; ry?: number; rx?: number; rz?: number; sheen?: number; light?: number; shadow?: boolean; style?: React.CSSProperties; glow?: number}> = ({kind, h, ry = 0, rx = 0, rz = 0, sheen = -1, light = 1.12, shadow = true, style, glow = 0}) => {
  const ar = kind === 's20pro' ? 1120 / 1700 : 944 / 1480, w = h * ar, src = staticFile(`img/${kind}.png`), n = 9;
  const mask = {WebkitMaskImage: `url(${src})`, maskImage: `url(${src})`, WebkitMaskSize: '100% 100%', maskSize: '100% 100%'} as React.CSSProperties;
  return <div style={{position: 'absolute', width: w, height: h, left: '50%', top: '50%', marginLeft: -w / 2, marginTop: -h / 2, perspective: h * 2.6, ...style}}>
    {glow > 0 && <div style={{position: 'absolute', inset: -h * .45, background: `radial-gradient(closest-side, rgba(226,192,141,${.55 * glow}), rgba(184,149,95,${.18 * glow}) 45%, transparent 75%)`}} />}
    {shadow && <div style={{position: 'absolute', left: '-8%', width: '116%', height: h * .13, bottom: -h * .075, background: 'radial-gradient(closest-side, rgba(0,0,0,.62), rgba(0,0,0,.25) 50%, transparent)', filter: 'blur(6px)'}} />}
    <div style={{position: 'absolute', inset: 0, transformStyle: 'preserve-3d', transform: `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`}}>
      {Array.from({length: n}, (_, i) => <div key={i} style={{position: 'absolute', inset: 0, ...mask, background: '#15110e', transform: `translateZ(${-(n - i) * h * .006}px)`}} />)}
      <Img src={src} style={{position: 'absolute', inset: 0, width: '100%', height: '100%', filter: `brightness(${light}) contrast(1.06)`}} />
      <div style={{position: 'absolute', inset: 0, ...mask, background: `linear-gradient(112deg, transparent ${sheen * 100 - 16}%, rgba(255,236,206,.10) ${sheen * 100 - 8}%, rgba(255,244,226,.62) ${sheen * 100}%, rgba(255,236,206,.10) ${sheen * 100 + 6}%, transparent ${sheen * 100 + 12}%)`, mixBlendMode: 'screen'}} />
      <div style={{position: 'absolute', inset: 0, ...mask, background: 'linear-gradient(100deg, rgba(226,192,141,.34), transparent 26%, transparent 80%, rgba(255,240,215,.16))', mixBlendMode: 'screen'}} />
    </div>
  </div>;
};

/** Original store logo, always on the brand's own cream so its colours stay exactly as published. */
export const Logo: React.FC<{w: number; style?: React.CSSProperties}> = ({w, style}) => <Img src={staticFile('img/logo.png')} style={{width: w, height: w * 840 / 1710, ...style}} />;
export const Chip: React.FC<{at?: number}> = ({at = 0}) => { const t = useT(), p = spr(t, at, 16, 140); return <div style={{position: 'absolute', top: 150, left: 540 - 105, width: 210, height: 116, borderRadius: 30, background: C.cream, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `translateY(${(1 - p) * -300}px)`, boxShadow: '0 12px 40px rgba(0,0,0,.28)'}}><div style={{mixBlendMode: 'multiply'}}><Logo w={168} /></div></div>; };

const ROADS = ['M-200 260 L1400 -60', 'M-200 700 L1400 380', 'M-200 1130 L1400 810', 'M-200 1560 L1400 1240', 'M-200 2010 L1400 1690', 'M-200 2420 L1400 2100', 'M120 -300 L420 2600', 'M520 -300 L820 2600', 'M900 -300 L1200 2600', 'M-250 -200 L60 2600'];
const MINOR = Array.from({length: 26}, (_, i) => { const y = -100 + i * 104; return `M-200 ${y + 160} L1400 ${y - 160}`; }).concat(Array.from({length: 12}, (_, i) => { const x = -160 + i * 128; return `M${x - 30} -300 L${x + 270} 2600`; }));
export const ROUTE: [number, number][] = [[262, 1899], [232, 1614], [217, 1477], [599, 1400], [664, 1386], [620, 958], [610, 868], [848, 820], [980, 794], [944, 471], [920, 236]];
const segs = ROUTE.slice(1).map((p, i) => Math.hypot(p[0] - ROUTE[i][0], p[1] - ROUTE[i][1])), LEN = segs.reduce((a, b) => a + b, 0);
export const along = (p: number): [number, number, number] => { let d = Math.max(0, Math.min(1, p)) * LEN, i = 0; while (i < segs.length - 1 && d > segs[i]) d -= segs[i++]; const a = ROUTE[i], b = ROUTE[i + 1], k = d / segs[i]; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI]; };
const routeD = 'M' + ROUTE.map((p) => p.join(' ')).join(' L');
export const Pin: React.FC<{x: number; y: number; s?: number; bounce?: number; c?: string; icon?: 'car' | 'bag' | 'dot'}> = ({x, y, s = 1, bounce = 0, c = C.gold, icon = 'dot'}) => <g transform={`translate(${x} ${y - bounce}) scale(${s})`}>
  <path d="M0 0 C-14 -34 -46 -54 -46 -92 A46 46 0 1 1 46 -92 C46 -54 14 -34 0 0Z" fill={c} stroke="#fff" strokeWidth={5} /><circle cy={-92} r={27} fill={C.black} />
  {icon === 'car' && <path transform="translate(-19 -108) scale(1.6)" fill="#fff" d="M3 11 L5.5 4.5 Q6 3 8 3 H16 Q18 3 18.500 4.500 L21 11 V18 H18 V16 H6 V18 H3Z M6.500 9.500 H17.500 L16.300 5.500 H7.700Z" fillRule="evenodd" />}
  {icon === 'bag' && <path transform="translate(-17 -110) scale(1.45)" fill="#fff" d="M8 7 V5 Q8 3 10 3 H14 Q16 3 16 5 V7 H20 Q22 7 22 9 V19 H2 V9 Q2 7 4 7Z M10 7 H14 V5 H10Z" fillRule="evenodd" />}
</g>;
/** Illustrative street map in brand colours. p = route progress. */
export const CityMap: React.FC<{p: number; dark?: boolean; follow?: number; zoom?: number; w: number; h: number; icon?: 'car' | 'bag' | 'dot'; route?: boolean; pinS?: number; sx?: number; sy?: number}> = ({p, dark, follow = 1, zoom = 1, w, h, icon = 'car', route = true, pinS = 1, sx = .5, sy = .55}) => {
  const t = useT(), [x, y] = along(p), vw = 1000 / zoom, vh = vw * h / w, cx = 600 + (x - 600) * follow, cy = 1000 + (y - 1000) * follow;
  const c = dark ? {bg: '#1a130d', bl: '#241a12', mi: '#33251a', ma: '#5a4029', park: '#2a2415', route: '#e9c48c'} : {bg: '#f3e6d6', bl: '#ecdcc8', mi: '#fffaf3', ma: '#ffffff', park: '#dfe0c0', route: '#b07f3c'};
  const ping = (t * .8) % 1;
  return <svg width={w} height={h} viewBox={`${cx - vw * sx} ${cy - vh * sy} ${vw} ${vh}`} style={{display: 'block', background: c.bg}}>
    <rect x={-900} y={-900} width={3400} height={4200} fill={c.bg} />
    {MINOR.map((d, i) => <path key={i} d={d} stroke={c.mi} strokeWidth={10} />)}
    <path d="M250 700 L560 638 L600 990 L290 1050Z" fill={c.park} /><path d="M700 1420 L930 1374 L965 1650 L735 1700Z" fill={c.park} />
    <path d="M-200 1330 C200 1180 420 1330 760 1130 S1200 980 1500 1010" stroke={dark ? '#1f2a30' : '#cfe0e2'} strokeWidth={46} fill="none" />
    {ROADS.map((d, i) => <path key={i} d={d} stroke={dark ? '#120d09' : '#e0ccb2'} strokeWidth={36} />)}{ROADS.map((d, i) => <path key={i} d={d} stroke={c.ma} strokeWidth={27} />)}
    {route && <><path d={routeD} fill="none" stroke={c.route} strokeOpacity={.25} strokeWidth={30} strokeLinejoin="round" strokeLinecap="round" /><path d={routeD} fill="none" stroke={c.route} strokeWidth={17} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={`${LEN * p} ${LEN * 2}`} /><circle cx={ROUTE[0][0]} cy={ROUTE[0][1]} r={17} fill="#fff" stroke={c.route} strokeWidth={9} /></>}
    <circle cx={x} cy={y} r={30 + ping * 120} fill={c.route} opacity={(1 - ping) * .35} /><circle cx={x} cy={y} r={16} fill={c.route} stroke="#fff" strokeWidth={6} />
    <Pin x={x} y={y - 8} icon={icon} s={pinS * 1.25} bounce={Math.abs(Math.sin(t * 3.4)) * 14} />
  </svg>;
};

/** Neutral phone with an illustrative tracking screen (not a screenshot of the vendor app). */
export const Phone: React.FC<{w: number; p: number; rx?: number; ry?: number; rz?: number; icon?: 'car' | 'bag'; dark?: boolean; title: string; sub: string; style?: React.CSSProperties; zoom?: number; cardAt?: number; children?: React.ReactNode}> = ({w, p, rx = 0, ry = 0, rz = 0, icon = 'car', dark, title, sub, style, zoom = 1.15, cardAt = .4, children}) => {
  const t = useT(), h = w * 2.06, r = w * .13, b = w * .028, sw = w - 2 * b, sh = h - 2 * b, c = spr(t, cardAt, 16, 130);
  return <div style={{position: 'absolute', left: '50%', top: '50%', width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, perspective: w * 3.2, ...style}}><div style={{position: 'absolute', inset: 0, transformStyle: 'preserve-3d', transform: `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`}}>
    {Array.from({length: 9}, (_, i) => <div key={i} style={{position: 'absolute', inset: 0, borderRadius: r, background: i === 0 ? '#0b0908' : `rgb(${88 + i * 9},${70 + i * 7},${50 + i * 5})`, transform: `translateZ(${-(9 - i) * w * .008}px)`, boxShadow: i === 0 ? '0 60px 120px rgba(0,0,0,.55)' : undefined}} />)}
    <div style={{position: 'absolute', inset: 0, borderRadius: r, background: '#0c0a09', boxShadow: 'inset 0 0 0 3px #8a6f4c'}} />
    <div style={{position: 'absolute', left: b, top: b, width: sw, height: sh, borderRadius: r - b, overflow: 'hidden', background: '#f3e6d6', fontFamily: FONT}} dir="rtl">
      <CityMap p={p} w={sw} h={sh} dark={dark} icon={icon} zoom={zoom} sy={.47} />
      <div style={{position: 'absolute', top: 0, left: 0, right: 0, height: sh * .2, background: `linear-gradient(${dark ? '#1a130d' : '#fffbf7'} 45%, transparent)`}} />
      <div style={{position: 'absolute', top: w * .035, left: '50%', width: w * .27, height: w * .075, marginLeft: -w * .135, borderRadius: 99, background: '#0c0a09'}} />
      <div style={{position: 'absolute', top: w * .155, right: w * .07, left: w * .07, display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: dark ? C.cream : C.black}}><span style={{fontWeight: 800, fontSize: w * .072}}>{title}</span><span style={{width: w * .1, height: w * .1, borderRadius: 99, background: C.gold, display: 'grid', placeItems: 'center'}}><span style={{width: w * .042, height: w * .042, borderRadius: 99, border: `${w * .011}px solid #fff`}} /></span></div>
      <div style={{position: 'absolute', left: w * .045, right: w * .045, bottom: w * .05, background: C.cream, borderRadius: w * .075, padding: `${w * .05}px ${w * .06}px`, transform: `translateY(${(1 - c) * 130}%)`, boxShadow: '0 12px 40px rgba(52,37,24,.3)', color: C.black}}>
        <div style={{display: 'flex', alignItems: 'center', gap: w * .035}}><span style={{width: w * .028, height: w * .028, borderRadius: 99, background: '#3f9b5f', boxShadow: `0 0 0 ${w * .016 * (1 + Math.sin(t * 7)) / 2}px rgba(63,155,95,.3)`}} /><span style={{fontWeight: 800, fontSize: w * .066}}>{sub}</span></div>
        <div style={{height: w * .018, borderRadius: 9, background: C.sand, marginTop: w * .035, overflow: 'hidden'}}><div style={{height: '100%', width: `${p * 100}%`, background: C.gold, borderRadius: 9}} /></div>
      </div>{children}
      <div style={{position: 'absolute', inset: 0, background: 'linear-gradient(118deg, rgba(255,255,255,.16), transparent 34%)'}} />
    </div></div></div>;
};

export const Grain: React.FC<{o?: number}> = ({o = .1}) => { const f = useCurrentFrame(); return <AbsoluteFill style={{pointerEvents: 'none', mixBlendMode: 'overlay', opacity: o * 1.6}}>{[0, 1, 2, 3, 4, 5].map((i) => <AbsoluteFill key={i} style={{backgroundImage: `url(${staticFile(`img/grain${i}.png`)})`, visibility: f % 6 === i ? 'visible' : 'hidden'}} />)}</AbsoluteFill>; };
export const Vig: React.FC<{o?: number}> = ({o = .7}) => <AbsoluteFill style={{pointerEvents: 'none', background: `radial-gradient(ellipse 75% 62% at 50% 48%, transparent 45%, rgba(10,6,3,${o}))`}} />;
export const Flash: React.FC<{at: number; c?: string; d?: number}> = ({at, c = '#fff3df', d = .35}) => { const t = useT(); return t < at ? null : <AbsoluteFill style={{background: c, opacity: ip(t, at, at + d, 1, 0), pointerEvents: 'none'}} />; };
export const shake = (t: number, at: number, amp = 18, d = .4) => { const k = t < at ? 0 : Math.max(0, 1 - (t - at) / d) ** 2 * amp; return `translate(${(random('x' + Math.floor(t * 30)) - .5) * 2 * k}px, ${(random('y' + Math.floor(t * 30)) - .5) * 2 * k}px)`; };

/** Shared closing card, on the store's cream, with the untouched logo. Entrance differs per ad. */
export const EndCard: React.FC<{product: string; line: string; note?: string; kind: 's20pro' | 's20'; variant: 'iris' | 'panel' | 'cut' | 'rise'}> = ({product, line, note, kind, variant}) => {
  const t = useT(), p = ip(t, 0, .55, 0, 1, io);
  const clip = variant === 'iris' ? `circle(${p * 130}% at 50% 40%)` : variant === 'panel' ? `inset(0 0 0 ${(1 - p) * 100}%)` : variant === 'rise' ? `inset(${(1 - p) * 100}% 0 0 0 round ${(1 - p) * 90}px)` : undefined;
  const cta = spr(t, 1.15, 12, 160), pulse = t > 1.8 ? 1 + .025 * Math.sin((t - 1.8) * 7) : 1, dv = spr(t, .55, 15, 90);
  return <AbsoluteFill style={{clipPath: clip, background: C.cream, isolation: 'isolate'}}>
    <div style={{position: 'absolute', left: -60, right: -60, bottom: -40, height: 900, background: `linear-gradient(${C.sand}, #ecd1b6)`, clipPath: `ellipse(78% ${70 + 6 * p}% at 50% 100%)`}} />
    <div style={{position: 'absolute', top: 250, width: '100%', display: 'grid', placeItems: 'center', mixBlendMode: 'multiply', transform: `scale(${.86 + .14 * ip(t, .1, .9)})`, clipPath: `inset(0 0 0 ${(1 - ip(t, .05, .75, 0, 1, io)) * 100}%)`}}><Logo w={680} /></div>
    <Line text={product} at={.6} size={92} color={C.black} style={{position: 'absolute', top: 650, width: '100%'}} />
    <Line text={line} at={.8} size={60} weight={700} color={C.brown} style={{position: 'absolute', top: 775, width: '100%'}} />
    <div style={{position: 'absolute', left: 0, right: 0, top: 880, height: 440, transform: `translateY(${(1 - dv) * 220}px) scale(${.8 + .2 * dv})`, opacity: Math.min(1, dv * 2)}}><Device kind={kind} h={410} ry={-10 + Math.sin(t * 1.3) * 9} sheen={((t - 1) / 1.5) * 1.4 - .2} light={1.2} /></div>
    <div dir="rtl" style={{position: 'absolute', top: 1365, left: 0, right: 0, display: 'grid', placeItems: 'center', transform: `scale(${cta * pulse})`}}><div style={{background: C.black, color: C.cream, fontFamily: FONT, fontWeight: 800, fontSize: 66, padding: '26px 74px 30px', borderRadius: 99, boxShadow: '0 24px 50px rgba(52,37,24,.35)', lineHeight: 1.2}}>اطلبه الآن</div><div style={{marginTop: 18, fontFamily: 'Tajawal', fontWeight: 700, fontSize: 42, color: C.brown, direction: 'ltr', letterSpacing: 1}}>wijhaglobal.com</div></div>
    {note && <div dir="rtl" style={{position: 'absolute', top: 1592, left: 110, right: 110, textAlign: 'center', fontFamily: FONT, fontWeight: 500, fontSize: 28, lineHeight: 1.45, color: C.brown, opacity: ip(t, 1.2, 1.6)}}>{note}</div>}
  </AbsoluteFill>;
};
