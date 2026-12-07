/**
 * Rules shared by the game client and the Devvit server: circuit order, the track of the day, unlocks, lap checks and
 * the API shapes. Pure functions only, so they can be unit-tested and run on either side.
 */

/**
 * Every circuit, in the order of CIRCUIT_LIST (Classic Figure-8 first, then the F1 layouts in circuit-data.js order).
 * Must match `CIRCUITS` in src/client/game/track.js.
 */
export const CIRCUIT_KEYS = [
  'figure8', 'us-2012', 'az-2016', 'es-1991', 'hu-1986', 'ar-1952', 'us-1956', 'pt-1972', 'de-1932', 'it-1953',
  'us-1909', 'tr-2005', 'br-1977', 'sa-2021', 'za-1961', 'us-2023', 'fr-1969', 'qa-2004', 'es-2026', 'fr-1960',
  'au-1953', 'mx-1962', 'us-2022', 'mc-1929', 'ca-1978', 'it-1922', 'de-1927', 'pt-2008', 'bh-2002', 'br-1940',
  'it-1914', 'my-1999', 'cn-2004', 'gb-1948', 'sg-2008', 'ru-2014', 'be-1925', 'at-1969', 'jp-1962', 'ae-2009',
  'nl-1948',
] as const;

export type CircuitKey = (typeof CIRCUIT_KEYS)[number];

export function isCircuitKey(value: unknown): value is CircuitKey {
  return typeof value === 'string' && (CIRCUIT_KEYS as readonly string[]).includes(value);
}

/**
 * Every car, in garage order. Must match CAR_MODELS in src/client/game/cars.js. The first three are open from the start,
 * and each race day opens the next one.
 */
export const CAR_KEYS = ['formula', 'coupe', 'kracer', 'kfuture', 'ksedan', 'hearse', 'pumpkin', 'banshee', 'crypt'] as const;

export type CarKey = (typeof CAR_KEYS)[number];

export function isCarKey(value: unknown): value is CarKey {
  return CAR_KEYS.some((k) => k === value);
}

/** The cars open after `daysPlayed` race days: the first 3 + daysPlayed of the garage order, never more than all of them. */
export function carsOpen(daysPlayed: number): CarKey[] {
  return CAR_KEYS.slice(0, Math.min(CAR_KEYS.length, 3 + daysPlayed));
}

/** Day zero: the Classic Figure-8 is free for everyone, every day, with no race needed. */
export const FREE_CIRCUIT: CircuitKey = CIRCUIT_KEYS[0];

/** The day the calendar starts. On this day the track of the day is the first F1 circuit. */
export const LAUNCH_DAY = '2026-11-17';

/** The calendar cycle: the 40 F1 circuits, one per day. After the last one it starts again at the first. */
export const CYCLE_KEYS: readonly CircuitKey[] = CIRCUIT_KEYS.slice(1);

/** What the server stores per player. Unlocks are permanent. */
export type Progress = {
  /** UTC day (YYYY-MM-DD) of the last finished race, or null before the first one. */
  lastDay: string | null;
  /** Distinct UTC days with at least one finished race. */
  daysPlayed: number;
  /** Circuits this player has unlocked, in CIRCUIT_KEYS order. Always contains the free Figure-8. */
  unlocked: CircuitKey[];
};

export function newProgress(): Progress {
  return { lastDay: null, daysPlayed: 0, unlocked: [FREE_CIRCUIT] };
}

