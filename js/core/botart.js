// Procedural "doodles" for bot players in the drawing games.
// Strokes use the same shape as the phone canvas: { c, w, p: [x0,y0,x1,y1,...] } on a 400x300 canvas.
const INKS = ['#111', '#1d4ed8', '#dc2626', '#16a34a', '#7c3aed', '#ea580c'];
const W = 400, H = 300;

const pt = (x, y) => [Math.round(Math.max(2, Math.min(W - 2, x))), Math.round(Math.max(2, Math.min(H - 2, y)))];

function circle(rng, cx, cy, r) {
  const p = [];
  const n = 24;
  const wob = 0.08 + rng.float() * 0.12;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 + Math.sin(a * 3 + rng.float()) * wob);
    p.push(...pt(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr));
  }
  return p;
}
function line(rng, x0, y0, x1, y1) {
  const p = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const j = (rng.float() - 0.5) * 8;
    p.push(...pt(x0 + (x1 - x0) * t + j, y0 + (y1 - y0) * t + j));
  }
  return p;
}
function squiggle(rng, x0, y0, len, amp) {
  const p = [];
  const n = 16;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    p.push(...pt(x0 + len * t, y0 + Math.sin(t * Math.PI * 4 + rng.float()) * amp));
  }
  return p;
}
function box(rng, x, y, w, h) {
  return [...line(rng, x, y, x + w, y), ...line(rng, x + w, y, x + w, y + h), ...line(rng, x + w, y + h, x, y + h), ...line(rng, x, y + h, x, y)];
}

/** One random stroke; `k` is the stroke's index so early strokes are big shapes and later ones details. */
export function doodleStroke(rng, k) {
  const c = k === 0 ? '#111' : rng.pick(INKS);
  const w = k < 2 ? 8 : rng.pick([4, 6, 8]);
  const cx = 80 + rng.float() * 240, cy = 60 + rng.float() * 180;
  let p;
  const kind = k === 0 ? rng.pick(['circle', 'box']) : rng.pick(['circle', 'line', 'squiggle', 'box', 'dot', 'line']);
  if (kind === 'circle') p = circle(rng, cx, cy, k === 0 ? 60 + rng.float() * 50 : 10 + rng.float() * 40);
  else if (kind === 'box') p = box(rng, cx - 50, cy - 40, k === 0 ? 100 + rng.float() * 80 : 30 + rng.float() * 60, k === 0 ? 80 + rng.float() * 60 : 20 + rng.float() * 50);
  else if (kind === 'line') p = line(rng, cx, cy, cx + (rng.float() - 0.5) * 220, cy + (rng.float() - 0.5) * 160);
  else if (kind === 'squiggle') p = squiggle(rng, cx - 60, cy, 80 + rng.float() * 100, 8 + rng.float() * 16);
  else p = pt(cx, cy);
  return { c, w, p };
}

/** A complete doodle of `n` strokes. */
export function doodle(rng, n = 6) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(doodleStroke(rng, k));
  return out;
}
