import * as THREE from 'three';
import { context } from '@devvit/web/client';
import { createTrack, loadCircuit, circuitPointsFor, CIRCUITS, figure8Points, HALF_W, setBillboardsVisible } from './track.js';
import { FALLBACK } from './circuit-data.js';
import { Car, CAR } from './car.js';
import { Input } from './input.js';
import { SlotAudio } from './audio.js';
import { Hud } from './hud.js';
import { Spectator, VIEW_NAMES } from './spectator.js';
import { mountDock } from './dock.js';
import { hideReveal, isRevealOpen, revealButtons } from './revealer.js';
import { mountSignals } from './signals.js';
import { RaceController, MODE } from './race.js';
import { Sparks } from './effects.js';
import { mountResults, mountTitle, mountBoard, mountProfile, mountQualiMenu } from './menu.js';
import { fetchProgress, fetchBoard, fetchWorldRecord, fetchPostInfo, postFinish, postChallenge, postCar, fetchGhost, fetchChallengeGhost, postQualiPost, postChallengeWon } from './leaderboard.js';
import { CIRCUIT_KEYS, circuitOfDay, dayKey, daysUntilFeatured, isCircuitKey } from '../../shared/game.ts';
import { Recorder, ReplayPlayer, mountReplayUi } from './replay.js';
import { AI_PROFILES, AiDriver } from './ai.js';
import { faVideo } from '@fortawesome/free-solid-svg-icons';
import { CarLocator } from './locator.js';
import { LaneCue } from './lanecue.js';
import { Atmosphere, decorateCar } from './atmosphere.js';
import { CockpitTV } from './cockpit.js';
import { CAR_MODELS, CAR_KEYS, GaragePreview, loadKenneyModels } from './cars.js';
import { CornerPreview } from './corner.js';
import { Monsters } from './monsters.js';
import { sampleTrack, safeRect, boxCentre, bestYaw, fitView } from './framing.js';
import { buildTvCameras, zoneOf, tvFov, TV_HOLD } from './tvcams.js';
import { installPixelHeadings } from './pixel.js';

installPixelHeadings(); // pixel headings, like the replay's R

// The module suspends at `await loadKenneyModels()` further down (~1 MB of glTF), so `phase` does not exist while the
// loading screen is up. This capture listener is installed before that, so the very first click anywhere counts; once
// `audio` exists it can start the soundtrack immediately, and once `phase` exists it hands over to the real `unlock`.
/** True when a gesture goes straight into a race (the challenge CTA or START), so the title soundtrack is pointless. */
const startsRace = (e) => {
  const t = e && e.target instanceof Element ? e.target : null;
  return !!t && !!t.closest('#challenge-note, [data-act="start"]');
};
let firstGesture = false;
let firstWasRace = false; // the first gesture jumped into a race: never start the title soundtrack for it
let installUnlock = null; // set to `unlock` as soon as `phase` is declared
const earlyUnlock = (e) => {
  firstGesture = true;
  if (startsRace(e)) firstWasRace = true;
  if (installUnlock) installUnlock(e);
  else if (!firstWasRace) {
    // Still loading: no `phase` yet, but we cannot be in a race, so the title soundtrack is the right one.
    audio.ensure();
    audio.setMusic(true);
  }
};
window.addEventListener('pointerdown', earlyUnlock, { capture: true });
window.addEventListener('mousedown', earlyUnlock, { capture: true });
window.addEventListener('touchstart', earlyUnlock, { capture: true, passive: true });
window.addEventListener('click', earlyUnlock, { capture: true });
window.addEventListener('keydown', earlyUnlock, { capture: true });

// ---------------------------------------------------------------- world constants
// true: the track lies directly on the room floor. false: the original table at 0.75 m.
const ON_FLOOR = true;
const TABLE_Y = ON_FLOOR ? 0.004 : 0.75; // track base height above the room floor (m). On the floor it sits 4 mm up, so it does not z-fight.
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
// The BILLBOARDS switch keeps one preference per screen: banner arches, sponsor boards and the gantry cartel are on by
// default on the title/demo and off by default once you are racing. Applied on every track build (start-up and selectCircuit).
let billboardsMenu = true;
let billboardsRace = false;
let cornerOn = true; // the next-corner arrow over the track: on by default, switched in the instructions overlay
let bigArrowOn = false; // the big "where is my car" arrow: off by default, switched in the instructions overlay
const trackScale = 1.5; // every circuit at 150 % of its base size (the old SIZE control was for debugging); cars are never scaled
/** A fastest-lap post opens its circuit for the player who taps CHALLENGE IT! (no locked message). */
const challengeKey = (() => {
  const pd = context?.postData;
  return pd?.kind === 'record' && typeof pd.circuit === 'string' && CIRCUIT_KEYS.includes(pd.circuit) ? pd.circuit : null;
})();
const challengeIndex = challengeKey ? CIRCUITS.findIndex((c) => c.key === challengeKey) : -1;
let activeIndex = challengeIndex >= 0 ? challengeIndex : 0; // circuit currently on the table: a challenge post's circuit from the first frame
let track = createTrack({
  tableY: TABLE_Y,
  vmax: CAR.vmax,
  quality: trackQuality,
  points: challengeIndex >= 0 ? circuitPointsFor(CIRCUITS[challengeIndex].key, TABLE_Y, trackScale, trackQuality) : circuitPointsFor(CIRCUITS[0].key, TABLE_Y, trackScale, trackQuality),
}); // default: the first circuit on the rail; a challenge post starts on its own circuit

function prepareTrack(t) {
  t.group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false; // the track casts no shadow: the grass square under it does
      o.receiveShadow = true;
    }
  });
}
prepareTrack(track);
// First paint is always the title, so this reads the menu preference directly: `billboardsShown()` reads `phase`,
// which is not declared until later in this module.
setBillboardsVisible(track, billboardsMenu);
scene.add(track.group);
atmos.setTrack(track, TABLE_Y, world);
atmos.setBillboards(billboardsMenu);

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
// The soundtrack has to exist before the model load so the very first click can start it (the constructor only builds
// <audio> elements, so it is safe this early).
const audio = new SlotAudio();
try {
  if (localStorage.getItem('tgp-muted') === '1') audio.setMuted(true); // the sound setting from the splash
  if (localStorage.getItem('tgp-race-music-muted') === '1') audio.setRaceMusicMuted(true);
} catch {
  // storage blocked: sound starts on
}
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
const cornerVibe = { loadReady: true, throttleReady: true, prevThrottle: 0, cooldown: 0 };
for (const c of cars) c.mesh.traverse((o) => { if (o.isMesh) o.castShadow = true; });
scene.add(player.mesh, rival.mesh, ghost.mesh);
ghost.mesh.visible = false;

const hud = new Hud();
hud.showOverlay();
hud.canvas.style.display = 'none'; // the title screen comes first

const locator = new CarLocator(scene); // the yellow "this is your car" arrow
const laneCues = { player: new LaneCue(scene), rival: new LaneCue(scene) }; // the arrow ahead of a car changing lane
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
let pendingIndex = -1; // circuit being fetched/built
let loadToken = 0;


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
/**
 * @param {number} dt
 * @param {boolean} [followMesh] derive the car's position from the mesh instead of `car.u`. A replay poses the mesh
 *   but never advances `car.u`, so its shot has to be located from where the car actually is.
 */