/** UTC calendar day of `date`, as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Days since 1970-01-01 (UTC) for a YYYY-MM-DD key. */
export function dayNumber(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

/**
 * The track of the day, the same for every player. `offsetDays` shifts the day (used to simulate days passing).
 */
export function circuitOfDay(day: string, offsetDays = 0): CircuitKey {
  const n = dayNumber(day) - dayNumber(LAUNCH_DAY) + offsetDays;
  const i = ((n % CYCLE_KEYS.length) + CYCLE_KEYS.length) % CYCLE_KEYS.length;
  return CYCLE_KEYS[i] ?? CYCLE_KEYS[0] ?? FREE_CIRCUIT;
}

/**
 * Days from `today` until `key` is the track of the day again (0 = today). Null for Figure-8, which is never in the
 * cycle, and for anything that would be more than one full cycle away.
 */
export function daysUntilFeatured(key: CircuitKey, today: string): number | null {
  if (key === FREE_CIRCUIT) return null;
  for (let k = 0; k < CYCLE_KEYS.length; k++) if (circuitOfDay(today, k) === key) return k;
  return null;
}

/**
 * Record a finished race on `today`. The first race of each UTC day unlocks that day's track, for good, and only for
 * players who race it that day. Later races that day change nothing. A missed day unlocks nothing: that track comes
 * back when the calendar cycles to it.
 */
export function applyPlay(p: Progress, today: string): { progress: Progress; newDay: boolean; unlockedCircuit: CircuitKey | null } {
  if (p.lastDay === today) return { progress: p, newDay: false, unlockedCircuit: null };
  const featured = circuitOfDay(today);
  const isNew = !p.unlocked.includes(featured);
  return {
    progress: {
      lastDay: today,
      daysPlayed: p.daysPlayed + 1,
      unlocked: isNew ? [...p.unlocked, featured] : p.unlocked,
    },
    newDay: true,
    unlockedCircuit: isNew ? featured : null,
  };
}

export function unlockedCount(p: Progress): number {
  return p.unlocked.length;
}

/** The circuits open today: Figure-8 (always) and the track of the day (for everyone). */
export function openCircuits(today: string): CircuitKey[] {
  const featured = circuitOfDay(today);
  return featured === FREE_CIRCUIT ? [FREE_CIRCUIT] : [FREE_CIRCUIT, featured];
}

/**
 * Every circuit this player can race today: Figure-8, today's track of the day, and every track they have unlocked
 * on its day. Unlocks are permanent, so a track raced on its day stays playable.
 */
export function openFor(p: Progress, today: string): CircuitKey[] {
  const open = new Set<CircuitKey>([FREE_CIRCUIT, circuitOfDay(today), ...p.unlocked]);
  return CIRCUIT_KEYS.filter((k) => open.has(k));
}

export function isUnlocked(p: Progress, key: CircuitKey, today: string): boolean {
  return openFor(p, today).includes(key);
}

/** True once today's track has been earned (the next day's track comes tomorrow). */
export function earnedToday(p: Progress, today: string): boolean {
  return p.lastDay === today;
}

/** Bounds for a believable lap on any circuit (ms). The fastest real laps take several seconds. */
export const MIN_LAP_MS = 2_000;
export const MAX_LAP_MS = 10 * 60_000;
export const RACE_LAPS = [1, 3, 5, 10] as const; // 1 is one QUALI lap posted as its own result

export type FinishRequest = {
  circuit: CircuitKey;
  laps: number;
  /** Best clean lap of the race (ms), or null when every lap had a derail. Only clean laps reach the board. */
  bestLapMs: number | null;
  /** Race time when it ended (ms). In VS mode the race ends when either car finishes. */
  totalMs: number;
  /** Time-trial only: the fastest clean lap, as ghost samples. Stored as the circuit's ghost when it is a new record. */
  ghost?: GhostSample[];
};

/** One point of a lap: seconds since the start line, and the place on the track (0 to 1). */
export type GhostSample = { t: number; u: number };
export const MAX_GHOST_SAMPLES = 6000;

export type GhostResponse = {
  type: 'ghost';
  circuit: CircuitKey;
  /** Who set the record, or null when nobody has. */
  user: string | null;
  /** Length of the record lap (ms), or null. */
  lapMs: number | null;
  samples: GhostSample[];
  /** True when the answer came from the universal (cross-installation) record rather than this subreddit's own. */
  universal?: boolean;
};

const isTime = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Checks a ghost lap: sorted times, places on the track between 0 and 1. */
export function checkGhost(value: unknown): { ok: true; value: GhostSample[] } | { ok: false; error: string } {
  const bad: { ok: false; error: string } = { ok: false, error: 'ghost lap is not valid' };
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_GHOST_SAMPLES) return bad;
  const out: GhostSample[] = [];
  let last = 0;
  for (const s of value) {
    if (typeof s !== 'object' || s === null || !('t' in s) || !('u' in s)) return bad;
    const { t, u } = s;
    if (!isTime(t) || !isTime(u) || t < last || t > MAX_LAP_MS / 1000 || u < 0 || u > 1) return bad;
    last = t;
    out.push({ t: Math.round(t * 1000) / 1000, u: Math.round(u * 100000) / 100000 });
  }
  return { ok: true, value: out };
}

