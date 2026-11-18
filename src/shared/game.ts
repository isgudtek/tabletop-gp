/**
 * Rules shared by the game client and the Devvit server: circuit order, daily unlocks and streaks, lap validation,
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

/** What the server stores per player. */
export type Progress = {
  /** UTC day (YYYY-MM-DD) of the last finished race, or null before the first one. */
  lastDay: string | null;
  /** Consecutive UTC days with at least one finished race, ending on lastDay. */
  streak: number;
  bestStreak: number;
  /** Distinct UTC days with at least one finished race. Each one unlocks a circuit. */
  daysPlayed: number;
};

export const NEW_PROGRESS: Progress = { lastDay: null, streak: 0, bestStreak: 0, daysPlayed: 0 };

/** UTC calendar day of `date`, as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Whole days from day `a` to day `b` (both YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * Record a finished race on `today`. The first race of a new day unlocks the next circuit and extends the streak
 * (or restarts it at 1 after a missed day). More races on the same day change nothing.
 */
export function applyPlay(p: Progress, today: string): { progress: Progress; newDay: boolean } {
  if (p.lastDay === today) return { progress: p, newDay: false };
  const streak = p.lastDay !== null && daysBetween(p.lastDay, today) === 1 ? p.streak + 1 : 1;
  return {
    progress: {
      lastDay: today,
      streak,
      bestStreak: Math.max(p.bestStreak, streak),
      daysPlayed: p.daysPlayed + 1,
    },
    newDay: true,
  };
}

/**
 * The streak as of `today`: it still counts if the last race was today or yesterday (today's race can extend it),
 * and is 0 once a whole day has been missed.
 */
export function liveStreak(p: Progress, today: string): number {
  if (p.lastDay === null) return 0;
  return daysBetween(p.lastDay, today) <= 1 ? p.streak : 0;
}

/** Circuits open to a player: the Classic Figure-8, plus one per day played. */
export function unlockedCount(p: Progress): number {
  return Math.min(CIRCUIT_KEYS.length, 1 + p.daysPlayed);
}

export function isUnlocked(p: Progress, key: CircuitKey): boolean {
  return CIRCUIT_KEYS.indexOf(key) < unlockedCount(p);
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

export type Leaderboard = {
  circuit: CircuitKey;
  top: LeaderboardEntry[];
  /** The player's own entry, when they have one (it may be outside the top list). */
  me: LeaderboardEntry | null;
};

export type ProgressResponse = {
  type: 'progress';
  /** null when the viewer is logged out: they can race but nothing is saved. */
  username: string | null;
  today: string;
  progress: Progress;
  streak: number;
  unlocked: number;
  total: number;
};

export type LeaderboardResponse = { type: 'leaderboard' } & Leaderboard;

export type FinishResponse = {
  type: 'finish';
  progress: ProgressResponse;
  leaderboard: Leaderboard;
  /** True when this lap beat the player's previous best on the circuit. */
  personalBest: boolean;
  /** Key of the circuit this race unlocked, or null. */
  unlockedCircuit: CircuitKey | null;
};

export type ErrorResponse = { type: 'error'; message: string };
