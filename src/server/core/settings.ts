import { settings } from '@devvit/web/server';
import type { SubredditFeatures } from '../../shared/game';

/**
 * The settings moderators edit in Mod Tools -> Installed Apps. The keys are the ones declared under
 * `settings.subreddit` in devvit.json; a missing key (an installation that has not been configured yet) falls back to
 * the same default the config file declares, so a plain install behaves exactly like the app did before settings.
 */
export type SubredditSettings = SubredditFeatures & {
  /** Master switch for every flair this app creates or awards. Off means no post flair and no user flair at all. */
  enableFlairs: boolean;
  /** Flair template ID applied to every post this app creates instead of the automatic per-kind flairs; empty means automatic. */
  postFlairTemplateId: string;
  /** Whether a player who already has a user flair may have it replaced by a record or challenge flair. */
  overwriteUserFlair: boolean;
};

const DEFAULTS: SubredditSettings = {
  dailyTrackNotifications: true,
  trackRecordPosts: true,
  userChallengePosts: true,
  autoPinDailyCircuit: false,
  enableFlairs: true,
  postFlairTemplateId: '',
  overwriteUserFlair: false,
};

function asBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** Reads this subreddit's installation settings. Throws when the settings store cannot be reached. */
export async function readSubredditSettings(): Promise<SubredditSettings> {
  const [daily, record, challenge, pin, flairs, flair, overwrite] = await Promise.all([
    settings.get<boolean>('dailyTrackNotifications'),
    settings.get<boolean>('trackRecordPosts'),
    settings.get<boolean>('userChallengePosts'),
    settings.get<boolean>('autoPinDailyCircuit'),
    settings.get<boolean>('enableFlairs'),
    settings.get<string>('postFlairTemplateId'),
    settings.get<boolean>('overwriteUserFlair'),
  ]);
  return {
    dailyTrackNotifications: asBool(daily, DEFAULTS.dailyTrackNotifications),
    trackRecordPosts: asBool(record, DEFAULTS.trackRecordPosts),
    userChallengePosts: asBool(challenge, DEFAULTS.userChallengePosts),
    autoPinDailyCircuit: asBool(pin, DEFAULTS.autoPinDailyCircuit),
    enableFlairs: asBool(flairs, DEFAULTS.enableFlairs),
    postFlairTemplateId: asString(flair, DEFAULTS.postFlairTemplateId).trim(),
    overwriteUserFlair: asBool(overwrite, DEFAULTS.overwriteUserFlair),
  };
}

/** The feature flags the client needs; every other setting stays server-side. */
export function toFeatures(subredditSettings: SubredditSettings): SubredditFeatures {
  return {
    dailyTrackNotifications: subredditSettings.dailyTrackNotifications,
    trackRecordPosts: subredditSettings.trackRecordPosts,
    userChallengePosts: subredditSettings.userChallengePosts,
    autoPinDailyCircuit: subredditSettings.autoPinDailyCircuit,
  };
}

/** The moderator's explicit template id, but only while Enable Flairs is on. */
export function flairOption(subredditSettings: SubredditSettings): { flairId?: string } {
  return subredditSettings.enableFlairs && subredditSettings.postFlairTemplateId
    ? { flairId: subredditSettings.postFlairTemplateId }
    : {};
}

/** Spread this into `reddit.submitCustomPost` so the moderator's configured flair lands on the post. */
export async function postFlairOption(): Promise<{ flairId?: string }> {
  return flairOption(await readSubredditSettings());
}
