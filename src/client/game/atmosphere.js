import * as THREE from 'three';

/**
 * Midnight atmosphere: moonlight with shadows, exponential fog, a dark occult-grid floor,
 * procedural haunted props around the track, car underglow and beams, and drifting dust.
 * Everything is built from code. There are no external textures or models.
 */

const HX = 1.35; // play-area half extents, matching main.js
const HZ = 0.825;
// Where the room centre sits, in metres, from the circuit centre. The table then stands in one corner of the room.
const ROOM_TABLE_SHIFT = { x: 0.9, z: -0.9 };
// Height of the grass square above the room floor (m). It lies flat on the floor, 1 mm up so it does not z-fight.
const GRASS_Y = 0.001;
// Night and day palettes: sky/background, fog, moon, ambient, floor tint.
const PALETTE = {
  night: { bg: 0x243047, fog: 0.05, moon: 0xbcc8ff, moonI: 2.6, hemiSky: 0x7f93bf, hemiGround: 0x22202a, hemiI: 1.9, floor: 0xffffff, rim: 1 },
  day: { bg: 0x2f7fe0, fog: 0.012, moon: 0xfff6e6, moonI: 3.4, hemiSky: 0xbfdcff, hemiGround: 0xa89c84, hemiI: 2.6, floor: 0xffffff, rim: 0.2 },
  // Haunted: teal moonlight through smoke, like a horror-film churchyard. By day, a cold misty overcast.
  hauntedNight: { bg: 0x10292a, fog: 0.11, moon: 0xa6eadf, moonI: 2.3, hemiSky: 0x2e6a66, hemiGround: 0x070d0a, hemiI: 1.25, floor: 0xffffff, rim: 1.1 },
  hauntedDay: { bg: 0x587a77, fog: 0.075, moon: 0xdcf2ee, moonI: 2.6, hemiSky: 0xa7c6c1, hemiGround: 0x333d31, hemiI: 1.9, floor: 0xffffff, rim: 0.5 },
};

/** Haunted sky: a teal gradient, brighter at the horizon, with soft smoky clouds. Drawn on the inside of a dome. */
function hauntedSkyTexture() {
  return canvasTexture(512, (g, S) => {
    const grd = g.createLinearGradient(0, 0, 0, S);
    grd.addColorStop(0, '#010505');
    grd.addColorStop(0.45, '#071a19');
    grd.addColorStop(0.62, '#1a3b39'); // a faint, cold horizon
    grd.addColorStop(0.72, '#0b2120');
    grd.addColorStop(1, '#030a09');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
    let seed = 99;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 140; i++) {
      const x = rnd() * S;
      const y = S * (0.15 + rnd() * 0.5);
      const r = 18 + rnd() * 70;
      const lit = rnd() < 0.5;
      for (const ox of [0, S, -S]) {
        const c = g.createRadialGradient(x + ox, y, 0, x + ox, y, r);
        c.addColorStop(0, lit ? 'rgba(120,175,168,0.07)' : 'rgba(0,4,4,0.35)'); // heavy storm clouds, barely lit
        c.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = c;
        g.fillRect(x + ox - r, y - r, r * 2, r * 2);
      }
    }
  });
}

const BOLT_EVERY = [2.5, 7]; // s between storm events (bolts, sheet lightning, quakes)
const QUAKE_EVERY = [16, 30]; // s between earthquakes during a race
const QUAKE_TIME = 2.6; // s an earthquake shakes
/** Flash brightness t seconds into a strike: a double flicker, then a quick fade. */
function boltFlash(t) {
  if (t < 0) return 0;
  if (t < 0.06) return 1;
  if (t < 0.12) return 0.15;
  if (t < 0.2) return 0.8;
  return Math.max(0, 0.8 * (1 - (t - 0.2) / 0.35));
}

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function radialTexture(stops) {
  return canvasTexture(64, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    for (const [at, col] of stops) grd.addColorStop(at, col);
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  });
}

const glowTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
const underTex = radialTexture([[0, 'rgba(255,255,255,0.9)'], [0.5, 'rgba(255,255,255,0.3)'], [1, 'rgba(255,255,255,0)']]);

