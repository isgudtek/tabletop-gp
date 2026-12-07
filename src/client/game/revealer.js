/**
 * "?" reveal: dims the screen a little and labels every button on it at once. Each label is a short word with a thin
 * line to its control. Tap anywhere or press Esc to close. Targets are looked up on each open, so a hidden control
 * (display none, zero size, or off screen) gets no label.
 */

/**
 * One label: the controls matched by `sel` each get the text `text`. Add or change entries here.
 * @typedef {{ sel: string, text: string }} RevealTarget
 * @typedef {{ left: number, top: number, w: number, h: number }} Box
 * @typedef {{ x1: number, y1: number, x2: number, y2: number }} Segment
 */

/** @type {RevealTarget[]} */
export const REVEAL_TARGETS = [
  { sel: '#cam-btn', text: 'camera (C)' },
  { sel: '#lane-btn', text: 'lane change (X)' },
  { sel: '#arrow-btn', text: 'find my car (I)' },
  { sel: '#reset-btn', text: 'quali reset' },
  { sel: '#gas-pad', text: 'gas (full throttle)' },
  { sel: '#trigger', text: 'throttle (SPACE)' },
  { sel: '#limiter', text: 'max throttle' },
  { sel: '#hud-anchor-speed', text: 'speed \u00b7 lap' },
  { sel: '#hud-anchor-best', text: 'your best lap' },
  { sel: '#hud-anchor-challenge', text: 'challenge lap' },
  { sel: '#hud-anchor-record', text: 'historic best lap' },
  { sel: '#dock [data-dock=info]', text: 'options' },
  { sel: '#help-btn', text: 'help' },
  { sel: '#dock [data-dock=sound], #title [data-act=sound]', text: 'sound' },
  { sel: '#board-open', text: 'leaderboard' },
  { sel: '#locate', text: 'find my car' },
  { sel: '#title [data-act=prev]', text: 'previous circuit' },
  { sel: '#title [data-act=next]', text: 'next circuit' },
  { sel: '#title [data-act=choose]', text: 'all circuits' },
  { sel: '#title [data-act=start]', text: 'start race' },
  { sel: '#title [data-act=garage]', text: 'garage' },
  { sel: '#title [data-group=play] [data-value="solo"]', text: 'solo' },
  { sel: '#title [data-group=play] [data-value="ai"]', text: 'vs ai' },
  { sel: '#title [data-group=rival] [data-value="rookie"]', text: 'rival: specter' },
  { sel: '#title [data-group=rival] [data-value="pro"]', text: 'rival: banshee' },
  { sel: '#title [data-group=rival] [data-value="maniac"]', text: 'rival: reaper' },
  { sel: '#title [data-group=laps] [data-value="3"]', text: '3 laps' },
  { sel: '#title [data-group=laps] [data-value="5"]', text: '5 laps' },
  { sel: '#title [data-group=laps] [data-value="10"]', text: '10 laps' },
  { sel: '#title [data-group=laps] [data-value="0"]', text: 'quali' },
  { sel: '#title [data-act=day]', text: 'day / night' },
  { sel: '#title [data-act=haunted]', text: 'monsters' },
  { sel: '#title [data-act=quality]', text: 'track detail' },
  { sel: '#board [data-scope=all]', text: 'this sub' },
  { sel: '#board [data-scope=world]', text: 'world' },
  { sel: '#menu-peek', text: 'show menu' },
  { sel: '#menu-hide', text: 'hide menu' },
  { sel: '#preview-cam', text: 'switch camera' },
  { sel: '#challenge-dismiss', text: 'dismiss' },
  { sel: '#quali-improve', text: 'improve' },
  { sel: '#quali-menu-btn', text: 'back to menu' },
  { sel: '#quali-post', text: 'post challenge' },
  { sel: '#quali-win', text: 'post win' },
  { sel: '#results-again', text: 'race again' },
  { sel: '#results-exit', text: 'exit to menu' },
];

const STYLE = `
#reveal { position: fixed; inset: 0; z-index: 23; background: rgba(5,6,10,0.55); cursor: pointer; font-family: monospace; }
#reveal svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
#reveal .lab { position: absolute; box-sizing: border-box; padding: 2px 6px; border-radius: 5px; border: 1px solid #c0c0c8;
  background: rgba(12,14,24,0.9); color: #ffffff; font: 700 10.5px monospace; letter-spacing: .04em; line-height: 1.25;
  white-space: nowrap; pointer-events: none; }
`;

