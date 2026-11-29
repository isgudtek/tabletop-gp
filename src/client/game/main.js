import * as THREE from 'three';
import { context } from '@devvit/web/client';
import { createTrack, loadCircuit, CIRCUITS, figure8Points, HALF_W } from './track.js';
import { FALLBACK } from './circuit-data.js';
import { Car, CAR } from './car.js';
import { Input } from './input.js';
import { SlotAudio } from './audio.js';
import { Hud } from './hud.js';
import { Spectator, VIEW_NAMES } from './spectator.js';
import { mountDock } from './dock.js';
import { mountSignals } from './signals.js';
import { RaceController, MODE } from './race.js';
import { Sparks } from './effects.js';
import { mountResults, mountTitle, mountBoard } from './menu.js';
import { fetchProgress, fetchBoard, postFinish } from './leaderboard.js';
import { CIRCUIT_KEYS, circuitOfDay, dayKey, daysUntilFeatured } from '../../shared/game.ts';
import { Recorder, ReplayPlayer, mountReplayUi } from './replay.js';
import { AI_PROFILES, AiDriver } from './ai.js';
import { CarLocator } from './locator.js';
import { Atmosphere, decorateCar } from './atmosphere.js';
import { CockpitTV } from './cockpit.js';
import { CAR_MODELS, CAR_KEYS, GaragePreview, loadKenneyModels } from './cars.js';
import { CornerPreview } from './corner.js';
import { Monsters } from './monsters.js';
import { sampleTrack, safeRect, boxCentre, bestYaw, fitView } from './framing.js';
import { buildTvCameras, zoneOf, tvFov, TV_HOLD } from './tvcams.js';
import { installPixelHeadings } from './pixel.js';

installPixelHeadings(); // pixel headings, like the replay's R

// ---------------------------------------------------------------- world constants
const TABLE_Y = 0.75; // table-top height above the floor (m); the track sits here
const HX = 1.35; // play area half extents (x)
const HZ = 0.825; // play area half extents (z)
// cx/cz/hx/hz: the grass square on the table (set by atmos.setTrack). A car that leaves the track lands on it, not on the room floor.
const world = { tableY: TABLE_Y, hx: HX, hz: HZ, cx: 0, cz: 0 };
const _orbitPos = new THREE.Vector3();

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BASE_FOV = 70; // every view but TV uses this; TV zooms by changing the fov
const camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.03, 40);
const rig = new THREE.Group(); // camera rig: the free orbit and the spectator views move it
rig.add(camera);
scene.add(rig);
const atmos = new Atmosphere(scene);

function resetRig() {
  rig.position.set(0, 0, 0);
  rig.rotation.set(0, 0, 0);
  camera.position.set(0, 0, 0);
}
resetRig();

// ---------------------------------------------------------------- game objects
// Track detail: low (the earlier look, phones by default), medium (the current look) or high (finer bends).
const QUALITY_ORDER = ['low', 'medium', 'high'];
let trackQuality = 'high'; // HIGH is the default detail, as in CursedGP (the detail button still cycles low/medium/high)
let track = createTrack({ tableY: TABLE_Y, vmax: CAR.vmax, quality: trackQuality }); // default: Classic Figure-8

function prepareTrack(t) {
  t.group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false; // the track casts no shadow: the grass square under it does
      o.receiveShadow = true;
    }
  });
}
prepareTrack(track);
scene.add(track.group);
atmos.setTrack(track, TABLE_Y, world);

const spectator = new Spectator(rig, camera, renderer);
spectator.setTrack(track, TABLE_Y);
// A preset viewpoint takes over the camera: leave TV, CHASE or FREE first (the spectator is locked in those).
const flyToView = spectator.flyTo.bind(spectator);
let presetView = -1; // preset viewpoint shown now, or -1
spectator.flyTo = (i) => {
  if (camMode !== 'overview') setCamMode('overview', false);
  flyToView(i);
  presetView = i;
};

// Cockpit TVs: two small screens from inside the cars, switched on from the camera menu.
let cockpitOn = false;
const tvRow = document.createElement('div');
tvRow.id = 'cockpit-tvs';
Object.assign(tvRow.style, { position: 'fixed', left: '12px', bottom: '12px', zIndex: '7', display: 'none', gap: '8px', pointerEvents: 'none' });
document.body.appendChild(tvRow);
const tvPlayer = new CockpitTV('YOU', '#ff8b82', tvRow);
const tvRival = new CockpitTV('RIVAL', '#9b5cff', tvRow);
let tvAcc = 0;

const CAR_SCALE = 0.847; // 10 % bigger than before // cars at 77% of their model size (10 % bigger than 70 %); the physics still runs on the track
// Garage: the player picks a car; the AI rival takes a different one at the start of each race.
// The three glTF cars load before the cars are built (the loader is on screen meanwhile).
await loadKenneyModels(import.meta.env.BASE_URL);
let playerModel = 'formula';
let rivalModel = 'coupe';
const player = new Car(track, { lane: 0, world, model: playerModel });
player.isPlayerCar = true;
const rival = new Car(track, { lane: 1, world, model: rivalModel });
const ghost = new Car(track, { lane: 0, color: 0x9fd8ff, world, model: 'coupe' });
decorateCar(player, CAR_MODELS[playerModel].under);
decorateCar(rival, CAR_MODELS[rivalModel].under);
const garagePreview = new GaragePreview(renderer);
garagePreview.setModel(playerModel);
ghost.makeGhost();
for (const c of [player, rival, ghost]) c.mesh.scale.setScalar(CAR_SCALE);
atmos.registerCar(player);
atmos.registerCar(rival);

/** Give a car another model: keeps its place on the slot, re-decorates it and re-registers its lights. */
function swapCarModel(car, key) {
  if (car.model === key) return;
  const old = car.setModel(key);
  scene.remove(old);
  scene.add(car.mesh);
  car.mesh.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  decorateCar(car, CAR_MODELS[key].under);
  atmos.registerCar(car);
}

/** Random rival car, never the same model as the player's. */
function pickRivalModel() {
  const others = CAR_KEYS.filter((k) => k !== playerModel);
  return others[Math.floor(Math.random() * others.length)];
}
atmos.decorateGhost(ghost);
const cars = [player, rival];
for (const c of cars) c.mesh.traverse((o) => { if (o.isMesh) o.castShadow = true; });
scene.add(player.mesh, rival.mesh, ghost.mesh);
ghost.mesh.visible = false;

const hud = new Hud();
hud.showOverlay();
hud.canvas.style.display = 'none'; // the title screen comes first

const audio = new SlotAudio();
try {
  if (localStorage.getItem('tgp-muted') === '1') audio.setMuted(true); // the sound setting from the splash
} catch {
  // storage blocked: sound starts on
}
const locator = new CarLocator(scene); // the yellow "this is your car" arrow
let locateManual = false; // asked for with I or the locate button: shown even in the chase view
let lastRaceState = '';
atmos.audio = audio; // the haunted storm rolls thunder after each lightning bolt
// Earthquake shake strength: much gentler for players who ask the system for reduced motion.
const QUAKE_MOTION = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;
const input = new Input();
const sparks = new Sparks(scene);
const hazards = new Monsters(scene, audio, sparks, TABLE_Y); // Haunted Mode monsters

// ---------------------------------------------------------------- circuit tiles (drawn for the title screen)
const TILE_PX = 128;
let activeIndex = 0; // circuit currently on the table
let pendingIndex = -1; // circuit being fetched/built
let loadToken = 0;
const trackScale = 1.5; // every circuit at 150 % of its base size (the old SIZE control was for debugging); cars are never scaled

/** Draw one tile at `size` px with its top-left corner at (ox, oy): the circuit outline plus its label. */
function drawTile(g, def, state, size = TILE_PX, ox = 0, oy = 0) {
  const pad = Math.round(size * 0.22);
  const area = size - pad;
  g.save();
  g.translate(ox, oy);
  g.fillStyle = state === 'active' ? '#16351f' : state === 'pending' ? '#4a3408' : state === 'locked' ? '#07080b' : '#0a0d12';
  g.fillRect(0, 0, size, size);
  let pts;
  if (!def.id) {
    pts = figure8Points(TABLE_Y).map((p) => [p.x, p.z]);
  } else {
    const c = FALLBACK[def.id];
    const k = Math.cos((c.reduce((sum, p) => sum + p[1], 0) / c.length) * (Math.PI / 180));
    pts = c.map((p) => [p[0] * k, -p[1]]);
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const sc = area / Math.max(x1 - x0, y1 - y0);
  const ox2 = (size - (x1 - x0) * sc) / 2;
  const oy2 = size * 0.03 + (area - (y1 - y0) * sc) / 2;
  g.beginPath();
  pts.forEach(([x, y], i) => {
    const px = ox2 + (x - x0) * sc;
    const py = oy2 + (y - y0) * sc;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  });
  g.closePath();
  g.strokeStyle = state === 'active' ? '#58d68d' : state === 'locked' ? '#3a3f4a' : '#d7dee8';
  g.lineWidth = Math.max(1.5, size * 0.023);
  g.lineJoin = 'round';
  g.stroke();
  g.fillStyle = '#e8edf3';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let fontPx = Math.max(9, Math.round(size * 0.11));
  g.font = `700 ${fontPx}px monospace`;
  while (fontPx > 7 && g.measureText(def.label).width > size - 2) {
    fontPx -= 1;
    g.font = `700 ${fontPx}px monospace`;
  }
  g.fillText(def.label, size / 2, size - pad * 0.43);
  g.restore();
}


// ---------------------------------------------------------------- camera framing
// The track is fitted into the part of the screen the UI leaves free (the safe area): turned so it is as big as
// the screen shape allows, seen from a steep 3/4 view, and centred with a view offset. See framing.js.
const home = {
  center: new THREE.Vector3(0, TABLE_Y, 0), // look target: the middle of the track
  pos: new THREE.Vector3(), // fitted camera position
  dist: 3,
  yaw: 0,
  offX: 0,
  offY: 0,
  safe: null,
  fitBase: null, // inputs of the last fit, reused by the title sway
};
const look = new THREE.Vector3(0, TABLE_Y, 0); // current look target
let tween = null; // { from, fromLook, to, toLook, t, dur } camera move
let camMode = 'overview'; // 'overview' (fitted) | 'tv' (trackside cameras) | 'chase' (behind your car) | 'free' (orbit by hand)
// TV: fixed cameras along the track; the one covering your car pans and zooms to it, then cuts to the next.
const tv = { cams: [], cur: -1, held: 0, look: new THREE.Vector3(), fov: BASE_FOV };
// Compact race chrome (top HUD band, bottom buttons, thumb gauge) on phones in either orientation.
const compactQ = window.matchMedia('(max-width: 760px), (max-height: 500px)');
const SWAY = 0.21; // rad (12 degrees): the title screen sways gently around the fitted view
let swayT = 0;
const off = { x: 0, y: 0, tx: 0, ty: 0 }; // view offset now and its target (px)

const DECK_HALF = HALF_W + 0.01; // half the deck width plus a little, so the fit includes the whole track surface
/** Screen rects of the UI that must not cover the track in the current phase. */
function obstacleRects() {
  const els = [hud.canvas, document.getElementById('trigger'), document.getElementById('camflip'), document.getElementById('locate'), document.getElementById('dock'), document.getElementById('cockpit-tvs'),
    title.el.querySelector('.card'), document.getElementById('board')];
  const out = [];
  for (const el of els) {
    if (!el || !el.isConnected) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    let hidden = false;
    for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).display === 'none') hidden = true;
    if (!hidden) out.push({ x: r.left, y: r.top, w: r.width, h: r.height, id: el.id || el.className });
  }
  return out;
}
function safeArea() {
  return safeRect(window.innerWidth, window.innerHeight, obstacleRects());
}

