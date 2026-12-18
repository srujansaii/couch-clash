// View builders. Views are plain JSON trees rendered by js/client/render.js.
const node = (t, props) => ({ t, ...props });

export const V = {
  col: (items, o = {}) => node('col', { items: items.filter(Boolean), ...o }),
  row: (items, o = {}) => node('row', { items: items.filter(Boolean), ...o }),
  title: (text, sub) => node('title', { text, sub }),
  text: (text, o = {}) => node('text', { text: String(text), ...o }),
  badge: (text, color) => node('badge', { text: String(text), color }),
  button: (label, action, o = {}) => node('button', { label: String(label), action, ...o }),
  grid: (cols, cells, o = {}) => node('grid', { cols, cells, ...o }),
  cards: (cards, o = {}) => node('cards', { cards, ...o }),
  hand: (cards, o = {}) => node('cards', { cards, ...o }),
  input: (action, o = {}) => node('input', { action, key: o.key || 'input', ...o }),
  draw: (action, o = {}) => node('draw', { action, key: o.key || 'draw', ...o }),
  sketch: (strokes, o = {}) => node('sketch', { strokes: strokes || [], ...o }),
  timer: (until, o = {}) => node('timer', { until, ...o }),
  scores: (rows) => node('scores', { rows }),
  players: (items) => node('players', { items }),
  dice: (values, o = {}) => node('dice', { values, ...o }),
  progress: (value, max) => node('progress', { value, max }),
  spacer: (size = 'md') => node('spacer', { size }),
  hr: () => node('hr', {}),
};

export const NODE_TYPES = new Set(['col', 'row', 'title', 'text', 'badge', 'button', 'grid', 'cards', 'input', 'draw', 'sketch', 'timer', 'scores', 'players', 'dice', 'progress', 'spacer', 'hr']);

// Validate a view tree; throws on malformed nodes. Used by tests and the host.
export function validateView(v, path = 'view') {
  if (!v || typeof v !== 'object') throw new Error(`${path}: not an object`);
  if (!NODE_TYPES.has(v.t)) throw new Error(`${path}: unknown node type ${v.t}`);
  if (v.t === 'col' || v.t === 'row') {
    if (!Array.isArray(v.items)) throw new Error(`${path}: items must be array`);
    v.items.forEach((c, i) => validateView(c, `${path}.items[${i}]`));
  }
  if (v.t === 'grid') {
    if (!Array.isArray(v.cells)) throw new Error(`${path}: cells must be array`);
    if (!(v.cols > 0)) throw new Error(`${path}: cols must be > 0`);
  }
  if (v.t === 'cards' && !Array.isArray(v.cards)) throw new Error(`${path}: cards must be array`);
  if (v.t === 'dice' && !Array.isArray(v.values)) throw new Error(`${path}: values must be array`);
  if (v.t === 'scores' && !Array.isArray(v.rows)) throw new Error(`${path}: rows must be array`);
  if (v.t === 'players' && !Array.isArray(v.items)) throw new Error(`${path}: items must be array`);
  if ((v.t === 'button' || v.t === 'input' || v.t === 'draw') && (v.action == null || typeof v.action !== 'object')) {
    throw new Error(`${path}: ${v.t} needs an action object`);
  }
  return true;
}

// Collect every action a view offers (used by bots in tests and by fuzzing).
export function collectActions(v, out = []) {
  if (!v || typeof v !== 'object') return out;
  switch (v.t) {
    case 'col': case 'row': v.items.forEach((c) => collectActions(c, out)); break;
    case 'button': if (v.action && !v.disabled) out.push({ kind: 'button', action: v.action }); break;
    case 'grid': v.cells.forEach((c) => { if (c && c.action && !c.disabled) out.push({ kind: 'cell', action: c.action }); }); break;
    case 'cards': v.cards.forEach((c) => { if (c && c.action && !c.disabled) out.push({ kind: 'card', action: c.action }); }); break;
    case 'input': if (v.action) out.push({ kind: 'input', action: v.action, numeric: !!v.numeric, maxLen: v.maxLen }); break;
    case 'draw': if (v.action) out.push({ kind: 'draw', action: v.action }); break;
    case 'dice': if (v.action) v.values.forEach((_, i) => out.push({ kind: 'die', action: { ...v.action, index: i } })); break;
    default: break;
  }
  return out;
}
