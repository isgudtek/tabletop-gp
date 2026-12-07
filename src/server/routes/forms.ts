import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { readSubredditSettings } from '../core/settings';
import { circuitNames } from '../../shared/circuit-names';
import { postCircuit } from './circuit';

type TrackTodayFormValues = {
  pin?: boolean;
};

export const forms = new Hono();

/**
 * "Post Track of the Day" from a post's mod menu: posts today's circuit, optionally pinning it. Like the subreddit menu
 * item, this is manual, so Daily Track Notifications is not consulted; `pin` is the moderator's own choice.
 */
forms.post('/track-today-submit', async (c) => {
  try {
    const { pin } = await c.req.json<TrackTodayFormValues>();
    const settings = await readSubredditSettings();
    const r = await postCircuit(context.subredditName ?? '', 0, false, settings, pin === true);
    const name = circuitNames[r.key] ?? r.key;
    return c.json<UiResponse>(
      {
        navigateTo: r.url ?? undefined,
        showToast: { text: r.pinned ? `Posted and pinned ${name}` : `Posted ${name}`, appearance: 'success' },
      },
      200,
    );
  } catch (error) {
    console.error('track today failed:', error);
    return c.json<UiResponse>({ showToast: { text: 'Could not post the track of the day', appearance: 'neutral' } }, 500);
  }
});