function tvStep(dt, followMesh = false) {
  if (!tv.cams.length) return;
  const car = player;
  const u = followMesh || car.state !== 'running' ? track.nearestU(car.position, car.lane).u : car.u;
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
  if (!followMesh && car.state === 'running') {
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
  } else if (mode === 'overview' && glide && prev !== 'overview') {
    // Only OVERVIEW glides back to the fitted view. Without the `mode` guard, FOLLOW → TV started this tween too,
    // and because `tween` outranks every camera step in the frame loop the view drifted to the overview pose for
    // 0.6 s before tvStep could take over.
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

/**
 * The car the garage shows. It can be locked (you can look at every car); `playerModel` is the car you race with, and it
 * is always an open one.
 */
let garageCar = playerModel;

/**
 * A car picked during a race from the instructions overlay. It takes effect when the next race starts (see
 * applyPendingCar). null when nothing is pending.
 */
let pendingCar = null;

/** A car is open when the server's list says so. Offline, or before the server answers, every car is open. */
function isCarOpen(key) {
  if (server.status === 'offline' || !server.profile) return true;
  return server.profile.cars.includes(key);
}

/** Race days still to play before a locked car opens. Car i (0-based) opens on race day i - 2; the first three need none. */
function carDaysLeft(key) {
  const played = server.profile?.progress.daysPlayed ?? 0;
  return Math.max(0, CAR_KEYS.indexOf(key) - 2 - played);
}

/** Puts a car on the track for racing. Does not save it or check the lock. */
function setPlayerCar(key) {
  playerModel = key;
  swapCarModel(player, key);
}

/** Put a car on the player's choice. Guarded while a race is on, like the old garage buttons. */
function selectCarNow(key) {
  if (race.busy) return;
  garageCar = key;
  garagePreview.setModel(key);
  if (!isCarOpen(key)) {
    toast(`Unlocks after ${carDaysLeft(key)} race days`);
    refreshMenus();
    return;
  }
  setPlayerCar(key);
  saveCar(key);
  refreshMenus();
}

/** Saves the chosen car on the server. The car already races this visit even if the save fails. */
function saveCar(key) {
  if (server.status !== 'ready') return;
  postCar(key)
    .then((p) => {
      server.profile = p;
      refreshMenus();
    })
    .catch(() => {}); // the car still races this visit; it is just not saved
}

/**
 * Overlay pick: the car changes on the track at once, both between races and during one (the car keeps its place on
 * the slot, and its handling changes with the new model). A locked car is refused with the lock toast and is never stored.
 */
function pickNextCar(key) {
  if (!isCarOpen(key)) {
    toast(`Unlocks after ${carDaysLeft(key)} race days`);
    return;
  }
  pendingCar = null;
  if (!race.busy) {
    selectCarNow(key);
    return;
  }
  garageCar = key;
  garagePreview.setModel(key);
  setPlayerCar(key);
  saveCar(key);
  refreshMenus();
}

/** Applies a pending overlay pick. Called as a race starts and when the title screen comes back, never mid-race. */
function applyPendingCar() {
  if (!pendingCar || race.busy) return;
  const key = pendingCar;
  pendingCar = null;
  selectCarNow(key);
}

/** Start-up: the saved car when it is open; otherwise the first car, which is always open. */
function applySavedCar() {
  const saved = server.profile?.car;
  const pick = saved && isCarOpen(saved) ? saved : CAR_KEYS[0];
  garageCar = pick;
  setPlayerCar(pick);
  garagePreview.setModel(pick);
}

const title = mountTitle(
  {
    selectCar: (key) => selectCarNow(key),
    // Arrows in the garage: step through every car, locked ones too, wrapping round. selectCarNow refuses the locked ones.
    cycleCar: (d) => {
      const i = CAR_KEYS.indexOf(garageCar);
      selectCarNow(CAR_KEYS[(i + d + CAR_KEYS.length) % CAR_KEYS.length] ?? garageCar);
    },
    // Every circuit can be browsed and previewed; a locked one shows a padlock and cannot be raced.
    prev: () => stepRail(-1),
    next: () => stepRail(1),
    // A swipe suppresses the click that would play the arrow tick, so the swipe plays it itself.
    tick: () => audio.uiSound('tick'),
    pick: (i) => ((server.picked = true), selectCircuit(i)),
    setRival: (k) => race.setRival(k),
    setLaps: (n) => {
      if (n === 0 && race.mode === MODE.VS) return; // VS AI never runs an endless race
      race.setLaps(n);
    },
    start: () => beginRace(),
    toggleSound: () => toggleSound(),
    cycleQuality: () => {
      trackQuality = QUALITY_ORDER[(QUALITY_ORDER.indexOf(trackQuality) + 1) % QUALITY_ORDER.length];
      selectCircuit(activeIndex, { keepPreview: true }); // rebuilds the same circuit at the new detail; the preview keeps lapping
      refreshMenus();
    },
    /** SOLO (time trial) or VS AI. SOLO is QUALI only; VS AI needs a lap count. */
    setPlay: (m) => {
      const vs = m !== 'solo';
      race.setMode(vs ? MODE.VS : MODE.TT);
      if (vs && race.laps === Infinity) race.setLaps(3); // QUALI is not offered against the AI
      else if (!vs && race.laps !== Infinity) race.setLaps(0);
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
// CIRCUITS may be missing a retired circuit that is still in CIRCUIT_KEYS (Classic Figure-8 is off the rail for now);
// anything more than that out of step means unlocks will be wrong.
if (CIRCUITS.some((c) => !CIRCUIT_KEYS.includes(c.key)) || CIRCUITS.length < CIRCUIT_KEYS.length - 1) {
  console.error('CIRCUITS (track.js) and CIRCUIT_KEYS (shared/game.ts) are out of step: unlocks will be wrong.');
}
const server = { status: 'loading', profile: null, boards: new Map(), boardAt: new Map(), finishNote: [], scope: 'all', picked: false };
/** A lap time from a post, "x.xxx secs" or "m:ss.mmm", in seconds; null when it does not parse. */
function parseLapSecs(raw) {
  if (typeof raw !== 'string') return null;
  const secs = /^(\d{1,3})\.(\d{3}) secs$/.exec(raw);
  if (secs) return Number(`${secs[1]}.${secs[2]}`);
  const clock = /^(\d):([0-5]\d)\.(\d{3})$/.exec(raw);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]) + Number(clock[3]) / 1000;
  return null;
}
/** The challenge post's record: who launched it and their lap in seconds (the time to beat). */
const challengeRecord = (() => {
  const pd = context?.postData;
  return { user: typeof pd?.user === 'string' ? pd.user : '', secs: parseLapSecs(pd?.time) };
})();
const boardId = (circuitKey, scope = server.scope) => `${scope}:${circuitKey}`;
/** The universal record of the circuit on the table, in ms, once the hub has answered; null means "not loaded yet". */
let universalRecordMs = null;
/** The circuit on the table: its all-time record lap in seconds (the time to beat), or null while the board is loading. */
const recordSeconds = () => {
  // The universal record wins: it is the record for every subreddit. The local board stands in until the hub answers.
  if (universalRecordMs !== null) return universalRecordMs / 1000;
  const top = server.boards.get(boardId(CIRCUITS[activeIndex].key, 'all'))?.top?.[0];
  return top ? top.lapMs / 1000 : null;
};
/**
 * The record the boards just stored, taken from the finish response, so the HUD RECORD line, the ALL TIME RECORD
 * banner and the results card stop reading the value from before this finish. `recordUniversal: false` clears the
 * cached hub value and lets `recordSeconds()` fall back to the local board these handlers just refreshed.
 * The WORLD tab caches for 30 s, so its entry is dropped too and the next look refetches.
 */
function applyFinishRecord(circuitKey, r) {
  universalRecordMs = r.recordUniversal ? r.recordLapMs : null;
  server.boardAt.delete(boardId(circuitKey, 'world'));
}
/** The time to beat for this run in seconds: the accepted challenge's time when the run started from a challenge post on
 * the circuit on the table; null otherwise. */
const challengeRunSeconds = () => (challengeKey !== null && CIRCUITS[activeIndex].key === challengeKey ? challengeRecord.secs : null);
/** Lane the player starts a run in: lane 1 in a challenge quali (the record ghost runs lane 0 beside it), else lane 0. */
function challengeLane() {
  const onChallenge = challengeKey !== null && CIRCUITS[activeIndex].key === challengeKey;
  return onChallenge && race.laps === Infinity && race.mode === MODE.TT && race.recordGhost !== null ? 1 : 0;
}
/** Fetches the all-time board of the circuit on the table for the RECORD line on the dashboard. */
function loadRecordBoard() {
  const key = CIRCUITS[activeIndex].key;
  if (server.status === 'offline') return;
  fetchBoard(key, 'all')
    .then((b) => server.boards.set(boardId(key, 'all'), b))
    .catch((err) => console.warn('record: not loaded,', err.message));
}
/** Keys of the circuits open now. Offline (no Devvit server) everything is open; before the server answers, the first on the rail. */
const openKeys = () => {
  const open = server.status === 'offline' ? new Set(CIRCUITS.map((c) => c.key)) : new Set(server.profile?.open ?? [CIRCUITS[0].key]);
  if (challengeKey) open.add(challengeKey);
  return open;
};
/**
 * How many playable circuits are open. The retired Classic Figure-8 is still in CIRCUIT_KEYS (and so in the server's
 * open list) but not in CIRCUITS, so counting the raw set would show 41/40 once every track is unlocked.
 */
const openCount = () => {
  const open = openKeys();
  return CIRCUITS.filter((c) => open.has(c.key)).length;
};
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
  () => 'Unlock a circuit and keep it forever',
  () => 'Accept a challenge to unlock that circuit',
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
  updateChallengeNote();
  updateBootGreeting();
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
    // Top band, not the middle: the challenge banner and the title card live in the other two bands, so the logo
    // stays visible in the demo without ever sitting under either of them. CSS owns `top` and the transform.
    introLogo.style.left = `${Math.round(sf.x + sf.w / 2)}px`;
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

// One panel holds both sections: the leaderboard keeps the position it always had, and the pills on top switch
// between it and the personal panel. Phones keep the pills fixed top right and open the panel on that tab.
const boardPop = document.createElement('div');
boardPop.id = 'board-pop';
document.body.appendChild(boardPop);
boardPop.addEventListener('click', (e) => {
  if (e.target !== boardPop) return;
  closePanel();
});

const board = mountBoard((scope) => {
  server.scope = scope;
  loadBoard();
});
const profile = mountProfile();
board.el.insertBefore(profile.el, board.el.querySelector('.lb'));

const boardOpen = document.createElement('button');
boardOpen.id = 'board-open';
boardOpen.type = 'button';
boardOpen.tabIndex = -1;
boardOpen.textContent = 'BOARD';
boardOpen.setAttribute('aria-label', 'Leaderboard');

const profileOpen = document.createElement('button');
profileOpen.id = 'profile-open';
profileOpen.type = 'button';
profileOpen.tabIndex = -1;
profileOpen.textContent = 'YOU';
profileOpen.setAttribute('aria-label', 'Unlocked circuits and achievements');

const panelBtns = document.createElement('div');
panelBtns.id = 'panel-btns';
panelBtns.append(profileOpen, boardOpen);

/** Which section of the panel shows: the leaderboard, exactly as it looked before, until the player taps YOU. */
let panelSection = 'board';
function applyPanelSection() {
  const you = panelSection === 'you';
  profile.el.style.display = you ? 'flex' : 'none';
  const lb = board.el.querySelector('.lb');
  if (lb) lb.style.display = you ? 'none' : '';
}
/** Selecting a tab highlights it; nothing is highlighted until the player picks one. */
const openPanel = (which) => {
  panelSection = which;
  applyPanelSection();
  profileOpen.classList.toggle('on', which === 'you');
  boardOpen.classList.toggle('on', which === 'board');
  if (narrow.matches) boardPop.classList.add('on');
};
/** Closing the popup also clears the highlight: with nothing on screen, neither tab is selected. */
const closePanel = () => {
  boardPop.classList.remove('on');
  profileOpen.classList.remove('on');
  boardOpen.classList.remove('on');
};
profileOpen.addEventListener('click', () => openPanel('you'));
boardOpen.addEventListener('click', () => openPanel('board'));

const narrow = window.matchMedia('(max-width: 760px)');
// The pills live on <body>, never inside a card: that keeps them fixed at the top right at every size, above the
// panel popup, and out of #title's stacking context (it has pointer-events: none and z-index: 12).
document.body.appendChild(panelBtns);
const dockPanels = () => {
  if (narrow.matches) board.dock(boardPop, null);
  else board.dock(null, title.el);
};
dockPanels();
narrow.addEventListener('change', dockPanels);
applyPanelSection();

// Phones: the title card starts hidden under a "CLICK TO PLAY" bar, so the track preview fills the screen. "HIDE"
// puts it away again. Desktop keeps the card open all the time (the menu-closed style only applies on phones).
let menuOpen = false;
const menuPeek = document.createElement('button');
menuPeek.id = 'menu-peek';
menuPeek.type = 'button';
menuPeek.textContent = 'CLICK ANYWHERE FOR MENU';
menuPeek.addEventListener('click', () => {
  menuOpen = true;
  applyMenu();
});
document.body.appendChild(menuPeek);
// CHALLENGE banner: the circuit, its record time, and how it unlocks. Sits between the tip and the CLICK ANYWHERE bar.
/** Set by the DISMISS button. Stays true for the rest of this page session; a new page load shows the banner again. */
let challengeDismissed = false;
const challengeNote = document.createElement('div');
challengeNote.id = 'challenge-note';
const challengeCss = document.createElement('style');
challengeCss.textContent = `
#challenge-note { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 12; display: none;
  flex-direction: column; align-items: center; gap: 3px; min-width: min(74vw, 300px); padding: 10px 15px; box-sizing: border-box;
  border: 2px solid #c9d1dc; border-radius: 13px; background: rgba(5,6,10,0.85); box-shadow: 0 0 20px rgba(255,212,0,0.45);
  text-align: center; pointer-events: auto; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
  user-select: none; -webkit-user-select: none; transition: top .35s ease, transform .35s ease, box-shadow .08s; }
#challenge-note.raised { top: calc(env(safe-area-inset-top, 0px) + 8px); transform: translate(-50%, 0); }
/* Phones: the logo owns the top band, so the raised banner slides in just under it. */
@media (max-width: 760px) { #challenge-note.raised { top: calc(env(safe-area-inset-top, 0px) + 84px); } }
#challenge-note:active { scale: 0.97; box-shadow: 0 0 36px rgba(255,212,0,0.75); }
#challenge-note > span { pointer-events: none; }
#challenge-note .cn-tag { font: 700 13px 'GP Pixel', monospace; color: #ffd400; letter-spacing: .1em; }
#challenge-note .cn-name { font: 700 16px monospace; color: #fff; }
#challenge-note .cn-line { font: 700 12px monospace; color: #e8e2f5; }
#challenge-note .cn-how { font: 700 12px monospace; color: #ffd400; }
#challenge-note .cn-go { font: 700 13px monospace; color: #58d68d; letter-spacing: .06em; margin-top: 3px; }
#challenge-dismiss { position: fixed; left: 50%; transform: translateX(-50%); z-index: 12; display: none; padding: 5px 14px;
  font: 700 11px monospace; letter-spacing: .1em; color: #e8e2f5; background: rgba(5,6,10,0.55); border: 1px solid #c0c0c0;
  border-radius: 999px; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }`;
document.head.appendChild(challengeCss);
document.body.appendChild(challengeNote);
/** Tap the banner: QUALI (no lap limit, solo) on the advertised circuit, straight away. */
challengeNote.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.uiSound('click');
  startChallengeQuali();
});
// DISMISS sits under the banner and only hides it. It never starts the race.
const challengeDismiss = document.createElement('button');
challengeDismiss.id = 'challenge-dismiss';
challengeDismiss.type = 'button';
challengeDismiss.textContent = 'DISMISS';
challengeDismiss.setAttribute('aria-label', 'Dismiss challenge');
challengeDismiss.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.uiSound('click');
  challengeDismissed = true;
  updateChallengeNote();
});
document.body.appendChild(challengeDismiss);
async function startChallengeQuali() {
  const i = CIRCUITS.findIndex((c) => c.key === challengeKey);
  if (phase !== 'menu' || i < 0 || race.busy) return;
  if (activeIndex !== i) await selectCircuit(i);
  if (phase !== 'menu' || activeIndex !== i || pendingIndex >= 0) return;
  race.setMode(MODE.TT);
  race.setLaps(0); // QUALI: no lap limit
  refreshMenus();
  beginRace();
}
/** Fills the banner from the challenge post (circuit name and record time, checked on the splash) and the circuit kind. */
function updateChallengeNote() {
  const show = !!challengeKey && phase === 'menu' && !challengeDismissed;
  // Centre of the screen, sliding up to the top while the title menu is active (phase menu, title card open).
  challengeNote.classList.toggle('raised', phase === 'menu' && !title.el.classList.contains('menu-closed'));
  challengeNote.style.display = show ? 'flex' : 'none';
  challengeDismiss.style.display = show ? 'block' : 'none';
  if (!show) return;
  const pd = context?.postData;
  const name = CIRCUITS.find((c) => c.key === challengeKey)?.name ?? challengeKey;
  const time = typeof pd?.time === 'string' ? pd.time : '--';
  const user = challengeRecord.user;
  const isToday = server.profile?.todayCircuit === challengeKey;
  const lines = [
    ['cn-tag', 'ACCEPT CHALLENGE'],
    ['cn-name', name],
    ['cn-line', user ? `RECORD  u/${user}  ${time}` : `RECORD  ${time}`],
    ['cn-how', isToday ? 'Circuit of the day' : 'Unlock this circuit via the challenge'],
    ['cn-go', 'TAP TO PLAY NOW (QUALI)'],
  ];
  // Rebuilt only when the text changes: this runs several times a second, and a rebuild under a finger drops the tap.
  const key = lines.map(([, text]) => text).join('|');
  if (key !== challengeNote.dataset.text) {
    challengeNote.dataset.text = key;
    challengeNote.replaceChildren(...lines.map(([cls, text]) => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      return el;
    }));
  }
  // The DISMISS button sits under the banner's resting place. It is placed after the slide ends, not mid-move.
  placeChallengeDismiss();
}
/** Puts DISMISS just under the banner. Runs after the banner's slide, so the banner is at its resting place. */
function placeChallengeDismiss() {
  if (challengeDismiss.style.display === 'none') return;
  challengeDismiss.style.top = `${Math.round(challengeNote.getBoundingClientRect().bottom + 5)}px`;
}
challengeNote.addEventListener('transitionend', (e) => {
  if (e.target === challengeNote) placeChallengeDismiss();
});
/**
 * While the boot loader is still on screen, its text line greets the player once the Reddit name and progress are
 * known: "Welcome aboard" on a first visit, "Welcome back" otherwise. Does nothing once the loader is hidden or removed.
 * The name is set with textContent because it comes from Reddit.
 */
