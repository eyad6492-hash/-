import React, {useEffect, useState} from 'react';
import {AbsoluteFill, Audio, Composition, continueRender, delayRender, getStaticFiles, staticFile} from 'remotion';
import T from './timing.json';
import {V1} from './V1';
import {V2} from './V2';
import {V3} from './V3';
import {V4} from './V4';

const css = (() => { const f = getStaticFiles().map((x) => x.name); const brand = [[400, 'brand-regular'], [500, 'brand-medium'], [700, 'brand-bold'], [800, 'brand-heavy']].flatMap(([w, n]) => { const m = f.find((x) => x.startsWith(`fonts/${n}.`)); return m ? [`@font-face{font-family:Brand;font-weight:${w};src:url(${staticFile(m)})}`] : []; });
  return brand.join('') + [400, 500, 700, 800].flatMap((w) => [['arabic', 'U+0600-06FF,U+200C-200E,U+FB50-FDFF,U+FE70-FEFC'], ['latin', 'U+0000-00FF,U+2000-206F']].map(([s, u]) => `@font-face{font-family:Tajawal;font-weight:${w};src:url(${staticFile(`fonts/tajawal-${s}-${w}-normal.woff2`)});unicode-range:${u}}`)).join(''); })();
const useFonts = () => {
  const [h] = useState(() => delayRender('fonts')), [ok, setOk] = useState(false);
  useEffect(() => { Promise.all([400, 500, 700, 800].flatMap((w) => ['Brand', 'Tajawal'].map((f) => document.fonts.load(`${w} 40px ${f}`, 'وجهة S20').catch(() => null)))).then(() => setOk(true)); }, []);
  useEffect(() => { if (ok) continueRender(h); }, [ok, h]);
  return ok;
};
type K = keyof typeof T;
const Ad: React.FC<{id: K}> = ({id}) => {
  const ok = useFonts(); const V = {v1: V1, v2: V2, v3: V3, v4: V4}[id], files = getStaticFiles().map((f) => f.name);
  const vo = files.find((f) => f.startsWith(`vo/${id}.`)), mix = files.find((f) => f === `audio/${id}_${vo ? 'bed' : 'full'}.wav`);
  return <AbsoluteFill style={{background: '#120f0e'}}><style>{css}</style>{ok && <V />}{mix && <Audio src={staticFile(mix)} />}{vo && <Audio src={staticFile(vo)} />}</AbsoluteFill>;
};
export const Root: React.FC = () => <>{(Object.keys(T) as K[]).map((id) => <Composition key={id} id={id} component={Ad} defaultProps={{id}} width={1080} height={1920} fps={30} durationInFrames={Math.round(T[id].dur * 30)} />)}</>;