/** Occult floor: dark slate, a faint grid, concentric rings and a hexagram-like star. */
const floorTex = canvasTexture(512, (g, s) => {
  g.fillStyle = '#0b0d14';
  g.fillRect(0, 0, s, s);
  g.strokeStyle = '#1b2233';
  g.lineWidth = 1;
  for (let i = 0; i <= s; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(s, i); g.stroke();
  }
  g.strokeStyle = '#2a3550';
  g.lineWidth = 2;
  for (const r of [120, 170, 220]) {
    g.beginPath(); g.arc(s / 2, s / 2, r, 0, Math.PI * 2); g.stroke();
  }
  g.strokeStyle = '#3a2a4a';
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI * 2) / 6 - Math.PI / 2;
    const p = [s / 2 + Math.cos(a) * 200, s / 2 + Math.sin(a) * 200];
    k ? g.lineTo(...p) : g.moveTo(...p);
  }
  g.closePath();
  g.stroke();
  const vig = g.createRadialGradient(s / 2, s / 2, s * 0.2, s / 2, s / 2, s / 2);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.85)');
  g.fillStyle = vig;
  g.fillRect(0, 0, s, s);
});
floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
floorTex.repeat.set(3, 3);

// Shared geometry and materials for props (built once).
const ARCH_R = 0.11; // m: arch radius, from the arch's centre (on the ground) to the centre of its tube
const ARCH_TUBE = 0.0036; // m: radius of the arch's tube
const ARCH_CROWN = ARCH_R + ARCH_TUBE; // m above the ground: the top of the arch, where the traffic light sits
const TL_W = 0.05; // m: traffic-light housing width (across the track)
const TL_H = 0.02; // m: traffic-light housing height
const TL_D = 0.015; // m: traffic-light housing depth
const TL_LAMP_R = 0.0055; // m: radius of each round lamp
const TL_LAMP_STEP = 0.014; // m: horizontal distance between the lamp centres
// Start light colours, the same as the lamps on screen (signals.js): red while counting down, green at GO, and amber
// blinking afterwards as the go-fast signal for cars crossing the line.
const START_RED = 0xff2a2a;
const START_GREEN = 0x35ff6a;
const START_AMBER = 0xffb300;
/** A rounded rectangle in the XY plane, centred on the origin, extruded 'depth' along Z (centred on Z). */
function roundedBoxGeometry(w, h, r, depth) {
  const x = -w / 2;
  const y = -h / 2;
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -depth / 2);
}
const G = {
  pumpkin: new THREE.SphereGeometry(0.014, 14, 10),
  stem: new THREE.CylinderGeometry(0.002, 0.0025, 0.007, 6),
  trunk: new THREE.CylinderGeometry(0.004, 0.009, 0.16, 7),
  branch: new THREE.CylinderGeometry(0.0015, 0.0035, 0.06, 5),
  stone: new THREE.BoxGeometry(0.026, 0.04, 0.008),
  stoneTop: new THREE.CylinderGeometry(0.013, 0.013, 0.008, 12, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2),
  // Start arch: the upper half of a ring, radius ARCH_R, centred on the ground. Its ends are at ground level, so it reads as a tunnel arch.
  arch: new THREE.TorusGeometry(ARCH_R, ARCH_TUBE, 8, 64, Math.PI),
  housing: roundedBoxGeometry(TL_W, TL_H, 0.007, TL_D),
  lamp: new THREE.SphereGeometry(TL_LAMP_R, 12, 8),
  beamCone: new THREE.ConeGeometry(0.011, 0.07, 14, 1, true).rotateX(Math.PI / 2),
};
const M = {
  pumpkin: new THREE.MeshStandardMaterial({ color: 0xd9600f, emissive: 0xff6a12, emissiveIntensity: 0.9, roughness: 0.7 }),
  stem: new THREE.MeshStandardMaterial({ color: 0x2b3a1e, roughness: 0.9 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x1b1714, roughness: 1 }),
  stone: new THREE.MeshStandardMaterial({ color: 0x3b3f4a, roughness: 0.95 }),
  iron: new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.6, metalness: 0.6 }),
  housing: new THREE.MeshStandardMaterial({ color: 0x1a1b1f, roughness: 0.6, metalness: 0.2 }),
  lampRed: new THREE.MeshBasicMaterial({ color: START_RED }),
  lampGreen: new THREE.MeshBasicMaterial({ color: START_GREEN }),
  lampAmber: new THREE.MeshBasicMaterial({ color: START_AMBER }),
  lampOff: new THREE.MeshBasicMaterial({ color: 0x1e1012 }),
};

function sprite(tex, color, scale, opacity) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.scale.set(scale, scale, 1);
  return s;
}