/** Fit the current track into the current safe area: picks the yaw, distance and view offset. */
function fitFrame() {
  const pts = sampleTrack(track.curve, DECK_HALF, 96);
  const safe = safeArea();
  const base = { pts, target: boxCentre(pts), fov: BASE_FOV, viewW: window.innerWidth, viewH: window.innerHeight, safe };
  const best = bestYaw(base, track.curve.getPointAt(0));
  home.center.copy(base.target);
  home.yaw = best.yaw;
  home.pos.copy(best.f.pos);
  home.dist = best.f.dist;
  home.offX = best.f.offX;
  home.offY = best.f.offY;
  home.safe = safe;
  home.fitBase = base;
  tv.cams = buildTvCameras(track, TABLE_Y, trackScale, home.center); // the broadcast cameras follow the track
  hazards.clearSightlines(track, tv.cams); // no haunted tree stands in front of a TV camera
  tv.cur = -1;
}

/** Fitted pose at a yaw away from the fitted one (the title sway). */
function swayFit(dYaw) {
  return fitView({ ...home.fitBase, yaw: home.yaw + dYaw });
}

/** Refit, and move the overview camera to the new fit (gliding unless `snap`). */
let refitCount = 0;
function refit(snap = false) {
  refitCount++;
  fitFrame();
  layoutSig = layoutSignature();
  if (phase === 'race' && camMode === 'overview' && !replay.active && !spectator.moving && !spectator.zoomed) {
    tweenTo(home.pos, home.center, snap ? 0 : 0.5);
  } else if (phase === 'menu' && tween) {
    // A glide to the title view is under way (e.g. after ESC) and the track changed: aim it at the new fit.
    tween.to.copy(swayFit(SWAY * Math.sin(swayT)).pos);
    tween.toLook.copy(home.center);
  }
}

/** Changes in screen size, phase, circuit or visible UI change the safe area: they trigger a refit. */
let layoutSig = '';
let sigAcc = 0;
function layoutSignature() {
  const r = obstacleRects().map((o) => `${o.id}:${Math.round(o.x / 4)},${Math.round(o.y / 4)},${Math.round(o.w / 4)},${Math.round(o.h / 4)}`);
  return [window.innerWidth, window.innerHeight, phase, activeIndex, trackScale, r.join('|')].join(';');
}

/** View offset target for the current camera mode. The replay is full screen with no offset. */
function offsetTarget(swayOff) {
  if (replay.active) return [0, 0];
  if (swayOff) return swayOff;
  if ((camMode === 'chase' || camMode === 'tv') && home.safe) {
    // Chase: centre the picture on the safe area so the car is never under the HUD.
    return [window.innerWidth / 2 - (home.safe.x + home.safe.w / 2), window.innerHeight / 2 - (home.safe.y + home.safe.h / 2)];
  }
  return [home.offX, home.offY];
}

function applyOffset(dt, snap = false) {
  const k = snap ? 1 : 1 - Math.exp(-10 * dt);
  off.x += (off.tx - off.x) * k;
  off.y += (off.ty - off.y) * k;
  if (Math.abs(off.tx - off.x) < 0.5) off.x = off.tx;
  if (Math.abs(off.ty - off.y) < 0.5) off.y = off.ty;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const v = camera.view;
  if (!off.x && !off.y) {
    if (v && v.enabled) camera.clearViewOffset();
  } else if (!v || !v.enabled || v.offsetX !== off.x || v.offsetY !== off.y || v.fullWidth !== W || v.fullHeight !== H) {
    camera.setViewOffset(W, H, off.x, off.y, W, H);
  }
}

// Chase camera: behind and above your own car, smoothed, looking ahead along the track.
const CHASE_BACK = 0.32;
const CHASE_UP = 0.16;
const CHASE_AHEAD = 0.3;
const chase = { eye: new THREE.Vector3(), look: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1), init: false };
const _cf = new THREE.Vector3();
const _ce = new THREE.Vector3();
const _cl = new THREE.Vector3();
function chaseStep(dt) {
  const car = player;
  if (car.state === 'running') track.tangentAt(car.u, _cf);
  else _cf.copy(chase.fwd);
  _cf.y = 0;
  if (_cf.lengthSq() < 1e-8) _cf.copy(chase.fwd);
  _cf.normalize();
  if (!chase.init) {
    chase.fwd.copy(_cf);
    chase.eye.copy(rig.position);
    chase.look.copy(look);
    chase.init = true;
  }
  chase.fwd.lerp(_cf, 1 - Math.exp(-6 * dt)).normalize();
  _ce.copy(car.position).addScaledVector(chase.fwd, -CHASE_BACK);
  _ce.y += CHASE_UP;
  _cl.copy(car.position).addScaledVector(chase.fwd, CHASE_AHEAD);
  chase.eye.lerp(_ce, 1 - Math.exp(-10 * dt));
  chase.look.lerp(_cl, 1 - Math.exp(-14 * dt));
  applyPose(chase.eye, chase.look);
}

const TV_FRAME = 0.62; // m of track around the car that a TV shot frames (scaled with the track): a tight, telephoto shot
const _tvAim = new THREE.Vector3();
function setFov(f) {
  if (Math.abs(camera.fov - f) < 0.01) return;
  camera.fov = f;
  camera.updateProjectionMatrix();
}
function tvStep(dt) {
  if (!tv.cams.length) return;
  const car = player;
  const u = car.state === 'running' ? car.u : track.nearestU(car.position, car.lane).u;
  const want = zoneOf(tv.cams, u);
  tv.held += dt;
  let cut = false;
  if (tv.cur < 0 || (want !== tv.cur && tv.held >= TV_HOLD)) {
    cut = tv.cur !== want;
    tv.cur = want;
    tv.held = 0;
  }
  const cam = tv.cams[tv.cur];
  // Aim a little ahead of the car, as a camera operator leads a moving subject.
  _tvAim.copy(car.position);
  if (car.state === 'running') {
    track.tangentAt(car.u, _cf);
    _tvAim.addScaledVector(_cf, Math.min(0.12, car.speed * 0.08));
  }
  const dist = cam.pos.distanceTo(_tvAim);
  const fov = tvFov(dist, TV_FRAME); // the shot frames the car, and cars are never scaled
  if (cut) {
    tv.look.copy(_tvAim);
    tv.fov = fov;
  } else {
    tv.look.lerp(_tvAim, 1 - Math.exp(-9 * dt));
    tv.fov += (fov - tv.fov) * (1 - Math.exp(-4 * dt));
  }
  setFov(tv.fov);
  applyPose(cam.pos, tv.look);
}

/** OVERVIEW, TV, CHASE or FREE. Leaving the others glides back to the fitted view unless `glide` is false. */
function setCamMode(mode, glide = true) {
  const prev = camMode;
  camMode = mode;
  if (mode !== 'tv') setFov(BASE_FOV);
  else {
    tween = null;
    tv.cur = -1;
  }
  view.free = mode === 'free';
  spectator.setLocked(mode !== 'overview');
  presetView = -1;
  dock.refresh();
  if (mode === 'free') {
    if (prev === 'free') return;
    tween = null;
    view.target.copy(look);
    const d = rig.position.clone().sub(view.target);
    view.dist = Math.max(d.length(), 0.01);
    view.yaw = Math.atan2(d.x, d.z);
    view.pitch = Math.min(TILT_MAX, Math.max(TILT_MIN, Math.asin(Math.min(1, d.y / view.dist))));
  } else if (mode === 'chase') {
    tween = null;
    chase.init = false;
  } else if (glide && prev !== 'overview') {
    view.target.copy(home.center);
    tweenTo(home.pos, home.center, 0.6);
  }
}
const CAM_ORDER = ['overview', 'chase', 'tv']; // in-game views: OVERVIEW, FOLLOW (chase) and TV only
const cycleCam = () => setCamMode(CAM_ORDER[(CAM_ORDER.indexOf(camMode) + 1) % CAM_ORDER.length]);

function applyPose(pos, target) {
  rig.position.copy(pos);
  camera.position.set(0, 0, 0);
  rig.updateMatrixWorld(true);
  look.copy(target);
  camera.lookAt(target);
}

/** Smooth camera move. */
function tweenTo(pos, target, dur) {
  if (dur <= 0) {
    tween = null;
    applyPose(pos, target);
    return;
  }
  tween = { from: rig.position.clone(), fromLook: look.clone(), to: pos.clone(), toLook: target.clone(), t: 0, dur };
}

const smooth = (t) => t * t * (3 - 2 * t);
function updateCameraTween(dt) {
  if (!tween) return;
  tween.t = Math.min(1, tween.t + dt / tween.dur);
  const e = smooth(tween.t);
  rig.position.lerpVectors(tween.from, tween.to, e);
  look.lerpVectors(tween.fromLook, tween.toLook, e);
  rig.updateMatrixWorld(true);
  camera.lookAt(look);
  if (tween.t >= 1) tween = null;
}

// ---------------------------------------------------------------- race: controller and menus
let phase = 'menu'; // 'menu' (title screen and orbit) | 'race'

/** Put a car on the player's choice. Guarded while a race is on, like the old garage buttons. */
function selectCarNow(key) {
  if (race.busy) return;
  playerModel = key;
  swapCarModel(player, key);
  garagePreview.setModel(key);
  refreshMenus();
}

