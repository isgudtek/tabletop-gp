import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import {
  CIRCUIT_KEYS,
  FREE_CIRCUIT,
  applyPlay,
  carsOpen,
  checkFinish,
  checkGhost,
  checkQualiPost,
  checkWonPost,
  dayKey,
  earnedToday,
  isBoardScope,
  isCarKey,
  isCircuitKey,
  isUnlocked,
  openFor,
  circuitOfDay,
  newProgress,
} from '../../shared/game';
import { circuitCities, circuitNames } from '../../shared/circuit-names';
import { readSubredditSettings, toFeatures } from '../core/settings';
import type { SubredditSettings } from '../core/settings';
import { awardUserFlair, postFlairFor } from '../core/flairs';
import { getUniversalRecord, setUniversalRecord } from '../core/records';
import type {
  BoardScope,
  CarKey,
  CircuitKey,
  ErrorResponse,
  FinishResponse,
  GhostResponse,
  GhostSample,
  Leaderboard,
  LeaderboardEntry,
  LeaderboardResponse,
  Progress,
  ProgressResponse,
  QualiPostResponse,
  SubredditFeatures,
  WonPostResponse,
  WorldRecordResponse,
} from '../../shared/game';

/**
 * Redis layout (one Redis per app installation, so every board is per subreddit):
 *   progress:{userId}        hash  lastDay, daysPlayed
 *   unlocked:{userId}        hash  circuit -> UTC day it was unlocked. Permanent: nothing ever removes a field.
 *   challenged:{userId}      hash  circuit -> 1, circuits entered from a fastest-lap post (CHALLENGE mode). Permanent.
 *   days:{userId}            hash  UTC day -> 1, one field per day the player finished a race (also the once-a-day claim)
 *   challenge:{circuit}      string  set when a fastest lap on the circuit is posted. Has no expiry: only circuits with a
 *                                    record can be opened by a CHALLENGE click.
 *   lb:{circuit}             zset  member = username, score = best lap in ms (all time; lower is better)
 *   lbd:{day}:{circuit}      zset  same, but only laps from that UTC day. Expires on its own after a few days.
 *   car:{userId}             string  the car key the player chose in the garage. Cars open from race days, and nothing
 *                                    removes an open car.
 */
const progressKey = (userId: string) => `progress:${userId}`;
const unlockedKey = (userId: string) => `unlocked:${userId}`;
const carKey = (userId: string) => `car:${userId}`;
const challengedKey = (userId: string) => `challenged:${userId}`;
const daysKey = (userId: string) => `days:${userId}`;
export const recordFlagKey = (circuit: CircuitKey) => `challenge:${circuit}`;
export const ghostKey = (circuit: CircuitKey) => `ghost:${circuit}`;
export const allBoardKey = (circuit: CircuitKey) => `lb:${circuit}`;
const dailyBoardKey = (day: string, circuit: CircuitKey) => `lbd:${day}:${circuit}`;
const TOP = 10;
const DAY_KEYS_KEEP_MS = 3 * 86_400_000;
/** QUALI challenge posts per player per UTC day, counted over all circuits. Expires on its own after two days. */
const qualiPostCountKey = (userId: string, day: string) => `quali-post-count:${userId}:${day}`;
const QUALI_POST_LIMIT = 4;
const QUALI_POST_KEEP_MS = 2 * 86_400_000;
/** CHALLENGE won posts per winner, per circuit, per UTC day. Expires on its own after two days. */
const wonPostKey = (userId: string, circuit: CircuitKey, day: string) => `won-post:${userId}:${circuit}:${day}`;
const WON_POST_KEEP_MS = 2 * 86_400_000;
/** The circuit and kind of each post the app made, by post id (no expiry). The game view reads it via GET /api/post-info. */
export const postInfoKey = (postId: string) => `post:${postId}`;
/** The challenger's own lap for a player challenge post, so whoever accepts races against it. */
const postGhostKey = (postId: string) => `ghost:post:${postId}`;
type PostKind = 'record' | 'quali' | 'won';
type PostInfoResponse = { type: 'post-info'; circuit: CircuitKey | null; kind: PostKind | null };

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

