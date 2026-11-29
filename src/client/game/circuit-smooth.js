/**
 * Corner-only smoothing for the embedded circuit points. Each circuit is first resampled to evenly spaced points
 * along its line (so the turn angles mean the same thing on every circuit). Then only points where the track turns
 * more than CORNER_DEG degrees are cut; straight stretches are left alone. FALLBACK in circuit-data.js is never changed:
 * this returns a new array for the caller to build the track from.
 */
export const CORNER_DEG = 9;
export const CORNER_PASSES = 4; // one more pass than before
export const SAMPLES = 2560; // same resolution as the CursedGP build (80 points smoothed to 2560)

/** Evenly spaced points along a closed loop of [lon, lat] points. */
function resampleLoop(coords, n) {
  const kx = Math.cos((coords.reduce((s, q) => s + q[1], 0) / coords.length) * (Math.PI / 180));
  const pts = [...coords, coords[0]];
  const seg = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot((pts[i + 1][0] - pts[i][0]) * kx, pts[i + 1][1] - pts[i][1]);
    seg.push(l);
    total += l;
  }
  const out = [];
  for (let k = 0; k < n; k++) {
    let t = (k / n) * total;
    let i = 0;
    while (i < seg.length - 1 && t > seg[i]) {
      t -= seg[i];
      i++;
    }
    const f = seg[i] ? t / seg[i] : 0;
    out.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]);
  }
  return out;
}

/** Turn angle in degrees at each point of a closed loop, with longitude scaled by cos(latitude). */
function turnAngles(p) {
  const n = p.length;
  const kx = Math.cos((p.reduce((s, q) => s + q[1], 0) / n) * (Math.PI / 180));
  return p.map((b, i) => {
    const a = p[(i - 1 + n) % n];
    const c = p[(i + 1) % n];
    const v1 = [(b[0] - a[0]) * kx, b[1] - a[1]];
    const v2 = [(c[0] - b[0]) * kx, c[1] - b[1]];
    const l1 = Math.hypot(v1[0], v1[1]);
    const l2 = Math.hypot(v2[0], v2[1]);
    if (!l1 || !l2) return 0;
    const cos = Math.min(1, Math.max(-1, (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2)));
    return (Math.acos(cos) * 180) / Math.PI;
  });
}

/** Returns the circuit's points with only its sharp corners rounded off. */
export function cutCorners(coords) {
  if (!Array.isArray(coords) || coords.length < 4) return coords;
  let p = resampleLoop(coords.map((c) => [Number(c[0]), Number(c[1])]), SAMPLES);
  for (let pass = 0; pass < CORNER_PASSES; pass++) {
    const angles = turnAngles(p);
    if (!angles.some((a) => a > CORNER_DEG)) break;
    const n = p.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      if (angles[i] <= CORNER_DEG) {
        out.push(p[i]);
        continue;
      }
      const b = p[i];
      const a = p[(i - 1 + n) % n];
      const c = p[(i + 1) % n];
      out.push([b[0] + 0.25 * (a[0] - b[0]), b[1] + 0.25 * (a[1] - b[1])]);
      out.push([b[0] + 0.25 * (c[0] - b[0]), b[1] + 0.25 * (c[1] - b[1])]);
    }
    p = out;
  }
  return p;
}

/** Chaikin corner cutting over the whole loop: every point is rounded (the CursedGP method). */
export function chaikinLoop(coords, passes) {
  let p = coords.map((c) => [Number(c[0]), Number(c[1])]);
  for (let n = 0; n < passes; n++) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      out.push([a[0] + 0.25 * (b[0] - a[0]), a[1] + 0.25 * (b[1] - a[1])]);
      out.push([a[0] + 0.75 * (b[0] - a[0]), a[1] + 0.75 * (b[1] - a[1])]);
    }
    p = out;
  }
  return p;
}

/** High detail: the CursedGP smoothing (80 points to 2560). Low and medium: corner-only cutting. */
export function smoothForQuality(coords, quality) {
  if (quality !== 'high') return cutCorners(coords);
  if (!Array.isArray(coords) || coords.length < 4) return coords;
  const first = coords[0];
  const last = coords[coords.length - 1];
  const loop = Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9 ? coords.slice(0, -1) : coords;
  return chaikinLoop(loop, 5);
}