const title = mountTitle(
  {
    selectCar: (key) => selectCarNow(key),
    // Arrows in the garage: step through the cars, wrapping round.
    cycleCar: (d) => {
      const i = CAR_KEYS.indexOf(playerModel);
      selectCarNow(CAR_KEYS[(i + d + CAR_KEYS.length) % CAR_KEYS.length] ?? playerModel);
    },
    // Every circuit can be browsed and previewed; a locked one shows a padlock and cannot be raced.
    prev: () => stepRail(-1),
    next: () => stepRail(1),
    pick: (i) => ((server.picked = true), selectCircuit(i)),
    setRival: (k) => race.setRival(k),
    setLaps: (n) => race.setLaps(n),
    start: () => beginRace(),
    toggleSound: () => toggleSound(),
    cycleQuality: () => {
      trackQuality = QUALITY_ORDER[(QUALITY_ORDER.indexOf(trackQuality) + 1) % QUALITY_ORDER.length];
      selectCircuit(activeIndex, { keepPreview: true }); // rebuilds the same circuit at the new detail; the preview keeps lapping
      refreshMenus();
    },
    /** SOLO (time trial) or VS AI. */
    setPlay: (m) => {
      race.setMode(m === 'solo' ? MODE.TT : MODE.VS);
      refreshMenus();
    },
    toggleDay: () => toggleDay(),
    toggleHaunted: () => {
      race.setHaunted(!race.haunted);
      refreshMenus();
    },
  },
  (canvas, index, state = 'idle') => drawTile(canvas.getContext('2d'), CIRCUITS[index], state, canvas.width),
  CIRCUITS,
  { models: CAR_KEYS.map((k) => ({ key: k, name: CAR_MODELS[k].name, stats: CAR_MODELS[k].stats })), canvas: garagePreview.canvas },
);

// ---------------------------------------------------------------- track of the day and the leaderboard
// The server (src/server/routes/api.ts) gives every player the same track of the day, and says which circuits are open
// today: Figure-8 and that track. Racing on the day stores the track for the player. Other tracks are locked and open
// again only when the calendar cycles back to them.
if (CIRCUITS.length !== CIRCUIT_KEYS.length || CIRCUITS.some((c, i) => c.key !== CIRCUIT_KEYS[i])) {
  console.error('CIRCUITS (track.js) and CIRCUIT_KEYS (shared/game.ts) are out of step: unlocks will be wrong.');
}
const server = { status: 'loading', profile: null, boards: new Map(), boardAt: new Map(), finishNote: [], scope: 'daily', picked: false };
/** A fastest-lap post opens its circuit for the player who taps CHALLENGE IT! (no locked message). */
const challengeKey = (() => {
  const pd = context?.postData;
  return pd?.kind === 'record' && typeof pd.circuit === 'string' && CIRCUIT_KEYS.includes(pd.circuit) ? pd.circuit : null;
})();
const boardId = (circuitKey, scope = server.scope) => `${scope}:${circuitKey}`;
/** Keys of the circuits open now. Offline (no Devvit server) everything is open; before the server answers, Figure-8. */
const openKeys = () => {
  const open = server.status === 'offline' ? new Set(CIRCUITS.map((c) => c.key)) : new Set(server.profile?.open ?? ['figure8']);
  if (challengeKey) open.add(challengeKey);
  return open;
};
const openCount = () => openKeys().size;
const isOpen = (i) => i >= 0 && i < CIRCUITS.length && openKeys().has(CIRCUITS[i].key);
const playedToday = () => !!server.profile && server.profile.earnedToday;
const todayName = () => CIRCUITS.find((c) => c.key === server.profile?.todayCircuit)?.name ?? '';
/** When locked circuit `i` comes round again. */
function lockText(i) {
  if (server.status === 'loading') return 'Loading...';
  const d = server.profile ? daysUntilFeatured(CIRCUITS[i].key, server.profile.today) : null;
  if (d == null) return 'Opens on its own day';
  return d === 1 ? 'Opens tomorrow' : `Opens in ${d} days`;
}

// Big padlock over a locked circuit on the title screen, centred on the part of the screen the track fills.
const lockEl = document.createElement('div');
lockEl.id = 'lock-overlay';
lockEl.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="12" y="28" width="40" height="30" rx="6" fill="#ffd400"/>
  <path d="M20 28v-8a12 12 0 0 1 24 0v8" fill="none" stroke="#ffd400" stroke-width="6" stroke-linecap="round"/>
  <circle cx="32" cy="41" r="4.5" fill="#1a1405"/><rect x="30" y="43" width="4" height="8" rx="2" fill="#1a1405"/></svg>
  <b>LOCKED</b><span></span>`;
// Tip over the track while the preview runs: same look as the lock, text rotates every few seconds.
const TIPS = [
  () => (compactQ.matches ? 'Tap the camera icon to switch camera' : 'Press C to switch camera'),
  () => 'Come back every day for new circuits',
  () => 'Visit the garage to change your car',
  () => 'Use X to change lane',
];
const tipEl = document.createElement('div');
tipEl.id = 'tip-overlay';
tipEl.innerHTML = '<b>TIP</b><span></span>';
let tipIndex = 0;
let tipTimer = 0;
function tipStep() {
  tipIndex = (tipIndex + 1) % TIPS.length;
  tipEl.querySelector('span').textContent = TIPS[tipIndex]();
}
const lockCss = document.createElement('style');
lockCss.textContent = `
#lock-overlay, #tip-overlay { position: fixed; z-index: 11; display: none; flex-direction: column; align-items: center; gap: 6px; pointer-events: none;
  transform: translate(-50%, -50%); padding: 18px 26px; border-radius: 18px; background: transparent;
  border: 3px solid #ffd400; box-shadow: 0 0 24px rgba(255,212,0,0.35); text-align: center; }
#tip-overlay { max-width: 80vw; border: none; box-shadow: none; animation: tip-blink 1s steps(1, end) infinite; }
@keyframes tip-blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { #tip-overlay { animation: none; } }
#lock-overlay svg { width: clamp(64px, 14vmin, 120px); height: auto; filter: drop-shadow(0 0 12px rgba(255,212,0,0.45)); }
#lock-overlay b, #tip-overlay b { font: 400 clamp(16px, 3.4vmin, 26px) 'GP Pixel', monospace; color: #ffd400; letter-spacing: .08em; text-shadow: 0 2px 6px #000, 0 0 3px #000; }
#lock-overlay span, #tip-overlay span { font: 700 clamp(11px, 2vmin, 14px) monospace; color: #fff; max-width: 60vw; text-shadow: 0 1px 4px #000, 0 0 3px #000; }`;
document.head.appendChild(lockCss);
document.body.appendChild(lockEl);
document.body.appendChild(tipEl);
function updateLock() {
  previewCamBtn.style.display = narrow.matches && phase === 'menu' && previewOn && title.el.classList.contains('menu-closed') ? 'grid' : 'none';
  const locked = phase === 'menu' && !isOpen(activeIndex) && pendingIndex < 0;
  const tipping = phase === 'menu' && previewOn && isOpen(activeIndex) && pendingIndex < 0;
  lockEl.style.display = locked ? 'flex' : 'none';
  tipEl.style.display = tipping ? 'flex' : 'none';
  if (tipping && !tipTimer) {
    tipEl.querySelector('span').textContent = TIPS[tipIndex]();
    tipTimer = setInterval(tipStep, 4000);
  } else if (!tipping && tipTimer) {
    clearInterval(tipTimer);
    tipTimer = 0;
  }
  const intro = narrow.matches && phase === 'menu' && !locked && !tipping && pendingIndex < 0;
  introLogo.style.display = intro ? 'block' : 'none';
  if (intro) {
    const sf = home.safe ?? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    introLogo.style.left = `${Math.round(sf.x + sf.w / 2)}px`;
    introLogo.style.top = `${Math.round(sf.y + sf.h / 2)}px`;
  }
  if (!locked && !tipping) return;
  const el = locked ? lockEl : tipEl;
  const safe = home.safe ?? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  el.style.left = `${Math.round(safe.x + safe.w / 2)}px`;
  el.style.top = `${Math.round(safe.y + safe.h / 2)}px`;
  if (locked) lockEl.querySelector('span').textContent = lockText(activeIndex);
}

function unlockMessage() {
  if (server.status === 'offline') return 'Offline: every circuit is open.';
  if (server.status === 'loading') return 'Loading your progress...';
  const p = server.profile;
  if (!p.username) return `Today's track is ${todayName()}. Log in to Reddit to save your time.`;
  return playedToday() ? `Today's track ${todayName()} is unlocked. Come back tomorrow.` : `Race ${todayName()} today to unlock it.`;
}

// Phones: the leaderboard opens from a BEST LAPS button in a popup, so the title card never scrolls.
const boardPop = document.createElement('div');
boardPop.id = 'board-pop';
document.body.appendChild(boardPop);
boardPop.addEventListener('click', (e) => {
  if (e.target === boardPop) boardPop.classList.remove('on');
});
const boardOpen = document.createElement('button');
boardOpen.id = 'board-open';
boardOpen.type = 'button';
boardOpen.tabIndex = -1;
boardOpen.textContent = 'LEADERBOARD';
boardOpen.setAttribute('aria-label', 'Leaderboard');
boardOpen.addEventListener('click', () => boardPop.classList.add('on'));

const board = mountBoard((scope) => {
  server.scope = scope;
  loadBoard();
});
// Phones: the leaderboard sits inside the title card, under START. Wider screens: it floats on the right.
const narrow = window.matchMedia('(max-width: 760px)');
const dockBoard = () => (narrow.matches ? board.dock(boardPop, null) : board.dock(null, title.el));
dockBoard();
narrow.addEventListener('change', dockBoard);

// Phones: the title card starts hidden under a "CLICK TO PLAY" bar, so the track preview fills the screen. "HIDE"
// puts it away again. Desktop keeps the card open all the time (the menu-closed style only applies on phones).
let menuOpen = false;
const menuPeek = document.createElement('button');
menuPeek.id = 'menu-peek';
menuPeek.type = 'button';
menuPeek.textContent = 'CLICK ANYWHERE TO PLAY';
menuPeek.addEventListener('click', () => {
  menuOpen = true;
  applyMenu();
});
document.body.appendChild(menuPeek);
const menuHide = document.createElement('button');
menuHide.id = 'menu-hide';
menuHide.type = 'button';
menuHide.textContent = 'HIDE';
menuHide.addEventListener('click', () => {
  menuOpen = false;
  applyMenu();
});
title.el.querySelector('.card').appendChild(menuHide);
function applyMenu() {
  const closed = narrow.matches && !menuOpen;
  title.el.classList.toggle('menu-closed', closed);
  menuPeek.style.display = closed && phase === 'menu' ? 'flex' : 'none';
}
narrow.addEventListener('change', applyMenu);
applyMenu();

// Phones, title screen: Esc, or a tap outside the card, collapses the menu back to the full preview, as at the start.
// Taps on the card, the buttons and the popups do not collapse it.
const collapseMenu = () => {
  if (!narrow.matches || !menuOpen || phase !== 'menu') return;
  menuOpen = false;
  applyMenu();
};
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') collapseMenu();
});
window.addEventListener('pointerdown', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (title.el.querySelector('.card')?.contains(t)) return;
  if (t.closest('#chrome-foot, #board-open, #board-pop, #preview-cam, #menu-peek, #menu-hide')) return;
  collapseMenu();
});