function progressResponse(
  username: string | null,
  progress: Progress,
  today: string,
  challenged: CircuitKey[],
  car: CarKey | null,
  features: SubredditFeatures,
): ProgressResponse {
  return {
    type: 'progress',
    username,
    today,
    progress,
    todayCircuit: circuitOfDay(today),
    open: openFor(progress, today),
    challenged,
    total: CIRCUIT_KEYS.length,
    earnedToday: earnedToday(progress, today),
    cars: carsOpen(progress.daysPlayed),
    car,
    features,
  };
}

/** The car the player saved. Only a real garage car counts; anything else reads as no choice. */
async function readCar(userId: string): Promise<CarKey | null> {
  const saved = await redis.get(carKey(userId));
  return isCarKey(saved) ? saved : null;
}

async function readChallenged(userId: string): Promise<CircuitKey[]> {
  const fields = await redis.hGetAll(challengedKey(userId));
  return CIRCUIT_KEYS.filter((k) => k in fields);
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
/** Answered by both player-facing post endpoints when the subreddit has turned challenge posts off. */
const CHALLENGE_POSTS_OFF = 'challenge posts disabled by subreddit moderators';

function isPostKind(value: unknown): value is PostKind {
  return value === 'record' || value === 'quali' || value === 'won';
}

/**
 * Remembers which circuit a post shows, so the game view can select it when the post has no postData there. Never throws:
 * a failed save must not make the caller post again.
 */
async function rememberPost(postId: string, circuit: CircuitKey, kind: PostKind): Promise<void> {
  try {
    await redis.set(postInfoKey(postId), JSON.stringify({ circuit, kind }));
  } catch (error) {
    console.error(`could not remember post ${postId}:`, error);
  }
}

/** Seconds with three decimals, e.g. "12.345 secs", so a post shows how short the game is. */
function formatLap(ms: number): string {
  return `${(ms / 1000).toFixed(3)} secs`;
}

/**
 * Posts a new fastest lap in the subreddit, with the circuit art, the player and the time. At most one record post per
 * circuit every 10 minutes, so a burst of quick laps makes one post.
 */
async function announceRecord(
  user: string,
  circuit: CircuitKey,
  lapMs: number,
  settings: SubredditSettings,
): Promise<void> {
  const name = circuitNames[circuit] ?? circuit;
  const place = circuitCities[circuit] ? `${name}, ${circuitCities[circuit]}` : name;
  const time = formatLap(lapMs);
  const flair = await postFlairFor('record', settings);
  // The record circuit can be opened by a CHALLENGE click for good (no expiry); the caller keeps that flag.
  // Every record is posted. Reddit can fail now and then, so each post is tried up to three times.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const post = await reddit.submitCustomPost({
        subredditName: context.subredditName ?? '',
        title: `New fastest lap: ${place} ${time} by u/${user}`,
        entry: 'default',
        ...flair,
        postData: { kind: 'record', circuit, name, user, time },
      });
      await rememberPost(post.id, circuit, 'record');
      return;
    } catch (error) {
      console.error(`record post attempt ${attempt} failed:`, error);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

/**
 * Posts a QUALI challenge: the player's best clean lap of the run, on the circuit, with the CHALLENGE button of the record
 * post. Tries up to three times, like announceRecord. Returns false when every attempt fails.
 */
async function postQualiChallenge(
  user: string,
  circuit: CircuitKey,
  lapMs: number,
  settings: SubredditSettings,
  ghost?: GhostSample[],
): Promise<boolean> {
  const name = circuitNames[circuit] ?? circuit;
  const place = circuitCities[circuit] ? `${name}, ${circuitCities[circuit]}` : name;
  const time = formatLap(lapMs);
  const flair = await postFlairFor('challenge', settings);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const post = await reddit.submitCustomPost({
        subredditName: context.subredditName ?? '',
        title: `New challenge: ${place} ${time} by u/${user}`,
        entry: 'default',
        ...flair,
        postData: { kind: 'record', circuit, name, user, time, origin: 'player' },
      });
      await rememberPost(post.id, circuit, 'quali');
      // The challenger's own lap: whoever accepts races against it, not against the record holder.
      if (ghost?.length) await redis.set(postGhostKey(post.id), JSON.stringify({ circuit, user, lapMs, samples: ghost }));
      return true;
    } catch (error) {
      console.error(`quali post attempt ${attempt} failed:`, error);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  return false;
}

/**
 * Posts a CHALLENGE won: the winner beat the launcher's challenge lap on the circuit. The post has the CHALLENGE art and
 * the button of the record post, so anyone can race the circuit. Tries up to three times. Returns false when every attempt fails.
 */
async function postChallengeWon(
  winner: string,
  launcher: string,
  circuit: CircuitKey,
  lapMs: number,
  launcherMs: number,
  settings: SubredditSettings,
): Promise<boolean> {
  const name = circuitNames[circuit] ?? circuit;
  const place = circuitCities[circuit] ? `${name}, ${circuitCities[circuit]}` : name;
  const time = formatLap(lapMs);
  const flair = await postFlairFor('challenge', settings);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const post = await reddit.submitCustomPost({
        subredditName: context.subredditName ?? '',
        title: `I won a challenge against u/${launcher}: ${place} ${time} by u/${winner}`,
        entry: 'default',
        ...flair,
        postData: {
          kind: 'won',
          circuit,
          name,
          user: winner,
          time,
          against: launcher,
          againstTime: formatLap(launcherMs),
        },
      });
      await rememberPost(post.id, circuit, 'won');
      return true;
    } catch (error) {
      console.error(`won post attempt ${attempt} failed:`, error);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  return false;
}

api.get('/progress', async (c) => {
  try {
    const who = await viewer();
    const today = dayKey(new Date());
    const progress = who ? await readProgress(who.userId) : newProgress();
    const challenged = who ? await readChallenged(who.userId) : [];
    const car = who ? await readCar(who.userId) : null;
    const features = toFeatures(await readSubredditSettings());
    return c.json<ProgressResponse>(progressResponse(who?.username ?? null, progress, today, challenged, car, features));
  } catch (error) {
    console.error('GET /api/progress failed:', error);
    return c.json(fail('could not load progress'), 500);
  }
});

/**
 * CHALLENGE click on a fastest-lap post: unlocks that circuit for good (if it is not already unlocked) and marks it as
 * a challenge for this player. Only circuits that have a record can be opened this way.
 */
api.post('/challenge', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(fail('invalid JSON'), 400);
  }
  const circuit = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).circuit : undefined;
  if (!isCircuitKey(circuit)) return c.json(fail('unknown circuit'), 400);
  const who = await viewer();
  if (!who) return c.json(fail('log in to take a challenge'), 401);
  try {
    if (!(await redis.get(recordFlagKey(circuit)))) return c.json(fail('no fastest lap on this circuit yet'), 403);
    const today = dayKey(new Date());
    // HSETNX keeps the first unlock date: an already unlocked circuit stays as it was.
    await redis.hSetNX(unlockedKey(who.userId), circuit, today);
    await redis.hSet(challengedKey(who.userId), { [circuit]: '1' });
    const progress = await readProgress(who.userId);
    const challenged = await readChallenged(who.userId);
    const car = await readCar(who.userId);
    const features = toFeatures(await readSubredditSettings());
    return c.json<ProgressResponse>(progressResponse(who.username, progress, today, challenged, car, features));
  } catch (error) {
    console.error('POST /api/challenge failed:', error);
    return c.json(fail('could not save the challenge'), 500);
  }
});

