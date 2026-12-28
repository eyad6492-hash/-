// Every sound is made here in the browser, so there is nothing to download.
let ac, out, music, loop, step = 0, next = 0;
export const sound = { fx: true, music: false };
const SCALE = [0, 2, 3, 5, 7, 8, 10], hz = d => 220 * 2 ** ((SCALE[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7)) / 12);

export function wake() {
  if (!ac) {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    ac = new A(); out = ac.createDynamicsCompressor(); out.connect(ac.destination);
    music = ac.createGain(); music.gain.value = .5; music.connect(out);
  }
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  setMusic(sound.music);
}
export const rest = () => { ac?.suspend().catch(() => {}); };

function tone(f, t, len, vol, type = 'sine', to = f, dest = out) {
  const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + len); o.connect(g).connect(dest); o.start(t); o.stop(t + len + .02);
}
function noise(t, len, vol, f, dest = out, type = 'lowpass') {
  const n = Math.ceil(ac.sampleRate * len), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  const s = ac.createBufferSource(), q = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; q.type = type; q.frequency.value = f; g.gain.value = vol; s.connect(q).connect(g).connect(dest); s.start(t);
}
const on = f => (...a) => { if (ac && sound.fx) f(ac.currentTime, ...a); };
export const play = {
  tap: on(t => tone(660, t, .06, .08, 'triangle')),
  cut: on(t => { tone(150, t, .16, .5, 'sine', 62); noise(t, .12, .55, 900); noise(t + .02, .2, .12, 3200, out, 'highpass'); }),
  perfect: on((t, combo) => { tone(170, t, .15, .5, 'sine', 70); noise(t, .08, .4, 1200); const d = 7 + Math.min(12, combo); tone(hz(d), t, .5, .2, 'triangle'); tone(hz(d + 2), t + .05, .5, .13, 'triangle'); tone(hz(d) * 2, t, .3, .06); }),
  stage: on(t => [7, 9, 11, 14].forEach((d, i) => tone(hz(d), t + i * .08, .45, .17, 'triangle'))),
  miss: on(t => { tone(240, t, .5, .3, 'triangle', 70); noise(t + .1, .35, .5, 600); tone(90, t + .16, .4, .4, 'sine', 45); }),
  record: on(t => [7, 9, 11, 14, 11, 14, 16].forEach((d, i) => { tone(hz(d), t + i * .1, .6, .17, 'triangle'); tone(hz(d - 7), t + i * .1, .5, .08); })),
};
// A soft plucked loop with hand-drum hits, off until the player turns it on
const TUNE = [0, null, 4, 5, 4, null, 3, 2, 3, null, 2, 1, 2, null, 0, null, 0, null, 4, 5, 6, null, 5, 4, 5, 4, 3, 2, 1, null, 0, null];
export function setMusic(v) {
  sound.music = v; if (!ac) return; clearInterval(loop); if (!v) return; next = Math.max(next, ac.currentTime + .05);
  loop = setInterval(() => {
    if (ac.state !== 'running') return;
    while (next < ac.currentTime + .3) {
      const n = TUNE[step % TUNE.length], k = step % 8;
      if (n !== null) { tone(hz(n), next, .5, .13, 'triangle', hz(n), music); tone(hz(n) * 2, next, .18, .04, 'sawtooth', hz(n) * 2, music); }
      if (k === 0 || k === 3) tone(110, next, .2, .24, 'sine', 62, music); if (k === 2 || k === 6 || k === 7) noise(next, .05, .1, 2600, music, 'bandpass');
      if (step % 16 === 0) tone(hz(-7), next, 1.8, .1, 'sine', hz(-7), music);
      next += .21; step++;
    }
  }, 90);
}