function pumpkin() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(G.pumpkin, M.pumpkin);
  body.scale.set(1.15, 0.85, 1.15);
  body.position.y = 0.012;
  const stem = new THREE.Mesh(G.stem, M.stem);
  stem.position.y = 0.027;
  const glow = sprite(glowTex, 0xff7a1a, 0.09, 0.55);
  glow.position.y = 0.014;
  g.add(body, stem, glow);
  g.userData.glow = glow;
  return g;
}

function tree(depth = 2) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(G.trunk, M.wood);
  trunk.position.y = 0.08;
  g.add(trunk);
  const limb = (parent, d) => {
    if (d === 0) return;
    for (const side of [-1, 1]) {
      const b = new THREE.Mesh(G.branch, M.wood);
      b.position.set(side * 0.02 * d, 0.03, 0);
      b.rotation.z = side * (0.7 + 0.2 * (3 - d));
      const tip = new THREE.Group();
      tip.position.y = 0.06;
      b.add(tip);
      parent.add(b);
      limb(tip, d - 1);
    }
  };
  let top = trunk;
  limb(top, depth);
  g.position.y = 0;
  return g;
}

function stone() {
  const g = new THREE.Group();
  const slab = new THREE.Mesh(G.stone, M.stone);
  slab.position.y = 0.02;
  const cap = new THREE.Mesh(G.stoneTop, M.stone);
  cap.position.y = 0.04;
  g.add(slab, cap);
  return g;
}

/** A gothic gate across the track at the start line, with a traffic light on its arch. */
// The start/finish gantry: a violet tunnel arch that meets the ground, with a traffic light at the crown.
const gantryMat = new THREE.MeshStandardMaterial({ color: 0xb46bff, emissive: 0xb46bff, emissiveIntensity: 1.1, roughness: 0.35 });

function gantry(track, tableY) {
  const g = new THREE.Group();
  const p = track.curve.getPointAt(0);
  const t = track.tangentAt(0, new THREE.Vector3());
  const yaw = Math.atan2(-t.x, -t.z);
  g.position.set(p.x, tableY, p.z);
  g.rotation.y = yaw;
  // The arch crosses the track (along local X after the yaw). The group sits on the table top, so the arch's centre is on the
  // ground. The torus is only the upper half, and its cut ends lie exactly at the centre's height, so both feet rest on the ground.
  const arch = new THREE.Mesh(G.arch, gantryMat);
  g.add(arch);
  // The traffic light: one dark housing on the top of the arch, centred on x = 0, resting on the tube's crown.
  const housing = new THREE.Mesh(G.housing, M.housing);
  housing.position.set(0, ARCH_CROWN + TL_H / 2, 0);
  g.add(housing);
  // Three round lamps side by side in the housing: red on the left, amber in the middle, green on the right. Each sits half out of both faces.
  // They start dark; setGateLights lights them with the start signals.
  const bulbs = [];
  const y = housing.position.y;
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * TL_LAMP_STEP;
    const meshes = [-1, 1].map((face) => {
      const lamp = new THREE.Mesh(G.lamp, M.lampOff);
      lamp.position.set(x, y, face * (TL_D / 2));
      g.add(lamp);
      return lamp;
    });
    const glow = sprite(glowTex, START_RED, 0.05, 0.7);
    glow.position.set(x, y, TL_D / 2 + TL_LAMP_R);
    glow.visible = false;
    g.add(glow);
    bulbs.push({ index: i, meshes, glow });
  }
  return { group: g, bulbs, at: new THREE.Vector3(p.x, tableY + ARCH_CROWN, p.z) };
}

/**
 * Lights the gantry bulbs like the start signals: `red` lights the first `n` lamps through the countdown, `green` every
 * lamp at GO, `amber` every lamp while the go-fast blink is on, and `off` leaves them dark. `lit` is the blink phase.
 */
function setGateLights(gate, mode, n, lit) {
  for (const { index, meshes, glow } of gate.bulbs) {
    const on = mode === 'green' || (mode === 'red' && index < n) || (mode === 'amber' && lit);
    const colour = mode === 'green' ? START_GREEN : mode === 'amber' ? START_AMBER : START_RED;
    const mat = mode === 'green' ? M.lampGreen : mode === 'amber' ? M.lampAmber : M.lampRed;
    for (const m of meshes) m.material = on ? mat : M.lampOff;
    glow.visible = on;
    glow.material.color.setHex(colour);
  }
}