/**
 * Picks the car the player races with. Only cars open for their race days can be chosen: the first three from the start,
 * and one more for each race day.
 */
api.post('/car', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(fail('invalid JSON'), 400);
  }
  const model = typeof body === 'object' && body !== null && 'model' in body ? body.model : undefined;
  if (!isCarKey(model)) return c.json(fail('unknown car'), 400);
  const who = await viewer();
  if (!who) return c.json(fail('log in to choose a car'), 401);
  try {
    const progress = await readProgress(who.userId);
    if (!carsOpen(progress.daysPlayed).includes(model)) return c.json(fail('this car is still locked'), 403);
    await redis.set(carKey(who.userId), model);
    const today = dayKey(new Date());
    const challenged = await readChallenged(who.userId);
    const features = toFeatures(await readSubredditSettings());
    return c.json<ProgressResponse>(progressResponse(who.username, progress, today, challenged, model, features));
  } catch (error) {
    console.error('POST /api/car failed:', error);
    return c.json(fail('could not save the car'), 500);
  }
});

/**
 * QUALI challenge: the player posts the best clean lap of a quali run. The post carries a CHALLENGE button, so anyone can
 * race the circuit, record or not. At most 3 posts per player per UTC day, over all circuits (429 after that). The player
 * must have the circuit open today.
 */