function updateBootGreeting() {
  const el = document.getElementById('boot-loader');
  const txt = el?.querySelector('.boot-txt');
  if (!el || !txt || !el.isConnected || el.style.display === 'none' || el.style.opacity === '0') return;
  const who = server.profile?.username;
  if (!who) return;
  const p = server.profile?.progress;
  const first = p?.daysPlayed === 0 || p?.lastDay == null;
  const text = first ? `Welcome aboard, ${who}` : `Welcome back, ${who}`;
  if (txt.textContent !== text) txt.textContent = text;
}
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
  if (t.closest('#chrome-foot, #panel-btns, #board-pop, #preview-cam, #menu-peek, #menu-hide')) return;
  collapseMenu();
});

// SOUND (left) and BEST LAPS (right) live on the title screen, outside the card, so they stay put when the card slides
// away. Phones put them in the title layer; desktop keeps them in the card.
const chromeFoot = title.el.querySelector('.foot');
chromeFoot.id = 'chrome-foot';
function placeChromeButtons() {
  const host = narrow.matches ? title.el : title.el.querySelector('.card');
  host.appendChild(chromeFoot);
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
introLogo.src = 'thumbtop-logo.png';
introLogo.alt = 'THUMBTOP GP';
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
  input.setPointerHeld(true, gasLimit, e.pointerId); // like holding Shift: full throttle, or the limiter's cap
  e.preventDefault();
});
const gasEnd = (e) => {
  if (e.pointerId !== gasPointer) return;
  gasPointer = -1;
  input.setPointerHeld(false);
};
// No pointer capture: window listeners catch the release even when the finger slides off the pad. Capture phase, so the
// race buttons' pointerup stopPropagation cannot hide a release that happens over a button. gasEnd ignores other ids and
// clears gasPointer, so a second call for the same press does nothing.
window.addEventListener('pointerup', gasEnd, true);
window.addEventListener('pointercancel', gasEnd, true);
gasPad.addEventListener('contextmenu', (e) => e.preventDefault()); // no long-press selection outline

/**
 * The world record of the circuit on the table when this player holds it. Cached per circuit so switching tracks
 * asks once, and never blocks the panel: the row simply appears when the answer lands.
 */
