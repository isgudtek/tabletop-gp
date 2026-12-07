import * as THREE from 'three';
import { RAIL_W, SLOT_HALF } from './track.js';

/**
 * A short piece of slot track lying on the table while a car changes lane. It is an S-shaped connector: it leaves the
 * lane the car is in, tangentially, and joins the lane the car moves into, tangentially. Only the dark slot groove and
 * the two light rails are drawn, so the connector reads as track edges with no grey deck. It starts at the car's
 * position when the change begins and runs forward along the track. It blinks for about 1.1 s, then disappears.
 * The shape is laid once per lane change, in world space.
 */
const SHOW_S = 1.1; // s the connector shows after a lane change starts (about nine blink phases)
const BLINK_S = 0.12; // s per blink phase: visible for one phase, hidden for the next (about four blinks a second)
const SEGMENTS = 20; // samples along the connector (16 to 24 keeps the S smooth)
const START = 0; // m from the car to the start of the connector: it starts where the car is
const END = 0.18; // m along the track from the car to the end of the connector (about 18 cm)
const LIFT = 0.004; // m above the track surface, so the connector sits on top of the track
const GROOVE_LIFT = 0.0005; // m above the connector base for the groove and rails
const GROOVE_COLOR = 0x111216; // dark slot
const RAIL_COLOR = 0xd9dde4; // light grey rails
const RENDER_ORDER = 996;

const _q = new THREE.Quaternion();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** Smoothstep: 0 at s = 0, 1 at s = 1, with zero slope at both ends, so the S leaves and joins lanes tangentially. */
function smoothstep(s) {
  return s * s * (3 - 2 * s);
}

/**
 * Build triangles for strips across the connector. Each strip is a range [lo, hi] of metres across the track.
 * `samples` holds { c, n }: the centre point and the unit across-track vector at each sample.
 * @returns {Float32Array} positions, three per vertex, two triangles per strip segment
 */
function stripPositions(samples, ranges, lift) {
  const out = [];
  const point = (s, k) => [s.c.x + s.n.x * k, s.c.y + lift, s.c.z + s.n.z * k];
  for (const [lo, hi] of ranges) {
    for (let i = 0; i < samples.length - 1; i++) {
      // Quad corners: a = lo at sample i, b = hi at sample i, c = lo at sample i+1, d = hi at sample i+1.
      const a = point(samples[i], lo);
      const b = point(samples[i], hi);
      const c = point(samples[i + 1], lo);
      const d = point(samples[i + 1], hi);
      out.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
  }
  return new Float32Array(out);
}

export class LaneCue {
  constructor(scene) {
    this.root = new THREE.Group();
    this.root.visible = false;
    this.root.name = 'lane-connector';
    scene.add(this.root);
    // DoubleSide: the strips' winding depends on the lane-change direction, and the track's own deck is double-sided too.
    const material = (color, layered) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: true, depthWrite: true, fog: false, toneMapped: false, polygonOffset: layered, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.parts = [
      { ranges: [[-SLOT_HALF, SLOT_HALF]], lift: GROOVE_LIFT, mat: material(GROOVE_COLOR, true) },
      { ranges: [[SLOT_HALF, SLOT_HALF + RAIL_W], [-(SLOT_HALF + RAIL_W), -SLOT_HALF]], lift: GROOVE_LIFT, mat: material(RAIL_COLOR, true) },
    ].map((p) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), p.mat);
      mesh.renderOrder = RENDER_ORDER;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      return { ...p, mesh };
    });
    this.t = 0; // seconds left to show
    this.clock = 0; // seconds since the connector was laid; drives the blink
    this.seen = null; // the last lane change handled (a car's swap object is new for each change)
    this.track = null; // the track the connector was laid on
  }

  /**
   * Lay the connector for one lane change. Replaces the old geometry and frees it.
   * The centre line runs from `from` to `to` on a smoothstep curve, so it matches the lane offsets at both ends.
   * @param {object} track
   * @param {number} u0 the car's arc position when the change started
   * @param {number} from the lane offset the car leaves (m)
   * @param {number} to the lane offset the car moves into (m)
   */
  lay(track, u0, from, to) {
    const samples = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      const s = i / SEGMENTS;
      const offset = from + (to - from) * smoothstep(s);
      const u = u0 + (START + (END - START) * s) / track.length;
      track.frameAt(u, offset, _a, _q);
      const c = _a.clone(); // surface point, already SURFACE above the curve (frameAt adds it)
      c.y += LIFT;
      // Across-track unit vector: the same sample, nudged 1 mm sideways. Rails sit at c +/- n * k, so they bend with the S.
      track.frameAt(u, offset + 0.001, _b, _q);
      const n = _b.sub(c).setY(0);
      if (n.lengthSq() < 1e-12) n.set(1, 0, 0);
      n.normalize();
      samples.push({ c, n });
    }
    for (const part of this.parts) {
      part.mesh.geometry.dispose();
      part.mesh.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(stripPositions(samples, part.ranges, part.lift), 3));
    }
  }

  /**
   * @param {number} dt
   * @param {{ u: number, offset: number, state: string, swap: { from: number, to: number } | null }} car
   * @param {{ length: number, frameAt: Function }} track
   * @param {THREE.Camera} camera unused; the connector is laid in world space and does not scale with the view
   * @param {boolean} allowed false hides it at once (menus, replay, not racing)
   */
  update(dt, car, track, camera, allowed) {
    if (car.swap && car.swap !== this.seen) {
      this.seen = car.swap;
      this.track = track;
      this.lay(track, car.u, car.swap.from, car.swap.to);
      this.t = SHOW_S;
      this.clock = 0;
    }
    this.t = Math.max(0, this.t - dt);
    this.clock += dt;
    const live = Boolean(allowed) && this.t > 0 && track === this.track;
    // Blink while live: shown on even blink phases, hidden on odd ones. When not live (time up, hidden by allowed, or track changed), hidden.
    this.root.visible = live && Math.floor(this.clock / BLINK_S) % 2 === 0;
  }
}
