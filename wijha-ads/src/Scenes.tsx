import React from 'react';
import {Sequence} from 'remotion';
import T from './timing.json';
type K = keyof typeof T;
/** Scenes start at the times in timing.json; each one lingers `tail` seconds under the next transition. */
export const Scenes: React.FC<{id: K; names: string[]; children: React.ReactNode[]; tail?: number}> = ({id, names, children, tail = .5}) => { const s = T[id].scenes, e = [...s.slice(1), T[id].dur]; return <>{children.map((c, i) => <Sequence key={i} name={names[i]} from={Math.round(s[i] * 30)} durationInFrames={Math.round((e[i] - s[i] + (i < s.length - 1 ? tail : 0)) * 30)}>{c}</Sequence>)}</>; };