let worldHeld = null; // { tag, lapMs } when held, false when checked and not held, null while unknown
let worldHeldKey = '';
async function loadWorldHeld(circuitKey) {
  if (worldHeldKey === circuitKey) return;
  const me = server.profile?.username;
  if (server.status !== 'ready' || !me) return; // nothing cached yet: ask again once the profile lands
  worldHeldKey = circuitKey;
  worldHeld = null;
  const tag = CIRCUITS.find((c) => c.key === circuitKey)?.label ?? circuitKey;
  try {
    const w = await fetchWorldRecord(circuitKey);
    worldHeld = w.record && w.record.username === me ? { tag, lapMs: w.record.lapMs } : false;
  } catch {
    worldHeld = false;
  }
  renderBoard();
}

function renderBoard() {
  const p = server.profile;
  // Personal panel: the unlocked-circuits stats and the player's own achievements. Everything here comes straight off
  // the progress response (p.progress, p.cars, p.challenged) so the rows can never disagree with each other.
  const achievements = [
    { label: 'Days played', value: String(p?.progress?.daysPlayed ?? 0) },
    { label: 'Cars open', value: `${p?.cars?.length ?? CAR_KEYS.length}/${CAR_KEYS.length}` },
    { label: 'Challenges', value: String(p?.challenged?.length ?? 0) },
  ];
  if (worldHeld) {
    achievements.push({ label: `World record · ${worldHeld.tag}`, value: formatLapTime(worldHeld.lapMs / 1000) });
  }
  achievements.push({ label: '\u{1FA99} Coins', value: 'COMING SOON', mystery: true });
  profile.render({
    username: p?.username ?? '',
    unlocked: openCount(),
    total: CIRCUITS.length,
    nextUnlock: server.status !== 'ready' ? '' : playedToday() ? 'UNLOCKED' : 'OPEN',
    message: unlockMessage(),
    achievements,
  });
  // Leaderboard: the ranking list only.
  board.render({
    status: server.status,
    username: p?.username ?? null,
    circuit: CIRCUITS[activeIndex].name,
    scope: server.scope,
    today: p?.today ?? '',
    board: server.boards.get(boardId(CIRCUITS[activeIndex].key)) ?? null,
  });
  void loadWorldHeld(CIRCUITS[activeIndex].key);
}

const BOARD_FRESH_MS = 30_000;
/** The world record as the board shape the panel already renders: one row, or none until a subreddit sets one. */
async function loadWorldBoard(circuit) {
  const w = await fetchWorldRecord(circuit);
  return { circuit, scope: 'world', day: null, top: w.record ? [w.record] : [], me: null };
}
/** Load this sub's board or the world record for the circuit on the table (cached for a short while). */
async function loadBoard(force = false) {
  if (server.status !== 'ready') return;
  const circuit = CIRCUITS[activeIndex].key;
  const scope = server.scope;
  const id = boardId(circuit, scope);
  if (!force && Date.now() - (server.boardAt.get(id) ?? 0) < BOARD_FRESH_MS) return renderBoard();
  server.boardAt.set(id, Date.now());
  renderBoard();
  try {
    server.boards.set(id, scope === 'world' ? await loadWorldBoard(circuit) : await fetchBoard(circuit, scope));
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
 * slot 0 is today's track (the default), then tomorrow's and the days after that in calendar order, wrapping round.
 * Classic Figure-8 is off the rail for now, so the previous slot from today is the last track of the cycle.
 */
function railOrder() {
  const today = server.profile?.today ?? dayKey(new Date());
  const rail = [];
  for (let k = 0; k < 40; k++) {
    const i = CIRCUITS.findIndex((c) => c.key === circuitOfDay(today, k));
    if (i >= 0) rail.push(i);
  }
  return rail;
}
/** True when the key press goes to a text box, so the arrows should edit text, not change the track. */
function isTextField(target) {
  const tag = target && target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!(target && target.isContentEditable);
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
    updateBootGreeting();
    server.status = 'ready';
    applySavedCar();
    if (challengeKey) await enterChallenge(challengeKey);
    await postInfoLoaded;
    // Start on today's track, unless the player has already chosen one (a CHALLENGE post picks its own circuit).
    const t = challengeKey ? CIRCUITS.findIndex((c) => c.key === challengeKey) : postInfoIndex >= 0 ? postInfoIndex : todayIndex();
    if (!server.picked && t >= 0 && t !== activeIndex && t !== pendingIndex) selectCircuit(t);
  } catch (err) {
    console.warn('progress: offline,', err.message);
    server.status = 'offline';
  }
  refreshMenus();
  loadBoard(true);
  loadRecordBoard();
  syncRecordGhost();
}

/**
 * A CHALLENGE post: the circuit unlocks for this player for good (if it is not already unlocked), it is selected, and
 * the race is SOLO, where the start button reads CHALLENGE. If the save fails, the circuit still opens for this visit.
 */
async function enterChallenge(key) {
  race.setMode(MODE.TT);
  try {
    server.profile = await postChallenge(key);
  } catch (err) {
    console.warn('challenge: not saved,', err.message);
  }
}

/** Circuits in CHALLENGE mode for this player: saved on the server, plus the one this visit came in on. */
const challengedKeys = () => new Set([...(server.profile?.challenged ?? []), ...(challengeKey ? [challengeKey] : [])]);

/**
 * Record ghost: the circuit's record lap (the all-time fastest) is drawn in time trial and quali on every circuit.
 * Without one, your own best lap of the session is drawn. The universal record from the hub wins over this
 * subreddit's own, so every installation races the same record holder. Runs after every circuit change; a reply for
 * an earlier circuit is dropped.
 *
 * A player challenge post is the exception: it races against the lap that was posted, not against the record holder.
 */
async function syncRecordGhost() {
  const key = CIRCUITS[activeIndex].key;
  race.setRecordGhost(null);
  universalRecordMs = null;
  if (server.status !== 'ready') return;
  try {
    const g = await fetchGhost(key);
    if (CIRCUITS[activeIndex].key !== key) return; // a newer press superseded this one
    if (g.universal && g.lapMs !== null) universalRecordMs = g.lapMs;
    if (g.samples.length > 1) race.setRecordGhost(g.samples);
  } catch (err) {
    console.warn('ghost: record lap not loaded,', err.message);
  }
  if (context?.postData?.origin !== 'player') return; // only a player challenge has its own ghost
  try {
    const cg = await fetchChallengeGhost();
    if (CIRCUITS[activeIndex].key === key && cg.samples.length > 1) race.setRecordGhost(cg.samples);
  } catch (err) {
    console.warn('ghost: challenge lap not loaded,', err.message);
  }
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
      // Time trial: the fastest clean lap goes with the race, so the server can keep it as the record ghost.
      ghost: race.mode === MODE.TT && race.ghostBest ? race.ghostBest : undefined,
    });
    server.profile = r.progress;
    for (const b of [r.daily, r.allTime]) {
      server.boards.set(boardId(circuit.key, b.scope), b);
      server.boardAt.set(boardId(circuit.key, b.scope), Date.now());
    }
    applyFinishRecord(circuit.key, r);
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
    if (r.unlockedCar) {
      const car = CAR_MODELS[r.unlockedCar].name;
      lines.push(`NEW CAR UNLOCKED: ${car}`);
      toast(`New car unlocked: ${car}`);
    }
    server.finishNote = lines;
    deskResults.setNote(lines);
  } catch (err) {
    server.finishNote = [`Time not saved: ${err.message}`];
    deskResults.setNote(server.finishNote);
  }
  refreshMenus();
}
// A CHALLENGE post's circuit is already on the table: the first track build above uses it (no later selection needed).
// A post without postData in the game view (record, quali or won post): the server knows its circuit by post id.
let postInfoIndex = -1; // index of that circuit once the answer arrives; -1 otherwise
async function loadPostInfo() {
  try {
    const info = await fetchPostInfo();
    postInfoIndex = isCircuitKey(info.circuit) ? CIRCUITS.findIndex((c) => c.key === info.circuit) : -1;
    if (postInfoIndex >= 0 && !server.picked) selectCircuit(postInfoIndex);
  } catch (err) {
    console.warn('post info: not loaded,', err.message);
  }
}
const postInfoLoaded = challengeKey ? Promise.resolve() : loadPostInfo();
loadProgress();

// Free view: the camera orbits the track (right-drag) and zooms (wheel). The track and cars stay put.
const view = { free: false, yaw: 0, pitch: 0.6, dist: 1, dragging: false, pan: false, lastX: 0, lastY: 0, target: new THREE.Vector3() };
const TILT_MIN = 0.02; // near straight down
const TILT_MAX = 1.5; // near the horizon
// Start lights and the chequered flag, on top of the screen.
const signals = mountSignals({ onLamps: (mode, n, lit) => atmos.setStartLights(mode, n, lit) });
// Race dock: instructions, cameras, sound. Round buttons in the bottom-right corner. The corner arrow, big arrow and billboard switches are in the instructions overlay.
/** The banner preference of the screen you are on: the title/demo defaults on, a race defaults off. */
const billboardsShown = () => (phase === 'menu' ? billboardsMenu : billboardsRace);
function applyBillboards() {
  const on = billboardsShown();
  setBillboardsVisible(track, on);
  atmos.setBillboards(on);
}
function toggleBillboards() {
  if (phase === 'menu') billboardsMenu = !billboardsMenu;
  else billboardsRace = !billboardsRace;
  applyBillboards();
}
/** Overlay garage: a still picture of each car, rendered once (cars only turn on the title screen). */
const carStills = new Map();
function carStill(key) {
  let canvas = carStills.get(key);
  if (!canvas) {
    const still = new GaragePreview(renderer);
    still.setModel(key);
    still.acc = 1;
    still.update(0, renderer);
    canvas = still.canvas;
    carStills.set(key, canvas);
  }
  return canvas;
}