api.post('/quali-post', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(fail('invalid JSON'), 400);
  }
  const checked = checkQualiPost(body);
  if (!checked.ok) return c.json(fail(checked.error), 400);
  const { circuit, lapMs, ghost } = checked.value;

  const who = await viewer();
  if (!who) return c.json(fail('log in to post a challenge'), 401);

  try {
    const now = new Date();
    const today = dayKey(now);
    // Refused before any daily limit is counted or written: a blocked post never consumes a slot.
    const settings = await readSubredditSettings();
    if (!settings.userChallengePosts) return c.json(fail(CHALLENGE_POSTS_OFF), 403);
    const progress = await readProgress(who.userId);
    if (!isUnlocked(progress, circuit, today)) return c.json(fail('this circuit is not open today'), 403);
    const countKey = qualiPostCountKey(who.userId, today);
    const count = toInt(await redis.get(countKey));
    if (count >= QUALI_POST_LIMIT) return c.json(fail(`You can post ${QUALI_POST_LIMIT} challenges a day`), 429);

    const posted = await postQualiChallenge(who.username, circuit, lapMs, settings, ghost);
    if (!posted) return c.json(fail('could not post the challenge'), 500);
    // Only a post that went out counts against the daily limit, and the CHALLENGE button needs the record flag.
    await redis.incrBy(countKey, 1);
    await redis.expire(countKey, Math.ceil(QUALI_POST_KEEP_MS / 1000));
    await redis.set(recordFlagKey(circuit), '1');
    console.log(`quali post: user=${who.username} circuit=${circuit} lapMs=${lapMs}`);
    return c.json<QualiPostResponse>({ type: 'posted' });
  } catch (error) {
    console.error('POST /api/quali-post failed:', error);
    return c.json(fail('could not post the challenge'), 500);
  }
});

/**
 * CHALLENGE won: the logged-in player beat the launcher's challenge lap. Posts one won post in the subreddit. The winner
 * is the viewer, so the launcher's name is never trusted to be the winner. One post per winner, circuit and UTC day (429).
 */
