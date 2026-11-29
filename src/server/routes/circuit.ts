import { Hono } from 'hono';
import type { Context } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis, reddit } from '@devvit/web/server';
import type { TaskRequest, TaskResponse } from '@devvit/web/server';
import { CIRCUIT_KEYS, circuitOfDay, dayKey } from '../../shared/game';
import type { CircuitKey } from '../../shared/game';
import { circuitCities, circuitNames } from '../../shared/circuit-names';

/**
 * "Circuit unlocks today": one post per UTC day in each subreddit where the app is installed. It shows the circuit's
 * shape and name, with the app's Play button. The daily job runs once a day; the moderator menu items post now, or
 * simulate a day further on, for testing.
 */
export const circuit = new Hono();

/** Post the day's circuit. The daily job passes `once: true`, so a subreddit gets at most one post per day. */
async function postCircuit(subredditName: string, offsetDays: number, once: boolean): Promise<{ posted: boolean; key: CircuitKey; day: string; url: string | null }> {
  const day = dayKey(new Date());
  const key = circuitOfDay(day, offsetDays);
  if (once) {
    // HSETNX is atomic: only the first caller of the day gets 1 back, so a retried job cannot post twice.
    const first = (await redis.hSetNX(`circuit-posted:${subredditName}`, day, key)) === 1;
    if (!first) return { posted: false, key, day, url: null };
  }
  const name = circuitNames[key] ?? key;
  const place = circuitCities[key] ? `${name}, ${circuitCities[key]}` : name;
  const post = await reddit.submitCustomPost({
    subredditName,
    title: `Circuit unlocks today: ${place}`,
    entry: 'default',
    postData: { circuit: key, name },
  });
  return { posted: true, key, day, url: `https://www.reddit.com${post.permalink}` };
}

/** Daily job from devvit.json (cron). Runs in the subreddit where the app is installed. */
circuit.post('/scheduler/daily-circuit', async (c) => {
  await c.req.json<TaskRequest>().catch(() => null);
  try {
    const r = await postCircuit(context.subredditName ?? '', 0, true);
    console.log(`daily circuit: ${r.posted ? 'posted' : 'already posted'} ${r.key} for ${r.day}`);
    return c.json<TaskResponse>({ status: 'ok' }, 200);
  } catch (error) {
    console.error('daily circuit failed:', error);
    return c.json<TaskResponse>({ status: 'error', message: 'daily circuit failed' }, 500);
  }
});

/**
 * Moderator menu: clears every record in this subreddit's installation: the all-time boards, the daily boards of the
 * last four days, and the challenge flags. Player progress (unlocked tracks, streaks) is not touched.
 */
circuit.post('/menu/wipe-records', async (c) => {
  try {
    const keys: string[] = [];
    for (const k of CIRCUIT_KEYS) keys.push(`lb:${k}`, `challenge:${k}`);
    for (let d = 0; d < 4; d++) {
      const day = dayKey(new Date(Date.now() - d * 86_400_000));
      for (const k of CIRCUIT_KEYS) keys.push(`lbd:${day}:${k}`);
    }
    await redis.del(...keys);
    return c.json<UiResponse>({ showToast: { text: 'All records wiped in this subreddit', appearance: 'success' } }, 200);
  } catch (error) {
    console.error('wipe records failed:', error);
    return c.json<UiResponse>({ showToast: { text: 'Could not wipe the records', appearance: 'neutral' } }, 500);
  }
});

/** Moderator menu: post today's circuit now (test). */
circuit.post('/menu/circuit-today', async (c) => {
  return menuPost(c, 0);
});

/** Moderator menu: post the circuit two days ahead, to simulate two days passing (test). */
circuit.post('/menu/circuit-simulate', async (c) => {
  return menuPost(c, 2);
});

async function menuPost(c: Context, offsetDays: number): Promise<Response> {
  try {
    const r = await postCircuit(context.subredditName ?? '', offsetDays, false);
    // Opens the new post for the moderator who clicked the menu item.
    return c.json<UiResponse>({ navigateTo: r.url ?? undefined, showToast: { text: `Posted ${circuitNames[r.key] ?? r.key} (day ${r.day}, +${offsetDays})`, appearance: 'success' } }, 200);
  } catch (error) {
    console.error('circuit post failed:', error);
    return c.json<UiResponse>({ showToast: { text: 'Could not post the circuit', appearance: 'neutral' } }, 500);
  }
}
