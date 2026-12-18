export const nextIndex = (i, n) => (i + 1) % n;
export const prevIndex = (i, n) => (i - 1 + n) % n;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const sum = (arr) => arr.reduce((a, b) => a + b, 0);
export function maxBy(arr, fn) {
  let best = null, bestV = -Infinity;
  for (const x of arr) { const v = fn(x); if (v > bestV) { bestV = v; best = x; } }
  return best;
}
export function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
export function winnersByScore(scores) {
  // scores: {pid: number} -> array of pids with the max score
  let best = -Infinity, w = [];
  for (const [pid, s] of Object.entries(scores)) {
    if (s > best) { best = s; w = [pid]; } else if (s === best) w.push(pid);
  }
  return w;
}
export function fmtList(names) {
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1];
}
export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export function roomCode(rng) {
  let s = '';
  for (let i = 0; i < 5; i++) s += ROOM_ALPHABET[rng.int(ROOM_ALPHABET.length)];
  return s;
}
export function normalizeText(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[^\w\s'&-]/g, '');
}
