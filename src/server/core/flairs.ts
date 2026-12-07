import { context, reddit, redis } from '@devvit/web/server';
import { flairOption, type SubredditSettings } from './settings';

/**
 * Automatic flairs, per installation (one Redis per app installation, so every template id is cached per subreddit and
 * nothing is ever hardcoded). Two kinds of flair:
 *
 * - a coloured **post** flair on the post this app is about to create, chosen by what the post is about;
 * - a **user** flair on a player who earns it (a new all-time record, or a challenge win).
 *
 * Every entry point here swallows its own errors: a subreddit with link flairs turned off, or without the flair
 * permission, must never stop a post or a score from being saved.
 */

/** Which of the three post flairs a post gets. */
export type PostFlairKind = 'daily' | 'record' | 'challenge';
/** Which of the two user flairs a player earns. */
export type UserFlairKind = 'record' | 'challenge';

type FlairSpec = { text: string; backgroundColor: string; textColor: 'light' | 'dark' };

const POST_FLAIRS: Record<PostFlairKind, FlairSpec> = {
  daily: { text: '🏁 Daily Circuit', backgroundColor: '#1E88E5', textColor: 'light' },
  record: { text: '⏱️ Lap Record', backgroundColor: '#E53935', textColor: 'light' },
  challenge: { text: '⚔️ Challenge', backgroundColor: '#FB8C00', textColor: 'light' },
};

/** The record holder outranks the challenge winner: a challenge win never downgrades the crown. */
const USER_FLAIRS: Record<UserFlairKind, string> = {
  record: '👑 Lap Record Holder',
  challenge: '⚔️ Challenge Winner',
};

const postFlairKey = (kind: PostFlairKind) => `flair:post:${kind}`;
const userFlairKey = (kind: UserFlairKind) => `flair:user:${kind}`;
const subName = () => context.subredditName ?? '';

/**
 * The flair for a post this app is about to create: `flairId` when a template is available, `flairText` when Reddit
 * would not let us use one, so the post still carries its label. Never throws.
 */
export async function postFlairFor(
  kind: PostFlairKind,
  settings: SubredditSettings,
): Promise<{ flairId?: string; flairText?: string }> {
  if (!settings.enableFlairs) return {};
  const spec = POST_FLAIRS[kind];
  // The moderator's explicit template id wins over the automatic flairs.
  const override = flairOption(settings);
  if (override.flairId) return { flairId: override.flairId };
  try {
    const id = await resolvePostFlairTemplate(kind, spec.text);
    return id ? { flairId: id } : { flairText: spec.text };
  } catch (error) {
    console.log(`post flair "${spec.text}" fell back to text:`, error);
    return { flairText: spec.text };
  }
}

/** Cached template id, then an existing template with the same text, then a freshly created one. */
async function resolvePostFlairTemplate(kind: PostFlairKind, text: string): Promise<string | null> {
  const key = postFlairKey(kind);
  const cached = await redis.get(key);
  if (cached) return cached;
  const subredditName = subName();
  const match = (await reddit.getPostFlairTemplates(subredditName)).find((t) => t.text === text);
  if (match) {
    await redis.set(key, match.id);
    return match.id;
  }
  const spec = POST_FLAIRS[kind];
  const created = await reddit.createPostFlairTemplate({
    subredditName,
    text: spec.text,
    backgroundColor: spec.backgroundColor,
    textColor: spec.textColor,
    allowableContent: 'all',
  });
  await redis.set(key, created.id);
  return created.id;
}

/**
 * Awards a player a user flair. Respects `overwriteUserFlair` (a player's own flair is kept by default) and never
 * replaces the record holder's crown with the lesser challenge flair. Never throws.
 */
export async function awardUserFlair(
  username: string,
  kind: UserFlairKind,
  settings: SubredditSettings,
): Promise<void> {
  if (!settings.enableFlairs) return;
  const subredditName = subName();
  try {
    const existing = await readUserFlair(username, subredditName);
    if (existing) {
      if (existing === USER_FLAIRS.record) return; // never demote a champion
      if (!settings.overwriteUserFlair) return; // keep whatever the player already wears
    }
    const text = USER_FLAIRS[kind];
    let id: string | null = null;
    try {
      id = await resolveUserFlairTemplate(kind, text, subredditName);
    } catch (error) {
      console.log(`user flair template "${text}" could not be created:`, error);
    }
    await reddit.setUserFlair({ subredditName, username, ...(id ? { flairTemplateId: id } : { text }) });
    console.log(`user flair: ${text} -> u/${username} in r/${subredditName}`);
  } catch (error) {
    // A flair permission edge case must never break score saving.
    console.log(`user flair for u/${username} skipped:`, error);
  }
}

/** The text (or CSS class) a player already wears in this subreddit, or null when they have none. */
async function readUserFlair(username: string, subredditName: string): Promise<string | null> {
  const user = await reddit.getUserByUsername(username);
  if (!user) return null;
  const flair = await user.getUserFlairBySubreddit(subredditName);
  return flair?.flairText?.trim() || flair?.flairCssClass?.trim() || null;
}

/** Cached template id, then an existing template with the same text, then a freshly created one. */
async function resolveUserFlairTemplate(kind: UserFlairKind, text: string, subredditName: string): Promise<string | null> {
  const key = userFlairKey(kind);
  const cached = await redis.get(key);
  if (cached) return cached;
  const match = (await reddit.getUserFlairTemplates(subredditName)).find((t) => t.text === text);
  if (match) {
    await redis.set(key, match.id);
    return match.id;
  }
  // Text only: the subreddit's own user-flair colours are left alone.
  const created = await reddit.createUserFlairTemplate({ subredditName, text, allowableContent: 'all' });
  await redis.set(key, created.id);
  return created.id;
}
