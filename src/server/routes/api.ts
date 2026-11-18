import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import {
  CIRCUIT_KEYS,
  NEW_PROGRESS,
  applyPlay,
  checkFinish,
  dayKey,
  isCircuitKey,
  isUnlocked,
  liveStreak,
  unlockedCount,
} from '../../shared/game';
import type {
  CircuitKey,
  ErrorResponse,
  FinishResponse,
  Leaderboard,
  LeaderboardEntry,
  LeaderboardResponse,
  Progress,
  ProgressResponse,
} from '../../shared/game';

/**
 * Redis layout (one Redis per app installation, so every board is per subreddit):
 *   progress:{userId}  hash  lastDay, streak, bestStreak, daysPlayed
 *   lb:{circuit}       zset  member = username, score = best lap in ms (lower is better)
 */
const progressKey = (userId: string) => `progress:${userId}`;
const boardKey = (circuit: CircuitKey) => `lb:${circuit}`;
const TOP = 10;

export const api = new Hono();

function toInt(value: string | undefined): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function readProgress(userId: string): Promise<Progress> {
  const h = await redis.hGetAll(progressKey(userId));
  if (!h.lastDay) return { ...NEW_PROGRESS };
  return {
    lastDay: h.lastDay,
    streak: toInt(h.streak),
    bestStreak: toInt(h.bestStreak),
    daysPlayed: toInt(h.daysPlayed),
  };
}

async function writeProgress(userId: string, p: Progress): Promise<void> {
  await redis.hSet(progressKey(userId), {
    lastDay: p.lastDay ?? '',
    streak: String(p.streak),
    bestStreak: String(p.bestStreak),
    daysPlayed: String(p.daysPlayed),
  });
}

function progressResponse(username: string | null, progress: Progress, today: string): ProgressResponse {
  return {
    type: 'progress',
    username,
    today,
    progress,
    streak: liveStreak(progress, today),
    unlocked: unlockedCount(progress),
    total: CIRCUIT_KEYS.length,
  };
}

async function readBoard(circuit: CircuitKey, username: string | null): Promise<Leaderboard> {
  const key = boardKey(circuit);
  const rows = await redis.zRange(key, 0, TOP - 1, { by: 'rank' });
  const top: LeaderboardEntry[] = rows.map((r, i) => ({ rank: i + 1, username: r.member, lapMs: r.score }));
  let me: LeaderboardEntry | null = null;
  if (username) {
    const [score, rank] = await Promise.all([redis.zScore(key, username), redis.zRank(key, username)]);
    if (score !== undefined && rank !== undefined) me = { rank: rank + 1, username, lapMs: score };
  }
  return { circuit, top, me };
}

/** The viewer: logged-out viewers get null and can still race, but nothing is stored. */
async function viewer(): Promise<{ userId: string; username: string } | null> {
  const { userId } = context;
  if (!userId) return null;
  const username = await reddit.getCurrentUsername();
  return username ? { userId, username } : null;
}

const fail = (message: string): ErrorResponse => ({ type: 'error', message });

api.get('/progress', async (c) => {
  try {
    const who = await viewer();
    const today = dayKey(new Date());
    const progress = who ? await readProgress(who.userId) : { ...NEW_PROGRESS };
    return c.json<ProgressResponse>(progressResponse(who?.username ?? null, progress, today));
  } catch (error) {
    console.error('GET /api/progress failed:', error);
    return c.json(fail('could not load progress'), 500);
  }
});

api.get('/leaderboard/:circuit', async (c) => {
  const circuit = c.req.param('circuit');
  if (!isCircuitKey(circuit)) return c.json(fail('unknown circuit'), 400);
  try {
    const who = await viewer();
    const board = await readBoard(circuit, who?.username ?? null);
    return c.json<LeaderboardResponse>({ type: 'leaderboard', ...board });
  } catch (error) {
    console.error(`GET /api/leaderboard/${circuit} failed:`, error);
    return c.json(fail('could not load the leaderboard'), 500);
  }
});

/**
 * A race was finished. Records the day (streak and unlocks) and keeps the player's best lap on the circuit.
 * Only circuits the player has unlocked are accepted.
 */
api.post('/finish', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(fail('invalid JSON'), 400);
  }
  const checked = checkFinish(body);
  if (!checked.ok) return c.json(fail(checked.error), 400);
  const race = checked.value;

  const who = await viewer();
  if (!who) return c.json(fail('log in to save your times'), 401);

  try {
    const today = dayKey(new Date());
    const before = await readProgress(who.userId);
    if (!isUnlocked(before, race.circuit)) return c.json(fail('this circuit is still locked'), 403);

    const { progress, newDay } = applyPlay(before, today);
    if (newDay) await writeProgress(who.userId, progress);
    const unlockedCircuit = newDay && unlockedCount(progress) > unlockedCount(before) ? (CIRCUIT_KEYS[unlockedCount(progress) - 1] ?? null) : null;

    const key = boardKey(race.circuit);
    let personalBest = false;
    if (race.bestLapMs !== null) {
      const previous = await redis.zScore(key, who.username);
      personalBest = previous === undefined || race.bestLapMs < previous;
      if (personalBest) await redis.zAdd(key, { member: who.username, score: race.bestLapMs });
    }

    return c.json<FinishResponse>({
      type: 'finish',
      progress: progressResponse(who.username, progress, today),
      leaderboard: await readBoard(race.circuit, who.username),
      personalBest,
      unlockedCircuit,
    });
  } catch (error) {
    console.error('POST /api/finish failed:', error);
    return c.json(fail('could not save the race'), 500);
  }
});
