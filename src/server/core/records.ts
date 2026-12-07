import { redis, reddit } from '@devvit/web/server';
import { checkGhost } from '../../shared/game';
import type { CircuitKey, GhostSample } from '../../shared/game';

/**
 * The universal (cross-installation) record for one track.
 *
 * Devvit Redis is scoped to a single installation and `redis.global` needs a whitelist we do not have, so the record
 * lives in a Reddit wiki page instead: it is public, so every installation can read it, and the app only needs wiki
 * rights on one hub subreddit. Nothing here is subreddit-specific except `HUB_SUB`.
 *
 * Every entry point degrades: a missing page, a bad payload or a Reddit error returns null / does nothing, and the
 * caller keeps the per-installation record it already had.
 */

/** The one subreddit whose wiki holds the universal record for every installation. */
const HUB_SUB = 'tabletop_gp_dev';
/** Wiki v1 pages are on by default everywhere; page names only allow letters, numbers, `_` and `-`. */
const pageFor = (circuit: CircuitKey) => `tgp_record_${circuit.replace(/-/g, '_')}`;
const cacheKey = (circuit: CircuitKey) => `urec:${circuit}`;
const CACHE_SECONDS = 300;

export type UniversalRecord = { user: string | null; lapMs: number; samples: GhostSample[] };

/** Parses stored page content; anything unexpected reads as "no record". */
function parse(raw: string): UniversalRecord | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  if (!('lapMs' in data) || !('samples' in data)) return null;
  const lapMs = data.lapMs;
  if (typeof lapMs !== 'number' || !Number.isFinite(lapMs) || lapMs <= 0) return null;
  const rawSamples = data.samples;
  if (!Array.isArray(rawSamples)) return null;
  // An empty sample list is a record set without a ghost: keep the time, just draw no ghost.
  let samples: GhostSample[] = [];
  if (rawSamples.length > 0) {
    const checked = checkGhost(rawSamples);
    if (!checked.ok) return null;
    samples = checked.value;
  }
  const user = 'user' in data && typeof data.user === 'string' ? data.user : null;
  return { user, lapMs: Math.round(lapMs), samples };
}

async function cacheRecord(circuit: CircuitKey, record: UniversalRecord | null): Promise<void> {
  try {
    const key = cacheKey(circuit);
    await redis.set(key, record ? JSON.stringify(record) : 'none');
    await redis.expire(key, CACHE_SECONDS);
  } catch {
    // A cold cache only costs one extra wiki read later.
  }
}

/** Reads the hub page directly, bypassing the cache. Null when it is missing or unreadable. */
async function readPage(circuit: CircuitKey): Promise<UniversalRecord | null> {
  try {
    const page = await reddit.getWikiPage(HUB_SUB, pageFor(circuit));
    return parse(page.content);
  } catch {
    return null;
  }
}

/**
 * The universal record of a track, or null when there is none yet. Cached in this installation's Redis so browsing the
 * circuit rail costs one Reddit read at most every few minutes.
 */
export async function getUniversalRecord(circuit: CircuitKey): Promise<UniversalRecord | null> {
  try {
    const key = cacheKey(circuit);
    const cached = await redis.get(key);
    if (cached !== undefined) return cached === 'none' ? null : parse(cached);
    const record = await readPage(circuit);
    await cacheRecord(circuit, record);
    return record;
  } catch (error) {
    // The caller falls back to the local record; a hub problem must never break a read.
    console.log(`universal record for ${circuit} not read:`, error);
    return null;
  }
}

/**
 * Publishes a new universal record, but only when it beats the one already stored. Never throws: the caller has
 * already saved the lap locally, and a wiki failure must not turn a finished race into an error.
 */
export async function setUniversalRecord(
  circuit: CircuitKey,
  record: { user: string; lapMs: number; samples?: GhostSample[] },
): Promise<void> {
  const stored: UniversalRecord = {
    user: record.user,
    lapMs: Math.round(record.lapMs),
    samples: record.samples ?? [],
  };
  try {
    const existing = await readPage(circuit);
    if (existing && existing.lapMs <= stored.lapMs) {
      await cacheRecord(circuit, existing); // already at least as fast: just warm our own copy
      return;
    }
    // Mirror the local boards: a record set without a ghost keeps the ghost that is already stored rather than
    // trading a usable ghost for an empty one.
    const toWrite = stored.samples.length === 0 && existing ? { ...stored, samples: existing.samples } : stored;
    const content = JSON.stringify(toWrite);
    const opts = { subredditName: HUB_SUB, page: pageFor(circuit), content, reason: 'new track record' };
    try {
      await reddit.createWikiPage(opts);
    } catch {
      await reddit.updateWikiPage(opts);
    }
    await cacheRecord(circuit, toWrite);
    console.log(`universal record: ${circuit} ${toWrite.lapMs}ms by u/${toWrite.user ?? '?'} in r/${HUB_SUB}`);
  } catch (error) {
    console.log(`universal record for ${circuit} not written:`, error);
  }
}