// SOUND (left) and BEST LAPS (right) live on the title screen, outside the card, so they stay put when the card slides
// away. Phones put them in the title layer; desktop keeps them in the card.
const chromeFoot = title.el.querySelector('.foot');
chromeFoot.id = 'chrome-foot';
function placeChromeButtons() {
  const host = narrow.matches ? title.el : title.el.querySelector('.card');
  host.appendChild(chromeFoot);
  host.appendChild(boardOpen);
}
narrow.addEventListener('change', placeChromeButtons);
placeChromeButtons();

// Phones: a round camera button in the preview, bottom centre. Same as the C key: it steps through the preview cameras.
const previewCamBtn = document.createElement('button');
previewCamBtn.id = 'preview-cam';
previewCamBtn.type = 'button';
previewCamBtn.tabIndex = -1;
previewCamBtn.setAttribute('aria-label', 'Switch camera');
previewCamBtn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
previewCamBtn.addEventListener('click', () => cyclePreviewCam());
title.el.appendChild(previewCamBtn);

// The logo in the middle of the preview, where the tips blink, whenever no tip or lock is showing (phones only).
const introLogo = document.createElement('img');
introLogo.id = 'intro-logo';
introLogo.src = 'logo.webp';
introLogo.alt = 'TABLETOP GP';
document.body.appendChild(introLogo);

// GAS: a round pad under the throttle gauge (race only, phones). Holding it is full throttle, like holding Shift.
const gasPad = document.createElement('div');
gasPad.id = 'gas-pad';
gasPad.textContent = 'GAS';
gasPad.setAttribute('role', 'button');
gasPad.setAttribute('aria-label', 'Throttle: press and slide up');
document.body.appendChild(gasPad);
let gasPointer = -1;
gasPad.addEventListener('pointerdown', (e) => {
  if (phase !== 'race') return;
  gasPointer = e.pointerId;
  gasPad.setPointerCapture(e.pointerId);
  input.setPointerHeld(true, gasLimit); // like holding Shift: full throttle, or the limiter's cap
  e.preventDefault();
});
const gasEnd = (e) => {
  if (e.pointerId !== gasPointer) return;
  gasPointer = -1;
  input.setPointerHeld(false);
};
gasPad.addEventListener('pointerup', gasEnd);
gasPad.addEventListener('pointercancel', gasEnd);

function renderBoard() {
  const p = server.profile;
  board.render({
    status: server.status,
    username: p?.username ?? null,
    unlocked: openCount(),
    total: CIRCUITS.length,
    nextUnlock: server.status !== 'ready' ? '' : playedToday() ? 'UNLOCKED' : 'OPEN',
    message: unlockMessage(),
    circuit: CIRCUITS[activeIndex].name,
    scope: server.scope,
    today: p?.today ?? '',
    board: server.boards.get(boardId(CIRCUITS[activeIndex].key)) ?? null,
  });
}

const BOARD_FRESH_MS = 30_000;
/** Load the board (today's or all-time) of the circuit on the table (cached for a short while). */
async function loadBoard(force = false) {
  if (server.status !== 'ready') return;
  const circuit = CIRCUITS[activeIndex].key;
  const scope = server.scope;
  const id = boardId(circuit, scope);
  if (!force && Date.now() - (server.boardAt.get(id) ?? 0) < BOARD_FRESH_MS) return renderBoard();
  server.boardAt.set(id, Date.now());
  renderBoard();
  try {
    server.boards.set(id, await fetchBoard(circuit, scope));
  } catch (err) {
    server.boardAt.delete(id);
    console.warn('leaderboard:', err.message);
  }
  if (CIRCUITS[activeIndex].key === circuit && server.scope === scope) renderBoard();
}

/** Index of today's track of the day in CIRCUITS, or -1 before the server answers. */
const todayIndex = () => CIRCUITS.findIndex((c) => c.key === server.profile?.todayCircuit);

/**
 * The rail the arrows and the chooser follow, as CIRCUITS indexes:
 * slot 0 is the Classic Figure-8 always; then today's track (the default), tomorrow's, and the days after that in
 * calendar order, wrapping round. So the previous slot from today is Figure-8, and the next is tomorrow's track.
 */
function railOrder() {
  const today = server.profile?.today ?? dayKey(new Date());
  const rail = [0];
  for (let k = 0; k < 40; k++) {
    const i = CIRCUITS.findIndex((c) => c.key === circuitOfDay(today, k));
    if (i >= 0) rail.push(i);
  }
  return rail;
}
/** Move along the rail (-1 previous, +1 next) from the circuit on the table. */
function stepRail(dir) {
  const rail = railOrder();
  const pos = rail.indexOf(activeIndex);
  const at = pos < 0 ? 0 : pos;
  server.picked = true;
  selectCircuit(rail[(at + dir + rail.length) % rail.length]);
}

async function loadProgress() {
  try {
    server.profile = await fetchProgress();
    server.status = 'ready';
    // Start on today's track, unless the player has already chosen one.
    const t = challengeKey ? CIRCUITS.findIndex((c) => c.key === challengeKey) : todayIndex();
    if (!server.picked && t >= 0 && t !== activeIndex) selectCircuit(t);
  } catch (err) {
    console.warn('progress: offline,', err.message);
    server.status = 'offline';
  }
  refreshMenus();
  loadBoard(true);
}

/** A race ended: record the day and the best clean lap. The answer fills the results card when it arrives. */
async function submitFinish(result) {
  server.finishNote = [];
  if (server.status !== 'ready' || !server.profile?.username) return;
  const circuit = CIRCUITS[activeIndex];
  try {
    const r = await postFinish({
      circuit: circuit.key,
      laps: result.laps,
      bestLapMs: result.playerAnyBest == null ? null : Math.round(result.playerAnyBest * 1000),
      totalMs: Math.round(result.total * 1000),
    });
    server.profile = r.progress;
    for (const b of [r.daily, r.allTime]) {
      server.boards.set(boardId(circuit.key, b.scope), b);
      server.boardAt.set(boardId(circuit.key, b.scope), Date.now());
    }
    const lines = [];
    if (result.playerAnyBest == null) lines.push('No lap finished this time.');
    else {
      if (r.daily.me) lines.push(`${r.dailyBest ? 'New best today!' : 'Your best today:'} #${r.daily.me.rank} on today's board`);
      if (r.allTime.me) lines.push(`${r.personalBest ? 'New personal best!' : 'Your all-time best:'} #${r.allTime.me.rank} on the all-time board`);
    }
    if (r.unlockedCircuit) {
      const name = CIRCUITS.find((c) => c.key === r.unlockedCircuit)?.name ?? r.unlockedCircuit;
      lines.push(`NEW CIRCUIT UNLOCKED: ${name}`);
      toast(`Unlocked: ${name}`);
    }
    server.finishNote = lines;
    deskResults.setNote(lines);
  } catch (err) {
    server.finishNote = [`Time not saved: ${err.message}`];
    deskResults.setNote(server.finishNote);
  }
  refreshMenus();
}
loadProgress();

// Free view: the camera orbits the track (right-drag) and zooms (wheel). The track and cars stay put.
const view = { free: false, yaw: 0, pitch: 0.6, dist: 1, dragging: false, pan: false, lastX: 0, lastY: 0, target: new THREE.Vector3() };
const TILT_MIN = 0.02; // near straight down
const TILT_MAX = 1.5; // near the horizon
// Start lights and the chequered flag, on top of the screen.
const signals = mountSignals();
// Race dock: instructions, cameras, sound. Three round buttons in the bottom-right corner.
const dock = mountDock({
  items: [
    { id: 'overview', short: 'ALL', label: 'OVERVIEW', act: () => setCamMode('overview'), isOn: () => camMode === 'overview' && presetView < 0 },
    { id: 'tv', short: 'TV', label: 'TV CAMERAS', act: () => setCamMode('tv'), isOn: () => camMode === 'tv' },
    { id: 'chase', short: 'CH', label: 'CHASE', act: () => setCamMode('chase'), isOn: () => camMode === 'chase' },
    { id: 'free', short: 'FR', label: 'FREE', act: () => setCamMode('free'), isOn: () => camMode === 'free' },
    { sep: true },
    ...VIEW_NAMES.map((name, i) => ({ id: `view${i}`, short: ['BE', 'FL', 'HP', 'BR'][i], label: name, act: () => spectator.flyTo(i), isOn: () => presetView === i })),
    { sep: true },
    { id: 'cockpit', short: 'PiP', label: 'COCKPIT TV', act: () => (cockpitOn = !cockpitOn), isOn: () => cockpitOn },
  ],
  toggleSound: () => toggleSound(),
  isMuted: () => audio.muted,
  exit: () => enterMenu(),
});
const deskResults = mountResults({
  again: () => startRace(),
  exit: () => enterMenu(),
});

let sessionBest = null; // fastest lap of this run (drives the NEW BEST LAP banner)
const race = new RaceController({
  player,
  rival,
  ghost,
  track,
  hazards,
  onChange: () => refreshMenus(),
  onBeep: () => audio.beep(880, 0.12, 0.35),
  onGo: () => audio.beep(1320, 0.45, 0.4),
  onDerail: (who, car) => {
    audio.impact(0.6);
    sparks.emit(car.position, 14, 1);
  },
  onLapDone: (who, t) => {
    if (previewOn) return; // the title preview laps in silence
    audio.chime();
    recorder.mark(who === 'player' ? 0 : 1);
    if (who === 'player' && t > 1 && (sessionBest === null || t < sessionBest)) {
      sessionBest = t;
      showBestFlash(t);
      if (race.laps === Infinity) submitQuali(t);
    }
  },
  onFinish: (result) => finishRace(result, result.winner === 'rival' ? 1 : 0),
});

race.driver.hazards = hazards; // the AI reads the Haunted zones
race.setMode(MODE.TT); // SOLO with QUALI (no lap limit) is the default
race.setLaps(0);
hazards.setTrack(track);

// ---------------------------------------------------------------- replay
const recorder = new Recorder();
const replay = new ReplayPlayer(camera);
const replayUi = mountReplayUi(() => stopReplay(true));
let replayWait = 0; // seconds of braking after the line before the replay starts
let pendingResult = null; // { result, winnerIndex } shown after the replay

