import { Hono } from 'hono';
import type { Context } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, redis, reddit } from '@devvit/web/server';
import type { Post, TaskRequest, TaskResponse } from '@devvit/web/server';
import { CIRCUIT_KEYS, circuitOfDay, dayKey, isCircuitKey } from '../../shared/game';
import type { CircuitKey } from '../../shared/game';
import { circuitCities, circuitNames } from '../../shared/circuit-names';
import { readSubredditSettings } from '../core/settings';
import type { SubredditSettings } from '../core/settings';
import { postFlairFor } from '../core/flairs';
import { allBoardKey, ghostKey, postInfoKey, recordFlagKey } from './api';

/**
 * "Circuit unlocks today": one post per UTC day in each subreddit where the app is installed. It shows the circuit's
 * shape and name, with the app's Play button. The daily job runs once a day; the moderator menu items post now, or
 * simulate a day further on, for testing.
 */
export const circuit = new Hono();

/** The daily circuit post this app pinned, per subreddit. Written only while Auto-Pin Daily Circuit is on. */
const pinnedDailyKey = (subredditName: string) => `circuit-pinned:${subredditName}`;

/** Reddit link ids look like `t3_abc123`; Redis hands them back as plain strings. */
function isPostId(value: string | null | undefined): value is `t3_${string}` {
  return typeof value === 'string' && value.startsWith('t3_');
}

/**
 * Auto-Pin Daily Circuit: unpins the previous daily post this app pinned (best effort - a deleted or already unpinned
 * post is only logged) and sticks the new one. A pin failure never fails the post itself.
 */
async function pinDailyPost(subredditName: string, post: Post): Promise<boolean> {
  try {
    const previousId = await redis.get(pinnedDailyKey(subredditName));
    if (isPostId(previousId) && previousId !== post.id) {
      try {
        await (await reddit.getPostById(previousId)).unsticky();
      } catch (error) {
        console.log(`previous daily post ${previousId} could not be unpinned:`, error);
      }
    }
    await post.sticky(1);
    await redis.set(pinnedDailyKey(subredditName), post.id);
    return true;
  } catch (error) {
    console.error('daily circuit auto-pin failed:', error);
    return false;
  }
}

/** Post the day's circuit. The daily job passes `once: true`, so a subreddit gets at most one post per day.
 * `pinRequested` is the moderator's "Pin it" choice; the Auto-Pin setting can also pin on its own. */
export async function postCircuit(
  subredditName: string,
  offsetDays: number,
  once: boolean,
  settings: SubredditSettings,
  pinRequested = false,
): Promise<{ posted: boolean; key: CircuitKey; day: string; url: string | null; pinned: boolean }> {
  const day = dayKey(new Date());
  const key = circuitOfDay(day, offsetDays);
  if (once) {
    // HSETNX is atomic: only the first caller of the day gets 1 back, so a retried job cannot post twice.
    const first = (await redis.hSetNX(`circuit-posted:${subredditName}`, day, key)) === 1;
    if (!first) return { posted: false, key, day, url: null, pinned: false };
  }
  const name = circuitNames[key] ?? key;
  const place = circuitCities[key] ? `${name}, ${circuitCities[key]}` : name;
  const post = await reddit.submitCustomPost({
    subredditName,
    title: `Circuit unlocks today: ${place}`,
    entry: 'default',
    ...(await postFlairFor('daily', settings)),
    postData: { circuit: key, name },
  });
  const pinned = settings.autoPinDailyCircuit || pinRequested ? await pinDailyPost(subredditName, post) : false;
  return { posted: true, key, day, url: `https://www.reddit.com${post.permalink}`, pinned };
}

