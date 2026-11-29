import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import {
  CIRCUIT_KEYS,
  FREE_CIRCUIT,
  applyPlay,
  checkFinish,
  dayKey,
  earnedToday,
  isBoardScope,
  isCircuitKey,
  isUnlocked,
  openFor,
  circuitOfDay,
  newProgress,
} from '../../shared/game';
import { circuitCities, circuitNames } from '../../shared/circuit-names';
import type {
  BoardScope,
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
 *   progress:{userId}        hash  lastDay, daysPlayed
 *   unlocked:{userId}        hash  circuit -> UTC day it was unlocked. Permanent: nothing ever removes a field.
 *   days:{userId}            hash  UTC day -> 1, one field per day the player finished a race (also the once-a-day claim)
 *   lb:{circuit}             zset  member = username, score = best lap in ms (all time; lower is better)
 *   lbd:{day}:{circuit}      zset  same, but only laps from that UTC day. Expires on its own after a few days.
 */
const progressKey = (userId: string) => `progress:${userId}`;
const unlockedKey = (userId: string) => `unlocked:${userId}`;
const daysKey = (userId: string) => `days:${userId}`;
const allBoardKey = (circuit: CircuitKey) => `lb:${circuit}`;
const dailyBoardKey = (day: string, circuit: CircuitKey) => `lbd:${day}:${circuit}`;
const TOP = 10;
const DAY_KEYS_KEEP_MS = 3 * 86_400_000;

export const api = new Hono();

function toInt(value: string | undefined): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Order the player's unlocked circuits by their place in CIRCUIT_KEYS, and always include the free one. */
function readUnlocked(fields: Record<string, string>): CircuitKey[] {
  const open = new Set<string>([FREE_CIRCUIT, ...Object.keys(fields)]);
  return CIRCUIT_KEYS.filter((k) => open.has(k));
}

async function readProgress(userId: string): Promise<Progress> {
  const [h, u] = await Promise.all([redis.hGetAll(progressKey(userId)), redis.hGetAll(unlockedKey(userId))]);
  const base = newProgress();
  return { lastDay: h.lastDay ? h.lastDay : null, daysPlayed: toInt(h.daysPlayed), unlocked: u ? readUnlocked(u) : base.unlocked };
}

function progressResponse(username: string | null, progress: Progress, today: string): ProgressResponse {
  return {
    type: 'progress',
    username,
    today,
    progress,
    todayCircuit: circuitOfDay(today),
    open: openFor(progress, today),
    total: CIRCUIT_KEYS.length,
    earnedToday: earnedToday(progress, today),
  };
}

async function readBoard(scope: BoardScope, circuit: CircuitKey, day: string, username: string | null): Promise<Leaderboard> {
  const key = scope === 'daily' ? dailyBoardKey(day, circuit) : allBoardKey(circuit);
  const rows = await redis.zRange(key, 0, TOP - 1, { by: 'rank' });
  const top: LeaderboardEntry[] = rows.map((r, i) => ({ rank: i + 1, username: r.member, lapMs: r.score }));
  let me: LeaderboardEntry | null = null;
  if (username) {
    const [score, rank] = await Promise.all([redis.zScore(key, username), redis.zRank(key, username)]);
    if (score !== undefined && rank !== undefined) me = { rank: rank + 1, username, lapMs: score };
  }
  return { circuit, scope, day: scope === 'daily' ? day : null, top, me };
}

/** Keep the player's best lap in a board. Returns true when this lap is a new best there. */
async function keepBest(key: string, username: string, lapMs: number): Promise<boolean> {
  const previous = await redis.zScore(key, username);
  if (previous !== undefined && previous <= lapMs) return false;
  await redis.zAdd(key, { member: username, score: lapMs });
  return true;
}

/** The viewer: logged-out viewers get null. They can race the free circuit, but nothing is stored. */
async function viewer(): Promise<{ userId: string; username: string } | null> {
  const { userId } = context;
  if (!userId) return null;
  const username = await reddit.getCurrentUsername();
  return username ? { userId, username } : null;
}

const fail = (message: string): ErrorResponse => ({ type: 'error', message });

/** m:ss.mmm, the way the boards show a lap. */
function formatLap(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = ((ms % 60_000) / 1000).toFixed(3).padStart(6, '0');
  return `${minutes}:${seconds}`;
}

/**
 * Posts a new fastest lap in the subreddit, with the circuit art, the player and the time. At most one record post per
 * circuit every 10 minutes, so a burst of quick laps makes one post.
 */
async function announceRecord(user: string, circuit: CircuitKey, lapMs: number): Promise<void> {
  const name = circuitNames[circuit] ?? circuit;
  const place = circuitCities[circuit] ? `${name}, ${circuitCities[circuit]}` : name;
  const time = formatLap(lapMs);
  // The record circuit is open to race for a week, so the post's CHALLENGE IT! button works for everyone.
  await redis.set(`challenge:${circuit}`, '1', { expiration: new Date(Date.now() + 7 * 86_400_000) });
  // Every record is posted. Reddit can fail now and then, so each post is tried up to three times.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await reddit.submitCustomPost({
        subredditName: context.subredditName ?? '',
        title: `New fastest lap: ${place} ${time} by u/${user}`,
        entry: 'default',
        postData: { kind: 'record', circuit, name, user, time },
      });
      return;
    } catch (error) {
      console.error(`record post attempt ${attempt} failed:`, error);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

api.get('/progress', async (c) => {
  try {
    const who = await viewer();
    const today = dayKey(new Date());
    const progress = who ? await readProgress(who.userId) : newProgress();
    return c.json<ProgressResponse>(progressResponse(who?.username ?? null, progress, today));
  } catch (error) {
    console.error('GET /api/progress failed:', error);
    return c.json(fail('could not load progress'), 500);
  }
});

/** GET /api/leaderboard/:circuit?scope=daily|all (default daily). */
api.get('/leaderboard/:circuit', async (c) => {
  const circuit = c.req.param('circuit');
  if (!isCircuitKey(circuit)) return c.json(fail('unknown circuit'), 400);
  const scope = c.req.query('scope') ?? 'daily';
  if (!isBoardScope(scope)) return c.json(fail('scope must be daily or all'), 400);
  try {
    const who = await viewer();
    const board = await readBoard(scope, circuit, dayKey(new Date()), who?.username ?? null);
    return c.json<LeaderboardResponse>({ type: 'leaderboard', ...board });
  } catch (error) {
    console.error(`GET /api/leaderboard/${circuit} failed:`, error);
    return c.json(fail('could not load the leaderboard'), 500);
  }
});

/**
 * A race was finished. Earns the day's unlock (the first race of a UTC day opens the next circuit for good) and keeps
 * the player's best clean lap on both the daily and the all-time board. Locked circuits are refused.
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
    const now = new Date();
    const today = dayKey(now);
    const before = await readProgress(who.userId);
    // Open if it is unlocked for this player, or if it is the record circuit with an active challenge.
    const challenged = Boolean(await redis.get(`challenge:${race.circuit}`));
    if (!isUnlocked(before, race.circuit, today) && !challenged) return c.json(fail('this circuit is not open today'), 403);

    // Claim today's unlock. HSETNX is atomic: it returns 1 only for the first race of the day, so two races finishing
    // at the same moment cannot unlock two circuits.
    let progress = before;
    let unlockedCircuit: CircuitKey | null = null;
    const claimed = (await redis.hSetNX(daysKey(who.userId), today, '1')) === 1;
    if (claimed) {
      const played = applyPlay(before, today);
      progress = played.progress;
      unlockedCircuit = played.unlockedCircuit;
      await redis.hSet(progressKey(who.userId), { lastDay: today, daysPlayed: String(progress.daysPlayed) });
      if (unlockedCircuit) await redis.hSet(unlockedKey(who.userId), { [unlockedCircuit]: today });
    }

    let dailyBest = false;
    let personalBest = false;
    let newRecord = false;
    if (race.bestLapMs !== null) {
      const dKey = dailyBoardKey(today, race.circuit);
      dailyBest = await keepBest(dKey, who.username, race.bestLapMs);
      await redis.expire(dKey, Math.ceil(DAY_KEYS_KEEP_MS / 1000));
      const aKey = allBoardKey(race.circuit);
      const top = await redis.zRange(aKey, 0, 0, { by: 'rank' });
      const recordBefore = top[0]?.score ?? Infinity;
      personalBest = await keepBest(aKey, who.username, race.bestLapMs);
      // A new fastest lap on this circuit (the all-time top spot) is announced in the subreddit.
      newRecord = race.bestLapMs < recordBefore;
      console.log(`finish: user=${who.username} circuit=${race.circuit} lapMs=${race.bestLapMs} recordBefore=${recordBefore} newRecord=${newRecord} sub=${context.subredditName ?? '?'}`);
    }
    if (newRecord && race.bestLapMs !== null) {
      await announceRecord(who.username, race.circuit, race.bestLapMs);
      console.log(`record posted for ${race.circuit} by ${who.username}`);
    }

    const [daily, allTime] = await Promise.all([
      readBoard('daily', race.circuit, today, who.username),
      readBoard('all', race.circuit, today, who.username),
    ]);
    return c.json<FinishResponse>({
      type: 'finish',
      progress: progressResponse(who.username, progress, today),
      daily,
      allTime,
      dailyBest,
      personalBest,
      unlockedCircuit,
    });
  } catch (error) {
    console.error('POST /api/finish failed:', error);
    return c.json(fail('could not save the race'), 500);
  }
});