/** A small message that fades out (a newly unlocked circuit). */
const bestFlashEl = document.createElement('div');
bestFlashEl.id = 'best-flash';
document.body.appendChild(bestFlashEl);
let bestFlashTimer = 0;
/** A new best lap of this run: a flashing banner for a few seconds. */
function showBestFlash(t) {
  const mm = Math.floor(t / 60);
  const ss = (t % 60).toFixed(3).padStart(6, '0');
  bestFlashEl.textContent = `NEW BEST LAP  ${mm}:${ss}`;
  bestFlashEl.style.display = 'block';
  clearTimeout(bestFlashTimer);
  bestFlashTimer = setTimeout(() => (bestFlashEl.style.display = 'none'), 2600);
}
/** QUALI: each new best lap goes to the leaderboard as a one-lap result. */
function submitQuali(t) {
  const circuit = CIRCUITS[activeIndex];
  if (!circuit || server.status !== 'ready' || !server.profile?.username) return;
  const ms = Math.round(t * 1000);
  postFinish({ circuit: circuit.key, laps: 1, bestLapMs: ms, totalMs: ms })
    .then((r) => {
      for (const b of [r.daily, r.allTime]) {
        server.boards.set(boardId(circuit.key, b.scope), b);
        server.boardAt.set(boardId(circuit.key, b.scope), Date.now());
      }
      server.profile = r.progress;
      refreshMenus();
    })
    .catch((err) => console.warn('quali lap not saved:', err.message));
}
const toastEl = document.createElement('div');
Object.assign(toastEl.style, {
  position: 'fixed', left: '50%', top: '18px', transform: 'translate(-50%, -12px)', zIndex: '40', opacity: '0',
  padding: '10px 16px', borderRadius: '10px', font: '600 13px monospace', color: '#f1eaff', pointerEvents: 'none',
  background: 'rgba(12,14,24,0.88)', border: '1px solid rgba(190,140,255,0.45)', transition: 'opacity .25s, transform .25s',
});
document.body.appendChild(toastEl);
let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  toastEl.style.transform = 'translate(-50%, 0)';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.style.opacity = '0';
    toastEl.style.transform = 'translate(-50%, -12px)';
  }, 3200);
}

/**
 * The race is over: save it, let the cars brake for a moment, replay the winner's last lap from the cockpit,
 * then show the results. `winnerIndex` is 0 for your car and 1 for the rival.
 */
function finishRace(result, winnerIndex) {
  pendingResult = { result, winnerIndex };
  replayWait = REPLAY_DELAY;
  submitFinish(result);
}
const REPLAY_DELAY = 2.6; // s between the finish and the replay: the chequered flag is up meanwhile

function showPendingResult() {
  if (!pendingResult) return;
  const { result } = pendingResult;
  pendingResult = null;
  deskResults.show(result, CIRCUITS[activeIndex].label, server.finishNote);
}

/** The race buttons and panels step aside while the replay plays. */
function setReplayChrome(on) {
  dock.show(on && phase === 'race');
}

function stopReplay(showResults = false) {
  replayWait = 0;
  if (replay.active) {
    replay.stop();
    replayUi.show(false);
    setReplayChrome(true);
    hud.canvas.style.display = phase === 'race' ? 'block' : 'none';
    applyPose(home.pos, home.center);
    chase.init = false; // CHASE glides back in from the overview
    tv.cur = -1; // TV picks its camera again
  }
  if (showResults) showPendingResult();
}

function refreshMenus() {
  const s = {
    index: activeIndex,
    name: CIRCUITS[activeIndex].name,
    scale: Math.round(trackScale * 100),
    mode: race.mode,
    rivalKey: race.rivalKey,
    laps: race.laps,
    busy: race.busy,
    muted: audio.muted,
    day: dayMode,
    haunted: race.haunted,
    quality: trackQuality,
    playerModel,
    rivalsEnabled: race.mode === MODE.VS,
    unlock: {
      open: CIRCUITS.map((_, i) => isOpen(i)),
      rail: railOrder(),
      days: CIRCUITS.map((c) => (server.profile ? daysUntilFeatured(c.key, server.profile.today) : null)),
      openCount: openCount(),
      total: CIRCUITS.length,
      message: unlockMessage(),
    },
    locked: !isOpen(activeIndex),
  };
  title.refresh(s);
  dock.refresh();
  // The leaderboard sits on the title screen only.
  board.show(phase === 'menu');
  applyMenu();
  if (phase === 'menu') renderBoard();
  updateLock();
}

/** START on the title screen: straight to the countdown. The view fits itself, so there is no camera setup step. */
function beginRace() {
  if (race.busy || !isOpen(activeIndex)) return;
  audio.ensure();
  rivalModel = pickRivalModel();
  swapCarModel(rival, rivalModel);
  enterRacePhase();
  startRace();
}

/** The race screen: HUD, exit button and race controls appear. */
function enterRacePhase() {
  stopPreview(false);
  audio.ensure();
  phase = 'race';
  setCamMode('tv', false); // the race opens on TV
  audio.setMusic(false);
  title.show(false);
  board.show(false);
  dock.show(true);
  hud.canvas.style.display = 'block';
  recorder.clear();
  refreshMenus();
  placeChrome(); // the buttons are visible now, so their real widths place the panel
  refit(); // the HUD and the gauge are on screen now: fit the track around them
}

// ---------------------------------------------------------------- title preview
// When the circuit choice stays the same for PREVIEW_IDLE seconds, your car laps it on its own (a careful AI throttle)
// and the chase camera follows it. Choosing another circuit or starting a race ends it.
// Browser automation (navigator.webdriver) keeps the still title, so the framing tests see a steady view.
// Esc leaves it for the track outline (until another circuit is chosen); C steps through the race cameras, so the
// player learns them before racing.
const PREVIEW_IDLE = 5;
const PREVIEW_AUTO = !navigator.webdriver;
const PREVIEW_PACE = 0.7; // the preview car runs at 70 % of the careful AI's pace
const PREVIEW_CAMS = [['chase', 'CHASE'], ['tv', 'TV CAMERAS'], ['overview', 'OVERVIEW']];
const previewAi = new AiDriver(track, { ...AI_PROFILES.rookie, top: AI_PROFILES.rookie.top * PREVIEW_PACE, brake: AI_PROFILES.rookie.brake * PREVIEW_PACE, jitter: 0 });
let previewOn = false;
let previewIdle = 0;
let previewSkip = false; // Esc pressed: no preview again until the circuit choice changes
let previewCam = 0; // index in PREVIEW_CAMS
let previewForce = false; // dev hook: run the preview even under automation

function setPreviewCam(i) {
  previewCam = i;
  const [mode] = PREVIEW_CAMS[i];
  setFov(BASE_FOV);
  tween = null;
  if (mode === 'chase') chase.init = false;
  else if (mode === 'tv') tv.cur = -1;
  else {
    swayT = 0;
    tweenTo(home.pos, home.center, 0.6); // the fitted track outline, with the car lapping it
  }
}
function cyclePreviewCam() {
  if (previewOn) setPreviewCam((previewCam + 1) % PREVIEW_CAMS.length);
}
function startPreview() {
  previewOn = true;
  previewAi.setTrack(track);
  player.resetLane();
  player.placeOnTrack(0);
  setPreviewCam(0);
}
function stopPreview(glide = true) {
  previewIdle = 0;
  if (!previewOn) return;
  previewOn = false;
  setFov(BASE_FOV);
  player.resetLane();
  player.placeOnTrack(0);
  swayT = 0;
  if (glide && phase === 'menu') tweenTo(home.pos, home.center, 0.7);
}
/** Esc: back to the track outline, and no preview again until another circuit is chosen. */
function exitPreview() {
  if (!previewOn) return false;
  previewSkip = true;
  stopPreview();
  return true;
}

/** Race -> menu: cars and telemetry reset, the camera returns to the orbit preview. */
function enterMenu() {
  pendingResult = null;
  stopReplay();
  race.reset();
  player.resetLane();
  rival.resetLane();
  player.placeOnTrack(0);
  rival.placeOnTrack(0);
  spectator.cancel();
  deskResults.hide();
  phase = 'menu';
  if (camMode !== 'overview') setCamMode('overview', false);
  audio.setMusic(true);
  title.show(true);
  dock.show(false);
  hud.canvas.style.display = 'none';
  refreshMenus();
  loadBoard(); // the board may have changed while racing (cached for a short while)
  fitFrame(); // the title card is back: fit the track beside or above it
  layoutSig = layoutSignature();
  swayT = 0;
  tweenTo(home.pos, home.center, 0.9);
}

function startRace() {
  if (race.busy) return;
  sessionBest = null;
  audio.ensure();
  pendingResult = null;
  stopReplay();
  recorder.clear();
  race.start();
}

let dayMode = true; // day is the default: the title screens open in daylight
atmos.setDay(dayMode);
function toggleDay() {
  dayMode = !dayMode;
  atmos.setDay(dayMode);
  refreshMenus();
}

function toggleSound() {
  audio.ensure();
  audio.setMuted(!audio.muted);
  try {
    localStorage.setItem('tgp-muted', audio.muted ? '1' : '0');
  } catch {
    // storage blocked: the setting lasts for this view only
  }
  refreshMenus();
}

// ---------------------------------------------------------------- mouse and touch
// Hold the left button to throttle (drag up for less). Right or middle drag orbits, the wheel zooms.
const canvas = renderer.domElement;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 1) e.preventDefault(); // middle button pans; stop the browser's autoscroll
});
canvas.addEventListener('pointerdown', (e) => {
  const orbitable = (e.button === 2 || e.button === 1) && phase !== 'menu';
  if (!orbitable) return;
  if (camMode !== 'free') setCamMode('free'); // a right or middle drag takes the camera
  input.setPointerHeld(false); // a right-drag rotates the view and never touches the throttle
  view.pan = e.button === 1 || e.shiftKey;
  view.dragging = true;
  view.lastX = e.clientX;
  view.lastY = e.clientY;
});
window.addEventListener('pointerup', () => (view.dragging = false));
canvas.addEventListener('wheel', (e) => {
  if (phase === 'menu') return;
  e.preventDefault();
  if (camMode !== 'free') setCamMode('free'); // the wheel zooms the free camera
  const k = 1 + Math.sign(e.deltaY) * 0.08;
  view.dist = Math.min(home.dist * 2.5, Math.max(home.dist * 0.45, view.dist * k));
}, { passive: false });
// Touch: two fingers pinch to zoom and drag to rotate (this switches to free view). One finger still throttles.
const touches = new Map(); // pointerId -> { x, y }
let pinchPrev = null;
function touchGesture() {
  const [a, b] = [...touches.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
}
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch') return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2) {
    input.setPointerHeld(false); // the second finger stops the throttle
    if (camMode !== 'free') setCamMode('free');
    pinchPrev = touchGesture();
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2 && pinchPrev) {
    const g = touchGesture();
    view.yaw -= (g.x - pinchPrev.x) * 0.006;
    view.pitch = Math.min(TILT_MAX, Math.max(TILT_MIN, view.pitch + (g.y - pinchPrev.y) * 0.004));
    if (pinchPrev.d > 0 && g.d > 0) view.dist = Math.min(home.dist * 2.5, Math.max(home.dist * 0.45, view.dist * (pinchPrev.d / g.d)));
    pinchPrev = g;
  }
});
const endTouch = (e) => {
  if (e.pointerType !== 'touch') return;
  touches.delete(e.pointerId);
  if (touches.size < 2) pinchPrev = null;
};
window.addEventListener('pointerup', endTouch);
window.addEventListener('pointercancel', endTouch);