api.post('/challenge-won', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(fail('invalid JSON'), 400);
  }
  const checked = checkWonPost(body);
  if (!checked.ok) return c.json(fail(checked.error), 400);
  const { circuit, lapMs, launcher, launcherMs } = checked.value;

  const who = await viewer();
  if (!who) return c.json(fail('log in to post a won challenge'), 401);
  if (who.username.toLowerCase() === launcher.toLowerCase()) return c.json(fail('you cannot win your own challenge'), 400);

  try {
    // Refused before the once-a-day won-post marker is written, so a blocked post never uses that slot.
    const settings = await readSubredditSettings();
    if (!settings.userChallengePosts) return c.json(fail(CHALLENGE_POSTS_OFF), 403);
    const today = dayKey(new Date());
    const key = wonPostKey(who.userId, circuit, today);
    if (await redis.get(key)) return c.json(fail('You already posted this win today'), 429);

    const posted = await postChallengeWon(who.username, launcher, circuit, lapMs, launcherMs, settings);
    if (!posted) return c.json(fail('could not post the won challenge'), 500);
    await redis.set(recordFlagKey(circuit), '1');
    await redis.set(key, '1');
    await redis.expire(key, Math.ceil(WON_POST_KEEP_MS / 1000));
    // The lesser user flair; never replaces the record holder's crown.
    await awardUserFlair(who.username, 'challenge', settings);
    console.log(`challenge won: winner=${who.username} launcher=${launcher} circuit=${circuit} lapMs=${lapMs} launcherMs=${launcherMs}`);
    return c.json<WonPostResponse>({ type: 'posted' });
  } catch (error) {
    console.error('POST /api/challenge-won failed:', error);
    return c.json(fail('could not post the won challenge'), 500);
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
 * GET /api/world-record/:circuit: the universal (cross-installation) record of the circuit, read from the hub wiki.
 * Deliberately one entry rather than a board: the world record is a single holder, while each subreddit keeps its own
 * list under `lb:{circuit}`.
 */
api.get('/world-record/:circuit', async (c) => {
  const circuit = c.req.param('circuit');
  if (!isCircuitKey(circuit)) return c.json(fail('unknown circuit'), 400);
  try {
    const record = await getUniversalRecord(circuit);
    return c.json<WorldRecordResponse>({
      type: 'world-record',
      circuit,
      record: record ? { rank: 1, username: record.user ?? '—', lapMs: record.lapMs } : null,
    });
  } catch (error) {
    console.error(`GET /api/world-record/${circuit} failed:`, error);
    return c.json(fail('could not load the world record'), 500);
  }
});

/**
 * GET /api/ghost/:circuit: the record lap for the CHALLENGE ghost. The universal (cross-installation) record wins
 * whenever there is one, so every subreddit races the same record holder; otherwise this subreddit's own ghost is used.
 */
api.get('/ghost/:circuit', async (c) => {
  const circuit = c.req.param('circuit');
  if (!isCircuitKey(circuit)) return c.json(fail('unknown circuit'), 400);
  try {
    const universal = await getUniversalRecord(circuit);
    if (universal) {
      return c.json<GhostResponse>({
        type: 'ghost',
        circuit,
        user: universal.user,
        lapMs: universal.lapMs,
        samples: universal.samples,
        universal: true,
      });
    }
    const raw = await redis.get(ghostKey(circuit));
    const stored: unknown = raw ? JSON.parse(raw) : null;
    const user = typeof stored === 'object' && stored !== null && 'user' in stored && typeof stored.user === 'string' ? stored.user : null;
    const samples = checkGhostStored(stored);
    const lapMs = samples.length > 1 ? Math.round((samples[samples.length - 1]?.t ?? 0) * 1000) : null;
    return c.json<GhostResponse>({ type: 'ghost', circuit, user, lapMs, samples, universal: false });
  } catch (error) {
    console.error(`GET /api/ghost/${circuit} failed:`, error);
    return c.json(fail('could not load the record lap'), 500);
  }
});

/** An empty answer: no post, no stored lap, or a payload we cannot read. */
function emptyGhost(): GhostResponse {
  const postDataCircuit = context.postData?.circuit;
  return {
    type: 'ghost',
    circuit: isCircuitKey(postDataCircuit) ? postDataCircuit : FREE_CIRCUIT,
    user: null,
    lapMs: null,
    samples: [],
  };
}

/**
 * GET /api/challenge-ghost: the challenger's own lap for the player challenge post this game is running in, so whoever
 * accepts races against the lap that was posted rather than against the record holder. Empty when there is none.
 */
api.get('/challenge-ghost', async (c) => {
  const postId = context.postId;
  if (!postId) return c.json<GhostResponse>(emptyGhost());
  try {
    const raw = await redis.get(postGhostKey(postId));
    if (!raw) return c.json<GhostResponse>(emptyGhost());
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return c.json<GhostResponse>(emptyGhost());
    const fallback = emptyGhost();
    const circuit = 'circuit' in stored && isCircuitKey(stored.circuit) ? stored.circuit : fallback.circuit;
    const user = 'user' in stored && typeof stored.user === 'string' ? stored.user : null;
    const samples = checkGhostStored(stored);
    const lapMs = samples.length > 1 ? Math.round((samples[samples.length - 1]?.t ?? 0) * 1000) : null;
    return c.json<GhostResponse>({ type: 'ghost', circuit, user, lapMs, samples });
  } catch (error) {
    console.error('GET /api/challenge-ghost failed:', error);
    return c.json<GhostResponse>(emptyGhost());
  }
});

/** The stored ghost, or no samples when the stored value is missing or not a valid lap. */
function checkGhostStored(stored: unknown): GhostSample[] {
  if (typeof stored !== 'object' || stored === null || !('samples' in stored)) return [];
  const checked = checkGhost(stored.samples);
  return checked.ok ? checked.value : [];
}

/**
 * GET /api/post-info: the circuit of the post the game runs in, when the app made that post (record, quali or won). Any
 * other post answers circuit null. Only the stored circuit key is trusted.
 */
api.get('/post-info', async (c) => {
  const none: PostInfoResponse = { type: 'post-info', circuit: null, kind: null };
  const postId = context.postId;
  if (!postId) return c.json<PostInfoResponse>(none);
  try {
    const raw = await redis.get(postInfoKey(postId));
    const stored: unknown = raw ? JSON.parse(raw) : null;
    if (typeof stored !== 'object' || stored === null) return c.json<PostInfoResponse>(none);
    const circuit = 'circuit' in stored ? stored.circuit : undefined;
    const kind = 'kind' in stored ? stored.kind : undefined;
    if (!isCircuitKey(circuit) || !isPostKind(kind)) return c.json<PostInfoResponse>(none);
    return c.json<PostInfoResponse>({ type: 'post-info', circuit, kind });
  } catch (error) {
    console.error('GET /api/post-info failed:', error);
    return c.json(fail('could not load the post'), 500);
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
    const subredditSettings = await readSubredditSettings();
    const before = await readProgress(who.userId);
    const carsBefore = carsOpen(before.daysPlayed);
    // Only circuits unlocked for this player can be raced. A fastest-lap post opens its circuit through POST /challenge.
    if (!isUnlocked(before, race.circuit, today)) return c.json(fail('this circuit is not open today'), 403);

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
    // A race day adds one car to the garage. Only a race that actually added a day can unlock one.
    const carsAfter = carsOpen(progress.daysPlayed);
    const unlockedCar = progress.daysPlayed > before.daysPlayed ? (carsAfter.find((k) => !carsBefore.includes(k)) ?? null) : null;

    let dailyBest = false;
    let personalBest = false;
    let newRecord = false;
    if (race.bestLapMs !== null) {
      const dKey = dailyBoardKey(today, race.circuit);
      dailyBest = await keepBest(dKey, who.username, race.bestLapMs);
      await redis.expire(dKey, Math.ceil(DAY_KEYS_KEEP_MS / 1000));
      const aKey = allBoardKey(race.circuit);
      const top = await redis.zRange(aKey, 0, 0, { by: 'rank' });
      // The universal record is the record: it beats this subreddit's own top whenever the hub has one.
      const universal = await getUniversalRecord(race.circuit);
      const recordBefore = universal?.lapMs ?? top[0]?.score ?? Infinity;
      personalBest = await keepBest(aKey, who.username, race.bestLapMs);
      newRecord = race.bestLapMs < recordBefore;
      console.log(`finish: user=${who.username} circuit=${race.circuit} lapMs=${race.bestLapMs} recordBefore=${recordBefore} universal=${universal?.lapMs ?? 'none'} newRecord=${newRecord} sub=${context.subredditName ?? '?'}`);
    }
    if (newRecord && race.bestLapMs !== null) {
      // The record itself always stays saved: the board above, the ghost for CHALLENGE players, and the record flag
      // that lets a fastest-lap post be opened as a challenge. Only the feed post follows the moderator's setting.
      if (race.ghost) await redis.set(ghostKey(race.circuit), JSON.stringify({ user: who.username, samples: race.ghost }));
      await redis.set(recordFlagKey(race.circuit), '1');
      // The crown follows the achievement, not the feed post: a new #1 earns it even when record posts are off.
      await awardUserFlair(who.username, 'record', subredditSettings);
      // Publish the world record to the hub. Never throws, and only stores a faster lap.
      await setUniversalRecord(race.circuit, { user: who.username, lapMs: race.bestLapMs, samples: race.ghost });
      if (subredditSettings.trackRecordPosts) {
        await announceRecord(who.username, race.circuit, race.bestLapMs, subredditSettings);
        console.log(`record posted for ${race.circuit} by ${who.username}`);
      } else {
        console.log(`record post skipped for ${race.circuit} by ${who.username} (disabled by the subreddit)`);
      }
    }

    // Read the record back after the writes above, so the dashboard shows what the boards just stored rather than the
    // value it read before this finish.
    const finalHub = await getUniversalRecord(race.circuit);
    const finalTop = await redis.zRange(allBoardKey(race.circuit), 0, 0, { by: 'rank' });
    const recordLapMs = finalHub?.lapMs ?? finalTop[0]?.score ?? null;
    const recordUniversal = finalHub !== null;

    const [daily, allTime] = await Promise.all([
      readBoard('daily', race.circuit, today, who.username),
      readBoard('all', race.circuit, today, who.username),
    ]);
    const car = await readCar(who.userId);
    return c.json<FinishResponse>({
      type: 'finish',
      progress: progressResponse(who.username, progress, today, await readChallenged(who.userId), car, toFeatures(subredditSettings)),
      daily,
      allTime,
      dailyBest,
      personalBest,
      unlockedCircuit,
      unlockedCar,
      recordLapMs,
      recordUniversal,
    });
  } catch (error) {
    console.error('POST /api/finish failed:', error);
    return c.json(fail('could not save the race'), 500);
  }
});
