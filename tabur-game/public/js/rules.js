// The rules of the game. The browser plays with this file and the server
// replays every round with the same file, so both always agree on the score.
export const DEFAULTS = {
  enabled: true,
  travel: 1.45,        // how far a box swings to each side (1 = one full box width)
  speedStart: 1.35,    // box widths per second
  speedStep: 0.042,    // added with every stacked box
  speedMax: 3.6,
  perfect: 0.04,       // misplacement still counted as exact
  minWidth: 0.035,     // a thinner slice than this cannot be stacked on
  growEvery: 1,        // every N exact drops in a row the box grows, up to its full size
  growBy: 0.05,
  points: 10,
  perfectBonus: 10,
  comboStep: 5,        // extra per exact drop in a row
  comboMax: 50,
  stageEvery: 10,      // every N boxes is a new stage
  stageBonus: 25,      // times the stage number
  levels: [
    { name: 'مبتدئ', at: 0, bonus: 0 },
    { name: 'محترف', at: 1500, bonus: 150 },
    { name: 'خبير', at: 6000, bonus: 400 },
    { name: 'أسطورة طابور', at: 20000, bonus: 1000 },
  ],
};

export const BADGES = [
  { id: 'h10', name: 'أول طابور', text: 'كدّس 10 بوكسات', ok: r => r.boxes >= 10 },
  { id: 'h20', name: 'طابور طويل', text: 'كدّس 20 بوكس', ok: r => r.boxes >= 20 },
  { id: 'h35', name: 'برج المقصف', text: 'كدّس 35 بوكس', ok: r => r.boxes >= 35 },
  { id: 'h50', name: 'فوق السحاب', text: 'كدّس 50 بوكس', ok: r => r.boxes >= 50 },
  { id: 'c3', name: 'يد ثابتة', text: '3 مضبوطة ورا بعض', ok: r => r.bestCombo >= 3 },
  { id: 'c7', name: 'عين صقر', text: '7 مضبوطة ورا بعض', ok: r => r.bestCombo >= 7 },
];

export const newRound = () => ({ x: 0, w: 1, boxes: 0, combo: 0, bestCombo: 0, perfects: 0, score: 0, over: false });

export const speedAt = (c, n) => Math.min(c.speedMax, c.speedStart + c.speedStep * n);

// Where the moving box is, t milliseconds after it appeared above n boxes.
// Boxes enter from the right and the left in turn.
export function position(c, n, t) {
  const A = c.travel, d = (speedAt(c, n) * t / 1000) % (4 * A);
  const p = d < 2 * A ? A - d : d - 3 * A;
  return n % 2 ? -p : p;
}

// Drops the box at time t. Changes the round and says what happened.
export function drop(c, s, t) {
  const at = position(c, s.boxes, t), d = at - s.x, e = { at, d, from: { x: s.x, w: s.w } };
  if (Math.abs(d) <= c.perfect) {
    s.combo++; s.perfects++; s.bestCombo = Math.max(s.bestCombo, s.combo);
    e.kind = 'perfect';
    e.gain = c.points + c.perfectBonus + Math.min(c.comboMax, c.comboStep * (s.combo - 1));
    if (s.combo % c.growEvery === 0 && s.w < 1) { s.w = Math.min(1, s.w + c.growBy); e.grew = true; }
  } else {
    const w = s.w - Math.abs(d);
    s.combo = 0;
    if (w < c.minWidth) { s.over = true; e.kind = 'miss'; e.gain = 0; return e; }
    s.w = w; s.x += d / 2; e.kind = 'cut'; e.gain = c.points;
  }
  s.boxes++;
  if (s.boxes % c.stageEvery === 0) { e.stage = s.boxes / c.stageEvery; e.gain += c.stageBonus * e.stage; }
  s.score += e.gain;
  return e;
}

export function replay(c, drops) {
  const s = newRound();
  for (const t of drops) { if (s.over) return null; drop(c, s, t); }
  return s;
}

export function levelOf(c, total) {
  let i = 0;
  c.levels.forEach((l, k) => { if (total >= l.at) i = k; });
  return i;
}

// Adds a round to a running total, with the one-time bonus for each new level.
export function addToTotal(c, total, level, score) {
  let t = total + score, bonus = 0;
  while (level < c.levels.length - 1 && t >= c.levels[level + 1].at) { level++; bonus += c.levels[level].bonus; t += c.levels[level].bonus; }
  return { total: t, level, bonus };
}