canvas.addEventListener('pointermove', (e) => {
  if (view.dragging && view.pan) {
    const k = view.dist * 0.0016;
    const rx = Math.cos(view.yaw); // camera right vector on the ground plane
    const rz = -Math.sin(view.yaw);
    view.target.x -= (e.clientX - view.lastX) * k * rx;
    view.target.z -= (e.clientX - view.lastX) * k * rz;
    view.target.y += (e.clientY - view.lastY) * k;
    view.lastX = e.clientX;
    view.lastY = e.clientY;
    return;
  }
  if (view.dragging) {
    view.yaw -= (e.clientX - view.lastX) * 0.006;
    view.pitch = Math.min(TILT_MAX, Math.max(TILT_MIN, view.pitch + (e.clientY - view.lastY) * 0.004));
    view.lastX = e.clientX;
    view.lastY = e.clientY;
    return;
  }
  if (input.pointerHeld && !(e.buttons & 1)) input.setPointerHeld(false); // left button released
  if (input.pointerHeld && touches.size < 2) {
    input.setPointerHeld(true, throttleAt(e.clientY));
    return;
  }
});
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || phase !== 'race') return; // the menu has no car to drive
  if (touches.size >= 2) return; // the second finger is a camera gesture
  input.setPointerHeld(true, throttleAt(e.clientY));
});

/**
 * Slide throttle (as on the Mobialia slot racer): one finger or the mouse, anywhere across the screen. The height sets
 * the trigger: nothing in the bottom 15 %, full at 70 % up, linear in between.
 */
const THR_LOW = 0.15;
const THR_HIGH = 0.7;
function throttleAt(clientY) {
  const up = (window.innerHeight - clientY) / window.innerHeight;
  return Math.min(1, Math.max(0, (up - THR_LOW) / (THR_HIGH - THR_LOW)));
}

// Trigger gauge: a vertical bar filled to the throttle, green, then amber and red as your car nears its grip limit.
const trigger = document.createElement('div');
trigger.id = 'trigger';
Object.assign(trigger.style, {
  position: 'fixed', top: '27vh', height: '46vh', width: '22px', borderRadius: '11px', overflow: 'hidden', zIndex: '6',
  background: 'rgba(10,12,20,0.55)', border: '1px solid rgba(255,255,255,0.16)', pointerEvents: 'none', display: 'none',
  boxShadow: '0 0 14px rgba(0,0,0,0.35)',
});
const triggerFill = document.createElement('div');
Object.assign(triggerFill.style, { position: 'absolute', left: '0', right: '0', bottom: '0', height: '0%', background: '#58d68d', borderRadius: '10px' });
const triggerMark = document.createElement('div'); // the grip limit tint at the top of the bar
Object.assign(triggerMark.style, { position: 'absolute', left: '0', right: '0', top: '0', height: '100%', pointerEvents: 'none' });
trigger.append(triggerFill, triggerMark);
document.body.appendChild(trigger);

// Phones: the limiter on the gauge. It starts at the top (full throttle). Drag it down to cap the throttle that GAS gives.
let gasLimit = 1;
const limiterEl = document.createElement('div');
limiterEl.id = 'limiter';
limiterEl.setAttribute('aria-label', 'Max throttle for GAS: drag down to limit');
limiterEl.innerHTML = '<span style="display:block;margin-top:13px;height:3px;border-radius:2px;background:#ffd400;box-shadow:0 0 6px rgba(255,212,0,0.7)"></span>';
Object.assign(limiterEl.style, { position: 'absolute', left: '-8px', right: '-8px', height: '28px', cursor: 'ns-resize', touchAction: 'none', pointerEvents: 'auto', display: 'none' });
trigger.appendChild(limiterEl);
const setGasLimit = (v) => {
  gasLimit = Math.min(1, Math.max(0.2, v));
  limiterEl.style.top = `calc(${(1 - gasLimit) * 100}% - 14px)`;
};
setGasLimit(1);
let limiterPointer = -1;
limiterEl.addEventListener('pointerdown', (e) => {
  limiterPointer = e.pointerId;
  limiterEl.setPointerCapture(e.pointerId);
  e.preventDefault();
  e.stopPropagation();
});
limiterEl.addEventListener('pointermove', (e) => {
  if (e.pointerId !== limiterPointer) return;
  const r = trigger.getBoundingClientRect();
  setGasLimit((r.bottom - e.clientY) / r.height);
});
const limiterEnd = (e) => {
  if (e.pointerId === limiterPointer) limiterPointer = -1;
};
limiterEl.addEventListener('pointerup', limiterEnd);
limiterEl.addEventListener('pointercancel', limiterEnd);
// Phones: a round camera button just above the gauge, under the same thumb. One tap = the C key (next camera).
const camFlip = document.createElement('button');
camFlip.id = 'camflip';
camFlip.type = 'button';
camFlip.title = 'Next camera (C)';
camFlip.setAttribute('aria-label', 'Next camera');
camFlip.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
Object.assign(camFlip.style, {
  position: 'fixed', top: 'calc(27vh - 60px)', width: '48px', height: '48px', borderRadius: '50%', display: 'none', placeItems: 'center',
  padding: '0', cursor: 'pointer', zIndex: '9', color: '#e8e2f5', background: 'rgba(12,14,24,0.72)', border: '1px solid rgba(190,140,255,0.45)',
  backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', boxShadow: '0 4px 16px rgba(0,0,0,0.35)', touchAction: 'manipulation',
});
camFlip.addEventListener('click', () => {
  if (phase === 'race') cycleCam();
});
// A tap here must not count as letting go of the throttle (the gauge listens for pointer-up on the window).
camFlip.addEventListener('pointerup', (e) => e.stopPropagation());
document.body.appendChild(camFlip);

/** I key / locate button: show the arrow over your car for 3 s, or hide it if it is showing. */
function locateCar() {
  if (locator.showing && locateManual) {
    locator.hide();
    return;
  }
  locateManual = true;
  locator.flash(3);
}
// Phones: the locate button sits above the camera button, both over the gauge.
const locBtn = camFlip.cloneNode(false);
locBtn.id = 'locate';
locBtn.title = 'Find your car (I)';
locBtn.setAttribute('aria-label', 'Find your car');
locBtn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 15l-5-6h3V4h4v5h3z" fill="#ffd400" stroke="#ffd400" stroke-width="1.2" stroke-linejoin="round"/><ellipse cx="12" cy="19" rx="6" ry="2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
locBtn.addEventListener('click', () => {
  if (phase === 'race') locateCar();
});
locBtn.addEventListener('pointerup', (e) => e.stopPropagation()); // a tap must not release the throttle
document.body.appendChild(locBtn);

// The next-corner arrow (top third, race only) and the X button: changes lane, same as the X key.
const cornerPreview = new CornerPreview();
// Left-bottom controls, race only: camera toggle, lane change and the next-corner arrow.
// Same round, outline-only look as the GAS pad on the right. Icons are SVG, and taps never select text.
let cornerOn = true; // the next-corner arrow over the track (the arrow button toggles it)
const svgIcon = (body) => `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${body}</svg>`;
const ICON_EYE = svgIcon('<path d="M5 24c5-8 11.5-12 19-12s14 4 19 12c-5 8-11.5 12-19 12S10 32 5 24z" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round"/><circle cx="24" cy="24" r="5.5" fill="currentColor"/>');
const ICON_LANE = svgIcon('<path d="M7 17h28M29 11l7 6-7 6M41 31H13M19 25l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>');
const ICON_ARROW = svgIcon('<path d="M24 5l13 15h-8v23h-10V20h-8z" fill="currentColor"/>');
const ctlWrap = document.createElement('div');
ctlWrap.id = 'race-ctl';
document.body.appendChild(ctlWrap);
function ctlButton(id, label, icon) {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.tabIndex = -1;
  b.innerHTML = icon;
  b.setAttribute('aria-label', label);
  b.addEventListener('pointerdown', (e) => e.preventDefault()); // no text selection on a press
  b.addEventListener('pointerup', (e) => e.stopPropagation());
  ctlWrap.appendChild(b);
  return b;
}
const camBtn = ctlButton('cam-btn', 'Switch camera', ICON_EYE);
camBtn.addEventListener('click', () => {
  const i = CAM_ORDER.indexOf(camMode); // free view is not in the cycle: the next tap goes to OVERVIEW
  setCamMode(CAM_ORDER[(i + 1) % CAM_ORDER.length]);
});
const laneBtn = ctlButton('lane-btn', 'Change lane', ICON_LANE);
laneBtn.addEventListener('click', () => changeLaneNow());
const arrowBtn = ctlButton('arrow-btn', 'Show or hide the next-corner arrow', ICON_ARROW);
arrowBtn.addEventListener('click', () => {
  cornerOn = !cornerOn;
  arrowBtn.style.opacity = cornerOn ? '1' : '0.45';
});
const arrowSvg = arrowBtn.querySelector('svg');
/** Turn the arrow button to the next corner: up = straight, left/right = that bend, red = brake. */
function updateArrowButton() {
  const d = cornerPreview.dir;
  arrowSvg.style.transform = d === 'LEFT' ? 'rotate(-90deg)' : d === 'RIGHT' ? 'rotate(90deg)' : 'none';
  arrowSvg.style.color = cornerPreview.brake ? '#ff5a4a' : '#ffd400';
}
const ctlStyle = document.createElement('style');
ctlStyle.textContent = `
#race-ctl { position: fixed; left: 12px; bottom: 12px; z-index: 8; display: none; width: 180px; height: 180px; pointer-events: none; }
#race-ctl button { position: absolute; width: 84px; height: 84px; box-sizing: border-box; padding: 20px; border-radius: 50%;
  border: 2px solid rgba(255,255,255,0.55); background: transparent; color: rgba(255,255,255,0.85); cursor: pointer; pointer-events: auto;
  display: grid; place-items: center; touch-action: manipulation; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#race-ctl button:active { background: rgba(255,255,255,0.12); }
#race-ctl svg { width: 100%; height: 100%; transition: transform .15s; pointer-events: none; }
#cam-btn { left: 0; bottom: 96px; }
#lane-btn { left: 0; bottom: 0; }
#arrow-btn { left: 96px; bottom: 0; }
#dock .camwrap { display: none !important; }`;
document.head.appendChild(ctlStyle);
let cornerAcc = 0;
/** Slide the player's car to the other lane (the lane button or the X key). Only during a race. */
let carsMet = false; // the two cars are side by side: the pot-pot horn is due once per meeting
let hornCool = 0;
function changeLaneNow() {
  if (phase !== 'race' || replay.active) return;
  player.startSwap(0.45);
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyX' && !e.repeat) changeLaneNow();
});

