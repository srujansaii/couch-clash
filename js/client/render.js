// Renders a view tree (see docs/GAME_SPEC.md) into a container.
// Inputs and drawing canvases are keyed so re-renders keep what you typed/drew.
import { rankName, isRed } from '../core/cards.js';

const PALETTE = { red: '#ff6b6b', orange: '#ff9f43', yellow: '#feca57', green: '#1dd1a1', teal: '#00cec9', blue: '#54a0ff', purple: '#a55eea', pink: '#f368e0', gray: '#95afc0', white: '#ffffff', black: '#0b0f1a' };
export const colorOf = (c) => (c && PALETTE[c]) || c || '';

let timeOffset = 0; // hostNow - Date.now()
export function setTimeOffset(ms) { timeOffset = ms; }
export const hostNow = () => Date.now() + timeOffset;

export function render(container, view, send, opts = {}) {
  const keep = new Map();
  container.querySelectorAll('[data-keep]').forEach((el) => keep.set(el.dataset.keep, el));
  const frag = document.createDocumentFragment();
  if (view) frag.appendChild(build(view, send, keep, opts));
  container.replaceChildren(frag);
  // start / refresh timers
  container.querySelectorAll('[data-until]').forEach(startTimer);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function build(v, send, keep, opts) {
  switch (v.t) {
    case 'col': case 'row': {
      const e = el('div', `v-${v.t}` + (v.center ? ' v-center' : '') + (v.wrap ? ' v-wrap' : '') + (v.gap ? ` v-gap-${v.gap}` : '') + (v.grow ? ' v-grow' : ''));
      v.items.forEach((c) => e.appendChild(build(c, send, keep, opts)));
      return e;
    }
    case 'title': {
      const e = el('div', 'v-title');
      e.appendChild(el('h2', null, v.text));
      if (v.sub) e.appendChild(el('p', 'v-sub', v.sub));
      return e;
    }
    case 'text': {
      const e = el('p', `v-text v-size-${v.size || 'md'}` + (v.muted ? ' v-muted' : '') + (v.center ? ' v-center-text' : '') + (v.bold ? ' v-bold' : ''), v.text);
      if (v.color) e.style.color = colorOf(v.color);
      return e;
    }
    case 'badge': {
      const e = el('span', 'v-badge', v.text);
      if (v.color) { e.style.background = colorOf(v.color); e.style.color = '#0b0f1a'; }
      return e;
    }
    case 'button': {
      const b = el('button', `v-btn v-btn-${v.variant || 'soft'}` + (v.wide ? ' v-wide' : '') + (v.small ? ' v-small' : ''), v.label);
      if (v.color) { b.style.setProperty('--btn', colorOf(v.color)); }
      if (v.disabled) b.disabled = true;
      else b.addEventListener('click', () => { haptic(); send(v.action); });
      return b;
    }
    case 'grid': {
      const g = el('div', `v-grid v-grid-${v.size || 'md'}`);
      g.style.gridTemplateColumns = `repeat(${v.cols}, 1fr)`;
      if (v.gap != null) g.style.gap = v.gap + 'px';
      if (v.maxWidth) g.style.maxWidth = v.maxWidth + 'px';
      v.cells.forEach((c) => {
        c = c || {};
        const cell = el(c.action && !c.disabled ? 'button' : 'div', 'v-cell' + (c.dim ? ' v-dim' : '') + (c.action && !c.disabled ? ' v-tappable' : '') + (c.round ? ' v-round' : '') + (c.outline ? ' v-outline' : ''));
        if (c.emoji) cell.appendChild(el('span', 'v-cell-emoji', c.emoji));
        if (c.label != null) cell.appendChild(el('span', 'v-cell-label', String(c.label)));
        if (c.bg) cell.style.background = colorOf(c.bg);
        if (c.color) cell.style.setProperty('--cell', colorOf(c.color));
        if (c.textColor) cell.style.color = colorOf(c.textColor);
        if (c.action && !c.disabled) cell.addEventListener('click', () => { haptic(); send(c.action); });
        g.appendChild(cell);
      });
      return g;
    }
    case 'cards': {
      const w = el('div', 'v-cards' + (v.small ? ' v-cards-small' : '') + (v.overlap ? ' v-cards-overlap' : ''));
      v.cards.forEach((c) => {
        const tappable = c.action && !c.disabled;
        const card = el(tappable ? 'button' : 'div', 'v-card' + (c.faceDown ? ' v-card-back' : '') + (c.selected ? ' v-card-selected' : '') + (c.disabled ? ' v-card-disabled' : '') + (c.joker ? ' v-card-joker' : ''));
        if (!c.faceDown) {
          const red = c.joker ? false : isRed(c);
          card.classList.add(red ? 'v-red' : 'v-black');
          const label = c.label != null ? c.label : (c.joker ? '★' : rankName(c.rank));
          card.appendChild(el('span', 'v-card-rank', label));
          card.appendChild(el('span', 'v-card-suit', c.joker ? 'JOKER' : (c.suit || '')));
        }
        if (c.tag) card.appendChild(el('span', 'v-card-tag', c.tag));
        if (tappable) card.addEventListener('click', () => { haptic(); send(c.action); });
        w.appendChild(card);
      });
      return w;
    }
    case 'input': {
      const key = 'input:' + v.key;
      if (keep.has(key)) { const old = keep.get(key); old._update && old._update(v, send); return old; }
      const wrap = el('form', 'v-input');
      wrap.dataset.keep = key;
      const inp = el(v.multiline ? 'textarea' : 'input');
      if (!v.multiline) inp.type = v.numeric ? 'number' : 'text';
      inp.placeholder = v.placeholder || '';
      inp.maxLength = v.maxLen || 80;
      inp.autocomplete = 'off';
      inp.setAttribute('autocapitalize', v.capitalize === false ? 'off' : 'sentences');
      inp.enterKeyHint = 'send';
      const btn = el('button', 'v-btn v-btn-primary', v.submitLabel || 'Send');
      btn.type = 'submit';
      wrap.appendChild(inp); wrap.appendChild(btn);
      let action = v.action;
      wrap._update = (nv) => { action = nv.action; btn.textContent = nv.submitLabel || 'Send'; inp.placeholder = nv.placeholder || ''; };
      wrap.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const text = inp.value.trim();
        if (!text) return;
        send({ ...action, text });
        inp.value = '';
        if (!v.keepFocus) inp.blur();
      });
      if (v.autofocus) setTimeout(() => inp.focus(), 50);
      return wrap;
    }
    case 'draw': {
      const key = 'draw:' + v.key;
      if (keep.has(key)) { const old = keep.get(key); old._update && old._update(v); return old; }
      return buildDraw(v, send, key);
    }
    case 'sketch': {
      const c = el('canvas', 'v-sketch' + (v.size === 'lg' ? ' v-sketch-lg' : v.size === 'sm' ? ' v-sketch-sm' : ''));
      c.width = 400; c.height = 300;
      drawStrokes(c, v.strokes);
      return c;
    }
    case 'timer': {
      const e = el('div', 'v-timer');
      e.dataset.until = String(v.until || 0);
      if (v.label) e.appendChild(el('span', 'v-timer-label', v.label));
      e.appendChild(el('span', 'v-timer-num', '—'));
      return e;
    }
    case 'scores': {
      const t = el('div', 'v-scores');
      v.rows.forEach((r, i) => {
        const row = el('div', 'v-score-row' + (r.highlight ? ' v-highlight' : ''));
        const rank = el('span', 'v-score-rank', String(i + 1));
        const dot = el('span', 'v-dot'); dot.style.background = colorOf(r.color);
        const name = el('span', 'v-score-name', r.name);
        const note = el('span', 'v-score-note', r.note || '');
        const score = el('span', 'v-score-val', String(r.score));
        row.append(rank, dot, name, note, score);
        t.appendChild(row);
      });
      return t;
    }
    case 'players': {
      const w = el('div', 'v-players');
      v.items.forEach((p) => {
        const chip = el('span', 'v-chip' + (p.dim ? ' v-dim' : ''));
        chip.style.setProperty('--c', colorOf(p.color));
        chip.appendChild(el('span', 'v-chip-dot'));
        chip.appendChild(el('span', 'v-chip-name', p.name));
        if (p.status) chip.appendChild(el('span', 'v-chip-status', p.status));
        w.appendChild(chip);
      });
      return w;
    }
    case 'dice': {
      const w = el('div', 'v-dice');
      v.values.forEach((val, i) => {
        const held = v.held && v.held[i];
        const d = el(v.action ? 'button' : 'div', 'v-die' + (held ? ' v-die-held' : ''), DICE[val] || String(val));
        if (v.color) d.style.setProperty('--die', colorOf(v.color));
        if (v.action) d.addEventListener('click', () => { haptic(); send({ ...v.action, index: i }); });
        w.appendChild(d);
      });
      return w;
    }
    case 'progress': {
      const w = el('div', 'v-progress');
      const bar = el('div', 'v-progress-bar');
      bar.style.width = Math.max(0, Math.min(100, (v.value / (v.max || 1)) * 100)) + '%';
      w.appendChild(bar);
      return w;
    }
    case 'spacer': return el('div', `v-spacer v-spacer-${v.size || 'md'}`);
    case 'hr': return el('hr', 'v-hr');
    default: return el('div', 'v-unknown', `[${v.t}]`);
  }
}