/** "?" text per part of the screen. Plain and short: a heading per block, then label and text rows. */
const HELP_TITLE = {
  title: 'TITLE SCREEN',
  sections: [
    { heading: 'CIRCUIT', rows: [['Pick', 'Arrows, swipe, or the Left and Right keys.'], ['Start', 'START, or Enter.']] },
    {
      heading: 'PLAY',
      rows: [
        ['SOLO', 'Race the clock alone.'],
        ['VS AI', 'Race one rival car.'],
        ['Laps', 'SOLO races QUALI (2 laps). VS AI races 3, 5 or 10.'],
      ],
    },
    {
      heading: 'GARAGE',
      rows: [
        ['Cars', 'The first three cars are open.'],
        ['Lock', 'One more car opens each race day. A locked car shows the days left.'],
      ],
    },
    {
      heading: 'CIRCUITS',
      rows: [
        ['Unlock', "The first finished race of each UTC day unlocks that day's circuit for good."],
        // ['Free', 'The Classic Figure-8 is free for everyone.'], // Figure-8 is off the rail for now
      ],
    },
    { heading: 'CHALLENGE', rows: [['Accept', 'Tap CHALLENGE on a fastest-lap post to race that circuit against its lap.']] },
  ],
};
const HELP_RACE = {
  title: 'RACE',
  sections: [
    {
      heading: 'DRIVE',
      rows: [
        ['Throttle', 'Hold Space or Up, or slide a finger or the mouse up and down. Gamepad: RT.'],
        ['GAS pad', 'On a phone, hold the GAS pad for full throttle.'],
        ['Grip', 'The bar on the screen edge. Amber or red: ease off before the next bend.'],
        ['Derail', 'Off the slot: the car tumbles for 0.6 s, then goes back on the slot.'],
        ['Lane', 'X, or the lane button on a phone, changes lane.'],
      ],
    },
    {
      heading: 'SIGNS',
      rows: [
        ['Corner arrow', 'Points at the next corner.'],
        ['Big arrow', 'A yellow arrow over your car. I shows it again. The switch is in the i overlay.'],
      ],
    },
    {
      heading: 'CAMERAS',
      rows: [['Camera', 'C cycles the modes. The camera button lists OVERVIEW, TV, CHASE, FREE and preset views.']],
    },
    {
      heading: 'QUALI',
      rows: [['Run', 'A quali run is 2 laps. Then the QUALI menu offers IMPROVE or POST CHALLENGE.']],
    },
  ],
};
const HELP_QUALI_MENU = {
  title: 'QUALI MENU',
  sections: [
    {
      heading: 'OPTIONS',
      rows: [
        ['IMPROVE', 'Two more laps from the start line.'],
        ['BACK TO MENU', 'Leave the run and return to the title screen.'],
        ['POST CHALLENGE', 'Posts your best lap as a challenge anyone can accept.'],
        ['POST WIN', 'Only after you beat a challenge. Posts that you won.'],
      ],
    },
  ],
};
/** The same menu help without the two publish rows, for a subreddit that turned challenge posts off. */
const HELP_QUALI_MENU_NO_POSTS = {
  title: 'QUALI MENU',
  sections: [
    {
      heading: 'OPTIONS',
      rows: [
        ['IMPROVE', 'Two more laps from the start line.'],
        ['BACK TO MENU', 'Leave the run and return to the title screen.'],
        ['POSTS', 'Challenge posts are disabled by this subreddit.'],
      ],
    },
  ],
};
const HELP_RESULTS = {
  title: 'RESULTS',
  sections: [
    {
      heading: 'BOARDS',
      rows: [
        ['This sub', 'The fastest laps set in this subreddit on this circuit.'],
        ['World', 'The world record: the fastest lap on this circuit across every subreddit.'],
        ['Record', 'The RECORD line always shows the world record.'],
        ['Challenge', 'A challenge is a fastest-lap post. Beat its lap to win it.'],
      ],
    },
  ],
};

/** The "?" text for the part of the screen shown now: quali menu, results card, race, or the title screen. */
function getHelpText() {
  if (qualiMenu.open) return challengePostsAllowed() ? HELP_QUALI_MENU : HELP_QUALI_MENU_NO_POSTS;
  if (deskResults.open) return HELP_RESULTS;
  if (phase === 'race') return HELP_RACE;
  return HELP_TITLE;
}

const dock = mountDock({
  getHelpText,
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
  toggleMusic: () => toggleMusic(),
  isRaceMusicMuted: () => audio.raceMusicMuted,
  onCornerArrow: () => toggleCornerArrow(),
  cornerArrowOn: () => cornerOn,
  onBigArrow: () => toggleBigArrow(),
  bigArrowOn: () => bigArrowOn,
  onBillboards: toggleBillboards,
  billboardsOn: billboardsShown,
  // Garage in the overlay: every car in order, with the lock state. The car the next race uses is the pending pick, or
  // the car on the track when nothing is pending.
  garage: {
    cars: () => CAR_KEYS.map((k) => ({ key: k, name: CAR_MODELS[k].name, open: isCarOpen(k), days: carDaysLeft(k) })),
    current: () => pendingCar ?? playerModel,
    pick: (key) => pickNextCar(key),
    still: (key) => carStill(key),
  },
  exit: () => enterMenu(),
});
const deskResults = mountResults({
  again: () => startRace(),
  exit: () => enterMenu(),
});
dock.show(true, true); // the title screen opens with only the "?" button

let sessionBest = null; // fastest lap of this run (drives the SESSION BEST banner)
let runRecord = false; // a lap in this run beat the all-time record
let challengeBeaten = false; // the CHALLENGE BEATEN banner has shown for this run (reset in startRace)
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
    const recordBefore = recordSeconds(); // read before a server refresh can replace the all-time board
    recorder.mark(who === 'player' ? 0 : 1);
    let horn = false;
    if (who === 'player' && t > 1 && (sessionBest === null || t < sessionBest)) {
      const beatsRecord = recordBefore !== null && t < recordBefore;
      sessionBest = t;
      if (beatsRecord) runRecord = true;
      if (beatsRecord) {
        audio.recordHorn(); // a record gets the stadium horn instead of the lap chime
        horn = true;
      }
      showBestFlash(t, beatsRecord ? 'ALL TIME RECORD' : 'SESSION BEST');
      if (race.laps === Infinity) submitQuali(t);
    }
    if (!horn) audio.chime();
    // CHALLENGE: the first player lap faster than the challenge time gets one banner per run.
    const challengeSecs = challengeRunSeconds();
    if (who === 'player' && challengeSecs !== null && t > 1 && t < challengeSecs && !challengeBeaten) {
      challengeBeaten = true;
      showBestFlash(t, 'CHALLENGE BEATEN');
    }
    // QUALI: the run pauses after its second lap, and the player chooses IMPROVE or POST CHALLENGE.
    if (who === 'player' && race.laps === Infinity && race.lap.player.count === QUALI_LAPS) showQualiMenu();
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
let qualiReplay = false; // a replay is looping behind the quali menu instead of leaving a still frame

/** A small message that fades out (a newly unlocked circuit). */
const bestFlashEl = document.createElement('div');
bestFlashEl.id = 'best-flash';
document.body.appendChild(bestFlashEl);
let bestFlashTimer = 0;
/** Banner messages waiting to show, in order: { t, label }. Each one shows for BANNER_MS, so a record and a challenge
 * win in the same run both show, one after the other. */