function updateTrigger(throttle, car, show) {
  trigger.style.display = show ? 'block' : 'none';
  camFlip.style.display = 'none'; // the left-side switcher replaces the eye button
  locBtn.style.display = camFlip.style.display;
  gasPad.style.display = show && compactQ.matches ? 'flex' : 'none';
  limiterEl.style.display = show && compactQ.matches ? 'block' : 'none';
  if (!show) return;
  triggerFill.style.height = `${Math.round(throttle * 100)}%`;
  const off = car.state !== 'running';
  const r = car.safeRatio;
  triggerFill.style.background = off || r > 0.95 ? '#ff4d3d' : r > 0.85 ? '#f5a623' : '#58d68d';
  trigger.style.borderColor = off || r > 0.95 ? 'rgba(255,77,61,0.8)' : 'rgba(255,255,255,0.16)';
}

/** Phones (either way up): HUD as a top band, camera panel and buttons at the bottom, the gauge under the right thumb. */
function placeChrome() {
  const compact = compactQ.matches;
  const wide = compact && window.innerWidth > window.innerHeight; // a phone on its side: everything in one top band
  hud.setCompact(compact, wide);
  // Phones: the start lights and the flag go under the HUD band; elsewhere at the top centre.
  const hb = hud.canvas.getBoundingClientRect();
  signals.setTop(compact && hb.height > 0 ? hb.bottom + 10 : 18);
  // Cockpit TVs: bottom-left on wide screens, stacked under the HUD band on phones (the dock owns the bottom right).
  Object.assign(tvRow.style, compact
    ? { left: '8px', bottom: 'auto', top: wide ? '96px' : '112px', flexDirection: 'column' }
    : { left: '12px', bottom: '12px', top: 'auto', flexDirection: 'row' });
  Object.assign(trigger.style, compact ? { right: '41px', left: 'auto' } : { left: '12px', right: 'auto' });
  // Phones: the camera button sits above the gauge and below the HUD band; the gauge moves down (and shortens) if the
  // band leaves too little room, and still ends above the dock buttons.
  if (compact) {
    const H = window.innerHeight;
    const locTop = Math.max((hb.height > 0 ? hb.bottom : 0) + 8, 0.27 * H - 114);
    const btnTop = locTop + 56;
    const tTop = btnTop + 58;
    // The two round buttons (locate above, camera below) sit bottom-left, above the FPS readout, so one thumb can
    // steer and the other can switch the camera. The throttle gauge keeps the right edge.
    Object.assign(locBtn.style, { top: 'auto', bottom: '82px', left: '8px', right: 'auto' });
    // The gauge is shorter so the GAS pad fits under it, above the bottom buttons.
    const gaugeH = Math.round(Math.max(80, Math.min(0.46 * H, H - tTop - 170)));
    Object.assign(trigger.style, { top: `${Math.round(tTop)}px`, height: `${gaugeH}px` });
    Object.assign(gasPad.style, { top: `${Math.round(tTop + gaugeH + 12)}px`, right: '10px', left: 'auto' });
    Object.assign(camFlip.style, { top: 'auto', bottom: '26px', left: '8px', right: 'auto' });
  } else {
    Object.assign(trigger.style, { top: '27vh', height: '46vh' });
  }
}
compactQ.addEventListener('change', () => {
  placeChrome();
  refit();
});
window.addEventListener('resize', () => placeChrome()); // turning the phone swaps the band layout

// ---------------------------------------------------------------- car callbacks
for (const c of cars) c.onImpact = (s) => audio.impact(s);

let switchCooldown = 0;
let cycleQueued = 0; // [ and ] keys step to the previous / next circuit
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'BracketRight') cycleQueued = 1;
  else if (e.code === 'BracketLeft') cycleQueued = -1;
  else if (e.code === 'Enter' && phase === 'menu') beginRace(); // races restart from the results card, not a key
  else if (e.code === 'KeyM') toggleSound();
  else if (e.code === 'KeyC' && previewOn) cyclePreviewCam();
  else if (e.code === 'Escape' && previewOn) exitPreview();
  else if (e.code === 'KeyC' && phase === 'race') cycleCam();
  else if (e.code === 'KeyI' && phase === 'race') locateCar();
  else if (e.code === 'KeyN' && !race.busy) toggleDay();
  else if (e.code === 'Escape' && phase === 'race') {
    if (!dock.closeOverlays()) enterMenu(); // Esc first closes the instructions or the camera menu
  }
});

/** Rebuild the track for circuit `i`, put both cars on the start line and reset the race. */
async function selectCircuit(i, { keepPreview = false } = {}) {
  if (!keepPreview) {
    stopPreview(false); // a new choice: back to the still title, the 5 s count starts again
    previewSkip = false;
  }
  const token = ++loadToken;
  pendingIndex = i;
  refreshMenus();
  const { points } = await loadCircuit(CIRCUITS[i].key, TABLE_Y, trackScale, trackQuality);
  if (token !== loadToken) return; // a newer press superseded this one
  try {
    const next = createTrack({ tableY: TABLE_Y, vmax: CAR.vmax, points, quality: trackQuality });
    prepareTrack(next);
    scene.add(next.group);
    const old = track;
    track = next;
    spectator.setTrack(track, TABLE_Y);
    for (const c of cars) c.setTrack(track);
    ghost.setTrack(track);
    race.setTrack(track);
    hazards.setTrack(track);
    atmos.setTrack(track, TABLE_Y, world);
    old.dispose();
    activeIndex = i;
    loadBoard();
    if (previewOn) previewAi.setTrack(track); // the preview keeps lapping the rebuilt circuit
    refit();
    if (window.__slot) window.__slot.track = track;
  } catch {
    // keep the current track if the new geometry could not be built
  }
  pendingIndex = -1;
  refreshMenus();
}

const unlock = () => {
  audio.ensure();
  if (phase === 'menu') audio.setMusic(true); // first gesture starts the title soundtrack
};
window.addEventListener('pointerdown', unlock);

// Menu sounds: buttons click, arrows tick, circuit picks chime, START rises.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('button');
  if (!b || !(b.closest('#title') || b.closest('#chooser') || b.closest('#results'))) return;
  if (b.closest('#chooser')) audio.uiSound('select');
  else if (b.dataset.act === 'prev' || b.dataset.act === 'next' || b.dataset.act === 'smaller' || b.dataset.act === 'bigger') audio.uiSound('tick');
  else if (b.dataset.act === 'start') audio.uiSound('go');
  else audio.uiSound('click');
});
window.addEventListener('keydown', unlock);