/** Checks a finished race before it is stored. */
export function checkFinish(body: unknown): { ok: true; value: FinishRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'body must be an object' };
  const b: Record<string, unknown> = { ...body };
  const circuit = b.circuit;
  if (!isCircuitKey(circuit)) return { ok: false, error: 'unknown circuit' };
  const laps = b.laps;
  if (typeof laps !== 'number' || !(RACE_LAPS as readonly number[]).includes(laps)) return { ok: false, error: 'laps must be 1, 3, 5 or 10' };
  const best = b.bestLapMs;
  if (best !== null && (!isTime(best) || best < MIN_LAP_MS || best > MAX_LAP_MS)) return { ok: false, error: 'lap time out of range' };
  const total = b.totalMs;
  if (!isTime(total) || total < (best ?? MIN_LAP_MS) * 0.999 || total > MAX_LAP_MS * laps) {
    return { ok: false, error: 'race time does not match the lap time' };
  }
  let ghost: GhostSample[] | undefined;
  if (b.ghost !== undefined && b.ghost !== null) {
    const g = checkGhost(b.ghost);
    if (!g.ok) return g;
    ghost = g.value;
  }
  return {
    ok: true,
    value: { circuit, laps, bestLapMs: best === null ? null : Math.round(best), totalMs: Math.round(total), ...(ghost ? { ghost } : {}) },
  };
}

/** QUALI challenge post: the circuit, the best clean lap of the run (ms), and that lap's ghost when we have one. */
export type QualiPostRequest = {
  circuit: CircuitKey;
  lapMs: number;
  /** The challenger's own lap, so whoever accepts races against it instead of the record holder. */
  ghost?: GhostSample[];
};

export type QualiPostResponse = { type: 'posted' };

/** Checks a QUALI challenge post before the app publishes it. */
export function checkQualiPost(body: unknown): { ok: true; value: QualiPostRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'body must be an object' };
  const b: Record<string, unknown> = { ...body };
  const circuit = b.circuit;
  if (!isCircuitKey(circuit)) return { ok: false, error: 'unknown circuit' };
  const lap = b.lapMs;
  if (!isTime(lap) || lap < MIN_LAP_MS || lap > MAX_LAP_MS) return { ok: false, error: 'lap time out of range' };
  // A malformed ghost only costs us the ghost: the challenge itself still goes out, as it did before ghosts were sent.
  const checked = b.ghost === undefined ? null : checkGhost(b.ghost);
  return { ok: true, value: { circuit, lapMs: Math.round(lap), ...(checked?.ok ? { ghost: checked.value } : {}) } };
}

/** A CHALLENGE won: the circuit, the winner's lap, and the launcher's name and lap (ms). The winner is the viewer. */
export type WonPostRequest = {
  circuit: CircuitKey;
  lapMs: number;
  launcher: string;
  launcherMs: number;
};

export type WonPostResponse = { type: 'posted' };

const USERNAME = /^[A-Za-z0-9_-]{1,40}$/;