const bannerQueue = [];
const BANNER_MS = 1600;
let bannerShowing = false;
/** A new best lap of this run: a flashing banner. label is SESSION BEST, ALL TIME RECORD or CHALLENGE BEATEN. Banners queue. */
function showBestFlash(t, label = 'SESSION BEST') {
  bannerQueue.push({ t, label });
  if (!bannerShowing) nextBestFlash();
}
/** Shows the next queued banner for BANNER_MS; hides the banner when the queue is empty. */
function nextBestFlash() {
  const item = bannerQueue.shift();
  if (!item) {
    bannerShowing = false;
    bestFlashEl.style.display = 'none';
    return;
  }
  bannerShowing = true;
  const mm = Math.floor(item.t / 60);
  const ss = (item.t % 60).toFixed(3).padStart(6, '0');
  bestFlashEl.textContent = `${item.label}  ${mm}:${ss}`;
  bestFlashEl.style.display = 'block';
  clearTimeout(bestFlashTimer);
  bestFlashTimer = setTimeout(nextBestFlash, BANNER_MS);
}
/** QUALI: each new best lap goes to the leaderboard as a one-lap result. */
function submitQuali(t) {
  const circuit = CIRCUITS[activeIndex];
  if (!circuit || server.status !== 'ready' || !server.profile?.username) return;
  const ms = Math.round(t * 1000);
  postFinish({
    circuit: circuit.key,
    laps: 1,
    bestLapMs: ms,
    totalMs: ms,
    // A new session best that is clean carries its ghost, so the server can keep it as the record ghost.
    ghost: race.ghostBest && race.ghostTime === t ? race.ghostBest : undefined,
  })
    .then((r) => {
      for (const b of [r.daily, r.allTime]) {
        server.boards.set(boardId(circuit.key, b.scope), b);
        server.boardAt.set(boardId(circuit.key, b.scope), Date.now());
      }
      applyFinishRecord(circuit.key, r);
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

const QUALI_LAPS = 2; // a quali run is two laps; then the QUALI menu offers IMPROVE or POST CHALLENGE

/** m:ss.mmm for the QUALI menu and the posted-time toast. */
function formatLapTime(t) {
  const mm = Math.floor(t / 60);
  const ss = (t % 60).toFixed(3).padStart(6, '0');
  return `${mm}:${ss}`;
}

/** This subreddit's moderators allow players to publish challenge posts. Missing flags (offline, older server) mean yes. */
const challengePostsAllowed = () => server.profile?.features?.userChallengePosts ?? true;

const qualiMenu = mountQualiMenu({
  improve: () => {
    qualiMenu.hide();
    stopReplay();
    race.reset();
    startRace(); // another quali run from the start line
  },
  exit: () => enterMenu(),
  win: () => {
    // POST WIN: the player's best lap of this run beat the challenge lap. The launcher's name and lap come from the post.
    if (!challengePostsAllowed()) return Promise.resolve();
    const circuit = CIRCUITS[activeIndex];
    const best = race.lap.player.anyBest;
    const launcherSecs = challengeRunSeconds();
    if (!circuit || best === null || launcherSecs === null || !challengeRecord.user) return Promise.resolve();
    return postChallengeWon(circuit.key, Math.round(best * 1000), challengeRecord.user, Math.round(launcherSecs * 1000))
      .then(() => {
        qualiMenu.markWinPosted();
        toast('Win posted');
      })
      .catch((err) => toast(err.message || 'Could not post the win'));
  },
  post: () => {
    if (!challengePostsAllowed()) return Promise.resolve();
    const circuit = CIRCUITS[activeIndex];
    const best = race.lap.player.anyBest;
    if (!circuit || best === null) return Promise.resolve();
    const lapMs = Math.round(best * 1000);
    // The ghost of the lap being posted, so the player who accepts races against this challenger.
    const ghost = race.ghostBest && race.ghostTime === best ? race.ghostBest : undefined;
    return postQualiPost(circuit.key, lapMs, ghost)
      .then(() => {
        qualiMenu.markPosted();
        toast(`Posted: ${formatLapTime(best)}`);
      })
      .catch((err) => {
        // A second post on this circuit today is refused by the server (429); the server says so.
        toast(err.status === 429 ? err.message : 'Could not post, try again');
      });
  },
});

/** Pauses the quali run on its second lap and opens the menu with the best finished lap of the run (derailed or not). */
function showQualiMenu() {
  race.hold();
  const best = race.lap.player.anyBest;
  let text = best === null ? 'no lap finished yet' : `BEST LAP  ${formatLapTime(best)}`;
  // A challenge run is judged against the record lap of the challenge post, on the same circuit.
  const onChallenge = challengeKey !== null && CIRCUITS[activeIndex]?.key === challengeKey;
  if (best !== null && onChallenge && challengeRecord.secs !== null) {
    const who = challengeRecord.user ? `u/${challengeRecord.user}` : 'the record';
    text += best < challengeRecord.secs
      ? ` · CHALLENGE WON against ${who}`
      : ` · CHALLENGE NOT WON yet (record ${formatLapTime(challengeRecord.secs)} by ${who})`;
  }
  const wonChallenge = best !== null && challengeRunSeconds() !== null && best < challengeRunSeconds();
  const achievements = [];
  if (best !== null) {
    achievements.push({ label: 'SESSION BEST', value: formatLapTime(best) });
    if (runRecord) achievements.push({ label: 'ALL TIME RECORD', value: formatLapTime(best) });
  }
  if (wonChallenge) achievements.push({ label: 'CHALLENGE WON', value: formatLapTime(best) });
  // POST WIN: only for a won challenge run whose launcher name is known, and only where posting is allowed.
  const allowed = challengePostsAllowed();
  const canWin = wonChallenge && !!challengeRecord.user && allowed;
  qualiMenu.show(text, best !== null, canWin, achievements, allowed);
  // Replay the run behind the menu instead of leaving a still frame. The recorder already holds both laps, and
  // looping it keeps the screen moving while the player decides. No SKIP bar: the quali menu is the UI here.
  if (!replay.active && replay.start(recorder, 0, true)) {
    qualiReplay = true;
    tween = null;
    tv.cur = -1; // force an immediate cut to the right trackside shot instead of easing from a stale aim
    tv.held = 0;
    spectator.cancel();
    replayUi.show(false);
    hud.canvas.style.display = 'none';
    setReplayChrome(false);
  }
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
  // GP (a lap limit, not quali): the finishing place and the track record, two lines on the results card.
  const gpLines = result.laps === Infinity ? [] : [
    `FINISHED ${result.winner === 'player' ? 'P1' : 'P2'}`,
    `RECORD ${recordSeconds() == null ? '--' : formatLapTime(recordSeconds())}`,
  ];
  deskResults.show(result, CIRCUITS[activeIndex].label, server.finishNote, gpLines);
}

/** The race buttons and panels step aside while the replay plays. */
function setReplayChrome(on) {
  dock.show(on && phase === 'race');
}

function stopReplay(showResults = false) {
  qualiReplay = false;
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

/**
 * The right-hand panel takes the size of the title card beside it. That card sizes itself from its content, so copying
 * width and height keeps the two boxes identical — and because the panel's box is then fixed rather than content
 * driven, switching YOU / BOARD no longer resizes either of them. `box-sizing: border-box` is applied inline so the
 * copied values are outer measurements: without it the panel's content box would be set instead and it would come out
 * padding + border taller than the card it is meant to match.
 */
function matchPanelHeight() {
  if (narrow.matches) {
    // Phones: the panel lives in a popup and sizes to its content.
    board.el.style.boxSizing = '';
    board.el.style.width = '';
    board.el.style.height = '';
    return;
  }
  const left = title.el.querySelector('.card');
  const w = left ? left.offsetWidth : 0;
  const h = left ? left.offsetHeight : 0;
  if (!w || !h) return; // hidden (racing, or still loading): leave it alone and re-measure next refresh
  board.el.style.boxSizing = 'border-box';
  board.el.style.width = `${Math.round(w)}px`;
  board.el.style.height = `${Math.round(h)}px`;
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
    garageCar,
    lockedCar: isCarOpen(garageCar) ? null : garageCar,
    unlockDays: carDaysLeft(garageCar),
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
    challenge: race.mode === MODE.TT && challengedKeys().has(CIRCUITS[activeIndex].key),
  };
  title.refresh(s);
  dock.refresh();
  // The panel (both sections of it) and its tab pills sit on the title screen only.
  board.show(phase === 'menu');
  panelBtns.style.display = phase === 'menu' ? 'flex' : 'none';
  applyMenu();
  if (phase === 'menu') renderBoard();
  matchPanelHeight();
  updateLock();
}

/** START on the title screen: straight to the countdown. The view fits itself, so there is no camera setup step. */
function beginRace() {
  if (race.busy || !isOpen(activeIndex)) return;
  applyPendingCar();
  audio.ensure();
  rivalModel = pickRivalModel();
  swapCarModel(rival, rivalModel);
  if (race.mode !== MODE.VS) rival.mesh.visible = false; // no rival car in solo or quali
  // Guard: VS AI needs a lap count (an endless race never finishes) and SOLO is QUALI only.
  if (race.mode === MODE.VS && race.laps === Infinity) race.setLaps(3);
  else if (race.mode !== MODE.VS && race.laps !== Infinity) race.setLaps(0);
  enterRacePhase();
  startRace();
}

/** The race screen: HUD, exit button and race controls appear. */
function enterRacePhase() {
  stopPreview(false);
  audio.ensure();
  phase = 'race';
  applyBillboards(); // banners are off while racing, whatever the title preference is
  setCamMode('chase', false); // the race opens behind the player's car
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
// The second preview car runs a shade slower with more throttle jitter, so the player reels it in and the two keep
// trading places instead of one disappearing around the circuit.
const previewAi2 = new AiDriver(track, { ...AI_PROFILES.rookie, top: AI_PROFILES.rookie.top * (PREVIEW_PACE - 0.02), brake: AI_PROFILES.rookie.brake * PREVIEW_PACE, jitter: 0.06 });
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
  previewAi2.setTrack(track);
  player.resetLane();
  player.placeOnTrack(0);
  // The rival starts just ahead, in view of the chase camera, so the demo opens with both cars on screen.
  rival.resetLane();
  rival.placeOnTrack(0.04);
  rival.mesh.visible = true;
  setPreviewCam(0);
}
function stopPreview(glide = true) {
  previewIdle = 0;
  if (!previewOn) return;
  previewOn = false;
  rival.mesh.visible = race.mode === MODE.VS; // the preview car is only there while previewing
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
  qualiMenu.hide();
  stopReplay();
  resetCornerVibe();
  race.reset();
  applyPendingCar(); // no race is on any more, so a car picked in the overlay applies now
  player.resetLane();
  rival.resetLane();
  player.placeOnTrack(0);
  rival.placeOnTrack(0);
  spectator.cancel();
  deskResults.hide();
  phase = 'menu';
  applyBillboards(); // banners are back on for the title and the demo
  hud.canvas.style.display = 'none'; // the telemetry HUD belongs to the race and the results, not the title
  if (camMode !== 'overview') setCamMode('overview', false);
  audio.stopRaceMusic();
  audio.setMusic(true);
  title.show(true);
  dock.show(true, true); // title: only the "?" button (the race buttons are for the race)
  refreshMenus();
  loadBoard(); // the board may have changed while racing (cached for a short while)
  fitFrame(); // the title card is back: fit the track beside or above it
  layoutSig = layoutSignature();
  swayT = 0;
  tweenTo(home.pos, home.center, 0.9);
}

let revealTimer = 0; // holds the lights for the session's first start while the "?" labels are shown
let firstStartReveal = true; // the labels show before the first start of the page visit only
const RACE_INTRO_SKIP = 0.56; // pickup before the 8-beat intro, so its drop lands on 0 / green

function resetCornerVibe() {
  cornerVibe.loadReady = true;
  cornerVibe.throttleReady = true;
  cornerVibe.prevThrottle = 0;
  cornerVibe.cooldown = 0;
}

function startRace() {
  if (revealTimer) {
    clearTimeout(revealTimer);
    revealTimer = 0;
    hideReveal();
  }
  if (phase === 'race' && firstStartReveal) {
    // The race controls show on the frame after the race phase starts, so the labels are measured after a short wait.
    revealTimer = setTimeout(openStartReveal, 150);
    return;
  }
  launchRace();
}

/** Opens the "?" labels for the session's first start, then starts the lights 2 s later. */
function openStartReveal() {
  revealTimer = 0;
  if (phase !== 'race') return;
  if (isRevealOpen() || !revealButtons()) {
    launchRace();
    return;
  }
  firstStartReveal = false;
  revealTimer = setTimeout(() => {
    revealTimer = 0;
    hideReveal();
    launchRace();
  }, 2000);
}

function launchRace() {
  if (race.busy) return;
  applyPendingCar();
  sessionBest = null;
  runRecord = false;
  challengeBeaten = false;
  audio.ensure();
  pendingResult = null;
  stopReplay();
  resetCornerVibe();
  recorder.clear();
  player.homeLane = challengeLane(); // a challenge quali starts the player beside the record ghost
  audio.startRaceMusic(RACE_INTRO_SKIP); // the 8-beat intro runs under the 3-2-1 countdown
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

function toggleMusic() {
  audio.toggleRaceMusic();
  try {
    localStorage.setItem('tgp-race-music-muted', audio.raceMusicMuted ? '1' : '0');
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
    if (gasPointer === -1) input.setPointerHeld(false); // the second finger stops a canvas throttle; GAS keeps running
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
  if (input.pointerHeld && e.pointerId === input.throttlePointer && !(e.buttons & 1)) input.setPointerHeld(false); // left button released
  if (input.pointerHeld && e.pointerId === input.throttlePointer && touches.size < 2) {
    input.setPointerHeld(true, throttleAt(e.clientY), e.pointerId);
    return;
  }
});
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || phase !== 'race') return; // the menu has no car to drive
  if (gasPointer !== -1) return; // GAS holds the throttle; a touch on the track must not take it over
  if (touches.size >= 2) return; // the second finger is a camera gesture
  input.setPointerHeld(true, throttleAt(e.clientY), e.pointerId);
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
const svgIcon = (body) => `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${body}</svg>`;
// Camera button icon: Font Awesome "video" (solid), drawn at its own viewBox so the shape keeps its proportions.
const ICON_EYE = `<svg viewBox="0 0 ${faVideo.icon[0]} ${faVideo.icon[1]}" aria-hidden="true" focusable="false"><path fill="currentColor" d="${faVideo.icon[4]}"/></svg>`;
const ICON_LANE = svgIcon('<path d="M7 17h28M29 11l7 6-7 6M41 31H13M19 25l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>');
const ctlWrap = document.createElement('div');
ctlWrap.id = 'race-ctl';
document.body.appendChild(ctlWrap);
/**
 * A round race button. The action runs on pointerdown, the moment the finger lands, so a tap does not wait for a click.
 * The click handler is only a fallback for keyboard use: a click that follows a pointerdown on this button is ignored.
 */
function ctlButton(id, label, icon, action) {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.tabIndex = -1;
  b.innerHTML = icon;
  b.setAttribute('aria-label', label);
  let pressSeen = false; // a pointerdown just ran the action, so the click that follows must not run it again
  let pressTimer = 0;
  const run = () => {
    audio.uiSound('click'); // a short blip on each press (silent when sound is muted)
    action();
  };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault(); // no text selection on a press
    if (e.button !== 0) return;
    pressSeen = true;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { pressSeen = false; }, 400);
    run();
  });
  b.addEventListener('click', () => {
    if (pressSeen) {
      pressSeen = false;
      clearTimeout(pressTimer);
      return;
    }
    run();
  });
  b.addEventListener('pointerup', (e) => e.stopPropagation()); // a tap must not release the throttle
  b.addEventListener('contextmenu', (e) => e.preventDefault()); // no long-press selection outline (Android)
  ctlWrap.appendChild(b);
  return b;
}
/** Camera button: the same cycle as the C key. Free view is not in the cycle: the next tap goes to OVERVIEW. */
function cycleRaceCam() {
  const i = CAM_ORDER.indexOf(camMode);
  setCamMode(CAM_ORDER[(i + 1) % CAM_ORDER.length]);
}
const camBtn = ctlButton('cam-btn', 'Switch camera', ICON_EYE, cycleRaceCam);
const laneBtn = ctlButton('lane-btn', 'Change lane', ICON_LANE, changeLaneNow);
/** Corner arrow: shows or hides the next-corner arrow over the track. Switched in the instructions overlay. */
function toggleCornerArrow() {
  cornerOn = !cornerOn;
}
// Big arrow: keeps the yellow "this is your car" arrow over your car for as long as it is on (any camera). Switched in the instructions overlay.
const ICON_BIG = svgIcon('<path d="M19 6h10v18h9L24 42 10 24h9z" fill="#ffd400" stroke="#ffd400" stroke-width="5" stroke-linejoin="round"/>');
function toggleBigArrow() {
  bigArrowOn = !bigArrowOn;
  if (!bigArrowOn) locator.hide();
}
// Small round buttons in the lane row: the big yellow arrow for 2 s, and R (starts the quali run again).
const ICON_RESET = svgIcon('<text x="24" y="33" text-anchor="middle" font-family="monospace" font-weight="700" font-size="26" fill="currentColor">R</text>');
/** Shows the yellow "this is your car" arrow over your car for 2 s, whatever the camera. Race only. */
function flashCarArrow() {
  if (phase !== 'race' || replay.active) return;
  locateManual = true;
  locator.flash(2);
}
/** R: starts the quali run again from the start line, as IMPROVE does. Only in a quali run (no lap limit). */
function resetQualiRun() {
  if (phase !== 'race' || replay.active || race.laps !== Infinity) return;
  race.reset();
  startRace();
}
const arrowBtn = ctlButton('arrow-btn', 'Show my car for 2 seconds', ICON_BIG, flashCarArrow);
const resetBtn = ctlButton('reset-btn', 'Reset the quali run', ICON_RESET, resetQualiRun);
const ctlStyle = document.createElement('style');
ctlStyle.textContent = `
#race-ctl { position: fixed; left: 12px; bottom: 12px; z-index: 8; display: none; width: 240px; height: 180px; pointer-events: none; }
#race-ctl button { position: absolute; width: 84px; height: 84px; box-sizing: border-box; padding: 20px; border-radius: 50%;
  border: 2px solid rgba(255,255,255,0.55); background: transparent; color: rgba(255,255,255,0.85); cursor: pointer; pointer-events: auto;
  display: grid; place-items: center; touch-action: none; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
#race-ctl button:active { background: rgba(255,255,255,0.12); }
#race-ctl svg { width: 100%; height: 100%; transition: transform .15s; pointer-events: none; }
#cam-btn { left: 0; bottom: 96px; }
#lane-btn { left: 0; bottom: 0; }
/* Small round buttons: 75% of the 84px lane button (63px). Full selector (#race-ctl #id) so they beat the base button rule.
   Same bottom line as the lane button (bottom: 0), 8px gap after it and after each other. */
#race-ctl #arrow-btn, #race-ctl #reset-btn { width: 63px; height: 63px; padding: 15px; bottom: 0; }
#race-ctl #arrow-btn { left: 92px; }
#race-ctl #reset-btn { left: 163px; }
#dock .camwrap { display: none !important; }`;
document.head.appendChild(ctlStyle);
let cornerAcc = 0;
/** Slide the player's car to the other lane (the lane button or the X key). Only during a race. */
let carsMet = false; // the two cars are side by side: the pot-pot horn is due once per meeting
let passSide = 0; // which car was ahead last (+1 player, -1 rival), for the passing horn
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
  // "BRAKE! BEND AHEAD" is up and the player is still on the gas: flick the fill at 2 Hz so the warning cannot be
  // missed. At full throttle safeRatio shoots past 0.95 almost immediately, so the blink has to cover the red zone
  // too — each zone blinks orange against its own base colour (green on the warning, red near a derail) and lifting
  // stops it before safeRatio has time to fall.
  const warn = !off && r > 0.85 && throttle > 0.5;
  const blink = warn && Math.floor(performance.now() / 250) % 2 === 0;
  const base = off || r > 0.95 ? '#ff4d3d' : r > 0.85 ? '#f5a623' : '#58d68d';
  triggerFill.style.background = blink ? '#f5a623' : warn && r <= 0.95 ? '#58d68d' : base;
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
  else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && phase === 'menu' && !isTextField(e.target)) {
    // Title screen: the arrows change the track, like the circuit arrows. In a race they do nothing.
    e.preventDefault(); // keeps the page from scrolling
    audio.uiSound('tick');
    stepRail(e.code === 'ArrowLeft' ? -1 : 1);
  }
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
    setBillboardsVisible(next, billboardsShown());
    scene.add(next.group);
    const old = track;
    track = next;
    spectator.setTrack(track, TABLE_Y);
    for (const c of cars) c.setTrack(track);
    ghost.setTrack(track);
    race.setTrack(track);
    hazards.setTrack(track);
    atmos.setTrack(track, TABLE_Y, world);
    atmos.setBillboards(billboardsShown());
    old.dispose();
    activeIndex = i;
    loadBoard();
    loadRecordBoard();
    if (previewOn) {
      previewAi.setTrack(track); // the preview keeps lapping the rebuilt circuit
      previewAi2.setTrack(track);
    }
    refit();
    if (window.__slot) window.__slot.track = track;
  } catch {
    // keep the current track if the new geometry could not be built
  }
  pendingIndex = -1;
  refreshMenus();
  syncRecordGhost();
}