// ---------------------------------------------------------------- HUD data
let hudThrottle = 0;
function hudData() {
  const me = 'player';
  const opp = 'rival';
  const meCar = player;
  const oppCar = rival;
  const st = race.state;
  let status;
  if (st === 'READY') status = 'READY \u00b7 PRESS START';
  else if (st === 'COUNTDOWN') status = `COUNTDOWN ${Math.max(1, Math.ceil(race.countdown))}`;
  else if (st === 'RACING') status = 'RACING';
  else if (race.result.mode === MODE.TT) status = `FINISHED \u00b7 ${race.result.total.toFixed(2)} s`;
  else status = `FINISHED \u00b7 ${race.result.winner === me ? 'YOU WIN' : `${race.rivalName} WINS`}`;
  const vs = race.mode === MODE.VS;
  const lapTime = (who) => (st === 'RACING' ? race.clock - race.lap[who].lapStart : null);
  return {
    circuit: pendingIndex >= 0 ? 'LOADING' : CIRCUITS[activeIndex].label,
    modeLabel: race.modeLabel,
    status,
    lapsTotal: race.laps,
    throttle: hudThrottle,
    muted: audio.muted,
    standing: race.standing(),
    showRival: vs,
    player: {
      speed: meCar.speed,
      lap: Math.min(race.lap[me].count + 1, race.laps),
      lapTime: lapTime(me),
      bestLap: race.personalBest,
      state: meCar.state,
      safeRatio: meCar.state === 'running' ? meCar.safeRatio : 0,
      recovery: meCar.penalty,
    },
    rival: {
      name: race.rivalName,
      speed: vs ? oppCar.speed : 0,
      lap: Math.min(race.lap[opp].count + 1, race.laps),
      lapTime: lapTime(opp),
      bestLap: race.lap[opp].best,
    },
  };
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
placeChrome();
fitFrame();
applyPose(home.pos, home.center);
refreshMenus();

function startReplayNow() {
  setFov(BASE_FOV); // the replay saves and restores the fov: give it the normal one
  const { winnerIndex } = pendingResult;
  const who = race.mode === MODE.TT || winnerIndex === 0 ? 'YOU' : race.rivalName;
  if (replay.start(recorder, winnerIndex)) {
    tween = null;
    spectator.cancel();
    replayUi.show(true, who);
    hud.canvas.style.display = 'none';
    setReplayChrome(false);
  } else {
    showPendingResult();
  }
}

// Test readout: frames per second, bottom left, refreshed twice a second. Remove when done testing.
const fpsEl = document.createElement('div');
fpsEl.id = 'fps-test';
Object.assign(fpsEl.style, { position: 'fixed', left: '8px', bottom: '2px', zIndex: '20', font: '700 11px monospace', color: '#e8e2f5',
  background: 'rgba(5,6,10,0.6)', padding: '2px 6px', borderRadius: '5px', pointerEvents: 'none' });
fpsEl.textContent = '-- fps';
document.body.appendChild(fpsEl);
let fpsFrames = 0;
let fpsSince = performance.now();

// The splash-style loader (logo and loading bar) stays until the first frame is drawn and a short minimum has passed,
// then fades out. Without the minimum it flashed past before the game was on screen.
let bootLoader = document.getElementById('boot-loader');
const bootStart = performance.now();
const BOOT_MIN_MS = 2200;
renderer.setAnimationLoop(() => {
  fpsFrames++;
  const nowFps = performance.now();
  if (nowFps - fpsSince >= 500) {
    fpsEl.textContent = `${Math.round((fpsFrames * 1000) / (nowFps - fpsSince))} fps`;
    fpsFrames = 0;
    fpsSince = nowFps;
  }
  const dt = Math.min(clock.getDelta(), 1 / 20);
  rig.updateMatrixWorld(true);

  // Layout watcher: when the free part of the screen changes (a panel opens, the phone turns), fit again.
  sigAcc += dt;
  if (sigAcc > 0.25) {
    sigAcc = 0;
    const sig = layoutSignature();
    if (sig !== layoutSig) refit();
    updateLock();
  }

  // Camera: a tween between views; on the title a gentle sway that stays fitted; in a race OVERVIEW stays where the
  // fit put it, CHASE follows your car, FREE is orbited by hand.
  let swayOff = null;
  if (!replay.active) {
    if (tween) updateCameraTween(dt);
    else if (phase === 'menu' && previewOn && PREVIEW_CAMS[previewCam][0] === 'chase') {
      chaseStep(dt);
    } else if (phase === 'menu' && previewOn && PREVIEW_CAMS[previewCam][0] === 'tv') {
      tvStep(dt);
    } else if (phase === 'menu') {
      swayT += dt * 0.25;
      const f = swayFit(SWAY * Math.sin(swayT));
      applyPose(f.pos, home.center);
      swayOff = [f.offX, f.offY];
    } else if (camMode === 'free') {
      const cp = Math.cos(view.pitch);
      applyPose(
        _orbitPos.set(Math.sin(view.yaw) * cp, Math.sin(view.pitch), Math.cos(view.yaw) * cp)
          .multiplyScalar(view.dist)
          .add(view.target),
        view.target,
      );
    } else if (camMode === 'chase' && phase === 'race') {
      chaseStep(dt);
    } else if (camMode === 'tv' && phase === 'race') {
      tvStep(dt);
    }
  }
  [off.tx, off.ty] = offsetTarget(swayOff);
  applyOffset(dt, replay.active);

  const state = input.update(dt);
  hudThrottle = state.throttle;
  if (phase === 'menu') garagePreview.update(dt, renderer);

  // Reset: keyboard R or gamepad B.
  if (state.padStart && phase === 'menu') beginRace();
  if (state.padSound) toggleSound();

  // Circuit keys (title screen only).
  switchCooldown = Math.max(0, switchCooldown - dt);
  const cycled = cycleQueued;
  cycleQueued = 0;
  let pick = -1;
  if (phase === 'menu' && !race.busy) {
    if (cycled !== 0) pick = railOrder()[(Math.max(0, railOrder().indexOf(activeIndex)) + cycled + railOrder().length) % railOrder().length];
    else if (switchCooldown === 0 && state.circuitIndex >= 0 && state.circuitIndex < CIRCUITS.length) pick = state.circuitIndex;
  }
  if (pick >= 0) {
    server.picked = true; // the player chose a track: the default (today's track) no longer applies
    switchCooldown = 0.4;
    if (pick !== activeIndex || pendingIndex >= 0) selectCircuit(pick);
  }

  // Simulation: the race state machine decides throttles; both cars run the same physics.
  const meCar = player;
  const oppCar = rival;
  const th = race.throttles(dt, state.throttle);
  // Title preview: count the seconds the choice has stayed put, then let the car lap on its own.
  if (phase === 'menu' && pendingIndex < 0 && !previewSkip && (PREVIEW_AUTO || previewForce)) {
    previewIdle += dt;
    if (!previewOn && previewIdle >= PREVIEW_IDLE) startPreview();
    if (previewOn && player.state !== 'running') stopPreview(); // never expected (the AI keeps under the limit)
  } else if (previewOn && phase !== 'menu') stopPreview(); // the title preview ends only when leaving the title
  player.update(dt, previewOn ? previewAi.throttle(player, dt) : th.player);
  if (race.mode === MODE.VS) rival.update(dt, th.rival);
  player.updateLights(state.throttle);
  if (race.mode === MODE.VS) rival.updateLights(th.rival);

  // Replay: record while racing and for the braking moment after the line, then fly the winner's cockpit.
  if (phase === 'race' && (race.state === 'RACING' || (pendingResult && replayWait > 0))) recorder.tick(dt, [player, rival]);
  if (pendingResult && replayWait > 0 && !replay.active) {
    replayWait -= dt;
    if (replayWait <= 0) startReplayNow();
  }

  // Friction sparks when a car runs close to its grip limit.
  for (const car of race.mode === MODE.VS ? cars : [player]) {
    if (car.state === 'running' && car.safeRatio > 0.9 && car.speed > 0.15 && Math.random() < 0.6) {
      sparks.emit(car.position, 2, 0.6);
    }
  }
  sparks.update(dt);
  if (atmos.haunted !== race.haunted) atmos.setHaunted(race.haunted); // the haunted look follows the setting, however it changed
  audio.setMusicTheme(race.haunted); // the spooky soundtrack whenever haunted mode is selected
  atmos.quakeOn = phase === 'race' && !replay.active; // earthquakes only shake a race, never the title screen
  atmos.update(dt);

  // Tire squeal: the player's own car, ramping up as it nears its derail limit.
  const squeal = meCar.state === 'running' ? (meCar.safeRatio - 0.88) / 0.12 : 0;
  audio.setSqueal(replay.active ? 0 : squeal);

  audio.setEngine(phase === 'race' && !replay.active);
  audio.update(dt, {
    vmax: CAR.vmax,
    player: { speed: meCar.speed, throttle: state.throttle, running: meCar.state === 'running' },
    rival: { speed: race.mode === MODE.VS ? oppCar.speed : 0 },
  });

  if (!replay.active) hud.update(dt, hudData());
  signals.update(
    dt,
    phase === 'race' && !replay.active ? race.state : null,
    race.countdown,
    () => {
      const r = race.result;
      if (!r) return 'FINISH';
      if (r.mode === MODE.TT) return `FINISH \u00b7 ${r.total.toFixed(2)} s`;
      return r.winner === 'player' ? 'YOU WIN' : `${race.rivalName} WINS`;
    },
    () => !!race.result && (race.result.mode === MODE.TT || race.result.winner === 'player'),
  );
  updateTrigger(hudThrottle, meCar, phase === 'race' && !replay.active);

  // Next-corner arrow in the top third, and the X lane button: race only.
  const raceNow = phase === 'race' && !replay.active;
  cornerPreview.show(raceNow && cornerOn);
  ctlWrap.style.display = raceNow ? 'block' : 'none';

  // Two cars meeting on the track: a pot-pot horn, two short honks.
  hornCool = Math.max(0, hornCool - dt);
  if (raceNow && race.mode === MODE.VS) {
    const gap = player.position.distanceTo(rival.position);
    if (gap < 0.1 && !carsMet && hornCool <= 0) {
      carsMet = true;
      hornCool = 2.5;
      audio.playClip('car-horn-win.mp3', 0.6);
      setTimeout(() => audio.playClip('car-horn-win.mp3', 0.6), 300);
    }
    if (gap > 0.2) carsMet = false;
  }
  cornerAcc += dt;
  if (raceNow && cornerAcc >= 0.1) {
    cornerAcc = 0;
    cornerPreview.update(track, player);
    updateArrowButton();
  }

  spectator.update(dt);

  // Haunted hazards: the kaiju, the spirit beam and the blade.
  const hazardCars = race.mode === MODE.VS ? cars : [player];
  const shake = hazards.update(dt, race.state === 'RACING' && race.haunted, hazardCars);
  if (!replay.active) camera.position.copy(shake);
  // Storm earthquake: the camera shudders and the graveyard and forest tremble (cosmetic: no car is affected).
  const quake = atmos.quake * QUAKE_MOTION;
  if (!replay.active && quake > 0) {
    camera.position.x += (Math.random() - 0.5) * 0.03 * quake;
    camera.position.y += (Math.random() - 0.5) * 0.02 * quake;
    camera.position.z += (Math.random() - 0.5) * 0.03 * quake;
  }
  hazards.tremor(quake);

  // Find-your-car arrow: through the countdown and 3 s after GO, or when asked for (I / locate button).
  const rs = phase === 'race' ? race.state : '';
  if (rs === 'COUNTDOWN') locator.flash(0.3);
  if (rs === 'RACING' && lastRaceState === 'COUNTDOWN') locator.flash(3);
  lastRaceState = rs;
  if (!locator.showing) locateManual = false;
  locator.update(dt, meCar, camera, phase === 'race' && !replay.active && (camMode !== 'chase' || locateManual));

  // Cockpit TVs: race-only, refreshed at 30 Hz to keep the extra renders cheap.
  const tvOn = cockpitOn && phase === 'race' && !replay.active;
  tvRow.style.display = tvOn ? 'flex' : 'none';
  tvPlayer.show(tvOn);
  tvRival.show(tvOn && race.mode === MODE.VS);
  if (tvOn) {
    tvAcc += dt;
    if (tvAcc >= 1 / 30) {
      tvAcc = 0;
      tvPlayer.update(renderer, scene, meCar);
      if (race.mode === MODE.VS) tvRival.update(renderer, scene, oppCar);
    }
  }

  // The replay poses the cars and the camera last, so nothing above can override it.
  if (replay.active) {
    const r = replay.update(dt, [player, rival], rig);
    replayUi.update(replay.progress, r.speed);
    if (r.done) stopReplay(true);
  }

  renderer.render(scene, camera);
  if (bootLoader && performance.now() - bootStart > BOOT_MIN_MS) {
    const el = bootLoader;
    bootLoader = null;
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 600);
  }
});

// ---------------------------------------------------------------- UI chrome
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  refit(true);
  [off.tx, off.ty] = offsetTarget(phase === 'menu' ? [home.offX, home.offY] : null);
  applyOffset(0, true);
});

if (import.meta.env.DEV) {
  window.__slot = {
    player, rival, ghost, track, race, sparks, audio, renderer, selectCircuit, camera, spectator,
    getActive: () => activeIndex, startRace, beginRace, enterMenu, toggleSound, input, server, recorder, replay,
    aiProfiles: AI_PROFILES, getPhase: () => phase, home, three: THREE, hazards, atmos,
    getCamMode: () => camMode, locator, chaseStep, preview: (on) => { previewForce = on; if (!on) stopPreview(); }, isPreview: () => previewOn, previewCam: () => PREVIEW_CAMS[previewCam][0], tvStep, tv, rig, throttleAt, view, setCamMode,
    getRefits: () => refitCount, layoutSignature,
    /** True when no camera glide or viewpoint flight is under way (the view shows its final framing). */
    cameraIdle: () => !tween && !spectator.moving && pendingIndex < 0 && Math.abs(off.tx - off.x) < 1 && Math.abs(off.ty - off.y) < 1,
    /** Where the track lands on screen, against the free area the UI leaves. */
    frameStats() {
      camera.updateMatrixWorld(true);
      const W = window.innerWidth;
      const H = window.innerHeight;
      const safe = safeArea();
      const pts = sampleTrack(track.curve, DECK_HALF, 96);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, outSafe = 0, outView = 0;
      const v = new THREE.Vector3();
      for (const p of pts) {
        v.copy(p).project(camera);
        const sx = ((v.x + 1) / 2) * W;
        const sy = ((1 - v.y) / 2) * H;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
        if (sx < 0 || sx > W || sy < 0 || sy > H || v.z > 1) outView++;
        if (sx < safe.x - 1 || sx > safe.x + safe.w + 1 || sy < safe.y - 1 || sy > safe.y + safe.h + 1) outSafe++;
      }
      const fx = (x1 - x0) / safe.w;
      const fy = (y1 - y0) / safe.h;
      return { phase, W, H, box: { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) },
        safe: { x: Math.round(safe.x), y: Math.round(safe.y), w: Math.round(safe.w), h: Math.round(safe.h) },
        fillX: +fx.toFixed(3), fillY: +fy.toFixed(3), fill: +Math.max(fx, fy).toFixed(3), outSafe, outView, n: pts.length,
        obstacles: obstacleRects().map((o) => o.id) };
    },
  };
}