const GAP = 10; // px between a control and its label
const EDGE = 6; // px kept clear of the viewport edge
const PAD = 4; // px kept between a label and anything it could cover
const NS = 'http://www.w3.org/2000/svg';

/** Visible rectangle of an element, or null when it is hidden, has no size, or is off screen. */
function visibleRect(el) {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  if (r.right < 0 || r.bottom < 0 || r.left > window.innerWidth || r.top > window.innerHeight) return null;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return null;
  return r;
}

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Keeps a box inside the viewport. */
function clampBox(b) {
  return {
    left: clamp(b.left, EDGE, window.innerWidth - b.w - EDGE),
    top: clamp(b.top, EDGE, window.innerHeight - b.h - EDGE),
    w: b.w,
    h: b.h,
  };
}

/** True when two boxes overlap, with optional padding. */
const overlaps = (a, b, pad = 0) =>
  a.left < b.left + b.w + pad && a.left + a.w + pad > b.left && a.top < b.top + b.h + pad && a.top + a.h + pad > b.top;

const insideViewport = (b) =>
  b.left >= EDGE && b.top >= EDGE && b.left + b.w <= window.innerWidth - EDGE && b.top + b.h <= window.innerHeight - EDGE;

/** Which side of a line a point falls on. */
const side = (x1, y1, x2, y2, x3, y3) => {
  const v = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
  return v > 0.01 ? 1 : v < -0.01 ? -1 : 0;
};