const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

function haptic() { try { navigator.vibrate && navigator.vibrate(8); } catch (_) { /* ignore */ } }

function startTimer(e) {
  const num = e.querySelector('.v-timer-num');
  const until = Number(e.dataset.until);
  const upd = () => {
    if (!e.isConnected) return;
    const left = Math.max(0, Math.ceil((until - hostNow()) / 1000));
    num.textContent = left + 's';
    e.classList.toggle('v-timer-low', left <= 5);
    if (left > 0) e._raf = requestAnimationFrame(() => setTimeout(upd, 200));
  };
  upd();
}

// ---- drawing -------------------------------------------------------------
function buildDraw(v, send, key) {
  const wrap = el('div', 'v-draw');
  wrap.dataset.keep = key;
  const canvas = el('canvas', 'v-draw-canvas');
  canvas.width = 400; canvas.height = 300;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 400, 300);
  const strokes = [];
  let color = '#111', width = 6, cur = null;
  const tools = el('div', 'v-draw-tools');
  const colors = ['#111', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#6d4c41', '#fff'];
  colors.forEach((c) => {
    const b = el('button', 'v-swatch' + (c === color ? ' v-on' : ''));
    b.type = 'button'; b.style.background = c; b.title = c === '#fff' ? 'Eraser' : '';
    b.addEventListener('click', () => { color = c; tools.querySelectorAll('.v-swatch').forEach((s) => s.classList.toggle('v-on', s === b)); });
    tools.appendChild(b);
  });
  const sizes = el('div', 'v-draw-sizes');
  [4, 8, 16].forEach((s) => {
    const b = el('button', 'v-size' + (s === 8 ? ' v-on' : '')); b.type = 'button';
    b.appendChild(el('span')).style.cssText = `width:${s}px;height:${s}px`;
    b.addEventListener('click', () => { width = s; sizes.querySelectorAll('.v-size').forEach((x) => x.classList.toggle('v-on', x === b)); });
    sizes.appendChild(b);
  });
  width = 8;
  const undo = el('button', 'v-btn v-btn-ghost v-small', 'Undo'); undo.type = 'button';
  undo.addEventListener('click', () => { strokes.pop(); redraw(); changed(); });
  const clear = el('button', 'v-btn v-btn-ghost v-small', 'Clear'); clear.type = 'button';
  clear.addEventListener('click', () => { strokes.length = 0; redraw(); changed(); });
  const done = el('button', 'v-btn v-btn-primary', v.submitLabel || 'Done');
  done.type = 'button';
  let action = v.action, live = !!v.live, liveTimer = null, dirty = false;
  // live mode: stream the strokes so far (throttled) so the TV can show the sketch as it grows
  const pushLive = () => { liveTimer = null; if (!live || !dirty) return; dirty = false; send({ ...action, live: true, strokes: compact(strokes) }); };
  const changed = () => { if (!live) return; dirty = true; if (!liveTimer) liveTimer = setTimeout(pushLive, 350); };
  done.addEventListener('click', () => { if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; } send({ ...action, strokes: compact(strokes) }); done.disabled = true; done.textContent = 'Sent ✓'; });
  wrap._update = (nv) => { action = nv.action; live = !!nv.live; };
  wrap._getStrokes = () => compact(strokes);
  const redraw = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 400, 300); paint(ctx, strokes); };
  const pos = (ev) => {
    const r = canvas.getBoundingClientRect();
    const p = ev.touches ? ev.touches[0] : ev;
    return [Math.round((p.clientX - r.left) * (400 / r.width)), Math.round((p.clientY - r.top) * (300 / r.height))];
  };
  const start = (ev) => { ev.preventDefault(); cur = { c: color, w: width, p: [pos(ev)] }; strokes.push(cur); paint(ctx, [cur]); };
  const move = (ev) => { if (!cur) return; ev.preventDefault(); cur.p.push(pos(ev)); paintSegment(ctx, cur); };
  const end = () => { if (cur) changed(); cur = null; };
  canvas.addEventListener('pointerdown', start);
  canvas.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.style.touchAction = 'none';
  const bottom = el('div', 'v-draw-bottom');
  bottom.append(sizes, undo, clear, done);
  wrap.append(canvas, tools, bottom);
  return wrap;
}
function compact(strokes) {
  return strokes.filter((s) => s.p.length).map((s) => ({ c: s.c, w: s.w, p: s.p.flat() }));
}
function paintSegment(ctx, s) {
  const n = s.p.length;
  if (n < 2) { paint(ctx, [s]); return; }
  ctx.strokeStyle = s.c; ctx.lineWidth = s.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(s.p[n - 2][0], s.p[n - 2][1]); ctx.lineTo(s.p[n - 1][0], s.p[n - 1][1]); ctx.stroke();
}
function paint(ctx, strokes) {
  for (const s of strokes) {
    const pts = Array.isArray(s.p[0]) ? s.p : pairs(s.p);
    ctx.strokeStyle = s.c; ctx.fillStyle = s.c; ctx.lineWidth = s.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], s.w / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }
}
function pairs(flat) { const out = []; for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; }
export function drawStrokes(canvas, strokes) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (Array.isArray(strokes)) paint(ctx, strokes);
}