/** Car underglow and headlight beams, built from code. */
export function decorateCar(car, color) {
  const under = new THREE.Mesh(
    new THREE.PlaneGeometry(0.085, 0.11).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: underTex, color, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  under.position.y = 0.0015;
  under.userData.kind = 'under';
  car.mesh.add(under);
  for (const x of [-0.009, 0.009]) {
    const beam = new THREE.Mesh(
      G.beamCone,
      new THREE.MeshBasicMaterial({ color: 0xfff0c2, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    beam.position.set(x, 0.0135, -0.091);
    beam.userData.kind = 'beam';
    car.mesh.add(beam);
  }
}

export class Atmosphere {
  constructor(scene) {
    this.scene = scene;
    this.t = 0;
    this.day = false;
    scene.background = new THREE.Color(PALETTE.night.bg);
    scene.fog = new THREE.FogExp2(PALETTE.night.bg, PALETTE.night.fog);

    this.moon = new THREE.DirectionalLight(0xbcc8ff, 2.4);
    this.moon.position.set(-1.2, 3.2, 1.6);
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(1024, 1024);
    this.moon.shadow.bias = -0.0008;
    Object.assign(this.moon.shadow.camera, { left: -1.8, right: 1.8, top: 1.8, bottom: -1.8, near: 0.5, far: 8 });
    this.moon.target.position.set(0, 0.75, 0);
    scene.add(this.moon, this.moon.target);

    this.hemi = new THREE.HemisphereLight(0x6a7ca8, 0x1a1620, 1.4);
    scene.add(this.hemi);

    // Warm rim lights at the gantry (set in setTrack).
    this.rims = [new THREE.PointLight(0xff9a3c, 0.35, 0.9, 2), new THREE.PointLight(0x8f5bff, 0.25, 0.9, 2)];
    this.rimBase = [0.35, 0.25];
    scene.add(...this.rims);

    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(4, 64),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95, metalness: 0 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = false; // no dark silhouettes on the floor: shadows stay on the set
    this.floor.visible = false; // no grid floor: the circuit stands on its own
    scene.add(this.floor);

    this.props = new THREE.Group();
    scene.add(this.props);
    // Haunted atmosphere: a stormy teal sky dome, a low moon and lightning (shown only in haunted mode).
    this.haunted = false;
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(30, 32, 16),
      new THREE.MeshBasicMaterial({ map: hauntedSkyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    this.sky.visible = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);
    // A pale moon low in the storm, and the lightning bolt (rebuilt for every strike).
    this.moonDisc = new THREE.Mesh(new THREE.SphereGeometry(0.9, 24, 12), new THREE.MeshBasicMaterial({ color: 0xbfd9d3, fog: false }));
    this.moonHalo = sprite(glowTex, 0x7fb3aa, 7, 0.35);
    this.moonHalo.material.fog = false;
    this.moonDisc.visible = this.moonHalo.visible = false;
    scene.add(this.moonDisc, this.moonHalo);
    // The sun, by day only: a fixed point in the sky, in the direction the daylight comes from (see setTrack).
    this.sunDisc = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.MeshBasicMaterial({ color: 0xfff1a8, fog: false }));
    this.sunHalo = sprite(glowTex, 0xffd36b, 1, 0.7);
    this.sunHalo.material.fog = false;
    this.sunDisc.scale.setScalar(2.4);
    this.sunHalo.scale.setScalar(7);
    scene.add(this.sunDisc, this.sunHalo);
    // A grass square under the circuit, on the table top. Sized and placed in setTrack().
    this.grass = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x07502a, roughness: 0.95 }));
    this.grass.rotation.x = -Math.PI / 2;
    this.grass.receiveShadow = true;
    this.grass.castShadow = true; // its rectangle shadow falls on the room floor
    scene.add(this.grass);
    // A plain room around the circuit: four pastel walls and a ceiling. The walls are drawn from both sides.
    this.room = new THREE.Group();
    const ROOM_HALF = 6; // m from the centre to each wall
    const ROOM_H = 12; // m, floor to ceiling
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf7d9e8, roughness: 0.95, side: THREE.DoubleSide });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xfdf8e8, roughness: 0.95, side: THREE.DoubleSide });
    const wallGeo = new THREE.PlaneGeometry(ROOM_HALF * 2, ROOM_H);
    const walls = [
      [0, ROOM_H / 2, -ROOM_HALF, 0],
      [0, ROOM_H / 2, ROOM_HALF, Math.PI],
      [-ROOM_HALF, ROOM_H / 2, 0, Math.PI / 2],
      [ROOM_HALF, ROOM_H / 2, 0, -Math.PI / 2],
    ];
    for (const [x, y, z, ry] of walls) {
      const w = new THREE.Mesh(wallGeo, wallMat);
      w.position.set(x, y, z);
      w.rotation.y = ry;
      w.receiveShadow = true;
      this.room.add(w);
    }
    // Skirting boards: a dark strip along the foot of each wall, on the floor, on the inside face.
    const SKIRT_H = 0.12; // m, height of the board
    const SKIRT_T = 0.02; // m, thickness of the board
    const SKIRT_GAP = 0.001; // m, gap between the board and the wall so they do not z-fight
    const skirtMat = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8 });
    const skirtGeo = new THREE.BoxGeometry(ROOM_HALF * 2, SKIRT_H, SKIRT_T); // full wall length, so the corners close
    const skirtK = (ROOM_HALF - SKIRT_GAP - SKIRT_T / 2) / ROOM_HALF; // moves each board centre in from its wall
    for (const [x, , z, ry] of walls) {
      const s = new THREE.Mesh(skirtGeo, skirtMat);
      s.position.set(x * skirtK, SKIRT_H / 2, z * skirtK); // bottom sits on the floor (y = 0)
      s.rotation.y = ry;
      s.receiveShadow = true; // same as the walls; no castShadow
      this.room.add(s);
    }
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_HALF * 2, ROOM_HALF * 2), ceilMat);
    ceiling.position.set(0, ROOM_H, 0);
    ceiling.rotation.x = Math.PI / 2;
    this.room.add(ceiling);
    // Floor: pale tiles across the room, so the room has a floor instead of the sky showing through.
    const tileCanvas = document.createElement('canvas');
    tileCanvas.width = tileCanvas.height = 256;
    const tg = tileCanvas.getContext('2d');
    const cells = 4;
    const cell = 256 / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        tg.fillStyle = (x + y) % 2 ? '#1c1d24' : '#101116';
        tg.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    tg.strokeStyle = '#3a3c48';
    tg.lineWidth = 3;
    for (let i = 0; i <= cells; i++) {
      tg.beginPath(); tg.moveTo(i * cell, 0); tg.lineTo(i * cell, 256); tg.stroke();
      tg.beginPath(); tg.moveTo(0, i * cell); tg.lineTo(256, i * cell); tg.stroke();
    }
    const tileTex = new THREE.CanvasTexture(tileCanvas);
    tileTex.colorSpace = THREE.SRGBColorSpace;
    tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping;
    tileTex.repeat.set(ROOM_HALF, ROOM_HALF); // each tile is 0.5 m
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_HALF * 2, ROOM_HALF * 2),
      new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.8, side: THREE.DoubleSide }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0; // the room floor is the ground the track lies on (the grass sits 1 mm above it)
    floor.receiveShadow = true; // the grass square casts its shadow onto the room floor
    this.room.add(floor);

    // Four small posters with dark frames, two per wall. Drawn in code, so no image files are needed.
    const posterSpecs = [
      ['FAST LAPS', '#ffd9e6', '#7a2b4f'],
      ['SLOT CARS', '#d9f0ff', '#1f4f7a'],
      ['NEW TRACK', '#fff3c4', '#7a5a10'],
      ['CHALLENGE', '#e3ffe4', '#1f6b2e'],
    ];
    const posterTexture = (title, bg, fg) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 704;
      const g = c.getContext('2d');
      g.fillStyle = bg;
      g.fillRect(0, 0, 512, 704);
      g.fillStyle = fg;
      g.fillRect(0, 0, 512, 22);
      g.fillRect(0, 682, 512, 22);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '900 64px Arial, Helvetica, sans-serif';
      g.fillText(title, 256, 300);
      g.font = '700 30px monospace';
      g.fillText('THUMBTOP GP', 256, 380);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a3340, roughness: 0.6, side: THREE.DoubleSide });
    const PW = 1.0;
    const PH = 1.4;
    const wallsForPosters = [
      { at: (s) => [s, -ROOM_HALF + 0.03], ry: 0 },
      { at: (s) => [s, ROOM_HALF - 0.03], ry: Math.PI },
      { at: (s) => [-ROOM_HALF + 0.03, s], ry: Math.PI / 2 },
      { at: (s) => [ROOM_HALF - 0.03, s], ry: -Math.PI / 2 },
    ];
    let posterIndex = 0;
    for (const w of wallsForPosters) {
      for (const along of [-2.8, 2.8]) {
        const [x, z] = w.at(along);
        const [title, bg, fg] = posterSpecs[posterIndex % posterSpecs.length] ?? posterSpecs[0];
        posterIndex++;
        const frame = new THREE.Mesh(new THREE.PlaneGeometry(PW + 0.12, PH + 0.12), frameMat);
        const art = new THREE.Mesh(
          new THREE.PlaneGeometry(PW, PH),
          new THREE.MeshStandardMaterial({ map: posterTexture(title, bg, fg), roughness: 0.9, side: THREE.DoubleSide }),
        );
        frame.position.set(x, 2.2, z);
        frame.rotation.y = w.ry;
        // The art sits a hair in front of the frame, on the room side.
        art.position.set(x + Math.sin(w.ry) * 0.01, 2.2, z + Math.cos(w.ry) * 0.01);
        art.rotation.y = w.ry;
        this.room.add(frame, art);
      }
    }
    scene.add(this.room);
    this.sunDisc.visible = this.sunHalo.visible = false;
    this.bolt = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xe6fbff, transparent: true, opacity: 0, fog: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.bolt.visible = false;
    scene.add(this.bolt);
    this.boltNext = 4;
    this.boltT = -1;
    this.thunderAt = -1;
    this.flash = 0;
    this.strike = null; // { kind: 'far' | 'near' | 'sheet' | 'quake', scale, level, quakeAt }
    this.quakeNext = QUAKE_EVERY[0];
    this.quakeT = 0;
    this.quake = 0; // 0..1 earthquake strength this frame, read by the main loop
    this.quakeOn = false;
    this.pumpkins = [];
    this.gantryLights = [];
    this.startLights = { mode: 'off', n: 0, lit: false }; // kept so a rebuilt gantry shows the current signals too
    this.gate = null;
    this.billboardsOn = true; // the BILLBOARDS toggle, kept across track rebuilds (see setBillboards)
  }

  /** A fresh jagged bolt with a branch, as a flat ribbon somewhere in the sky. */
  _newBolt() {
    const c = this.sky.position;
    const a = Math.random() * Math.PI * 2;
    const R = 22;
    const top = new THREE.Vector3(c.x + Math.cos(a) * R, c.y + 13, c.z + Math.sin(a) * R);
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)); // across the line of sight
    const lines = [];
    const main = [top.clone()];
    let p = top.clone();
    for (let i = 0; i < 14; i++) {
      p = p.clone().add(new THREE.Vector3(0, -0.9 - Math.random() * 0.4, 0)).addScaledVector(side, (Math.random() - 0.5) * 1.6);
      main.push(p);
    }
    lines.push([main, 0.22]);
    const from = 3 + Math.floor(Math.random() * 5);
    const branch = [main[from].clone()];
    p = main[from].clone();
    const dir = Math.random() < 0.5 ? -1 : 1;
    for (let i = 0; i < 6; i++) {
      p = p.clone().add(new THREE.Vector3(0, -0.6 - Math.random() * 0.4, 0)).addScaledVector(side, dir * (0.5 + Math.random() * 0.7));
      branch.push(p);
    }
    lines.push([branch, 0.12]);
    const pos = [];
    for (const [pts, w] of lines) {
      for (let i = 0; i < pts.length - 1; i++) {
        const A = pts[i];
        const B = pts[i + 1];
        const o = side.clone().multiplyScalar(w * (1 - i / pts.length) + 0.04);
        pos.push(...A.clone().sub(o).toArray(), ...A.clone().add(o).toArray(), ...B.clone().add(o).toArray());
        pos.push(...A.clone().sub(o).toArray(), ...B.clone().add(o).toArray(), ...B.clone().sub(o).toArray());
      }
    }
    this.bolt.geometry.dispose();
    this.bolt.geometry = new THREE.BufferGeometry();
    this.bolt.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  }

  /** Rebuild the start gantry and its light for a freshly built track. */
  setTrack(track, tableY, world) {
    for (const c of [...this.props.children]) this.props.remove(c);
    const box = new THREE.Box3().setFromObject(track.group);
    const samples = [];
    for (let i = 0; i < 240; i++) samples.push(track.curve.getPointAt(i / 240));

    // Gantry at the start line.
    const gate = gantry(track, tableY);
    this.props.add(gate.group);
    this.gate = gate;
    setGateLights(gate, this.startLights.mode, this.startLights.n, this.startLights.lit);
    this.rims[0].position.copy(gate.at).add(new THREE.Vector3(0, 0.05, 0));
    this.rims[1].position.set(box.max.x + 0.05, tableY + 0.1, box.min.z - 0.05);
    // The moon's shadow covers the whole circuit, whatever its size (the 150 % circuits are up to ~5 m across).
    const c = box.getCenter(new THREE.Vector3());
    const ext = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 + 0.3;
    Object.assign(this.moon.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, far: 12 });
    this.moon.shadow.camera.updateProjectionMatrix();
    this.moon.target.position.set(c.x, tableY, c.z);
    this.moon.position.set(c.x - 1.2, tableY + 3.2, c.z + 1.6);
    this.moon.shadow.mapSize.set(2048, 2048);
    this.moon.shadow.map?.dispose();
    this.moon.shadow.map = null;
    // The moon hangs low in the sky behind the moonlight's direction.
    const md = new THREE.Vector3(-1.2, 1.1, 1.6).normalize().multiplyScalar(-20);
    md.y = 7;
    this.moonDisc.position.set(c.x + md.x, tableY + md.y, c.z + md.z);
    this.moonHalo.position.copy(this.moonDisc.position);
    this.sky.position.set(c.x, tableY, c.z);
    // Grass square: just larger than the circuit, centred on it.
    const pts = track.curve.getSpacedPoints(160);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
    }
    // Each side 5% out from the circuit's extent, so the square grows 10% in each direction.
    const sx = (x1 - x0 + 0.2) * 1.1;
    const sz = (z1 - z0 + 0.2) * 1.1;
    this.grass.position.set((x0 + x1) / 2, GRASS_Y, (z0 + z1) / 2);
    this.room.position.set(c.x + ROOM_TABLE_SHIFT.x, 0, c.z + ROOM_TABLE_SHIFT.z); // room centre offset from the circuit: the table sits in a corner
    // The sun: 30 m away in the direction of the daylight, so it stays put in the sky and the camera sees it when it looks that way.
    const sunDir = new THREE.Vector3(-1.2, 3.2, 1.6).normalize();
    this.sunDisc.position.copy(c).addScaledVector(sunDir, 30);
    this.sunHalo.position.copy(this.sunDisc.position);
    this.grass.scale.set(sx, sz, 1);
    // Cars that leave the track land on this square (see world in main.js and _fall in car.js).
    if (world) Object.assign(world, { cx: this.grass.position.x, cz: this.grass.position.z, hx: sx / 2, hz: sz / 2 });
    this.setBillboards(this.billboardsOn); // a new gantry follows the toggle
  }

  /**
   * Start lights: mirrors the on-screen start signals on the gantry. `mode` is 'off' | 'red' | 'green' | 'amber',
   * `n` is how many red bulbs are lit, and `lit` is the blink phase for the amber go-fast signal.
   */
  setStartLights(mode, n, lit) {
    this.startLights = { mode, n, lit };
    if (this.gate) setGateLights(this.gate, mode, n, lit);
  }

  /** Show or hide the start gantry's cartel (the sign panel). The arch stays. */
  setBillboards(on) {
    this.billboardsOn = on;
    this.props.traverse((o) => {
      if (o.userData.billboardPanel) o.visible = on;
    });
  }

  /** Haunted mode on or off: the teal smoky churchyard look, or the normal palette. */
  setHaunted(on) {
    this.haunted = on;
    this.sky.visible = on;
    this.moonDisc.visible = this.moonHalo.visible = on && !this.day;
    if (!on) {
      this.bolt.visible = false;
      this.boltT = -1;
      this.quakeT = 0;
    }
    this.setDay(this.day);
  }

  /** Register a car so its underglow, beams and LEDs follow the day/night setting. */
  registerCar(car) {
    this.cars = this.cars || [];
    this.cars.push(car);
    this._applyCars();
  }

  /** Night: underglow, beams and LEDs at full strength. Day: all car lights off. */
  _applyCars() {
    const night = !this.day;
    for (const car of this.cars || []) {
      car.lightBoost = night ? 3 : 0;
      car.mesh.traverse((o) => {
        if (o.userData.kind === 'under') o.material.opacity = night ? 1 : 0;
        if (o.userData.kind === 'beam') {
          o.visible = night;
          o.material.opacity = 0.42;
        }
      });
    }
  }

  /** Switch the whole scene between night and day (sky, fog, moon, ambient, floor tint). */
  setDay(on) {
    this.day = on;
    this._applyCars();
    const p = this.haunted ? (on ? PALETTE.hauntedDay : PALETTE.hauntedNight) : on ? PALETTE.day : PALETTE.night;
    this.moon.color.setHex(p.moon);
    this.moon.intensity = p.moonI;
    this.hemi.color.setHex(p.hemiSky);
    this.hemi.groundColor.setHex(p.hemiGround);
    this.hemi.intensity = p.hemiI;
    this.baseHemi = p.hemiI;
    if (this.moonDisc) this.moonDisc.visible = this.moonHalo.visible = this.haunted && !on;
    if (this.sunDisc) this.sunDisc.visible = this.sunHalo.visible = on && !this.haunted; // the sun: day only, not in the storm
    this.floor.material.color.setHex(p.floor);
    this.rimScale = p.rim;
    if (this.scene.background) this.scene.background.setHex(p.bg);
    if (this.scene.fog) {
      this.scene.fog.color.setHex(p.bg);
      this.scene.fog.density = p.fog;
    }
  }

  update(dt) {
    this.t += dt;
    for (const p of this.pumpkins) {
      const f = 0.5 + 0.25 * Math.sin(this.t * 6 + p.phase) + 0.1 * Math.sin(this.t * 13.7 + p.phase * 2);
      p.obj.userData.glow.material.opacity = f;
    }
    // Haunted storm: drifting clouds, and frequent storm events. Far bolts rumble late, near bolts crack at once,
    // sheet lightning glows inside the clouds, and every 16-30 s of a race a huge strike sets off an earthquake.
    this.flash = 0;
    this.quake = 0;
    if (this.haunted) {
      this.sky.material.map.offset.x = (this.sky.material.map.offset.x + dt * 0.0025) % 1;
      if (this.quakeOn) this.quakeNext -= dt;
      if (this.boltT < 0) {
        this.boltNext -= dt;
        if (this.boltNext <= 0) {
          const r = Math.random();
          let s;
          if (this.quakeOn && this.quakeNext <= 0) {
            s = { kind: 'quake', scale: 1, level: 1, thunder: 0.04, quakeAt: 0.15 };
            this.quakeNext = QUAKE_EVERY[0] + Math.random() * (QUAKE_EVERY[1] - QUAKE_EVERY[0]);
          } else if (r < 0.35) s = { kind: 'sheet', scale: 0.3, level: 0.25 + Math.random() * 0.2, thunder: 0.8 + Math.random() * 1.2 };
          else if (r < 0.65) s = { kind: 'near', scale: 1, level: 1, thunder: 0.08 + Math.random() * 0.2 };
          else s = { kind: 'far', scale: 0.8, level: 0.5 + Math.random() * 0.3, thunder: 0.5 + Math.random() * 1.0 };
          this.strike = s;
          if (s.kind !== 'sheet') this._newBolt();
          this.boltT = 0;
          this.bolt.visible = s.kind !== 'sheet';
          this.thunderAt = s.thunder;
          this.boltNext = BOLT_EVERY[0] + Math.random() * (BOLT_EVERY[1] - BOLT_EVERY[0]);
        }
      } else {
        const s = this.strike;
        this.boltT += dt;
        this.flash = boltFlash(this.boltT) * s.scale;
        this.bolt.material.opacity = this.flash;
        if (this.thunderAt > 0 && this.boltT >= this.thunderAt) {
          this.thunderAt = -1;
          this.audio?.thunder(s.level);
        }
        if (s.quakeAt > 0 && this.boltT >= s.quakeAt) {
          s.quakeAt = -1;
          this.quakeT = QUAKE_TIME;
          this.audio?.quake(1);
        }
        if (this.boltT > 2.4) {
          this.boltT = -1;
          this.bolt.visible = false;
        }
      }
      if (this.quakeT > 0) {
        this.quakeT = Math.max(0, this.quakeT - dt);
        const age = QUAKE_TIME - this.quakeT;
        this.quake = Math.min(1, age / 0.15) * Math.pow(this.quakeT / QUAKE_TIME, 0.7);
      }
      // The flash lights the scene only a little: a brief cold flicker, the night stays dark.
      const k = this.flash;
      this.sky.material.color.setRGB(0.55 + 0.45 * k, 0.6 + 0.4 * k, 0.6 + 0.4 * k);
      this.hemi.intensity = this.baseHemi + 0.9 * k;
    }
    const rs = this.rimScale ?? 1;
    this.rims[0].intensity = (0.3 + 0.08 * Math.sin(this.t * 9) + 0.04 * Math.sin(this.t * 23.1)) * rs;
    this.rims[1].intensity = this.rimBase[1] * rs;
  }

  /** Mist under the time-trial ghost. */
  decorateGhost(car) {
    const under = new THREE.Mesh(
      new THREE.PlaneGeometry(0.1, 0.13).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: underTex, color: 0xcfd8ff, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    under.position.y = 0.002;
    under.userData.decor = true;
    car.mesh.add(under);
  }
}