/** True when two line segments cross. */
function crosses(a, b) {
  const o1 = side(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const o2 = side(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  const o3 = side(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const o4 = side(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  return o1 !== o2 && o3 !== o4;
}

/** True when a line segment passes through a box. */
function lineHitsBox(s, b) {
  const r = b.left + b.w;
  const d = b.top + b.h;
  return (
    crosses(s, { x1: b.left, y1: b.top, x2: r, y2: b.top }) ||
    crosses(s, { x1: r, y1: b.top, x2: r, y2: d }) ||
    crosses(s, { x1: r, y1: d, x2: b.left, y2: d }) ||
    crosses(s, { x1: b.left, y1: d, x2: b.left, y2: b.top })
  );
}

/** Thin line from the nearest point on the label to the centre of the control. */
function stemFor(box, r) {
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return {
    x1: clamp(cx, box.left, box.left + box.w),
    y1: clamp(cy, box.top, box.top + box.h),
    x2: cx,
    y2: cy,
  };
}

/** Every side and corner a label can sit on. */
function candidateBoxes(r, w, h) {
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return [
    { left: cx - w / 2, top: r.top - GAP - h, w, h }, // above
    { left: cx - w / 2, top: r.bottom + GAP, w, h }, // below
    { left: r.left - GAP - w, top: cy - h / 2, w, h }, // left
    { left: r.right + GAP, top: cy - h / 2, w, h }, // right
    { left: r.left, top: r.top - GAP - h, w, h }, // above-left
    { left: r.right - w, top: r.top - GAP - h, w, h }, // above-right
    { left: r.left, top: r.bottom + GAP, w, h }, // below-left
    { left: r.right - w, top: r.bottom + GAP, w, h }, // below-right
    { left: r.left - GAP - w, top: r.top, w, h }, // left-top
    { left: r.right + GAP, top: r.top, w, h }, // right-top
    { left: r.left - GAP - w, top: r.bottom - h, w, h }, // left-bottom
    { left: r.right + GAP, top: r.bottom - h, w, h }, // right-bottom
  ];
}

/**
 * Picks the least-bad of twelve spots around a control: no label overlap, no covering another control,
 * no crossing an existing stem or label, and the shortest possible stem.
 * @param {DOMRect} r
 * @param {number} w
 * @param {number} h
 * @param {Box[]} obstacles
 * @param {{ box: Box, stem: Segment }[]} placed
 * @returns {{ box: Box, stem: Segment }}
 */
function placeLabel(r, w, h, obstacles, placed) {
  /** @type {{ box: Box, stem: Segment, score: number } | null} */
  let best = null;
  candidateBoxes(r, w, h).forEach((raw, i) => {
    const onScreen = insideViewport(raw);
    const box = onScreen ? raw : clampBox(raw);
    const stem = stemFor(box, r);
    let score = i * 0.25 + Math.hypot(stem.x2 - stem.x1, stem.y2 - stem.y1) * 2;
    if (!onScreen) score += 500;
    for (const p of placed) {
      if (overlaps(box, p.box, PAD)) score += 10000;
      if (crosses(stem, p.stem)) score += 800;
      if (lineHitsBox(stem, p.box)) score += 700;
    }
    for (const o of obstacles) {
      if (overlaps(box, o, PAD)) score += 3000;
      if (lineHitsBox(stem, o)) score += 300;
    }
    if (!best || score < best.score) best = { box, stem, score };
  });
  return best ?? { box: { left: 0, top: 0, w, h }, stem: { x1: 0, y1: 0, x2: 0, y2: 0 } };
}

/** The open overlay, or null. */
let current = null;

/** Closes the reveal. Returns true if it was open. */
export function hideReveal() {
  if (!current) return false;
  current.root.remove();
  window.removeEventListener('keydown', current.onKey, true);
  current = null;
  return true;
}

export const isRevealOpen = () => current !== null;

/**
 * Shows the labels for every visible target. Returns false when none is visible, so the caller can fall back to a panel.
 * @returns {boolean}
 */
export function revealButtons() {
  if (current) return true;
  /** @type {{ r: DOMRect, ob: Box, text: string }[]} */
  const found = [];
  for (const t of REVEAL_TARGETS) {
    for (const el of document.querySelectorAll(t.sel)) {
      const r = visibleRect(el);
      if (r) found.push({ r, ob: { left: r.left, top: r.top, w: r.width, h: r.height }, text: t.text });
    }
  }
  if (found.length === 0) return false;

  if (!document.getElementById('reveal-style')) {
    const st = document.createElement('style');
    st.id = 'reveal-style';
    st.textContent = STYLE;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.id = 'reveal';
  // The overlay covers the game, so taps must not reach the canvas, the gas pad or the title's tap-outside handler.
  root.addEventListener('pointerdown', (e) => e.stopPropagation());
  root.addEventListener('click', () => hideReveal());
  const svg = document.createElementNS(NS, 'svg');
  root.appendChild(svg);
  // Attached before the labels are measured: a detached element has no size.
  document.body.appendChild(root);

  /** @type {{ r: DOMRect, ob: Box, text: string, lab: HTMLDivElement, w: number, h: number }[]} */
  const items = found.map(({ r, ob, text }) => {
    const lab = document.createElement('div');
    lab.className = 'lab';
    lab.textContent = text;
    root.appendChild(lab);
    return { r, ob, text, lab, w: lab.offsetWidth, h: lab.offsetHeight };
  });

  // Place the controls with the fewest clean spots first, so the crowded ones keep their best options.
  const order = items
    .map((item, i) => {
      const others = items.filter((_, j) => j !== i).map((o) => o.ob);
      const open = candidateBoxes(item.r, item.w, item.h).filter((c) => {
        const b = insideViewport(c) ? c : clampBox(c);
        return !others.some((o) => overlaps(b, o, PAD));
      }).length;
      return { item, open, area: item.r.width * item.r.height };
    })
    .sort((a, b) => a.open - b.open || b.area - a.area);

  /** @type {{ box: Box, stem: Segment }[]} */
  const placed = [];
  for (const { item } of order) {
    const obstacles = items.filter((o) => o !== item).map((o) => o.ob);
    const { box, stem } = placeLabel(item.r, item.w, item.h, obstacles, placed);
    placed.push({ box, stem });
    item.lab.style.left = `${box.left}px`;
    item.lab.style.top = `${box.top}px`;
    const line = document.createElementNS(NS, 'line');
    line.setAttribute('x1', String(stem.x1));
    line.setAttribute('y1', String(stem.y1));
    line.setAttribute('x2', String(stem.x2));
    line.setAttribute('y2', String(stem.y2));
    line.setAttribute('stroke', '#c0c0c8');
    line.setAttribute('stroke-opacity', '0.8');
    line.setAttribute('stroke-width', '0.8');
    svg.appendChild(line);
  }

  // Esc closes the reveal only: the capture listener stops it before the race's own Esc handler sees it.
  const onKey = (e) => {
    if (e.code !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    hideReveal();
  };
  window.addEventListener('keydown', onKey, true);
  current = { root, onKey };
  return true;
}
