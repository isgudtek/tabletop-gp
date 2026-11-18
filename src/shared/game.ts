/**
 * Rules shared by the game client and the Devvit server: circuit order, daily unlocks, lap validation,
 * and the API shapes. Pure functions only, so they can be unit-tested and run on either side.
 */

/**
 * Every circuit, in unlock order. Must match `CIRCUITS` in src/client/game/track.js (Classic Figure-8 first, then
 * the F1 layouts in circuit-data.js order).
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
 * What the server stores per player. Unlocks are permanent: once a circuit is on the list it stays playable, whatever
 * happens later. There is no streak.
 */
export type Progress = {
  /** UTC day (YYYY-MM-DD) of the last finished race, or null before the first one. */
  lastDay: string | null;
  /** Distinct UTC days with at least one finished race. */
  daysPlayed: number;
  /** Circuits this player has unlocked, in the order they were unlocked. Always starts with the free "day zero" circuit. */
  unlocked: CircuitKey[];
};

/** Day zero: the first circuit is free for everyone, with no race needed. */
export const FREE_CIRCUIT: CircuitKey = CIRCUIT_KEYS[0];

export function newProgress(): Progress {
  return { lastDay: null, daysPlayed: 0, unlocked: [FREE_CIRCUIT] };
}

/** UTC calendar day of `date`, as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The next circuit in unlock order that the player does not have yet, or null when they have them all. */
export function nextCircuit(p: Progress): CircuitKey | null {
  return CIRCUIT_KEYS.find((k) => !p.unlocked.includes(k)) ?? null;
}

/**
 * Record a finished race on `today`. The first race of each UTC day unlocks the next circuit. More races on the same
 * day change nothing. Missing days costs nothing: nothing is ever taken away.
 */
export function applyPlay(p: Progress, today: string): { progress: Progress; newDay: boolean; unlockedCircuit: CircuitKey | null } {
  if (p.lastDay === today) return { progress: p, newDay: false, unlockedCircuit: null };
  const next = nextCircuit(p);
  return {
    progress: { lastDay: today, daysPlayed: p.daysPlayed + 1, unlocked: next ? [...p.unlocked, next] : p.unlocked },
    newDay: true,
    unlockedCircuit: next,
  };
}

export function unlockedCount(p: Progress): number {
  return p.unlocked.length;
}

export function isUnlocked(p: Progress, key: CircuitKey): boolean {
  return key === FREE_CIRCUIT || p.unlocked.includes(key);
}

/** True once today's unlock has been earned (the next one comes tomorrow). */
export function earnedToday(p: Progress, today: string): boolean {
  return p.lastDay === today;
}

/** Bounds for a believable lap on any circuit (ms). The fastest real laps take several seconds. */
export const MIN_LAP_MS = 2_000;
export const MAX_LAP_MS = 10 * 60_000;
export const RACE_LAPS = [3, 5] as const;

export type FinishRequest = {
  circuit: CircuitKey;
  laps: number;
  /** Best clean lap of the race (ms), or null when every lap had a derail. Only clean laps reach the board. */
  bestLapMs: number | null;
  /** Race time when it ended (ms). In VS mode the race ends when either car finishes. */
  totalMs: number;
};

const isTime = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Checks a finished race before it is stored. */
export function checkFinish(body: unknown): { ok: true; value: FinishRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'body must be an object' };
  const b: Record<string, unknown> = { ...body };
  const circuit = b.circuit;
  if (!isCircuitKey(circuit)) return { ok: false, error: 'unknown circuit' };
  const laps = b.laps;
  if (typeof laps !== 'number' || !(RACE_LAPS as readonly number[]).includes(laps)) return { ok: false, error: 'laps must be 3 or 5' };
  const best = b.bestLapMs;
  if (best !== null && (!isTime(best) || best < MIN_LAP_MS || best > MAX_LAP_MS)) return { ok: false, error: 'lap time out of range' };
  const total = b.totalMs;
  if (!isTime(total) || total < (best ?? MIN_LAP_MS) * 0.999 || total > MAX_LAP_MS * laps) {
    return { ok: false, error: 'race time does not match the lap time' };
  }
  return { ok: true, value: { circuit, laps, bestLapMs: best === null ? null : Math.round(best), totalMs: Math.round(total) } };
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

export type ProgressResponse = {
  type: 'progress';
  /** null when the viewer is logged out: they can race the free circuit but nothing is saved. */
  username: string | null;
  today: string;
  progress: Progress;
  /** Number of circuits open. */
  unlocked: number;
  total: number;
  /** True when today's unlock is already earned. */
  earnedToday: boolean;
};

export type LeaderboardResponse = { type: 'leaderboard' } & Leaderboard;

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
};

export type ErrorResponse = { type: 'error'; message: string };

/** Days since 1970-01-01 (UTC) for a YYYY-MM-DD key. */
export function dayNumber(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

/**
 * Day zero of the daily circuit: the Classic Figure-8 is featured. Each day after that features the next circuit in
 * CIRCUIT_KEYS order, the same circuit the players unlock that day. After the last one, the order starts again.
 */
export const LAUNCH_DAY = '2026-11-17';

/** The circuit featured on a UTC day. `offsetDays` shifts the day (used to simulate days passing). */
export function circuitOfDay(day: string, offsetDays = 0): CircuitKey {
  const n = dayNumber(day) - dayNumber(LAUNCH_DAY) + offsetDays;
  const i = ((n % CIRCUIT_KEYS.length) + CIRCUIT_KEYS.length) % CIRCUIT_KEYS.length;
  return CIRCUIT_KEYS[i] ?? FREE_CIRCUIT;
}