const unlock = (e) => {
  audio.ensure();
  if (startsRace(e)) return; // the challenge CTA and START jump straight to the race: no title soundtrack
  if (phase === 'menu') audio.setMusic(true); // first gesture starts the title soundtrack
};
installUnlock = unlock; // the capture listener above now runs this on every click and keypress

// UI sounds: buttons click, arrows tick, picks chime, START rises. One delegated listener covers the menu, the race
// dock, the instructions overlays, spectator/replay, and the popups that sit outside #title. #race-ctl is not listed:
// its buttons play their own click in ctlButton.
const SOUND_HOSTS =
  '#title, #chooser, #results, #dock, #help-pop, #help-ctx, #spectator, #replay-ui, #quali-menu, #garage-pop, ' +
  '#board-pop, #camflip, #locate, #menu-peek';
document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  const pick = t.closest('.gpic'); // the instructions car preview is a div, not a button
  const b = pick ? null : t.closest('button');
  const hit = pick || b;
  if (!hit || !hit.closest(SOUND_HOSTS)) return;
  if (pick || b.closest('#chooser')) audio.uiSound('select');
  else if (
    b.dataset.act === 'prev' || b.dataset.act === 'next' || b.dataset.act === 'smaller' ||
    b.dataset.act === 'bigger' || b.dataset.g === 'prev' || b.dataset.g === 'next'
  ) audio.uiSound('tick');
  else if (b.dataset.act === 'start') audio.uiSound('go');
  else audio.uiSound('click');
});
// The soundtrack may not have started yet: a click that landed before this module finished evaluating never reached
// our listeners, and the replay after the model load runs outside a user activation. Either way the frame now has a
// sticky user activation (or a recorded gesture), which is all the browser needs to allow playback — so start it here
// instead of waiting for yet another click. `firstWasRace` keeps the challenge/START case out.
if (!firstWasRace && (firstGesture || navigator.userActivation?.hasBeenActive)) unlock();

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
    // Quali has no lap limit (Infinity), so the HUD shows the quali lap count instead.
    lapsShown: race.laps === Infinity ? QUALI_LAPS : race.laps,
    // The circuit's record lap to beat (seconds), from the all-time board. Null until that board has loaded.
    record: recordSeconds(),
    // The accepted challenge's time to beat, only on a challenge run (null otherwise).
    challengeSeconds: challengeRunSeconds(),
    throttle: hudThrottle,
    muted: audio.muted,
    standing: race.standing(),
    showRival: vs,
    player: {
      speed: meCar.speed,
      lap: Math.min(race.lap[me].count + 1, race.laps === Infinity ? QUALI_LAPS : race.laps),
      lapTime: lapTime(me),
      bestLap: race.sessionBest,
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
const CAM_LABEL = { overview: 'OVERVIEW', chase: 'FOLLOW', tv: 'TV', free: 'FREE' };
const fpsEl = document.createElement('div');
fpsEl.id = 'fps-test';
Object.assign(fpsEl.style, { position: 'fixed', left: '8px', bottom: '2px', zIndex: '20', font: '700 11px monospace', color: '#e8e2f5',
  background: 'rgba(5,6,10,0.6)', padding: '2px 6px', borderRadius: '5px', pointerEvents: 'none' });
fpsEl.textContent = CAM_LABEL[camMode] ?? camMode; // the camera name only: no build label, no fps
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
    fpsEl.textContent = CAM_LABEL[camMode] ?? camMode; // refreshed only to keep the camera name current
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
  } else if (replay.tvCam) {
    // The quali replay rides the trackside cameras instead of the winner's cockpit.
    tvStep(dt, true);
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
  // READY is free practice in the menu, but in the race phase it only exists while the first-start reveal is up
  // (150 ms + 2 s before the lights). Passing input through there let the car creep off the line and snap back.
  const th = race.throttles(dt, phase === 'race' && race.state === 'READY' ? 0 : state.throttle);
  // Title preview: count the seconds the choice has stayed put, then let the car lap on its own.
  if (phase === 'menu' && pendingIndex < 0 && !previewSkip && (PREVIEW_AUTO || previewForce)) {
    previewIdle += dt;
    if (!previewOn && previewIdle >= PREVIEW_IDLE) startPreview();
    if (previewOn && player.state !== 'running') stopPreview(); // never expected (the AI keeps under the limit)
  } else if (previewOn && phase !== 'menu') stopPreview(); // the title preview ends only when leaving the title
  player.update(dt, previewOn ? previewAi.throttle(player, dt) : th.player);
  // The title preview drives two cars so they overtake; in a race only VS drives the rival.
  let rivalThrottle = 0;
  if (previewOn) rivalThrottle = previewAi2.throttle(rival, dt);
  else if (race.mode === MODE.VS) rivalThrottle = th.rival;
  if (previewOn || race.mode === MODE.VS) rival.update(dt, rivalThrottle);
  player.updateLights(state.throttle);
  if (previewOn || race.mode === MODE.VS) rival.updateLights(rivalThrottle);
  if (!previewOn && race.mode !== MODE.VS) rival.mesh.visible = false; // the rival car only races in VS; solo and quali keep it off the track

  // Replay: record while racing and for the braking moment after the line, then fly the winner's cockpit.
  // Not while a replay runs: the quali loop would otherwise keep extending the very window it is replaying.
  if (phase === 'race' && !replay.active && (race.state === 'RACING' || (pendingResult && replayWait > 0))) recorder.tick(dt, [player, rival]);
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

  // Light corner vibration: a tiny pulse when squeezing throttle in a corner,
  // and one at the limit while still on the power.
  const throttle = th.player;
  if (cornerVibe.cooldown > 0) cornerVibe.cooldown = Math.max(0, cornerVibe.cooldown - dt);
  if (phase !== 'race' || replay.active) {
    cornerVibe.prevThrottle = throttle;
  } else {
    const running = meCar.state === 'running';
    if (meCar.safeRatio < 0.8) cornerVibe.loadReady = true;
    if (throttle < 0.1) cornerVibe.throttleReady = true;
    const corner = meCar.safeRatio >= 0.8;
    const atLimit = meCar.safeRatio >= 0.85;
    const opening = cornerVibe.prevThrottle < 0.35 && throttle >= 0.35;
    const loadHit = running && atLimit && cornerVibe.loadReady;
    const throttleHit = running && cornerVibe.throttleReady && opening && corner;
    if ((loadHit || throttleHit) && cornerVibe.cooldown <= 0) {
      if ((throttleHit || (loadHit && throttle > 0.2)) && navigator.vibrate) navigator.vibrate(20);
      if (atLimit) cornerVibe.loadReady = false;
      if (throttleHit) cornerVibe.throttleReady = false;
      cornerVibe.cooldown = 0.45;
    }
    cornerVibe.prevThrottle = throttle;
  }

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
    camMode === 'chase', // FOLLOW frames the gantry's own start lights, so the on-screen pod would be a duplicate
  );
  updateTrigger(hudThrottle, meCar, phase === 'race' && !replay.active);

  // Next-corner arrow in the top third, and the X lane button: race only.
  const raceNow = phase === 'race' && !replay.active;
  cornerPreview.show(raceNow && cornerOn);
  ctlWrap.style.display = raceNow ? 'block' : 'none';
  // R is for the quali run only: it shows with the race buttons when the run has no lap limit.
  resetBtn.style.display = raceNow && race.laps === Infinity ? '' : 'none';

  // Two cars meeting on the track: a pot-pot horn, two short honks.
  hornCool = Math.max(0, hornCool - dt);
  if (raceNow && race.mode === MODE.VS) {
    const gap = player.position.distanceTo(rival.position);
    if (gap < 0.1 && !carsMet && hornCool <= 0) {
      carsMet = true;
      hornCool = 2.5;
      audio.playClip('car-horn.mp3', 0.6);
      setTimeout(() => audio.playClip('car-horn.mp3', 0.6), 300);
    }
    if (gap > 0.2) carsMet = false;
    // Cars passing: the car ahead changes. A single honk each time, at most every 1.2 s (never on top of the meeting horn).
    const d = player.u - rival.u;
    const ahead = d > 0.5 ? d - 1 : d < -0.5 ? d + 1 : d;
    const side = Math.sign(ahead);
    if (side !== 0 && passSide !== 0 && side !== passSide && Math.abs(ahead) < 0.05 && hornCool <= 0) {
      hornCool = 1.2;
      audio.playClip('car-horn.mp3', 0.45);
    }
    if (side !== 0) passSide = side;
  }
  cornerAcc += dt;
  if (raceNow && cornerAcc >= 0.1) {
    cornerAcc = 0;
    cornerPreview.update(track, player);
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
  if (bigArrowOn && phase === 'race' && !replay.active) {
    locateManual = true; // shows in the chase view too
    locator.flash(0.5);
  }
  if (rs === 'COUNTDOWN') locator.flash(0.3);
  if (rs === 'RACING' && lastRaceState === 'COUNTDOWN') locator.flash(3);
  lastRaceState = rs;
  if (!locator.showing) locateManual = false;
  locator.update(dt, meCar, camera, phase === 'race' && !replay.active && (camMode !== 'chase' || locateManual));
  laneCues.player.update(dt, player, track, camera, raceNow);
  laneCues.rival.update(dt, rival, track, camera, raceNow && race.mode === MODE.VS);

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
    if (r.done) {
      if (qualiReplay) replay.start(recorder, 0); // loop behind the quali menu
      else stopReplay(true);
    }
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
  matchPanelHeight();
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