/** Checks a CHALLENGE won post before the app publishes it. The winner's lap must be faster than the launcher's. */
export function checkWonPost(body: unknown): { ok: true; value: WonPostRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'body must be an object' };
  const b: Record<string, unknown> = { ...body };
  const circuit = b.circuit;
  if (!isCircuitKey(circuit)) return { ok: false, error: 'unknown circuit' };
  const lap = b.lapMs;
  const launcherMs = b.launcherMs;
  if (!isTime(lap) || !isTime(launcherMs) || lap < MIN_LAP_MS || lap > MAX_LAP_MS || launcherMs < MIN_LAP_MS || launcherMs > MAX_LAP_MS) {
    return { ok: false, error: 'lap time out of range' };
  }
  if (lap >= launcherMs) return { ok: false, error: 'your lap must be faster than the challenge lap' };
  const launcher = b.launcher;
  if (typeof launcher !== 'string' || !USERNAME.test(launcher)) return { ok: false, error: 'launcher name is not valid' };
  return { ok: true, value: { circuit, lapMs: Math.round(lap), launcher, launcherMs: Math.round(launcherMs) } };
}

export type LeaderboardEntry = { rank: number; username: string; lapMs: number };

/** 'daily' resets every UTC day; 'all' keeps each player's best lap ever. */
export type BoardScope = 'daily' | 'all';

export function isBoardScope(value: unknown): value is BoardScope {
  return value === 'daily' || value === 'all';
}

export type Leaderboard = {
  circuit: CircuitKey;
  scope: BoardScope;
  /** The UTC day a daily board belongs to; null for the all-time board. */
  day: string | null;
  top: LeaderboardEntry[];
  /** The player's own entry, when they have one (it may be outside the top list). */
  me: LeaderboardEntry | null;
};

/** Per-subreddit feature flags the moderators control in Mod Tools -> Installed Apps. */
export type SubredditFeatures = {
  /** Post the daily circuit automatically every day. */
  dailyTrackNotifications: boolean;
  /** Create a feed post when a player sets a new track record. */
  trackRecordPosts: boolean;
  /** Allow players to publish challenge and challenge-won posts. */
  userChallengePosts: boolean;
  /** Pin the new daily circuit post and unpin the previous one. */
  autoPinDailyCircuit: boolean;
};

export type ProgressResponse = {
  type: 'progress';
  /** null when the viewer is logged out: they can race Figure-8 but nothing is saved. */
  username: string | null;
  today: string;
  /** The track of the day, the same for everyone. */
  todayCircuit: CircuitKey;
  progress: Progress;
  /** Circuits this player can race today. */
  open: CircuitKey[];
  /** Circuits entered as a CHALLENGE from a fastest-lap post. They stay selectable in CHALLENGE mode, for good. */
  challenged: CircuitKey[];
  total: number;
  /** True when today's track is already earned. */
  earnedToday: boolean;
  /** Cars this player can drive: the first three from the start, plus one more for each race day. */
  cars: CarKey[];
  /** The car the player saved, or null (logged-out viewers, and players who have not picked one yet). */
  car: CarKey | null;
  /** What this subreddit's moderators have enabled. Defaults to everything allowed. */
  features: SubredditFeatures;
};

export type LeaderboardResponse = { type: 'leaderboard' } & Leaderboard;

/**
 * The universal (cross-installation) record of a circuit, held once in the hub wiki: a single holder rather than a
 * board, because the world record is one lap, not a list.
 */
export type WorldRecordResponse = {
  type: 'world-record';
  circuit: CircuitKey;
  /** The world record holder and lap, or null when no subreddit has set one yet. */
  record: LeaderboardEntry | null;
};

export type FinishResponse = {
  type: 'finish';
  progress: ProgressResponse;
  daily: Leaderboard;
  allTime: Leaderboard;
  /** True when this lap beat the player's best of today on the circuit. */
  dailyBest: boolean;
  /** True when this lap beat the player's all-time best on the circuit. */
  personalBest: boolean;
  /** Key of the circuit this race unlocked, or null. */
  unlockedCircuit: CircuitKey | null;
  /** Key of the car this race unlocked, or null. */
  unlockedCar: CarKey | null;
  /** The record lap after this finish (ms), read back once every write above has landed. */
  recordLapMs: number | null;
  /** True when that record came from the universal hub rather than this subreddit's own board. */
  recordUniversal: boolean;
};

export type ErrorResponse = { type: 'error'; message: string };