/** Daily job from devvit.json (cron). Runs in the subreddit where the app is installed. */
circuit.post('/scheduler/daily-circuit', async (c) => {
  await c.req.json<TaskRequest>().catch(() => null);
  try {
    const settings = await readSubredditSettings();
    // Daily Track Notifications is off: skip before the once-a-day marker is written, so turning it back on later the
    // same day still posts.
    if (!settings.dailyTrackNotifications) {
      console.log('daily circuit skipped: notifications are off for this subreddit');
      return c.json<TaskResponse>({ status: 'ok' }, 200);
    }
    const r = await postCircuit(context.subredditName ?? '', 0, true, settings);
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
    for (const k of CIRCUIT_KEYS) keys.push(`lb:${k}`, `challenge:${k}`, `ghost:${k}`);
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

/** Moderator post menu: opens the form that posts today's circuit, with an optional "Pin it" toggle. */
circuit.post('/menu/track-today', async (c) => {
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'trackTodayForm',
        form: {
          title: 'Post Track of the Day',
          description: "Post today's circuit to the subreddit feed.",
          fields: [
            {
              name: 'pin',
              label: 'Pin it',
              type: 'boolean',
              helpText: 'Pin the new post to the top of the subreddit.',
              defaultValue: false,
            },
          ],
          acceptLabel: 'Post',
          cancelLabel: 'Cancel',
        },
      },
    },
    200,
  );
});

/** Moderator menu: post the circuit two days ahead, to simulate two days passing (test). */
circuit.post('/menu/circuit-simulate', async (c) => {
  return menuPost(c, 2);
});

async function menuPost(c: Context, offsetDays: number): Promise<Response> {
  try {
    // The manual menu item never checks Daily Track Notifications: a moderator can always post on demand.
    const r = await postCircuit(context.subredditName ?? '', offsetDays, false, await readSubredditSettings());
    // Opens the new post for the moderator who clicked the menu item.
    const pinned = r.pinned ? ' and pinned' : '';
    return c.json<UiResponse>({ navigateTo: r.url ?? undefined, showToast: { text: `Posted ${circuitNames[r.key] ?? r.key} (day ${r.day}, +${offsetDays})${pinned}`, appearance: 'success' } }, 200);
  } catch (error) {
    console.error('circuit post failed:', error);
    return c.json<UiResponse>({ showToast: { text: 'Could not post the circuit', appearance: 'neutral' } }, 500);
  }
}

/** The circuit a moderator's post shows: its own postData first, then the id the app stored when it created the post. */
async function circuitOfPost(postId: string): Promise<CircuitKey | null> {
  const fromPostData = context.postData?.circuit;
  if (isCircuitKey(fromPostData)) return fromPostData;
  const raw = await redis.get(postInfoKey(postId));
  if (!raw) return null;
  try {
    const stored: unknown = JSON.parse(raw);
    if (typeof stored === 'object' && stored !== null && 'circuit' in stored && isCircuitKey(stored.circuit)) {
      return stored.circuit;
    }
  } catch (error) {
    console.log(`unreadable post info for ${postId}:`, error);
  }
  return null;
}

/**
 * Moderator menu: clears the all-time board, record flag and ghost of the circuit this post shows, so a glitched or
 * invalid lap stops reading as the track record. Boards are stored per circuit (not per post), so every post on that
 * circuit reads the reset record afterwards. Player progress and the daily boards are not touched.
 */
circuit.post('/menu/reset-post-record', async (c) => {
  try {
    const postId = context.postId;
    const key = postId ? await circuitOfPost(postId) : null;
    if (!key) {
      return c.json<UiResponse>({ showToast: { text: 'This post is not a track post', appearance: 'neutral' } }, 200);
    }
    await redis.del(allBoardKey(key), recordFlagKey(key), ghostKey(key));
    const name = circuitNames[key] ?? key;
    console.log(`reset record: circuit=${key} post=${postId} sub=${context.subredditName ?? '?'}`);
    return c.json<UiResponse>({ showToast: { text: `Track record reset for ${name}`, appearance: 'success' } }, 200);
  } catch (error) {
    console.error('reset post record failed:', error);
    return c.json<UiResponse>({ showToast: { text: 'Could not reset the track record', appearance: 'neutral' } }, 500);
  }
});
